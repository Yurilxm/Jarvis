import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { writeWavFile } from './wav.js';

/**
 * Whisper acelerado pela placa de vídeo (Vulkan: AMD, Intel e NVIDIA).
 *
 * O whisper.cpp não publica versão Vulkan para Windows, e as que existem são
 * de terceiros desconhecidos. Aqui o executável oficial é combinado com as
 * bibliotecas ggml do llama.cpp, que é do mesmo projeto (ggml-org) e usa a
 * mesma versão, ggml 1.0.0. Versões e hashes são fixos: ao trocar um, confira
 * GGML_VERSION nos dois repositórios e rode a verificação.
 */
export const GPU_FILES = {
  whisper: {
    file: 'whisper-b5907-x64.zip',
    url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
    sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
  },
  ggml: {
    file: 'llama-b12388-vulkan-x64.zip',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12388/llama-b12388-bin-win-vulkan-x64.zip',
    sha256: '3c9d94f4286078959c4caa84a6d55f0c997032b6cb87005fc5e3ec2795822ec9',
  },
  model: {
    file: 'ggml-large-v3-turbo-q5_0.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
  },
};

export function sha256File(file) {
  const hash = createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(4 * 1024 * 1024);
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

/**
 * Baixa (ou reaproveita) um arquivo e só o aceita com o hash esperado.
 * @returns {Promise<string>} caminho
 */
export async function fetchVerified(item, dir, download) {
  const dest = path.join(dir, item.file);
  if (fs.existsSync(dest) && sha256File(dest) === item.sha256) return dest;
  const partial = dest + '.parte';
  fs.mkdirSync(dir, { recursive: true });
  await download(item.url, partial);
  if (sha256File(partial) !== item.sha256) {
    fs.rmSync(partial, { force: true });
    throw new Error(`${item.file} veio diferente do esperado e foi descartado.`);
  }
  fs.renameSync(partial, dest);
  return dest;
}

/** Arquivos aproveitados de cada pacote. O backend de rede (rpc) fica fora. */
export function pickBundleFiles(whisperNames, ggmlNames) {
  return {
    whisper: whisperNames.filter((n) => /^(whisper-(cli|server)\.exe|whisper\.dll|SDL2\.dll)$/i.test(n)),
    ggml: ggmlNames.filter((n) => /^(ggml.*|libomp.*)\.dll$/i.test(n) && !/rpc/i.test(n)),
  };
}

/** @returns {boolean} a transcrição de teste rodou na placa de vídeo */
export function verifyGpu(cliPath, modelPath) {
  const wav = path.join(os.tmpdir(), `jarvis-gpu-${process.pid}.wav`);
  writeWavFile(wav, Buffer.alloc(32000), { sampleRate: 16000 });
  try {
    const r = spawnSync(cliPath, ['-m', modelPath, '-l', 'pt', '-nt', '-f', wav], { encoding: 'utf-8', timeout: 90000, windowsHide: true });
    return r.status === 0 && /using Vulkan\S* backend/i.test(r.stderr);
  } finally {
    fs.rmSync(wav, { force: true });
  }
}

/**
 * Monta a instalação e confere que ela usa a placa. A instalação atual e a
 * configuração só mudam se tudo passar (quem chama grava a configuração).
 *
 * @param {{ modelsDir: string, download: Function, extract: Function, onStep?: (text: string) => void, verify?: Function }} deps
 * @returns {Promise<{ whisperPath: string, modelPath: string }>}
 */
export async function installGpuWhisper({ modelsDir, download, extract, onStep = () => {}, verify = verifyGpu }) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('A versão com placa de vídeo só está disponível para Windows x64.');
  const cache = dataPath('downloads');
  onStep('Baixando o Whisper (cerca de 50 MB)...');
  const whisperZip = await fetchVerified(GPU_FILES.whisper, cache, download);
  const ggmlZip = await fetchVerified(GPU_FILES.ggml, cache, download);
  onStep('Baixando o modelo large-v3-turbo (cerca de 550 MB)...');
  const modelPath = await fetchVerified(GPU_FILES.model, modelsDir, download);

  onStep('Montando a instalação...');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-gpu-'));
  const target = dataPath('whisper-gpu');
  try {
    const locate = (zip, name, marker) => {
      const dir = path.join(work, name);
      extract(zip, dir);
      const found = fs.readdirSync(dir, { recursive: true }).map(String).find((f) => path.basename(f) === marker);
      if (!found) throw new Error(`Pacote inesperado: falta ${marker}.`);
      return path.dirname(path.join(dir, found));
    };
    const from = { whisper: locate(whisperZip, 'w', 'whisper-server.exe'), ggml: locate(ggmlZip, 'g', 'ggml-vulkan.dll') };
    const picked = pickBundleFiles(fs.readdirSync(from.whisper), fs.readdirSync(from.ggml));
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    for (const key of ['whisper', 'ggml']) {
      for (const name of picked[key]) fs.copyFileSync(path.join(from[key], name), path.join(target, name));
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }

  onStep('Testando a placa de vídeo...');
  const whisperPath = path.join(target, 'whisper-cli.exe');
  if (!verify(whisperPath, modelPath)) throw new Error('O Whisper não conseguiu usar a placa de vídeo. A configuração atual foi mantida.');
  return { whisperPath, modelPath };
}
