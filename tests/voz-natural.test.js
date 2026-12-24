import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { NeuralVoice, speechParts, voiceOf } from '../src/voice/neural.js';
import { numbersToWords } from '../src/voice/spoken-numbers.js';
import { boostQuiet, rmsLevel } from '../src/voice/wav.js';

describe('voz natural', () => {
  /** Finge o processo Python: grava o arquivo pedido e responde. */
  function engine({ fail = false } = {}) {
    const orders = [];
    const start = jest.fn(() => {
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: jest.fn(() => child.emit('close', 0)) });
      child.stdin.on('data', (d) => { const o = JSON.parse(d); orders.push(o); if (!fail) fs.writeFileSync(o.saida, 'som'); child.stdout.write(`${JSON.stringify({ id: o.id, ok: !fail })}\n`); });
      setImmediate(() => child.stdout.write('{"pronto": true}\n'));
      return child;
    });
    return { orders, start, voice: new NeuralVoice({ start }) };
  }

  test('carrega uma vez, fala números por extenso, repete da memória e não deixa arquivo', async () => {
    const e = engine();
    expect(String(await e.voice.sound('São 15 horas.', 'F1'))).toBe('som');
    await e.voice.sound('São 15 horas.', 'F1');
    expect(e.orders).toHaveLength(1);
    expect(e.orders[0]).toMatchObject({ texto: 'São quinze horas.', voz: 'F1' });
    expect(fs.existsSync(e.orders[0].saida)).toBe(false);
    e.voice.stop();
    await e.voice.sound('Outra frase.');
    expect(e.start).toHaveBeenCalledTimes(2); // caiu: sobe de novo
  });

  test('falha devolve nada, para usar a voz reserva', async () => expect(await engine({ fail: true }).voice.sound('Oi')).toBeNull());

  test('divide a fala longa sem perder palavras; voz desconhecida vira a padrão', () => {
    const text = 'Pronto. Abri o painel e o Thunderbird para você agora mesmo. Há três e-mails novos importantes esperando. Ok!';
    expect(speechParts(text).length).toBeGreaterThan(1);
    expect(speechParts(text).join(' ')).toBe(text);
    expect(speechParts('✔ …')).toEqual([]);
    expect(voiceOf({ vozNatural: 'constructor' })).toBe('M1');
  });

  test('números por extenso', () => {
    expect(numbersToWords('1.000.000')).toBe('um milhão');
    expect(numbersToWords('21')).toBe('vinte e um');
    for (const s of ['às 15:30', 'R$ 12,50', '24/12', '80%', '2.2.0', '16 GB']) expect(numbersToWords(s)).not.toMatch(/\d/);
  });
});

test('voz baixa sobe sem estourar; alta e silêncio ficam iguais', () => {
  const tone = (amp) => { const b = Buffer.alloc(3200); for (let i = 0; i < 1600; i++) b.writeInt16LE(Math.round(Math.sin(i / 5) * amp), i * 2); return b; };
  expect(rmsLevel(boostQuiet(tone(1500)))).toBeGreaterThan(rmsLevel(tone(1500)) * 8);
  const loud = tone(30000);
  expect(boostQuiet(loud)).toBe(loud);
  expect(boostQuiet(Buffer.alloc(3200)).every((b) => b === 0)).toBe(true);
});

describe('escuta e vozes no painel', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-voz-'));
  const old = process.env.JARVIS_DEV_DIR;
  process.env.JARVIS_DEV_DIR = home;
  let close = async () => {};
  afterEach(async () => { await close(); if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old; fs.rmSync(home, { recursive: true, force: true }); });

  test('escuta que cai com erro volta sozinha; desligar é lembrado; vozes só com cookie', async () => {
    const { VoiceLink } = await import('../src/painel/voice.js');
    const { createPanelServer } = await import('../src/painel/server.js');
    const children = [];
    const remember = jest.fn();
    const voice = new VoiceLink({ remember, retryMs: [20], start: () => { const c = Object.assign(new EventEmitter(), { kill() { c.emit('exit', 0); } }); children.push(c); return c; } });
    voice.command('ligar');
    expect(remember).toHaveBeenLastCalledWith(true);
    children[0].emit('exit', 1);
    await new Promise((r) => setTimeout(r, 120));
    expect(children).toHaveLength(2);
    voice.command('desligar');
    children[1].emit('exit', 0);
    expect(remember).toHaveBeenLastCalledWith(false);

    const hub = Object.assign(new EventEmitter(), { busy: false, messages: [{ id: 3, de: 'jarvis', texto: 'Oi' }, { id: 4, de: 'voce', texto: 'segredo' }] });
    const voices = { list: () => ({ instalada: true, atual: 'M1', emUso: true, vozes: [{ id: 'M1', nome: 'a' }] }), choose: jest.fn(), sound: jest.fn(async () => Buffer.from('wav')) };
    const server = createPanelServer({ hub, voice, cards: {}, voices });
    close = async () => { await server.close(); await voice.close(); };
    const { url, port } = await server.listen(0);
    const base = `http://127.0.0.1:${port}`;
    const cookie = (await fetch(url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
    const get = async (p, headers = { cookie }) => (await fetch(base + p, { headers })).status;
    expect(await get('/api/fala?id=3', {})).toBe(403);
    expect([await get('/api/fala?id=3'), await get('/api/fala?id=4'), await get('/api/fala?voz=M1'), await get('/api/fala?voz=X')]).toEqual([200, 404, 200, 400]);
    expect(voices.sound.mock.calls.flat()).not.toContain('segredo');
    const choose = async (voz) => (await fetch(`${base}/api/voz-escolha`, { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ voz }) })).status;
    expect([await choose('M1'), await choose('../x')]).toEqual([200, 400]);
    expect(voices.choose).toHaveBeenCalledTimes(1);
  });
});
