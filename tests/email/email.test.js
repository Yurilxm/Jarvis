import { describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import net from 'node:net';
import { createClient, fetchUnreadHeaders } from '../../src/email/imap.js';
import { getEmailCredentials } from '../../src/email/settings.js';
import { summarizeMessages, safeText } from '../../src/email/report.js';
import { mergeEnvContent } from '../../src/config/user-env.js';

/** Servidor IMAP mínimo, para conferir os comandos que saem de verdade. */
function startServer({ unread, dropAtFetch = 0, rejectLogin = false }) {
  const commands = [];
  let fetches = 0;
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.write('* OK [CAPABILITY IMAP4rev1] pronto\r\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk;
      let i;
      while ((i = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        const [tag, ...rest] = line.split(' ');
        const cmd = rest.join(' ');
        commands.push(cmd);
        const ok = (extra = '') => socket.write(`${extra}${tag} OK feito\r\n`);
        if (/^CAPABILITY/i.test(cmd)) ok('* CAPABILITY IMAP4rev1\r\n');
        else if (/^LOGIN/i.test(cmd)) {
          if (rejectLogin) socket.write(`${tag} NO [AUTHENTICATIONFAILED] invalido\r\n`);
          else ok();
        } else if (/^(LIST|LSUB)/i.test(cmd)) ok('* LIST (\\HasNoChildren) "/" "INBOX"\r\n');
        else if (/^EXAMINE/i.test(cmd)) ok(`* FLAGS (\\Seen)\r\n* ${unread.length} EXISTS\r\n* OK [UIDVALIDITY 7] ok\r\n`);
        else if (/^UID SEARCH/i.test(cmd)) ok(`* SEARCH ${unread.join(' ')}\r\n`);
        else if (/^UID FETCH/i.test(cmd)) {
          fetches += 1;
          if (fetches === dropAtFetch) { socket.destroy(); return; }
          const uids = cmd.split(' ')[2].split(',').flatMap((r) => {
            const [a, b = a] = r.split(':').map(Number);
            return Array.from({ length: Math.abs(b - a) + 1 }, (_, k) => Math.min(a, b) + k);
          });
          const head = 'List-Unsubscribe: <x>\r\n\r\n';
          const section = cmd.match(/BODY\.PEEK(\[[^\]]*\])/i)?.[1] ?? '[]';
          ok(uids.map((u) => `* ${u} FETCH (UID ${u} ENVELOPE ("Mon, 1 Dec 2026 10:00:00 +0000" "Assunto ${u}" (("Loja" NIL "promo" "Loja.com")) NIL NIL NIL NIL NIL NIL "<${u}@x>") BODY${section} {${head.length}}\r\n${head})\r\n`).join(''));
        } else ok();
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, commands, port: server.address().port })));
}

let ctx;
afterEach(() => ctx?.server.close());
const connect = () => createClient({ user: 'u', pass: 'senha-x' }, { host: '127.0.0.1', port: ctx.port, secure: false, doSTARTTLS: false });

describe('leitura IMAP', () => {
  const unread = Array.from({ length: 25 }, (_, i) => i + 1);

  test('lê em lotes, do mais novo ao mais antigo, sem poder alterar nada', async () => {
    ctx = await startServer({ unread });
    const progress = [];
    const r = await fetchUnreadHeaders({ connect, batchSize: 10, onProgress: (d, t) => progress.push([d, t]) });
    expect(r.totalUnread).toBe(25);
    expect(r.messages.map((m) => m.uid)).toEqual([...unread].reverse());
    expect(r.messages[0]).toMatchObject({ from: 'promo@loja.com', subject: 'Assunto 25', listUnsubscribe: true });
    expect(progress).toEqual([[10, 25], [20, 25], [25, 25]]);

    const sent = ctx.commands.join('\n');
    expect(sent).toMatch(/EXAMINE/);
    expect(sent).not.toMatch(/\b(SELECT|STORE|MOVE|COPY|EXPUNGE|APPEND|DELETE|CREATE)\b/i);
    expect(sent).not.toMatch(/BODY\[|RFC822(?!\.SIZE)/i); // só BODY.PEEK, que não marca como lido
  });

  test('--limit lê só os mais recentes', async () => {
    ctx = await startServer({ unread });
    const r = await fetchUnreadHeaders({ connect, limit: 3 });
    expect(r.messages.map((m) => m.uid)).toEqual([25, 24, 23]);
    expect(r.totalUnread).toBe(25);
  });

  test('conexão cai no meio: reconecta sem perder nem repetir', async () => {
    ctx = await startServer({ unread, dropAtFetch: 2 });
    const retries = [];
    const r = await fetchUnreadHeaders({ connect, batchSize: 10, delays: [5], onRetry: (n) => retries.push(n) });
    expect(retries).toEqual([1]);
    expect(new Set(r.messages.map((m) => m.uid)).size).toBe(25);
    expect(r.messages).toHaveLength(25);
  });

  test('senha recusada: não insiste e não mostra credencial', async () => {
    ctx = await startServer({ unread, rejectLogin: true });
    let retried = false;
    const err = await fetchUnreadHeaders({ connect, onRetry: () => { retried = true; } }).catch((e) => e);
    expect(err.message).toMatch(/recusou o login/);
    expect(err.message).not.toContain('senha-x');
    expect(retried).toBe(false);
  });

  test('servidor fora do ar: desiste com mensagem clara', async () => {
    ctx = await startServer({ unread });
    await new Promise((r) => ctx.server.close(r));
    await expect(fetchUnreadHeaders({ connect, delays: [1, 1] })).rejects.toThrow(/Não consegui falar com o Yahoo/);
  });
});

test('credenciais', () => {
  expect(getEmailCredentials({ YAHOO_EMAIL: 'a@b', YAHOO_APP_PASSWORD: 'abcd efgh' })).toEqual({ user: 'a@b', pass: 'abcdefgh' });
  expect(() => getEmailCredentials({ YAHOO_EMAIL: 'a@b' })).toThrow('YAHOO_APP_PASSWORD');
});

test('resumo agrupa por remetente', () => {
  const s = summarizeMessages([{ from: 'a', bulk: true }, { from: 'b' }, { from: 'a' }]);
  expect(s).toMatchObject({ total: 3, withBulkSignal: 1 });
  expect(s.topSenders[0]).toEqual({ from: 'a', count: 2, bulk: 1 });
});

test('assunto não consegue controlar o terminal', () => {
  expect(safeText('oi\x1b[2J\r\n\u202eabc')).toBe('oi [2J abc');
});

test('salvar credenciais preserva as outras variáveis', () => {
  expect(mergeEnvContent('# c\nA=1\nYAHOO_EMAIL=x\n', { A: '2', B: '3' })).toBe('# c\nA=2\nYAHOO_EMAIL=x\nB=3\n');
});
