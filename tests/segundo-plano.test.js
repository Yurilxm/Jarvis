import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { chatRequest, runChat } from '../src/pc/chat.js';
import { driveChat } from '../src/pc/chat-window.js';
import { favoriteRequest, forgetFavorites, readFavorites, runFavorite } from '../src/pc/favorites.js';
import { gameRequest, runGame } from '../src/pc/games.js';
import { findText } from '../src/pc/vision.js';
import { runScreen } from '../src/pc/screen-control.js';
import { connectNotion, disconnectNotion, dueToken, waitForToken } from '../src/notion/client.js';
import { runNotion } from '../src/notion/requests.js';
import { clearsChat } from '../src/voice/local.js';

const EVE = new Date(2026, 11, 24, 22, 0).getTime();
const MIDNIGHT = new Date(2026, 11, 25).getTime();
const FAVS = [
  { nome: 'ChatGPT', url: 'https://chatgpt.com/', pasta: 'IA' }, { nome: 'Kimi', url: 'https://www.kimi.com/', pasta: 'IA' },
  { nome: 'Codecademy', url: 'https://www.codecademy.com/', pasta: 'Estudo programação' }, { nome: 'Servidor', url: 'http://10.0.0.5:8000/', pasta: 'Trabalho' },
];
const read = () => FAVS;
afterEach(() => forgetFavorites());

