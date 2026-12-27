import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { mailRequest } from '../src/email/requests.js';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { nickOf, rememberNick } from '../src/pc/contacts.js';
import { captureCommandPhrase, NoiseMeter, voiceLevel } from '../src/voice/capture.js';
import { runTv } from '../src/tv/requests.js';
import { handleText } from '../src/voice/handlers.js';
import { correctMishearing } from '../src/voice/intentMatcher.js';
import { forgetMail, mailAction } from '../src/voice/mail.js';

beforeEach(() => { forgetChat(); forgetMail(); });

describe('como a pessoa está salva, dito no meio do pedido', () => {
  beforeEach(forgetChat);
  test.each([
    ['Manda uma mensagem pra minha avó. No contato dela tá salvado Bia. Fala. Oi, vó. Tudo bem?', 'Bia', 'avó', 'Oi, vó Tudo bem?'],
    ['Entra no WhatsApp, manda uma mensagem pra minha avó, o nome do contato dela tá escrito Bia, manda... manda... Oi, avó, tudo bem?', 'Bia', 'avó', 'Oi, avó, tudo bem?'],
    ['Manda mensagem pro meu primo, o contato dele está gravado como Caio. Fala que eu já chego', 'Caio', 'primo', 'Eu já chego'],
    ['manda mensagem pro meu avô, tá salvo como Davi, falando bom dia', 'Davi', 'avô', 'Bom dia'],
  ])('%s', (said, nome, apelido, texto) => expect(chatRequest(said)).toMatchObject({ acao: 'enviar', nome, apelido, texto }));
  test('dentro do recado, é só texto', () => expect(chatRequest('manda mensagem pra Bia falando que o nome dele tá escrito errado')).toMatchObject({ nome: 'Bia', texto: 'O nome dele tá escrito errado.' }));
  test('avó e avô são pessoas diferentes', () => {
    rememberNick('avó', 'Bia');
    expect([nickOf('minha vó'), nickOf('avó'), nickOf('avô'), nickOf('meu vô')]).toEqual(['Bia', 'Bia', null, null]);
  });
  test('Discord sem resposta não derruba o pedido', async () => {
    const drive = async (app) => { if (app === 'discord') throw new Error('tempo'); return { estado: 'ok', nomes: [] }; };
    expect((await runChat({ acao: 'enviar', app: 'whatsapp', livre: true, nome: 'Bia', texto: 'Oi' }, { drive, windows: true })).fala).toMatch(/^Não achei Bia/);
  });
});

describe('o recado é escrito como a pessoa escreveria', () => {
  const REAL = 'Consegue mandar uma mensagem pro meu irmão, por favor? Perguntando como ele tá e que horas que ele vai voltar?';
  test.each([
    [REAL, 'E aí, mano, tudo bem? Que horas você vai voltar?'],
    ['Pergunta pro meu irmão se ele vai jantar em casa', 'Você vai jantar em casa?'],
    ['Manda uma mensagem pra minha mãe perguntando se ela precisa de alguma coisa e quando ela volta', 'Você precisa de alguma coisa? Quando você volta?'],
    ['Pergunta pra minha mãe como tá o trabalho dela', 'Como tá o seu trabalho?'],
    ['Pergunta pra minha mãe se ele chegou', 'Ele chegou?'], // outra pessoa
    ['Avisa minha mãe que ela esqueceu a chave', 'Você esqueceu a chave.'],
    ['Manda uma mensagem pro meu pai dizendo que eu vou chegar tarde hoje', 'Eu vou chegar tarde hoje.'],
    ['Manda mensagem para o Carlos falando oi tudo bem', 'Oi, tudo bem?'],
    ['Manda mensagem para a Ana dizendo te amo mãe', 'Te amo, mãe'],
    ['Manda mensagem pra Ana dizendo quando eu chegar te aviso', 'Quando eu chegar te aviso.'],
    ['Manda mensagem para a Ana: "chego já"', 'chego já'],
  ])('%s', (said, texto) => expect(chatRequest(said)?.texto).toBe(texto));

  test('duas perguntas vão em duas mensagens, e ele conta as duas', async () => {
    const drive = jest.fn(async (_, o) => ({ estado: 'ok', nomes: o.op === 'buscar' ? ['irmão'] : undefined }));
    const { pergunta, pedido } = await runChat({ ...chatRequest(REAL), dito: REAL }, { drive, windows: true });
    expect(pergunta).toBe('Envio para irmão, no WhatsApp: “E aí, mano, tudo bem?” e “Que horas você vai voltar?”?');
    const { fala } = await runChat(pedido, { drive, windows: true, confirmed: true });
    expect(drive.mock.calls.filter(([, o]) => o.op === 'enviar').map(([, o]) => o.texto)).toEqual(['E aí, mano, tudo bem?', 'Que horas você vai voltar?']);
    expect(fala).toBe('Enviei para irmão.');
  });
  test('se a segunda não sair, ele diz qual saiu', async () => {
    let n = 0;
    const drive = async (_, o) => (o.op === 'buscar' ? { estado: 'ok', nomes: ['irmão'] } : { estado: n++ ? 'nao-confirmou' : 'ok' });
    const { pedido } = await runChat({ ...chatRequest(REAL), dito: REAL }, { drive, windows: true });
    expect((await runChat(pedido, { drive, windows: true, confirmed: true })).fala).toBe('Enviei para irmão: “E aí, mano, tudo bem?”. Mas “Que horas você vai voltar?” eu não consegui confirmar.');
  });
  test('sem saber se "ele" é quem recebe, pergunta', () => expect(chatRequest('Fala pro Carlos que ele chegou')).toMatchObject({ duvida: true }));
});

