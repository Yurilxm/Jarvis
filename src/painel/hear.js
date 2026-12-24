import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readVoiceConfig } from '../voice/config.js';
import { checkVoiceDependencies } from '../voice/dependencies.js';
import { createTranscriber, findWhisperServer, WhisperServer } from '../voice/whisper-server.js';
import { DEFAULT_WHISPER_PROMPT, isHallucination } from '../voice/whisper.js';

/**
 * Áudio gravado no celular → texto, com o Whisper deste computador. O áudio
 * não vai para a IA e o arquivo temporário é apagado em seguida.
 */
const IDLE_MS = 5 * 60 * 1000;

let ready = null;
let idle = null;

async function transcriber() {
  if (ready) return ready;
  const deps = checkVoiceDependencies();
  if (!deps.whisper.ok || !deps.model.ok) throw new Error('A voz não está instalada neste computador. Rode: jarvis voz --setup');
  const cfg = readVoiceConfig();
  const options = { whisperPath: deps.whisper.path, modelPath: deps.model.path, language: cfg.language || 'pt', threads: cfg.whisperThreads || 4 };
  const serverPath = findWhisperServer(options.whisperPath);
  let server = serverPath ? new WhisperServer({ ...options, serverPath }) : null;
  if (server && !(await server.start().catch(() => false))) { server.stop(); server = null; }
  return { run: createTranscriber(server, options), stop: () => server?.stop() };
}

export function stopHearing() {
  clearTimeout(idle);
  ready?.then((r) => r.stop(), () => {});
  ready = null;
}

/** Formato e protocolo fixos: um arquivo forjado não faz o ffmpeg abrir outros. */
export function toWav(audio, out, { run = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const child = run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe', '-f', 'matroska', '-i', 'pipe:0', '-t', '60', '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', '-y', out], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    child.once('error', () => reject(new Error('Não achei o ffmpeg neste computador.')));
    child.once('close', (code) => (code === 0 ? resolve() : reject(new Error('Não consegui entender esse áudio.'))));
    child.stdin.on('error', () => {}); // o ffmpeg pode desistir antes do fim
    child.stdin.end(audio);
  });
}

/** @param {Buffer} audio - WebM do navegador @returns {Promise<string>} "" se não havia fala */
export async function hear(audio) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-celular-'));
  try {
    const wav = path.join(dir, 'fala.wav');
    ready ??= transcriber();
    ready.catch(() => { ready = null; });
    const [{ run }] = await Promise.all([ready, toWav(audio, wav)]);
    const text = (await run(wav, { timeoutMs: 60000, prompt: DEFAULT_WHISPER_PROMPT })).trim();
    return isHallucination(text) ? '' : text;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    clearTimeout(idle);
    idle = setTimeout(stopHearing, IDLE_MS); // libera a memória da placa de vídeo
    idle.unref();
  }
}
