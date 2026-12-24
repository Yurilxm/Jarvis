import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dataPath } from '../config/paths.js';
import { numbersToWords } from './spoken-numbers.js';

/**
 * Voz natural (Supertonic), no próprio computador: o que o Jarvis fala pode ter
 * e-mail ou agenda, então o texto não vai para serviço nenhum. O modelo fica
 * carregado em um processo Python; uma frase curta sai em meio segundo.
 */
const SCRIPT = fileURLToPath(new URL('../../scripts/voz_neural.py', import.meta.url));
const PACKAGE = 'supertonic==1.3.1';
export const VOICES = { M1: 'Masculina 1', M2: 'Masculina 2', M3: 'Masculina 3', M4: 'Masculina 4', M5: 'Masculina 5', F1: 'Feminina 1', F2: 'Feminina 2', F3: 'Feminina 3', F4: 'Feminina 4', F5: 'Feminina 5' };
export const DEFAULT_VOICE = 'M1';
const START_MS = 60000;
const SPEECH_MS = 30000;
const REMEMBERED = 24;

const folder = () => dataPath('voz-natural');
const python = () => path.join(folder(), process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const marker = () => path.join(folder(), 'pronto');
export const neuralInstalled = () => fs.existsSync(marker()) && fs.existsSync(python());
export const voiceOf = (cfg = {}) => (Object.hasOwn(VOICES, cfg.vozNatural ?? '') ? cfg.vozNatural : DEFAULT_VOICE);

const run = (cmd, args) => new Promise((resolve, reject) => {
  const child = spawn(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, env: { ...process.env, HF_HUB_DISABLE_XET: '1' } });
  child.once('error', () => reject(new Error(`Não consegui rodar ${path.basename(cmd)}.`)));
  child.once('close', (code) => (code === 0 ? resolve() : reject(new Error('A instalação da voz falhou. Confira a internet e tente de novo.'))));
});

/** Ambiente Python só da voz: não mexe nos pacotes da pessoa. Baixa cerca de 400 MB. */
export async function installNeural({ cmd = 'python3', args = [] } = {}) {
  fs.rmSync(marker(), { force: true });
  await run(cmd, [...args, '-m', 'venv', folder()]);
  await run(python(), ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', PACKAGE]);
  await run(python(), [SCRIPT, '--baixar']);
  fs.writeFileSync(marker(), PACKAGE);
}

/** Frases curtas saem na hora; as longas, em partes, para a primeira não esperar o resto. */
export function speechParts(text) {
  const parts = [];
  for (const s of String(text).match(/[^.!?;]+[.!?;]*\s*/g) ?? []) {
    if (parts.length && (parts.at(-1).length < 40 || s.trim().length < 12)) parts[parts.length - 1] += s;
    else parts.push(s);
  }
  return parts.map((p) => p.trim()).filter((p) => /[\p{L}\d]/u.test(p));
}

export class NeuralVoice {
  constructor({ start = () => spawn(python(), ['-u', SCRIPT], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } }), idleMs = 0 } = {}) {
    this.start = start;
    this.idleMs = idleMs;
    this.waiting = new Map();
    this.sounds = new Map();
    this.count = 0;
  }

  /** Deixa o modelo carregado antes da primeira fala. */
  warm() {
    if (this.ready) return this.ready;
    const child = this.start();
    this.child = child;
    const gone = () => {
      if (this.child !== child) return;
      this.child = null;
      this.ready = null;
      for (const done of this.waiting.values()) done(false);
      this.waiting.clear();
    };
    this.ready = new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill(); resolve(false); }, START_MS);
      const settle = (ok) => { clearTimeout(timer); resolve(ok); };
      child.once('error', () => { gone(); settle(false); });
      child.once('close', () => { gone(); settle(false); });
      child.stdin.on('error', () => {});
      createInterface({ input: child.stdout }).on('line', (line) => {
        let data;
        try { data = JSON.parse(line); } catch { return; }
        if (data.pronto) settle(true);
        else this.waiting.get(data.id)?.(Boolean(data.ok));
      });
    });
    child.unref?.();
    for (const pipe of [child.stdin, child.stdout]) pipe.unref?.(); // não segura o programa aberto
    return this.ready;
  }

  /** @returns {Promise<Buffer|null>} WAV, ou null se não deu */
  async sound(text, voice = DEFAULT_VOICE) {
    const words = numbersToWords(text);
    const key = `${voice}|${words}`;
    if (this.sounds.has(key)) return this.sounds.get(key);
    clearTimeout(this.idle);
    if (!(await this.warm())) return null;
    const dir = path.join(os.tmpdir(), 'jarvis-voz');
    fs.mkdirSync(dir, { recursive: true });
    const id = ++this.count;
    const saida = path.join(dir, `natural-${process.pid}-${id}.wav`);
    try {
      const ok = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), SPEECH_MS);
        this.waiting.set(id, (done) => { clearTimeout(timer); resolve(done); });
        this.child?.stdin.write(`${JSON.stringify({ id, texto: words, voz: voice, saida })}\n`);
      });
      if (!ok) return null;
      const wav = fs.readFileSync(saida);
      // Só o que se repete sempre ("Mais alguma coisa?"), e só na memória
      if (words.length <= 40) {
        this.sounds.set(key, wav);
        if (this.sounds.size > REMEMBERED) this.sounds.delete(this.sounds.keys().next().value);
      }
      return wav;
    } catch {
      return null;
    } finally {
      this.waiting.delete(id);
      fs.rmSync(saida, { force: true });
      if (this.idleMs) { this.idle = setTimeout(() => this.stop(), this.idleMs); this.idle.unref(); }
    }
  }

  stop() {
    clearTimeout(this.idle);
    this.child?.kill();
  }
}

let shared = null;
export const neuralVoice = (opts) => (shared ??= new NeuralVoice(opts));
export const stopNeural = () => { shared?.stop(); };