describe('"os últimos cinco e-mails do lixo"', () => {
  const ask = (t) => mailRequest(correctMishearing(t));
  test('entende mesmo ouvindo "5 e meio"', () => {
    for (const t of ['Eu quero que você apague os últimos 5 e meio, exclua eles do lixo.', 'Eu quero que você apague os últimos cinco e meio e exclua eles do lixo.', 'apaga os últimos cinco e-mails do lixo']) expect([t, ask(t)]).toEqual([t, expect.objectContaining({ acao: 'lixeira', grupo: 'lixo', limite: 5 })]);
    expect(ask('joga no lixo os três últimos e-mails')).toMatchObject({ limite: 3, recentes: true });
    for (const t of ['me lembra às cinco e meio', 'aumenta o volume pra cinco e meio']) expect(correctMishearing(t)).toBe(t);
  });
  test('pega só os mais novos do lixo, mostra quais e não toca nos importantes', async () => {
    const mail = (uid, category, starred) => ({ uid, messageId: `<${uid}@x>`, category, starred, fromName: `Loja ${uid}`, from: 'a@x.com', subject: `Oferta ${uid}`, date: new Date(2026, 11, uid) });
    const load = () => [mail(1, 'lixo'), mail(9, 'importante'), mail(8, 'lixo'), mail(7, 'lixo', true), mail(6, 'normal'), mail(5, 'lixo'), mail(4, 'lixo')];
    const go = (r) => mailAction(r, { speak: async () => {}, show: async () => {}, focus: async () => null, mail: { load, installed: () => 'ativa' } });
    const junk = await go(ask('apaga os últimos dois e-mails do lixo'));
    expect(junk.match.run.uids).toEqual([8, 5]);
    expect(junk.question).toMatch(/^Mando os 2 e-mails mais recentes do filtro lixo.*Loja 8, “Oferta 8”; Loja 5/);
    expect((await go(ask('apaga os últimos 3 e-mails'))).match.run.uids).toEqual([8, 6, 5]);
  });
});

test('"que eu tenho que fazer" sobre outro assunto não abre as tarefas do Jira', async () => {
  const run = jest.fn();
  const interpret = jest.fn(async () => ({ answer: 'IA' }));
  const go = (t) => handleText(t, { execute: true, hasTerminal: false, projects: [], speak: async () => {}, runner: run, interpret });
  expect(await go('me fala tudo o que eu tenho que fazer no meu celular pra ele ficar mais rápido')).toMatchObject({ intent: 'ai-answer' });
  expect(await go('então, eu acho que eu tenho dois carros na garagem e um deles não anda')).toMatchObject({ intent: 'ai-answer' });
  expect(run).not.toHaveBeenCalled();
});
test('os passos da TV são falados e aparecem escritos', async () => {
  const r = await runTv({ acao: 'como-conectar' }, { tvs: () => [] });
  expect(r.fala).toMatch(/mesmo Wi-Fi.*sete vezes.*procura a TV na rede/);
  expect(r.linhas.length).toBeGreaterThan(4);
  expect(r.fala.length).toBeLessThan(700);
});

describe('televisão no fundo', () => {
  const win = (level) => { const b = Buffer.alloc(3200); for (let i = 0; i < 1600; i++) b.writeInt16LE(Math.round((i % 2 ? 1 : -1) * level * 32767), i * 2); return b; };
  const listen = async (levels, before, opts) => {
    const noise = new NoiseMeter();
    before.forEach((l) => noise.push(l));
    const mic = new EventEmitter();
    const done = captureCommandPhrase(mic, 16000, { silenceMs: 1000, startTimeoutMs: 4000, maxDurationMs: 9000, noise, ...opts });
    levels.forEach((l) => mic.emit('data', win(l)));
    mic.emit('end');
    const r = await done;
    if (r.path) { r.audioMs = (fs.statSync(r.path).size - 44) / 32; fs.rmSync(r.path); }
    return r;
  };
  const tv = (n) => Array.from({ length: n }, (_, i) => (i % 4 ? 0.02 : 0.003));
  test('para quando a pessoa para, mesmo com a TV falando', async () => {
    const r = await listen([...Array(15).fill(0.1), ...tv(60)], tv(100), { voiceLevel: 0.1 });
    expect(r).toMatchObject({ reason: 'silence', durationMs: 2500 });
    expect(r.audioMs).toBe(2000); // sem o que a TV disse depois
  });
  test('só a TV falando não vira pedido', async () => expect((await listen(tv(60), tv(100), { voiceLevel: 0.1 })).hadVoice).toBe(false));
  test('no silêncio, quem baixa a voz no fim da frase não perde o fim', async () => {
    const r = await listen([...Array(10).fill(0.1), ...Array(12).fill(0.02), ...Array(12).fill(0.0005)], Array(100).fill(0.0005), { voiceLevel: 0.1 });
    expect(r.durationMs).toBe(3200);
  });
  test('conversa solta, longe do microfone, não começa um pedido', async () => expect((await listen([...Array(5).fill(0.0005), ...Array(25).fill(0.015), ...Array(12).fill(0.0005)], Array(100).fill(0.0005), { voiceLevel: 0.1 })).hadVoice).toBe(false));
  test('uma batida não conta como o volume da pessoa', () => expect(voiceLevel([0.01, 0.9, 0.05, 0.05, 0.05, 0.05])).toBe(0.05));
});
