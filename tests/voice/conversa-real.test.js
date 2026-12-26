import { test, expect, jest, beforeEach } from '@jest/globals';
import { extensionRequest, mailRequest } from '../../src/email/requests.js';
import { pcRequest } from '../../src/pc/requests.js';
import { closeApp, findApp, findFolder, launchApp } from '../../src/pc/apps.js';
import { handleText } from '../../src/voice/handlers.js';
import { findBrowser, forgetWeb, openWeb, webRequest } from '../../src/pc/web.js';
import { forgetMail } from '../../src/voice/mail.js';
import { NOT_LINKED, parseAssistantReply } from '../../src/voice/assistant.js';
import { parseConfirmation } from '../../src/voice/session.js';
import { PanelHub } from '../../src/painel/hub.js';

// Frases de uma conversa de verdade que deram errado. Nada abre programas nem lê e-mails reais.
let spoken;
const mail = (uid, repo, day, extra = {}) => ({ uid, messageId: `<${uid}@x>`, fromName: 'GitHub', from: 'notifications@github.com', subject: `[eu/${repo}] Run failed: Tests - main (abc1234)`, date: new Date(2026, 9, day), category: 'normal', ...extra });
const items = [mail(1, 'scanner', 20), mail(2, 'Chess-coach', 10)];
const base = (over = {}) => ({
  execute: true, hasTerminal: false, projects: [{ name: 'Chess-coach', path: 'c' }, { name: 'scanner', path: 's' }, { name: 'Nick_site', path: 'n' }],
  speak: async (t) => { spoken.push(t); }, show: async () => true, focus: async () => null, interpret: jest.fn(async () => null),
  mail: { load: () => items, body: () => null, installed: () => 'ativa', failure: async (f) => ({ registro: f.repo }), localProject: async (f, ps) => ps.find((p) => p.name === f.repo) }, ...over,
});
const pc = () => ({ windows: true, listApps: async () => [{ nome: 'Steam', appId: 's' }, { nome: 'VALORANT', arquivo: 'v.lnk' }], launchApp: jest.fn(async () => true), openFolder: jest.fn(async () => true), openUrl: jest.fn(async () => true), power: jest.fn(async () => true), closeApp: jest.fn(async () => 1), mediaKey: jest.fn(), volume: jest.fn(async () => ({ antes: 1, agora: 2, mudo: false })), lockScreen: jest.fn(async () => true), showDesktop: jest.fn() });
beforeEach(() => { spoken = []; forgetMail(); forgetWeb(); jest.spyOn(console, 'log').mockImplementation(() => {}); });

test('o erro levado ao agente é o do e-mail que acabou de ser achado', async () => {
  await handleText('Jarvis, você consegue achar o e-mail que deu problema lá do GitHub no projeto Chess Coach?', base());
  expect(spoken.join()).toMatch(/Chess-coach/);
  const r = await handleText('Leva esse erro aí pro agente, pra gente corrigir.', base());
  expect(r.action).toBe('confirm');
  expect(r.match.run.projeto.name).toBe('Chess-coach');
  expect(parseConfirmation('Sim, pode abrir o agente nesse projeto aí.', r.question)).toBe(true);
});

test.each([
  ['Sim, abre o Chrome', null], ['Sim, mas no outro projeto', null], ['pode não', false], ['Sim, qual é meu último e-mail?', null], ['sim', true], ['Sim, por favor', true], ['pode abrir sim', true], ['não, deixa', false], ['sim, apaga tudo', null],
])('"%s" para abrir o agente → %s', (text, expected) => expect(parseConfirmation(text, 'Tests falhou no scanner. Abro o agente nesse projeto? O erro vai para a IA dele.')).toBe(expected));

test('no painel e no celular, "sim" escrito ou falado também responde à pergunta', async () => {
  const handle = jest.fn(async (t, o) => (o.confirmed ? { action: 'done' } : { action: 'confirm', question: 'Abro o agente nesse projeto?', match: { argv: ['x'] } }));
  const hub = new PanelHub({ handle });
  hub.say('abre o agente'); await new Promise((r) => setImmediate(r));
  hub.say('sim, pode abrir'); await new Promise((r) => setImmediate(r));
  expect(handle.mock.calls[1][1].confirmed).toEqual({ argv: ['x'] });
});

test.each([
  ['Você consegue verificar se a extensão, o arquivo jarvis-quarentena, já está, se você já está conseguindo ler, já está adicionado?', 'extension-status'],
  ['Tá, eu... Eu acho que eu consegui aqui. Eu passei pra lá a extensão. Você consegue verificar pra mim agora se tá tudo certinho?', 'extension-status'],
  ['Eu já instalhei a extensão lá. Agora você consegue ver se tá tudo certo.', 'extension-status'],
  ['Jarvis, eu reparei uma coisa. Quando abriu aqui na pasta do Thunderbird, tem o jarvis_quarentena e tem o jarvis-quarentena.xpress', 'extension-files'],
  ['Deu o que não dava para adicionar a extensão porque estava corrompido. Aí eu adicionei o jarvis-quarentena.xpi Aí ele foi. Tem como você excluir o jarvis-quarentena?', 'extension-files'],
])('fala da extensão, não dos e-mails: %s', async (text, id) => {
  const system = jest.fn(async () => ({ ok: true, speech: 'ok' }));
  expect((await handleText(text, base({ system }))).action).toBe('done');
  expect(system).toHaveBeenCalledWith(id);
});
test('a quarentena continua sendo quarentena', () => {
  expect(extensionRequest('Jarvis, quarentena: exclui tudo')).toBeNull();
  expect(extensionRequest('Instala a extensão então.')).toBeNull();
  expect(mailRequest('exclui a quarentena')).toMatchObject({ acao: 'lixeira', naQuarentena: true });
});

