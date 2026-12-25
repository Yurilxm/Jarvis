import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { favoriteRequest, runFavorite } from '../src/pc/favorites.js';
import { forgetTabs, pickTabs, runTabs, tabsRequest } from '../src/pc/tabs.js';
import { forgetWeb, openWeb, ownBrowser, webAction, webRequest } from '../src/pc/web.js';
import { pcRequest } from '../src/pc/requests.js';
import { localAction } from '../src/voice/local.js';
import { matchIntent } from '../src/voice/intentMatcher.js';
import { settle } from '../src/voice/self-correct.js';

describe('a pessoa se corrige no meio da fala', () => {
  test.each([
    ['pesquisa no YouTube blues, é dark blues', 'pesquisa no YouTube dark blues'],
    ['pesquisa no Gemini como fazer pão, quer dizer, bolo', 'pesquisa no Gemini como fazer bolo'],
    ['manda mensagem pro Bruno, quer dizer, pro Carlos falando oi', 'manda mensagem pro Carlos falando oi'],
    ['manda mensagem pro Bruno falando chego às oito, ou melhor, às nove', 'manda mensagem pro Bruno falando chego às nove'],
    ['abre o Chrome, quer dizer, o Brave', 'abre o Brave'],
    ['fecha o Discord, ou melhor, abre o Discord', 'abre o Discord'],
  ])('%s', (said, want) => expect(settle(said)).toBe(want));
  test.each(['isso quer dizer que você vem', 'Não, é o Carlos', 'o carro é azul, é bonito', 'Minha mãe é a Marisa, e meu pai é o Carlos', 'escreve "pão, quer dizer, bolo"', 'o que quer dizer blues?', ''])('não mexe: %s', (said) => expect(settle(said)).toBe(said));
});

describe('cada site no seu navegador', () => {
  beforeEach(forgetWeb);
  test('Google e IAs no Chrome; YouTube e Kick no Brave; a escolha da pessoa vale mais', () => {
    expect(['https://www.google.com', 'https://gemini.google.com/app', 'https://claude.ai/new', 'https://www.youtube.com', 'https://kick.com/x'].map((u) => ownBrowser(u, {}))).toEqual(['chrome', 'chrome', 'chrome', 'brave', 'brave']);
    expect(ownBrowser('https://www.youtube.com', { youtube: 'edge' })).toBe('edge');
    expect(ownBrowser('https://example.com', {})).toBeUndefined();
  });
  test('sem o navegador do site, usa o preferido; e sabe dizer onde abriu', async () => {
    const run = jest.fn(async () => true);
    await openWeb('https://www.youtube.com', { find: (id) => (id === 'chrome' ? 'c.exe' : null), run, preferred: 'chrome' });
    expect(run.mock.calls[0][0]).toBe('c.exe');
    await openWeb('https://www.google.com', { find: (id) => `${id}.exe`, run, preferred: 'brave' });
    expect(run.mock.calls[1][0]).toBe('chrome.exe');
    expect((await webAction(webRequest('Aonde que você abriu o Google?'))).speech).toBe('Abri no Chrome, em uma aba nova.');
  });
});

describe('abas do navegador', () => {
  beforeEach(forgetTabs);
  const abas = ['Um', 'Dois', 'YouTube', 'Quatro'].map((nome, i) => ({ nome, atual: i === 3 }));
  const fake = () => jest.fn(async (o) => (o.op === 'listar' ? { estado: 'ok', h: '7', processo: 'brave', abas } : { estado: 'ok', fechadas: o.alvos.length }));
  test('fecha as três primeiras só depois do sim, e só as que mostrou', async () => {
    const drive = fake();
    const q = await runTabs(tabsRequest('Tem como você fechar as três primeiras abas do Brave?'), { drive, windows: true });
    expect(q.pergunta).toBe('Fecho estas 3 abas do Brave: Um; Dois; YouTube?');
    expect(drive).toHaveBeenCalledTimes(1);
    expect((await runTabs(q.pedido, { confirmed: true, drive, windows: true })).fala).toBe('Fechei 3 abas.');
    expect(drive.mock.calls[1][0].alvos.map((a) => a.nome)).toEqual(['Um', 'Dois', 'YouTube']);
  });
  test('depois de falar das abas, "fecha a primeira" é do mesmo navegador', async () => {
    expect(tabsRequest('fecha a primeira')).toBeNull();
    await runTabs(tabsRequest('quantas abas tem no Brave?'), { drive: fake(), windows: true });
    expect(tabsRequest('fecha a primeira')).toEqual({ acao: 'fechar', navegador: 'brave', quais: { ordem: [0] } });
  });
  test('escolhas', () => {
    expect(pickTabs(abas, { ultimas: 2 })).toEqual([2, 3]);
    expect(pickTabs(abas, { outras: true })).toEqual([0, 1, 2]);
    expect(pickTabs(abas, { nome: 'you tube' })).toEqual([2]);
    expect(pickTabs(abas, { nome: 'gmail' })).toEqual([]);
  });
  test('se as abas mudaram, não fecha nada', async () =>
    expect((await runTabs({ acao: 'fechar', alvos: [{ i: 0, nome: 'x' }] }, { confirmed: true, windows: true, drive: async () => ({ estado: 'mudou', fechadas: 0 }) })).fala).toMatch(/não fechei nenhuma/));
});

