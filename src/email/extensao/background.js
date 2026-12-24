/*
 * Extensão "Jarvis Quarentena".
 *
 * O Thunderbird já está conectado ao Yahoo, então é ele quem move. Aqui não há
 * senha nem acesso à internet: a cada minuto a extensão pergunta ao Jarvis,
 * neste computador, se existe uma ordem que a pessoa aprovou.
 *
 * O que ela faz: mover entre a Caixa de entrada e a pasta "Jarvis Quarentena",
 * nos dois sentidos. O que ela não faz: apagar, enviar ou ler o corpo.
 *
 * Mover em conta IMAP vale também no Yahoo: o e-mail sai da entrada no site e
 * no celular, e fica na pasta da quarentena.
 */
const HOST = 'jarvis_quarentena';
const FOLDER = 'Jarvis Quarentena';
const BATCH = 25;

const bare = (id) => String(id || '').replace(/[<>\s]/g, '');

async function listAll(folderId) {
  const messages = [];
  let page = await messenger.messages.list(folderId);
  for (;;) {
    messages.push(...page.messages);
    if (!page.id) return messages;
    page = await messenger.messages.continueList(page.id);
  }
}

/** A conta certa é a que tem os e-mails da ordem. */
async function findSource(order, wanted) {
  let best = null;
  for (const account of await messenger.accounts.list(false)) {
    const [inbox] = await messenger.folders.query({ accountId: account.id, specialUse: ['inbox'] });
    if (!inbox) continue;
    const quarantine = (await messenger.folders.query({ accountId: account.id, name: FOLDER }))[0];
    const source = order.acao === 'desfazer' ? quarantine : inbox;
    if (!source) continue;
    const found = (await listAll(source.id)).filter((m) => wanted.has(bare(m.headerMessageId)));
    if (!best || found.length > best.found.length) best = { account, inbox, quarantine, source, found };
  }
  return best && best.found.length ? best : null;
}

const PATIENCE_MS = 5 * 60 * 1000;

/** null: a pasta ainda não carregou, tentar no próximo minuto. */
async function run(order) {
  const wanted = new Set(order.ids.map(bare));
  const place = await findSource(order, wanted);
  if (!place) {
    // Logo ao abrir, a pasta pode ainda não estar pronta. O prazo vem da ordem
    // porque o Thunderbird descarrega esta página entre uma busca e outra.
    if (Date.now() - order.criadaEm < PATIENCE_MS) return null;
  }
  const seen = new Set(place ? place.found.map((m) => bare(m.headerMessageId)) : []);
  const skipped = [...wanted].filter((id) => !seen.has(id)).map((id) => ({ id, motivo: 'não está mais na pasta' }));
  if (!place) return { movidos: [], ignorados: skipped };

  let target = place.inbox;
  if (order.acao === 'mover') {
    target = place.quarantine || await messenger.folders.create(place.account.rootFolder.id, FOLDER);
  }

  const queue = [];
  for (const m of place.found) {
    // O estado pode ter mudado depois da aprovação: se a pessoa leu ou marcou
    // com estrela, o e-mail fica onde está.
    if (order.acao === 'mover' && (m.read || m.flagged)) skipped.push({ id: bare(m.headerMessageId), motivo: m.flagged ? 'tem estrela' : 'foi lido' });
    else queue.push(m);
  }

  let error;
  for (let i = 0; i < queue.length && !error; i += BATCH) {
    try {
      await messenger.messages.move(queue.slice(i, i + BATCH).map((m) => m.id), target.id);
    } catch (err) {
      error = String(err.message || err);
    }
  }
  // Confere na pasta de origem em vez de confiar no retorno
  const remaining = new Set((await listAll(place.source.id)).map((m) => bare(m.headerMessageId)));
  const moved = [];
  for (const m of queue) {
    const id = bare(m.headerMessageId);
    if (remaining.has(id)) skipped.push({ id, motivo: 'o Thunderbird não moveu' });
    else moved.push(id);
  }
  return { movidos: [...new Set(moved)], ignorados: skipped, erro: error };
}

let working = false;
async function check() {
  if (working) return;
  working = true;
  try {
    const { ordem } = await messenger.runtime.sendNativeMessage(HOST, { tipo: 'buscar' });
    if (ordem) {
      const result = await run(ordem).catch((err) => ({ movidos: [], ignorados: [], erro: String(err.message || err) }));
      if (result) await messenger.runtime.sendNativeMessage(HOST, { tipo: 'resultado', id: ordem.id, ...result });
    }
  } catch (err) {
    console.warn('Jarvis Quarentena:', err);
  } finally {
    working = false;
  }
}

// O Thunderbird esquece os alarmes ao fechar e só carrega esta página se algo
// a chamar. Sem estes dois, a extensão funcionava só na sessão da instalação.
messenger.runtime.onStartup.addListener(check);
messenger.runtime.onInstalled.addListener(check);
messenger.alarms.onAlarm.addListener(check);
messenger.alarms.create('jarvis', { periodInMinutes: 1 });
check();
