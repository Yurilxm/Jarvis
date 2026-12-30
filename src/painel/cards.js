import { checkMouse } from '../checkup.js';
import { extractBody } from '../email/body.js';
import { findInbox, readMessage, readUnread } from '../email/thunderbird.js';
import { classify, classifyAll, groupRepeated } from '../email/classify.js';
import { loadRules } from '../email/rules.js';
import { safeText } from '../email/report.js';
import { fetchMyActiveIssues } from '../jira/mine.js';
import { getJiraBaseUrl } from '../config/jira.js';
import { fccStatus } from '../ai/fcc.js';
import { CONTACT_MS } from '../email/extension-status.js';
import { bareId, extensionSeenAt, justMoved, MAX_ORDER, ordersStamp } from '../email/quarantine.js';
import { aiStatus } from '../ai/status.js';
import { listWorkspace, projectState } from '../workspace/projects.js';
import { brandOf } from './brands.js';
import { getProjectConfig } from '../config/project.js';
import fs from 'node:fs';

const SHOWN = 40;

/** Cartão de e-mail: só leitura da cópia local do Thunderbird. */
export async function emailCard({ load = () => readUnread(findInbox()), rules = loadRules, moved = justMoved } = {}) {
  const { messages: all, totalUnread, updatedAt, indexError } = load();
  const gone = moved();
  const messages = gone.size ? all.filter((m) => !gone.has(bareId(m.messageId))) : all;
  const { items, counts } = classifyAll(messages, rules());
  const list = (category) => groupRepeated(items.filter((m) => m.category === category), { members: true }).slice(0, SHOWN).map((m) => ({
    id: m.uid,
    de: safeText(m.fromName || m.from, 40),
    assunto: safeText(m.subject, 120) || '(sem assunto)',
    motivo: m.reason,
    marca: brandOf(m),
    suspeito: Boolean(m.authFailed),
    iguais: m.repeated,
    // Quantos saem ao marcar esta linha: a mesma conta da pergunta, em voice/mail.js
    saem: category === 'importante' ? 1 : m.members.filter((x) => x.messageId && !x.starred).length,
    estrela: Boolean(m.starred),
    data: m.date?.getTime() ?? null,
  }));
  const grupos = { importante: list('importante'), normal: list('normal'), lixo: list('lixo') };
  return {
    total: totalUnread - (all.length - messages.length),
    contagem: counts,
    // O mesmo critério do "Excluir todos" em voice/mail.js
    excluiveis: Math.min(MAX_ORDER, items.filter((m) => m.category === 'lixo' && m.messageId && !m.starred).length),
    importantes: grupos.importante,
    grupos,
    atualizadoEm: updatedAt.getTime(),
    aviso: indexError ? 'Não consegui ler o índice do Thunderbird. A contagem pode estar errada.' : null,
  };
}

const SYNC_MS = 15 * 1000;
/**
 * Diz quando vale reler os e-mails: na hora em que uma ordem termina, e sem
 * exagero enquanto o Thunderbird sincroniza.
 */
export function createMailPulse({ index = () => fs.statSync(findInbox().index).mtimeMs, orders = ordersStamp, now = Date.now } = {}) {
  const look = (f) => { try { return f(); } catch { return 0; } };
  let seen = { index: look(index), orders: look(orders) };
  let told = 0;
  return () => {
    const next = { index: look(index), orders: look(orders) };
    if (next.orders === seen.orders && (next.index === seen.index || now() - told < SYNC_MS)) return false;
    seen = next;
    told = now();
    return true;
  };
}

/** Um e-mail para ler no painel. O texto não é guardado, registrado nem mandado à IA. */
export function openEmail(uid, { inbox = findInbox(), rules = loadRules() } = {}) {
  const found = readMessage(inbox, uid);
  if (!found) return null;
  const { message: m, raw } = found;
  const { text, attachments, truncated } = extractBody(raw);
  return {
    assunto: safeText(m.subject, 300) || '(sem assunto)',
    nome: safeText(m.fromName, 100),
    endereco: safeText(m.from, 200),
    data: m.date?.getTime() ?? null,
    motivo: classify(m, rules).reason,
    marca: brandOf(m),
    suspeito: m.authFailed,
    texto: text,
    anexos: attachments,
    cortado: truncated,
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
export async function systemsCard({ fcc = fccStatus, seen = extensionSeenAt, providers = () => null, now = Date.now() } = {}) {
  const server = await fcc();
  const contact = seen();
  const voice = providers(); // null: IA da voz desligada
  const linked = Boolean(contact) && now - contact < CONTACT_MS;
  return {
    ia: voice?.length ? aiStatus({ providers: voice, server, now }) : null,
    itens: [
      { id: 'ia', nome: 'Servidor de IA', estado: !server.online ? 'desligado' : server.open ? 'atencao' : 'ok', detalhe: !server.online ? 'parado' : server.open ? 'aberto na rede, sem senha' : 'no ar' },
      { id: 'quarentena', nome: 'Quarentena', estado: linked ? 'ok' : 'desligado', detalhe: linked ? 'extensão conectada' : 'extensão sem contato' },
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

/** O cartão "Hoje": as verificações são guardadas por minutos, mas o mouse é o de agora. */
export const todayCard = (checks, { looked = () => {}, mouse = checkMouse } = {}) => async (force) => {
  looked();
  const d = await checks(force);
  if (!d.itens.some((i) => i.id === 'mouse')) return d;
  const [now] = await mouse().catch(() => []);
  return now ? { ...d, itens: d.itens.map((i) => (i.id === 'mouse' ? now : i)) } : d;
};
