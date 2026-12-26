import { notionRequest, runNotion } from '../notion/requests.js';
import { ciRequest, ciStatus } from '../github/ci-status.js';
import { calendarRequest, runCalendar } from '../pc/calendar.js';
import { openFolder } from '../pc/apps.js';
import { forgetChat, noteChatPerson, runChat } from '../pc/chat.js';
import { nickOf } from '../pc/contacts.js';
import { forgetSubject } from '../pc/subject.js';
import { notifyPanel } from '../painel/link.js';
import { forgetTurns } from './assistant.js';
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
import { webRequest } from '../pc/web.js';
import { runWindows, windowsRequest } from '../pc/windows.js';
import { forgetPhone, phoneAction, phoneRequest } from '../phone/requests.js';
import { guessTitle } from '../ai/title-guess.js';
import { runTv, tvRequest } from '../tv/requests.js';
import { favoriteRequest, forgetFavorites, runFavorite } from '../pc/favorites.js';
import { chatGptRequest, runChatGpt } from '../pc/chatgpt.js';
import { forgetPlay, playRequest, runPlay } from '../pc/play.js';
import { gameRequest, runGame } from '../pc/games.js';
import { notesRequest } from '../pc/notes.js';
import { forgetLeaving, leavingRequest, runLeaving } from '../pc/leaving.js';
import { countRequest, runCount } from '../workspace/count.js';
import { contextRequest, runContextRequest } from '../workspace/personal-context.js';
import { findAnywhere } from '../workspace/mention.js';
import { newProjectRequest, runNewProject } from '../workspace/new-project.js';
import { forgetFollowup } from './followup.js';
import { editDistance, matchIntent, normalize, stripPoliteness, stripWakeWord } from './intentMatcher.js';
import { mailTopic } from './mail.js';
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
const CLOSE_PANEL = new RegExp(`^${POLITE}(?:fech\\w+|tir\\w+|escond\\w+) ${THE_PANEL}(?: d[ae](?: minha)? tela)?${REST}`);
/** Fecha só a janela do painel: a escuta continua. */
export const closesPanel = (text) => variants(text).some((s) => CLOSE_PANEL.test(s));
/** Pediu para ver na tela dela: vem para a frente até com jogo em tela cheia. */
export const wantsInFront = (text) => /\b(tela|frente)\b/.test(normalize(text));
let panelAt = 0;
export const notePanel = (now = Date.now()) => { panelAt = now; };
/** "Coloca na minha tela" é o painel só se ele foi o último a ser aberto, há pouco. */
const panelIsTopic = (now = Date.now()) => now - panelAt < 10 * 60 * 1000 && panelAt > lastOpenedAt();
/** O Whisper escreve "pairel", "painéu", "panel". */
const panelWord = (t) => t.split(' ').map((w) => (w.length >= 5 && w.length <= 7 && w !== 'papel' && editDistance(w, 'painel') <= 1 ? 'painel' : w === 'paineu' ? 'painel' : w)).join(' ');

/** @returns {{ tipo: string, pedido: object, descricao: string }|null} */
export function localRequest(said, { project, projects = [], fromPhone = false } = {}) {
  const make = (tipo, pedido, descricao) => (pedido ? { tipo, pedido, descricao } : null);
  const topic = mailTopic();
  const gpt = chatGptRequest(said);
  if (gpt) return make('chatgpt', gpt, 'Exclui conversas do ChatGPT');
  return (clearsChat(said) ? make('limpar', { acao: 'limpar' }, 'Limpa a conversa') : null)
    ?? make('saindo', findRoutine('saindo de casa') ? null : leavingRequest(said), 'Desliga a TV e cuida do computador')
    ?? make('jogar', playRequest(said), 'Prepara tudo para jogar')
    ?? make('escuta', hearingRequest(said), 'Ajusta a escuta')
    ?? make('ditado', notesRequest(said), 'Escreve enquanto você fala')
    ?? make('notas', notepadRequest(said), 'Escreve no Bloco de Notas')
    ?? make('tv', tvRequest(said), 'Controla a TV')
    ?? make('abas', tabsRequest(said), 'Cuida das abas do navegador')
    ?? make('jogo', gameRequest(said), 'Mexe nos menus do jogo')
    ?? make('favorito', favoriteRequest(said, { project }), 'Abre um favorito do Chrome')
    ?? make('contagem', countRequest(said), 'Conta os projetos da pasta')
    ?? make('projeto-novo', newProjectRequest(said), 'Cria um projeto e abre o agente')
    ?? make('base', contextRequest(said), 'Sua base de contexto')
    ?? make('ditado', dictationRequest(said), 'Digita o que você falar')
    ?? make('rotina', routineRequest(said), 'Suas rotinas')
    ?? make('notion', notionRequest(said), 'Tarefas no Notion')
    ?? make('agenda', calendarRequest(said), 'Google Agenda')
    ?? make('lembrete', reminderRequest(said), 'Lembrete')
    ?? make('celular', phoneRequest(said, { fromPhone }), 'Faz algo no celular')
    ?? make('testes', ciRequest(said, { project: project ?? findAnywhere(stripWakeWord(said), projects), failure: topic?.falha }), 'Situação dos testes no GitHub')
    ?? make('disco', diskRequest(said), 'Mostra o que mais ocupa o disco')
    ?? make('tela', screenRequest(said), 'Mexe na janela que está na frente')
    ?? make('janelas', windowsRequest(said), 'Organiza as janelas')
    ?? (project ? null : make('sistema', systemRequest(said), 'Informações e ajustes do computador'))
    ?? (project ? null : make('arquivo', fileRequest(said), 'Procura um arquivo'));
}