describe('mensagem como a pessoa fala', () => {
  test.each([
    ['Manda uma mensagem pra minha mãe. O contato dela é Marisa. Manda um oi lá pra ela. Fala teste Jarvis.', { nome: 'Marisa', texto: 'Teste Jarvis' }],
    ['Quero que você envie para ela, para Marisa. Oi, aqui é um teste do Jarvis.', { nome: 'Marisa', texto: 'Oi, aqui é um teste do Jarvis.' }],
    ['JARVIS, manda mensagem no whatsapp pra mim, pra Marisa, falando: Oi, teste do Jarvis.', { nome: 'Marisa', texto: 'Oi, teste do Jarvis.' }],
    ['manda uma mensagem pra Marisa meia-noite falando feliz natal', { nome: 'Marisa', texto: 'Feliz natal', em: MIDNIGHT }],
    ['quero mandar uma mensagem exatamente meia-noite para a Marisa no WhatsApp: feliz natal', { nome: 'Marisa', texto: 'Feliz natal', em: MIDNIGHT }],
    ['à meia noite manda no whatsapp pra Marisa feliz natal', { nome: 'Marisa', texto: 'Feliz natal', em: MIDNIGHT }],
  ])('%s', (said, want) => { expect(chatRequest(said, EVE)).toMatchObject({ acao: 'enviar', ...want }); });
  test('pergunta como agendar em vez de ir à IA', () => {
    expect(chatRequest('Jarvis, você consegue agendar uma mensagem pra mim?', EVE)).toMatchObject({ acao: 'como-agendar' });
  });
  test('campo não aceitou as letras: tenta de novo escondido, e nunca passa na frente', async () => {
    const orders = [];
    const run = jest.fn(async (_s, env) => { const o = JSON.parse(env.JARVIS_CONVERSA); orders.push(Boolean(o.mostrar)); return '{"estado":"nao-escreveu"}'; });
    expect((await driveChat('whatsapp', { op: 'enviar', nome: 'Eu', texto: 'oi' }, { run })).estado).toBe('nao-escreveu');
    expect(orders).toEqual([false, false]);
    const { fala } = await runChat({ acao: 'enviar', app: 'whatsapp', nome: 'Eu', certo: true, texto: 'oi' }, { windows: true, confirmed: true, drive: async () => ({ estado: 'nao-escreveu' }) });
    expect(fala).toMatch(/segundo plano.*Não enviei nada/);
  });
  test('a busca feita na pergunta vale para o envio; dois com o mesmo nome param antes', async () => {
    const drive = jest.fn(async (_a, o) => (o.op === 'buscar' ? { estado: 'ok', nomes: ['Ana'], repetidos: [] } : { estado: 'ok' }));
    const { pedido } = await runChat({ acao: 'enviar', app: 'whatsapp', nome: 'Ana', texto: 'oi' }, { windows: true, drive });
    await runChat(pedido, { windows: true, drive, confirmed: true });
    expect(drive.mock.calls.at(-1)[1]).toMatchObject({ op: 'enviar', nome: 'Ana', unico: true });
    const two = await runChat({ acao: 'enviar', app: 'whatsapp', nome: 'Ana', texto: 'oi' }, { windows: true, drive: async () => ({ estado: 'ok', nomes: ['Ana'], repetidos: ['Ana'] }) });
    expect(two.fala).toMatch(/mais de uma conversa/);
  });
  test("a letra vai por mensagem Unicode: a versão ANSI trocava emoji por \"=M\"", () => {
    expect(fs.readFileSync("src/pc/chat-window.js", "utf-8")).toMatch(/EntryPoint="PostMessageW"[^\n]*PostMessage\(/);
  });
  test('se não confirmou o envio, não envia de novo', async () => {
    const run = jest.fn(async () => '{"estado":"nao-confirmou"}');
    await driveChat('whatsapp', { op: 'enviar', nome: 'Eu', texto: 'oi' }, { run });
    expect(run).toHaveBeenCalledTimes(1);
  });
});

test.each([['Limpa o terminal aqui pra gente.', true], ['Não, quero que você limpe aqui a nossa conversa. Bota ela aí.', true], ['limpa a conversa com a Ana no WhatsApp', false], ['não limpa a conversa', false]])('limpar: %s', (said, want) => expect(clearsChat(said)).toBe(want));

describe('favoritos do Chrome', () => {
  test('lê pastas e ignora endereço que não é de site', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fav-')), 'Bookmarks');
    fs.writeFileSync(file, JSON.stringify({ roots: { bookmark_bar: { children: [{ type: 'folder', name: 'IA', children: [{ type: 'url', name: 'Kimi', url: 'https://www.kimi.com/' }, { type: 'url', name: 'x', url: 'javascript:alert(1)' }] }] }, other: {} } }));
    expect(readFavorites(file)).toEqual([{ nome: 'Kimi', url: 'https://www.kimi.com/', pasta: 'IA' }]);
    expect(readFavorites(`${file}-nada`)).toEqual([]);
  });
  test.each([
    ['vai lá na pasta IA e entra no meu ChatGPT e escreve qual a capital da França e pesquisa isso pra mim', { acao: 'perguntar', ia: 'chatgpt', texto: 'Qual a capital da França?' }],
    ['Jarvis, vai lá na IA e entra no Kimi', { acao: 'abrir', alvo: 'Kimi', pasta: 'IA' }],
    ['entra no ChatGPT que está na pasta IA dos meus favoritos', { acao: 'abrir', alvo: 'ChatGPT' }],
    ['abre a pasta estudo programação dos favoritos', { acao: 'pasta', pasta: 'Estudo programação' }],
    ['pergunta no ChatGPT quem descobriu o Brasil', { acao: 'perguntar', texto: 'Quem descobriu o Brasil?' }],
  ])('%s', (said, want) => expect(favoriteRequest(said, { read })).toMatchObject(want));
  test.each(['abre a pasta Downloads', 'abre o chat da Ana', 'manda mensagem no WhatsApp pra Ana', 'pesquisa gatos no YouTube', 'vou ter que tomar outro banho'])('não é favorito: %s', (said) => expect(favoriteRequest(said, { read })).toBeNull());
  test('lista a pasta e depois aceita só o nome', async () => {
    const r = await runFavorite({ acao: 'pasta', pasta: 'IA' }, { read });
    expect(r.fala).toMatch(/ChatGPT, Kimi\. Qual eu abro/);
    expect(favoriteRequest('o Kimi', { read })).toMatchObject({ acao: 'abrir', alvo: 'Kimi' });
  });
  test('a pergunta vai codificada no endereço; onde não dá, copia', async () => {
    const open = jest.fn(async () => true); const copy = jest.fn(async () => {});
    await runFavorite({ acao: 'perguntar', ia: 'chatgpt', texto: 'a&b?' }, { open, copy, send: async () => 'ok' });
    expect(open).toHaveBeenCalledWith('https://chatgpt.com/?q=a%26b%3F');
    expect(copy).not.toHaveBeenCalled();
    expect((await runFavorite({ acao: 'perguntar', ia: 'gemini', texto: 'oi' }, { open, copy })).fala).toMatch(/colar/);
    expect(copy).toHaveBeenCalledWith('oi');
  });
});

