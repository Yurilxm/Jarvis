/**
 * Resumo da listagem. Ainda não classifica: só mostra os sinais encontrados.
 * @param {object[]} messages
 * @param {number} [top]
 */
export function summarizeMessages(messages, top = 20) {
  const senders = new Map();
  for (const m of messages) {
    const key = m.from || '(sem remetente)';
    const s = senders.get(key) || { from: key, count: 0, bulk: 0 };
    s.count += 1;
    if (m.listUnsubscribe || m.bulk) s.bulk += 1;
    senders.set(key, s);
  }
  return {
    total: messages.length,
    withBulkSignal: messages.filter((m) => m.listUnsubscribe || m.bulk).length,
    topSenders: [...senders.values()].sort((a, b) => b.count - a.count || a.from.localeCompare(b.from)).slice(0, top),
  };
}

/**
 * Texto de terceiros no terminal: remove caracteres de controle, que
 * permitiriam a um assunto apagar a tela ou forjar linhas.
 */
export function safeText(value, max = 70) {
  // eslint-disable-next-line no-control-regex
  const clean = String(value ?? '').replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
}
