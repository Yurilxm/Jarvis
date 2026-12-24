import { EventEmitter } from "node:events";

const DELAYS_MS = [1000, 2000, 5000, 10000, 30000];
const STABLE_MS = 15000;
const MIC_SILENT_MS = 10000;

/**
 * Mantém um recurso externo de pé (microfone, reconhecedor): quando ele cai,
 * recria com espera crescente. O contador de falhas zera depois de um período
 * estável, então quedas esporádicas não se acumulam até o limite.
 *
 * Eventos:
 *   'up'      recurso criado (argumento: o recurso)
 *   'down'    caiu; nova tentativa agendada (Error, { attempt, delayMs })
 *   'giveup'  passou de `maxFailures` (Error)
 */
export class Supervisor extends EventEmitter {
  /**
   * @param {{
   *   start: (onEnd: (err: Error) => void) => object,
   *   stop: (resource: object) => void,
   *   maxFailures?: number,
   *   delays?: number[],
   *   stableMs?: number,
   *   manualUp?: boolean,
   * }} opts - com `manualUp`, quem cria o recurso emite 'up' quando ele funciona
   */
  constructor({ start, stop, maxFailures = Infinity, delays = DELAYS_MS, stableMs = STABLE_MS, manualUp = false }) {
    super();
    this._start = start;
    this._stop = stop;
    this.manualUp = manualUp;
    this.maxFailures = maxFailures;
    this.delays = delays;
    this.stableMs = stableMs;
    this.failures = 0;
    this.current = null;
    this.running = false;
    this._timers = new Set();
  }

  start() {
    this.running = true;
    this._launch();
  }

  _later(fn, ms) {
    const timer = setTimeout(() => { this._timers.delete(timer); fn(); }, ms);
    this._timers.add(timer);
    return timer;
  }

  _launch() {
    if (!this.running) return;
    let ended = false;
    let stable = null;
    const onEnd = (err) => {
      if (ended) return;
      ended = true;
      clearTimeout(stable);
      this._timers.delete(stable);
      this._handleEnd(err instanceof Error ? err : new Error("encerrou inesperadamente"));
    };

    let resource;
    try {
      resource = this._start(onEnd);
    } catch (err) {
      onEnd(err);
      return;
    }
    if (ended) return;
    this.current = resource;
    stable = this._later(() => { this.failures = 0; }, this.stableMs);
    if (!this.manualUp) this.emit("up", resource);
  }

  _handleEnd(err) {
    this.current = null;
    if (!this.running) return;
    this.failures += 1;
    if (this.failures > this.maxFailures) {
      this.running = false;
      this.emit("giveup", err);
      return;
    }
    const delayMs = this.delays[Math.min(this.failures, this.delays.length) - 1];
    this._later(() => this._launch(), delayMs);
    this.emit("down", err, { attempt: this.failures, delayMs });
  }

  stop() {
    this.running = false;
    for (const timer of this._timers) clearTimeout(timer);
    this._timers.clear();
    if (this.current) {
      const resource = this.current;
      this.current = null;
      try { this._stop(resource); } catch { /* já encerrou */ }
    }
  }
}

/**
 * Microfone com reconexão. Emite 'data' (PCM), 'down' e 'up'. Quem consome
 * assina aqui uma vez só; a troca do processo gravador é transparente.
 * Um vigia reinicia o gravador que continua aberto sem mandar áudio (acontece
 * ao desconectar um microfone USB ou quando o PC volta da suspensão).
 *
 * @param {() => { stream: import('node:stream').Readable, stop: () => void, onEnd: (cb: (err: Error) => void) => void }} open
 * @param {{ silentMs?: number }} [opts] - mais as opções do Supervisor
 * @returns {Supervisor}
 */
export function createMicrophone(open, { silentMs = MIC_SILENT_MS, ...opts } = {}) {
  const mic = new Supervisor({
    ...opts,
    manualUp: true, // o gravador abre e só depois descobre que não há microfone
    start(onEnd) {
      const audio = open();
      let heard = false;
      let lastData = Date.now();
      const watchdog = setInterval(() => {
        if (Date.now() - lastData < silentMs) return;
        end(new Error("O microfone parou de enviar áudio."));
        audio.stop();
      }, Math.max(50, silentMs / 4));
      const end = (err) => {
        clearInterval(watchdog);
        onEnd(err);
      };
      audio.stream.on("data", (chunk) => {
        lastData = Date.now();
        if (!heard) {
          heard = true;
          mic.emit("up", audio);
        }
        mic.emit("data", chunk);
      });
      audio.stream.on("error", end);
      audio.onEnd(end);
      return { stop() { clearInterval(watchdog); audio.stop(); } };
    },
    stop: (audio) => audio.stop(),
  });
  return mic;
}

/**
 * Reconhecedor Vosk com reconexão. Repassa 'wake', 'cancel' e 'resume' e
 * reaplica o modo atual quando o processo Python é recriado.
 *
 * @param {() => object} open - cria um listener (createVoskListener)
 * @param {object} [opts]
 * @returns {Supervisor & { write: (chunk: Buffer) => void, setMode: (mode: string) => void }}
 */
export function createRecognizer(open, opts = {}) {
  let mode = "wake";
  let lastLog = "";
  const rec = new Supervisor({
    maxFailures: 5,
    ...opts,
    start(onEnd) {
      const listener = open();
      for (const event of ["wake", "cancel", "resume"]) {
        listener.on(event, () => rec.emit(event));
      }
      listener.on("log", (line) => { lastLog = String(line).split("\n").pop(); });
      listener.on("ready", () => {
        listener.setMode(mode);
        rec.emit("ready");
      });
      listener.on("close", (_code, err) =>
        onEnd(err || new Error(lastLog || "o reconhecedor (Vosk) encerrou")));
      return listener;
    },
    stop: (listener) => listener.stop(),
  });
  rec.write = (chunk) => rec.current?.write(chunk);
  rec.setMode = (next) => {
    mode = next;
    rec.current?.setMode(next);
  };
  return rec;
}
