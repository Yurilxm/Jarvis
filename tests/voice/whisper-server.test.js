import { describe, test, expect, jest, beforeAll, afterAll } from '@jest/globals';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WhisperServer, createTranscriber } from '../../src/voice/whisper-server.js';
import { fetchVerified, pickBundleFiles } from '../../src/voice/gpu-setup.js';

let dir;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-ws-'));
  fs.writeFileSync(path.join(dir, 'a.wav'), 'RIFF');
  // Servidor falso, com os mesmos argumentos do whisper-server
  fs.writeFileSync(path.join(dir, 'falso.mjs'), `
    import http from 'node:http';
    const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
    console.error('whisper_backend_init_gpu: using Vulkan0 backend');
    http.createServer((req, res) => {
      if (req.method === 'GET') return res.end('ok');
      let body = ''; req.on('data', (c) => { body += c; }).on('end', () => {
        if (req.url !== arg('--inference-path')) { res.statusCode = 404; return res.end(); }
        if (body.includes('morre')) process.exit(1);
        if (body.includes('demora')) return;
        res.end(JSON.stringify({ text: ' [BLANK_AUDIO] Status do projeto.\\n' }));
      });
    }).listen(Number(arg('--port')), arg('--host'));`);
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const make = () => new WhisperServer({ serverPath: process.execPath, modelPath: 'm.bin', extraArgs: [path.join(dir, 'falso.mjs')] });
const wav = () => path.join(dir, 'a.wav');

describe('whisper-server', () => {
  test('sobe, transcreve, detecta a placa e encerra', async () => {
    const s = make();
    expect(await s.start()).toBe(true);
    expect(await s.transcribe(wav(), { prompt: 'x' })).toBe('Status do projeto.');
    expect(s.gpu).toBe(true);
    const { child } = s;
    const closed = new Promise((r) => child.once('exit', r));
    s.stop();
    await closed;
    expect(s.ready).toBe(false);
  }, 20000);

  test('se cair no meio, a frase é transcrita pelo CLI', async () => {
    const s = make();
    await s.start();
    const cli = jest.fn(async () => ({ text: 'pelo cli' }));
    const transcribe = createTranscriber(s, { modelPath: 'm' }, cli);
    expect(await transcribe(wav(), { prompt: 'morre' })).toBe('pelo cli');
    s.stop();
  }, 20000);

  test('cancelar não cai para o CLI', async () => {
    const s = make();
    await s.start();
    const cli = jest.fn();
    const c = new AbortController();
    setTimeout(() => c.abort(), 50);
    await expect(createTranscriber(s, {}, cli)(wav(), { prompt: 'demora', signal: c.signal })).rejects.toMatchObject({ code: 'aborted' });
    expect(cli).not.toHaveBeenCalled();
    s.stop();
  }, 20000);

  test('executável que não inicia devolve false', async () => {
    const s = new WhisperServer({ serverPath: path.join(dir, 'nada.exe'), modelPath: 'm' });
    expect(await s.start()).toBe(false);
  });
});

describe('instalação com placa de vídeo', () => {
  test('arquivo com hash errado é descartado', async () => {
    const download = async (_u, dest) => fs.writeFileSync(dest, 'adulterado');
    await expect(fetchVerified({ file: 'x.zip', url: 'u', sha256: '00' }, dir, download)).rejects.toThrow('descartado');
    expect(fs.readdirSync(dir).some((f) => f.startsWith('x.zip'))).toBe(false);
  });

  test('hash certo é aceito e reaproveitado', async () => {
    const sha256 = createHash('sha256').update('bom').digest('hex');
    const download = jest.fn(async (_u, dest) => fs.writeFileSync(dest, 'bom'));
    const item = { file: 'y.zip', url: 'u', sha256 };
    await fetchVerified(item, dir, download);
    await fetchVerified(item, dir, download);
    expect(download).toHaveBeenCalledTimes(1);
  });

  test('só os arquivos necessários entram', () => {
    expect(pickBundleFiles(['whisper-cli.exe', 'whisper-server.exe', 'whisper.dll', 'ggml.dll', 'llama.dll'], ['ggml.dll', 'ggml-vulkan.dll', 'ggml-rpc.dll', 'llama-server.exe', 'libomp.dll']))
      .toEqual({ whisper: ['whisper-cli.exe', 'whisper-server.exe', 'whisper.dll'], ggml: ['ggml.dll', 'ggml-vulkan.dll', 'libomp.dll'] });
  });
});