test('o painel fecha pelos nomes que a pessoa usa', () => {
  for (const s of ['Fecha a interface pra mim, por favor.', 'Fecha o assistente pessoal.', 'fecha o onboard']) { expect(pcRequest(s)).toBeNull(); expect(matchIntent(s).intent).toBe('painel-close'); }
});

describe('várias IAs em um pedido', () => {
  const none = { read: () => [] };
  test('cada uma com a sua pergunta, escrita direito', () => {
    expect(favoriteRequest('abre o ChatGPT e pergunta o que é jazz, depois abre o Gemini e pergunta o que é blues', none).pedidos).toEqual([{ acao: 'perguntar', ia: 'chatgpt', texto: 'O que é jazz?' }, { acao: 'perguntar', ia: 'gemini', texto: 'O que é blues?' }]);
    expect(favoriteRequest('pergunta no ChatGPT e no Gemini qual a capital da França', none).pedidos.map((p) => p.texto)).toEqual(['Qual a capital da França?', 'Qual a capital da França?']);
    expect(favoriteRequest('pergunta no ChatGPT se o Claude é melhor', none)).toMatchObject({ acao: 'perguntar', ia: 'chatgpt', texto: 'O Claude é melhor?' });
  });
  test('no Gemini escreve no campo; se não der, copia para colar', async () => {
    const deps = { read: () => [], open: async () => true, copy: jest.fn(async () => {}), send: jest.fn(async () => 'ok') };
    const ask = { acao: 'perguntar', ia: 'gemini', texto: 'O que é blues?' };
    expect((await runFavorite(ask, deps)).fala).toMatch(/^Perguntei ao Gemini/);
    expect(deps.copy).not.toHaveBeenCalled();
    await runFavorite(ask, { ...deps, send: async () => 'nao-enviou' });
    expect(deps.copy).toHaveBeenCalledWith('O que é blues?');
  });
});

describe('áudio no WhatsApp', () => {
  beforeEach(forgetChat);
  const drive = () => jest.fn(async (_, o) => (o.op === 'buscar' ? { estado: 'ok', nomes: ['Marisa'] } : { estado: 'ok' }));
  test('pergunta para quem, e "desligar" não vira nome', async () => {
    const r = await runChat(chatRequest('Me fala se você consegue mandar áudio pra mim no WhatsApp.'), { drive: drive(), windows: true });
    expect(r.fala).toMatch(/^Consigo\..*Para quem/);
    expect(chatRequest('Desligar.')).toBeNull();
    expect(chatRequest('Marisa')).toMatchObject({ acao: 'gravar', nome: 'Marisa' });
  });
  test('avisa antes, liga a gravação depois de se calar e sai em silêncio', async () => {
    const order = [];
    const d = drive();
    const res = await localAction({ tipo: 'conversa', pedido: chatRequest('abre a conversa com a Marisa e liga o áudio pra eu gravar') }, { speak: async (f) => { order.push(f); }, deps: { conversa: { windows: true, drive: async (a, o) => { order.push(o.op); return d(a, o); } } } });
    expect(order).toEqual(['buscar', expect.stringMatching(/^Vou ligar a gravação para Marisa/), 'gravar']);
    expect(res).toEqual({ action: 'quiet', mudo: true });
  });
  test('no Discord do computador não dá', async () => expect((await runChat({ acao: 'gravar', app: 'discord', nome: 'Bruno' }, { drive: drive(), windows: true })).fala).toMatch(/não grava áudio/));
});

test('no Discord, o nome depois do programa não se perde', () => expect(chatRequest(settle('manda mensagem no Discord pro Bruno falando oi, quer dizer, bom dia'))).toMatchObject({ app: 'discord', nome: 'Bruno', texto: 'Bom dia' }));
