import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { WAKE_VARIANTS, normalizeText } from "./wakewords.js";

const WAKE_MARKER = "__WAKE__";
const CANCEL_MARKER = "__CANCEL__";
const RESUME_MARKER = "__RESUME__";
const READY_MARKER = "READY";
const STOPPED_MARKER = "STOPPED";
const MAX_PENDING_BYTES = 16000 * 2 * 5; // 5 s de audio

/**
 * Interpreta uma linha do stdout do script Python.
 * Funcao pura — testavel.
 *
 * @param {string} line
 * @returns {{ type: 'wake' } | { type: 'ready' } | { type: 'stopped' } | { type: 'log', text: string } | null}
 */
export function parseVoskLine(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed) return null;
  if (trimmed === WAKE_MARKER) return { type: "wake" };
  if (trimmed === CANCEL_MARKER) return { type: "cancel" };
  if (trimmed === RESUME_MARKER) return { type: "resume" };
  if (trimmed === READY_MARKER) return { type: "ready" };
  if (trimmed === STOPPED_MARKER) return { type: "stopped" };
  return { type: "log", text: trimmed };
}

/**
 * Cria um listener Vosk. Gerencia o processo Python persistente e
 * expoe metodos para alimentar audio e receber eventos.
 *
 * Eventos:
 *   'ready'   — modelo carregado, pronto para receber audio
 *   'wake'    — wake word detectada
 *   'stopped' — processo encerrou normalmente
 *   'log'     — linha de log qualquer (string)
 *   'close'   — processo encerrou, por queda ou falha ao iniciar (codigo, erro)
 *
 * @param {{
 *   pythonCmd: string,
 *   pythonArgs?: string[],
 *   scriptPath: string,
 *   modelPath: string,
 * }} options
 * @returns {{
 *   on: (event: string, cb: Function) => void,
 *   once: (event: string, cb: Function) => void,
 *   write: (chunk: Buffer|string) => void,
 *   stop: () => void,
 *   isReady: () => boolean,
 *   isStopped: () => boolean,
 * }}
 */
export function createVoskListener(options) {
  const {
    pythonCmd,
    pythonArgs = [],
    scriptPath,
    modelPath,
    extraVariants = [],
  } = options;

  const emitter = new EventEmitter();
  const variants = [...WAKE_VARIANTS, ...extraVariants.map(normalizeText).filter(Boolean)];
  // Espelha env pra que JARVIS_VOSK_DEBUG chegue no Python
  const child = spawn(pythonCmd, [...pythonArgs, scriptPath, modelPath], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, JARVIS_WAKE_VARIANTS: variants.join(","), PYTHONUTF8: "1" },
    windowsHide: true,
  });

  let stdoutBuf = "";
  let ready = false;
  let stopped = false;

  child.stdout.setEncoding("utf-8");
  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk;
    let idx;
    while ((idx = stdoutBuf.indexOf("\n")) !== -1) {
      const raw = stdoutBuf.slice(0, idx);
      stdoutBuf = stdoutBuf.slice(idx + 1);
      const parsed = parseVoskLine(raw);
      if (!parsed) continue;
      if (parsed.type === "wake") emitter.emit("wake");
      else if (parsed.type === "cancel") emitter.emit("cancel");
      else if (parsed.type === "resume") emitter.emit("resume");
      else if (parsed.type === "ready") {
        ready = true;
        emitter.emit("ready");
      } else if (parsed.type === "stopped") {
        emitter.emit("stopped");
      } else if (parsed.type === "log") {
        emitter.emit("log", parsed.text);
      }
    }
  });

  child.stderr.setEncoding("utf-8");
  child.stderr.on("data", (chunk) => {
    emitter.emit("log", String(chunk).trim());
  });

  // EPIPE: o Python morreu entre a checagem e o write; o 'close' cuida do resto.
  child.stdin.on("error", () => {});

  // Spawn que falha pode emitir 'error' sem 'close': unifica em um 'close' so.
  let closed = false;
  const close = (code, err) => {
    if (closed) return;
    closed = true;
    stopped = true;
    emitter.emit("close", code, err || null);
  };
  child.on("error", (err) => close(null, err));
  child.on("close", (code) => close(code));

  return {
    on: (event, cb) => emitter.on(event, cb),
    once: (event, cb) => emitter.once(event, cb),
    off: (event, cb) => emitter.off(event, cb),

    write(chunk) {
      if (stopped || !ready) return;
      if (!child.stdin || !child.stdin.writable) return;
      // Python atrasado: descarta audio em vez de acumular memoria sem limite.
      if (child.stdin.writableLength > MAX_PENDING_BYTES) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      try {
        child.stdin.write(`LEN:${buf.length}\n`);
        child.stdin.write(buf);
      } catch {
        // ignora — processo pode ter encerrado entre o check e o write
      }
    },

    setMode(mode) {
      if (stopped) return;
      if (!child.stdin || !child.stdin.writable) return;
      const m = (mode === "cancel" || mode === "resume") ? mode : "wake";
      try {
        child.stdin.write(`CMD:${m}\n`);
      } catch {
        // ignora
      }
    },

    stop() {
      if (stopped) return;
      stopped = true;
      try { child.stdin.end(); } catch { /* ignore */ }
      setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
      }, 1000).unref();
    },

    isReady: () => ready,
    isStopped: () => stopped,
  };
}
