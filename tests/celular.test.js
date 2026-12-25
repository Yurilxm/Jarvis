import { test, expect, jest, beforeAll, afterAll, beforeEach, afterEach } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

let home; let phones; let createPanelServer; let adb; let hear;
const old = process.env.JARVIS_DEV_DIR;
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-celular-'));
  process.env.JARVIS_DEV_DIR = home;
  phones = await import('../src/painel/phones.js');
  ({ createPanelServer } = await import('../src/painel/server.js'));
  adb = await import('../src/phone/adb.js');
  hear = await import('../src/painel/hear.js');
});
afterAll(() => {
  if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old;
  fs.rmSync(home, { recursive: true, force: true });
});

const REMOTE = 'meu-pc.rede.ts.net';
let server; let link; let said; let quit; let screen;
beforeEach(async () => {
  fs.rmSync(path.join(home, 'celulares.json'), { force: true });
  said = []; quit = jest.fn(); screen = jest.fn(async () => Buffer.from([0xff, 0xd8]));
  const hub = Object.assign(new EventEmitter(), { messages: [], busy: false, add: jest.fn(), say: (t) => { said.push(t); return true; } });
  const voice = Object.assign(new EventEmitter(), { status: () => ({ voz: 'desligado' }), command: () => ({}) });
  server = createPanelServer({ hub, voice, cards: {}, onQuit: quit, remoteHost: () => REMOTE, hear: async (b) => (b.length > 3 ? 'abre a Steam' : ''), screen });
  link = await server.listen(0);
  server.hubDeTeste = hub;
});
afterEach(() => server.close());

/** fetch não deixa trocar o Host; por isso o pedido é feito na mão. */
const call = (method, route, { body, type = 'application/json', cookie, host = `127.0.0.1:${link.port}`, origin = `http://${host}`, token } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: link.port, method, path: route, headers: { host, ...(method === 'POST' && origin ? { origin } : {}), ...(body !== undefined ? { 'content-type': type } : {}), ...(cookie ? { cookie } : {}), ...(token ? { 'x-jarvis-token': token } : {}) } }, (res) => {
    const parts = []; res.on('data', (c) => parts.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString() }));
  });
  req.on('error', reject);
  req.end(body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body));
});
const code = async () => JSON.parse((await call('POST', '/interno/parear', { body: {}, origin: null, token: link.eventToken })).text).codigo;
const pair = async (over = {}) => {
  const res = await call('POST', '/celular/parear', { body: { codigo: await code(), nome: 'Moto' }, ...over });
  return { res, cookie: res.headers['set-cookie']?.[0].split(';')[0] };
};

test('pareia com o código, e só o hash fica no computador', async () => {
  const { res, cookie } = await pair();
  expect(res.status).toBe(200);
  expect(res.headers['set-cookie'][0]).toMatch(/HttpOnly; SameSite=Strict/);
  expect((await call('GET', '/', { cookie })).status).toBe(200);
  const saved = fs.readFileSync(path.join(home, 'celulares.json'), 'utf-8');
  expect(saved).not.toContain(cookie.split('=')[1]);
  phones.removePhone('moto');
  expect((await call('GET', '/', { cookie })).status).toBe(403); // removido vale na hora
});

test('avisos: só celular pareado, sem conteúdo guardado antigo e sem contar como aberto', async () => {
  expect((await call('GET', '/api/avisos')).status).toBe(403);
  const { cookie } = await pair();
  server.hubDeTeste.notices = [{ id: 5, titulo: 'velho', texto: 'x' }, { id: Date.now() - 1000, titulo: 'Lembrete', texto: 'bolo' }];
  let phoneSays;
  const got = await new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: link.port, path: `/api/avisos?desde=${Date.now() - 60000}`, headers: { cookie } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; if (text.includes('event: celular')) { const { id } = JSON.parse(text.split('event: celular\ndata: ')[1].split('\n')[0]); call('POST', '/api/celular-resposta', { cookie, body: { id, texto: 'Abri WhatsApp no celular.' } }).then(() => { res.on('close', () => setTimeout(resolve, 20, text)); req.destroy(); }); } else if (text.includes('agora')) phoneSays ??= server.toPhone({ acao: 'abrir', alvo: 'whatsapp' }); });
      setTimeout(() => server.hubDeTeste.emit('aviso', { id: Date.now(), titulo: 'Jarvis', texto: 'agora' }), 50);
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
  });
  expect(await phoneSays).toBe('Abri WhatsApp no celular.'); // com o aplicativo fechado, quem atende é o serviço
  expect(got).toContain('bolo');
  expect(got).not.toContain('velho');
  expect(await server.toPhone({ acao: 'bateria' })).toBeNull(); // nem aplicativo nem serviço ligado
});

