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
/** Televisão também é voz, mas chega mais baixa que quem fala com o Jarvis. O corte fica logo acima dela, no máximo nesta parte do volume da pessoa. */
export const NEAR_VOICE = 0.5;
/** Antes de a pessoa falar só se sabe o volume do chamado, e ela pode falar mais baixo que ao chamar. */
const NEAR_START = 0.4;
/** Conversa que começa e para não entra na medida do ambiente: quem está longe do microfone fica abaixo destas partes do volume da pessoa. */
const FAR_START = 0.2;
const FAR_VOICE = 0.12;
const ABOVE_OTHERS = 1.8;
const SUSTAINED = 5;

/** O volume mais alto mantido por meio segundo: a voz da pessoa, e não uma batida. @param {number[]} levels */
export function voiceLevel(levels) {
  let best = 0;
  for (let i = 0; i + SUSTAINED <= levels.length; i++) best = Math.max(best, levels.slice(i, i + SUSTAINED).sort((a, b) => a - b)[SUSTAINED >> 1]);
  return best;
}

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
    this.others = [];
  }

  /** @param {number} level - RMS de uma janela (0 a 1) @param {boolean} [own] - é a pessoa falando com o Jarvis */
  push(level, own = false) {
    if (!own && this.others.push(level) > this.size) this.others.shift();
    this.levels.push(level);
    if (this.levels.length > this.size) this.levels.shift();
  }

  /** Volume do que toca no ambiente (televisão, conversa), sem a pessoa. */
  background() {
    if (this.others.length < 10) return 0;
    return [...this.others].sort((a, b) => a - b)[Math.floor(this.others.length * 0.75)];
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
 *   voiceLevel?: number,
 *   near?: number,
 *   farStart?: number,
 * }} [opts] - `preRoll`: áudio já ouvido, quando a pessoa interrompeu uma fala;
 *   `voiceLevel`: volume com que ela chamou; `near`: ver NEAR_VOICE; `farStart`: parte desse volume que já conta como começo de fala
 * @returns {Promise<{ path: string|null, level?: number, hadVoice: boolean, durationMs: number, reason: "silence"|"max"|"no-voice" }>}
 *   `path` só existe quando houve voz: áudio sem fala não vai para o disco.
 */
export function captureCommandPhrase(stream, sampleRate, opts = {}) {
  const maxDurationMs = opts.maxDurationMs ?? 12000;
  const startTimeoutMs = opts.startTimeoutMs ?? maxDurationMs;
  const silenceMs = opts.silenceMs ?? 1500;
  const minVoiceMs = opts.minVoiceMs ?? 300;
  const stallMs = opts.stallMs ?? 5000;
  const noise = opts.noise ?? new NoiseMeter();
  const near = opts.near ?? NEAR_VOICE;
  // Em silêncio o corte é zero: quem baixa a voz no fim da frase não perde o fim
  const others = noise.background() * ABOVE_OTHERS;
  const start = near ? Math.min(others, (opts.voiceLevel ?? 0) * NEAR_START) : 0;
  // Só para começar: depois, quem baixa a voz continua sendo ouvido
  const far = near ? (opts.voiceLevel ?? 0) * (opts.farStart ?? FAR_START) : 0;
  const { signal } = opts;

  return new Promise((resolve, reject) => {
    let windows = [];
    let levels = [];
    let loud = 0;          // volume de quem está falando
    const gate = () => Math.max(Math.min(others, loud * near), near ? loud * FAR_VOICE : 0);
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
    const rest = []; // o que já veio depois do fim: é o começo da próxima fala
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
        // O que a televisão disse antes e depois não vai para a transcrição
        const from = Math.max(0, levels.findIndex((l) => l > gate()) - PRE_ROLL_WINDOWS);
        const to = levels.findLastIndex((l) => l > gate()) + 1 + PRE_ROLL_WINDOWS;
        writeWavFile(outPath, boostQuiet(Buffer.concat(gate() > noise.threshold() ? windows.slice(from, to) : windows)), { sampleRate });
        resolve({ rest, path: outPath, level: loud, hadVoice: true, durationMs: totalMs, reason });
      } catch (err) {
        reject(err);
      }
    };

    const onWindow = (win) => {
      if (finished) { rest.push(win); return; }
      totalMs += WINDOW_MS;
      windows.push(win);

      const level = rmsLevel(win);
      levels.push(level);
      loud = Math.max(loud, voiceLevel(levels.slice(-SUSTAINED)));
      const threshold = Math.max(opts.threshold ?? noise.threshold(), start, voiceMs >= minVoiceMs ? gate() : far);
      noise.push(level, voiceMs >= minVoiceMs && level > threshold);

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
        levels = levels.slice(-PRE_ROLL_WINDOWS);
        loud = 0;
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
