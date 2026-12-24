import { parseArgs } from 'node:util';
import { findInbox, readUnread } from '../email/thunderbird.js';
import { summarizeMessages, safeText } from '../email/report.js';
import { printBanner, printBox, spinner, info, success, warn, dim, blank, chalk, muted } from '../ui.js';

const LISTED = 30;
const PLANNED = { review: 3, status: 3, schedule: 4, watch: 4 };

/** Leitura por IMAP (--imap): exige senha de app no .env. */
async function readByImap(limit, spin, onProgress) {
  const { getEmailCredentials } = await import('../email/settings.js');
  const { createClient, fetchUnreadHeaders } = await import('../email/imap.js');
  const auth = getEmailCredentials();
  spin.text = 'Conectando ao Yahoo...';
  return fetchUnreadHeaders({
    connect: () => createClient(auth),
    limit,
    onProgress,
    onRetry: (n) => { spin.text = `A conexão caiu. Reconectando (tentativa ${n})...`; },
  });
}

/** jarvis email clean: lê e lista. Nesta etapa sempre é simulação. */
async function runClean(args) {
  const { values } = parseArgs({
    args,
    options: {
      'dry-run': { type: 'boolean' },
      limit: { type: 'string' },
      conta: { type: 'string' },
      imap: { type: 'boolean' },
      'no-sync': { type: 'boolean' },
    },
  });
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) throw new Error('--limit precisa ser um número maior que zero.');

  info('Simulação: a caixa é aberta em modo somente leitura. Nada será movido, apagado ou marcado como lido.');
  blank();

  const spin = spinner('Lendo a caixa de entrada...');
  spin.start();
  let result;
  try {
    const onProgress = (done, total) => {
      const filled = total ? Math.round((done / total) * 20) : 20;
      spin.text = `Lendo cabeçalhos ${'█'.repeat(filled)}${'░'.repeat(20 - filled)} ${done}/${total}`;
    };
    result = values.imap
      ? await readByImap(limit, spin, onProgress)
      : readUnread(findInbox({ account: values.conta }), { limit, onProgress });
  } catch (err) {
    spin.stop();
    throw err;
  }
  spin.succeed('Leitura concluída.');
  if (result.updatedAt) dim(`  Cópia local do Thunderbird, atualizada em ${result.updatedAt.toLocaleString('pt-BR')}.`);
  if (result.indexError) {
    warn('Não consegui ler o índice do Thunderbird. A contagem de não lidos pode estar errada.');
    dim(`  Motivo: ${safeText(result.indexError, 120)}`);
  }
  blank();

  const { messages, totalUnread } = result;
  if (messages.length === 0) {
    success('0 e-mails analisados: não há não lidos na caixa de entrada.');
    return;
  }

  const s = summarizeMessages(messages);
  printBox(
    messages.slice(0, LISTED).map((m) =>
      `${muted(m.date ? m.date.toLocaleDateString('pt-BR') : '--/--/----')}  ${chalk.bold(safeText(m.fromName || m.from, 24).padEnd(24))} ${safeText(m.subject, 60) || muted('(sem assunto)')}`
    ).join('\n') + (messages.length > LISTED ? `\n${muted(`… e mais ${messages.length - LISTED}`)}` : ''),
    { title: 'não lidos mais recentes' }
  );
  printBox(
    s.topSenders.map((x) => `${String(x.count).padStart(5)}  ${safeText(x.from, 50)}${x.bulk ? muted('  envio em massa') : ''}`).join('\n'),
    { title: `${s.topSenders.length} remetentes com mais não lidos` }
  );
  success(`${s.total} e-mail${s.total === 1 ? '' : 's'} analisado${s.total === 1 ? '' : 's'} de ${totalUnread} não lidos. ${s.withBulkSignal} com sinal de envio em massa.`);
  dim('  Nada foi alterado. A classificação (importante, normal, lixo) chega na etapa 2.');
  blank();
}

/**
 * jarvis email <subcomando>
 * @param {string[]} args
 */
export async function runEmail(args) {
  printBanner();
  const [sub, ...rest] = args;
  if (sub === 'clean') return runClean(rest);
  if (PLANNED[sub]) {
    warn(`jarvis email ${sub} ainda não existe: está previsto para a etapa ${PLANNED[sub]}.`);
  } else {
    warn(sub ? `Subcomando desconhecido: ${sub}` : 'Informe um subcomando.');
  }
  dim('  Disponível: jarvis email clean [--dry-run] [--limit N] [--conta nome] [--imap]');
  process.exitCode = 1;
}
