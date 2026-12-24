import { normalize } from '../voice/intentMatcher.js';
import { runGit } from '../workspace/git-info.js';
import { getOctokit } from './client.js';

/** Os testes automáticos de um projeto estão passando? Só leitura no GitHub. */
export function ciRequest(text, { project, failure } = {}) {
  const t = normalize(text);
  if (/\b(agente|corrig\w+|codar)\b/.test(t) && !/\b(antes|verific\w+|confer\w+)\b/.test(t)) return null;
  const subject = /\b(workflows?|actions|ci|testes? automaticos?|build|pipeline|deploy)\b/.test(t) || (/\bgithub\b/.test(t) && /\b(erros?|falh\w+|passou|passando|quebrad\w+|consert\w+|corrigid\w+)\b/.test(t)) || (project && /\b(ainda|continua|ja)\b/.test(t) && /\b(erros?|falh\w+|consert\w+|passou|passando|quebrad\w+)\b/.test(t));
  const asks = /\b(verific\w+|confer\w+|ve|ver|veja|olh\w+|como|status|ainda|ja|continua|passou|passando|resolv\w+|consert\w+|esta|ta|situacao)\b/.test(t);
  if (!subject || !asks || /\b(emails?|avis\w+)\b/.test(t)) return null;
  return project ? { projeto: project } : failure ? { falha: failure } : { atual: true };
}

const day = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });
const BAD = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

/** @returns {Promise<string>} */
export async function ciStatus({ projeto, falha }, { git = runGit, api = getOctokit().rest } = {}) {
  let owner; let repo;
  if (falha) ({ dono: owner, repo } = falha);
  else {
    const url = await git(projeto.path, ['remote', 'get-url', 'origin']).catch(() => '');
    [, owner, repo] = String(url).trim().match(/github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i) ?? [];
    if (!owner) return `O projeto ${projeto.name} não está ligado ao GitHub.`;
  }
  let runs;
  try {
    ({ data: { workflow_runs: runs } } = await api.actions.listWorkflowRunsForRepo({ owner, repo, per_page: 100 }));
  } catch (err) {
    return [401, 403, 404].includes(err.status) ? `O token do GitHub não tem acesso ao ${repo}.` : 'Não consegui falar com o GitHub agora.';
  }
  const main = runs.filter((r) => ['main', 'master'].includes(r.head_branch));
  const names = new Map();
  for (const r of main.length ? main : runs) if (!names.has(r.name)) names.set(r.name, r); // vêm do mais novo ao mais antigo
  if (!names.size) return `O ${repo} não tem testes automáticos no GitHub.`;
  const latest = [...names.values()];
  const running = latest.filter((r) => r.status !== 'completed');
  const bad = latest.filter((r) => BAD.has(r.conclusion));
  const list = (rs) => rs.map((r) => `${r.name}, em ${day(r.updated_at)}`).join('; ');
  if (bad.length) return `Ainda não: no ${repo}, ${bad.length === 1 ? 'está falhando' : 'estão falhando'} ${list(bad)}.${latest.length > bad.length ? ` ${latest.length - bad.length === 1 ? 'O outro passou' : 'Os outros passaram'}.` : ''}`;
  if (running.length) return `No ${repo}, ${running.map((r) => r.name).join(', ')} está rodando agora.`;
  return `Está tudo certo no ${repo}: ${latest.length === 1 ? 'a última execução passou' : 'as últimas execuções passaram'}. ${list(latest.slice(0, 4))}.`;
}
