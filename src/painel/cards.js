import { findInbox, readUnread } from '../email/thunderbird.js';
import { classifyAll, groupRepeated } from '../email/classify.js';
import { loadRules } from '../email/rules.js';
import { safeText } from '../email/report.js';
import { fetchMyActiveIssues } from '../jira/mine.js';
import { getJiraBaseUrl } from '../config/jira.js';
import { getProjectConfig } from '../config/project.js';

const SHOWN = 12;

/** Cartão de e-mail: só leitura da cópia local do Thunderbird. */
export async function emailCard() {
  const { messages, totalUnread, updatedAt, indexError } = readUnread(findInbox());
  const { items, counts } = classifyAll(messages, loadRules());
  return {
    total: totalUnread,
    contagem: counts,
    importantes: groupRepeated(items.filter((m) => m.category === 'importante')).slice(0, SHOWN).map((m) => ({
      de: safeText(m.fromName || m.from, 40),
      assunto: safeText(m.subject, 120) || '(sem assunto)',
      motivo: m.reason,
      iguais: m.repeated,
      data: m.date?.getTime() ?? null,
    })),
    atualizadoEm: updatedAt.getTime(),
    aviso: indexError ? 'Não consegui ler o índice do Thunderbird. A contagem pode estar errada.' : null,
  };
}

/** Cartão do Jira: só as tarefas ativas da conta do token. */
export async function jiraCard() {
  const projectKey = getProjectConfig('jira.projectKey');
  const base = getJiraBaseUrl();
  if (!projectKey || !base) throw new Error('Jira não configurado. Rode: jarvis config');
  const issues = await fetchMyActiveIssues(projectKey);
  return {
    projeto: projectKey,
    total: issues.length,
    tarefas: issues.slice(0, 20).map((i) => ({
      chave: i.key, titulo: i.summary, status: i.status, prioridade: i.priority, link: `${base}/browse/${encodeURIComponent(i.key)}`,
    })),
  };
}

/** Guarda o resultado por um tempo. Pedidos simultâneos dividem a mesma leitura; erro não é guardado. */
export function cached(load, ttlMs) {
  let entry = null;
  return (force = false) => {
    if (!entry || Date.now() - entry.at > ttlMs || (force && entry.done)) {
      const mine = { at: Date.now(), done: false };
      mine.value = load().then(
        (v) => { mine.done = true; return v; },
        (err) => { if (entry === mine) entry = null; throw err; }
      );
      entry = mine;
    }
    return entry.value;
  };
}
