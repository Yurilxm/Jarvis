import { notionRequest, notionWaits, runNotion } from '../notion/requests.js';
import { ciRequest, ciStatus } from '../github/ci-status.js';
import { calendarRequest, calendarWaits, runCalendar } from '../pc/calendar.js';
import { openFolder } from '../pc/apps.js';
import { chatRequest, forgetChat, noteChatPerson, reactRequest, runChat } from '../pc/chat.js';
import { nickOf } from '../pc/contacts.js';
import { notifyPanel } from '../painel/link.js';
import { dictationRequest, runDictation } from '../pc/dictation.js';
import { notepadRequest, runNotepad } from '../pc/notepad.js';
import { diskReport, diskRequest } from '../pc/disk.js';
import { fileRequest, runFile } from '../pc/files.js';
import { lastOpenedAt, pcRequest } from '../pc/requests.js';
import { reminderRequest, runReminder } from '../pc/reminders.js';
import { runScreen, screenRequest } from '../pc/screen-control.js';
import { runSystem, systemRequest } from '../pc/system.js';
import { volumeRequest } from '../pc/volume.js';
import { runTabs, tabsRequest } from '../pc/tabs.js';
import { dropAll, put, recall, untouched } from './context.js';
import { webRequest } from '../pc/web.js';
import { runWindows, windowsRequest } from '../pc/windows.js';
import { phoneAction, phoneRequest } from '../phone/requests.js';
import { guessTitle } from '../ai/title-guess.js';
import { runTv, tvRequest } from '../tv/requests.js';
import { favoriteRequest, runFavorite } from '../pc/favorites.js';
import { chatGptRequest, runChatGpt } from '../pc/chatgpt.js';
import { forgetPlay, playRequest, runPlay } from '../pc/play.js';
import { gameRequest, runGame } from '../pc/games.js';
import { draftRequest } from '../pc/draft.js';
import { notesRequest } from '../pc/notes.js';
import { forgetLeaving, leavingRequest, runLeaving } from '../pc/leaving.js';
import { countRequest, runCount } from '../workspace/count.js';
import { contextRequest, runContextRequest } from '../workspace/personal-context.js';
import { findAnywhere } from '../workspace/mention.js';
import { newProjectRequest, runNewProject } from '../workspace/new-project.js';
import { runTaskRequest, taskRequest } from '../workspace/task-request.js';
import { editDistance, matchIntent, normalize, stripPoliteness, stripWakeWord } from './intentMatcher.js';
import { mailTopic } from './mail.js';
import { mailRequest } from '../email/requests.js';
import { hearingRequest, setHearing } from './hearing.js';
import { findRoutine, routineRequest, runRoutineRequest } from './routines.js';

/** Pedidos resolvidos aqui mesmo, sem IA: computador, celular, arquivos, lembretes e testes do GitHub. */

