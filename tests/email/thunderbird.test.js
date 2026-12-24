import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeWords, parseAddress } from '../../src/email/headers.js';
import { parseMork } from '../../src/email/mork.js';
import { findInbox, readUnread, thunderbirdRoot } from '../../src/email/thunderbird.js';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'thunderbird');
let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tb-'));
  fs.cpSync(FIXTURE, root, { recursive: true });
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

const snapshot = () => fs.readdirSync(root, { recursive: true }).map(String).sort().map((name) => {
  const st = fs.statSync(path.join(root, name));
  return [name, st.mtimeMs, st.isFile() ? fs.readFileSync(path.join(root, name), 'latin1') : null];
});
const ids = (r) => r.messages.map((m) => m.messageId);

describe('caixa local do Thunderbird', () => {
  test('usa o perfil da instalação, não o "Default=1" vazio', () => {
    expect(findInbox({ root }).mbox).toContain('abc.default-release');
  });

  test('o índice decide o que é não lido, mesmo com X-Mozilla-Status dizendo lido', () => {
    const r = readUnread(findInbox({ root }));
    // 1 e 3 não lidas; 2 lida depois; 5 ainda não baixada; 6 apagada
    expect(ids(r)).toEqual(['5@novo.example', '<3@lista.example>', '<1@loja.example>']);
    expect(r).toMatchObject({ totalUnread: 3, indexError: null });
  });

  test('cabeçalhos: acentos, linha dobrada e sinais de envio em massa', () => {
    const [novo, lista, loja] = readUnread(findInbox({ root })).messages;
    expect(loja).toMatchObject({ from: 'promo@loja.example', fromName: 'Loja, Exemplo', subject: 'Promoção de Natal', listUnsubscribe: true, bulk: false });
    expect(lista).toMatchObject({ fromName: 'João Exemplo', subject: 'Assunto dobrado em duas linhas', bulk: true });
    expect(novo).toMatchObject({ from: 'novo@novo.example', subject: 'Ainda não baixado (teste)' });
  });

  test('--limit traz os mais recentes e mantém o total', () => {
    const r = readUnread(findInbox({ root }), { limit: 1 });
    expect(ids(r)).toEqual(['5@novo.example']);
    expect(r.totalUnread).toBe(3);
  });

  test('não altera nada e só abre arquivos para leitura', () => {
    const before = snapshot();
    const open = jest.spyOn(fs, 'openSync');
    readUnread(findInbox({ root }));
    expect(open.mock.calls.every(([, flags]) => flags === 'r')).toBe(true);
    expect(snapshot()).toEqual(before);
  });

  test('sem índice, usa o X-Mozilla-Status e avisa', () => {
    const inbox = findInbox({ root });
    fs.rmSync(inbox.index);
    const r = readUnread(inbox);
    expect(ids(r)).toEqual(['<3@lista.example>']);
    expect(r.indexError).toBe('ENOENT');
  });

  test('mbox reorganizado: não mistura cabeçalhos de outra mensagem', () => {
    const inbox = findInbox({ root });
    const text = fs.readFileSync(inbox.mbox, 'latin1');
    fs.writeFileSync(inbox.mbox, text.slice(text.indexOf('From - ', 10)), 'latin1');
    const r = readUnread(inbox);
    expect(r.totalUnread).toBe(3);
    expect(r.messages.some((m) => m.subject === 'Fatura fechada')).toBe(false);
  });

  test('conta: escolhe por nome e explica quando não acha', () => {
    const profile = path.join(root, 'Profiles', 'abc.default-release', 'ImapMail', 'imap.gmail.com');
    fs.mkdirSync(profile);
    fs.writeFileSync(path.join(profile, 'INBOX'), '');
    expect(findInbox({ root }).account).toBe('imap.mail.yahoo.com');
    expect(findInbox({ root, account: 'gmail' }).account).toBe('imap.gmail.com');
    expect(() => findInbox({ root, account: 'outra' })).toThrow('--conta');
  });

  test('sem Thunderbird: mensagem clara', () => {
    expect(() => findInbox({ root: path.join(root, 'nada') })).toThrow('Não encontrei o Thunderbird');
    expect(thunderbirdRoot({ APPDATA: path.join('x', 'Roaming') }, 'win32')).toBe(path.join('x', 'Roaming', 'Thunderbird'));
  });
});

test('Mork: transação incompleta ou abortada é ignorada', () => {
  const head = '// <!-- <mdb:mork:z v="1.4"/> -->\n<<(a=c)>(80=s)(81=flags)>\n[1:^80(^81=0)]\n';
  const flags = (tail) => parseMork(Buffer.from(head + tail)).rows.get('s/1').get('flags');
  expect(flags('@$${1{@[1:^80(^81=1)]@$$}1}@')).toBe('1');
  expect(flags('@$${1{@[1:^80(^81=1)]')).toBe('0');
  expect(flags('@$${1{@[1:^80(^81=1)]@$$}~~}@\n[1:^80(^81=2)]')).toBe('2');
  expect(() => parseMork(Buffer.from('outra coisa'))).toThrow('não é um índice');
});

test('cabeçalhos codificados', () => {
  // "ã" partido entre duas palavras codificadas
  expect(decodeWords('=?utf-8?Q?S=C3?= =?utf-8?Q?=A3o?= Paulo')).toBe('São Paulo');
  expect(decodeWords('caf\xe9')).toBe('café');
  expect(decodeWords('=?charset-inventado?Q?oi?=')).toBe('oi');
  expect(parseAddress('a@b.example')).toEqual({ address: 'a@b.example', name: '' });
});
