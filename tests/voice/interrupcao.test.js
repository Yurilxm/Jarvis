import { describe, test, expect, jest, afterEach } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wavLevels, writeWavFile } from '../../src/voice/wav.js';
import { BargeInDetector, soundsLikeEcho } from '../../src/voice/barge-in.js';
import { captureCommandPhrase } from '../../src/voice/capture.js';
import { VoiceSession } from '../../src/voice/session.js';

const run = (d, levels, now) => levels.findIndex((l) => d.push(l, now));

describe('detector', () => {
  const playing = { noise: 0.02, playing: true };
  const echo = Array.from({ length: 40 }, (_, i) => 0.05 + 0.02 * Math.sin(i));

  test('o eco não interrompe; uma voz mais alta, sim, em até meio segundo', () => {
    const d = new BargeInDetector();
    expect(run(d, echo, playing)).toBe(-1);
    d.begin();
    expect(run(d, echo, playing)).toBe(-1);
    expect(run(d, [0.2, 0.18, 0.2, 0.2, 0.2], playing)).toBeLessThan(5);
  });

  test('com fone, sem eco, a voz normal basta; batida curta não', () => {
    const d = new BargeInDetector();
    expect(run(d, Array(20).fill(0.004), playing)).toBe(-1);
    expect(run(d, [0.3, 0.3, 0.004, 0.004, 0.004], playing)).toBe(-1);
    d.begin();
    expect(run(d, [0.04, 0.04, 0.04], playing)).toBe(2);
  });

  test('antes do som sair vale o ruído de fundo; depois de um falso alarme, exige mais', () => {
    const d = new BargeInDetector();
    expect(run(d, [0.05, 0.05, 0.05], { noise: 0.02, playing: false })).toBe(2);
    d.begin();
    run(d, echo, playing);
    const before = d.threshold(0.02);
    d.wasEcho();
    expect(d.threshold(0.02)).toBeGreaterThan(before);
  });
});

describe('sabendo o que está tocando', () => {
  // Som original com sílabas e pausas; o microfone ouve tudo 300 ms depois, em 60% do volume
  const levels = Array.from({ length: 90 }, (_, i) => (i % 9 > 6 ? 0.003 : 0.05 + 0.04 * Math.abs(Math.sin(i * 1.7))));
  const mic = (i, voice = 0) => Math.hypot((levels[i - 3] ?? 0.002) * 0.6, voice);
  const speak = (d, voiceAt = Infinity, voice = 0.055) => { d.begin(); for (let i = 0; i < levels.length; i++) if (d.push(mic(i, i >= voiceAt ? voice : 0), { noise: 0.01, playing: true, reference: { levels, at: i * 100 + 50 } })) return i; return -1; };
  test('voz no mesmo volume da caixa corta; só o eco, não', () => {
    const d = new BargeInDetector();
    expect(speak(d)).toBe(-1);
    expect(speak(d)).toBe(-1);
    const at = speak(d, 40);
    expect(at).toBeGreaterThanOrEqual(40);
    expect(at).toBeLessThan(55);
  });
  test('um alarme falso não deixa surdo para sempre', () => {
    const d = new BargeInDetector();
    for (let i = 0; i < 8; i++) d.wasEcho();
    for (let i = 0; i < 7; i++) speak(d);
    expect(speak(d, 40)).toBeGreaterThanOrEqual(40);
  });
});

test('volume de um WAV a cada 100 ms', () => {
  const file = path.join(os.tmpdir(), `nivel-${process.pid}.wav`);
  const pcm = Buffer.alloc(6400);
  for (let i = 3200; i < 6400; i += 2) pcm.writeInt16LE(16384, i);
  writeWavFile(file, pcm);
  expect(wavLevels(fs.readFileSync(file)).map((v) => Math.round(v * 10))).toEqual([0, 5]);
  fs.rmSync(file);
  expect(wavLevels(Buffer.from('nada'))).toBeNull();
});

test('reconhece a própria fala', () => {
  const said = 'Você tem 3 tarefas ativas. Mais alguma coisa?';
  expect(soundsLikeEcho('tem três tarefas ativas mais alguma coisa', said)).toBe(true);
  expect(soundsLikeEcho('mais alguma coisa', said)).toBe(true);
  expect(soundsLikeEcho('', said)).toBe(true);
  expect(soundsLikeEcho('quais e-mails eu tenho', said)).toBe(false);
});