describe('Notion liga sozinho', () => {
  const TOKEN = `ntn_${'a'.repeat(40)}`;
  const get = async () => ({ ok: true, json: async () => ({}) });
  afterEach(() => disconnectNotion());
  test('sem pedido, nem olha a área de transferência', async () => {
    const clipboard = jest.fn(async () => TOKEN);
    expect(await dueToken({ clipboard })).toBeNull();
    expect(clipboard).not.toHaveBeenCalled();
  });
  test('depois de abrir a página, liga quando o token é copiado, até no meio de um texto', async () => {
    waitForToken();
    const connect = (o) => connectNotion({ ...o, get });
    expect(await dueToken({ clipboard: async () => 'outra coisa', connect })).toBeNull();
    expect(await dueToken({ clipboard: async () => `NOTION_TOKEN=${TOKEN}\n`, connect })).toMatch(/Notion ligado/);
    expect(await dueToken({ clipboard: async () => TOKEN, connect })).toBeNull();
  });
  test('a espera vence', async () => {
    waitForToken(Date.now() - 60 * 60 * 1000);
    const clipboard = jest.fn();
    expect(await dueToken({ clipboard })).toBeNull();
    expect(clipboard).not.toHaveBeenCalled();
  });
  test('token recusado avisa uma vez só', async () => {
    waitForToken();
    const connect = async () => { throw new Error('O Notion não aceita'); };
    expect(await dueToken({ clipboard: async () => TOKEN, connect })).toMatch(/não aceita/);
    expect(await dueToken({ clipboard: async () => TOKEN, connect })).toBeNull();
  });
  test('abre a página no aplicativo; sem ele, no navegador', async () => {
    const api = { hasNotion: () => false, connectNotion: async () => false };
    const launch = jest.fn(async () => true); const open = jest.fn(async () => true); const wait = jest.fn();
    await runNotion({ acao: 'ligar' }, { api, launch, open, wait, program: async () => ({ nome: 'Notion' }) });
    expect(launch).toHaveBeenCalledWith({ uri: 'notion://www.notion.so/developers/tokens' });
    expect(open).not.toHaveBeenCalled();
    await runNotion({ acao: 'ligar' }, { api, launch, open, wait, program: async () => null });
    expect(open).toHaveBeenCalled();
    expect(wait).toHaveBeenCalledTimes(2);
  });
});

describe('visão', () => {
  const line = (f, t, ...ws) => ws.map((n, i) => ({ n, f, l: 100 + i * 100, t, w: 80, a: 20 }));
  const MENU = [...line(1, 10, 'J0GAR'), ...line(2, 10, 'LOJA'), ...line(3, 10, 'CARREIRA')];
  const LOBBY = [...MENU, ...line(4, 900, 'PROCURAR', 'PARTIDA')];
  test('acha palavras seguidas e perdoa letra trocada', () => {
    expect(findText(LOBBY, 'procurar partida')).toEqual({ x: 190, y: 910 });
    expect(findText(LOBBY, 'jogar')).toEqual({ x: 140, y: 20 });
    expect(findText(LOBBY, 'vender')).toBeNull();
  });
  test.each([['abre o Valorant e clica em procurar partida', 'fila'], ['abre a loja do Valorant', 'loja'], ['clica em carreira no Valorant', 'clicar']])('%s', (said, acao) => expect(gameRequest(said)).toMatchObject({ acao }));
  test.each(['abre o Valorant', 'pesquisa loja do Valorant no Google', 'clica em jogar', 'abre a pasta Valorant dos favoritos'])('não é do jogo: %s', (said) => expect(gameRequest(said)).toBeNull());
  test('sempre pergunta antes, com o risco', async () => {
    const vision = jest.fn();
    expect((await runGame({ acao: 'fila' }, { vision, windows: true })).pergunta).toMatch(/Riot pode punir/);
    expect(vision).not.toHaveBeenCalled();
  });
  test('fora do menu não clica', async () => {
    const vision = jest.fn(async () => ({ estado: 'ok', palavras: line(1, 10, 'Vida', '100') }));
    expect((await runGame({ acao: 'fila' }, { confirmed: true, vision, wait: async () => {}, windows: true })).fala).toMatch(/não cliquei/);
    expect(vision.mock.calls.every(([o]) => o.op === 'ler')).toBe(true);
  });
  test('jogo fechado: abre, espera o menu e clica em cada passo uma vez', async () => {
    let page = null; const clicks = [];
    const launch = jest.fn(async () => { page = MENU; return true; });
    const vision = async (o) => { if (o.op === 'clicar') { clicks.push(o.y); page = LOBBY; return { estado: 'ok' }; } return page ? { estado: 'ok', palavras: page } : { estado: 'sem-janela' }; };
    const r = await runGame({ acao: 'fila' }, { confirmed: true, vision, riot: async (app, d) => { await d.launch(app); return { estado: 'jogando' }; }, launch, apps: async () => [{ nome: 'VALORANT', appId: 'x' }], wait: async () => {}, windows: true });
    expect(clicks).toEqual([20, 910]);
    expect(r.fala).toMatch(/Cliquei em procurar partida/);
  });
  test('"clica em…" sem botão conhecido procura na imagem e pergunta', async () => {
    const drive = async () => ({ estado: 'ok', h: '7', janela: 'Jogo', itens: [] });
    const vision = jest.fn(async (o) => (o.op === 'ler' ? { estado: 'ok', palavras: LOBBY } : { estado: 'ok' }));
    const r = await runScreen({ acao: 'clicar', alvo: 'loja' }, { drive, vision, windows: true });
    expect(r.pergunta).toMatch(/Clico ali/);
    await runScreen(r.pedido, { confirmed: true, drive, vision, windows: true });
    expect(vision).toHaveBeenLastCalledWith({ op: 'clicar', h: '7', x: 140, y: 20 });
  });
});
