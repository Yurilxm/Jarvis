import fs from 'node:fs';
import { GITHUB_TOKEN } from './config/env.js';
import { getProjectConfig } from './config/project.js';
import { dataPath } from './config/paths.js';
import { classifyAll } from './email/classify.js';
import { CONTACT_MS } from './email/extension-status.js';
import { extensionSeenAt } from './email/quarantine.js';
import { safeText } from './email/report.js';
import { loadRules } from './email/rules.js';
import { findInbox, readUnread } from './email/thunderbird.js';
import { isGitRepo, getGitStatus } from './git/status.js';
import { getCurrentBranch } from './git/branch.js';
import { getRepoInfo, listPullRequests } from './github/pr.js';
import { fetchMyActiveIssues } from './jira/mine.js';

/**
 * Check-up diário: o que merece atenção hoje. Núcleo do `jarvis checkup` e do
 * cartão "Hoje" do painel. Só consulta; não altera nada fora do Jarvis.
 *
 * Cada verificação devolve itens { nivel, titulo, detalhe }. Uma que falha
 * vira um item de atenção e não derruba as outras.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_MAIL_MS = 6 * 60 * 60 * 1000;
const item = (nivel, titulo, detalhe = '') => ({ nivel, titulo, detalhe });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

async function checkEmail(now) {
  const { messages, updatedAt } = readUnread(findInbox());
  const recent = messages.filter((m) => m.date && now - m.date.getTime() < DAY_MS);
  const important = classifyAll(recent, loadRules()).items.filter((m) => m.category === 'importante');
  const out = important.slice(0, 5).map((m) => item('atencao', safeText(m.subject, 90) || '(sem assunto)', `E-mail de ${safeText(m.fromName || m.from, 30)} · ${m.reason}`));
  if (important.length === 0) out.push(item('ok', 'Nenhum e-mail importante novo', 'Nas últimas 24 horas'));
  // Com a extensão respondendo, o Thunderbird está aberto: a caixa só está quieta
  if (now - updatedAt.getTime() > STALE_MAIL_MS && now - (extensionSeenAt() ?? 0) > CONTACT_MS) out.push(item('atencao', 'E-mail desatualizado', 'O Thunderbird está fechado. Com o painel aberto, eu o abro sozinho em segundo plano'));
  return out;
}

async function checkJira() {
  const projectKey = getProjectConfig('jira.projectKey');
  if (!projectKey) return [];
  const issues = await fetchMyActiveIssues(projectKey);
  return [issues.length ? item('info', count(issues.length, 'tarefa ativa no Jira', 'tarefas ativas no Jira'), issues.slice(0, 3).map((i) => i.key).join(', ')) : item('ok', 'Nenhuma tarefa ativa no Jira')];
}

async function checkRepo() {
  if (!isGitRepo()) return [];
  const s = getGitStatus();
  const changed = s.staged.length + s.modified.length + s.deleted.length + s.untracked.length;
  return [changed
    ? item('info', count(changed, 'arquivo sem commit', 'arquivos sem commit'), `Branch ${getCurrentBranch()}`)
    : item('ok', 'Repositório limpo', `Branch ${getCurrentBranch()}`)];
}

async function checkGitHub(now) {
  if (!GITHUB_TOKEN) return [];
  const res = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, 'User-Agent': 'jarvis' }, signal: AbortSignal.timeout(10000) });
  if (res.status === 401) return [item('atencao', 'O token do GitHub não funciona mais', 'Gere outro e rode: jarvis config credentials')];
  if (!res.ok) throw new Error(`GitHub respondeu ${res.status}`);
  const out = [];
  const expires = Date.parse((res.headers.get('github-authentication-token-expiration') ?? '').replace(' UTC', 'Z').replace(' ', 'T'));
  if (Number.isNaN(expires)) out.push(item('info', 'O token do GitHub não tem validade', 'Troque de vez em quando, e sempre que ele aparecer em um texto colado'));
  else if (expires - now < 7 * DAY_MS) out.push(item('atencao', 'O token do GitHub vence em menos de 7 dias', 'Gere outro e rode: jarvis config credentials'));
  const { owner, repo } = getRepoInfo();
  if (owner && repo) {
    const prs = await listPullRequests(owner, repo);
    if (prs.length) out.push(item('info', count(prs.length, 'PR aberta', 'PRs abertas'), `${owner}/${repo}`));
  }
  return out;
}

const CHECKS = [
  ['E-mail', checkEmail],
  ['Jira', checkJira],
  ['Repositório', checkRepo],
  ['GitHub', checkGitHub],
];

const ORDER = { atencao: 0, info: 1, ok: 2 };

/** @returns {Promise<{ em: number, itens: { nivel: 'atencao'|'info'|'ok', titulo: string, detalhe: string }[] }>} */
export async function runChecks({ now = Date.now(), checks = CHECKS } = {}) {
  const results = await Promise.all(checks.map(async ([name, check]) => {
    try {
      return await check(now);
    } catch (err) {
      return [item('atencao', `${name}: não consegui verificar`, safeText(err.message, 160))];
    }
  }));
  return { em: now, itens: results.flat().sort((a, b) => ORDER[a.nivel] - ORDER[b.nivel]) };
}

// ─── Uma vez por dia ──────────────────────────────────────────────────

const statePath = () => dataPath('checkup.json');
const localDay = (now) => new Date(now).toLocaleDateString('sv-SE'); // AAAA-MM-DD no horário local

/** @returns {boolean} true só na primeira chamada do dia a partir da hora marcada */
export function claimDailyCheckup({ now = Date.now(), hour = 8 } = {}) {
  if (new Date(now).getHours() < hour) return false;
  try {
    if (JSON.parse(fs.readFileSync(statePath(), 'utf-8')).dia === localDay(now)) return false;
  } catch { /* primeira vez */ }
  fs.mkdirSync(dataPath(), { recursive: true });
  fs.writeFileSync(statePath(), JSON.stringify({ dia: localDay(now) }), 'utf-8');
  return true;
}

/** Resumo curto para falar ou notificar. */
export function summarizeCheckup({ itens }) {
  const attention = itens.filter((i) => i.nivel === 'atencao');
  if (attention.length === 0) return 'Tudo em ordem hoje.';
  return `${count(attention.length, 'ponto precisa', 'pontos precisam')} de atenção. ${attention.slice(0, 3).map((i) => i.titulo).join('. ')}.`;
}
