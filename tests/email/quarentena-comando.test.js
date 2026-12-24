import { describe, test, expect, beforeAll, beforeEach, afterAll, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const input = jest.fn();
const confirm = jest.fn();
const old = { dir: process.env.JARVIS_DEV_DIR, tty: process.stdin.isTTY };
let home; let q; let run;
const tb = { open: true, start() {} };

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-quarentena-cmd-'));
  process.env.JARVIS_DEV_DIR = home;
  process.stdin.isTTY = true;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.unstable_mockModule('@inquirer/prompts', () => ({ input, confirm }));
  const messages = [{ uid: 7, messageId: '<a@loja.example>', from: 'promo@loja.example', fromName: 'Loja', subject: 'Promoção', date: new Date(Date.now() - 60 * 864e5), listUnsubscribe: true, bulk: true }];
  const real = await import('../../src/email/thunderbird.js');
  jest.unstable_mockModule('../../src/email/thunderbird.js', () => ({ ...real, findInbox: () => ({}), readUnread: () => ({ messages, indexError: null }) }));
  jest.unstable_mockModule('../../src/email/classify.js', () => ({ classifyAll: (m) => ({ items: m.map((x) => ({ ...x, category: 'lixo' })) }) }));
  q = await import('../../src/email/quarantine.js');
  const status = await import('../../src/email/extension-status.js');
  jest.unstable_mockModule('../../src/email/extension-status.js', () => ({ ...status, ensureContact: (o) => status.ensureContact({ ...o, running: () => tb.open, open: () => { tb.start(); return true; }, waitMs: 400, pollMs: 20 }) }));
  ({ runQuarentena: run } = await import('../../src/commands/email-quarentena.js'));
});
beforeEach(() => {
  fs.rmSync(path.join(home, 'quarentena'), { recursive: true, force: true });
  q.handleExtensionMessage({ tipo: 'buscar' }); // extensão em contato
  tb.open = true;
  tb.start = () => {};
  process.exitCode = 0;
  input.mockReset();
  confirm.mockReset();
});
afterAll(() => {
  if (old.dir === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old.dir;
  process.stdin.isTTY = old.tty;
  process.exitCode = 0;
  fs.rmSync(home, { recursive: true, force: true });
});

/** Faz o papel do Thunderbird enquanto o comando espera. */
function thunderbird() {
  const timer = setInterval(() => {
    const { ordem } = q.handleExtensionMessage({ tipo: 'buscar' });
    if (ordem) q.handleExtensionMessage({ tipo: 'resultado', id: ordem.id, movidos: ordem.ids, ignorados: [] });
  }, 50);
  return () => clearInterval(timer);
}

test.each(['mover', 'MOVER', ' Mover '])('"%s" move, espera o resultado e depois desfaz', async (word) => {
  const stop = thunderbird();
  try {
    input.mockResolvedValue(word);
    await run(['--limite', '1', '--confirmar']);
    expect(input.mock.calls[0][0].message).toContain('1 e-mail da entrada');
    expect(q.listOrders()).toMatchObject([{ acao: 'mover', estado: 'concluida', movidos: ['a@loja.example'] }]);
    confirm.mockResolvedValue(true);
    await run(['--desfazer', '--confirmar']);
    const orders = q.listOrders();
    expect(orders.find((o) => o.acao !== 'mover')).toMatchObject({ estado: 'concluida' });
    expect(orders.find((o) => o.acao === 'mover').desfeitaPor).toBeTruthy();
  } finally {
    stop();
  }
});

test.each(['', 'sim', 's', 'mov', 'remover', 'mover tudo'])('"%s" não move nada', async (word) => {
  input.mockResolvedValue(word);
  await run(['--limite', '1', '--confirmar']);
  expect(q.listOrders()).toEqual([]);
});

describe('Thunderbird fechado entre o --status e o --confirmar', () => {
  test('pergunta se pode abrir; com "não", nada é movido nem fica na fila', async () => {
    tb.open = false;
    confirm.mockResolvedValue(false);
    await run(['--limite', '1', '--confirmar']);
    expect(confirm.mock.calls[0][0].message).toMatch(/fechado.*Abrir agora/);
    expect(input).not.toHaveBeenCalled();
    expect(q.listOrders()).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  test('com "sim", abre, espera a extensão e ainda exige a palavra', async () => {
    tb.open = false;
    let stop;
    tb.start = () => { tb.open = true; setTimeout(() => { stop = thunderbird(); }, 60); };
    confirm.mockResolvedValue(true);
    input.mockResolvedValue('mover');
    try {
      await run(['--limite', '1', '--confirmar']);
      expect(input).toHaveBeenCalledTimes(1);
      expect(q.listOrders()).toMatchObject([{ estado: 'concluida' }]);
    } finally {
      stop?.();
    }
  });

  test('abriu, mas a extensão não respondeu: não cria ordem', async () => {
    tb.open = false;
    tb.start = () => { tb.open = true; };
    confirm.mockResolvedValue(true);
    await run(['--limite', '1', '--confirmar']);
    expect(input).not.toHaveBeenCalled();
    expect(q.listOrders()).toEqual([]);
    expect(process.exitCode).toBe(1);
  });
});

test('erro relatado pelo Thunderbird aparece e a ordem fica como falha', async () => {
  const timer = setInterval(() => {
    const { ordem } = q.handleExtensionMessage({ tipo: 'buscar' });
    if (ordem) q.handleExtensionMessage({ tipo: 'resultado', id: ordem.id, movidos: [], ignorados: [], erro: 'pasta indisponível' });
  }, 50);
  try {
    input.mockResolvedValue('mover');
    await run(['--limite', '1', '--confirmar']);
    expect(q.listOrders()).toMatchObject([{ estado: 'falhou', erro: 'pasta indisponível' }]);
    expect(process.exitCode).toBe(1);
  } finally {
    clearInterval(timer);
  }
});

test('um e-mail escolhido: também exige --confirmar e a palavra; id desconhecido é erro', async () => {
  await run(['--mensagem', '7']);
  expect(input).not.toHaveBeenCalled();
  input.mockResolvedValue('sim');
  await run(['--mensagem', '7', '--confirmar']);
  expect(input).toHaveBeenCalledTimes(1);
  expect(q.listOrders()).toEqual([]);
  await expect(run(['--mensagem', '99', '--confirmar'])).rejects.toThrow('não está mais');
});

test('sem --confirmar é simulação e nem pergunta', async () => {
  await run(['--limite', '1']);
  expect(input).not.toHaveBeenCalled();
  expect(q.listOrders()).toEqual([]);
});
