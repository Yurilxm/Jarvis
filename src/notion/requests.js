import { launchApp, listApps } from '../pc/apps.js';
import { rememberOpen } from '../pc/requests.js';
import { openWeb } from '../pc/web.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { dateOf } from '../pc/dates.js';
import { setSubject, subject } from '../pc/subject.js';
import { soundKey } from '../workspace/mention.js';
import { connectNotion, createTask, disconnectNotion, hasNotion, listTasks, setDone, taskHome, TOKENS_URL, trashTask, waitForToken } from './client.js';
import { drop, peek, put, recall } from '../voice/context.js';

/** "Coloca comprar café no Notion", "marca a tarefa do site como concluída", "apaga ela". */
const NAME = '(?:mil ?)?(?:notion|nocion|noshion|nochion|nochon|no tion|noxion|motion|notium)';
const NOTION = new RegExp(`\\b${NAME}\\b`);
const RAW = new RegExp(`[\\s,]*(?<!\\p{L})(?:(?:l[áa]|a[íi]|ali)\\s+)?(?:n[oa]|d[oa]|pr[oa]|para o|ao?|o|em)?\\s*(?:(?:meu|minha|seu)\\s+)?(?:(?:lista|tarefas|p[áa]gina|app|aplicativo)\\s+d[eo]\\s+)?${NAME}(?!\\p{L})`, 'giu');
const OTHER = /\b(jira|github|branch|pull|agenda|calendario|e-?mails?|lembretes?|projetos?|codigo|agente)\b|\b[a-z]{2,6}-?\d{1,6}\b|\btarefa (numero )?\d+\b/;
const RECENT_MS = 10 * 60 * 1000;
const WAIT_MS = 60 * 1000;

let waiting = null;
export const notionWaits = () => Boolean(waiting);
export const forgetNotion = () => { drop('tarefa'); waiting = null; };

