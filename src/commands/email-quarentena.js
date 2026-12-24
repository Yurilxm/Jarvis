import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { confirm, input } from '@inquirer/prompts';
import { classifyAll } from '../email/classify.js';
import { buildExtension, registerHost } from '../email/extension-setup.js';
import { CONTACT_MS, diagnose, INSTALL_STEPS } from '../email/extension-status.js';
import { approveMove, approveUndo, cancelPending, extensionSeenAt, listOrders, MAX_ORDER, pendingOrder, pickCandidates, QUARANTINE_FOLDER } from '../email/quarantine.js';
import { safeText, summarizeMessages } from '../email/report.js';
import { loadRules } from '../email/rules.js';
import { findInbox, readUnread } from '../email/thunderbird.js';
import { printBox, info, success, warn, dim, blank, chalk, muted } from '../ui.js';

function positive(value, fallback, name) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} precisa ser um número maior que zero.`);
  return n;
}

function requireTerminal() {
  if (!process.stdin.isTTY) throw new Error('A confirmação só pode ser dada por você, digitando no terminal.');
}

async function install() {
  info('A extensão move os e-mails que você aprovar. Ela usa a conta já conectada no Thunderbird, sem senha.');
  requireTerminal();
  if (!(await confirm({ message: 'Gerar a extensão e registrar a ponte dela neste usuário do Windows?', default: false }))) return info('Nada foi instalado.');
  const { xpi, manifest } = buildExtension();
  registerHost(manifest);
  success('Ponte registrada.');
  printBox(`${INSTALL_STEPS}\n5. Confira com: jarvis email quarentena --status`, { title: 'falta instalar no thunderbird' });
  info(`Arquivo: ${xpi}`);
  if (process.platform === 'win32' && await confirm({ message: 'Mostrar o arquivo no Explorador?', default: true })) {
    spawn('explorer.exe', [`/select,"${xpi}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
  }
  return undefined;
}

function showStatus() {
  const steps = diagnose();
  printBox(steps.map((s) => `${s.ok ? chalk.green('ok   ') : chalk.yellow('falta')}  ${chalk.bold(s.nome.padEnd(24))} ${s.detalhe}`).join('\n'), { title: 'ligação com o thunderbird' });
  const missing = steps.find((s) => !s.ok);
  if (missing) printBox(missing.passo, { title: `próximo passo · ${missing.nome.toLowerCase()}` });
  if (missing?.arquivo) info(`Arquivo: ${missing.arquivo}`);
  if (!missing) success('Tudo pronto. Experimente: jarvis email quarentena --limite 1 --confirmar');
  const orders = listOrders().slice(0, 10);
  if (orders.length === 0) return info('Nenhuma ordem de quarentena até agora.');
  printBox(orders.map((o) => {
    const moved = o.movidos?.length ?? 0;
    const text = `${new Date(o.criadaEm).toLocaleString('pt-BR')}  ${o.acao === 'mover' ? 'mover   ' : 'desfazer'}  ${chalk.bold(o.estado)}  ${moved} de ${o.ids.length}${o.desfeitaPor ? muted('  (desfeita)') : ''}`;
    const reasons = Object.entries((o.ignorados ?? []).reduce((acc, i) => ({ ...acc, [i.motivo]: (acc[i.motivo] ?? 0) + 1 }), {}));
    return [text, ...reasons.map(([r, n]) => muted(`    ${n} ficaram: ${safeText(r, 80)}`)), ...(o.erro ? [chalk.red(`    ${safeText(o.erro, 120)}`)] : [])].join('\n');
  }).join('\n'), { title: 'últimas ordens' });
  return undefined;
}

function waitingMessage() {
  success('Ordem aprovada. O Thunderbird executa em até 1 minuto, se estiver aberto.');
  dim('  Acompanhe: jarvis email quarentena --status');
  dim('  Desista antes disso: jarvis email quarentena --cancelar');
}