/** "Limpa a nossa conversa", "abre outra sessão". */
export const clearsChat = (text) => {
  const t = normalize(stripWakeWord(String(text)).replace(/^\s*n[ãa]o\s*[,.]\s*/iu, ''));
  if (/\b(whats\w*|discord|zap|\w*gpt|emails?|com o|com a|commits?|branch|nao)\b/.test(t) || t.split(' ').length > 16) return false;
  return /\b(limp|apag|zer|esvazi)\w* .*\b(chat|conversa|historico|mensagens)\b/.test(t) || /\blimp\w* .*\b(terminal|tela|painel|jarvis)\b/.test(t) || /\b(abr|inici|comec|cri)\w* (uma |um )?(outr[ao]|nov[ao]) (conversa|sessao|chat)\b/.test(t) || /\bfech\w* (ess[ae]|est[ae]|a) (sessao|conversa|chat)\b/.test(t);
};
const PANEL = /^(?:(?:voce )?(?:consegue|pode|poderia|quero que voce|quero que|quero) )?(?:abr\w+|mostr\w+|inici\w+|lig\w+|carreg\w+|vai pro|volta pro) (?:(?:o|a|meu|minha|esse|essa|seu|sua|janela d[oa]|tela d[oa]) )*(?:on ?-?board(?:ing)?|onibord\w*|dashboard|painel(?: de controle do jarvis)?|interface|assistente(?: pessoal| virtual)?|jarvis)(?: (?:do jarvis|do assistente|n[oa] (?:meu )?(?:computador|pc)|la|ai|(?:para|pra) mim|agora|por favor))*$/;
/** "Abre o on-board", "abre o Jarvis no computador". */
export const opensPanel = (text) => variants(text).some((s) => PANEL.test(s) || PUT_PANEL.test(s) || (PUT_HERE.test(s) && panelIsTopic()));
const variants = (text) => [stripPoliteness(stripWakeWord(text)) || text, stripWakeWord(text)].map((s) => panelWord(normalize(s).replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim()));
const THE_PANEL = '(?:(?:o|a|um|uma|meu|minha|esse|essa|seu|sua|janela d[oa]|tela d[oa]) )*(?:on ?-?board(?:ing)?|dashboard|painel(?: do jarvis)?|interface)';
const POLITE = '(?:(?:(?:eu )?(?:quero|queria|preciso)(?: que)?|voce|consegue|pode|poderia|agora|entao|ai|e) )*';
const REST = '(?: (?:agora|ai|la|aqui|(?:para|pra) mim|por favor|entao|jarvis))*$';
const ON_SCREEN = '(?:n?a|pra|para)(?: a)?(?: minha)? (?:tela|frente)';
const PUT = '(?:coloc\\w+|bot[ae]\\w*|p[oo]e|ponha|traz\\w*|traga|mostr\\w+|deix\\w+|jog\\w+)';
const PUT_PANEL = new RegExp(`^${POLITE}${PUT} ${THE_PANEL}(?: aqui)? ${ON_SCREEN}${REST}`);
/** "Coloca na minha tela agora", sem dizer o quê. */
const PUT_HERE = new RegExp(`^${POLITE}${PUT}(?: (?:ele|isso|aqui))* ${ON_SCREEN}${REST}`);
/** A mesma frase sem nada aberto há pouco: só resta perguntar se é o painel. */
const JUST_HERE = new RegExp(`^${POLITE}${PUT}(?: aqui)? ${ON_SCREEN}${REST}`);
export const putsSomething = (text) => variants(text).some((s) => JUST_HERE.test(s));
const CLOSE_PANEL = new RegExp(`^${POLITE}(?:fech\\w+|tir\\w+|escond\\w+) ${THE_PANEL}(?: d[ae](?: minha)? tela)?${REST}`);
/** Fecha só a janela do painel: a escuta continua. */
export const closesPanel = (text) => variants(text).some((s) => CLOSE_PANEL.test(s));
/** Pediu para ver na tela dela: vem para a frente até com jogo em tela cheia. */
export const wantsInFront = (text) => /\b(tela|frente)\b/.test(normalize(text));
export const notePanel = (now = Date.now()) => put('painel', {}, now);
/** "Coloca na minha tela" é o painel só se ele foi o último a ser aberto, há pouco. */
const panelIsTopic = (now = Date.now()) => (recall('painel', now)?.at ?? 0) > lastOpenedAt();
/** O Whisper escreve "pairel", "painéu", "panel". */
const panelWord = (t) => t.split(' ').map((w) => (w.length >= 5 && w.length <= 7 && w !== 'papel' && editDistance(w, 'painel') <= 1 ? 'painel' : w === 'paineu' ? 'painel' : w)).join(' ');

