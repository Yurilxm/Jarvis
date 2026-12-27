import { input } from '@inquirer/prompts';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkVoiceDependencies,
} from '../dependencies.js';
import { startAudioStream } from '../audioCapture.js';
import { transcribeWithWhisper, DEFAULT_WHISPER_PROMPT } from '../whisper.js';
import { readVoiceConfig } from '../config.js';
import { captureCommandPhrase } from '../capture.js';
import { createMicrophone } from '../supervisor.js';
import { speakTextControllable } from '../sound.js';
import { pauseVoice, parseVoicePauseDuration } from '../state.js';
import { withSharedContext } from '../context-sync.js';
import {
  handleText,
  printMissingDependencies,
} from '../handlers.js';
import {
  printBox,
  info,
  warn,
  error,
  dim,
  blank,
  spinner,
  chalk,
  muted,
} from '../../ui.js';

/** Avisa por voz e na tela, para quem não está olhando o terminal. */
async function reportProblem(message) {
  warn(message);
  await speakTextControllable(message).promise;
}

/**
 * Modo --ouvir: push-to-talk com auto-stop por silêncio.
 * @param {{ confirm?: boolean }} [opts]
 */
export async function runListenMode(opts = {}) {
  const deps = checkVoiceDependencies();

  if (!deps.ok) {
    printMissingDependencies(deps);
    process.exitCode = 1;
    return;
  }

  const cfg = readVoiceConfig();

  printBox(
    `${chalk.bold('Gravador')}    ${deps.recorder.type} (${deps.recorder.path})\n` +
    `${chalk.bold('whisper')}     ${deps.whisper.path}\n` +
    `${chalk.bold('Modelo')}      ${path.basename(deps.model.path)}\n` +
    `${chalk.bold('Microfone')}   ${deps.audioDevice || muted('default do sistema')}\n` +
    `${chalk.bold('Modo')}        ${chalk.green('auto-stop por silêncio (~1.2s)')}`,
    { title: 'captura de voz', borderColor: 'green' }
  );
  blank();

  info('Pressione Enter para começar a gravar. Fale e ele para sozinho.');
  await input({ message: 'Pronto?' });
  blank();

  const recordSpinner = spinner('Ouvindo... fale agora.');
  recordSpinner.start();

  let capture;
  const mic = createMicrophone(() => startAudioStream({
    recorderPath: deps.recorder.path,
    type: deps.recorder.type,
    audioDevice: deps.audioDevice,
  }));
  try {
    const captured = captureCommandPhrase(mic, 16000, {
      startTimeoutMs: cfg.sessionTimeoutMs ?? 15000,
      maxDurationMs: cfg.commandMaxMs ?? 12000,
      silenceMs: cfg.commandSilenceMs ?? 1200,
      threshold: cfg.voiceThreshold,
    });
    mic.start();
    capture = await captured;
    recordSpinner.succeed('Gravação encerrada.');
  } catch (err) {
    recordSpinner.fail('Erro na gravação');
    error(err.message);
    process.exitCode = 1;
    await speakTextControllable('Não consegui usar o microfone.').promise;
    return;
  } finally {
    mic.stop();
  }

  if (!capture.hadVoice) {
    await reportProblem('Não ouvi nada. Tente de novo mais perto do microfone.');
    return;
  }

  const wavPath = capture.path;

  const transSpin = spinner('Transcrevendo com whisper.cpp...');
  transSpin.start();

  let transcription;
  try {
    const res = await transcribeWithWhisper(wavPath, {
      whisperPath: deps.whisper.path,
      modelPath: deps.model.path,
      language: cfg.language || 'pt',
      prompt: cfg.whisperPrompt || DEFAULT_WHISPER_PROMPT,
      threads: cfg.whisperThreads || 4,
    });
    transcription = res.text;
    transSpin.succeed('Transcrição concluída.');
  } catch (err) {
    transSpin.fail('Erro na transcrição');
    error(err.message);
    process.exitCode = 1;
    await speakTextControllable('Não consegui transcrever o áudio.').promise;
    return;
  } finally {
    fs.rmSync(wavPath, { force: true });
  }

  if (!transcription) {
    await reportProblem('Não entendi o que foi dito.');
    return;
  }

  blank();
  printBox(transcription, { title: 'você disse', borderColor: 'cyan' });
  blank();

  const result = await withSharedContext(() => handleText(transcription, {
    execute: !opts.confirm,
    confirm: opts.confirm,
  }));

  // Fora da sessão contínua não há conversa para encerrar nem turno seguinte.
  if (result.action === 'unknown' || result.action === 'none') {
    await reportProblem('Não reconheci esse comando.');
  } else if (result.action === 'pause') {
    const durationMs = parseVoicePauseDuration(transcription);
    pauseVoice({ until: durationMs ? Date.now() + durationMs : null });
    info('Jarvis Voz pausado. Para retomar: jarvis voz --voltar');
    await speakTextControllable('Pausado.').promise;
  } else if (result.action === 'cancel') {
    await speakTextControllable('Tudo bem.').promise;
  } else if (result.items) {
    dim('  A lista completa está acima.');
  }
}