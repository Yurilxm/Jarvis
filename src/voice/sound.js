import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { findInPath } from './dependencies.js';
import { readVoiceConfig } from './config.js';
import { neuralInstalled, neuralVoice, speechParts, voiceOf } from './neural.js';
import { checkPiperDependencies } from './piper/dependencies.js';
import { wavLevels } from './wav.js';

/**
 * Saída de áudio do Jarvis. Toda fala passa por speakTextControllable: gera o
 * áudio sem bloquear o processo, toca, e pode ser interrompida a qualquer
 * momento (inclusive durante a geração).
 */

const DEFAULT_MAX_CHARS = 300;
const GENERATION_TIMEOUT_MS = 30000;
const PLAYBACK_TIMEOUT_MS = 120000;
const PIPER_RETRY_MS = 60000;

/** Caminhos resolvidos uma vez: `where` e testes de Python custam ~1 s por fala. */
let ffplayPath;
let piperCheck = null;

function getFfplay() {
  if (!ffplayPath) ffplayPath = findInPath('ffplay');
  return ffplayPath;
}

function getPiper(cfg) {
  const key = cfg.piperModelPath || '';
  const stale = piperCheck && !piperCheck.deps.ok && Date.now() - piperCheck.at > PIPER_RETRY_MS;
  if (!piperCheck || piperCheck.key !== key || stale) {
    piperCheck = { key, at: Date.now(), deps: checkPiperDependencies(cfg) };
    if (!piperCheck.deps.ok) {
      const { python, model } = piperCheck.deps;
      console.warn('[jarvis voz] Piper não está pronto; usando a voz do Windows.');
      for (const dep of [python, model]) if (!dep.ok) console.warn('  - ' + dep.reason);
    }
  }
  return piperCheck.deps;
}

/**
 * Toca um "plim" curto para sinalizar a wake word (assíncrono).
 *
 * @param {string} [customPath] - arquivo customizado (.wav/.mp3)
 * @returns {boolean} true se o som foi disparado
 */
