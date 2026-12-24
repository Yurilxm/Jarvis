import { sanitizeText } from '../contexto/sanitize.js';
import { runGit } from '../workspace/git-info.js';
import { getOctokit } from './client.js';

/** Aviso de falha do GitHub Actions → registro do erro. Só leitura. */

const SUBJECT = /^\[([\w.-]+)\/([\w.-]+)\] (?:Run failed(?: at startup)?|PR run failed): (.+) - (\S+) \(([0-9a-f]{7,40})\)\s*$/i;
const MAX_LOG = 12000;
const MAX_LINES = 140;

/**
 * Só confia em aviso que veio mesmo do GitHub.
 * @param {{ from: string, subject: string, authFailed?: boolean }} mail
 * @returns {{ dono: string, repo: string, fluxo: string, branch: string, commit: string }|null}
 */
export function parseFailure(mail) {
  if (mail.authFailed || !/@(\w+\.)?github\.com$/i.test(mail.from)) return null;
  const m = String(mail.subject).match(SUBJECT);
  return m && { dono: m[1], repo: m[2], fluxo: m[3], branch: m[4], commit: m[5] };
}

/** Projeto da pasta que aponta para esse repositório; o nome da pasta pode ser outro. */
export async function findLocalProject({ dono, repo }, projects, { git = runGit } = {}) {
  const wanted = `${dono}/${repo}`.toLowerCase();
  const remotes = await Promise.all(projects.map((p) => git(p.path, ['remote', '-v']).catch(() => '')));
  const i = remotes.findIndex((r) => [...r.matchAll(/github\.com[:/]([^\s]+?)(?:\.git)?\s/gi)].some((m) => m[1].toLowerCase() === wanted));
  return projects[i] ?? null;
}

/** O pedaço que explica a falha: do começo do passo até o erro, sem datas nem cores. */
export function cutLog(raw) {
  const lines = String(raw).replace(/\r/g, '').split('\n')
    // eslint-disable-next-line no-control-regex
    .map((l) => l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\x1b\[[0-9;]*m/g, ''));
  const last = lines.findLastIndex((l) => l.startsWith('##[error]'));
  const end = last < 0 ? lines.length : last + 1;
  const step = lines.slice(0, end).findLastIndex((l) => l.startsWith('##[group]Run '));
  const text = lines.slice(Math.max(step, end - MAX_LINES, 0), end).join('\n');
  return sanitizeText(text.length > MAX_LOG ? text.slice(-MAX_LOG) : text).text;
}

/**
 * @param {ReturnType<typeof parseFailure>} f
 * @returns {Promise<{ resolvida: boolean, passo?: string, registro?: string, motivo?: string }>} `motivo`: por que não há registro
 */
export async function fetchFailure(f, { api = getOctokit().rest } = {}) {
  const repo = { owner: f.dono, repo: f.repo };
  try {
    const { data } = await api.actions.listWorkflowRunsForRepo({ ...repo, branch: f.branch, per_page: 100 });
    const runs = data.workflow_runs.filter((r) => r.name === f.fluxo);
    const latest = runs.find((r) => r.status === 'completed');
    const resolvida = latest?.conclusion === 'success';
    const run = runs.find((r) => r.head_sha.startsWith(f.commit) && r.conclusion !== 'success');
    if (!run) return { resolvida, motivo: 'o GitHub não tem mais essa execução' };
    const { data: jobs } = await api.actions.listJobsForWorkflowRun({ ...repo, run_id: run.id });
    const job = jobs.jobs.find((j) => j.conclusion === 'failure') ?? jobs.jobs[0];
    if (!job) return { resolvida, motivo: 'a execução parou antes de começar' };
    const passo = job.steps?.find((s) => s.conclusion === 'failure')?.name;
    try {
      const log = await api.actions.downloadJobLogsForWorkflowRun({ ...repo, job_id: job.id });
      return { resolvida, passo, registro: cutLog(log.data) };
    } catch {
      return { resolvida, passo, motivo: 'o GitHub já apagou o registro ou o token não tem acesso a ele' };
    }
  } catch (err) {
    return { resolvida: false, motivo: err.status === 401 || err.status === 403 || err.status === 404 ? 'o token do GitHub não tem acesso a esse repositório' : 'não consegui falar com o GitHub' };
  }
}
