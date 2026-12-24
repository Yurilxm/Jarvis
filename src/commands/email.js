import { parseArgs } from 'node:util';
import { findInbox, readUnread } from '../email/thunderbird.js';
import { summarizeMessages, safeText } from '../email/report.js';
import { CATEGORIES, CATEGORY_LABELS, classifyAll } from '../email/classify.js';
import { createRulesFile, loadRules, rulesPath } from '../email/rules.js';
import { printBanner, printBox, spinner, info, success, warn, dim, blank, chalk, muted } from '../ui.js';

const LISTED = { importante: 30, normal: 15, lixo: 15 };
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
      categoria: { type: 'string' },
      imap: { type: 'boolean' },
      'no-sync': { type: 'boolean' },
    },
  });
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) throw new Error('--limit precisa ser um número maior que zero.');

  if (values.categoria && !CATEGORIES.includes(values.categoria)) throw new Error(`--categoria aceita: ${CATEGORIES.join(', ')}.`);
  const rules = loadRules();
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

  const { items, counts } = classifyAll(messages, rules);
  const shown = values.categoria ? [values.categoria] : ['importante', 'normal'];
  for (const category of shown) {
    const list = items.filter((m) => m.category === category);
    if (list.length === 0) continue;
    const max = values.categoria ? 100 : LISTED[category];
    printBox(
      list.slice(0, max).map((m) =>
        `${muted(m.date ? m.date.toLocaleDateString('pt-BR') : '--/--/----')}  ${chalk.bold(safeText(m.fromName || m.from, 20).padEnd(20))} ${safeText(m.subject, 52) || muted('(sem assunto)')}\n${muted(`            ${safeText(m.reason, 70)}`)}`
      ).join('\n') + (list.length > max ? `\n${muted(`… e mais ${list.length - max}. Veja com --categoria ${category}`)}` : ''),
      { title: `${list.length} ${CATEGORY_LABELS[category]}` }
    );
  }
  if (!values.categoria && counts.lixo > 0) {
    const { topSenders } = summarizeMessages(items.filter((m) => m.category === 'lixo'), LISTED.lixo);
    printBox(
      topSenders.map((x) => `${String(x.count).padStart(5)}  ${safeText(x.from, 60)}`).join('\n'),
      { title: `${counts.lixo} ${CATEGORY_LABELS.lixo} · quem mais envia` }
    );
  }
  const n = messages.length;
  success(`${n} e-mail${n === 1 ? '' : 's'} analisado${n === 1 ? '' : 's'} de ${totalUnread} não lidos.`);
  info(`Classificação: ${counts.importante} importantes, ${counts.normal} normais, ${counts.lixo} de envio em massa.`);
  dim('  Nada foi alterado. Errou alguma? Ajuste as regras: jarvis email regras');
  blank();
}

/** jarvis email regras: cria o arquivo de regras (se faltar) e confere se é válido. */
function runRules() {
  const created = createRulesFile();
  const rules = loadRules();
  const total = Object.values(rules).flatMap((r) => Object.values(r)).flat().length;
  success(created ? 'Arquivo de regras criado, com exemplos.' : `Regras válidas: ${total} em uso.`);
  info(`Edite em: ${rulesPath()}`);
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
  if (sub === 'regras') return runRules();
  if (PLANNED[sub]) {
    warn(`jarvis email ${sub} ainda não existe: está previsto para a etapa ${PLANNED[sub]}.`);
  } else {
    warn(sub ? `Subcomando desconhecido: ${sub}` : 'Informe um subcomando.');
  }
  dim('  Disponível: jarvis email clean [--dry-run] [--limit N] [--categoria nome] [--conta nome] [--imap] | jarvis email regras');
  process.exitCode = 1;
}
