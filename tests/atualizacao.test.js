import { EventEmitter } from 'node:events';
import { describe, expect, jest, test } from '@jest/globals';
import { createMailKeeper, noteClosed } from '../src/email/keep-open.js';
import { mailRequest } from '../src/email/requests.js';
import { openAppWindow, updatePanel } from '../src/painel/launch.js';
import { createPanelServer } from '../src/painel/server.js';
import { PanelHub } from '../src/painel/hub.js';

describe('Thunderbird sempre aberto em segundo plano', () => {
  test('abre se estiver fechado e houver conta', () => {
    const open = jest.fn(() => true);
    expect(createMailKeeper({ running: () => false, open, account: () => true })()).toBe(true);
    expect(createMailKeeper({ running: () => true, open, account: () => true })()).toBe(false);
    expect(createMailKeeper({ running: () => false, open, account: () => false })()).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });
  test('fechado por voz fica fechado até o painel abrir de novo', () => {
    const keep = (since) => createMailKeeper({ running: () => false, open: () => true, account: () => true, since })();
    noteClosed(2000);
    expect(keep(1000)).toBe(false);
    expect(keep(3000)).toBe(true);
  });
});

describe('painel', () => {
  test('a janela abre na tela inteira', async () => {
    const run = jest.fn(() => { const c = Object.assign(new EventEmitter(), { unref() {} }); setImmediate(() => c.emit('spawn')); return c; });
    const fill = jest.fn(async () => true);
    await openAppWindow('http://127.0.0.1:1/', { env: { ProgramFiles: '/x' }, exists: () => true, run, fill });
    expect(run.mock.calls[0][1]).toContain('--start-maximized');
    expect(fill).toHaveBeenCalled();
  });
  test('atualizar troca o painel e só reabre a janela se havia uma', async () => {
    const link = { port: 4747 };
    const open = jest.fn(async () => ({}));
    const deps = { find: async () => link, outdated: () => true, closeWindows: jest.fn(), open, openWindow: 'janela' };
    expect(await updatePanel({ ...deps, count: async () => 1 })).toBe(true);
    expect(open.mock.calls[0][0]).toEqual({ keepOld: false, flags: ['--porta', '4747'], openWindow: 'janela' });
    await updatePanel({ ...deps, count: async () => 0 });
    expect(open.mock.calls[1][0].openWindow).not.toBe('janela');
    expect(await updatePanel({ ...deps, outdated: () => false })).toBe(false);
    let flags;
    await updatePanel({ ...deps, count: async () => 0, find: async () => ({ port: 1, avisos: true }), open: async (o) => { flags = o.flags; } });
    expect(flags).toEqual(['--porta', '1', '--avisos']); // os avisos continuam depois de atualizar
    expect(open).toHaveBeenCalledTimes(2);
  });
  test('o pedido de atualizar exige entrar e espera o que está em andamento', async () => {
    const hub = new PanelHub({});
    const update = jest.fn(() => true);
    const voice = Object.assign(new EventEmitter(), { status: () => ({ voz: 'desligado' }), command() {} });
    const server = createPanelServer({ hub, voice, cards: {}, update });
    const { url } = await server.listen(0);
    const { origin } = new URL(url);
    const cookie = (await fetch(url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
    const ask = (headers) => fetch(`${origin}/api/atualizar`, { method: 'POST', body: '{}', headers: { origin, 'Content-Type': 'application/json', ...headers } });
    expect((await ask({})).status).toBe(403);
    expect(update).not.toHaveBeenCalled();
    expect(await (await ask({ cookie })).json()).toEqual({ atualizando: true });
    Object.defineProperty(hub, 'busy', { value: true });
    expect((await ask({ cookie })).status).toBe(409);
    expect(update).toHaveBeenCalledTimes(1);
    await server.close();
  });
});

describe('depois de ouvir um e-mail', () => {
  test.each(['tá bom, você já fez isso com o e-mail? Então apaga.', 'tá bom, já li, pode apagar', 'tá bom, então apaga', 'beleza, exclui ele', 'já li tudo, apaga', 'pode apagar'])('%s', (f) => {
    expect(mailRequest(f, { recent: true })).toMatchObject({ acao: 'lixeira', atual: true, varios: false, busca: { palavras: [] } });
  });
  test.each(['tá bom', 'já li', 'não apaga', 'apaga a luz', 'apaga a branch'])('não apaga: %s', (f) => expect(mailRequest(f, { recent: true })?.acao).not.toBe('lixeira'));
  test('sem e-mail na conversa, "pode apagar" não é sobre e-mail', () => expect(mailRequest('pode apagar', { recent: false })).toBeNull());
});
