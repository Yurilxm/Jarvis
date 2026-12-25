import { isGitRepo } from '../git/status.js';
import { getCurrentBranch, hasUncommittedChanges } from '../git/branch.js';
import { confirm } from '@inquirer/prompts';
import { git } from '../git/run.js';
import { pullAll, pullSummary } from '../workspace/pull-all.js';
import { showLoading, spinner, info, success, warn, error, dim, blank, printBox, chalk } from '../ui.js';
import { isVoiceRun } from '../utils/run-mode.js';

const MARK = { atualizado: chalk.green('atualizado'), 'em-dia': chalk.green('em dia    '), pulado: chalk.yellow('pulado    '), falhou: chalk.red('falhou    ') };

/** jarvis pull --todos: cada projeto só avança se não houver nada seu no caminho. */
async function runPullAll() {
  const spin = spinner('Atualizando todos os projetos...');
  spin.start();
  const results = await pullAll();
  spin.stop();
  printBox(results.map((r) => `${MARK[r.estado]}  ${chalk.bold(r.name.padEnd(24))} ${r.detalhe}`).join('\n') || 'Nenhum projeto.', { title: 'git pull em todos' });
  info(`Resumo: ${pullSummary(results)}.`);
  blank();
  if (results.some((r) => r.estado === 'falhou')) process.exitCode = 1;
}

export async function runPull(args = []) {
  if (args.includes('--todos')) return runPullAll();
  if (!isGitRepo()) {
    error('Este diretório não é um repositório Git.');
    process.exit(1);
  }

  const branch = getCurrentBranch();

  if (hasUncommittedChanges()) {
    if (isVoiceRun()) {
      error('Existem alterações não commitadas. Faça o pull pelo terminal para confirmar.');
      process.exit(1);
    }
    warn('Existem alterações não commitadas.');
    const proceed = await confirm({
      message: 'Fazer pull mesmo assim? (pode causar conflitos)',
      default: false,
    });
    if (!proceed) {
      info('Pull cancelado.');
      return;
    }
  }

  await showLoading('Atualizando repositório', {
    steps: [`Fetch em ${branch}`, 'Baixando alterações', 'Aplicando'],
    durationMs: 600,
  });

  try {
    const output = git(['pull']);
    success('Repositório atualizado!');
    if (output.trim()) {
      dim(output.trim());
    }
  } catch (err) {
    error(`Falha no pull: ${err.stderr?.trim() || err.message}`);
    process.exit(1);
  }
}