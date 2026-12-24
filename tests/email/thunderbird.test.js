import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeWords, parseAddress } from '../../src/email/headers.js';
import { parseMork } from '../../src/email/mork.js';
import { findInbox, readMessage, readUnread, thunderbirdRoot } from '../../src/email/thunderbird.js';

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

  test('mensagem inteira: tamanho em hexadecimal, sem invadir a próxima nem alterar arquivos', () => {
    const dir = path.join(root, 'leitura');
    fs.mkdirSync(dir);
    const inbox = { index: path.join(dir, 'INBOX.msf'), mbox: path.join(dir, 'INBOX') };
    const body = `Message-ID: <m@x.example>\r\nFrom: a@x.example\r\nSubject: Oi\r\n\r\n${'linha\r\n'.repeat(60)}FIM\r\n`;
    fs.writeFileSync(inbox.mbox, `From - Thu Dec 24 10:00:00 2026\r\n${body}\r\nFrom - Thu Dec 24 11:00:00 2026\r\nSubject: outra\r\n\r\nSEGUNDA\r\n`, 'latin1');
    const index = (size) => fs.writeFileSync(inbox.index, `// <!-- <mdb:mork:z v="1.4"/> -->\n< <(a=c)> (80=ns:msg:db:row:scope:msgs:all)(81=flags)(82=storeToken)(83=offlineMsgSize)(84=message-id)(86=date)(96=ns:msg:db:table:kind:msgs)>\n{1:^80 {(k^96:c)(s=9)} [7(^81=0)(^82=0)(^83=${size})(^84=m@x.example)(^86=676b0000)]}\n`);
    index(body.length.toString(16));
    const before = snapshot();
    const found = readMessage(inbox, 7);
    expect(found.raw).toBe(body);
    expect(found.message.subject).toBe('Oi');
    expect(readMessage(inbox, 8)).toBeNull();
    expect(snapshot()).toEqual(before);
    // Pasta compactada antes de o índice acompanhar: acha pelo Message-ID, não por quem o cita
    const reply = 'From - y\r\nMessage-ID: <r@x>\r\nReferences: <m@x.example>\r\n\r\nMessage-ID: <m@x.example>\r\n';
    fs.writeFileSync(inbox.mbox, `${reply}\r\nFrom - z\r\n${body}\r\n`, 'latin1');
    expect(readMessage(inbox, 7).raw).toBe(body);
    fs.writeFileSync(inbox.mbox, 'From - x\r\nMessage-ID: <outra@x>\r\n\r\nx', 'latin1');
    expect(readMessage(inbox, 7)).toBeNull(); // reorganizado: nunca mostra a mensagem errada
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