async function undo(confirmed) {
  const order = listOrders().find((o) => o.acao === 'mover' && o.movidos?.length && !o.desfeitaPor);
  if (!order) return info('Não há movimentação para desfazer.');
  info(`Voltariam para a Caixa de entrada: ${order.movidos.length} e-mails movidos em ${new Date(order.criadaEm).toLocaleString('pt-BR')}.`);
  if (!confirmed) return dim('  Simulação. Para devolver: jarvis email quarentena --desfazer --confirmar');
  requireTerminal();
  if (!(await confirm({ message: 'Devolver esses e-mails à Caixa de entrada, também no Yahoo?', default: false }))) return info('Nada foi alterado.');
  approveUndo(order.id);
  return waitingMessage();
}

/**
 * jarvis email quarentena: simulação por padrão. Só move com --confirmar e
 * com a palavra digitada no terminal.
 * @param {string[]} args
 */
export async function runQuarentena(args) {
  const { values } = parseArgs({
    args,
    options: {
      confirmar: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, desfazer: { type: 'boolean' }, cancelar: { type: 'boolean' },
      status: { type: 'boolean' }, instalar: { type: 'boolean' }, dias: { type: 'string' }, limite: { type: 'string' },
      remetente: { type: 'string' }, conta: { type: 'string' }, 'no-sync': { type: 'boolean' },
    },
  });
  const confirmed = Boolean(values.confirmar) && !values['dry-run'];
  if (values.instalar) return install();
  if (values.status) return showStatus();
  if (values.cancelar) return info(cancelPending() ? 'Ordem cancelada. Se o Thunderbird já tinha começado, confira com --status.' : 'Não há ordem esperando.');
  if (values.desfazer) return undo(confirmed);

  const days = positive(values.dias, 7, 'dias');
  const limit = Math.min(positive(values.limite, 100, 'limite'), MAX_ORDER);
  const { messages, indexError } = readUnread(findInbox({ account: values.conta }));
  if (indexError) throw new Error('Não consegui ler o índice do Thunderbird, então não dá para escolher com segurança. Tente de novo em instantes.');
  const { selected, total } = pickCandidates(classifyAll(messages, loadRules()).items, { days, limit, sender: values.remetente });
  if (total === 0) return success(`Nenhum lixo não lido com mais de ${days} dias.`);

  const { topSenders } = summarizeMessages(selected, 20);
  printBox(topSenders.map((x) => `${String(x.count).padStart(5)}  ${safeText(x.from, 60)}`).join('\n'), { title: `${selected.length} de ${total} candidatos · por remetente` });
  printBox(selected.slice(0, 12).map((m) => `${muted(m.date.toLocaleDateString('pt-BR'))}  ${safeText(m.subject, 60) || muted('(sem assunto)')}`).join('\n') + (selected.length > 12 ? `\n${muted(`… e mais ${selected.length - 12}`)}` : ''), { title: 'exemplos' });
  info(`Critério: classificados como lixo, não lidos, sem estrela e com mais de ${days} dias. Os mais antigos primeiro.`);
  printBox([
    `${chalk.bold('Neste computador:')} a lista acima e a ordem de mover.`,
    `${chalk.bold('No Yahoo também:')} a mudança. O e-mail sai da entrada no site e no celular`,
    `e fica na pasta "${QUARANTINE_FOLDER}". Nada é apagado e dá para desfazer.`,
  ].join('\n'), { title: 'o que é local e o que sincroniza' });

  if (!confirmed) {
    success('Simulação: nada foi movido.');
    dim('  Para mover: jarvis email quarentena --confirmar  (aceita --limite, --dias e --remetente)');
    return undefined;
  }
  const seen = extensionSeenAt();
  if (!seen || Date.now() - seen > CONTACT_MS) {
    warn('O Thunderbird está fechado ou sem a extensão do Jarvis, então ninguém executaria a ordem. Nada foi movido.');
    dim('  Veja o que falta: jarvis email quarentena --status');
    process.exitCode = 1;
    return undefined;
  }
  if (pendingOrder()) throw new Error('Já existe uma ordem esperando o Thunderbird. Veja: jarvis email quarentena --status');
  requireTerminal();
  const typed = await input({ message: `Digite MOVER para tirar ${selected.length} e-mails da entrada (vale no Yahoo):` });
  if (typed.trim() !== 'MOVER') return info('Nada foi movido.');
  approveMove(selected);
  waitingMessage();
  blank();
  return undefined;
}
