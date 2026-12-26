import { describe, test, expect, jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { isCall } from '../../src/voice/called.js';
import { parseMicUse } from '../../src/voice/mic-use.js';
import { overheard, VoiceSession } from '../../src/voice/session.js';
import { attachSpotter, WakeSpotter } from '../../src/voice/spotter.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check) => { for (let i = 0; i < 400 && !check(); i++) await wait(5); expect(check()).toBe(true); };

describe('chamar o Jarvis é diferente de falar dele', () => {
  test.each(['Jarvis', 'Jarvis, abre o painel.', 'Jarvis abre o painel.', 'Ei, Jarvis!', 'Oi Jarvis, tudo bem?', 'Ô Jarvis, que horas são?', 'O Jarvis, abre o painel', 'O Jarvis abre o painel', 'Bom dia Jarvis.', 'E aí Jarvis?', 'Então Jarvis abre o WhatsApp.', 'Jarvis está aí?', 'Jarvis tá aí', 'Abre o painel, Jarvis.', 'Que legal. Jarvis, pausa a TV.', 'Javis, que horas são?', 'Jarvis qual foi o episódio que eu parei?'])('chama: %s', (t) => expect(isCall(t)).toBe(true));
  test.each(['Fiquei testando ontem o Jarvis bastante', 'Eu não sei se tem comandos já do Jarvis para ele', 'O Jarvis fica falando do nada quando eu estou em call.', 'Mano, o Jarvis acabou de abrir sozinho aqui.', 'Quando eu falo Jarvis, ele escuta, mas às vezes não.', 'Eu tenho um assistente chamado Jarvis no meu computador.', 'Aí eu pedi pro Jarvis abrir o painel', 'Esse Jarvis aí é muito bom', 'Jarvis é muito engraçado', 'Jarvis ainda está ativando sozinho', 'Vou mostrar para ele o Jarvis.'])('fala dele: %s', (t) => expect(isCall(t)).toBe(false));
  test('no meio de uma fala, o começo do trecho não é o começo da frase', () => {
    expect(isCall('Jarvis pra ele mesmo procurar.', { continued: true })).toBe(false);
    expect(isCall('Jarvis, pra ele mesmo procurar.', { continued: true })).toBe(false);
    expect(isCall('Jarvis, abre o painel.', { continued: true })).toBe(true);
  });
  test('com o microfone em uso por outro programa, só no começo da fala', () => {
    expect(isCall('Jarvis, pausa a TV.', { strict: true })).toBe(true);
    expect(isCall('Que legal. Jarvis, pausa a TV.', { strict: true })).toBe(false);
    expect(isCall('Abre o painel, Jarvis.', { strict: true })).toBe(false);
  });
});

function pcm(ms, amplitude) {
  const buf = Buffer.alloc(ms * 32);
  for (let i = 0; i < buf.length / 2; i++) buf.writeInt16LE(Math.round(Math.sin(i / 5) * amplitude * 32767), i * 2);
  return buf;
}
describe('dois ouvidos antes de atender', () => {
  const say = async (texts, checks, { vosk = false } = {}) => {
    const recognizer = Object.assign(new EventEmitter(), { write() {}, setMode() {} });
    const wake = jest.fn();
    const check = jest.fn(async () => checks);
    attachSpotter(recognizer, new WakeSpotter({ transcribe: async () => { if (texts instanceof Error) throw texts; return texts; }, check }));
    recognizer.on('wake', wake);
    recognizer.write(pcm(1500, 0));
    recognizer.write(pcm(800, 0.3));
    if (vosk) recognizer.emit('wake');
    recognizer.write(pcm(700, 0));
    await wait(60);
    return { woke: wake.mock.calls.length, checks: check.mock.calls.length };
  };
  test('a dica inventou o nome: a segunda escuta desmente', async () => expect((await say('Jarvis, vem cá.', 'Travis, vem cá.')).woke).toBe(0));
  test('os dois ouviram: atende uma vez', async () => expect((await say('Jarvis.', 'Javis.')).woke).toBe(1));
  test('o Vosk sozinho não basta', async () => expect((await say('Ele está no jardim.', 'Ele está no jardim.', { vosk: true })).woke).toBe(0));
  test('com o Vosk de acordo, não gasta a segunda escuta', async () => expect(await say('Jarvis.', '', { vosk: true })).toEqual({ woke: 1, checks: 0 }));
  test('a dica engoliu o nome, mas o Vosk ouviu', async () => expect((await say('Hora de jogar.', 'Jarvis, hora de jogar.', { vosk: true })).woke).toBe(1));
  test('Whisper fora do ar: volta a valer o Vosk', async () => {
    const recognizer = Object.assign(new EventEmitter(), { write() {}, setMode() {} });
    attachSpotter(recognizer, new WakeSpotter({ transcribe: async () => { throw new Error('caiu'); } }));
    const wake = jest.fn();
    recognizer.on('wake', wake);
    recognizer.write(Buffer.concat([pcm(1500, 0), pcm(800, 0.3), pcm(700, 0)]));
    await wait(40);
    recognizer.emit('wake');
    expect(wake).toHaveBeenCalledTimes(1);
  });
});

test('conversa com outra pessoa não vira pedido', () => {
  expect(overheard('Primeiro, ele ainda tá ativando sem chamar ele, eu tô aqui gravando um áudio pra alguém, tô jogando', 'max')).toBe(true);
  expect(overheard('Aí eu falei que o Jarvis fica respondendo quando eu tô em call com o pessoal e não pode', 'silence')).toBe(true);
  expect(overheard('Abre lá o meu chat GPT e tem duas conversas que eu quero que você exclua', 'max')).toBe(false);
  expect(overheard('que horas são', 'silence')).toBe(false);
});

test('quem está com o microfone, pelo registro do Windows', () => {
  const block = (name, start, stop) => `HKEY_CURRENT_USER\\x\\microphone\\${name}\r\n    LastUsedTimeStart    REG_QWORD    0x${start.toString(16)}\r\n    LastUsedTimeStop    REG_QWORD    0x${stop.toString(16)}\r\n`;
  const at = (ms) => BigInt(ms + 11644473600000) * 10000n;
  const now = Date.now();
  const out = ['', block('NonPackaged\\C:#x#Discord.exe', at(now - 5000), 0n), block('NonPackaged\\C:#x#ffmpeg.exe', at(now - 5000), 0n), block('NonPackaged\\C:#x#chrome.exe', at(now - 9000), at(now - 5000)), block('NonPackaged\\C:#velho#Discord.exe', at(now - 9e8), 0n)].join('\r\n');
  expect(parseMicUse(out, { bootedAt: now - 3600000, exists: () => true })).toEqual(['Discord.exe']);
  expect(parseMicUse(out, { bootedAt: now - 3600000, exists: () => false })).toEqual([]);
});

describe('depois de atender', () => {
  const run = async ({ phrases, busy = false, config = {} }) => {
    const recognizer = Object.assign(new EventEmitter(), { start() {}, stop() {}, write() {}, setMode() {} });
    const spoken = [];
    const waits = [];
    const seen = [];
    const handled = [];
    let status;
    const session = new VoiceSession({
      mic: Object.assign(new EventEmitter(), { start() {}, stop() {} }), recognizer, micBusy: async () => busy, pollMs: 5, tailMs: 0,
      capture: async (_m, _r, o) => { waits.push(o.startTimeoutMs); return phrases.length ? { hadVoice: true, path: 'nada.wav', reason: 'silence' } : { hadVoice: false }; },
      transcribe: async () => phrases.shift(), greeting: () => 'oi', readConfig: () => ({ followUpEnabled: true, wakeFarewell: 'tchau', ...config }),
      handle: async (t, { speak }) => { handled.push(t); if (/conversa/.test(t)) return { action: 'none' }; if (/apaga/.test(t)) return { action: 'confirm', question: 'Posso?', match: {} }; await speak('feito'); return { action: 'done' }; },
      speak: (t) => { spoken.push(t); return { promise: Promise.resolve(true), cancel() {} }; }, onMessage: (de, t) => { if (de === 'user') seen.push(t); },
      state: { read: () => ({}), setActivity: (s) => { status = s; }, touch() {}, takeControl: () => null },
    });
    const done = session.run();
    await until(() => status === 'aguardando');
    await wait(10);
    recognizer.emit('wake');
    await until(() => waits.length > 0);
    await until(() => status === 'aguardando');
    session.stop('test');
    await done;
    return { spoken, waits, handled, seen };
  };
  test('em ligação, responde e volta a esperar o nome, sem puxar conversa', async () => {
    const r = await run({ phrases: ['que horas são', 'mano, olha ali'], busy: true });
    expect(r.handled).toEqual(['que horas são']);
    expect(r.spoken).toEqual(['oi', 'feito']);
  });
  test('em ligação, a pergunta em aberto ainda espera o "sim"', async () => expect((await run({ phrases: ['apaga tudo', 'não'], busy: true })).spoken).toContain('Tudo bem, não fiz nada.'));
  test('sem ligação, espera só alguns segundos por outro pedido', async () => {
    const r = await run({ phrases: ['que horas são'] });
    expect(r.spoken).toEqual(['oi', 'feito', 'Mais alguma coisa?', 'tchau']);
    expect(r.waits[1]).toBeLessThan(r.waits[0]);
  });
  test('depois do pedido, conversa de fundo encerra calado', async () => expect((await run({ phrases: ['que horas são', 'conversa de fundo', 'mais conversa'] })).spoken.at(-1)).toBe('Mais alguma coisa?'));
  test('o que foi dito a outra pessoa não aparece no painel', async () => {
    const r = await run({ phrases: ['aí eu falei que o Jarvis fica respondendo quando eu tô em call com o pessoal e não pode'] });
    expect([r.handled, r.seen]).toEqual([[], []]);
  });
});
