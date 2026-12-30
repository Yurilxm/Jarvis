import { describe, test, expect, jest, beforeAll, beforeEach, afterEach, afterAll } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

let home;
let mods;
const oldDir = process.env.JARVIS_DEV_DIR;
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-painel-'));
  process.env.JARVIS_DEV_DIR = home;
  mods = {
    ...(await import('../src/painel/server.js')), ...(await import('../src/painel/hub.js')),
    ...(await import('../src/painel/link.js')), ...(await import('../src/painel/cards.js')), ...(await import('../src/painel/voice.js')),
  };
});
afterAll(() => {
  if (oldDir === undefined) delete process.env.JARVIS_DEV_DIR;
  else process.env.JARVIS_DEV_DIR = oldDir;
  fs.rmSync(home, { recursive: true, force: true });
});

let ctx;
const handle = jest.fn();
beforeEach(async () => {
  handle.mockReset().mockImplementation(async (_t, { speak }) => { await speak('feito'); return { action: 'done' }; });
  const hub = new mods.PanelHub({ handle });
  const voice = Object.assign(new EventEmitter(), { status: () => ({ voz: 'desligado' }), command: jest.fn(() => ({ voz: 'iniciando' })) });
  const server = mods.createPanelServer({ hub, voice, cards: { email: async () => ({ total: 3 }), jira: async () => { throw new Error('Token do Jira inválido'); } } });
  const link = await server.listen(0);
  ctx = { hub, voice, server, ...link, base: `http://127.0.0.1:${link.port}` };
  const login = await call('/' + new URL(link.url).search);
  ctx.cookie = login.headers['set-cookie'][0].split(';')[0];
  ctx.login = login;
});
afterEach(() => ctx.server.close());

