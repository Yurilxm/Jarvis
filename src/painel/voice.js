import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { CLI_PATH } from '../voice/terminal-output.js';
import { readVoiceActivity, readVoiceState, sendVoiceControl } from '../voice/state.js';

const POLL_MS = 400;
const STOP_WAIT_MS = 8000;

/** Acompanha a escuta por voz, rode ela neste painel, em outro terminal ou no início do Windows. */
export class VoiceLink extends EventEmitter {
  constructor({ start = () => spawn(process.execPath, [CLI_PATH, 'voz', '--wake'], { stdio: 'ignore', windowsHide: true, env: { ...process.env, JARVIS_PAINEL: '1' } }) } = {}) {
    super();
    this.start = start;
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

  _refresh() {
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
    if (action === 'ligar') {
      if (!readVoiceActivity() && !this.child) this._launch();
    } else if (readVoiceActivity()) {
      sendVoiceControl(action === 'desligar' ? 'stop' : 'cancel');
    }
    this._refresh();
    return this.current;
  }

  _launch() {
    this.failed = null;
    const child = this.start();
    this.child = child;
    const ended = (code) => {
      if (this.child !== child) return;
      this.child = null;
      if (code !== 0) this.failed = 'A escuta parou com erro. Rode no terminal: jarvis voz --diagnostico';
      this._refresh();
    };
    child.once('error', () => ended(1));
    child.once('exit', ended);
  }

  /** Encerra só a escuta que este painel ligou, dando tempo de ela fechar o Whisper. */
  async close() {
    clearInterval(this.timer);
    const { child } = this;
    if (!child) return;
    const gone = new Promise((resolve) => child.once('exit', resolve));
    sendVoiceControl('stop');
    let timer;
    await Promise.race([gone, new Promise((resolve) => { timer = setTimeout(resolve, STOP_WAIT_MS); })]);
    clearTimeout(timer);
    if (this.child) child.kill();
  }
}
