import { execFile } from 'node:child_process';
import { listWorkspace } from './projects.js';

/** Atualiza a branch atual de cada projeto, só quando dá para avançar sem juntar nada. Alteração da pessoa nunca é tocada. */
const TIMEOUT_MS = 60000;
const AT_ONCE = 4;
// Sem pergunta de senha na tela, sem limpeza em segundo plano que abre janela própria
const QUIET = ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'core.fsmonitor=false'];
const run = (cwd, args) => new Promise((resolve) => {
  execFile('git', [...QUIET, ...args], { cwd, windowsHide: true, timeout: TIMEOUT_MS, encoding: 'utf-8', maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } }, (err, out) => resolve({ ok: !err, out: String(out ?? '').trim() }));
});

/** @returns {Promise<{ name: string, estado: 'atualizado'|'em-dia'|'pulado'|'falhou', detalhe: string }>} */
export async function pullProject({ name, path: dir }, { git = run } = {}) {
  const result = (estado, detalhe = '') => ({ name, estado, detalhe });
  if (!(await git(dir, ['rev-parse', '--abbrev-ref', '@{u}'])).ok) return result('pulado', 'a branch não está ligada ao GitHub');
  if (!(await git(dir, ['fetch', '--quiet'])).ok) return result('falhou', 'não consegui falar com o GitHub');
  const count = await git(dir, ['rev-list', '--left-right', '--count', 'HEAD...@{u}']);
  const [ahead, behind] = count.out.split(/\s+/).map(Number);
  if (!count.ok || Number.isNaN(behind)) return result('falhou', 'não consegui comparar com o GitHub');
  if (!behind) return result('em-dia', ahead ? `${ahead} commit${ahead === 1 ? '' : 's'} seu${ahead === 1 ? '' : 's'} ainda sem enviar` : '');
  const news = `${behind} commit${behind === 1 ? '' : 's'} novo${behind === 1 ? '' : 's'}`;
  if (ahead) return result('pulado', `${news} no GitHub e ${ahead} seu${ahead === 1 ? '' : 's'} aqui: precisa juntar com calma`);
  const dirty = await git(dir, ['status', '--porcelain', '--untracked-files=no']);
  if (!dirty.ok || dirty.out) return result('pulado', `${news}, mas há alteração sua sem commit`);
  const merged = await git(dir, ['merge', '--ff-only', '--quiet', '@{u}']);
  return merged.ok ? result('atualizado', news) : result('falhou', `${news}, mas o Git recusou. Nada mudou`);
}

/** @returns {Promise<object[]>} na ordem da lista de projetos */
export async function pullAll({ projects = listWorkspace(), git } = {}) {
  const results = [];
  const queue = projects.map((p, i) => [p, i]);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) { const [p, i] = queue.shift(); results[i] = await pullProject(p, { git }); } }));
  return results;
}

const names = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l.at(-1)}` : l[0]);
export function pullSummary(results) {
  const of = (estado) => results.filter((r) => r.estado === estado);
  const [done, same, skipped, failed] = ['atualizado', 'em-dia', 'pulado', 'falhou'].map(of);
  return [
    done.length ? `Atualizei ${names(done.map((r) => r.name))}` : '',
    same.length ? `${same.length} já ${same.length === 1 ? 'estava' : 'estavam'} em dia` : '',
    skipped.length ? `Pulei ${names(skipped.map((r) => `${r.name}, porque ${r.detalhe}`))}` : '',
    failed.length ? `Não consegui em ${names(failed.map((r) => r.name))}` : '',
  ].filter(Boolean).join('. ') || 'Não achei projetos na sua pasta';
}
