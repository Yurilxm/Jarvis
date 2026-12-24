import fs from 'node:fs';
import path from 'node:path';
import { readVoiceConfig } from './config.js';
import { checkVoiceDependencies, findInPath, listAudioDevices } from './dependencies.js';
import { checkVoskDependencies } from './vosk/dependencies.js';
import { findSpotterModel } from './spotter.js';
import { checkPiperDependencies } from './piper/dependencies.js';
import { readVoiceState, readVoiceActivity, ACTIVITY_LABELS } from './state.js';
import { isStartupInstalled, isStartupCurrent } from './startup.js';
import { printBox, chalk, muted } from '../ui.js';

/**
 * Confere cada peça da voz. Não grava áudio nem altera nada.
 * @returns {{ name: string, ok: boolean, level: "erro"|"aviso", detail: string, fix?: string }[]}
 */
export function collectDiagnostics() {
  const cfg = readVoiceConfig();
  const base = checkVoiceDependencies();
  const vosk = checkVoskDependencies(cfg);
  const checks = [];
  const add = (name, ok, detail, fix, level = 'erro') => checks.push({ name, ok, detail, fix, level });

  add('Gravador', base.recorder.ok, base.recorder.ok ? base.recorder.type : 'não encontrado', 'winget install Gyan.FFmpeg');
  if (base.recorder.ok && base.recorder.type === 'ffmpeg' && process.platform === 'win32') {
    const devices = listAudioDevices(base.recorder.path) || [];
    const wanted = base.audioDevice;
    add('Microfone', Boolean(wanted && devices.includes(wanted)),
      wanted ? (devices.includes(wanted) ? wanted : `"${wanted}" não está conectado`) : 'nenhum detectado',
      'jarvis voz --listar-microfones');
  }
  add('Whisper', base.whisper.ok, base.whisper.ok ? 'ok' : 'não encontrado', 'jarvis voz --setup');
  add('Modelo do Whisper', base.model.ok, base.model.ok ? path.basename(base.model.path) : 'não encontrado', 'jarvis voz --setup --model small');
  add('Wake word (Vosk)', vosk.ok, vosk.ok ? vosk.model.name : `falta: ${vosk.missing.join(', ')}`, 'jarvis voz --setup --engine vosk');

  const onGpu = base.whisper.ok && fs.existsSync(path.join(path.dirname(base.whisper.path), 'ggml-vulkan.dll'));
  if (process.platform === 'win32' && base.whisper.ok) {
    add('Whisper na placa de vídeo', onGpu, onGpu ? 'ok' : 'usando só o processador', 'jarvis voz --setup --gpu', 'aviso');
  }
  if (base.model.ok) {
    const spotter = cfg.wakeAssist === false ? null : onGpu || findSpotterModel(base.model.path);
    add('Reforço da wake word (Whisper)', Boolean(spotter),
      spotter ? 'ok' : cfg.wakeAssist === false ? 'desligado em voice.json (wakeAssist: false)' : 'modelo base não encontrado',
      'jarvis voz --setup --model base (e depois --model small, para manter o principal)', 'aviso');
  }

  if (cfg.ttsEnabled === false) {
    add('Fala', false, 'desligada em voice.json (ttsEnabled: false)', 'troque ttsEnabled para true', 'aviso');
  } else if ((cfg.ttsEngine || 'sapi').toLowerCase() === 'piper') {
    const piper = checkPiperDependencies(cfg);
    const ok = piper.ok && Boolean(findInPath('ffplay'));
    add('Fala (Piper)', ok, ok ? piper.model.name : `falta: ${[...piper.missing, piper.ok && 'ffplay'].filter(Boolean).join(', ')}`,
      'jarvis voz --setup --engine piper', 'aviso');
  } else {
    add('Fala (voz do Windows)', process.platform === 'win32', 'SAPI', 'jarvis voz --setup --engine piper');
  }

  const paused = readVoiceState().paused;
  add('Pausa', !paused, paused ? 'a escuta está pausada' : 'não', 'jarvis voz --voltar', 'aviso');
  const live = readVoiceActivity();
  add('Escuta', Boolean(live) && live.status !== 'erro',
    live ? `${ACTIVITY_LABELS[live.status] || live.status} ${live.detail || ''}`.trim() : 'parada',
    'jarvis voz --wake', 'aviso');

  if (process.platform === 'win32' && isStartupInstalled()) {
    const current = isStartupCurrent();
    add('Início com o Windows', current,
      current ? 'ok' : 'o atalho é de uma versão antiga ou aponta para outra pasta',
      'jarvis voz --instalar-startup', 'aviso');
  }
  return checks;
}

/** `jarvis voz --diagnostico` */
export function runDiagnostics() {
  const checks = collectDiagnostics();
  const lines = checks.map((c) => {
    const mark = c.ok ? chalk.green('ok   ') : c.level === 'erro' ? chalk.red('ERRO ') : chalk.yellow('aviso');
    const line = `${mark}  ${chalk.bold(c.name)}: ${c.detail}`;
    return c.ok || !c.fix ? line : `${line}\n      ${muted('corrigir:')} ${c.fix}`;
  });
  const failed = checks.some((c) => !c.ok && c.level === 'erro');
  printBox(lines.join('\n'), { title: 'diagnóstico da voz', borderColor: failed ? 'red' : 'green' });
  if (failed) process.exitCode = 1;
  return checks;
}
