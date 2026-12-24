import { findInbox, readUnread } from '../email/thunderbird.js';
import { classifyAll, groupRepeated } from '../email/classify.js';
import { loadRules } from '../email/rules.js';
import { safeText } from '../email/report.js';
import { fetchMyActiveIssues } from '../jira/mine.js';
import { getJiraBaseUrl } from '../config/jira.js';
import { fccStatus } from '../ai/fcc.js';
import { CONTACT_MS } from '../email/extension-status.js';
import { extensionSeenAt } from '../email/quarantine.js';
import { listWorkspace, projectState } from '../workspace/projects.js';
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

/** O Jira devolve estes nomes em inglês quando a conta usa inglês. */
const PRIORITIES = { Highest: 'muito alta', High: 'alta', Medium: 'média', Low: 'baixa', Lowest: 'muito baixa', '-': 'não definida' };
const STATUSES = { 'To Do': 'A fazer', 'In Progress': 'Em andamento', 'In Review': 'Em revisão', Blocked: 'Bloqueada', Backlog: 'Na fila', Done: 'Concluída' };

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
      chave: i.key, titulo: i.summary, status: STATUSES[i.status] ?? i.status, prioridade: PRIORITIES[i.priority] ?? i.priority, link: `${base}/browse/${encodeURIComponent(i.key)}`,
    })),
  };
}

/** Projetos com alterações primeiro, depois os mexidos há menos tempo. Só leitura. */
export async function projectsCard({ list = listWorkspace, state = projectState } = {}) {
  const projects = list();
  const states = await Promise.all(projects.map((p) => state(p.path)));
  return {
    total: projects.length,
    projetos: projects.map((p, i) => ({ nome: p.name, branch: states[i]?.branch ?? null, alteracoes: states[i]?.changes ?? 0, ultimoCommit: states[i]?.lastCommit ?? null }))
      .sort((a, b) => Boolean(b.alteracoes) - Boolean(a.alteracoes) || (b.ultimoCommit ?? 0) - (a.ultimoCommit ?? 0))
      .slice(0, SHOWN),
  };
}

/** Luzes da barra do topo. `estado`: ok, atencao ou desligado. */
export async function systemsCard({ fcc = fccStatus, seen = extensionSeenAt, now = Date.now() } = {}) {
  const server = await fcc();
  const contact = seen();
  const linked = Boolean(contact) && now - contact < CONTACT_MS;
  return {
    itens: [
      { nome: 'Servidor de IA', estado: !server.online ? 'desligado' : server.open ? 'atencao' : 'ok', detalhe: !server.online ? 'parado' : server.open ? 'aberto na rede, sem senha' : 'no ar' },
      { nome: 'Quarentena', estado: linked ? 'ok' : 'desligado', detalhe: linked ? 'extensão conectada' : 'extensão sem contato' },
    ],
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