test('código vale uma vez, vence e trava depois de cinco erros', async () => {
  const good = await code();
  expect((await call('POST', '/celular/parear', { body: { codigo: good, nome: 'a' } })).status).toBe(200);
  expect((await call('POST', '/celular/parear', { body: { codigo: good, nome: 'b' } })).status).toBe(403);
  let now = 0;
  const p = new phones.Pairing({ now: () => now });
  const first = p.start().codigo;
  now = 121000;
  expect(p.finish(first, 'x')).toBeNull();
  const second = p.start().codigo;
  for (let i = 0; i < 5; i++) expect(p.finish('errado', 'x')).toBeNull();
  expect(p.finish(second, 'x')).toBeNull();
});

test('sem parear só se vê a tela do código', async () => {
  expect((await call('GET', '/celular')).status).toBe(200);
  for (const route of ['/', '/app.js', '/api/tela', '/api/eventos', '/api/cartao/email']) expect((await call('GET', route)).status).toBe(403);
  for (const route of ['/api/falar', '/api/ouvir', '/api/confirmar', '/api/toque']) expect((await call('POST', route, { body: {} })).status).toBe(403);
  expect((await call('POST', '/celular/parear', { body: { codigo: await code() }, origin: 'https://site.com' })).status).toBe(403);
  expect((await call('POST', '/interno/parear', { body: {}, origin: null, token: 'x' })).status).toBe(403);
});

test('aplicativo: baixa sem parear, mas só pelo endereço da pessoa', async () => {
  expect((await call('GET', '/aplicativo', { host: 'outro.rede.ts.net' })).status).toBe(403);
  expect((await call('GET', '/aplicativo')).status).toBe(404);
});

test('pela rede privada: só o endereço da pessoa, com HTTPS, e nada do que é interno', async () => {
  const remote = { host: REMOTE, origin: `https://${REMOTE}` };
  const { res, cookie } = await pair(remote);
  expect(res.headers['set-cookie'][0]).toMatch(/; Secure$/);
  expect((await call('POST', '/api/falar', { body: { texto: 'oi' }, cookie, ...remote })).status).toBe(202);
  expect((await call('POST', '/api/falar', { body: { texto: 'oi' }, cookie, host: REMOTE, origin: `http://${REMOTE}` })).status).toBe(403);
  expect((await call('GET', '/', { cookie, host: 'outro.rede.ts.net' })).status).toBe(403);
  expect((await call('POST', '/interno/parear', { body: {}, host: REMOTE, origin: null, token: link.eventToken })).status).toBe(403);
  const key = new URL(link.url).search;
  expect((await call('GET', `/${key}`, { host: REMOTE })).status).toBe(403);
  const owner = (await call('GET', `/${key}`)).headers['set-cookie'][0].split(';')[0];
  expect((await call('GET', '/', { cookie: owner, host: REMOTE })).status).toBe(403);
});

test('o celular fala e vê a tela, mas não encerra o painel', async () => {
  const { cookie } = await pair();
  expect((await call('POST', '/api/ouvir', { body: Buffer.from('audio'), type: 'audio/webm;codecs=opus', cookie })).status).toBe(202);
  expect(said).toEqual(['abre a Steam']);
  expect((await call('POST', '/api/ouvir', { body: Buffer.from('a'), type: 'audio/webm', cookie })).status).toBe(422);
  expect((await call('POST', '/api/ouvir', { body: Buffer.from('audio'), type: 'text/plain', cookie })).status).toBe(415);
  expect((await call('GET', '/api/tela', { cookie })).headers['content-type']).toBe('image/jpeg');
  expect((await call('POST', '/api/encerrar', { body: {}, cookie })).status).toBe(403);
  expect(quit).not.toHaveBeenCalled();
});

test('cabo: liga cada aparelho autorizado, só no endereço local', async () => {
  const run = jest.fn(async (a) => (a[0] === 'devices' ? 'List of devices attached\r\nAAA\tdevice\r\nBBB\tunauthorized\r\nemulator-5554\tdevice\r\n\r\n' : ''));
  expect(await adb.linkCable(5050, { run })).toBe(1);
  expect(run.mock.calls[1][0]).toEqual(['-s', 'AAA', 'reverse', 'tcp:4747', 'tcp:5050']);
});