/** Quem entende cada pedido. A ordem é o desempate: a primeira que casar vence. */
const RULES = [
  ['chatgpt', 'Exclui conversas do ChatGPT', (said) => chatGptRequest(said)],
  ['limpar', 'Limpa a conversa', (said) => (clearsChat(said) ? { acao: 'limpar' } : null)],
  ['saindo', 'Desliga a TV e cuida do computador', (said) => (findRoutine('saindo de casa') ? null : leavingRequest(said))],
  ['jogar', 'Prepara tudo para jogar', (said) => playRequest(said)],
  ['escuta', 'Ajusta a escuta', (said) => hearingRequest(said)],
  ['ditado', 'Escreve enquanto você fala', (said) => draftRequest(said) ?? notesRequest(said)],
  ['notas', 'Escreve no Bloco de Notas', (said) => notepadRequest(said)],
  ['tv', 'Controla a TV', (said) => tvRequest(said)],
  ['abas', 'Cuida das abas do navegador', (said) => tabsRequest(said)],
  ['jogo', 'Mexe nos menus do jogo', (said) => gameRequest(said)],
  ['favorito', 'Abre um favorito do Chrome', (said, { project }) => favoriteRequest(said, { project })],
  ['contagem', 'Conta os projetos da pasta', (said) => countRequest(said)],
  ['projeto-novo', 'Cria um projeto e abre o agente', (said) => newProjectRequest(said)],
  ['projeto-tarefa', 'Leva um pedido do projeto ao agente, ou copia o pacote para IA', (said, { projects }) => taskRequest(said, { projects })],
  ['base', 'Sua base de contexto', (said) => contextRequest(said)],
  ['ditado', 'Digita o que você falar', (said) => dictationRequest(said)],
  ['rotina', 'Suas rotinas', (said) => routineRequest(said)],
  ['notion', 'Tarefas no Notion', (said) => notionRequest(said)],
  ['agenda', 'Google Agenda', (said) => calendarRequest(said)],
  ['lembrete', 'Lembrete', (said) => reminderRequest(said)],
  ['celular', 'Faz algo no celular', (said, { fromPhone }) => phoneRequest(said, { fromPhone })],
  ['testes', 'Situação dos testes no GitHub', (said, { project, projects, topic }) => ciRequest(said, { project: project ?? findAnywhere(stripWakeWord(said), projects), failure: topic?.falha })],
  ['disco', 'Mostra o que mais ocupa o disco', (said) => diskRequest(said)],
  ['tela', 'Mexe na janela que está na frente', (said) => screenRequest(said)],
  ['janelas', 'Organiza as janelas', (said) => windowsRequest(said)],
  ['sistema', 'Informações e ajustes do computador', (said, { project }) => (project ? null : systemRequest(said))],
  ['arquivo', 'Procura um arquivo', (said, { project }) => (project ? null : fileRequest(said))],
];

/** @returns {{ tipo: string, pedido: object, descricao: string }|null} */
export function localRequest(said, { project, projects = [], fromPhone = false } = {}) {
  const about = { project, projects, fromPhone, topic: mailTopic() };
  for (const [tipo, descricao, read] of RULES) {
    const pedido = read(said, about);
    if (pedido) return { tipo, pedido, descricao };
  }
  return null;
}

/**
 * Todas as regras que entenderiam a frase, na ordem em que valem. Só pergunta: não
 * faz nada nem mexe no que se lembra. Com uma escolha em aberto na agenda ou no
 * Notion não pergunta, porque ler a frase gastaria a escolha.
 * @returns {string[]}
 */
export function rulesFor(said, { project, projects = [], fromPhone = false } = {}) {
  if (calendarWaits() || notionWaits()) return [];
  return untouched(() => {
    const about = { project, projects, fromPhone, topic: mailTopic() };
    const m = matchIntent(said);
    return [...new Set([
      ...(closesPanel(said) || (!project && opensPanel(said)) ? ['painel'] : []),
      ...RULES.filter(([, , read]) => read(said, about)).map(([tipo]) => tipo),
      ...(webRequest(said) ? ['site'] : []),
      ...(pcRequest(said) ? ['computador'] : []),
      ...(mailRequest(said, { project, recent: Boolean(about.topic) }) ? ['email'] : []),
      ...(m.intent && m.matchedBy === 'phrase' && !/^(painel|painel-close|web-search)$/.test(m.intent) ? [`comando:${m.intent}`] : []),
    ])];
  });
}

const INFO = new Set(['info', 'listar', 'ler']);

