import { runJarvisCommand } from '../voice/runner.js';
import { PROJECT_ACTIONS } from '../workspace/actions.js';
import { findProject, listWorkspace } from '../workspace/projects.js';
import { info, dim } from '../ui.js';

/** jarvis projeto <nome> <ação> */
export async function runProjeto(argv) {
  const args = argv.filter((a) => a !== '--no-sync');
  const action = args.at(-1);
  if (args.length < 2 || !Object.hasOwn(PROJECT_ACTIONS, action)) {
    info('Uso: jarvis projeto <nome> <ação>');
    for (const [id, a] of Object.entries(PROJECT_ACTIONS)) dim(`  ${id.padEnd(10)} ${a.detalhe}`);
    process.exitCode = 1;
    return;
  }
  const name = args.slice(0, -1).join(' ');
  const found = findProject(name, listWorkspace());
  if (found.length !== 1) throw new Error(found.length ? `Mais de um projeto combina com "${name}": ${found.map((p) => p.name).join(', ')}` : `Não encontrei o projeto "${name}". Veja a lista: jarvis workspace`);
  const { code } = await runJarvisCommand(PROJECT_ACTIONS[action].argv(found[0]), { cwd: found[0].path, interactive: true });
  process.exitCode = code ?? 1;
}
