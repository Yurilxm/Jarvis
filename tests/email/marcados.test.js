import { describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import vm from 'node:vm';
import { mailAction } from '../../src/voice/mail.js';

const mail = (uid, extra = {}) => ({ uid, messageId: `<m${uid}>`, from: `loja${uid}@exemplo.example`, fromName: `Loja ${uid}`, subject: `Oferta número ${uid}`, category: 'lixo', date: new Date(Date.now() - uid * 864e5), ...extra });
const run = async (items, uids) => {
  const said = [];
  const r = await mailAction({ acao: 'lixeira', busca: { palavras: [] }, uids }, { speak: async (t) => { said.push(t); }, show: async () => {}, focus: async () => null, mail: { load: () => items, installed: () => 'ativa' } });
  return { ...r, said };
};

describe('excluir os marcados no painel', () => {
  test('pergunta uma vez, com os nomes, e leva só os marcados', async () => {
    const r = await run([mail(1), mail(2), mail(3)], [1, 3]);
    expect(r).toMatchObject({ action: 'confirm', match: { run: { tipo: 'lixeira', de: 'entrada', uids: [1, 3], ids: ['<m1>', '<m3>'] } } });
    expect(r.question).toMatch(/2 e-mails marcados.*Loja 1.*Loja 3/);
  });
  test('importante marcado entra, com aviso; com estrela, nunca', async () => {
    const r = await run([mail(1), mail(2, { category: 'importante' }), mail(3, { starred: true })], [1, 2, 3]);
    expect(r.match.run.uids).toEqual([1, 2]);
    expect(r.question).toMatch(/1 parece importante/);
  });
  test('nenhum existe mais: não pergunta nada', async () => {
    const r = await run([mail(1)], [9]);
    expect(r.action).toBe('done');
    expect(r.said[0]).toMatch(/não estão mais/);
  });
});

describe('a extensão procura só os e-mails da ordem', () => {
  /** Um Thunderbird de mentira, com a entrada cheia. */
  function box({ query = true } = {}) {
    const inbox = Array.from({ length: 500 }, (_, i) => ({ id: i, headerMessageId: `m${i}`, read: false, flagged: i === 7 }));
    const s = { lists: 0, moved: [], results: [], order: null };
    const event = () => ({ addListener: () => {} });
    const port = { postMessage: (m) => { if (m.tipo === 'resultado') s.results.push(m); }, onMessage: { addListener: (fn) => { s.order = fn; } }, onDisconnect: event() };
    const messenger = {
      runtime: { onStartup: event(), onInstalled: event(), getManifest: () => ({ version: '9' }), connectNative: () => port },
      alarms: { onAlarm: event(), create: () => {} },
      accounts: { list: async () => [{ id: 'a' }] },
      folders: { query: async ({ specialUse }) => (specialUse ? [{ id: specialUse[0] }] : []) },
      messages: {
        list: async () => { s.lists += 1; return { id: null, messages: [...inbox] }; },
        query: async ({ headerMessageId }) => { if (!query) throw new Error('sem suporte'); return { id: null, messages: inbox.filter((m) => m.headerMessageId === headerMessageId) }; },
        move: async (ids, to) => { s.moved.push([ids, to]); for (const id of ids) inbox.splice(inbox.findIndex((m) => m.id === id), 1); },
      },
    };
    vm.runInNewContext(fs.readFileSync(new URL('../../src/email/extensao/background.js', import.meta.url), 'utf-8'), { messenger, console, setTimeout });
    return s;
  }
  const order = { id: 'x', acao: 'lixeira', de: 'entrada', para: 'lixeira', criadaEm: Date.now(), ids: ['m3', 'm7'], escolhido: true };
  test.each([[true, 0], [false, 2]])('com busca %s, lê a pasta inteira %i vezes; estrela fica', async (query, lists) => {
    const s = box({ query });
    await s.order({ ordem: { ...order, criadaEm: Date.now() } });
    expect(s.results).toHaveLength(1);
    expect([...s.results[0].movidos]).toEqual(['m3']);
    expect(s.results[0].ignorados[0]).toMatchObject({ id: 'm7', motivo: 'tem estrela' });
    expect(s.moved).toHaveLength(1);
    expect(s.lists).toBe(lists);
  });
});