export function playWakeSound(customPath) {
  const cfg = readVoiceConfig();
  if (cfg.wakeSound === false) return false;

  const ffplay = getFfplay();
  if (!ffplay) return false;

  const soundPath = customPath || cfg.wakeSoundPath;
  const source = soundPath && fs.existsSync(soundPath)
    ? [soundPath]
    : ['-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.12'];

  try {
    const child = spawn(ffplay, ['-nodisp', '-autoexit', '-loglevel', 'quiet', ...source], {
      stdio: 'ignore',
      detached: true,
      windowsHide: true,
    });
    child.on('error', () => { /* sem som, segue */ });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * Limpa um texto para ser falado e limita o tamanho. O resultado nunca passa
 * de `maxChars`, já contando o ponto final do corte.
 *
 * @param {string} text
 * @param {number} [maxChars=300]
 * @returns {string}
 */
export function prepareForSpeech(text, maxChars = DEFAULT_MAX_CHARS) {
  if (!text || typeof text !== 'string') return '';

  const cleaned = text
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/https?:\/\/\S+/gi, 'link')
    .replace(/\p{Extended_Pictographic}|\uFE0F/gu, '')
    .replace(/[\u2500-\u257F\u2580-\u259F`*#_|]/g, ' ')
    .replace(/[✔✖√×ℹ⚠●○▸▲·•]/g, ' ')
    .replace(/→/g, ' para ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    // o Piper recebe o texto como argumento: "-x" no início viraria opção
    .replace(/^[\s\-–—]+/, '')
    .trim();

  if (cleaned.length <= maxChars) return cleaned;

  const slice = cleaned.slice(0, maxChars);
  const sentenceEnd = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (sentenceEnd > maxChars * 0.5) return slice.slice(0, sentenceEnd + 1);

  const room = slice.slice(0, maxChars - 1);
  const lastSpace = room.lastIndexOf(' ');
  const cut = lastSpace > maxChars * 0.5 ? room.slice(0, lastSpace) : room;
  return cut.replace(/[\s,;:.]+$/, '') + '.';
}

/**
 * Roda um processo guardando a referência em `state`, para o cancelamento.
 * @returns {Promise<{ ok: boolean, stderr: string }>}
 */
function runChild(state, cmd, args, { timeoutMs, env, captureStderr = false } = {}) {
  return new Promise((resolve) => {
    if (state.cancelled) return resolve({ ok: false, stderr: '' });

    let stderr = '';
    let timer = null;
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      state.child = null;
      resolve({ ok: ok && !state.cancelled, stderr });
    };

    let child;
    try {
      child = spawn(cmd, args, {
        stdio: ['ignore', 'ignore', captureStderr ? 'pipe' : 'ignore'],
        windowsHide: true,
        env: env ? { ...process.env, ...env } : process.env,
      });
    } catch (err) {
      stderr = err.message;
      return done(false);
    }

    state.child = child;
    child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
    child.on('error', (err) => { stderr = err.message; done(false); });
    child.on('close', (code) => done(code === 0));
    timer = setTimeout(() => {
      stderr = 'tempo esgotado';
      try { child.kill('SIGKILL'); } catch { /* já encerrou */ }
      done(false);
    }, timeoutMs);
  });
}

/** O som que vai sair, para o detector de interrupção separar o eco da voz da pessoa. */
function playingNow(state, wav) {
  state.levels = wavLevels(wav);
  state.since = Date.now();
  state.playing = true;
}

/** Voz natural: toca uma parte enquanto prepara a seguinte. */
async function speakWithNeural(prepared, state, cfg) {
  const ffplay = getFfplay();
  if (!ffplay || !neuralInstalled()) return { ok: false, fallback: true };
  const engine = neuralVoice();
  const parts = speechParts(prepared);
  if (!parts.length) return { ok: true }; // só símbolos: nada a dizer
  const dir = path.join(os.tmpdir(), 'jarvis-voz');
  let next = engine.sound(parts[0], voiceOf(cfg));
  for (let i = 0; i < parts.length; i++) {
    const wav = await next;
    if (state.cancelled) return { ok: false };
    if (!wav) {
      if (i === 0) console.warn('[jarvis voz] A voz natural falhou; usando a reserva.');
      return { ok: false, fallback: i === 0 };
    }
    if (parts[i + 1]) next = engine.sound(parts[i + 1], voiceOf(cfg));
    const file = path.join(dir, `tts-${process.pid}-${Date.now()}-${i}.wav`);
    try {
      fs.writeFileSync(file, wav);
      playingNow(state, wav);
      const played = await runChild(state, ffplay, ['-nodisp', '-autoexit', '-loglevel', 'quiet', file], { timeoutMs: PLAYBACK_TIMEOUT_MS });
      if (!played.ok) return played;
    } finally {
      try { fs.rmSync(file, { force: true }); } catch { /* some com o %TEMP% */ }
    }
  }
  return { ok: true };
}

/** Piper: gera um WAV local e toca com ffplay. */
async function speakWithPiper(prepared, state, cfg) {
  const deps = getPiper(cfg);
  const ffplay = getFfplay();
  if (!deps.ok || !ffplay) return { ok: false, fallback: true };

  const dir = path.join(os.tmpdir(), 'jarvis-voz');
  const wavPath = path.join(dir, `tts-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`);

  try {
    fs.mkdirSync(dir, { recursive: true });
    // O texto vai como argumento, não via stdin: no Windows o Python leria o
    // stdin em cp1252 e quebraria os acentos.
    const generated = await runChild(state, deps.python.python.cmd, [
      ...deps.python.python.args, '-m', 'piper', '-m', deps.model.path, '-f', wavPath, prepared,
    ], {
      timeoutMs: GENERATION_TIMEOUT_MS,
      env: { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      captureStderr: true,
    });

    if (state.cancelled) return { ok: false };
    if (!generated.ok || !fs.existsSync(wavPath)) {
      const reason = generated.stderr.trim().split('\n').pop();
      console.warn('[jarvis voz] Piper falhou; usando a voz do Windows.' + (reason ? ` (${reason})` : ''));
      return { ok: false, fallback: true };
    }

    playingNow(state, fs.readFileSync(wavPath));
    return await runChild(state, ffplay, ['-nodisp', '-autoexit', '-loglevel', 'quiet', wavPath], {
      timeoutMs: PLAYBACK_TIMEOUT_MS,
    });
  } finally {
    try { fs.rmSync(wavPath, { force: true }); } catch { /* em uso: some com o %TEMP% */ }
  }
}

/**
 * Monta o script da voz do Windows (SAPI). O texto entra em base64: além de
 * preservar acentos, impede que aspas vindas de um título de issue ou e-mail
 * escapem da string e virem código PowerShell.
 *
 * @param {string} prepared
 * @param {{ voice?: string, rate?: number }} [opts]
 * @returns {string}
 */
export function buildSapiScript(prepared, { voice = '', rate = 1 } = {}) {
  const decode = (value) =>
    `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(value, 'utf-8').toString('base64')}'))`;
  // System.Speech usa Rate de -10 a 10 (0 = normal).
  const psRate = Math.max(-10, Math.min(10, Math.round((Number(rate) - 1) * 5) || 0));

  return [
    'Add-Type -AssemblyName System.Speech',
    '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    voice ? `try { $synth.SelectVoice(${decode(voice)}) } catch { }` : '',
    `$synth.Rate = ${psRate}`,
    `$synth.Speak(${decode(prepared)})`,
    '$synth.Dispose()',
  ].filter(Boolean).join('\n');
}

async function speakWithSapi(prepared, state, cfg, opts) {
  if (process.platform !== 'win32') return { ok: false };
  const script = buildSapiScript(prepared, {
    voice: opts.voice || cfg.ttsVoice || '',
    rate: opts.rate ?? cfg.ttsRate ?? 1,
  });
  state.playing = true;
  return runChild(state, 'powershell.exe', [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ], { timeoutMs: PLAYBACK_TIMEOUT_MS });
}

/**
 * Fala um texto com o motor configurado (`ttsEngine`: natural, piper ou sapi; o SAPI é
 * a reserva do Piper no Windows).
 *
 * @param {string} text
 * @param {{ voice?: string, rate?: number, maxChars?: number }} [opts]
 * @returns {{ promise: Promise<boolean>, cancel: () => void, isCancelled: () => boolean, isPlaying: () => boolean, reference: () => { levels: number[], at: number }|null }}
 *   `promise` resolve quando a fala termina (true) ou não acontece (false); nunca rejeita.
 */
export function speakTextControllable(text, opts = {}) {
  const state = { cancelled: false, child: null, playing: false };

  const cancel = () => {
    state.cancelled = true;
    try { state.child?.kill('SIGKILL'); } catch { /* já encerrou */ }
  };

  const promise = (async () => {
    const cfg = readVoiceConfig();
    if (cfg.ttsEnabled === false) return false;

    const prepared = prepareForSpeech(text, opts.maxChars ?? cfg.ttsMaxChars ?? DEFAULT_MAX_CHARS);
    if (!prepared) return false;

    // Padrão histórico: SAPI no Windows; fora dele só o Piper existe.
    const engine = (cfg.ttsEngine || (process.platform === 'win32' ? 'sapi' : 'piper')).toLowerCase();
    if (engine === 'natural') {
      const result = await speakWithNeural(prepared, state, cfg);
      if (!result.fallback || state.cancelled) return result.ok;
    }
    if (engine === 'piper' || engine === 'natural') {
      const result = await speakWithPiper(prepared, state, cfg);
      if (!result.fallback || state.cancelled) return result.ok;
    }
    return (await speakWithSapi(prepared, state, cfg, opts)).ok;
  })().catch((err) => {
    console.warn('[jarvis voz] Falha ao falar: ' + err.message);
    return false;
  });

  return { promise, cancel, isCancelled: () => state.cancelled, isPlaying: () => state.playing, reference: () => (state.levels ? { levels: state.levels, at: Date.now() - state.since } : null) };
}
