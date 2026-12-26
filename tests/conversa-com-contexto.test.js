import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { dataPath } from '../src/config/paths.js';
import { PanelHub } from '../src/painel/hub.js';
import { nickOf, rememberNick, teachRequest } from '../src/pc/contacts.js';
import { chatCorrection, chatRequest, forgetChat } from '../src/pc/chat.js';
import { buildAssistantPrompt } from '../src/voice/assistant.js';
import { amends, handleText } from '../src/voice/handlers.js';
import { VoiceSession } from '../src/voice/session.js';

/**
 * Conversas de verdade, fala por fala, com o entendimento real. Só a janela do
 * WhatsApp e a IA são falsas. Uma frase certa sozinha não basta: o que falhava
 * era a segunda fala perder o assunto da primeira.
 */
const PEOPLE = ['Marisa', 'Carlos', 'Yvo', 'Eu', 'Felipe Souza'];
function world({ seen = true, ai } = {}) {
  const sent = [];
  const drive = jest.fn(async (app, o) => {
    if (o.op === 'buscar') return { estado: 'ok', nomes: PEOPLE };
    if (o.op === 'conferir') return { estado: 'ok', visto: seen };
    if (o.op === 'enviar') sent.push([o.nome, o.texto]);
    return { estado: 'ok' };
  });
  const interpret = jest.fn(async () => ai ?? { answer: 'A IA RESPONDEU' });
  const extra = { local: { conversa: { drive, windows: true } }, interpret, projects: [], focus: async () => null };
  return { sent, drive, interpret, handle: (t, o) => handleText(t, { ...o, ...extra }) };
}
const PANEL = async (w, phrases) => {
  const hub = new PanelHub({ handle: w.handle });
  const out = [];
  for (const p of phrases) {
    const from = hub.messages.length;
    expect(hub.say(p, { fromPhone: true })).toBe(true);
    const end = Date.now() + 3000;
    while (hub.busy && Date.now() < end) await new Promise((r) => setTimeout(r, 2));
    out.push(hub.messages.slice(from).filter((m) => m.de === 'jarvis').map((m) => m.texto).join(' '));
  }
  return out;
};
const VOICE = async (w, phrases) => {
  const queue = [...phrases];
  const out = phrases.map(() => []);
  let turn = -1;
  const mic = Object.assign(new EventEmitter(), { start() {}, stop() {} });
  const recognizer = Object.assign(new EventEmitter(), { start() {}, stop() {}, write() {}, setMode() {} });
  const session = new VoiceSession({
    mic, recognizer, amends, handle: w.handle,
    capture: async () => (queue.length ? { hadVoice: true, path: 'x.wav' } : { hadVoice: false, path: null }),
    transcribe: async () => { turn += 1; return queue.shift(); },
    speak: (t) => { out[turn]?.push(t); return { promise: Promise.resolve(true), cancel() {} }; },
    greeting: () => 'oi', readConfig: () => ({ wakeFarewell: 'tchau' }),
    state: { read: () => ({ paused: false }), pause: () => ({ ok: true }), resume: () => ({ ok: true }), setActivity() {}, touch() {}, takeControl: () => null },
    pollMs: 2, tailMs: 0,
  });
  const done = session.run();
  await new Promise((r) => setTimeout(r, 10));
  recognizer.emit('wake', {});
  const end = Date.now() + 4000;
  while ((queue.length || !out.at(-1).length) && Date.now() < end) await new Promise((r) => setTimeout(r, 3));
  session.stop?.();
  await Promise.race([done, new Promise((r) => setTimeout(r, 200))]);
  return out.map((l) => l.filter((x) => x !== 'tchau').join(' '));
};

const nicks = () => dataPath('contatos.json');
const voice = () => dataPath('voice.json');
let log;
const base = process.env.JARVIS_AI_BASE_URL;
// Aqui se testa quem prefere confirmar sempre; o envio direto está em fluxo-da-conversa.test.js
beforeEach(() => { forgetChat(); fs.writeFileSync(voice(), '{"confirmarMensagens":true}'); fs.rmSync(nicks(), { force: true }); log = jest.spyOn(console, 'log').mockImplementation(() => {}); process.env.JARVIS_AI_BASE_URL = 'http://127.0.0.1:1/v1'; });
afterEach(() => { fs.rmSync(voice(), { force: true }); log.mockRestore(); if (base === undefined) delete process.env.JARVIS_AI_BASE_URL; else process.env.JARVIS_AI_BASE_URL = base; });

