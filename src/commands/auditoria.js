import path from 'node:path';
import { parseArgs } from 'node:util';
import { JARVIS, runAudit } from '../audit.js';
import { allSummary, auditAll } from '../audit/all.js';
import { sanitizeDiff } from '../commit/sanitize.js';
import { clearFailures } from '../voice/failures.js';
import { saveRequest } from '../workspace/agent-request.js';
import { findProject, listWorkspace } from '../workspace/projects.js';
import { printBanner, printBox, spinner, info, success, dim, blank, chalk, muted } from '../ui.js';

const MARK = { erro: chalk.red('erro   '), atencao: chalk.yellow('atenção'), info: chalk.cyan('info   '), ok: chalk.green('ok     ') };
const GOAL = 'Corrija os problemas desta auditoria, do mais grave para o menos. Para cada um: reproduza, escreva um teste que falha por causa dele, corrija e rode os testes de novo. Não apague nem afrouxe testes para passar.';

/** jarvis auditoria --todos: um resumo por projeto, sem rodar os testes. */
async function auditEverything() {
  const spin = spinner('Conferindo todos os projetos, sem rodar os testes...');
  spin.start();
  const results = await auditAll({ onDone: (n, total) => { spin.text = `Conferindo os projetos: ${n} de ${total}...`; } });
  spin.stop();
  printBox(results.map((r) => `${chalk.bold(r.name)}\n${r.itens.map((i) => `  ${MARK[i.nivel]}  ${i.titulo}`).join('\n') || `  ${MARK.ok}  nada a corrigir`}`).join('\n'), { title: 'todos os projetos' });
  info(`Resumo: ${allSummary(results)}`);
  dim('  Para ver um por inteiro, com os testes: jarvis auditoria <projeto>');
  blank();
}

/** jarvis auditoria [projeto] [--rapida] [--corrigir] [--limpar] */
export async function runAuditoria(args) {
  printBanner();
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { rapida: { type: 'boolean' }, corrigir: { type: 'boolean' }, limpar: { type: 'boolean' }, todos: { type: 'boolean' }, 'no-sync': { type: 'boolean' } } });
  if (values.limpar) { clearFailures(); return success('Esqueci as frases com problema.'); }
  if (values.todos) return auditEverything();
  let project = { name: 'jarvis', path: JARVIS };
  if (positionals.length && positionals.join(' ').toLowerCase() !== 'jarvis') {
    const found = findProject(positionals.join(' '), listWorkspace());
    if (found.length !== 1) throw new Error(found.length ? 'Mais de um projeto combina. Escreva o nome completo.' : `Não encontrei o projeto "${positionals.join(' ')}". Veja a lista: jarvis workspace`);
    [project] = found;
  }
  const spin = spinner(`Verificando ${project.name}${values.rapida ? '' : ' e rodando os testes, leva até alguns minutos'}...`);
  spin.start();
  const { grupos, resumo } = await runAudit({ cwd: project.path, quick: values.rapida });
  spin.stop();
  for (const g of grupos) printBox(g.itens.map((i) => `${MARK[i.nivel]}  ${chalk.bold(i.titulo)}${i.detalhe ? `\n         ${muted(i.detalhe.replace(/\n/g, '\n         '))}` : ''}`).join('\n') || 'Nada a verificar.', { title: g.titulo });
  info(`Resumo: ${resumo}`);
  blank();
  const issues = grupos.flatMap((g) => g.itens.filter((i) => i.nivel === 'erro' || i.nivel === 'atencao').map((i) => `- [${g.titulo}] ${i.titulo}${i.detalhe ? `\n  ${i.detalhe.replace(/\n/g, '\n  ')}` : ''}`));
  if (!issues.length) return undefined;
  if (!values.corrigir) return dim(`  Para o agente criar os testes e corrigir, com a sua aprovação: jarvis auditoria ${project.path === JARVIS ? '' : `${path.basename(project.path)} `}--corrigir`);
  const { runAgente } = await import('./agente.js');
  return runAgente(['--pedido', saveRequest({ projeto: project.name, pasta: project.path, tipo: 'auditoria', objetivo: GOAL, dados: sanitizeDiff(issues.join('\n')) })]);
}
