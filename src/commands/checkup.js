import { parseArgs } from 'node:util';
import { runChecks, summarizeCheckup } from '../checkup.js';
import { notify } from '../utils/notify.js';
import { printBanner, printBox, spinner, info, warn, blank, chalk, muted } from '../ui.js';

const MARK = { atencao: chalk.yellow('atenção'), info: chalk.cyan('info   '), ok: chalk.green('ok     ') };

/**
 * jarvis checkup [--notificar]
 * @param {string[]} args
 */
export async function runCheckup(args) {
  printBanner();
  const { values } = parseArgs({ args, options: { notificar: { type: 'boolean' }, 'no-sync': { type: 'boolean' } } });
  const spin = spinner('Verificando o dia...');
  spin.start();
  const result = await runChecks();
  spin.stop();
  printBox(result.itens.map((i) => `${MARK[i.nivel]}  ${chalk.bold(i.titulo)}${i.detalhe ? `\n         ${muted(i.detalhe)}` : ''}`).join('\n'), { title: 'check-up do dia' });
  const summary = summarizeCheckup(result);
  info(`Resumo: ${summary}`);
  if (values.notificar && !(await notify('Check-up do Jarvis', summary))) warn('O sistema não mostrou a notificação.');
  blank();
}
