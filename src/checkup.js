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
import { hasCalendar, readEvents } from './pc/calendar-read.js';
import { withOwn } from './pc/calendar-watch.js';
import { lowLimit, mouseBattery, mouseItem } from './pc/mouse-battery.js';
import { handsOff } from './utils/hands-off.js';
import { readVoiceConfig } from './voice/config.js';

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

const AHEAD_DAYS = 3;
const MAX_EVENTS = 8;
/** Hoje e os próximos três dias. O de hoje pede atenção; o que já terminou sai. */
export async function checkAgenda(now, { linked = hasCalendar, events = readEvents } = {}) {
  if (!linked()) return [];
  const day = (n) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d.getTime(); };
  const found = await events(day(0), day(AHEAD_DAYS + 1));
  const list = withOwn(found ?? [], day(0), day(AHEAD_DAYS + 1), now).filter((e) => e.fim > now).sort((a, b) => a.inicio - b.inicio);
  const label = (e) => {
    if (e.inicio < day(1)) return 'Hoje';
    if (e.inicio < day(2)) return 'Amanhã';
    const name = new Date(e.inicio).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric' });
    return name[0].toUpperCase() + name.slice(1);
  };
  const out = list.slice(0, MAX_EVENTS).map((e) => item(e.inicio < day(1) ? 'atencao' : 'info', `${label(e)}: ${safeText(e.titulo, 90)}`, e.diaTodo ? 'Agenda · dia todo' : `Agenda · às ${new Date(e.inicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`));
  if (list.length > MAX_EVENTS) out.push(item('info', `E mais ${list.length - MAX_EVENTS} na agenda`, 'Pergunte: o que eu tenho essa semana?'));
  if (found?.falhou) out.push(item('atencao', 'Uma das suas agendas não respondeu', safeText(found.falhou, 160)));
  else if (!list.length) out.push(item('ok', 'Nada na agenda', `Hoje e nos próximos ${AHEAD_DAYS} dias`));
  return out;
}

export async function checkMouse() {
  if (handsOff()) return [];
  const found = mouseItem(await mouseBattery(), lowLimit(readVoiceConfig()));
  return found ? [found] : [];
}

const CHECKS = [
  ['Agenda', checkAgenda],
  ['E-mail', checkEmail],
  ['Jira', checkJira],
  ['Repositório', checkRepo],
  ['GitHub', checkGitHub],
  ['Mouse', checkMouse],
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