/** Pedido cru, porque o fetch não deixa trocar Host nem Origin. */
function call(route, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(ctx.base + route, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
}
const auth = (extra = {}) => ({ cookie: ctx.cookie, ...extra });
const post = (route, body, headers = {}) => call(route, { method: 'POST', body, headers: auth({ origin: ctx.base, ...headers }) });
const settle = () => new Promise((r) => setTimeout(r, 20));

test('o comando do painel carrega inteiro', async () => {
  expect(Object.keys(await import('../src/commands/painel.js')).length).toBeGreaterThan(0);
});

test('todo cartão da página tem dados registrados no comando e lugar no HTML', () => {
  const read = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf-8');
  const page = read('painel/web/app.js');
  const names = [...page.matchAll(/dados: '(\w+)'/g)].map((m) => m[1]);
  expect(names).toEqual(expect.arrayContaining(['email', 'mensagens', 'hoje']));
  for (const name of [...names, 'jira', 'projetos']) expect(read('commands/painel.js')).toMatch(new RegExp(`\\b${name}: (?:cached\\(|todayCard\\(|inbox)`));
  for (const [, side] of page.matchAll(/lado: '(\w+)'/g)) expect(read('painel/web/index.html')).toContain(`id="${side}"`);
  // a CSP bloquearia
  expect(read('painel/web/index.html')).not.toMatch(/ style=| on\w+=/);
  expect(page).not.toMatch(/innerHTML|insertAdjacentHTML/);
});

test('encerrar exige a mesma origem e avisa depois de responder', async () => {
  const onQuit = jest.fn();
  const server = mods.createPanelServer({ hub: ctx.hub, voice: ctx.voice, cards: {}, onQuit });
  const { url, port } = await server.listen(0);
  const base = `http://127.0.0.1:${port}`;
  const cookie = (await fetch(url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  const quit = (origin, body = '{"tudo":true}') => fetch(base + '/api/encerrar', { method: 'POST', body, headers: { cookie, origin, 'content-type': 'application/json' } });
  expect((await quit('https://malicioso.example')).status).toBe(403);
  expect(onQuit).not.toHaveBeenCalled();
  expect((await quit(base, '{}')).status).toBe(202); // fechar a janela mantém a escuta
  await settle();
  expect(onQuit).not.toHaveBeenCalled();
  expect((await quit(base)).status).toBe(202);
  await settle();
  expect(onQuit).toHaveBeenCalledTimes(1);
  await server.close();
});

test('ler e-mail: só com cookie, só por número, e nunca vai para a conversa', async () => {
  const readEmail = jest.fn((uid) => (uid === 7 ? { assunto: 'x', texto: '<b>oi</b>' } : null));
  const server = mods.createPanelServer({ hub: ctx.hub, voice: ctx.voice, cards: {}, readEmail });
  const { url, port } = await server.listen(0);
  const cookie = (await fetch(url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  const get = (id, headers = { cookie }) => fetch(`http://127.0.0.1:${port}/api/email/${id}`, { headers });
  expect((await get(7, {})).status).toBe(403);
  const res = await get(7);
  expect(res.headers.get('content-type')).toMatch(/json/);
  expect((await res.json()).texto).toBe('<b>oi</b>');
  expect((await get(8)).status).toBe(404);
  expect((await get('..%2f7')).status).toBe(404);
  expect(ctx.hub.messages).toEqual([]);
  await server.close();
});

describe('e-mail do cartão até a leitura', () => {
  test('todo item do cartão tem um id que a rota abre, e o e-mail aberto vira o "esse"', async () => {
    const FIXTURE = new URL('./email/fixtures/thunderbird', import.meta.url);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-painel-tb-'));
    fs.cpSync(FIXTURE, root, { recursive: true });
    const tb = await import('../src/email/thunderbird.js');
    const inbox = tb.findInbox({ root });
    const { messages } = tb.readUnread(inbox);
    expect(messages.every((m) => Number.isInteger(m.uid))).toBe(true);

    const readEmail = (uid) => (messages.some((m) => m.uid === uid) ? { assunto: 'x', texto: 'y' } : null);
    const server = mods.createPanelServer({ hub: ctx.hub, voice: ctx.voice, cards: {}, readEmail });
    const { url, port, eventToken } = await server.listen(0);
    const base = `http://127.0.0.1:${port}`;
    const cookie = (await fetch(url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
    const focus = async (token = eventToken) => fetch(`${base}/interno/foco`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'x-jarvis-token': token } });
    expect(await (await focus()).json()).toEqual({ email: null });
    for (const m of messages) expect((await fetch(`${base}/api/email/${m.uid}`, { headers: { cookie } })).status).toBe(200);
    expect(await (await focus()).json()).toEqual({ email: messages.at(-1).uid });
    expect((await focus('errado')).status).toBe(403);
    // o que a tela antiga pedia quando o cartão não trazia id
    expect((await fetch(`${base}/api/email/undefined`, { headers: { cookie } })).status).toBe(404);
    await fetch(`${base}/api/email-fechado`, { method: 'POST', body: '{}', headers: { cookie, origin: base, 'content-type': 'application/json' } });
    expect(server.focus()).toBeNull();
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe('ícones, README e janela', () => {
  test('a marca sai do domínio, nunca do nome nem de remetente suspeito, e todas têm desenho', async () => {
    const { brandOf, knownBrands } = await import('../src/painel/brands.js');
    expect(brandOf({ from: 'noreply@github.com' })).toBe('github');
    expect(brandOf({ from: 'x@accounts.google.com' })).toBe('google');
    for (const from of ['a@github.com.golpe.example', 'github@golpe.example', 'a@notgithub.com', '', undefined]) expect(brandOf({ from })).toBeNull();
    expect(brandOf({ from: 'noreply@github.com', authFailed: true })).toBeNull();
    const drawn = fs.readFileSync(new URL('../src/painel/web/marcas.js', import.meta.url), 'utf-8');
    expect(knownBrands().filter((b) => !drawn.includes(`  ${b}: ["#`))).toEqual([]);
  });

  test('README inteiro pela rota e na conversa; fechar a janela exige o token', async () => {
    const doc = { texto: `# Oi\n${'x'.repeat(9000)}`, cortado: false };
    const hub = new mods.PanelHub({});
    const server = mods.createPanelServer({ hub, voice: ctx.voice, cards: {}, readme: (n) => (n === 'loja' ? doc : null) });
    const { url, port, eventToken } = await server.listen(0);
    const base = `http://127.0.0.1:${port}`;
    const cookie = (await fetch(url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
    const get = (p) => fetch(base + p, { headers: { cookie } });
    expect(await (await get('/api/readme?nome=loja')).json()).toEqual(doc);
    expect((await get('/api/readme?nome=..%2F')).status).toBe(404);
    expect((await get('/marcas.js')).status).toBe(200);
    server.show({ tela: 'readme', nome: 'loja' });
    expect(hub.messages.at(-1)).toMatchObject({ de: 'leitura', titulo: 'README · loja', texto: doc.texto });
    expect(server.show({ tela: 'readme', nome: 'outro' })).toBe(false);
    const windows = (token) => fetch(`${base}/interno/janelas`, { method: 'POST', body: '{"fechar":true}', headers: { 'content-type': 'application/json', 'x-jarvis-token': token } });
    expect((await windows('errado')).status).toBe(403);
    expect(await (await windows(eventToken)).json()).toEqual({ abertas: 0, celulares: 0 });
    await server.close();
  });
});

describe('quadro de comandos', () => {
  test('consulta roda direto; o resto pergunta antes; com argumento só copia', async () => {
    const { listCommands, resolveCommand } = await import('../src/painel/commands.js');
    const list = listCommands();
    expect(list.find((c) => c.id === 'status')).toMatchObject({ comando: 'jarvis status', modo: 'consulta' });
    expect(list.every((c) => c.comando && c.resumo && c.secao)).toBe(true);
    for (const id of ['commit', 'undo', 'merge', 'pull', 'release', 'update', 'jira-create']) expect(resolveCommand(id).janela).toBe(true);
    for (const id of ['jira-delete', 'pr-merge', 'painel', 'nao-existe', '__proto__']) expect(resolveCommand(id)).toBeNull();

    const run = jest.fn(async () => ({ code: 0, lines: ['ok'] }));
    const openWindow = jest.fn(() => ({ ok: true }));
    const hub = new mods.PanelHub({ run, openWindow });
    hub.runCommand(resolveCommand('status'));
    await settle();
    expect(run.mock.calls[0][0]).toEqual(['status']);
    hub.runCommand(resolveCommand('undo'));
    await settle();
    expect(openWindow).not.toHaveBeenCalled();
    const question = hub.messages.at(-1);
    expect(question).toMatchObject({ confirmar: true });
    hub.answer(question.id, true);
    await settle();
    expect(openWindow.mock.calls[0][0]).toEqual(['undo']);
  });

  test('a voz abre uma tela só com o token e só das conhecidas', async () => {
    const ask = (tela, token = ctx.eventToken) => call('/interno/mostrar', { method: 'POST', body: { tela }, headers: { 'x-jarvis-token': token } });
    expect((await ask('comandos', 'x')).status).toBe(403);
    expect(JSON.parse((await ask('comandos')).text)).toEqual({ visto: false }); // nenhuma janela aberta
    expect(JSON.parse((await ask('outra')).text)).toEqual({ visto: false });
  });
});

describe('ação em projeto', () => {
  const project = { name: 'loja', path: '/p/loja' };
  test('roda na pasta do projeto e mostra o resultado; ocupado recusa outra', async () => {
    let release;
    const run = jest.fn(() => new Promise((r) => { release = () => r({ code: 0, lines: ['tudo certo'] }); }));
    const hub = new mods.PanelHub({ run });
    const action = { titulo: 'Situação', argv: () => ['status'] };
    expect(hub.runProject({ project, action })).toBe(true);
    expect(hub.runProject({ project, action })).toBe(false);
    release();
    await settle();
    expect(run).toHaveBeenCalledWith(['status'], { cwd: '/p/loja' });
    expect(hub.messages.map((m) => m.de)).toEqual(['voce', 'saida', 'jarvis']);
    expect(hub.busy).toBe(false);
  });

  test('agente abre janela em vez de rodar escondido', async () => {
    const run = jest.fn();
    const openWindow = jest.fn(() => ({ ok: true }));
    const hub = new mods.PanelHub({ run, openWindow });
    hub.runProject({ project, action: { titulo: 'Agente', window: true, argv: (p) => ['agente', '--projeto', p.name] } });
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith(['agente', '--projeto', 'loja'], '/p/loja', 'new-window');
  });
});

test('cartões novos: projetos com alterações primeiro; servidor aberto na rede vira atenção', async () => {
  const states = { a: { branch: 'main', changes: 0, lastCommit: 9 }, b: { branch: 'x', changes: 2, lastCommit: 1 }, c: null };
  const p = await mods.projectsCard({ list: () => ['a', 'b', 'c'].map((n) => ({ name: n, path: n })), state: async (n) => states[n] });
  expect(p.projetos.map((x) => x.nome)).toEqual(['b', 'a', 'c']);
  const s = await mods.systemsCard({ fcc: async () => ({ online: true, open: true }), seen: () => null });
  expect(s.itens.map((i) => i.estado)).toEqual(['atencao', 'desligado']);
});

describe('acesso', () => {
  test('o link vira cookie HttpOnly e some do endereço', () => {
    expect(ctx.login.status).toBe(302);
    expect(ctx.login.headers.location).toBe('/');
    expect(ctx.login.headers['set-cookie'][0]).toMatch(/HttpOnly; SameSite=Strict/);
  });

  test('sem cookie, com chave errada ou Host de outro site: recusado', async () => {
    for (const route of ['/', '/app.js', '/api/cartao/email', '/api/eventos', '/?chave=errada']) expect((await call(route)).status).toBe(403);
    expect((await call('/', { headers: auth({ host: 'malicioso.example' }) })).status).toBe(403);
  });

  test('outro site não consegue mandar pedido (CSRF)', async () => {
    expect((await post('/api/falar', { texto: 'faz o commit' }, { origin: 'https://malicioso.example' })).status).toBe(403);
    expect((await call('/api/falar', { method: 'POST', body: { texto: 'x' }, headers: auth() })).status).toBe(403);
    expect((await post('/api/falar', { texto: 'x' }, { 'content-type': 'text/plain' })).status).toBe(415);
    expect(handle).not.toHaveBeenCalled();
  });

  test('só escuta em 127.0.0.1 e serve com CSP', async () => {
    const page = await call('/', { headers: auth() });
    expect(page.status).toBe(200);
    expect(page.headers['content-security-policy']).toMatch(/default-src 'none'; script-src 'self'/);
    expect(page.text).not.toMatch(/<script>|style="|onclick=|https?:\/\//);
    expect((await call('/../server.js', { headers: auth() })).status).toBe(404);
  });
});

describe('conversa', () => {
  const texts = () => ctx.hub.messages.map((m) => [m.de, m.texto]);

  test('pedido passa pelo mesmo núcleo da voz', async () => {
    expect((await post('/api/falar', { texto: ' status ' })).status).toBe(202);
    await settle();
    expect(handle.mock.calls[0][0]).toBe('status');
    expect(handle.mock.calls[0][1]).toMatchObject({ execute: true, hasTerminal: false });
    expect(texts()).toEqual([['voce', 'status'], ['jarvis', 'feito']]);
  });

  test('ação que altera algo espera o Sim, uma vez só', async () => {
    const match = { intent: 'pull', argv: ['pull'] };
    handle.mockImplementationOnce(async () => ({ action: 'confirm', match, question: 'Posso fazer?' }));
    await post('/api/falar', { texto: 'atualiza' });
    await settle();
    const { id } = ctx.hub.messages.at(-1);
    expect(handle).toHaveBeenCalledTimes(1);
    expect((await post('/api/confirmar', { id: id + 9, aceitar: true })).status).toBe(409);
    expect((await post('/api/confirmar', { id, aceitar: true })).status).toBe(202);
    await settle();
    expect(handle.mock.calls[1][1].confirmed).toBe(match);
    expect((await post('/api/confirmar', { id, aceitar: true })).status).toBe(409);
  });

  test('"Não" ou outro pedido descartam a ação', async () => {
    handle.mockImplementation(async () => ({ action: 'confirm', match: {}, question: 'Posso fazer?' }));
    await post('/api/falar', { texto: 'a' });
    await settle();
    const first = ctx.hub.messages.at(-1).id;
    await post('/api/falar', { texto: 'b' });
    await settle();
    expect((await post('/api/confirmar', { id: first, aceitar: true })).status).toBe(409);
    expect((await post('/api/confirmar', { id: ctx.hub.messages.at(-1).id, aceitar: 'true' })).status).toBe(202); // só o booleano true aceita
    expect(handle).toHaveBeenCalledTimes(2);
    expect(texts().at(-1)).toEqual(['jarvis', 'Tudo bem, não fiz nada.']);
  });

  test('um pedido por vez; texto inválido é recusado', async () => {
    let finish;
    handle.mockImplementationOnce(() => new Promise((r) => { finish = () => r({ action: 'unknown' }); }));
    await post('/api/falar', { texto: 'um' });
    expect((await post('/api/falar', { texto: 'dois' })).status).toBe(409);
    finish();
    await settle();
    expect(texts().at(-1)[1]).toMatch(/Não entendi/);
    for (const texto of ['', '  ', 'x'.repeat(501), 5]) expect((await post('/api/falar', { texto })).status).toBe(400);
  });

  test('mensagens da escuta chegam pelo canal interno, sem ir para o disco', async () => {
    mods.writePanelLink({ port: ctx.port, eventToken: ctx.eventToken, url: 'u' });
    await mods.notifyPanel({ de: 'voce', texto: 'frase falada' });
    expect(texts()).toEqual([['voce', 'frase falada']]);
    expect(fs.readdirSync(home).map((f) => fs.readFileSync(path.join(home, f), 'utf-8')).join()).not.toContain('frase falada');
    const bad = await call('/interno/mensagem', { method: 'POST', body: { de: 'voce', texto: 'x' }, headers: auth({ 'x-jarvis-token': 'errado' }) });
    expect(bad.status).toBe(403);
    mods.clearPanelLink();
    expect(mods.readPanelLink()).toBeNull();
    await mods.notifyPanel({ de: 'voce', texto: 'sem painel' }); // não lança
  });

  test('eventos: histórico ao abrir e novidades em seguida', async () => {
    ctx.hub.add('jarvis', 'antes');
    const stream = await new Promise((resolve) => http.get(ctx.base + '/api/eventos', { headers: auth() }, resolve));
    let text = '';
    stream.on('data', (c) => { text += c; });
    await settle();
    ctx.hub.add('jarvis', 'depois');
    await settle();
    expect(text).toMatch(/event: inicio\ndata: .*antes.*desligado/);
    expect(text).toMatch(/event: mensagem\ndata: .*depois/);
    stream.destroy();
  });
});

test('cartões: dados, erro claro e voz', async () => {
  expect(JSON.parse((await call('/api/cartao/email', { headers: auth() })).text)).toEqual({ total: 3 });
  const jira = await call('/api/cartao/jira', { headers: auth() });
  expect([jira.status, JSON.parse(jira.text)]).toEqual([502, { erro: 'Token do Jira inválido' }]);
  expect((await call('/api/cartao/constructor', { headers: auth() })).status).toBe(404);
  await post('/api/voz', { acao: 'ligar' });
  expect(ctx.voice.command).toHaveBeenCalledWith('ligar');
  expect((await post('/api/voz', { acao: 'formatar' })).status).toBe(400);
});

test('cache: divide a leitura, renova quando pedido e não guarda erro', async () => {
  let n = 0;
  const get = mods.cached(async () => { n += 1; if (n === 3) throw new Error('caiu'); return n; }, 10000);
  expect(await Promise.all([get(), get()])).toEqual([1, 1]);
  expect(await get()).toBe(1);
  expect(await get(true)).toBe(2);
  await expect(get(true)).rejects.toThrow('caiu');
  expect(await get()).toBe(4);
});

test('escuta fala com o painel certo: link de processo encerrado é ignorado', () => {
  fs.writeFileSync(path.join(home, 'painel.json'), JSON.stringify({ port: 1, eventToken: 'x', url: 'u', pid: 2 ** 30 }));
  expect(mods.readPanelLink()).toBeNull();
  fs.rmSync(path.join(home, 'painel.json'));
});

test('voz: liga um processo só e avisa se ele cair', async () => {
  const child = Object.assign(new EventEmitter(), { kill: jest.fn() });
  const start = jest.fn(() => child);
  const voice = new mods.VoiceLink({ start });
  expect(voice.command('ligar')).toEqual({ voz: 'iniciando' });
  voice.command('ligar');
  expect(start).toHaveBeenCalledTimes(1);
  child.emit('exit', 1);
  expect(voice.status()).toMatchObject({ voz: 'desligado', problema: expect.stringContaining('--diagnostico') });
  await voice.close();
});

test('lixeirinha: só aceita um id ou o grupo lixo, e nada sai sem o "Sim"', async () => {
  handle.mockImplementation(async (_t, o) => (o.confirmed ? (await o.speak('na lixeira'), { action: 'done', emails: { uids: [7], desfeito: false } }) : { action: 'confirm', question: 'Mando para a lixeira?', match: { run: { tipo: 'lixeira' } } }));
  for (const body of [{}, { id: '7' }, { id: -1 }, { grupo: 'importante' }, { ids: [] }, { ids: ['7'] }, { ids: [1, -2] }]) expect((await post('/api/email-excluir', body)).status).toBe(400);
  expect((await call('/api/email-excluir', { method: 'POST', body: { id: 7 }, headers: auth({ origin: 'https://fora.example' }) })).status).toBe(403);
  expect(handle).not.toHaveBeenCalled();
  const sairam = jest.fn();
  ctx.hub.on('emails', sairam);
  expect((await post('/api/email-excluir', { id: 7 })).status).toBe(202);
  await settle();
  expect(handle.mock.calls[0][1].mailRequest).toMatchObject({ acao: 'lixeira', uid: 7 });
  const pergunta = ctx.hub.messages.at(-1);
  expect(pergunta).toMatchObject({ confirmar: true });
  expect(sairam).not.toHaveBeenCalled();
  await post('/api/confirmar', { id: pergunta.id, aceitar: true });
  await settle();
  expect(sairam).toHaveBeenCalledWith({ uids: [7], desfeito: false });
});
