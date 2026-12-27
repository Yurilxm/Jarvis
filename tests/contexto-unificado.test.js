import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import * as daqui from '../src/voice/context.js';
import * as deLa from '../src/voice/context.js?outro-processo';
import { withSharedContext } from '../src/voice/context-sync.js';
import { PanelHub } from '../src/painel/hub.js';
import { clearPanelLink, exchangeContext, writePanelLink } from '../src/painel/link.js';
import { createPanelServer } from '../src/painel/server.js';
import { getDataDir } from '../src/config/paths.js';
import { rememberWeb, webRequest } from '../src/pc/web.js';
import { lastOpened, pcRequest, rememberOpen } from '../src/pc/requests.js';
import { setSubject, subject } from '../src/pc/subject.js';
import { volumeRequest, rememberVolume } from '../src/pc/volume.js';
import { repeats } from '../src/pc/calendar-read.js';
import { runCalendar } from '../src/pc/calendar.js';
import { noteRequest, retryOf } from '../src/voice/followup.js';
import { handleText } from '../src/voice/handlers.js';
import { localAction } from '../src/voice/local.js';

const MIN = 60 * 1000;
/** Como chega do outro processo: só o que cabe em JSON. */
const wire = (x) => JSON.parse(JSON.stringify(x));
beforeEach(async () => { daqui.dropAll(); deLa.dropAll(); await new Promise((r) => setTimeout(r, 3)); });

