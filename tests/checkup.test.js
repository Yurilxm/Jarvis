import { describe, test, expect, jest, beforeAll, afterAll } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let home;
let c;
let w;
let notify;
const old = process.env.JARVIS_DEV_DIR;
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-checkup-'));
  process.env.JARVIS_DEV_DIR = home;
  c = await import('../src/checkup.js');
  w = await import('../src/email/watch.js');
  ({ notify } = await import('../src/utils/notify.js'));
});
afterAll(() => {
  if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old;
  fs.rmSync(home, { recursive: true, force: true });
});

test('verificação que falha vira atenção e não derruba as outras', async () => {
  const r = await c.runChecks({ checks: [['A', async () => [{ nivel: 'ok', titulo: 'bem', detalhe: '' }]], ['Jira', async () => { throw new Error('401'); }]] });
  expect(r.itens.map((i) => i.titulo)).toEqual(['Jira: não consegui verificar', 'bem']);
  expect(c.summarizeCheckup(r)).toMatch(/^1 ponto precisa de atenção/);
  expect(c.summarizeCheckup({ itens: [] })).toBe('Tudo em ordem hoje.');
});

test('check-up automático: uma vez por dia, a partir da hora marcada', () => {
  const at = (d, h) => new Date(2026, 11, d, h).getTime();
  expect([[24, 7], [24, 9], [24, 23], [25, 6], [25, 8]].map(([d, h]) => c.claimDailyCheckup({ now: at(d, h) }))).toEqual([false, true, false, false, true]);
});

describe('aviso de e-mail', () => {
  const m = (id) => ({ messageId: id, from: 'a@banco.com', fromName: 'Banco', subject: 'Fatura', date: new Date() });
  test('a primeira vez não avisa dos antigos; depois, só os novos, uma vez', () => {
    expect(w.takeNew([m('1'), m('2')])).toEqual([]);
    expect(w.takeNew([m('3'), m('1')]).map((x) => x.messageId)).toEqual(['3']);
    expect(w.takeNew([m('3'), m('1')])).toEqual([]);
    expect(fs.readFileSync(path.join(home, 'email-avisados.json'), 'utf-8')).not.toMatch(/banco|Fatura/i);
  });

  test('índice ilegível não conta como lido: tenta de novo', () => {
    const file = path.join(home, 'x.msf');
    fs.writeFileSync(file, '');
    const read = jest.fn().mockReturnValueOnce({ messages: [], indexError: 'x' }).mockReturnValue({ messages: [{ ...m('9'), subject: 'Sua fatura vence' }] });
    const check = w.createMailWatcher({ locate: () => ({ index: file }), read, rules: () => ({}) });
    expect(check()).toEqual([]);
    expect(check()).toHaveLength(1);
    expect(check()).toEqual([]);
    expect(read).toHaveBeenCalledTimes(2);
  });
});

test('texto da notificação nunca entra no script', async () => {
  const run = jest.fn(() => { const p = new EventEmitter(); setImmediate(() => p.emit('exit', 0)); return p; });
  expect(await notify("'; Remove-Item x #", 'oi\n$(calc)', { platform: 'win32', run })).toBe(true);
  const [, args, opts] = run.mock.calls[0];
  expect(Buffer.from(args.at(-1), 'base64').toString('utf16le')).not.toMatch(/Remove-Item|calc/);
  expect(opts.env).toMatchObject({ JARVIS_AVISO_TITULO: "'; Remove-Item x #", JARVIS_AVISO_TEXTO: 'oi $(calc)' });
});
