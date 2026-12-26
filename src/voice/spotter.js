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
const NEAR_PEAK = 0.45;
const MAX_CALL = 12;           // 1,2 s: "Ei, Jarvis"
const PADDING = Buffer.alloc(9600);
const SPOTTER_MODELS = ["ggml-base.bin", "ggml-tiny.bin"];

/** Sem a dica, o Whisper escreve "Davis" ou "já vi" no lugar de "Jarvis". */
export const SPOTTER_PROMPT = "Jarvis, tá aí? Ei, Jarvis. Oi Jarvis, bom dia.";

/** "Na garagem buscar a Jarvis", "Jarvis é muito engraçado": o Whisper ouviu outra palavra, ou falam dele. Chamado tem vírgula. */
const ABOUT_HIM = /\b(?:a|as|da|na|pela|uma) jarv\w+|\bjarv\w+ (?:e|era|foi) \w/;
/** Frase cortada no meio que acaba em "Jarvis": pode ser "já lavei". O trecho seguinte repete o fim e decide. */
const CUT_SHORT = /(?:\w+\W+){4,}jarv\w+\W*$/;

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
  if (!isWakeWordMatch(norm.replace(/(?<=\w\W+)(?<!^\W*(?:ei|oi|o|e|ola|hey|ai)\W+)jardi(?:m|ns)\b|^\W*[oa] jardi(?:m|ns)(?=\W+\w+\W+\w)/g, ' '))) return null;
  if (mode === "wake" && ABOUT_HIM.test(norm)) return null;
  if (mode === "resume") return RESUME.test(norm) ? "resume" : null;
  if (mode === "cancel") return CANCEL.test(norm) ? "cancel" : null;
  return "wake";
}

/**
 * Com alguém conversando ao fundo, o Whisper escreve só a conversa. Este é o
 * pedaço mais alto do trecho, onde está quem fala perto do microfone.
 * @returns {Buffer|null} null se não há um pedaço curto que se destaque
 */
export function loudPart(segment) {
  const size = SAMPLE_RATE * WINDOW_MS / 1000 * 2;
  const levels = Array.from({ length: Math.floor(segment.length / size) }, (_, i) => rmsLevel(segment.subarray(i * size, (i + 1) * size)));
  const cut = Math.max(...levels) * NEAR_PEAK;
  const from = levels.findIndex((l) => l >= cut);
  const to = levels.findLastIndex((l) => l >= cut) + 1;
  if (to - from < 2 || to - from > MAX_CALL || levels.length - (to - from) < 6) return null;
  return segment.subarray(Math.max(0, from - 2) * size, Math.min(levels.length, to + 2) * size);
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
    if (segment) this._enqueue(segment, tail.length > 0);
  }

  _enqueue(segment, cut = false) {
    this.next = segment;
    this.nextCut = cut;
    if (!this.busy) this._drain();
  }

  async _drain() {
    this.busy = true;
    while (this.next) {
      const segment = this.next;
      const epoch = this.epoch;
      const cut = this.nextCut;
      this.next = null;
      const event = await this._check(segment, cut);
      if (event && epoch === this.epoch) this.emit(event);
    }
    this.busy = false;
  }

  async _check(segment, cut = false) {
    const wavPath = path.join(os.tmpdir(), "jarvis-voz", `cmd-chamado-${process.pid}.wav`);
    try {
      fs.mkdirSync(path.dirname(wavPath), { recursive: true });
      const hear = async (pcm) => {
        writeWavFile(wavPath, Buffer.concat([PADDING, boostQuiet(pcm), PADDING]), { sampleRate: SAMPLE_RATE });
        const text = await this.transcribe(wavPath);
        return cut && this.mode === "wake" && CUT_SHORT.test(normalizeText(text)) ? null : spotEvent(text, this.mode);
      };
      const event = await hear(segment);
      const near = event || this.mode !== "wake" ? null : loudPart(segment);
      return event ?? (near ? await hear(near) : null);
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