/** @returns {Promise<{ action: string, aside?: boolean, question?: string, match?: object }>} `aside`: só consultou, uma pergunta em aberto continua valendo */
export async function localAction({ tipo, pedido, descricao }, { speak, confirmed = false, fromAI = false, project, projects = [], toPhone, openWindow, onOutput, onCards, fromKeyboard = false, deps = {} }) {
  const ask = (question, novo = pedido) => ({ action: 'confirm', question, match: { argv: ['__local__'], pergunta: question, local: { tipo, pedido: novo, descricao }, description: descricao } });
  if (tipo === 'limpar') {
    dropAll(); forgetChat(); forgetPlay(); forgetLeaving(); // os três últimos: perguntas em aberto
    await (deps.painel ?? notifyPanel)({ de: 'limpar', texto: '' });
    await speak('Limpei a conversa. Pode falar.');
  } else if (tipo === 'escuta') await speak(setHearing(pedido, deps.escuta), { maxChars: 500 });
  else if (tipo === 'notas') await speak((await runNotepad(pedido, deps.notas)).fala);
  else if (tipo === 'rotina') {
    const { fala, pergunta } = runRoutineRequest(pedido, { confirmed, known: (s) => isKnown(s) });
    if (pergunta) return ask(pergunta);
    await speak(fala, { maxChars: 700 });
  } else if (tipo === 'conversa') {
    const { fala, pergunta, pedido: novo, gravar } = await runChat(pedido, { confirmed, fromAI, ...deps.conversa });
    if (pergunta) return ask(pergunta, novo);
    if (pedido.acao === 'gravar' && confirmed && !fala) return { action: 'quiet', mudo: true };
    await speak(fala, { maxChars: 700, ...(gravar ? { bargeIn: false } : {}) });
    if (gravar) {
      const { fala: erro, pergunta: antes, pedido: outro } = await runChat(gravar, { confirmed: true, ...deps.conversa });
      if (antes) return ask(antes, outro);
      // Gravando, o Jarvis sai da conversa calado: o que a pessoa fala é para o áudio
      if (!erro) return { action: 'quiet', mudo: true };
      await speak(erro);
    }
  } else if (tipo === 'abas') {
    const { fala, pergunta, pedido: novo } = await runTabs(pedido, { confirmed, ...deps.abas });
    if (pergunta) return ask(pergunta, novo);
    await speak(fala, { maxChars: 700 });
  } else if (tipo === 'tv') {
    if (pedido.acao === 'procurar') await speak('Vou procurar na rede. Leva uns dez segundos.', { bargeIn: false });
    if (pedido.acao === 'assistir' && !/^(pausar|tocar|escolher|pular)$/.test(pedido.pedido.acao) && !(pedido.pedido.passo && !pedido.pedido.nome)) await speak('Já vou. Leva alguns segundos na TV.', { bargeIn: false });
    const { fala, linhas, titulo } = await runTv(pedido, { guess: guessTitle, ...deps.tv });
    if (linhas?.length) onOutput?.(titulo ?? 'Aparelhos na rede', linhas);
    await speak(fala, { maxChars: 700 });
  } else if (tipo === 'contagem') await speak(runCount(pedido, deps.contagem), { maxChars: 700 });
  else if (tipo === 'chatgpt') {
    if (!confirmed) await speak('Vou olhar suas conversas do ChatGPT.', { bargeIn: false });
    const { fala, pergunta, pedido: novo } = await runChatGpt(pedido, { confirmed, ...deps.chatgpt });
    if (pergunta) return ask(pergunta, novo);
    await speak(fala, { maxChars: 700 });
  } else if (tipo === 'favorito') {
    await speak((await runFavorite(pedido, deps.favoritos)).fala, { maxChars: 700 });
  } else if (tipo === 'jogar') {
    await speak((await runPlay(pedido, { speak, ...deps.jogar })).fala, { maxChars: 700 });
  } else if (tipo === 'saindo') {
    await speak((await runLeaving(pedido, deps.saindo)).fala);
  } else if (tipo === 'jogo') {
    const { fala, pergunta } = await runGame(pedido, { confirmed, speak, ...deps.jogo });
    if (pergunta) return ask(pergunta);
    await speak(fala);
  } else if (tipo === 'notion') {
    let r;
    try { r = await runNotion(pedido, { confirmed, ...deps.notion }); } catch (err) { r = { fala: err.message }; }
    if (r.pergunta) return ask(r.pergunta, r.pedido);
    await speak(r.fala, { maxChars: 900 });
  } else if (tipo === 'tela') {
    // A IA pode ter entendido errado: clique e tecla sugeridos por ela sempre perguntam
    if (fromAI && !confirmed && pedido.acao !== 'rolar' && pedido.acao !== 'qual') return ask(pedido.alvo ? `${pedido.acao === 'preencher' ? 'Escrevo no campo' : 'Clico em'} “${pedido.alvo}”?` : 'Faço isso na janela aberta?');
    const { fala, pergunta, pedido: novo } = await runScreen(pedido, { confirmed, ...deps.tela });
    if (pergunta) return ask(pergunta, novo);
    await speak(fala);
  } else if (tipo === 'ditado') {
    const { fala } = await runDictation(pedido, { fromKeyboard, ...(onOutput ? { mostrar: (linhas) => onOutput('Rascunho', linhas) } : {}), ...deps.ditado });
    if (fala) await speak(fala, { maxChars: 6000 });
    return { action: 'done', ...(fala ? {} : { silent: true }) };
  } else if (tipo === 'disco') {
    await speak('Vou medir as pastas. Leva alguns segundos.', { bargeIn: false });
    const { fala, linhas } = await diskReport(deps.disco);
    onOutput?.('Espaço em disco', linhas);
    await speak(fala, { maxChars: 900 });
  } else if (tipo === 'janelas') await speak(await runWindows(pedido, deps.janelas));
  else if (tipo === 'projeto-tarefa') {
    const { fala, pergunta, pedido: novo, linhas } = await runTaskRequest(pedido, { confirmed, openWindow, ...deps.tarefa });
    if (pergunta) return ask(pergunta, novo);
    if (linhas) onOutput?.('Pacote para IA', linhas);
    await speak(fala, { maxChars: 700 });
  } else if (tipo === 'sistema' || tipo === 'projeto-novo') {
    const { fala, pergunta, pedido: novo } = tipo === 'sistema' ? await runSystem(pedido, { confirmed, ...deps.sistema }) : await runNewProject(pedido, { confirmed, openWindow, ...deps.projeto });
    if (pergunta) return ask(pergunta, novo);
    await speak(fala, { maxChars: 700 });
  } else if (tipo === 'agenda') {
    const answer = await runCalendar(pedido, { confirmed, ...deps.agenda });
    if (answer.pergunta) return ask(answer.pergunta, answer.pedido);
    await speak(answer, { maxChars: 1200 });
  }
  else if (tipo === 'base') {
    const result = await runContextRequest(pedido, { open: openFolder, confirmed, ...deps.base });
    if (result.pergunta) return ask(result.pergunta, result.pedido);
    await speak(result);
  }
  else if (tipo === 'lembrete') await speak(runReminder(pedido));
  else if (tipo === 'celular') {
    if (pedido.de) noteChatPerson(nickOf(pedido.de) ?? pedido.de);
    await speak(await phoneAction(pedido, { ...(toPhone ? { send: toPhone } : {}), cards: onCards, ...deps.celular }), { maxChars: 1200 });
  }
  else if (tipo === 'testes') await speak(await ciStatus(pedido.atual ? { projeto: project } : pedido, deps.testes), { maxChars: 700 });
  else await speak(await runFile(pedido, { extra: projects.map((p) => p.path), ...deps.arquivo }));
  return { action: 'done', aside: tipo === 'testes' || INFO.has(pedido.acao) };
}