describe('o contexto', () => {
  test('cada assunto tem a sua validade', () => {
    daqui.put('volume', { sentido: 'mais' }, 1000);
    daqui.put('pesquisa', { termo: 'hooks' }, 1000);
    expect(daqui.recall('volume', 1000 + 2 * MIN)).toMatchObject({ sentido: 'mais' });
    expect(daqui.recall('volume', 1000 + 4 * MIN)).toBeNull();
    expect(daqui.recall('pesquisa', 1000 + 4 * MIN)).toMatchObject({ termo: 'hooks' });
    const kept = Object.entries(daqui.snapshot(1000 + 4 * MIN)).filter(([, s]) => s.valor).map(([k]) => k);
    expect(kept).toEqual(['pesquisa']);
  });

  test('só guarda assunto e campo conhecidos', () => {
    expect(() => daqui.put('senha', { x: 1 })).toThrow(/desconhecido/);
    daqui.put('programa', { alvo: 'Brave', token: 'x' });
    expect(daqui.peek('programa')).toEqual({ alvo: 'Brave', at: expect.any(Number) });
  });

  test('vale o mais recente, venha de onde vier', () => {
    const now = Date.now();
    daqui.put('programa', { alvo: 'Brave' }, now + 10);
    deLa.put('programa', { alvo: 'Steam' }, now + 20);
    deLa.put('pesquisa', { termo: 'antigo' }, now + 5);
    daqui.put('pesquisa', { termo: 'novo' }, now + 30);
    const { programa, pesquisa } = wire(deLa.snapshot(now + 40));
    expect(daqui.adopt({ programa, pesquisa }, now + 40)).toBe(1);
    expect(daqui.peek('programa').alvo).toBe('Steam');
    expect(daqui.peek('pesquisa').termo).toBe('novo');
    expect(daqui.adopt({ programa, pesquisa }, now + 40)).toBe(0); // repetir não muda nada
  });

  test('o que foi esquecido em um lugar não volta pelo outro', () => {
    const now = Date.now();
    daqui.put('pessoa', { app: 'whatsapp', nome: 'Ana' }, now - 1000);
    deLa.adopt(wire(daqui.snapshot()));
    daqui.dropAll();
    daqui.adopt(wire(deLa.snapshot()));
    expect(daqui.recall('pessoa')).toBeNull();
    deLa.adopt(wire(daqui.snapshot()));
    expect(deLa.recall('pessoa')).toBeNull();
  });

  test('recusa o que é estranho: assunto novo, hora do futuro, vencido, formato errado, grande demais', () => {
    const now = Date.now() + 1000;
    const bad = {
      programa: { at: now + MIN, valor: { alvo: 'futuro' } }, volume: { at: now - 10 * MIN, valor: { sentido: 'mais' } }, tv: { at: 'x', valor: {} },
      pesquisa: { at: now, valor: ['a'] }, celular: { at: now, valor: { acao: 'abrir', alvo: 'x'.repeat(20000) } }, senha: { at: now, valor: { x: 1 } }, abas: null,
    };
    expect(daqui.adopt(bad, now)).toBe(0);
    for (const x of [null, 'x', [], 3]) expect(daqui.adopt(x, now)).toBe(0);
    daqui.adopt({ programa: { at: now, valor: { alvo: 'Brave', extra: 1 } } }, now);
    expect(daqui.peek('programa')).toEqual({ alvo: 'Brave', at: now });
  });

  test('as memórias dos módulos são o mesmo contexto', () => {
    rememberWeb({ url: 'https://x', site: 'youtube', termo: 'hooks' });
    rememberOpen('WhatsApp');
    rememberVolume('mais');
    setSubject('agenda', { titulo: 'Consulta' });
    noteRequest({ texto: 'bateria do celular', intent: 'local', tipo: 'celular' });
    expect(Object.keys(daqui.snapshot()).filter((k) => daqui.peek(k).at)).toEqual(expect.arrayContaining(['pesquisa', 'programa', 'volume', 'assunto', 'pedido']));
  });

  test('compromisso que se repete continua marcado depois de atravessar', async () => {
    const e = { titulo: 'Aula', inicio: Date.now() + 864e5, fim: Date.now() + 9e7, diaTodo: false, repete: true };
    setSubject('agenda', e);
    const cópia = wire(daqui.snapshot()).assunto.valor.dados;
    expect(repeats(cópia)).toBe(true);
    const erase = jest.fn();
    expect(await runCalendar({ acao: 'apagar', palavras: [] }, { erase, open: async () => true, confirmed: true })).toMatch(/se repete/);
    expect(erase).not.toHaveBeenCalled();
  });

  test('nenhum módulo voltou a ter memória própria do que já é compartilhado', () => {
    const files = ['pc/web', 'pc/requests', 'pc/volume', 'pc/subject', 'pc/tabs', 'pc/windows', 'pc/favorites', 'phone/requests', 'tv/requests', 'voice/followup', 'voice/mail', 'voice/assistant'];
    for (const f of files) expect([f, fs.readFileSync(path.resolve('src', `${f}.js`), 'utf-8').match(/^let \w+ = \{ at: 0/m)]).toEqual([f, null]);
  });
});

describe('voz, painel e celular', () => {
  let server; let link; let hub;
  beforeAll(async () => {
    hub = new PanelHub({ handle: jest.fn() });
    server = createPanelServer({ hub, voice: Object.assign(new EventEmitter(), { status: () => ({ voz: 'desligado' }) }), cards: {} });
    link = await server.listen(0);
    writePanelLink(link);
  });
  afterAll(async () => { clearPanelLink(); await server.close(); });

  /** A escuta é o outro processo: `deLa` é a memória dela, e o painel usa `daqui`. */
  // De verdade a espera é de 300 ms, para não atrasar a fala. Aqui se testa a troca, não a pressa: com o computador ocupado, ela estourava
  const troca = async () => deLa.adopt((await exchangeContext(wire(deLa.snapshot()), 15000)).contexto);
  const escuta = async (run = () => {}) => {
    await troca();
    const r = await run();
    await troca();
    return r;
  };
  const send = (headers, body = { contexto: {} }) => new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${link.port}/interno/contexto`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });

  test('pesquisa pedida por voz continua no painel ou no celular', async () => {
    await escuta(() => deLa.put('pesquisa', { url: 'https://x', site: 'youtube', termo: 'curso de hooks' }));
    expect(webRequest('essa mesma pesquisa com TypeScript')).toMatchObject({ acao: 'pesquisar', site: 'youtube', termo: 'curso de hooks TypeScript' });
  });

  test('painel que demora: a escuta desiste logo e segue só com o que ela sabe', async () => {
    const slow = http.createServer(() => {}); // aceita e nunca responde
    await new Promise((r) => slow.listen(0, '127.0.0.1', r));
    writePanelLink({ ...link, port: slow.address().port });
    try {
      expect(await exchangeContext({}, 30)).toBeNull();
      daqui.put('pesquisa', { termo: 'hooks' });
      expect(await withSharedContext(async () => daqui.recall('pesquisa')?.termo)).toBe('hooks');
    } finally {
      writePanelLink(link);
      slow.closeAllConnections();
      await new Promise((r) => slow.close(r));
    }
  });

  test('aplicativo aberto pelo celular é corrigido por voz', async () => {
    rememberOpen('WhatsApp'); // pelo celular, que passa pelo painel
    await escuta();
    expect(deLa.recall('programa')).toMatchObject({ alvo: 'WhatsApp' });
    expect(pcRequest('não, eu quero no PC')).toMatchObject({ acao: 'abrir' });
  });

  test('"tenta de novo" e "só 5" valem para o que foi pedido no outro lugar', async () => {
    await escuta(() => { deLa.put('pedido', { texto: 'bateria do celular', intent: 'local', tipo: 'celular', resposta: 'Falta permissão.' }); deLa.put('volume', { sentido: 'menos' }); });
    expect(retryOf('pronto, permiti')).toBe('bateria do celular');
    expect(volumeRequest('só 5')).toEqual({ acao: 'menos', valor: 5 });
  });

  test('"limpa a conversa" no painel esquece também o da escuta', async () => {
    await escuta(() => deLa.put('assunto', { nome: 'agenda' }));
    expect(subject()).toMatchObject({ nome: 'agenda' });
    await new Promise((r) => setTimeout(r, 2));
    await localAction({ tipo: 'limpar', pedido: { acao: 'limpar' }, descricao: '' }, { speak: async () => {}, deps: { painel: async () => hub.clear() } });
    await escuta();
    expect(deLa.recall('assunto')).toBeNull();
    expect(lastOpened()).toBeNull();
  });

  test('a rota exige a chave e não aceita página da internet', async () => {
    expect(await send({})).toBe(403);
    expect(await send({ 'x-jarvis-token': 'x' })).toBe(403);
    expect(await send({ 'x-jarvis-token': link.eventToken, origin: 'https://exemplo.com' })).toBe(403);
    expect(await send({ 'x-jarvis-token': link.eventToken, host: 'exemplo.com' })).toBe(403);
    expect(await send({ 'x-jarvis-token': link.eventToken })).toBe(200);
  });

  test('a conversa não vai para o disco', async () => {
    await escuta(() => deLa.put('pesquisa', { termo: 'termo-que-nao-pode-ir-ao-disco' }));
    const all = fs.readdirSync(getDataDir(), { recursive: true }).map((f) => path.join(getDataDir(), String(f))).filter((f) => fs.statSync(f).isFile());
    for (const f of all) expect(fs.readFileSync(f, 'utf-8')).not.toContain('termo-que-nao-pode-ir-ao-disco');
  });
});

describe('sem painel', () => {
  test('a escuta segue sozinha', async () => {
    expect(await exchangeContext({})).toBeNull();
    expect(await withSharedContext(async () => 'feito')).toBe('feito');
    expect(await withSharedContext(async () => 'feito', { exchange: async () => { throw new Error('caiu'); } })).toBe('feito');
  });

  test('troca antes e depois do pedido, mesmo se ele falhar', async () => {
    const exchange = jest.fn(async () => ({ contexto: {} }));
    await expect(withSharedContext(async () => { throw new Error('x'); }, { exchange })).rejects.toThrow('x');
    expect(exchange).toHaveBeenCalledTimes(2);
  });

  test('o pedido pela voz já enxerga o que veio do painel', async () => {
    const open = [];
    const at = Date.now() + 1;
    const exchange = async () => ({ contexto: { pesquisa: { at, valor: { url: 'https://x', site: 'youtube', termo: 'curso de hooks' } } } });
    await withSharedContext(() => handleText('essa mesma pesquisa com React na frente', { projects: [], focus: async () => null, speak: async (t) => { open.push(t); } }), { exchange });
    expect(daqui.peek('pesquisa').termo).toMatch(/hooks/);
    expect(daqui.peek('pedido')).toMatchObject({ intent: 'web' });
  });
});
