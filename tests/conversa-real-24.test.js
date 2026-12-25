import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { chatGptRequest, runChatGpt, titlesIn } from '../src/pc/chatgpt.js';
import { mailRequest } from '../src/email/requests.js';
import { notionRequest } from '../src/notion/requests.js';
import { reminderRequest } from '../src/pc/reminders.js';
import { PanelHub } from '../src/painel/hub.js';
import { clearsChat } from '../src/voice/local.js';

const NIGHT = new Date(2026, 11, 24, 23, 45).getTime();
const TITLES = ['README', 'Multiplicação 9 vezes 9', 'Multiplicação 7 vezes 8', 'Capital da França', 'Mensagem de Natal romântica'];
const ASK = 'Abre lá o meu chat GPT e tem duas conversas que é multiplicação 9x9 e multiplicação 7x8. Eu quero que você exclua essas duas. E também a capital da França.';
const settle = () => new Promise((r) => setTimeout(r, 10));

describe('"para quem?" respondido como a pessoa fala', () => {
  afterEach(() => forgetChat());
  const askWho = () => runChat(chatRequest('Manda mensagem pra mim lá no WhatsApp pro meu contato 11 e 49 dizendo oi.', NIGHT), { windows: true });
  test('guarda a hora e o texto, e entende "Eu é o meu contato"', async () => {
    expect((await askWho()).fala).toMatch(/Para quem/);
    expect(chatRequest('Eu é o meu contato.')).toMatchObject({ acao: 'enviar', nome: 'Eu', texto: 'Oi', em: new Date(2026, 11, 24, 23, 49).getTime() });
  });
  test.each([['meu contato é Marisa', 'Marisa'], ['pra Marisa', 'Marisa'], ['Marisa', 'Marisa']])('%s', async (said, nome) => {
    await askWho();
    expect(chatRequest(said)).toMatchObject({ nome });
  });
  test('"Caramba!" não é nome', async () => { await askWho(); expect(chatRequest('Caramba!')).toBeNull(); });
});

describe('excluir conversas do ChatGPT', () => {
  test('acha só os títulos ditos', () => {
    expect(titlesIn(ASK, TITLES)).toEqual(['Multiplicação 9 vezes 9', 'Multiplicação 7 vezes 8', 'Capital da França']);
    expect(titlesIn('apaga a multiplicação sete vezes oito', TITLES)).toEqual(['Multiplicação 7 vezes 8']);
    expect(titlesIn('apaga a multiplicação 7x9', TITLES)).toEqual([]);
  });
  test.each(['não apaga nada no ChatGPT', 'pergunta no ChatGPT como excluir um arquivo', 'como excluir uma conversa do ChatGPT', 'exclui a conversa com a Ana'])('não dispara: %s', (said) => expect(chatGptRequest(said)).toBeNull());
  test('não confunde com limpar a conversa do Jarvis', () => expect(clearsChat('apaga a conversa capital da França do ChatGPT')).toBe(false));
  test('pergunta com os nomes e só depois do sim apaga exatamente esses', async () => {
    const drive = jest.fn(async (o) => (o.op === 'listar' ? { estado: 'ok', nomes: TITLES } : { estado: 'ok', feitas: o.nomes }));
    const r = await runChatGpt(chatGptRequest(ASK), { drive, windows: true });
    expect(r.pergunta).toMatch(/3 conversas.*não dá para desfazer/);
    expect(drive).toHaveBeenCalledTimes(1);
    expect((await runChatGpt(r.pedido, { confirmed: true, drive, windows: true })).fala).toMatch(/3 conversas/);
    expect(drive).toHaveBeenLastCalledWith({ op: 'apagar', nomes: TITLES.slice(1, 4) });
  });
  test('sem nome reconhecido não pergunta nada; parada no meio conta quantas foram', async () => {
    const drive = async () => ({ estado: 'ok', nomes: TITLES });
    expect((await runChatGpt({ acao: 'apagar', dito: 'apaga tudo do chatgpt' }, { drive, windows: true })).fala).toMatch(/Não reconheci/);
    const half = async () => ({ estado: 'outra-conversa', feitas: ['a'] });
    expect((await runChatGpt({ nomes: ['a', 'b'] }, { confirmed: true, drive: half, windows: true })).fala).toMatch(/Excluí 1 de 2.*parei/);
  });
});

test('e-mail do Notion é e-mail; tarefa sobre e-mail é Notion', () => {
  const said = 'Eu quero que você exclua o último e-mail do Notion Team. Um novo dispositivo fez login na sua conta. Pode excluir.';
  expect(notionRequest(said, { linked: () => true })).toBeNull();
  expect(mailRequest(said)).toMatchObject({ acao: 'lixeira', busca: { remetente: 'notion' } });
  expect(notionRequest('coloca responder o e-mail do Caio no Notion', { linked: () => true })).toMatchObject({ acao: 'criar' });
});

describe('"sim" falado para a pergunta do painel', () => {
  const open = async () => {
    const handle = jest.fn(async (t, o) => (o.confirmed ? { action: 'done' } : { action: 'confirm', question: 'Mando para a lixeira?', match: { argv: ['x'] } }));
    const hub = new PanelHub({ handle });
    hub.trashMail({ uid: 7 });
    await settle();
    return { hub, handle };
  };
  test('vale para a pergunta recente, uma vez só', async () => {
    const { hub, handle } = await open();
    expect(hub.answerSpoken('que horas são')).toEqual({ respondida: false });
    expect(hub.answerSpoken('Sim, pode fazer.')).toEqual({ respondida: true, aceita: true });
    await settle();
    expect(handle.mock.calls.filter(([, o]) => o.confirmed)).toHaveLength(1);
    expect(hub.answerSpoken('sim')).toEqual({ respondida: false });
  });
  test('pergunta antiga não vale; "não" cancela', async () => {
    const { hub, handle } = await open();
    expect(hub.answerSpoken('sim', Date.now() + 10 * 60 * 1000)).toEqual({ respondida: false });
    expect(hub.answerSpoken('não')).toEqual({ respondida: true, aceita: false });
    expect(handle.mock.calls.some(([, o]) => o.confirmed)).toBe(false);
  });
  test('clicar de novo na mesma lixeirinha não repete a pergunta', async () => {
    const { hub } = await open();
    const before = hub.messages.length;
    expect(hub.trashMail({ uid: 7 })).toBe(true);
    expect(hub.messages).toHaveLength(before);
  });
});

test('"dia 25" dito no próprio dia 25', () => {
  const at = (h) => new Date(2026, 11, 25, h).getTime();
  expect(reminderRequest('me lembra dia 25 de ligar para a minha mãe', at(0)).em).toBe(at(9));
  expect(reminderRequest('me lembra dia 25 de ligar para a minha mãe', at(14)).em).toBe(at(15));
});