const VERBS = 'abr|fech|aument|abaix|diminu|paus|toc[ao]|pesquis|procur|bloque|trav|deslig|minimiz|mostr|lig[aue]|tir[ae]|coloc|entr|me lembr|me avis|rod[ae]|faz|ach[ae]|verific|esvazi|apag|suspend|list';
const joiner = (verbs) => new RegExp(`\\s*(?:[,;.]\\s*(?:e\\s+)?(?:depois|tamb[eé]m|a[ií])?|(?<![\\p{L}])(?:e depois|e tamb[eé]m|e a[ií]|depois|e))\\s+(?=(?:(?:depois|tamb[eé]m)\\s+)?(?:${verbs})\\p{L}*)`, 'giu');
const JOIN = joiner(VERBS);
const MAX_STEPS = 4;

/** A frase vira um comando pronto, sem precisar da IA? */
export function isKnown(text, opts) {
  if (opensPanel(text) || putsSomething(text) || closesPanel(text) || localRequest(text, opts) || webRequest(text) || pcRequest(text)) return true;
  const m = matchIntent(text);
  return Boolean(m.intent) && m.matchedBy !== 'keyword';
}

/** "Abre o meu telefone e abre o WhatsApp e abre o Discord no PC": depois de falar do celular, o resto é nele, até dizer que é no computador. */
const PHONE_FIRST = /^.{0,30}?\b(?:abr\p{L}*|entr\p{L}*|peg\p{L}*|desbloque\p{L}*|vai|acess\p{L}*)\s+(?:n?o\s+)?(?:meu\s+)?(?:telefone|celular)\s*(?:,|e|,\s*e)\s+(?=abr|entr|inici)/iu;
const HERE = /\b(pc|computador|notebook)\b/i;

