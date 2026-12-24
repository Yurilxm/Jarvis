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
  for (const route of ['/api/falar', '/api/ouvir', '/api/confirmar']) expect((await call('POST', route, { body: {} })).status).toBe(403);
  expect((await call('POST', '/celular/parear', { body: { codigo: await code() }, origin: 'https://site.com' })).status).toBe(403);
  expect((await call('POST', '/interno/parear', { body: {}, origin: null, token: 'x' })).status).toBe(403);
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
