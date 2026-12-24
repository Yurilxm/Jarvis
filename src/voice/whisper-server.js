import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { parseWhisperOutput, transcribeWithWhisper } from './whisper.js';

const START_TIMEOUT_MS = 30000;
const RESTART_AFTER_MS = 30000;

/** Executável do servidor ao lado do whisper-cli, se a instalação o tiver. */
export function findWhisperServer(whisperPath) {
  if (!whisperPath) return null;
  const file = path.join(path.dirname(whisperPath), process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server');
  return fs.existsSync(file) ? file : null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/**
 * whisper-server local, com o modelo sempre carregado. O whisper-cli recarrega
 * o modelo a cada frase, o que custava mais de um segundo por comando.
 *
 * Escuta só em 127.0.0.1, em porta e caminho sorteados. Se cair, `transcribe`
 * rejeita (quem chama usa o CLI) e o servidor é religado em segundo plano.
 */
export class WhisperServer {
  /** @param {{ serverPath: string, modelPath: string, language?: string, threads?: number, extraArgs?: string[] }} opts */
  constructor(opts) {
    this.opts = opts;
    this.ready = false;
    this.gpu = false;
    this.child = null;
    this.stopped = false;
    this.startedAt = 0;
  }

  /** @returns {Promise<boolean>} true quando aceitar pedidos */
  async start() {
    const { serverPath, modelPath, language = 'pt', threads = 4, extraArgs = [] } = this.opts;
    this.startedAt = Date.now();
    const port = await freePort();
    if (this.stopped) return false;
    const route = '/' + randomBytes(12).toString('hex');
    const child = spawn(serverPath, [
      ...extraArgs, '-m', modelPath, '--host', '127.0.0.1', '--port', String(port),
      '--inference-path', route, '-l', language, '-t', String(threads), '-nt',
    ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    this.child = child;
    child.stderr.setEncoding('utf-8');
    child.stderr.on('data', (text) => {
      if (/using (Vulkan|CUDA|Metal)\S* backend/i.test(text)) this.gpu = true;
    });
    let alive = true;
    const gone = () => {
      alive = false;
      if (this.child === child) { this.child = null; this.ready = false; }
    };
    child.on('error', gone);
    child.on('exit', gone);

    this.url = `http://127.0.0.1:${port}${route}`;
    while (alive && Date.now() - this.startedAt < START_TIMEOUT_MS) {
      try {
        await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) });
        this.ready = alive;
        return this.ready;
      } catch {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    if (this.child === child) child.kill();
    return false;
  }

  /**
   * @param {string} wavPath
   * @param {{ prompt?: string, fast?: boolean, signal?: AbortSignal, timeoutMs?: number }} [opts]
   * @returns {Promise<string>}
   */
  async transcribe(wavPath, { prompt, fast = false, signal, timeoutMs = 60000 } = {}) {
    if (!this.ready) {
      if (!this.stopped && !this.child && Date.now() - this.startedAt > RESTART_AFTER_MS) this.start().catch(() => {});
      throw new Error('whisper-server não está pronto');
    }
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(wavPath)]), 'fala.wav');
    form.append('response_format', 'json');
    form.append('temperature', '0');
    if (fast) form.append('temperature_inc', '0');
    if (prompt) form.append('prompt', prompt);
    const timeout = AbortSignal.timeout(timeoutMs);
    const res = await fetch(this.url, { method: 'POST', body: form, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!res.ok) throw new Error(`whisper-server respondeu ${res.status}`);
    const data = await res.json();
    if (typeof data.text !== 'string') throw new Error('whisper-server não devolveu texto');
    return parseWhisperOutput(data.text);
  }

  stop() {
    this.stopped = true;
    this.ready = false;
    this.child?.kill();
    this.child = null;
  }
}

/**
 * Transcreve pelo servidor e, se ele falhar, pelo whisper-cli.
 * @param {WhisperServer|null} server
 * @param {object} cliOptions - ver transcribeWithWhisper
 * @returns {(wavPath: string, opts?: object) => Promise<string>}
 */
export function createTranscriber(server, cliOptions, cli = transcribeWithWhisper) {
  return async (wavPath, opts = {}) => {
    if (server) {
      try {
        return await server.transcribe(wavPath, opts);
      } catch {
        if (opts.signal?.aborted) throw Object.assign(new Error('Transcrição cancelada.'), { code: 'aborted' });
      }
    }
    return (await cli(wavPath, { ...cliOptions, ...opts })).text;
  };
}
