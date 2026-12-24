import { runJarvisCommand } from '../voice/runner.js';
import { PROJECT_ACTIONS } from '../workspace/actions.js';
import { findProject, listWorkspace } from '../workspace/projects.js';
import { projectDetails } from '../workspace/details.js';
import { printBox, info, dim, chalk, muted } from '../ui.js';

const date = (ms) => (ms ? new Date(ms).toLocaleDateString('pt-BR') : 'sem data');

async function showDetails(project) {
  const d = await projectDetails(project);
  printBox(`${chalk.bold('Branch')}      ${d.branch ?? 'não consegui ler'}\n${chalk.bold('Alterações')}  ${d.alteracoes || 'nenhuma'}`, { title: project.name });
  printBox(d.readme?.summary || 'Este projeto não tem README.', { title: 'readme' });
  if (d.branches.length) printBox(d.branches.map((b) => `${b.nome}  ${muted([b.remota ? 'remota' : 'local', date(b.data), b.situacao].filter(Boolean).join(' · '))}`).join('\n') + (d.outrasBranches ? muted(`\n… e mais ${d.outrasBranches}`) : ''), { title: 'branches' });
  if (d.commits.length) printBox(d.commits.map((c) => `${muted(c.hash)}  ${date(c.data)}  ${c.titulo}`).join('\n'), { title: 'últimos commits' });
}

/** jarvis projeto <nome> [detalhes | ação] */
export async function runProjeto(argv) {
  const args = argv.filter((a) => a !== '--no-sync');
  const action = args.at(-1);
  if (args.length < 2 || (action !== 'detalhes' && !Object.hasOwn(PROJECT_ACTIONS, action))) {
    info('Uso: jarvis projeto <nome> <ação>');
    dim('  detalhes   README, branches e últimos commits');
    for (const [id, a] of Object.entries(PROJECT_ACTIONS)) dim(`  ${id.padEnd(10)} ${a.detalhe}`);
    process.exitCode = 1;
    return undefined;
  }
  const name = args.slice(0, -1).join(' ');
  const found = findProject(name, listWorkspace());
  if (found.length !== 1) throw new Error(found.length ? `Mais de um projeto combina com "${name}": ${found.map((p) => p.name).join(', ')}` : `Não encontrei o projeto "${name}". Veja a lista: jarvis workspace`);
  if (action === 'detalhes') return showDetails(found[0]);
  const { code } = await runJarvisCommand(PROJECT_ACTIONS[action].argv(found[0]), { cwd: found[0].path, interactive: true });
  process.exitCode = code ?? 1;
  return undefined;
}