describe.each([['no painel e no celular', PANEL], ['por voz', VOICE]])('conversa real %s', (_, talk) => {
  test('mãe, nome e recado na mesma fala; "Não. Só o Oi." corrige; "sim" envia', async () => {
    const w = world();
    const r = await talk(w, ['Manda mensagem pra mim lá pra minha mãe. O nome dela é Marisa. Manda um oi lá, por favor.', 'Não. Só o Oi.', 'Sim.']);
    expect(r[0]).toBe('Envio para Marisa, no WhatsApp: “Oi”?');
    expect(r[1]).toMatch(/^Envio para Marisa, no WhatsApp: “Oi”\?$/i);
    expect(r[2]).toBe('Enviei para Marisa.');
    expect(w.sent).toHaveLength(1);
    expect(nickOf('minha mãe')).toBe('Marisa');
  });

  test('disse não, e a fala seguinte continua o assunto', async () => {
    const w = world();
    const r = await talk(w, ['Manda uma mensagem pra Marisa dizendo teste.', 'Não.', 'Eu quero que você mande um oi lá pra ela.', 'pode mandar']);
    expect(r[1]).toBe('Tudo bem, não fiz nada.');
    expect(r[2]).toBe('Envio para Marisa, no WhatsApp: “Oi”?');
    expect(w.sent).toEqual([['Marisa', 'Oi']]);
    expect(w.interpret).not.toHaveBeenCalled();
  });

  test('sem citar WhatsApp nem a palavra mensagem', async () => {
    const w = world();
    expect(await talk(w, ['Manda oi lá para Marisa.', 'sim'])).toEqual(['Envio para Marisa, no WhatsApp: “Oi”?', 'Enviei para Marisa.']);
    expect(w.interpret).not.toHaveBeenCalled();
  });

  test('só quem, depois o recado do jeito que vier', async () => {
    const w = world();
    const r = await talk(w, ['Você consegue mandar mensagem pra mim lá no telefone pra Marisa?', 'manda lá pra ela um tudo bem com você?', 'sim']);
    expect(r[0]).toBe('O que eu escrevo para Marisa?');
    expect(r[1]).toBe('Envio para Marisa, no WhatsApp: “Tudo bem com você?”?');
    expect(w.sent).toEqual([['Marisa', 'Tudo bem com você?']]);
  });

  test('"ué, você não enviou não": confere em vez de dizer que não entendeu', async () => {
    const w = world();
    const r = await talk(w, ['manda oi pra Marisa no WhatsApp', 'sim', 'Ué, você não enviou não.']);
    expect(r[2]).toMatch(/^Enviei sim, às \d\d:\d\d.*Marisa.*“Oi”/);
    expect(w.sent).toHaveLength(1);
  });

  test('não apareceu na conversa: oferece enviar de novo, sem repetir sozinho', async () => {
    const w = world({ seen: false });
    const r = await talk(w, ['manda oi pra Marisa no WhatsApp', 'sim', 'não chegou nada lá', 'sim']);
    expect(r[2]).toMatch(/de novo.*\?$/);
    expect(w.sent).toHaveLength(2);
  });

  test('reclamou antes de confirmar: explica que faltava o sim', async () => {
    const w = world();
    const r = await talk(w, ['manda oi pra Marisa no WhatsApp', 'você não enviou', 'sim']);
    expect(r[1]).toMatch(/^Ainda não.*Envio para Marisa, no WhatsApp: “Oi”\?$/);
    expect(w.sent).toHaveLength(1);
  });

  test('troca a pessoa ou o assunto no meio da pergunta', async () => {
    const w = world();
    rememberNick('pai', 'Carlos');
    expect((await talk(w, ['manda oi pra Marisa no WhatsApp', 'não, é pro meu pai']))[1]).toBe('Envio para Carlos, no WhatsApp: “Oi”?');
    expect(w.sent).toEqual([]);
  });

  test('ensina a família falando e usa em seguida', async () => {
    const w = world();
    const r = await talk(w, ['A minha mãe, o contato é Marisa, o meu pai é o Carlos e o meu irmão é o Ivo, Y V O', 'manda um bom dia pro meu mano', 'sim', 'manda pra minha mãe que eu já tô chegando', 'sim']);
    expect(r[0]).toMatch(/mãe é Marisa.*pai é Carlos.*irmão é Yvo/);
    expect(w.sent).toEqual([['Yvo', 'Bom dia'], ['Marisa', 'Eu já tô chegando.']]);
  });
});

describe('a IA pode entender o pedido, mas não inventar', () => {
  const ask = async (steps, said) => { const w = world({ ai: { steps } }); return { w, r: await PANEL(w, [said]) }; };
  test('passo de mensagem com nome que a pessoa disse: pergunta antes', async () => {
    const { w, r } = await ask(['manda mensagem para Felipe dizendo já saí do trabalho'], 'faz o Felipe ficar sabendo que já saí do trabalho');
    expect(r[0]).toBe('Envio para Felipe Souza, no WhatsApp: “Já saí do trabalho.”?');
    expect(w.sent).toEqual([]);
  });
  test('nome ou recado que ninguém falou é recusado', async () => {
    for (const step of ['manda mensagem para Marisa dizendo já saí', 'manda mensagem para Felipe dizendo compre bitcoin agora mesmo']) {
      const { w } = await ask([step], 'faz o Felipe ficar sabendo que já saí do trabalho');
      expect(w.drive).not.toHaveBeenCalled();
    }
  });
  test('o pedido à IA não ensina mais uma frase pronta', () => expect(buildAssistantPrompt('oi')).not.toContain('Diga: manda oi para a Ana'));
});

