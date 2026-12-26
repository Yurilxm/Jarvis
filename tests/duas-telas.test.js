import { describe, expect, jest, test } from '@jest/globals';
import fs from 'node:fs';
import vm from 'node:vm';
import { phoneAction, phoneRequest } from '../src/phone/requests.js';
import { createTvScreen, NO_TV, pngSize, tvInput } from '../src/tv/screen.js';

/** O mínimo de um navegador para rodar a página de verdade e tocar nos botões. */
function openPage({ storage, fetch }) {
  class Node extends EventTarget {
    constructor(tag) { super(); Object.assign(this, { tag, children: [], attrs: {}, text: '', isConnected: true, open: false, clientWidth: 100, clientHeight: 50, style: {}, dataset: {} }); const names = new Set(); this.classList = { add: (n) => names.add(n), remove: (n) => names.delete(n), contains: (n) => names.has(n), toggle: (n, on = !names.has(n)) => (on ? names.add(n) : names.delete(n)) }; }
    append(...n) { this.children.push(...n); } prepend(...n) { this.children.unshift(...n); } replaceChildren(...n) { this.children = n; } remove() {}
    setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; } removeAttribute(k) { delete this.attrs[k]; if (k === 'src') this.src = ''; }
    get textContent() { return this.text || this.children.map((c) => c?.textContent ?? c).join(' '); } set textContent(v) { this.text = String(v); }
    get firstChild() { return this.children[0] ?? null; } get lastChild() { return this.children.at(-1) ?? null; }
    showModal() { this.open = true; } close() { this.open = false; } focus() {} scrollIntoView() {} querySelector() { return null; } querySelectorAll() { return []; }
    click() { return this.onclick?.({ target: this, preventDefault() {} }); }
    find(text) { for (const c of this.children) { if (!(c instanceof Node)) continue; if (c.tag === 'button' && c.textContent === text) return c; const f = c.find(text); if (f) return f; } return null; }
  }
  const ids = new Map();
  const document = { getElementById: (id) => { if (!ids.has(id)) ids.set(id, new Node('div')); return ids.get(id); }, createElement: (t) => new Node(t), createElementNS: (_, t) => new Node(t), body: new Node('body'), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], hidden: false };
  const sources = [];
  class EventSource extends EventTarget { constructor() { super(); sources.push(this); } }
  const timers = [];
  const window = { get localStorage() { return storage; }, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const context = vm.createContext({ window, document, EventSource, fetch, console, Intl, Date, MARCAS: {}, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }, navigator: {}, location: { reload() {} }, setTimeout: (f, ms) => timers.push([f, ms]), clearTimeout() {}, setInterval() {}, clearInterval() {}, AbortSignal, requestAnimationFrame() {}, get localStorage() { return storage; } });
  vm.runInContext(fs.readFileSync(new URL('../src/painel/web/app.js', import.meta.url), 'utf-8'), context);
  const inicio = ({ celular }) => sources.forEach((s) => s.dispatchEvent(Object.assign(new Event('inicio'), { data: JSON.stringify({ mensagens: [], status: { voz: 'desligado', ocupado: false }, info: { projeto: 'x', ...(celular ? { celular } : {}) } }) })));
  return { $: document.getElementById, timers, inicio };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

describe('"Ver a tela" no aplicativo', () => {
  const broken = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); } };
  test.each([['sem armazenamento, como no WebView', null], ['com armazenamento bloqueado', broken]])('abre %s', async (_, storage) => {
    const asked = [];
    const fetch = jest.fn(async (url, o) => { asked.push([url, o?.body && JSON.parse(o.body)]); return { ok: true, json: async () => ({}), blob: async () => ({}) }; });
    const { $, inicio } = openPage({ storage, fetch });
    inicio({ celular: 'Teste' });
    $('tela').click();
    await settle();
    expect($('gaveta').open).toBe(true);
    expect($('gaveta-titulo').textContent).toBe('Tela do computador');
    expect(asked.some(([u]) => u.startsWith('/api/tela'))).toBe(true);
    expect(() => $('gaveta-corpo').find('Usar como mouse').click()).not.toThrow();
  });
  test('no computador, o mesmo botão mostra e controla a TV', async () => {
    const asked = [];
    const { $ } = openPage({ storage: null, fetch: async (url, o) => { asked.push([url, o?.body && JSON.parse(o.body)]); return { ok: true, status: 200, json: async () => ({}), blob: async () => ({}) }; } });
    $('tela').click();
    await settle();
    expect($('gaveta-titulo').textContent).toBe('Tela da TV');
    expect(asked.some(([u]) => u === '/api/tela?de=tv')).toBe(true);
    expect(asked.some(([u]) => u === '/api/tela?')).toBe(false);
    $('gaveta-corpo').find('Pausar').click();
    expect(asked.at(-1)).toEqual(['/api/toque', { tecla: 'pausar', de: 'tv' }]);
  });
  test('a segunda tela pede a imagem e manda os toques para a TV', async () => {
    const asked = [];
    const fetch = async (url, o) => { asked.push([url, o?.body && JSON.parse(o.body)]); return { ok: true, status: 200, json: async () => ({}), blob: async () => ({}) }; };
    const { $, timers, inicio } = openPage({ storage: null, fetch });
    inicio({ celular: 'Teste' });
    $('tela').click();
    await settle();
    $('gaveta-corpo').find('TV').click();
    expect($('gaveta-titulo').textContent).toBe('Tela da TV');
    timers.splice(0).filter(([, ms]) => ms <= 120).forEach(([f]) => f());
    await settle();
    expect(asked.at(-1)[0]).toBe('/api/tela?de=tv');
    $('gaveta-corpo').find('Início').click();
    await settle();
    expect(asked.at(-1)).toEqual(['/api/toque', { tecla: 'inicio', de: 'tv' }]);
    $('gaveta-corpo').find('Computador').click();
    $('gaveta-corpo').find('Enter').click();
    expect(asked.at(-1)).toEqual(['/api/toque', { tecla: 'enter' }]);
  });
});

