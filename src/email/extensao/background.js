/*
 * Extensão "Jarvis Quarentena".
 *
 * O Thunderbird já está conectado ao Yahoo, então é ele quem move. Aqui não há
 * senha nem acesso à internet: a extensão fica ligada ao Jarvis, neste
 * computador, e recebe dele as ordens que a pessoa aprovou.
 *
 * O que ela faz: mover entre a Caixa de entrada, a pasta "Jarvis Quarentena" e
 * a lixeira. O que ela não faz: apagar de vez, enviar ou ler o corpo.
 *
 * Mover em conta IMAP vale também no Yahoo: o e-mail sai da entrada no site e
 * no celular.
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

const FEW = 30;
/**
 * Os e-mails da ordem que estão na pasta. Poucos: pergunta por um de cada vez, sem ler
 * a caixa inteira, que é o que demorava. Muitos, ou se a busca falhar: lê a pasta.
 */
async function pick(folderId, wanted) {
  if (wanted.size <= FEW) {
    try {
      const pages = await Promise.all([...wanted].map((headerMessageId) => messenger.messages.query({ folderId, headerMessageId })));
      return pages.flatMap((p) => p.messages).filter((m) => wanted.has(bare(m.headerMessageId)));
    } catch { /* este Thunderbird não aceita a busca: lê a pasta */ }
  }
  return (await listAll(folderId)).filter((m) => wanted.has(bare(m.headerMessageId)));
}

/** De onde e para onde. Só estes três lugares existem para a extensão. */
const PLACES = ['entrada', 'quarentena', 'lixeira'];
async function placesOf(account) {
  const one = async (query) => (await messenger.folders.query({ accountId: account.id, ...query }))[0];
  return { entrada: await one({ specialUse: ['inbox'] }), quarentena: await one({ name: FOLDER }), lixeira: await one({ specialUse: ['trash'] }) };
}

/** A conta certa é a que tem os e-mails da ordem. */
async function findSource(order, wanted) {
  let best = null;
  for (const account of await messenger.accounts.list(false)) {
    const places = await placesOf(account);
    const source = places[order.de];
    if (!places.entrada || !source) continue;
    const found = await pick(source.id, wanted);
    if (!best || found.length > best.found.length) best = { account, places, source, found };
    if (new Set(found.map((m) => bare(m.headerMessageId))).size === wanted.size) break; // achou todos: não olha as outras contas
  }
  return best && best.found.length ? best : null;
}

const PATIENCE_MS = 60 * 1000;
const RETRY_MS = 2000;

/** null: a pasta ainda não carregou, tentar de novo. */
async function run(order) {
  if (!PLACES.includes(order.de) || !PLACES.includes(order.para)) throw new Error('ordem desconhecida');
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

  let target = place.places[order.para];
  if (!target && order.para === 'quarentena') target = await messenger.folders.create(place.account.rootFolder.id, FOLDER);
  if (!target) throw new Error('não achei a lixeira desta conta');

  const queue = [];
  for (const m of place.found) {
    // O estado pode ter mudado depois da aprovação: se a pessoa leu ou marcou
    // com estrela, o e-mail fica onde está. O escolhido um a um pode ter sido lido.
    const changed = m.flagged ? 'tem estrela' : m.read && order.de === 'entrada' && !order.escolhido ? 'foi lido' : '';
    if (changed && order.acao !== 'desfazer') skipped.push({ id: bare(m.headerMessageId), motivo: changed });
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
  const remaining = new Set((await pick(place.source.id, new Set(queue.map((m) => bare(m.headerMessageId))))).map((m) => bare(m.headerMessageId)));
  const moved = [];
  for (const m of queue) {
    const id = bare(m.headerMessageId);
    if (remaining.has(id)) skipped.push({ id, motivo: 'o Thunderbird não moveu' });
    else moved.push(id);
  }
  return { movidos: [...new Set(moved)], ignorados: skipped, erro: error };
}

let working = false;
async function execute(ordem) {
  if (!ordem || working) return;
  working = true;
  try {
    let result = null;
    while (!result && port) {
      result = await run(ordem).catch((err) => ({ movidos: [], ignorados: [], erro: String(err.message || err) }));
      if (!result) await new Promise((r) => setTimeout(r, RETRY_MS));
    }
    if (result && port) port.postMessage({ tipo: 'resultado', id: ordem.id, ...result });
  } finally {
    working = false;
  }
}

// Ligação permanente: a ordem chega na hora, e a página não é descarregada.
let port = null;
function connect() {
  if (!port) {
    port = messenger.runtime.connectNative(HOST);
    port.onMessage.addListener((message) => execute(message.ordem));
    port.onDisconnect.addListener(() => { port = null; }); // o alarme religa
  }
  port.postMessage({ tipo: 'ligar', versao: messenger.runtime.getManifest().version });
}

// O Thunderbird esquece os alarmes ao fechar e só carrega esta página se algo
// a chamar. Sem estes dois, a extensão funcionava só na sessão da instalação.
messenger.runtime.onStartup.addListener(connect);
messenger.runtime.onInstalled.addListener(connect);
// De minuto em minuto: mostra que está viva e tenta de novo o que não deu
messenger.alarms.onAlarm.addListener(connect);
messenger.alarms.create('jarvis', { periodInMinutes: 1 });
connect();