const JOIN_ANY = joiner(`${VERBS}|bot[ae]|visualiz|curt|reag|mand|envi|respond|marc|assist|continu|volt`);
/** Continua falando da mesma conversa: "entra nela e marca como lida" é um pedido só. */
const SAME_CHAT = /\b(?:mensage(?:m|ns)|conversa|recado|lid[oa]s?|vist[oa]s?|nela|nele|cora[cç]\w*|joinha|maozinha|ris\w*|carinha|like|curt\w*|reag\w*)\b/;
/**
 * "Visualiza a mensagem do Rafael e coloca onde eu parei nos Originais": a conversa é um pedido,
 * o resto é outro. Só com visualizar e reagir, que não levam texto; um recado vai até o fim da frase.
 * @returns {string[]} vazio se é um pedido só
 */
export function splitChat(text, opts) {
  const said = stripWakeWord(String(text)).trim();
  if (/["“”:]/.test(said)) return [];
  const cuts = [...said.matchAll(JOIN_ANY)];
  const starts = [0, ...cuts.map((m) => m.index + m[0].length)];
  const ends = [...cuts.map((m) => m.index), said.length];
  const tidy = (s) => s.replace(/^(depois|também|tambem)\s+/i, '').replace(/[\s.,;!?]+$/, '');
  const out = [];
  let first = null;
  for (const [i, from] of starts.entries()) {
    const part = tidy(said.slice(from, ends[i]));
    const chat = chatRequest(part);
    const light = /^(ver|reagir)$/.test(chat?.acao);
    if (!first) {
      if (!light && (chat || !isKnown(part, opts) || /\b(whats\w*|zap|discord)\b/i.test(part))) return []; // "abre o WhatsApp e visualiza…" é um pedido só
      if (light) first = chat;
      out.push(part);
    } else if (chat?.acao === 'enviar') { out.push(tidy(said.slice(from))); break; }
    else if (SAME_CHAT.test(normalize(part)) && !(light && chat.nome && chat.nome !== first.nome)) {
      if (first.acao === 'ver' && first.nome && reactRequest(`${part} na mensagem de ${first.nome}`)) out.push(`${part} na mensagem de ${first.nome}`);
    } else out.push(part);
  }
  return first && out.length > 1 && out.length <= MAX_STEPS ? out : [];
}

/** "Fecha o Chrome e aumenta o volume": um pedido por vez. @returns {string[]} vazio se é um pedido só */
export function splitSteps(text, opts) {
  const whole = stripWakeWord(String(text)).trim();
  const said = whole.replace(PHONE_FIRST, '');
  const onPhone = said !== whole;
  if (notepadRequest(said)?.acao === 'escrever' || chatGptRequest(said) || gameRequest(said) || favoriteRequest(said)) return [];
  if (leavingRequest(said) || /^(desligar|reiniciar)$/.test(pcRequest(said)?.acao ?? '')) return []; // "vou dormir, desliga o computador"
  if (volumeRequest(said)?.acao === 'volume-atual') return []; // "aumenta, me fala quanto tá"
  if (/\b(agente|e-?mails?|commit|mensagem)\b/i.test(said) || newProjectRequest(said) || taskRequest(said, opts) || contextRequest(said) || dictationRequest(said) || routineRequest(said) || windowsRequest(said) || calendarRequest(said) || reminderRequest(said) || webRequest(said)?.acao === 'pesquisar') return [];
  const parts = said.split(JOIN).map((p) => p.replace(/^(depois|também|tambem)\s+/i, '').replace(/[\s.,;!?]+$/, '')).filter(Boolean);
  if (onPhone) for (let i = 0; i < parts.length && !HERE.test(parts[i]); i++) parts[i] += ' no celular';
  return (parts.length > 1 || onPhone) && parts.length <= MAX_STEPS && parts.every((p) => isKnown(p, opts)) ? parts : [];
}