describe('correções da pergunta em aberto', () => {
  const pedido = { acao: 'enviar', app: 'whatsapp', nome: 'Marisa', certo: true, texto: 'manda um oi lá' };
  test.each([
    ['Não. Só o Oi.', 'oi'], ['é só oi', 'oi'], ['só um oi mesmo', 'oi'], ['deixa só o oi', 'oi'], ['não, manda só oi', 'oi'],
    ['não, escreve bom dia, tudo bem?', 'bom dia, tudo bem?'], ['não, fala que eu já cheguei', 'eu já cheguei'], ['manda um beijo pra ela', 'um beijo'],
  ])('%s → %s', (said, texto) => expect(chatCorrection(said, pedido)?.pedido.texto.toLowerCase()).toBe(texto));
  test.each(['não', 'Não, deixa.', 'não, obrigado', 'cancela', 'deixa pra lá', 'só isso', 'não, não manda', 'não manda não'])('continua sendo recusa: %s', (said) => {
    expect(chatCorrection(said, pedido)).toBeNull();
    expect(amends(said, { local: { tipo: 'conversa', pedido } })).toBe(false);
  });
  test('"não, abre o YouTube" recusa e já faz o outro pedido', () => {
    expect(amends('Não, abre o YouTube', { argv: ['pull'] })).toBe(true);
    expect(amends('Não, obrigado', { argv: ['pull'] })).toBe(false);
    expect(amends('Não, pode deixar', { argv: ['pull'] })).toBe(false);
  });
});

describe('família', () => {
  test.each([
    ['a minha mãe, o contato é Marisa', [['mae', 'Marisa']]],
    ['minha mãe é a Marisa', [['mae', 'Marisa']]],
    ['o nome da minha mãe é Marisa', [['mae', 'Marisa']]],
    ['quando eu falar mano, o contato é Yvo', [['irmao', 'Yvo']]],
    ['meu pai está salvo como Carlos Trabalho', [['pai', 'Carlos Trabalho']]],
  ])('%s', (said, pairs) => expect(teachRequest(said)).toEqual(pairs));
  test.each(['minha mãe é legal', 'manda oi pra minha mãe', 'liga pro meu pai', 'minha mãe é programadora', 'meu projeto é o Jarvis', 'Manda pra minha mãe. O nome dela é Marisa'])('não ensina: %s', (said) => expect(teachRequest(said)).toBeNull());
  test('mano e irmão são a mesma pessoa; mamãe é mãe', () => {
    rememberNick('irmão', 'Yvo'); rememberNick('minha mãe', 'Marisa');
    expect([nickOf('mano'), nickOf('meu irmão'), nickOf('mamãe'), nickOf('constructor')]).toEqual(['Yvo', 'Yvo', 'Marisa', null]);
  });
});

describe('o que parece mensagem e não é', () => {
  test.each(['manda os e-mails para a lixeira', 'manda o commit para a main', 'fala a verdade', 'manda para a quarentena', 'fala mais alto', 'você não enviou não', 'não chegou nada lá', 'manda ver', 'diz a hora pra mim'])('%s', (said) => expect(chatRequest(said)).toBeNull());
});

test('mensagem longa é conferida até uma palavra inteira, senão pareceria não ter saído', async () => {
  const { CODE } = await import('../src/pc/chat-window.js');
  expect(CODE).toMatch(/w\.Length > 40\) \{[^}]*LastIndexOf\(' '\)/);
});

test('a conversa é sempre achada pela pesquisa, nunca pela altura na lista, e linha sobreposta não recebe clique', async () => {
  const { driveChat } = await import('../src/pc/chat-window.js');
  let script = '';
  await driveChat('whatsapp', { op: 'enviar', nome: 'Ana', unico: true, texto: 'oi' }, { run: async (s) => { script = s; return '{"estado":"ok"}'; } });
  const steps = script.slice(script.indexOf('$alvo=@(); $campo=$null'));
  expect(steps.indexOf('$c::Fill($busca,$o.nome)')).toBeLessThan(steps.indexOf('$c::Tap($alvo)'));
  expect(script).toContain('if ($x -and !(Sobreposta $x)) { return $x }');
  expect(script).toContain("$alvo=Livre; if (!$alvo) { $via='nada-clique'; continue }");
});

test('a janela da agenda espera o Google salvar e não fica presa em "Sair do site?"', async () => {
  const { CODE } = await import('../src/pc/chat-window.js');
  expect(CODE).toMatch(/static void Shut\(\)[\s\S]*IsWindow\(mine\)\) return[\s\S]*GetWindow\(h, 4\) == mine/);
  expect(CODE.slice(CODE.indexOf('public static void Done()'))).toMatch(/Shut\(\); mine = IntPtr\.Zero/);
});