const tidy = (s) => {
  let t = String(s);
  for (let before = ''; before !== t;) {
    before = t;
    t = t.replace(/^[\s,.:;"“”'!?-]+|[\s,.:;"“”'!?-]+$/g, '')
      .replace(/^(?:(?:uma?|a|o|as|os|essa|esse|aquela|minha|nova)\s+)?(?:tarefa|item|to-?do|anota[çc][ãa]o)(?:\s+(?:nova|chamad[oa]|com o nome|de|do|da|que|para|pra))?(?=[\s,:]|$)/iu, '')
      .replace(/^(?:que (?:eu )?(?:tenho|preciso) (?:que |de )?|l[áa] |a[íi] |para mim |pra mim |o seguinte |uma? |isso )/iu, '')
      .replace(/(?:\s|,)+(?:por favor|para mim|pra mim|l[áa]|a[íi]|na (?:minha )?lista|nas? (?:minhas )?tarefas?|como tarefa|tamb[ée]m|agora)$/iu, '');
  }
  return t.slice(0, 300);
};

const two = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const spoken = (day) => new Date(`${day.slice(0, 10)}T00:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });
/** "Pagar a luz até sexta com prioridade alta" → texto, prazo e prioridade. */
function details(raw, now) {
  let texto = raw;
  const level = texto.match(/[\s,]*(?:com |de )?(?:prioridade|urg[êe]ncia)\s+(alta|m[ée]dia|baixa|urgente|m[áa]xima)/iu);
  if (level) texto = texto.replace(level[0], ' ');
  const due = texto.match(/[\s,]+(?:(?:com )?(?:o )?prazo(?: (?:de|para|at[ée]|é))?|at[ée]|para|pra|que vence(?: em)?)\s+(.+)$/iu);
  const day = due && dateOf(normalize(due[1]), now);
  // Só quando a data é o fim da frase: em "comprar presente para o Natal da Ana" ela faz parte da tarefa
  if (day && normalize(due[1]).replace(/^(o|a) /, '').replace(/[.!?]+$/, '') === day.trecho.replace(/^(n?[oa]|para o|para a|para|em|ate) /, '')) texto = texto.slice(0, due.index);
  else return { texto: tidy(texto), ...(level ? { prioridade: normalize(level[1]) } : {}) };
  return { texto: tidy(texto), prazo: ymd(day.data), ...(level ? { prioridade: normalize(level[1]) } : {}) };
}

/** @returns {{ acao: string, texto?: string, prazo?: string, prioridade?: string }|null} */
export function notionRequest(text, { linked = hasNotion, now = Date.now() } = {}) {
  const said = stripWakeWord(String(text)).trim().replace(/^legal(?=\s+(?:o )?(?:meu |mil ?)notion)/iu, 'liga'); // "liga meu Notion"
  const t = normalize(said).replace(/[.!?]+$/, '');
  if (waiting && now - waiting.at < WAIT_MS) {
    const { pedido, opcoes } = waiting;
    if (/^(nao|cancela\w*|deixa|esquece|nenhum\w*)\b/.test(t)) { waiting = null; return { acao: 'desistir' }; }
    const order = t.match(/^(?:e |o |a )*(primeir|segund|terceir|quart|ultim)[oa]\b/)?.[1];
    const picked = order ? opcoes.at({ primeir: 0, segund: 1, terceir: 2, quart: 3, ultim: -1 }[order]) : t.split(' ').length <= 8 ? findTasks(opcoes, said)[0] : null;
    if (picked) return { ...pedido, tarefa: picked };
  }
  // "Exclui o e-mail do Notion Team" é e-mail; "coloca responder o e-mail no Notion" é tarefa
  if (/\bemails?\b/.test(t) && !/\b(cri|adicion|acrescent|coloc|bot|anot|marc|conclu)\w*\b/.test(t)) return null;
  const named = NOTION.test(t);
  const close = recall('tarefa', now, RECENT_MS) && (subject(now)?.nome ?? 'notion') === 'notion'; // "apaga ela" pode ser da agenda
  if (/\b(instalad\w+|baixad\w+|baix(ar|a|ei)|instal(ar|a|ei)|download|desktop)\b/.test(t)) return null; // é o programa
  if (/\bnao (quero|precisa|apaga|marca|cria)\b/.test(t) || (!named && OTHER.test(t))) return null;
  const rest = said.replace(new RegExp(RAW.source, RAW.flags), ' ').replace(/\s+/g, ' ').trim();
  const about = named || (linked() && (/\btarefas?\b/.test(t) || close));
  if (!about) return null;
  if (named) {
    if (/\b(deslig|desconect)\w*\b/.test(t)) return { acao: 'desligar' };
    if (/\b(lig(a|ar|ue)|conect\w+|configur\w+|integr\w+)\b/.test(t)) return { acao: 'ligar' };
  }
  // Concluir: "marca X como concluída", "conclui a tarefa X", "já fiz X"
  const done = rest.match(/(?:marc|coloc|bot|deix|p[õo]e)\p{L}*\s+(.+?)\s+(?:como|em|de|que (?:j[áa] )?(?:est[áa]|foi))\s+(?:conclu[ií]d|feit|pront|finalizad|complet|terminad|resolvid)[oa]s?/iu)
    ?? rest.match(/(?:marc|coloc|bot)\p{L}*\s+(?:como|que)\s+(?:conclu[ií]d|feit|pront|finalizad|complet|terminad)[oa]s?\s+(.+)$/iu)
    ?? rest.match(/(?<!\p{L})(?:conclu(?:i|ir|a|í|ída)|finaliz(?:a|ar|e)|complet(?:a|ar|e)|termin(?:a|ei|ar)|(?:j[áa] )?fiz|risc(?:a|ar|que))\s+(.+)$/iu);
  if (done && (named || /\btarefa\b/.test(t) || close)) return { acao: 'concluir', texto: tidy(done[1]) };
  const undo = rest.match(/(?:reabr\p{L}*|desmarc\p{L}*)\s+(.+)$/iu);
  if (undo) return { acao: 'reabrir', texto: tidy(undo[1]) };
  const trash = rest.match(/(?<!\p{L})(?:apag|exclu|delet|remov|tir[ae]|elimin)\p{L}*\s+(.+)$/iu);
  if (trash && (named || /\btarefa\b/.test(t) || /\b(ela|ele|essa|esse)\b/.test(t))) return { acao: 'apagar', texto: tidy(trash[1]) };
  const create = rest.match(new RegExp(`(?<!\\p{L})(?:cri|adicion|acrescent|coloc|bot[ae]|anot|escrev|inclu|registr|p[õo]e|salv|marc)\\p{L}*\\s+(.+)$`, 'iu'));
  if (create && (named || /\b(tarefa)\b/.test(t))) { const { texto, ...extra } = details(create[1], now); return texto ? { acao: 'criar', texto, ...extra } : { acao: 'criar' }; }
  if (named && /\b(abr\w+|entr\w+|mostr\w+ o)\b/.test(t) && !/\b(tarefas?|tenho|falta)\b/.test(t)) return { acao: 'abrir', ...(/\b(site|internet|navegador|web)\b/.test(t) ? { site: true } : {}) };
  if ((named && /\b(tarefas?|lista|tenho|falta|pendente|le|leia|ler|mostra|quais|o que|ver)\b/.test(t)) || (linked() && close && /\b(quais|minhas|lista\w*|falta\w*) .*\btarefas?\b/.test(t))) return { acao: 'listar', ...(/\b(conclu\w+|feitas?|prontas?)\b/.test(t) ? { feitas: true } : {}) };
  if (named && /\b(consegue|acess\w+|tem acesso|pode|verific\w+|funciona\w*|esta ligado)\b/.test(t)) return { acao: 'situacao' };
  return named && t.split(' ').length <= 3 ? { acao: 'abrir' } : null;
}

const sounds = (s) => normalize(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w.length > 2).map((w) => soundKey(w) || w);
/** As mais parecidas com o que foi dito. */
export function findTasks(list, said) {
  const want = sounds(said);
  if (!want.length) return [];
  const exact = list.filter((x) => normalize(x.texto) === normalize(said));
  if (exact.length) return exact;
  const scored = list.map((x) => { const have = sounds(x.texto); return { x, s: want.filter((w) => have.some((h) => h === w || (w.length > 3 && h.startsWith(w)))).length / want.length }; }).filter(({ s }) => s >= 0.6);
  const best = Math.max(0, ...scored.map(({ s }) => s));
  return scored.filter(({ s }) => s === best).map(({ x }) => x);
}

export const HOW_TO = 'Falta o token do Notion, uma vez só. Abri a página dele: clique em Novo token, marque API do Notion, crie e clique em copiar. Pode deixar que eu percebo a cópia e ligo sozinho. O token aparece uma vez só, então os antigos não servem. Ele dá acesso às suas páginas: não mande para ninguém.';
const TOKENS_APP = TOKENS_URL.replace('https:', 'notion:');
const installed = async () => (process.platform === 'win32' ? (await listApps().catch(() => [])).find((a) => normalize(a.nome) === 'notion') : null);
const PRONOUN = /^(ela|ele|essa|esse|isso|a ultima|esta|este)?$/;

/** @returns {Promise<{ fala: string }|{ pergunta: string, pedido: object }>} */
export async function runNotion(r, { confirmed = false, open = openWeb, program = installed, launch = launchApp, wait = waitForToken, api = { hasNotion, connectNotion, disconnectNotion, listTasks, taskHome, createTask, setDone, trashTask }, now = Date.now } = {}) {
  waiting = null;
  rememberOpen('Notion');
  if (r.acao === 'desistir') return { fala: 'Tudo bem, não mexi em nada.' };
  if (r.acao === 'desligar') return { fala: api.disconnectNotion() ? 'Pronto, apaguei o token deste computador. Para cancelar de vez, exclua também no Notion.' : 'O Notion não estava ligado.' };
  if (r.acao === 'ligar') {
    if (await api.connectNotion()) { put('tarefa', {}, now()); return { fala: 'Notion ligado. Pergunte: quais são minhas tarefas no Notion?' }; }
    if (api.hasNotion()) return { fala: 'O seu Notion já está ligado. Pergunte: quais são minhas tarefas no Notion?' };
  }
  if (r.acao === 'abrir') {
    const app = r.site ? null : await program();
    if (app && await launch(app)) return { fala: 'Abri o Notion.' };
    return { fala: (await open('https://www.notion.so/')) ? 'Abri o Notion no navegador.' : 'Não consegui abrir o navegador.' };
  }
  if (!api.hasNotion()) {
    // O aplicativo já está com a conta aberta; sem ele, o navegador
    if (!((await program()) && await launch({ uri: TOKENS_APP }))) await open(TOKENS_URL);
    wait();
    return { fala: HOW_TO };
  }
  put('tarefa', peek('tarefa'), now());
  setSubject('notion', undefined, now());
  if (r.acao === 'situacao') return { fala: 'Sim, o seu Notion está ligado. Eu leio, crio, marco como concluída e apago tarefas.' };

  if (r.acao === 'listar') {
    const list = (await api.listTasks()).filter((x) => x.feita === Boolean(r.feitas));
    if (!list.length) return { fala: r.feitas ? 'Não achei tarefas concluídas no Notion.' : 'Não achei nenhuma tarefa em aberto no Notion.' };
    return { fala: `${list.length === 1 ? 'Uma tarefa' : `${list.length} tarefas`} ${r.feitas ? (list.length === 1 ? 'concluída' : 'concluídas') : 'em aberto'} no Notion: ${list.slice(0, 8).map((x) => `${x.texto}${x.prazo && !r.feitas ? `, até ${spoken(x.prazo)}` : ''}`).join('; ')}${list.length > 8 ? `; e mais ${list.length - 8}` : ''}.` };
  }
  if (r.acao === 'criar') {
    if (!r.texto) return { fala: 'Qual tarefa? Diga, por exemplo: coloca comprar café no Notion.' };
    const texto = r.texto.replace(/^./u, (c) => c.toUpperCase());
    if (!confirmed) {
      const home = await api.taskHome();
      const prioridade = r.prioridade && home?.prioridade?.opcoes.find((o) => normalize(o).includes(r.prioridade));
      const parts = [r.prazo && home?.prazo ? `até ${spoken(r.prazo)}` : '', prioridade ? `com prioridade ${prioridade}` : ''].filter(Boolean);
      const missing = [r.prazo && !home?.prazo ? 'coluna de data' : '', r.prioridade && !prioridade ? 'essa opção de prioridade' : ''].filter(Boolean);
      return home ? { pergunta: `Crio “${texto}”${parts.length ? `, ${parts.join(' e ')},` : ''} em ${home.nome}, no Notion?${missing.length ? ` A lista não tem ${missing.join(' nem ')}, então isso fica de fora.` : ''}`, pedido: { ...r, texto, home, prioridade: prioridade || undefined } } : { fala: 'Não achei uma lista de tarefas no seu Notion. Crie uma página chamada Tarefas e peça de novo.' };
    }
    await api.createTask(r.home, texto, undefined, { prazo: r.prazo, prioridade: r.prioridade });
    put('tarefa', { texto }, now());
    return { fala: `Criei no Notion: ${texto}.` };
  }

  let { tarefa } = r;
  if (!tarefa) {
    const said = PRONOUN.test(normalize(r.texto ?? '')) ? peek('tarefa').texto : r.texto;
    if (!said) return { fala: 'Qual tarefa? Diga o nome dela.' };
    const all = await api.listTasks();
    const pool = r.acao === 'concluir' ? all.filter((x) => !x.feita) : r.acao === 'reabrir' ? all.filter((x) => x.feita) : all;
    const found = findTasks(pool, said);
    if (!found.length) return { fala: r.acao === 'concluir' && findTasks(all, said).length ? 'Essa tarefa já está concluída.' : `Não achei “${said}” no Notion.` };
    if (found.length > 1) {
      waiting = { at: now(), pedido: r, opcoes: found.slice(0, 4) };
      return { fala: `Achei ${found.length}: ${found.slice(0, 4).map((x) => x.texto).join('; ')}. Qual delas?` };
    }
    [tarefa] = found;
  }
  const { texto } = tarefa;
  if (!confirmed) return { pergunta: { concluir: `Marco “${texto}” como concluída no Notion?`, reabrir: `Reabro “${texto}” no Notion?`, apagar: `Apago “${texto}” do Notion? Ela vai para a lixeira de lá.` }[r.acao], pedido: { ...r, tarefa } };
  if (r.acao === 'apagar') await api.trashTask(tarefa); else await api.setDone(tarefa, r.acao === 'concluir');
  put('tarefa', { texto }, now());
  return { fala: { concluir: `Marquei como concluída: ${texto}.`, reabrir: `Reabri: ${texto}.`, apagar: `Apaguei: ${texto}. Se quiser de volta, está na lixeira do Notion.` }[r.acao] };
}