test('a captura aproveita o que já foi dito antes de ela começar', async () => {
  const stream = new EventEmitter();
  const loud = Buffer.alloc(3200 * 4);
  for (let i = 0; i < loud.length; i += 2) loud.writeInt16LE(i % 4 ? 9000 : -9000, i);
  const done = captureCommandPhrase(stream, 16000, { preRoll: loud, silenceMs: 500, startTimeoutMs: 1000 });
  stream.emit('data', Buffer.alloc(3200 * 6));
  const { hadVoice, path } = await done;
  expect(hadVoice).toBe(true);
  (await import('node:fs')).rmSync(path);
});

describe('sessão', () => {
  const chunk = (level) => {
    const b = Buffer.alloc(3200);
    for (let i = 0; i < b.length; i += 2) b.writeInt16LE((i % 4 ? 1 : -1) * Math.round(level * 32767), i);
    return b;
  };
  const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
  let live;
  afterEach(async () => { live?.session.stop('test'); await live?.done; live = null; });

  function setup({ phrases, handle, retarget, config = {} }) {
    const mic = Object.assign(new EventEmitter(), { start() {}, stop() {} });
    const recognizer = Object.assign(new EventEmitter(), { start() {}, stop() {}, write() {}, setMode() {} });
    const speeches = [];
    const captures = [];
    const queue = [...phrases];
    const session = new VoiceSession({
      mic, recognizer, retarget,
      capture: async (_s, _r, o) => { captures.push(o.preRoll?.length ?? 0); return queue.length ? { hadVoice: true, path: 'inexistente.wav' } : { hadVoice: false }; },
      transcribe: async () => queue.shift(),
      handle,
      // Cada fala só termina quando o teste manda, ou quando é cortada
      speak: (text) => {
        const s = { text, cut: false };
        s.promise = new Promise((resolve) => { s.finish = () => resolve(true); s.cancel = () => { s.cut = true; resolve(false); }; });
        speeches.push(s);
        return { promise: s.promise, cancel: s.cancel, isPlaying: () => true };
      },
      greeting: () => 'Oi, pode falar',
      readConfig: () => ({ wakeFarewell: 'tchau', ...config }),
      state: { read: () => ({ paused: false }), pause() {}, resume() {}, setActivity() {}, touch() {}, takeControl: () => null },
      pollMs: 5, tailMs: 0,
    });
    live = { session, done: session.run() };
    const speech = async (text) => {
      for (let i = 0; i < 400; i++) { const s = speeches.find((x) => x.text === text && !x.seen); if (s) { s.seen = true; return s; } await tick(); }
      throw new Error(`não falou: ${text}; falou: ${speeches.map((x) => x.text)}`);
    };
    const talkOver = () => { for (let i = 0; i < 16; i++) mic.emit('data', chunk(0.003)); for (let i = 0; i < 4; i++) mic.emit('data', chunk(0.3)); };
    const over = async () => { while (captures.length <= phrases.length) await tick(); };
    return { over, mic, recognizer, speeches, captures, speech, talkOver, wake: async () => { await tick(30); recognizer.emit('wake'); } };
  }

  test('falar por cima da saudação corta a fala e leva o começo da frase para a captura', async () => {
    const handle = jest.fn(async () => ({ action: 'done' }));
    const ctx = setup({ phrases: ['quais e-mails eu tenho'], handle });
    await ctx.wake();
    const hello = await ctx.speech('Oi, pode falar');
    ctx.talkOver();
    (await ctx.speech('tchau')).finish();
    expect(hello.cut).toBe(true);
    expect(ctx.captures[0]).toBeGreaterThanOrEqual(3200 * 3);
    expect(handle.mock.calls[0][0]).toBe('quais e-mails eu tenho');
  });

  test('cortar a resposta pula o "Mais alguma coisa?" e ouve o próximo pedido', async () => {
    const handle = jest.fn(async (t, { speak }) => { await speak(`resposta de ${t}`); return { action: 'done' }; });
    const ctx = setup({ phrases: ['um', 'dois'], handle, config: { greetOnWake: false, followUpEnabled: true } });
    await ctx.wake();
    const first = await ctx.speech('resposta de um');
    ctx.talkOver();
    (await ctx.speech('resposta de dois')).finish();
    expect(first.cut).toBe(true);
    expect(ctx.speeches.map((s) => s.text)).toEqual(['resposta de um', 'resposta de dois']);
  });

  test('"deixa eu ler" encerra sem perguntar mais nada; o chamado abre o resto uma vez', async () => {
    const ctx = setup({ phrases: ['deixa eu ler'], handle: async () => ({ action: 'quiet' }), config: { greetOnWake: false, followUpEnabled: true } });
    live.session.deps.onWake = jest.fn();
    await ctx.wake();
    (await ctx.speech('Tudo bem. É só me chamar.')).finish();
    await tick(40);
    expect(live.session.deps.onWake).toHaveBeenCalledTimes(1);
    expect(ctx.speeches).toHaveLength(1);
    expect(ctx.captures).toHaveLength(1);
  });

  test('"para" só cala; o eco da própria fala é descartado', async () => {
    const handle = jest.fn(async (t, { speak }) => { await speak(`agora a resposta de ${t}`); return { action: 'done' }; });
    const ctx = setup({ phrases: ['um', 'Jarvis, para.', 'dois', 'agora a resposta'], handle, config: { greetOnWake: false } });
    await ctx.wake();
    await ctx.speech('agora a resposta de um');
    ctx.talkOver();
    await ctx.speech('agora a resposta de dois');
    ctx.talkOver();
    await ctx.over();
    expect(handle.mock.calls.map((c) => c[0])).toEqual(['um', 'dois']);
  });

  test('pergunta cortada no começo: o "sim" faz perguntar de novo, inteira', async () => {
    const handle = jest.fn(async (_t, { confirmed }) => (confirmed ? { action: 'done' } : { action: 'confirm', question: 'Posso fazer?', match: { intent: 'x' } }));
    const ctx = setup({ phrases: ['commit', 'sim', 'sim'], handle, config: { greetOnWake: false } });
    await ctx.wake();
    const question = await ctx.speech('Posso fazer?');
    for (let i = 0; i < 9; i++) ctx.mic.emit('data', chunk(0.02));
    for (let i = 0; i < 4; i++) ctx.mic.emit('data', chunk(0.3));
    const again = await ctx.speech('Posso fazer?');
    expect(question.cut).toBe(true);
    expect(handle).toHaveBeenCalledTimes(1);
    ctx.talkOver();
    await tick(20);
    expect(again.cut).toBe(false);
    again.finish();
    await ctx.over();
    expect(handle.mock.calls[1][1].confirmed).toEqual({ intent: 'x' });
  });

  test('"pode, é no projeto X" pergunta de novo em vez de executar', async () => {
    const handle = jest.fn(async (_t, { confirmed }) => (confirmed ? { action: 'done' } : { action: 'confirm', question: 'No jarvis?', match: { intent: 'ux' } }));
    const retarget = (t) => (/projeto/.test(t) ? { question: 'No Nick_site?', match: { intent: 'ux', project: 'Nick_site' } } : null);
    const ctx = setup({ phrases: ['ux', 'pode, é no projeto NIC site', 'pode'], handle, retarget, config: { greetOnWake: false } });
    await ctx.wake();
    (await ctx.speech('No jarvis?')).finish();
    const again = await ctx.speech('No Nick_site?');
    expect(handle).toHaveBeenCalledTimes(1);
    again.finish();
    await ctx.over();
    expect(handle.mock.calls[1][1].confirmed.project).toBe('Nick_site');
  });

  test('bargeIn: false desliga', async () => {
    const ctx = setup({ phrases: [], handle: jest.fn(), config: { bargeIn: false } });
    await ctx.wake();
    const hello = await ctx.speech('Oi, pode falar');
    ctx.talkOver();
    await tick(20);
    expect(hello.cut).toBe(false);
    hello.finish();
    (await ctx.speech('tchau')).finish();
  });
});
