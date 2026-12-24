import { ciRequest, ciStatus } from '../github/ci-status.js';
import { calendarRequest, runCalendar } from '../pc/calendar.js';
import { openFolder } from '../pc/apps.js';
import { fileRequest, runFile } from '../pc/files.js';
import { pcRequest } from '../pc/requests.js';
import { reminderRequest, runReminder } from '../pc/reminders.js';
import { runSystem, systemRequest } from '../pc/system.js';
import { volumeRequest } from '../pc/volume.js';
import { webRequest } from '../pc/web.js';
import { phoneAction, phoneRequest } from '../phone/requests.js';
import { contextRequest, runContextRequest } from '../workspace/personal-context.js';
import { findAnywhere } from '../workspace/mention.js';
import { newProjectRequest, runNewProject } from '../workspace/new-project.js';
import { matchIntent, normalize, stripPoliteness, stripWakeWord } from './intentMatcher.js';
import { mailTopic } from './mail.js';

/** Pedidos resolvidos aqui mesmo, sem IA: computador, celular, arquivos, lembretes e testes do GitHub. */

const PANEL = /^(?:(?:voce )?(?:consegue|pode|poderia|quero que voce|quero que|quero) )?(?:abr\w+|mostr\w+|inici\w+|lig\w+) (?:(?:o|a|meu|esse|seu) )*(?:on ?-?board|onibord|dashboard|painel|jarvis)(?: (?:do jarvis|n[oa] (?:meu )?(?:computador|pc)|la|ai|(?:para|pra) mim|agora|por favor))*$/;
/** "Abre o on-board", "abre o Jarvis no computador". */
export const opensPanel = (text) => PANEL.test(normalize(stripPoliteness(stripWakeWord(text)) || text)) || PANEL.test(normalize(text));

/** @returns {{ tipo: string, pedido: object, descricao: string }|null} */
export function localRequest(said, { project, projects = [], fromPhone = false } = {}) {
  const make = (tipo, pedido, descricao) => (pedido ? { tipo, pedido, descricao } : null);
  const topic = mailTopic();
  return make('projeto-novo', newProjectRequest(said), 'Cria um projeto e abre o agente')
    ?? make('base', contextRequest(said), 'Sua base de contexto')
    ?? make('agenda', calendarRequest(said), 'Google Agenda')
    ?? make('lembrete', reminderRequest(said), 'Lembrete')
    ?? make('celular', phoneRequest(said, { fromPhone }), 'Faz algo no celular')
    ?? make('testes', ciRequest(said, { project: project ?? findAnywhere(stripWakeWord(said), projects), failure: topic?.falha }), 'Situação dos testes no GitHub')
    ?? (project ? null : make('sistema', systemRequest(said), 'Informações e ajustes do computador'))
    ?? (project ? null : make('arquivo', fileRequest(said), 'Procura um arquivo'));
}

const INFO = new Set(['info', 'listar']);

/** @returns {Promise<{ action: string, aside?: boolean, question?: string, match?: object }>} `aside`: só consultou, uma pergunta em aberto continua valendo */
export async function localAction({ tipo, pedido, descricao }, { speak, confirmed = false, project, projects = [], toPhone, openWindow, deps = {} }) {
  if (tipo === 'sistema' || tipo === 'projeto-novo') {
    const { fala, pergunta } = tipo === 'sistema' ? await runSystem(pedido, { confirmed, ...deps.sistema }) : await runNewProject(pedido, { confirmed, openWindow, ...deps.projeto });
    if (pergunta) return { action: 'confirm', question: pergunta, match: { argv: ['__local__'], local: { tipo, pedido, descricao }, description: descricao } };
    await speak(fala, { maxChars: 700 });
  } else if (tipo === 'agenda') await speak(await runCalendar(pedido, deps.agenda));
  else if (tipo === 'base') await speak(await runContextRequest(pedido, { open: openFolder, ...deps.base }));
  else if (tipo === 'lembrete') await speak(runReminder(pedido));
  else if (tipo === 'celular') await speak(await phoneAction(pedido, { ...(toPhone ? { send: toPhone } : {}), ...deps.celular }));
  else if (tipo === 'testes') await speak(await ciStatus(pedido.atual ? { projeto: project } : pedido, deps.testes), { maxChars: 700 });
  else await speak(await runFile(pedido, { extra: projects.map((p) => p.path), ...deps.arquivo }));
  return { action: 'done', aside: tipo === 'testes' || INFO.has(pedido.acao) };
}

const VERB = '(?:abr|fech|aument|abaix|diminu|paus|toc[ao]|pesquis|procur|bloque|trav|deslig|minimiz|mostr|lig[aue]|tir[ae]|coloc|entr|me lembr|me avis|rod[ae]|faz|ach[ae]|verific|esvazi|apag|suspend|list)\\p{L}*';
const JOIN = new RegExp(`\\s*(?:[,;.]\\s*(?:e\\s+)?(?:depois|tamb[eé]m|a[ií])?|(?<![\\p{L}])(?:e depois|e tamb[eé]m|e a[ií]|depois|e))\\s+(?=(?:(?:depois|tamb[eé]m)\\s+)?${VERB})`, 'giu');
const MAX_STEPS = 4;

/** A frase vira um comando pronto, sem precisar da IA? */
export function isKnown(text, opts) {
  if (opensPanel(text) || localRequest(text, opts) || webRequest(text) || pcRequest(text)) return true;
  const m = matchIntent(text);
  return Boolean(m.intent) && m.matchedBy !== 'keyword';
}

/** "Fecha o Chrome e aumenta o volume": um pedido por vez. @returns {string[]} vazio se é um pedido só */
export function splitSteps(text, opts) {
  const said = stripWakeWord(String(text)).trim();
  if (volumeRequest(said)?.acao === 'volume-atual') return []; // "aumenta, me fala quanto tá"
  if (/\b(agente|e-?mails?|commit|mensagem)\b/i.test(said) || newProjectRequest(said) || contextRequest(said) || calendarRequest(said) || reminderRequest(said) || webRequest(said)?.acao === 'pesquisar') return [];
  const parts = said.split(JOIN).map((p) => p.replace(/^(depois|também|tambem)\s+/i, '').replace(/[\s.,;!?]+$/, '')).filter(Boolean);
  return parts.length > 1 && parts.length <= MAX_STEPS && parts.every((p) => isKnown(p, opts)) ? parts : [];
}
