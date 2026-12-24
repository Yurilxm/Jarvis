import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { dataPath } from '../config/paths.js';
import { classifyAll } from './classify.js';
import { safeText } from './report.js';
import { loadRules } from './rules.js';
import { findInbox, readUnread } from './thunderbird.js';

/** Aviso de e-mail importante. Lê a cópia local; depende de o Thunderbird estar sincronizando. */

const statePath = () => dataPath('email-avisados.json');
/** No disco ficam só códigos, sem remetente nem assunto. */
const code = (m) => createHash('sha256').update(m.messageId || `${m.from}|${m.date?.getTime()}|${m.subject}`).digest('hex').slice(0, 16);

function readSeen() {
  try {
    return new Set(JSON.parse(fs.readFileSync(statePath(), 'utf-8')));
  } catch {
    return null;
  }
}

/**
 * Importantes que ainda não foram avisados. Na primeira vez não avisa nada: só
 * marca os que já estavam na caixa.
 * @param {object[]} important
 * @returns {object[]}
 */
export function takeNew(important) {
  const seen = readSeen();
  const fresh = seen ? important.filter((m) => !seen.has(code(m))) : [];
  if (!seen || fresh.length) {
    fs.mkdirSync(dataPath(), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify([...new Set([...important.map(code), ...(seen ?? [])])].slice(0, 5000)), 'utf-8');
  }
  return fresh;
}

/** Cria uma verificação que só relê a caixa quando o índice do Thunderbird muda. */
export function createMailWatcher({ locate = findInbox, read = readUnread, rules = loadRules } = {}) {
  let lastChange = 0;
  return () => {
    const inbox = locate();
    const changed = fs.statSync(inbox.index).mtimeMs;
    if (changed === lastChange) return [];
    const { messages, indexError } = read(inbox);
    if (indexError) return []; // índice sendo gravado: tenta na próxima
    lastChange = changed;
    return takeNew(classifyAll(messages, rules()).items.filter((m) => m.category === 'importante'));
  };
}

/** @param {object[]} fresh @returns {{ titulo: string, texto: string }} */
export function describeNew(fresh) {
  if (fresh.length === 1) return { titulo: `E-mail importante de ${safeText(fresh[0].fromName || fresh[0].from, 40)}`, texto: safeText(fresh[0].subject, 140) || '(sem assunto)' };
  return { titulo: `${fresh.length} e-mails importantes`, texto: fresh.slice(0, 3).map((m) => safeText(m.fromName || m.from, 30)).join(', ') };
}
