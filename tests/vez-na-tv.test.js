import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { dataPath } from '../src/config/paths.js';
import { PanelHub } from '../src/painel/hub.js';
import { Pairing } from '../src/painel/phones.js';
import { createPanelServer } from '../src/painel/server.js';
import { dropIdleTv, LENT_MS, lendTv, phoneHasTv, returnTv, TV_IDLE_MS, tvWork } from '../src/phone/adb.js';
import { connectAdb } from '../src/tv/control.js';
import { runTv, WITH_PHONE } from '../src/tv/requests.js';
import { createTvScreen } from '../src/tv/screen.js';

/** A TV Box atende um aparelho por vez: o celular pede, o computador solta. */
const TV = { nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' };
const tvs = () => [TV];
const old = (name, ms) => { fs.writeFileSync(dataPath(name), ''); const at = new Date(Date.now() - ms); fs.utimesSync(dataPath(name), at, at); };
beforeEach(() => { for (const f of ['tv-em-uso', 'tv-com-celular', 'tv-trabalhando']) fs.rmSync(dataPath(f), { force: true }); fs.mkdirSync(dataPath('.'), { recursive: true }); });

describe('o celular pede a vez', () => {
  test('parado, o computador solta na hora e não a pega de volta', async () => {
    const run = jest.fn(async () => '');
    expect(await lendTv({ run, tvs })).toEqual({ estado: 'livre' });
    expect(run).toHaveBeenCalledWith(['disconnect', '192.168.0.9:5555']);
    run.mockClear();
    expect(await connectAdb(TV.ip, { run })).toBe('com-celular');
    expect(run).not.toHaveBeenCalled();
  });

  test('no meio de um pedido, o computador termina antes', async () => {
    const run = jest.fn(async () => '');
    let finish;
    const job = tvWork(() => new Promise((r) => { finish = r; }));
    expect(await lendTv({ run, tvs })).toEqual({ estado: 'trabalhando' });
    expect(run).not.toHaveBeenCalled();
    finish('ok');
    expect(await job).toBe('ok');
    expect(await lendTv({ run, tvs })).toEqual({ estado: 'livre' });
  });

  test('pedido que falha ou cai no meio não segura a TV', async () => {
    await expect(tvWork(async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect((await lendTv({ run: async () => '', tvs })).estado).toBe('livre');
    old('tv-trabalhando', 3 * 60000);
    expect((await lendTv({ run: async () => '', tvs })).estado).toBe('livre');
  });

  test('o celular devolve, ou some: a TV volta para o computador', async () => {
    await lendTv({ run: async () => '', tvs });
    returnTv();
    expect(phoneHasTv()).toBe(false);
    old('tv-com-celular', LENT_MS + 1000);
    expect(phoneHasTv()).toBe(false);
    expect(await connectAdb(TV.ip, { run: async (a) => (a[0] === 'devices' ? 'List\n192.168.0.9:5555\tdevice' : '') })).toBe('pronta');
  });

  test('com o celular, a voz e o painel dizem o motivo certo', async () => {
    await lendTv({ run: async () => '', tvs });
    const connect = (ip) => connectAdb(ip, { run: async () => '' });
    expect((await runTv({ acao: 'assistir', pedido: { acao: 'pausar' } }, { tvs, connect })).fala).toBe(WITH_PHONE);
    expect((await runTv({ acao: 'tecla', tecla: 'mais' }, { tvs, connect, send: async () => connect(TV.ip) })).fala).toBe(WITH_PHONE);
    await expect(createTvScreen({ tvs, connect }).ver()).rejects.toThrow(/com o celular agora/);
  });
});

describe('ligação esquecida', () => {
  const run = () => jest.fn(async (a) => (a[0] === 'devices' ? 'List of devices attached\n192.168.0.9:5555\tdevice\nABC123\tdevice' : ''));
  test('de um processo que já fechou: o painel solta só a TV', async () => {
    const r = run();
    old('tv-em-uso', TV_IDLE_MS + 60000);
    expect(await dropIdleTv({ run: r, tvs })).toBe(1);
    expect(r.mock.calls.filter(([a]) => a[0] === 'disconnect')).toEqual([[['disconnect', '192.168.0.9:5555']]]);
  });
  test('em uso há pouco, ou sem TV, não mexe', async () => {
    const r = run();
    old('tv-em-uso', 5000);
    expect(await dropIdleTv({ run: r, tvs })).toBe(0);
    expect(await dropIdleTv({ run: r, tvs: () => [] })).toBe(0);
    expect(r).not.toHaveBeenCalled();
  });
});

test('só o celular pareado pede a vez', async () => {
  const lend = jest.fn(async () => ({ estado: 'livre' }));
  const back = jest.fn(() => ({ estado: 'livre' }));
  const server = createPanelServer({ hub: new PanelHub({ handle: jest.fn() }), voice: Object.assign(new EventEmitter(), { status: () => ({ voz: 'desligado' }) }), cards: {}, tvTurn: { lend, back } });
  const { port } = await server.listen(0);
  const pairing = new Pairing();
  const key = pairing.finish(pairing.start().codigo, 'Meu celular');
  const ask = (cookie, body = {}, origin = `http://127.0.0.1:${port}`) => new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${port}/api/tv-vez`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie ? { Cookie: `jarvis_celular=${cookie}` } : {}) } }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve([res.statusCode, t])); });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
  expect((await ask(null))[0]).toBe(403);
  expect((await ask('errada'))[0]).toBe(403);
  expect((await ask(key, {}, 'http://outro.site'))[0]).toBe(403);
  expect(lend).not.toHaveBeenCalled();
  expect(await ask(key)).toEqual([200, '{"estado":"livre"}']);
  await ask(key, { devolver: true });
  expect([lend.mock.calls.length, back.mock.calls.length]).toEqual([1, 1]);
  await server.close();
});

test('no aplicativo: pede a vez antes de dizer que a TV está ocupada, e a larga ao sair', () => {
  const read = (f) => fs.readFileSync(`android/app/src/main/${f}`, 'utf-8');
  const js = read('assets/tv-celular/app.js');
  expect(js).toMatch(/if \(estado !== 'ocupada'\) return estado;\s+const pc = await pedirVez\(\)/);
  expect(js).not.toMatch(/Use o painel do computador ou espere/);
  expect(read('java/com/jarvis/celular/MainActivity.kt')).toMatch(/fun abrirPainel\(\) \{ usandoTv = false; telaTv\.sair\(\)/);
});
