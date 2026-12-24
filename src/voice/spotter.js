import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NoiseMeter, createWindower } from "./capture.js";
import { boostQuiet, writeWavFile, rmsLevel } from "./wav.js";
import { listWhisperModels } from "./dependencies.js";
import { isWakeWordMatch, normalizeText } from "./vosk/wakewords.js";

const SAMPLE_RATE = 16000;
const WINDOW_MS = 100;
const PRE_ROLL = 3;
const MIN_VOICE = 3;          // 300 ms de voz para valer a pena transcrever
const END_SILENCE = 5;        // 500 ms de silêncio encerram o trecho
const MAX_WINDOWS = 30;       // 3 s: o chamado vem no começo da frase
const OVERLAP = 8;            // 800 ms, o tempo de dizer "Jarvis"
const PADDING = Buffer.alloc(9600);
const SPOTTER_MODELS = ["ggml-base.bin", "ggml-tiny.bin"];

/** Sem a dica, o Whisper escreve "Davis" ou "já vi" no lugar de "Jarvis". */
export const SPOTTER_PROMPT = "Jarvis, tá aí? Ei, Jarvis. Oi Jarvis, bom dia.";

const RESUME = /\b(volta|voltar|voltou|acorda|acorde|retoma|retornar)\b/;
const CANCEL = /\b(para|pare|parar|chega|quieto|quieta|silencio|basta|cancela|cancelar|interrompe)\b/;

/**
 * Evento correspondente a um texto transcrito, ou null.
 * @param {string} text
 * @param {"wake"|"resume"|"cancel"} mode
 * @returns {"wake"|"resume"|"cancel"|null}
 */
export function spotEvent(text, mode) {
  const norm = normalizeText(text).replace(/\bja a?vis\b/g, 'jarvis'); // "Já avis, que horas são"
  // "Jardim" é como o Vosk escuta "Jarvis"; no meio da frase, o Whisper ouviu jardim mesmo
  if (!isWakeWordMatch(norm.replace(/(?<=\w\W+)(?<!^\W*(?:ei|oi|o|e|ola|hey|ai)\W+)jardi(?:m|ns)\b/g, ' '))) return null;
  if (mode === "resume") return RESUME.test(norm) ? "resume" : null;
  if (mode === "cancel") return CANCEL.test(norm) ? "cancel" : null;
  return "wake";
}

/**
 * Modelo leve do Whisper para o detector. Os maiores levam segundos por
 * trecho e não servem para isto.
 * @param {string} mainModelPath
 * @returns {string|null}
 */
export function findSpotterModel(mainModelPath) {
  const models = listWhisperModels(path.dirname(mainModelPath));
  for (const name of SPOTTER_MODELS) {
    const found = models.find((m) => path.basename(m) === name);
    if (found) return found;
  }
  return null;
}

/**
 * Segundo detector do chamado, com o Whisper, ao lado do Vosk.
 *
 * O modelo pequeno do Vosk em português não tem "jarvis" no vocabulário: ele
 * só acerta quando a pronúncia soa como "jardim" ou "jarbas". Aqui o áudio é
 * cortado em trechos de fala e só eles são transcritos. Em silêncio não há
 * custo de CPU. Um trecho por vez; se chegar outro no meio, vale o mais novo.
 *
 * Emite 'wake', 'resume' e 'cancel', como o reconhecedor Vosk.
 */
export class WakeSpotter extends EventEmitter {
  /** @param {{ transcribe: (wavPath: string) => Promise<string> }} deps */
  constructor({ transcribe }) {
    super();
    this.transcribe = transcribe;
    this.mode = "wake";
    this.noise = new NoiseMeter();
    this.epoch = 0;
    this.busy = false;
    this.next = null;
    this._reset();
    this.write = createWindower(SAMPLE_RATE, (win) => this._window(win));
  }

  _reset() {
    this.windows = [];
    this.voice = 0;
    this.quiet = 0;
  }

  /** Troca o modo e descarta o que foi ouvido no anterior. */
  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.epoch += 1;
    this.next = null;
    this._reset();
  }

  _window(win) {
    const level = rmsLevel(win);
    const speaking = level > this.noise.threshold();
    this.noise.push(level);
    this.windows.push(win);

    if (speaking) {
      this.voice += 1;
      this.quiet = 0;
    } else {
      this.quiet += 1;
    }

    if (this.voice === 0) {
      this.windows = this.windows.slice(-PRE_ROLL);
      return;
    }
    if (this.quiet < END_SILENCE && this.windows.length < MAX_WINDOWS) return;

    const segment = this.voice >= MIN_VOICE ? Buffer.concat(this.windows) : null;
    // Com vídeo tocando não há silêncio: o corte pode cair no meio de "Jarvis", então o fim vale também para o trecho seguinte
    const tail = this.quiet < END_SILENCE ? this.windows.slice(-OVERLAP) : [];
    this._reset();
    this.windows = tail;
    if (segment) this._enqueue(segment);
  }

  _enqueue(segment) {
    this.next = segment;
    if (!this.busy) this._drain();
  }

  async _drain() {
    this.busy = true;
    while (this.next) {
      const segment = this.next;
      const epoch = this.epoch;
      this.next = null;
      const event = await this._check(segment);
      if (event && epoch === this.epoch) this.emit(event);
    }
    this.busy = false;
  }

  async _check(segment) {
    const wavPath = path.join(os.tmpdir(), "jarvis-voz", `cmd-chamado-${process.pid}.wav`);
    try {
      fs.mkdirSync(path.dirname(wavPath), { recursive: true });
      writeWavFile(wavPath, Buffer.concat([PADDING, boostQuiet(segment), PADDING]), { sampleRate: SAMPLE_RATE });
      return spotEvent(await this.transcribe(wavPath), this.mode);
    } catch (err) {
      this.emit("log", err.message);
      return null;
    } finally {
      fs.rmSync(wavPath, { force: true });
    }
  }
}

/**
 * Liga o detector ao reconhecedor: recebe o mesmo áudio e modo, e os eventos
 * saem pelo reconhecedor. A sessão não precisa saber que são dois.
 *
 * @param {object} recognizer - ver createRecognizer
 * @param {WakeSpotter} spotter
 * @returns {object} o próprio recognizer
 */
export function attachSpotter(recognizer, spotter) {
  const { write, setMode } = recognizer;
  recognizer.write = (chunk) => { write(chunk); spotter.write(chunk); };
  recognizer.setMode = (mode) => { setMode(mode); spotter.setMode(mode); };
  for (const event of ["wake", "resume", "cancel"]) spotter.on(event, () => recognizer.emit(event));
  return recognizer;
}
