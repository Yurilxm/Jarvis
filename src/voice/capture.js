import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { boostQuiet, writeWavFile, rmsLevel } from './wav.js';

const WINDOW_MS = 100;
const PRE_ROLL_WINDOWS = 5; // 500 ms antes da fala, para não cortar a 1ª sílaba
const BASE_THRESHOLD = 0.008;
const MIN_THRESHOLD = 0.0025; // microfone baixo em quarto silencioso: não é preciso gritar
const MAX_THRESHOLD = 0.06;
const ABOVE_NOISE = 2;

/**
 * Estima o ruído de fundo a partir do áudio recente e calcula o volume mínimo
 * para considerar "voz". Com limiar fixo, um ventilador nunca vira silêncio
 * (a gravação só parava no tempo máximo) e microfone baixo nunca vira voz.
 */
export class NoiseMeter {
  /** @param {number} [size] - quantas janelas de 100 ms lembrar */
  constructor(size = 100) {
    this.size = size;
    this.levels = [];
  }

  /** @param {number} level - RMS de uma janela (0 a 1) */
  push(level) {
    this.levels.push(level);
    if (this.levels.length > this.size) this.levels.shift();
  }

  /** @returns {number} RMS a partir do qual é voz */
  threshold() {
    if (this.levels.length < 10) return BASE_THRESHOLD;
    const sorted = [...this.levels].sort((a, b) => a - b);
    const floor = sorted[Math.floor(sorted.length * 0.2)];
    return Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, floor * ABOVE_NOISE));
  }
}

/**
 * Corta PCM em janelas de 100 ms, juntando sobras entre chunks.
 * @param {number} sampleRate
 * @param {(window: Buffer) => void} onWindow
 * @returns {(chunk: Buffer) => void}
 */
export function createWindower(sampleRate, onWindow) {
  const bytes = Math.floor(sampleRate * (WINDOW_MS / 1000)) * 2;
  let carry = Buffer.alloc(0);
  return (chunk) => {
    carry = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    while (carry.length >= bytes) {
      onWindow(carry.subarray(0, bytes));
      carry = carry.subarray(bytes);
    }
  };
}

/** Erro de captura com motivo legível por código. */
export class CaptureError extends Error {
  /**
   * @param {"aborted"|"stalled"|"closed"} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'CaptureError';
    this.code = code;
  }
}

/**
 * Grava uma "frase de comando" a partir de um stream PCM 16-bit LE.
 *
 * Termina quando: a pessoa fala e depois fica `silenceMs` em silêncio; ninguém
 * fala por `startTimeoutMs`; ou a fala passa de `maxDurationMs`. Rejeita com
 * CaptureError se o microfone fechar, parar de mandar áudio ou se `signal`
 * abortar. Sem isso a sessão ficava presa para sempre.
 *
 * @param {import('node:events').EventEmitter} stream - emite data / error / end / close / down
 * @param {number} sampleRate
 * @param {{
 *   startTimeoutMs?: number,
 *   maxDurationMs?: number,
 *   silenceMs?: number,
 *   minVoiceMs?: number,
 *   stallMs?: number,
 *   threshold?: number,
 *   noise?: NoiseMeter,
 *   signal?: AbortSignal,
 *   preRoll?: Buffer,
 * }} [opts] - `preRoll`: áudio já ouvido, quando a pessoa interrompeu uma fala
 * @returns {Promise<{ path: string|null, hadVoice: boolean, durationMs: number, reason: "silence"|"max"|"no-voice" }>}
 *   `path` só existe quando houve voz: áudio sem fala não vai para o disco.
 */
export function captureCommandPhrase(stream, sampleRate, opts = {}) {
  const maxDurationMs = opts.maxDurationMs ?? 12000;
  const startTimeoutMs = opts.startTimeoutMs ?? maxDurationMs;
  const silenceMs = opts.silenceMs ?? 1500;
  const minVoiceMs = opts.minVoiceMs ?? 300;
  const stallMs = opts.stallMs ?? 5000;
  const noise = opts.noise ?? new NoiseMeter();
  const { signal } = opts;

  return new Promise((resolve, reject) => {
    let windows = [];
    let totalMs = 0;       // tempo de áudio, não de relógio: chunks chegam em rajadas
    let speechMs = 0;      // duração desde o início da fala
    let voiceMs = 0;
    let quietMs = 0;
    let stallTimer = null;

    const cleanup = () => {
      clearTimeout(stallTimer);
      stream.removeListener('data', onData);
      for (const event of ['error', 'end', 'close', 'down']) stream.removeListener(event, onGone);
      signal?.removeEventListener('abort', onAbort);
    };
    const fail = (err) => { cleanup(); reject(err); };
    const onGone = (err) => fail(new CaptureError('closed', err?.message || 'O microfone parou de enviar áudio.'));
    const onAbort = () => fail(new CaptureError('aborted', 'Captura cancelada.'));
    const armStall = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(
        () => fail(new CaptureError('stalled', 'O microfone está aberto, mas não envia áudio.')),
        stallMs
      );
    };

    let finished = false;
    const finish = (reason) => {
      if (finished) return;
      finished = true;
      cleanup();
      if (reason === 'no-voice') {
        resolve({ path: null, hadVoice: false, durationMs: totalMs, reason });
        return;
      }
      try {
        const dir = path.join(os.tmpdir(), 'jarvis-voz');
        fs.mkdirSync(dir, { recursive: true });
        const outPath = path.join(dir, `cmd-${process.pid}-${Date.now()}.wav`);
        writeWavFile(outPath, boostQuiet(Buffer.concat(windows)), { sampleRate });
        resolve({ path: outPath, hadVoice: true, durationMs: totalMs, reason });
      } catch (err) {
        reject(err);
      }
    };

    const onWindow = (win) => {
      if (finished) return;
      totalMs += WINDOW_MS;
      windows.push(win);

      const level = rmsLevel(win);
      const threshold = opts.threshold ?? noise.threshold();
      noise.push(level);

      if (level > threshold) {
        voiceMs += WINDOW_MS;
        quietMs = 0;
      } else {
        quietMs += WINDOW_MS;
      }

      if (voiceMs > 0) speechMs += WINDOW_MS;
      const spoke = voiceMs >= minVoiceMs;

      if (spoke && quietMs >= silenceMs) return finish('silence');
      if (spoke && speechMs >= maxDurationMs) return finish('max');

      // Um clique ou batida curta não conta como começo de fala.
      if (!spoke && quietMs >= Math.min(silenceMs, 1000)) {
        voiceMs = 0;
        speechMs = 0;
        windows = windows.slice(-PRE_ROLL_WINDOWS);
      }
      if (!spoke && totalMs >= startTimeoutMs) finish('no-voice');
    };

    const feed = createWindower(sampleRate, onWindow);
    const onData = (chunk) => {
      armStall();
      feed(chunk);
      if (finished) clearTimeout(stallTimer);
    };

    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    stream.on('data', onData);
    for (const event of ['error', 'end', 'close', 'down']) stream.on(event, onGone);
    armStall();
    if (opts.preRoll?.length) feed(opts.preRoll);
    if (finished) clearTimeout(stallTimer);
  });
}
