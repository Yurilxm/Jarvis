import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { confirm, input } from '@inquirer/prompts';
import { classifyAll } from '../email/classify.js';
import { buildExtension, registerHost } from '../email/extension-setup.js';
import { diagnose, ensureContact, INSTALL_STEPS, installedState } from '../email/extension-status.js';
import { approveMove, approveUndo, cancelPending, listOrders, MAX_ORDER, readOrder, pendingOrder, pickCandidates, QUARANTINE_FOLDER } from '../email/quarantine.js';
import { safeText, summarizeMessages } from '../email/report.js';
import { loadRules } from '../email/rules.js';
import { findInbox, listProfiles, readUnread, thunderbirdRoot } from '../email/thunderbird.js';
import { printBox, info, success, spinner, warn, dim, blank, chalk, muted } from '../ui.js';

const RESULT_WAIT_MS = 150 * 1000;
const plural = (n) => `${n} ${n === 1 ? 'e-mail' : 'e-mails'}`;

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

/** Só segue com a extensão respondendo agora. Explica cada motivo separado. */
async function connected() {
  requireTerminal();
  if (installedState(listProfiles(thunderbirdRoot())) === 'antiga') {
    warn('A extensão instalada no Thunderbird é antiga e para de responder quando ele é reaberto. Nada foi movido.');
    dim('  Instale a nova por cima: jarvis email quarentena --instalar');
    process.exitCode = 1;
    return false;
  }
  let spin;
  const state = await ensureContact({
    onWait: () => { spin = spinner('Abrindo o Thunderbird, se preciso, e esperando a extensão responder...'); spin.start(); },
  });
  spin?.stop();
  if (state === 'conectada') return true;
  warn({
    fechado: 'O Thunderbird foi fechado. Nada foi movido.',
    'nao-abriu': 'Não achei o Thunderbird para abrir. Abra-o e rode de novo. Nada foi movido.',
    'sem-contato': 'O Thunderbird está aberto, mas a extensão não respondeu. Nada foi movido. Feche e abra o Thunderbird e tente de novo.',
  }[state]);
  dim('  Veja o que falta: jarvis email quarentena --status');
  process.exitCode = 1;
  return false;
}

/** Espera o Thunderbird executar e mostra o que ele relatou. */
async function waitResult(order) {
  success('Ordem aprovada.');
  const spin = spinner('Esperando o Thunderbird, que confere a cada minuto...');
  spin.start();
  const limit = Date.now() + RESULT_WAIT_MS;
  let current = order;
  while (current.estado === 'aprovada' && Date.now() < limit) {
    await new Promise((r) => setTimeout(r, 1000));
    current = readOrder(order.id) ?? current;
  }
  spin.stop();
  if (current.estado === 'aprovada') {
    warn('O Thunderbird ainda não respondeu. A ordem vale por 24 horas.');
    dim('  Acompanhe: jarvis email quarentena --status   Desista: jarvis email quarentena --cancelar');
    return;
  }
  const n = current.movidos?.length ?? 0;
  const where = order.acao === 'mover' ? `para "${QUARANTINE_FOLDER}"` : 'de volta para a Caixa de entrada';
  if (n) success(`${plural(n)} ${n === 1 ? 'movido' : 'movidos'} ${where}. O Yahoo acompanha na próxima sincronização.`);
  for (const { motivo } of (current.ignorados ?? []).slice(0, 5)) warn(`Um e-mail ficou onde estava: ${safeText(motivo, 80)}.`);
  if (current.erro) warn(`O Thunderbird relatou: ${safeText(current.erro, 160)}`);
  if (n && order.acao === 'mover') dim('  Desfazer: jarvis email quarentena --desfazer --confirmar');
  if (!n) process.exitCode = 1;
}

async function undo(confirmed) {
  const order = listOrders().find((o) => o.acao === 'mover' && o.movidos?.length && !o.desfeitaPor);
  if (!order) return info('Não há movimentação para desfazer.');
  info(`Para voltar à Caixa de entrada: ${plural(order.movidos.length)}, de ${new Date(order.criadaEm).toLocaleString('pt-BR')}.`);
  if (!confirmed) return dim('  Simulação. Para devolver: jarvis email quarentena --desfazer --confirmar');
  if (pendingOrder()) throw new Error('Já existe uma ordem esperando o Thunderbird. Veja: jarvis email quarentena --status');
  if (!(await connected())) return undefined;
  if (!(await confirm({ message: 'Devolver esses e-mails à Caixa de entrada, também no Yahoo?', default: false }))) return info('Nada foi alterado.');
  return waitResult(approveUndo(order.id));
}

async function confirmMove(selected) {
  if (pendingOrder()) throw new Error('Já existe uma ordem esperando o Thunderbird. Veja: jarvis email quarentena --status');
  if (!(await connected())) return undefined;
  const typed = await input({ message: `Digite mover para tirar ${plural(selected.length)} da entrada (vale no Yahoo):` });
  if (typed.trim().toLowerCase() !== 'mover') return info('Nada foi movido: a palavra de confirmação é "mover".');
  await waitResult(approveMove(selected));
  blank();
  return undefined;
}

/** Um e-mail escolhido pela pessoa ("tira esse e-mail da entrada"), de qualquer categoria. */
async function moveOne(message, confirmed) {
  if (!message) throw new Error('Esse e-mail não está mais entre os não lidos da entrada.');
  if (!message.messageId) throw new Error('Esse e-mail não tem identificador, então não dá para movê-lo com segurança.');
  if (message.starred) throw new Error('Esse e-mail tem estrela. Tire a estrela no Thunderbird se quiser movê-lo.');
  printBox([
    `${chalk.bold('De')}         ${safeText(message.fromName || message.from, 60)}`,
    `${chalk.bold('Assunto')}    ${safeText(message.subject, 80) || '(sem assunto)'}`,
    `${chalk.bold('Categoria')}  ${message.category}`,
    `Vai para a pasta "${QUARANTINE_FOLDER}", também no Yahoo. Nada é apagado e dá para desfazer.`,
  ].join('\n'), { title: 'tirar este e-mail da entrada' });
  if (message.category === 'importante') warn('O Jarvis classificou este e-mail como importante.');
  if (!confirmed) return success('Simulação: nada foi movido. Para mover, acrescente --confirmar.');
  return confirmMove([message]);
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
      remetente: { type: 'string' }, mensagem: { type: 'string' }, conta: { type: 'string' }, 'no-sync': { type: 'boolean' },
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
  const { items } = classifyAll(messages, loadRules());
  if (values.mensagem !== undefined) return moveOne(items.find((m) => m.uid === Number(values.mensagem)), confirmed);
  const { selected, total } = pickCandidates(items, { days, limit, sender: values.remetente });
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
  return confirmMove(selected);
}
