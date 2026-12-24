import { ImapFlow } from 'imapflow';
import { YAHOO_IMAP } from './settings.js';

const BATCH_SIZE = 100;
const RETRY_DELAYS_MS = [1000, 3000, 10000, 20000, 30000];
const HEADERS = ['list-unsubscribe', 'precedence'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Cliente IMAP. Sem logger: ele registraria assuntos e comandos. */
export function createClient(auth, server = YAHOO_IMAP) {
  return new ImapFlow({ ...server, auth, logger: false, connectionTimeout: 30000, greetingTimeout: 15000, socketTimeout: 120000 });
}

function friendlyError(err) {
  if (err.authenticationFailed) {
    return new Error('O Yahoo recusou o login. Gere uma senha de app nova e confira YAHOO_EMAIL e YAHOO_APP_PASSWORD.');
  }
  return new Error(`Não consegui falar com o Yahoo (${err.code || 'conexão encerrada'}). Verifique a internet e tente de novo.`);
}

/** Converte a resposta do servidor nos campos usados pelo Jarvis. */
export function toMessage(msg) {
  const from = msg.envelope?.from?.[0];
  const raw = msg.headers ? msg.headers.toString('utf-8') : '';
  return {
    uid: msg.uid,
    messageId: msg.envelope?.messageId ?? null,
    from: (from?.address || '').toLowerCase(),
    fromName: from?.name || '',
    subject: msg.envelope?.subject || '',
    date: msg.envelope?.date ? new Date(msg.envelope.date) : null,
    listUnsubscribe: /^list-unsubscribe:/im.test(raw),
    bulk: /^precedence:\s*(bulk|list|junk)/im.test(raw),
  };
}

/**
 * Lê os cabeçalhos dos não lidos da caixa de entrada, do mais novo ao mais
 * antigo, em lotes. Se a conexão cair, reconecta e segue do lote em que parou.
 *
 * A caixa é aberta com EXAMINE (somente leitura): o próprio servidor recusa
 * marcar como lido, mover ou apagar. O corpo dos e-mails não é baixado.
 *
 * @param {{
 *   connect: () => object,
 *   limit?: number,
 *   batchSize?: number,
 *   delays?: number[],
 *   onProgress?: (done: number, total: number) => void,
 *   onRetry?: (attempt: number) => void,
 * }} opts - `connect` cria um cliente novo (ver createClient)
 * @returns {Promise<{ messages: object[], totalUnread: number }>}
 */
export async function fetchUnreadHeaders(opts) {
  const { connect, limit = Infinity, batchSize = BATCH_SIZE, delays = RETRY_DELAYS_MS, onProgress, onRetry } = opts;
  let client = null;
  let uids = null;
  let uidValidity = null;
  let totalUnread = 0;
  let next = 0;
  let failures = 0;
  const messages = [];

  const open = async () => {
    client = connect();
    client.on('error', () => {}); // a falha chega pela promessa; sem isto derrubaria o processo
    await client.connect();
    const box = await client.mailboxOpen('INBOX', { readOnly: true });
    const validity = String(box.uidValidity);
    if (uidValidity !== null && validity !== uidValidity) {
      throw Object.assign(new Error('A caixa de entrada foi recriada durante a leitura. Rode de novo.'), { fatal: true });
    }
    uidValidity = validity;
    if (!uids) {
      const found = (await client.search({ seen: false }, { uid: true })) || [];
      totalUnread = found.length;
      uids = found.sort((a, b) => b - a).slice(0, limit);
    }
  };

  try {
    for (;;) {
      try {
        if (!client) await open();
        if (next >= uids.length) break;
        const batch = uids.slice(next, next + batchSize);
        const got = await client.fetchAll(batch.join(','), { uid: true, envelope: true, headers: HEADERS }, { uid: true });
        messages.push(...got.map(toMessage).sort((a, b) => b.uid - a.uid));
        next += batch.length;
        failures = 0;
        onProgress?.(next, uids.length);
      } catch (err) {
        try { client?.close(); } catch { /* já caiu */ }
        client = null;
        if (err.fatal) throw err;
        if (err.authenticationFailed || failures >= delays.length) throw friendlyError(err);
        failures += 1;
        onRetry?.(failures);
        await sleep(delays[failures - 1]);
      }
    }
  } finally {
    if (client) await client.logout().catch(() => {});
  }
  return { messages, totalUnread };
}