test('com cabo e aplicativo, o código vai sozinho; sem cabo, é mostrado', async () => {
  const { connectPhone } = await import('../src/phone/connect.js');
  const open = jest.fn();
  const d = { devices: async () => [{ serial: 'AAA', estado: 'device' }], link: jest.fn(), hasApp: async () => true, open, pair: async () => ({ codigo: '012345' }), phones: async () => 1, useCable: jest.fn() };
  expect(await connectPhone(d)).toEqual({ estado: 'conectado' });
  expect(open).toHaveBeenCalledWith('AAA', '012345');
  expect(await connectPhone({ ...d, devices: async () => [] })).toEqual({ estado: 'codigo', codigo: '012345' });
  expect(await connectPhone({ ...d, phones: async () => 0, waitMs: 0 })).toEqual({ estado: 'codigo', codigo: '012345' });
  expect((await connectPhone({ ...d, devices: async () => [{ serial: 'A', estado: 'unauthorized' }] })).estado).toBe('permitir');
  expect(() => adb.openApp('AAA', '1; reboot', { run: jest.fn() })).toThrow('inválido');
});

test('o áudio só entra no ffmpeg como WebM, sem abrir outros arquivos', async () => {
  const child = Object.assign(new EventEmitter(), { stdin: Object.assign(new EventEmitter(), { end: () => child.emit('close', 0) }) });
  const run = jest.fn(() => child);
  await hear.toWav(Buffer.from('x'), 'saida.wav', { run });
  const args = run.mock.calls[0][1].join(' ');
  expect(args).toContain('-protocol_whitelist pipe -f matroska -i pipe:0');
});

/** Abre o canal de mensagens, como a página faz. */
const listen = (cookie) => new Promise((resolve) => {
  const events = [];
  const req = http.request({ host: '127.0.0.1', port: link.port, path: '/api/eventos', headers: { host: `127.0.0.1:${link.port}`, cookie } }, (res) => {
    res.setEncoding('utf-8');
    res.on('data', (t) => { for (const m of t.matchAll(/event: (\w+)\ndata: (.*)\n/g)) events.push({ tipo: m[1], dados: JSON.parse(m[2]) }); resolve({ events, close: () => req.destroy() }); });
    res.on('error', () => {});
  });
  req.on('error', () => {});
  req.end();
});
const until = async (check) => { for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => { setTimeout(r, 5); }); return check(); };

test('o computador pede, o celular faz e conta o que aconteceu', async () => {
  const { cookie } = await pair();
  const phone = await listen(cookie);
  const asked = call('POST', '/interno/celular', { body: { acao: 'abrir', alvo: 'YouTube' }, origin: null, token: link.eventToken });
  const order = await until(() => phone.events.find((e) => e.tipo === 'celular'));
  expect(order.dados).toMatchObject({ acao: 'abrir', alvo: 'YouTube' });
  expect((await call('POST', '/api/celular-resposta', { cookie, body: { id: order.dados.id, texto: 'Abri YouTube no celular.' } })).status).toBe(200);
  expect(JSON.parse((await asked).text)).toEqual({ fala: 'Abri YouTube no celular.' });
  phone.close();
});

test('pedido ao celular: só ações da lista, só com a chave interna, e null sem celular', async () => {
  const ask = (body, token = link.eventToken) => call('POST', '/interno/celular', { body, origin: null, token });
  expect((await ask({ acao: 'abrir' }, 'errada')).status).toBe(403);
  expect(JSON.parse((await ask({ acao: 'abrir', alvo: 'x' })).text)).toEqual({ fala: null });
  const { cookie } = await pair();
  const phone = await listen(cookie);
  expect(JSON.parse((await ask({ acao: 'apagar-tudo' })).text)).toEqual({ fala: null });
  expect(phone.events.some((e) => e.tipo === 'celular')).toBe(false);
  phone.close();
});

test('Encerrar com celular pareado deixa o servidor em segundo plano; "tudo" encerra de vez', async () => {
  const windowCookie = (await call('GET', new URL(link.url).pathname + new URL(link.url).search)).headers['set-cookie'][0].split(';')[0];
  await pair();
  const res = await call('POST', '/api/encerrar', { cookie: windowCookie, body: {} });
  expect(JSON.parse(res.text)).toEqual({ ok: true, segundoPlano: true });
  expect(quit).not.toHaveBeenCalled();
  await call('POST', '/api/encerrar', { cookie: windowCookie, body: { tudo: true } });
  await until(() => quit.mock.calls.length);
  expect(quit).toHaveBeenCalledTimes(1);
});

test('o mesmo aparelho pareando de novo não aparece duas vezes', () => {
  const p = new phones.Pairing();
  p.finish(p.start().codigo, 'moto g17');
  const key = p.finish(p.start().codigo, 'moto g17');
  expect(phones.listPhones().map((x) => x.nome)).toEqual(['moto g17']);
  expect(phones.findPhone(key)).not.toBeNull();
  p.finish(p.start().codigo, 'Meu celular');
  p.finish(p.start().codigo, 'Meu celular'); // nome genérico pode ser outro aparelho
  expect(phones.listPhones()).toHaveLength(3);
});