test('último e-mail e tradução têm resposta própria, sem passar pela IA', async () => {
  const opts = base();
  await handleText('Você consegue ver qual é meu último e-mail aí?', opts);
  expect(spoken[0]).toMatch(/mais recente não lido é: .*scanner/);
  await handleText('Perfeito. Você achou ele. Você consegue traduzir ele pra mim porque ele tá em inglês?', opts);
  expect(spoken[1]).toMatch(/O texto não foi baixado/); // pediu a tradução: aqui não há texto para traduzir
  expect(opts.interpret).not.toHaveBeenCalled();
  expect(parseAssistantReply(JSON.stringify({ tipo: 'resposta', texto: 'Não, sou um modelo de linguagem e não tenho acesso direto aos seus e-mails.' }))).toEqual({ answer: NOT_LINKED });
});

test('abre programa, jogo, pasta e site pelo nome, inclusive ouvido errado', async () => {
  const p = pc();
  for (const t of ['Abre a Steam', 'abre o jogo Valorante', 'abre a pasta downloads pra mim', 'abre a pasta nick site']) await handleText(t, base({ pc: p }));
  expect(p.launchApp.mock.calls.map(([a]) => a.nome)).toEqual(['Steam', 'VALORANT']);
  expect(p.openFolder.mock.calls.map(([f]) => f.nome)).toEqual(['Downloads', 'Nick_site']);
});

test('desligar o computador pergunta antes; sem o "sim", nada acontece', async () => {
  const p = pc();
  const r = await handleText('desliga o computador', base({ pc: p }));
  expect(r.action).toBe('confirm');
  expect(p.power).not.toHaveBeenCalled();
  await handleText('', base({ pc: p, confirmed: r.match }));
  expect(p.power).toHaveBeenCalledWith('desligar');
});

test.each(['desligar', 'Tá, deixa eu desligar', 'para', 'abre o painel', 'fecha o painel', 'abre o projeto Nick site', 'abre meu e-mail', 'não abre a Steam', 'abre um PR', 'abre o agente'])('não é programa: %s', (t) => expect(pcRequest(t)).toBeNull());

test('o nome falado nunca vira caminho nem comando', async () => {
  const run = jest.fn(async () => true);
  expect(findApp('..\\..\\windows\\cmd.exe & calc', [{ nome: 'Steam' }])).toEqual([]);
  expect(findFolder('../../etc', [], 'nao-existe')).toBeNull();
  expect(await launchApp({ uri: 'file:///c:/x.exe' }, { run })).toBe(false);
  expect(run).not.toHaveBeenCalled();
  const ps = jest.fn(async () => '0');
  expect(await closeApp('Windows', { run: ps })).toBe(0);
  expect(ps).not.toHaveBeenCalled();
  await closeApp('x*"; calc', { run: ps });
  expect(ps.mock.calls[0][0]).not.toContain('calc');
  expect(ps.mock.calls[0][1].JARVIS_ALVO).toBe('x"; calc');
});

test('site e pesquisa vão para o navegador e o site que a pessoa disse', async () => {
  const open = jest.fn(async () => true);
  const prefer = jest.fn();
  const opts = base({ web: { open, prefer, find: () => 'x' } });
  const go = async (t) => { await handleText(t, opts); return open.mock.calls.at(-1); };
  const search = 'https://www.youtube.com/results?search_query=react%20martim%20m%C3%BAsica%20inglaterra';
  expect(await go('Tá, agora entra no YouTube lá no Brave.')).toEqual(['https://www.youtube.com', { navegador: 'brave' }]);
  expect(await go('Eu falei no Brave, não no Chrome.')).toEqual(['https://www.youtube.com', { navegador: 'brave' }]);
  expect(prefer).toHaveBeenCalledWith('brave', 'youtube');
  expect((await go('Pesquisa pra mim lá no YouTube. Bota assim: react martim música inglaterra.'))[0]).toBe(search);
  expect((await go('Eu quero que você faça essa pesquisa no YouTube pra mim, não no Chrome.'))[0]).toBe(search);
  expect(open).toHaveBeenCalledTimes(4);
  expect(opts.interpret).not.toHaveBeenCalled();
});

test('sem navegador na frase usa o preferido; só abre https', async () => {
  const run = jest.fn(async () => true);
  const fallback = jest.fn(async () => true);
  const find = (id) => (id === 'brave' ? 'brave.exe' : null);
  await openWeb('https://x.com/a', { preferred: 'brave', find, run, fallback });
  expect(run).toHaveBeenCalledWith('brave.exe', ['https://x.com/a']);
  await openWeb('https://x.com/a', { find, run, fallback, preferred: null });
  expect(fallback).toHaveBeenCalledTimes(1);
  expect(await openWeb('file:///c:/x', { preferred: 'brave', find, run, fallback })).toBe(false);
  expect(findBrowser('constructor')).toBeNull();
});

test.each(['procura o e-mail do YouTube', 'acha o erro do GitHub', 'não abre o YouTube', 'abre o PR do projeto no GitHub', 'pesquisa o clima no Google', 'abre o Brave'])('não é pedido de site: %s', (t) => expect(webRequest(t)).toBeNull());

test('perguntar o código do celular conecta o celular, não lista tarefas', async () => {
  const system = jest.fn(async () => ({ ok: true, speech: 'ok' }));
  await handleText('Qual é o código que eu tenho que colocar aqui no meu telefone para conectar com você?', base({ system }));
  expect(system).toHaveBeenCalledWith('celular-parear');
});
