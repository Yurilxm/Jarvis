import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setWorkspaceRoot } from '../config/preferences.js';
import { listWorkspace, projectState, workspaceRoot } from '../workspace/projects.js';
import { printBanner, printBox, info, success, dim, blank, chalk, muted } from '../ui.js';

/** jarvis workspace [--raiz pasta]: só consulta. */
export async function runWorkspace(args) {
  printBanner();
  const { values } = parseArgs({ args, options: { raiz: { type: 'string' }, 'no-sync': { type: 'boolean' } } });
  if (values.raiz !== undefined) {
    const root = path.resolve(values.raiz);
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`Pasta não encontrada: ${root}`);
    setWorkspaceRoot(root);
    success(`Pasta de projetos: ${root}`);
  }
  const projects = listWorkspace();
  const states = await Promise.all(projects.map((p) => projectState(p.path)));
  printBox(projects.map((p, i) => {
    const s = states[i];
    const text = s ? `${muted(s.branch.slice(0, 26).padEnd(26))} ${s.changes ? chalk.yellow(`${s.changes} sem commit`) : chalk.green('limpo')}` : muted('não consegui ler');
    return `${chalk.bold(p.name.slice(0, 24).padEnd(24))} ${text}`;
  }).join('\n') || 'Nenhum projeto Git encontrado.', { title: workspaceRoot() });
  const dirty = states.filter((s) => s?.changes).length;
  info(`Resumo: ${projects.length} projetos, ${dirty} com alterações sem commit.`);
  dim('  Mudar a pasta: jarvis workspace --raiz "C:\\caminho"   Abrir o agente: jarvis agente');
  blank();
}