const INFO = new Set(['info', 'listar', 'ler']);

/** @returns {Promise<{ action: string, aside?: boolean, question?: string, match?: object }>} `aside`: só consultou, uma pergunta em aberto continua valendo */
export async function localAction({ tipo, pedido, descricao }, { speak, confirmed = false, fromAI = false, project, projects = [], toPhone, openWindow, onOutput, onCards, fromKeyboard = false, deps = {} }) {
  const ask = (question, novo = pedido) => ({ action: 'confirm', question, match: { argv: ['__local__'], pergunta: question, local: { tipo, pedido: novo, descricao }, description: descricao } });
  if (tipo === 'limpar') {
    forgetTurns(); forgetFollowup(); forgetPhone(); forgetChat(); forgetSubject(); forgetFavorites(); forgetPlay(); forgetLeaving();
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
    const { fala } = await runDictation(pedido, { fromKeyboard, ...deps.ditado });
    if (fala) await speak(fala);
    return { action: 'done', ...(fala ? {} : { silent: true }) };
  } else if (tipo === 'disco') {
    await speak('Vou medir as pastas. Leva alguns segundos.', { bargeIn: false });
    const { fala, linhas } = await diskReport(deps.disco);
    onOutput?.('Espaço em disco', linhas);
    await speak(fala, { maxChars: 900 });
  } else if (tipo === 'janelas') await speak(await runWindows(pedido, deps.janelas));
  else if (tipo === 'sistema' || tipo === 'projeto-novo') {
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

const VERB = '(?:abr|fech|aument|abaix|diminu|paus|toc[ao]|pesquis|procur|bloque|trav|deslig|minimiz|mostr|lig[aue]|tir[ae]|coloc|entr|me lembr|me avis|rod[ae]|faz|ach[ae]|verific|esvazi|apag|suspend|list)\\p{L}*';
const JOIN = new RegExp(`\\s*(?:[,;.]\\s*(?:e\\s+)?(?:depois|tamb[eé]m|a[ií])?|(?<![\\p{L}])(?:e depois|e tamb[eé]m|e a[ií]|depois|e))\\s+(?=(?:(?:depois|tamb[eé]m)\\s+)?${VERB})`, 'giu');
const MAX_STEPS = 4;

/** A frase vira um comando pronto, sem precisar da IA? */
export function isKnown(text, opts) {
  if (opensPanel(text) || closesPanel(text) || localRequest(text, opts) || webRequest(text) || pcRequest(text)) return true;
  const m = matchIntent(text);
  return Boolean(m.intent) && m.matchedBy !== 'keyword';
}

/** "Abre o meu telefone e abre o WhatsApp e abre o Discord no PC": depois de falar do celular, o resto é nele, até dizer que é no computador. */
const PHONE_FIRST = /^.{0,30}?\b(?:abr\p{L}*|entr\p{L}*|peg\p{L}*|desbloque\p{L}*|vai|acess\p{L}*)\s+(?:n?o\s+)?(?:meu\s+)?(?:telefone|celular)\s*(?:,|e|,\s*e)\s+(?=abr|entr|inici)/iu;
const HERE = /\b(pc|computador|notebook)\b/i;

/** "Fecha o Chrome e aumenta o volume": um pedido por vez. @returns {string[]} vazio se é um pedido só */
export function splitSteps(text, opts) {
  const whole = stripWakeWord(String(text)).trim();
  const said = whole.replace(PHONE_FIRST, '');
  const onPhone = said !== whole;
  if (notepadRequest(said)?.acao === 'escrever' || chatGptRequest(said) || gameRequest(said) || favoriteRequest(said)) return [];
  if (volumeRequest(said)?.acao === 'volume-atual') return []; // "aumenta, me fala quanto tá"
  if (/\b(agente|e-?mails?|commit|mensagem)\b/i.test(said) || newProjectRequest(said) || contextRequest(said) || dictationRequest(said) || routineRequest(said) || windowsRequest(said) || calendarRequest(said) || reminderRequest(said) || webRequest(said)?.acao === 'pesquisar') return [];
  const parts = said.split(JOIN).map((p) => p.replace(/^(depois|também|tambem)\s+/i, '').replace(/[\s.,;!?]+$/, '')).filter(Boolean);
  if (onPhone) for (let i = 0; i < parts.length && !HERE.test(parts[i]); i++) parts[i] += ' no celular';
  return (parts.length > 1 || onPhone) && parts.length <= MAX_STEPS && parts.every((p) => isKnown(p, opts)) ? parts : [];
}
