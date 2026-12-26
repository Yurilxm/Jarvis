import { execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { CLI_PATH } from '../voice/terminal-output.js';
import { readVoiceActivity, readVoiceState, sendVoiceControl, voiceLeftBehind } from '../voice/state.js';

const POLL_MS = 400;
const STOP_WAIT_MS = 8000;
const RETRY_MS = [3000, 15000, 60000, 300000]; // caiu: volta sozinha, cada vez com mais calma
const STABLE_MS = 120000;
const START_LIMIT_MS = 60000; // carregar o modelo leva poucos segundos
const GONE_LIMIT_MS = 10000; // encerrou a escuta, mas o processo não saiu

/** Só o processo que este painel abriu, com os filhos dele (Whisper, microfone). */
const killTree = (child) => {
  if (process.platform === 'win32' && child.pid) execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else child.kill?.();
};

/** Acompanha a escuta por voz, rode ela neste painel, em outro terminal ou no início do Windows. */
export class VoiceLink extends EventEmitter {
  constructor({ kill = killTree, now = Date.now, remember = () => {}, retryMs = RETRY_MS, start = () => spawn(process.execPath, [CLI_PATH, 'voz', '--wake'], { stdio: 'ignore', windowsHide: true, env: { ...process.env, JARVIS_PAINEL: '1' } }) } = {}) {
    super();
    this.start = start;
    this.kill = kill;
    this.now = now;
    this.remember = remember;
    this.retryMs = retryMs;
    this.tries = 0;
    this.child = null;
    this.current = this._read();
    this.timer = setInterval(() => this._refresh(), POLL_MS);
    this.timer.unref();
  }

  _read() {
    const live = readVoiceActivity();
    if (live) return { voz: readVoiceState().paused ? 'pausado' : live.status };
    return { voz: this.child ? 'iniciando' : 'desligado', ...(this.failed ? { problema: this.failed } : {}) };
  }

  /** Processo preso: sem isto o painel ficava em "Carregando o modelo" para sempre, e o botão não respondia. */
  _unstick() {
    if (!this.child) return;
    if (readVoiceActivity()) { this.seen = true; this.quietSince = this.now(); return; }
    if (this.now() - this.quietSince < (this.seen ? GONE_LIMIT_MS : START_LIMIT_MS)) return;
    const wanted = !this.seen || voiceLeftBehind(); // nem começou, ou travou no meio: volta sozinha
    this._drop();
    if (wanted) { this.failed = 'A escuta travou e vai voltar sozinha em instantes.'; this._again(); }
  }

  _drop() {
    const { child } = this;
    this.child = null;
    if (child) this.kill(child);
  }

  _again() {
    const wait = this.retryMs[Math.min(this.tries++, this.retryMs.length - 1)];
    clearTimeout(this.retry);
    this.retry = setTimeout(() => { if (!this.closed && !this.child && !readVoiceActivity()) this._launch(); }, wait);
    this.retry.unref();
  }

  _refresh() {
    this._unstick();
    const next = this._read();
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    this.current = next;
    this.emit('status', next);
  }

  status() {
    return this.current;
  }

  /** @param {'ligar'|'desligar'|'cancelar'} action */
  command(action) {
    if (action !== 'cancelar') { clearTimeout(this.retry); this.remember(action === 'ligar'); }
    if (action === 'ligar') {
      if (!readVoiceActivity() && !this.child) this._launch();
    } else if (readVoiceActivity()) {
      sendVoiceControl(action === 'desligar' ? 'stop' : 'cancel');
    } else if (action === 'desligar') {
      this.failed = null;
      this._drop(); // ainda carregando: desliga na hora
    }
    this._refresh();
    return this.current;
  }

  /** Conjunto clicado no painel: a escuta faz, fala e já ouve a resposta. @returns {boolean} false se ela não está livre */
  ask(text) {
    if (readVoiceActivity()?.status !== 'aguardando' || readVoiceState().paused) return false;
    sendVoiceControl('ask', { text });
    return true;
  }

  _launch() {
    this.failed = null;
    const child = this.start();
    this.child = child;
    this.seen = false;
    this.quietSince = this.now();
    const since = Date.now();
    const ended = (code) => {
      if (this.child !== child) return;
      this.child = null;
      if (code !== 0 && !this.closed) {
        this.failed = 'A escuta parou com erro e vai tentar voltar sozinha. Se continuar, rode no terminal: jarvis voz --diagnostico';
        if (Date.now() - since > STABLE_MS) this.tries = 0;
        this._again();
      }
      this._refresh();
    };
    child.once('error', () => ended(1));
    child.once('exit', ended);
  }

  /** Encerra só a escuta que este painel ligou, dando tempo de ela fechar o Whisper. */
  async close() {
    this.closed = true;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    const { child } = this;
    if (!child) return;
    const gone = new Promise((resolve) => child.once('exit', resolve));
    sendVoiceControl('stop');
    let timer;
    await Promise.race([gone, new Promise((resolve) => { timer = setTimeout(resolve, STOP_WAIT_MS); })]);
    clearTimeout(timer);
    if (this.child) this.kill(child);
  }
}