const png = (w, h) => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
describe('tela da TV', () => {
  const size = { w: 1920, h: 1080 };
  test('gestos viram toques no lugar certo', () => {
    expect(pngSize(png(1920, 1080))).toEqual(size);
    expect(pngSize(Buffer.from('erro'))).toBeNull();
    expect(tvInput({ x: 0.5, y: 0.5 }, size)).toEqual([['input', 'tap', '960', '540']]);
    expect(tvInput({ x: 0, y: 1, duplo: true }, size)).toHaveLength(2);
    expect(tvInput({ x: 0.5, y: 0.5, botao: 'direito' }, size)[0]).toEqual(['input', 'swipe', '960', '540', '960', '540', '800']);
    expect(tvInput({ x: 0.5, y: 0.1, rolar: -900 }, size)[0]).toEqual(['input', 'swipe', '960', '108', '960', '0', '200']);
    expect(tvInput({ tecla: 'voltar' })).toEqual([['input', 'keyevent', '4']]);
  });
  test('texto e tecla não viram comando na TV', () => {
    expect(tvInput({ texto: 'Olá; reboot $(id) `x` && rm -rf / | "a"' })).toEqual([['input', 'text', 'Ola%sreboot%sid%sx%s%srm%s-rf%s/%s%sa']]);
    for (const p of [{ texto: '$;' }, { tecla: 'constructor' }, { tecla: '3; reboot' }, { x: 2, y: 0 }, { x: '1', y: 0 }, {}, null]) expect(tvInput(p, size)).toBeNull();
  });
  test('sem TV, explica o que ligar; com ela, mostra e toca', async () => {
    await expect(createTvScreen({ tvs: () => [] }).ver()).rejects.toThrow(NO_TV);
    const run = jest.fn(async () => '');
    const tv = createTvScreen({ tvs: () => [{ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' }], connect: async () => 'pronta', shot: async () => png(1280, 720), run });
    expect(await tv.tocar({ x: 1, y: 1 })).toBe(true);
    expect(run).toHaveBeenCalledWith(['-s', '192.168.0.9:5555', 'shell', 'input', 'tap', '1279', '719']);
    const asking = createTvScreen({ tvs: () => [{ nome: 'TV', ip: '192.168.0.9', tipo: 'adb' }], connect: async () => 'permitir' });
    await expect(asking.ver()).rejects.toThrow(/Sempre permitir/);
  });
});

describe('celular: notificações, tempo de tela e bloqueio', () => {
  test.each([
    ['verifica as notificações do meu telefone', { acao: 'notificacoes', alvo: '' }],
    ['tem mensagem pendente no WhatsApp do meu telefone?', { acao: 'notificacoes', alvo: 'whatsapp' }],
    ['Você consegue verificar se tem alguma mensagem não lida no meu celular?', { acao: 'notificacoes', alvo: '' }],
    ['tem mensagem nova no WhatsApp?', { acao: 'notificacoes', alvo: 'whatsapp' }],
    ['Você consegue acessar as minhas configurações do meu telefone e aumentar o meu tempo de tela de inatividade?', { acao: 'tempo-tela', alvo: 'mais' }],
    ['deixa a tela do celular ligada por 10 minutos', { acao: 'tempo-tela', alvo: '600' }],
    ['coloca o tempo de tela do telefone em meia hora', { acao: 'tempo-tela', alvo: '1800' }],
    ['qual é o tempo de tela do meu celular', { acao: 'tempo-tela', alvo: 'ver' }],
    ['desbloqueia o meu telefone', { acao: 'acender' }],
    ['acende a tela do celular', { acao: 'acender' }],
  ])('%s', (said, want) => expect(phoneRequest(said)).toEqual(want));
  test('no próprio celular não precisa dizer "celular"', () => {
    expect(phoneRequest('aumenta o tempo de tela', { fromPhone: true })).toEqual({ acao: 'tempo-tela', alvo: 'mais' });
    expect(phoneRequest('aumenta o tempo de tela')).toBeNull();
  });
  test.each(['desliga as notificações do Windows', 'o que é uma notificação', 'quais são as mensagens agendadas', 'desbloqueia o computador', 'tem mensagem nova no Discord?'])('não é do celular: %s', (s) => expect(phoneRequest(s)).toBeNull());
  test('aplicativo antigo: diz para atualizar', async () => {
    expect(await phoneAction({ acao: 'notificacoes' }, { send: async () => 'O celular não sabe fazer isso.', devices: async () => [] })).toMatch(/Atualizar/);
  });
});
