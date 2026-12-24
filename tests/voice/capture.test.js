import { describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { captureCommandPhrase, NoiseMeter } from '../../src/voice/capture.js';

const RATE = 16000;
/** PCM senoidal com a amplitude pedida (0 a 1). */
function pcm(ms, amplitude) {
  const n = (RATE * ms) / 1000;
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / 5) * amplitude * 32767), i * 2);
  return buf;
}
/** Alimenta em pedaços ímpares, como um pipe real. */
function feed(mic, buf, size = 1111) {
  for (let i = 0; i < buf.length; i += size) mic.emit('data', buf.subarray(i, i + size));
}

describe('captureCommandPhrase', () => {
  test('fala seguida de silêncio gera WAV', async () => {
    const mic = new EventEmitter();
    const p = captureCommandPhrase(mic, RATE, { silenceMs: 500 });
    feed(mic, Buffer.concat([pcm(400, 0), pcm(1000, 0.3), pcm(800, 0)]));
    const r = await p;
    expect(r).toMatchObject({ hadVoice: true, reason: 'silence' });
    expect(fs.statSync(r.path).size).toBeGreaterThan(RATE);
    fs.unlinkSync(r.path);
    expect(mic.listenerCount('data')).toBe(0);
  });

  test('silêncio total termina sem arquivo', async () => {
    const mic = new EventEmitter();
    const p = captureCommandPhrase(mic, RATE, { startTimeoutMs: 1000 });
    feed(mic, pcm(1500, 0));
    expect(await p).toMatchObject({ hadVoice: false, path: null, reason: 'no-voice' });
  });

  test('clique curto não conta como fala', async () => {
    const mic = new EventEmitter();
    const p = captureCommandPhrase(mic, RATE, { startTimeoutMs: 2500 });
    feed(mic, Buffer.concat([pcm(100, 0.5), pcm(3000, 0)]));
    expect((await p).hadVoice).toBe(false);
  });

  test('ruído constante de fundo não impede detectar o fim da fala', async () => {
    const noise = new NoiseMeter();
    for (let i = 0; i < 50; i++) noise.push(0.025);
    const mic = new EventEmitter();
    const p = captureCommandPhrase(mic, RATE, { silenceMs: 500, noise });
    feed(mic, Buffer.concat([pcm(1000, 0.4), pcm(1500, 0.035)]));
    const r = await p;
    expect(r.reason).toBe('silence');
    fs.unlinkSync(r.path);
  });

  test('fala sem pausa para no tempo máximo', async () => {
    const mic = new EventEmitter();
    const p = captureCommandPhrase(mic, RATE, { maxDurationMs: 1000 });
    feed(mic, pcm(3000, 0.3));
    const r = await p;
    expect(r.reason).toBe('max');
    fs.unlinkSync(r.path);
  });

  test.each([
    ['microfone cai', (mic) => mic.emit('down', new Error('x')), 'closed'],
    ['stream fecha', (mic) => mic.emit('end'), 'closed'],
    ['microfone aberto sem áudio', () => {}, 'stalled'],
  ])('%s → rejeita em vez de travar', async (_n, act, code) => {
    const mic = new EventEmitter();
    const p = captureCommandPhrase(mic, RATE, { stallMs: 30 });
    act(mic);
    await expect(p).rejects.toMatchObject({ code });
  });

  test('cancelamento', async () => {
    const c = new AbortController();
    const p = captureCommandPhrase(new EventEmitter(), RATE, { signal: c.signal });
    c.abort();
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
  });
});
