import fs from "node:fs";
import path from "node:path";
import { confirm } from "@inquirer/prompts";
import { correctMishearing, matchIntent, normalize, stripPoliteness, stripWakeWord, tokenize } from "./intentMatcher.js";
import { SIMPLE_INTENTS, ARG_INTENTS, PR_INTENTS } from "./intents.js";
import { getVoiceConfigPath, readRuntimeVoiceConfig } from "./config.js";
import { speakTextControllable } from "./sound.js";
import { runJarvisCommand } from "./runner.js";
import {
  generateJarvisScript,
  openTerminalRunningScript,
  cleanupOldScripts,
} from "./terminal-output.js";
import { appendToTerminal } from "./ephemeral-terminal.js";
import { describeResult, extractListItems } from "./tts-summaries.js";
import { getProjectConfig } from "../config/project.js";
import { copyToClipboard } from "../transcribe/clipboard.js";
import { emailCard } from "../painel/cards.js";
import { explainCommands } from "./explain.js";
import { mailAction, mailTopic, runApprovedMail } from "./mail.js";
import { extensionRequest, mailRequest } from "../email/requests.js";
import { pcRequest } from "../pc/requests.js";
import { reminderRequest } from "../pc/reminders.js";
import { pcAction } from "./pc.js";
import { notesRequest } from "../pc/notes.js";
import { leavingRequest } from "../pc/leaving.js";
import { dictating, dictationRequest } from "../pc/dictation.js";
import { draftRequest } from "../pc/draft.js";
import { calendarCorrection } from '../pc/calendar.js';
import { looksLikeOrder, noteFailure, watchPhrase } from './failures.js';
import { chatCorrection, chatRequest, otherPerson } from "../pc/chat.js";
import { routineEnd, routineRequest, routineSteps, routineTitle } from "./routines.js";
import { isKnown, localAction, localRequest, rulesFor, closesPanel, notePanel, opensPanel, putsSomething, wantsInFront, splitChat, splitSteps } from "./local.js";
import { settle } from "./self-correct.js";
import { drop, put, recall } from "./context.js";
import { toolMatch } from "./tools.js";
import { noteCollision } from "./collisions.js";
import { contextHints } from "./context-hints.js";
import { openWeb, rememberWeb, webAction, webRequest } from "../pc/web.js";
import { saveRequest } from "../workspace/agent-request.js";
import { panelEmail, showInPanel } from "../painel/link.js";
import { fullReadme, projectDetails, readReadme } from "../workspace/details.js";
import { newProjectRequest } from "../workspace/new-project.js";
import { findAnywhere, findMention } from "../workspace/mention.js";
import { movedToPhone, noteRequest, retryOf, noteTalk, saidTurnOff, searchTalk } from "./followup.js";
import { listWorkspace, projectState } from "../workspace/projects.js";
import { systemAction } from "./system.js";
import { interpretWithAI, isAssistantEnabled, needsConfirmation, NO_ACTION, NOT_LINKED, rememberTurn } from "./assistant.js";
import {
  printBox,
  info,
  warn,
  success,
  dim,
  blank,
  section,
  chalk,
  muted,
} from "../ui.js";

const SLOW_NOTICE_MS = 2500;
const DEFAULT_LIST_LIMIT = 5;
const MAX_SPOKEN_ITEMS = 15;

const WINDOW_INTENTS = new Set(
  [...SIMPLE_INTENTS, ...ARG_INTENTS, ...PR_INTENTS].filter((i) => i.window).map((i) => i.id)
);

/**
 * Rotulo colorido para o nivel de confianca do match.
 * @param {string} confidence
 * @returns {string}
 */
export function confidenceLabel(confidence) {
  switch (confidence) {
    case "high": return chalk.green("alta");
    case "medium": return chalk.yellow("media");
    case "low": return muted("baixa");
    default: return muted("-");
  }
}

/**
 * O comando precisa de confirmação ou digitação? Esses nunca rodam às cegas a
 * partir de uma transcrição.
 * @param {string} intentId
 * @returns {boolean}
 */
export function needsWindow(intentId) {
  return WINDOW_INTENTS.has(intentId);
}

/** Fala fora da sessão contínua (--ouvir / --run): espera terminar. */
async function speakAndWait(text) {
  await speakTextControllable(text).promise;
}

/**
 * @typedef {{
 *   action: "none"|"unknown"|"cancel"|"pause"|"quiet"|"done"|"error"|"cancelled"|"confirm",
 *   intent?: string,
 *   items?: string[],
 *   match?: object,
 *   question?: string,
 * }} HandleResult
 * "confirm": nada foi feito ainda. Pergunte `question` e, se a pessoa aceitar,
 * chame handleText de novo com `confirmed: match`.
 * `items` vem preenchido quando há uma lista longa que não foi lida.
 */

/** Último arquivo que um comando de voz gerou, para "já tá copiado?". */
let lastFile = null;

function rememberFile(lines) {
  for (const line of lines) {
    const file = line.match(/(?:CONTEXT\.md|Relatório) salvo em (.+\.md)\s*$/)?.[1];
    if (file) lastFile = file.trim();
  }
}

async function copyLast(speak, copy) {
  if (!lastFile) {
    await speak("Ainda não gerei nenhum arquivo para copiar.");
    return "done";
  }
  const name = path.basename(lastFile) === "CONTEXT.md" ? "o contexto do projeto" : "o relatório";
  try {
    await copy(fs.readFileSync(lastFile, "utf-8"));
  } catch {
    await speak(`Não consegui copiar ${name}.`);
    return "error";
  }
  success(`Copiado: ${lastFile}`);
  await speak(`Copiei agora ${name}. É só colar.`);
  return "done";
}

async function searchWeb(query, speak, open) {
  if (!query) {
    await speak("Posso. Diga, por exemplo: pesquisa receita de bolo no Google.");
    return "done";
  }
  const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
  const ok = await open(url);
  if (ok) rememberWeb({ url, site: "google", termo: query });
  await speak(ok ? "Abri a pesquisa no navegador." : "Não consegui abrir o navegador.");
  return ok ? "done" : "error";
}

const PROJECTS_TTL_MS = 60 * 1000;
let projectsCache = { at: 0, list: [] };

/** Projetos da pasta de trabalho, relidos a cada minuto. */
export function workspaceProjects(now = Date.now()) {
  if (now - projectsCache.at > PROJECTS_TTL_MS) {
    let list = [];
    try { list = listWorkspace(); } catch { /* sem pasta de projetos: a voz segue sem os nomes */ }
    projectsCache = { at: now, list };
  }
  return projectsCache.list;
}

/** O comando roda no projeto citado, sem gravar histórico nele nem mandar a checagem à IA. */
function inProject(match, project) {
  if (match.argv[0].startsWith("__")) return { ...match, project };
  const extra = ["--no-sync", ...(match.intent === "check" || match.intent === "context" ? ["--sem-ia"] : [])];
  return { ...match, project, argv: [...match.argv, ...(match.intent === "auditoria" ? [project.name] : []), ...extra] };
}

function confirmQuestion(match) {
  const what = (match.description || match.argv.join(" ")).replace(/\s*\(.*\)\s*$/, "") + (match.arg ? `, ${match.arg}` : "") + (match.project ? `, no projeto ${match.project.name}` : "");
  return match.palpite ? `Não tenho certeza. Seria: ${what}?` : `Entendi: ${what}. Posso fazer?`;
}

/**
 * Resposta que só troca o alvo de uma ação ainda não aceita: "Pode, é no
 * projeto X". Volta a perguntar, porque o "pode" valia para outro projeto.
 * @returns {{ question: string, match: object }|null}
 */
export function retarget(text, pending, projects = workspaceProjects()) {
  if (pending.run) return null; // e-mails: não há outro alvo
  // "Quero a Ana Lima", com a pergunta aberta para Ana: troca a pessoa e pergunta de novo
  const other = pending.local?.tipo === "conversa" ? otherPerson(text, pending.local.pedido) : null;
  if (other) return { question: other.pergunta, match: { ...pending, pergunta: other.pergunta, local: { ...pending.local, pedido: other.pedido } } };
  const { project, text: rest } = findMention(text, projects);
  if (!project || pending.project?.path === project.path) return null;
  if (tokenize(rest).some((t) => !/^(pode|sim|nao|quero|claro|ok|isso|eh|la|faz|certo|confirmo)$/.test(t))) return null;
  const { project: _old, ...base } = pending;
  const match = inProject({ ...base, argv: base.argv.filter((a) => a !== "--no-sync" && a !== "--sem-ia") }, project);
  return { match, question: confirmQuestion(match) };
}

/** "Não, abre o YouTube": recusou e já pediu outra coisa. @returns {string|null} o outro pedido */
function afterNo(text) {
  const rest = stripWakeWord(String(text)).match(/^\s*n[ãa]o\s*[,.!]\s*(\S+\s.+)$/iu)?.[1];
  if (!rest || /^(deixa|cancela|para|pare|esquece|obrigad|pode|precisa|nao|valeu|depois|agora|ta|tudo|so|e|era)\b/.test(normalize(rest))) return null;
  return isKnown(rest) || chatRequest(rest) ? rest : null;
}

/**
 * A resposta à pergunta em aberto corrige o pedido, em vez de só recusar:
 * "Não. Só o oi". Sem isso, o "não" jogava fora o que veio depois dele.
 */
export function amends(text, pending) {
  const { tipo, pedido } = pending?.local ?? {};
  if (tipo === "conversa" && (chatCorrection(text, pedido) || chatRequest(text)?.acao === "conferir")) return true;
  if (tipo === "agenda" && calendarCorrection(text, pedido)) return true;
  return Boolean(afterNo(text));
}

/** A IA pode montar um recado, mas só com o nome e as palavras que a pessoa disse. E ele sempre pergunta antes. */
function saidMessage(step, said = "") {
  const [, nome, texto = ""] = String(step).match(/^manda mensagem para (.+?)(?: dizendo (.+))?$/i) ?? [];
  if (!nome) return false;
  const heard = new Set(normalize(said).split(/[^\p{L}\p{N}]+/u));
  const words = (s) => normalize(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const spoken = words(texto);
  return words(nome).every((w) => heard.has(w)) && spoken.filter((w) => heard.has(w)).length >= spoken.length * 0.6;
}

/** Netflix e companhia só abrem com o nome dito agora ou no pedido anterior: "coloca onde eu parei" não escolhe um serviço pela pessoa. */
const STREAMING = /^(netflix|twitch|kick|prime ?video|disney|max|globoplay|crunchyroll|paramount)$/;
const chosenSite = (site, said) => !STREAMING.test(site ?? "") || normalize(said).includes(site) || (site === "kick" && /\b(kik|quick|kique|kiki)\b/.test(normalize(said))) || recall("pesquisa")?.site === site || normalize(recall("programa")?.alvo ?? "") === site;

const CHAT_ORDER = /\b(mand(a|e|ar)|envi(a|e|ar)|escrev(e|a|er)|respond(e|a|er)|avis(a|e|ar)|fal(a|e|ar)|diz|diga|dizer|pergunt(a|e|ar)|lig(a|ue|ar)|cham(a|e|ar)|telefon(a|e|ar)|agend(a|e|ar)|mensagem|recado|chamada|ligacao)\b/;
const APP_ORDER = /\b(abr(e|a|ir)|fech(a|e|ar)|inici(a|e|ar)|rod(a|e|ar)|execut(a|e|ar)|entr(a|e|ar)|coloc(a|ar)|coloque|bot(a|e|ar)|encerr(a|e|ar)|quero|jogar)\b/;
/** O que a IA propõe precisa ter sido dito: "desligar" não é o computador, e "A Cabana no minuto 25" não é um lembrete. */
function grounded(pc, local, said = "") {
  const t = normalize(said);
  if (/^(desligar|reiniciar)$/.test(pc?.acao ?? "")) return tokenize(said).length <= LONG && /\b(computador|pc|maquina|windows|notebook)\b/.test(t);
  // Quem conta que "tá em call no Discord" não pediu para mandar mensagem nem para abrir nada
  if (local?.tipo === "conversa" && tokenize(said).length > LONG) return CHAT_ORDER.test(t);
  if (/^(abrir|fechar)$/.test(pc?.acao ?? "") && tokenize(said).length > LONG) return APP_ORDER.test(t);
  if (/^(fechar-tudo|fechar-terminal)$/.test(pc?.acao ?? "")) return tokenize(said).length <= LONG;
  if (local?.tipo === "lembrete" && /^(criar|quando)$/.test(local.pedido.acao)) return /\b(lembr\w*|avis\w*|alarme|timer|despert\w*|cronometr\w*|temporizador|esquec\w*|cham[ae]\w*|acord\w*|um toque)\b/.test(t);
  return true;
}
const SEES_PANEL = /\b(painel|jarvis|interface|dashboard|on ?board\w*|checkup|comandos)\b/;

/** "Agora com React", "não, no YouTube": curta demais sozinha, mas continua o pedido de há pouco. */
const continues = (text) => /^(?:(?:nao|agora|e|mas) )+(?:(?:so|na verdade) )?(?:com|sem|n[oa]|pel[oa]|em|para|pra|o|a) \S/.test(normalize(stripWakeWord(text)).replace(/[.,!?;:]+/g, " ").replace(/\s+/g, " ").trim()) && Boolean(contextHints());

/** A IA também não entendeu: em conversa de fundo, melhor calar. */
const LOST = /\bnao (entendi|ficou claro|compreendi)\b|\bpode (repetir|me explicar|explicar melhor)\b/;

const currentProject = (cwd) => ({ name: path.basename(cwd), path: cwd });

/** "Lê para mim" fala o resumo. Mostrar é o padrão: um README não foi feito para ser ouvido. */
function wantsAloud(text) {
  const t = normalize(text).replace(/\b(para|pra) (eu|mim) (ler|ver|lendo)\b/g, " ");
  return /\b(le|leia|ler|lendo|resume|resuma|resumo|fala|fale|conta|diz)\b/.test(t) && !/\b(nao|sem) (precisa |quero que )?(ler|le|leia|falar|fale|lendo)\b/.test(t);
}

async function showReadme(project, speak, show) {
  const doc = fullReadme(project.path);
  if (!doc) {
    await speak(`O projeto ${project.name} não tem README, ou ele está vazio.`);
    return "done";
  }
  if (await show({ tela: "readme", nome: project.name })) {
    await speak(`Coloquei o README do ${project.name} aqui na conversa.`);
    return "done";
  }
  console.log(doc.texto);
  await speak(`O painel está fechado. Diga: abre o painel, e peça de novo o README do ${project.name}.`);
  return "done";
}

async function speakReadme(project, speak) {
  const readme = readReadme(project.path);
  if (!readme?.summary) {
    await speak(`O projeto ${project.name} não tem README, ou ele está vazio.`);
    return "done";
  }
  await speak(`README do ${project.name}. ${readme.summary}`, { maxChars: 700 });
  return "done";
}

async function speakProject(project, speak, show) {
  const d = await projectDetails(project);
  const shown = await show({ tela: "projeto", nome: project.name });
  const last = d.commits[0];
  await speak([
    `${project.name}: ${d.branch ? `branch ${d.branch}` : "não consegui ler o git"}`,
    d.alteracoes ? `${d.alteracoes} ${d.alteracoes === 1 ? "arquivo alterado" : "arquivos alterados"}` : "sem alterações",
    ...(last ? [`último commit: ${last.titulo}`] : []),
  ].join(", ") + "." + (shown ? " Abri os detalhes no painel." : ""));
  return "done";
}

const SPOKEN_EMAILS = 3;

/** Lê remetente e assunto dos importantes. Fica neste computador: nada vai para a IA. */
async function speakEmails(speak, load) {
  let card;
  try {
    card = await load();
  } catch (err) {
    await speak(`Não consegui ler os e-mails. ${err.message}`);
    return "error";
  }
  if (card.total === 0) {
    await speak("Você não tem e-mails não lidos.");
    return "done";
  }
  const n = card.contagem.importante;
  const count = `Você tem ${card.total} ${card.total === 1 ? "e-mail não lido" : "e-mails não lidos"}`;
  const recent = card.importantes.slice(0, SPOKEN_EMAILS).map((m) => `${m.de}: ${m.assunto}`);
  await speak(n === 0 ? `${count}. Nenhum parece importante.` : `${count}, e ${n} ${n === 1 ? "parece importante" : "parecem importantes"}. ${recent.length > 1 ? "Os mais recentes" : "É este"}: ${recent.join("; ")}.`, { maxChars: 600 });
  return "done";
}

/** Intents de e-mail sem frase própria: o que cada um pede. */
const NO_SEARCH = { palavras: [], falha: false };
const MAIL_INTENTS = {
  achar: { acao: "achar" }, ler: { acao: "ler", atual: true }, quarentena: { acao: "quarentena", atual: true }, lixeira: { acao: "lixeira", atual: true },
  "quarentena-varios": { acao: "quarentena", varios: true }, "lixeira-varios": { acao: "lixeira", varios: true }, desfazer: { acao: "desfazer" }, agente: { acao: "agente" }, estado: { acao: "estado" },
};

async function runMail(match, opts, deps) {
  const { argv, intent } = match;
  try {
    if (argv[0] === "__mail_run__") return { ...(await runApprovedMail(match.run, { ...opts, ...deps })), intent };
    const words = argv[2] ? { palavras: normalize(argv[2]).split(" "), falha: /\b(erro|falh)/.test(normalize(argv[2])) } : NO_SEARCH;
    const request = match.request ?? { busca: words, ...MAIL_INTENTS[argv[1]] };
    const result = await mailAction(request, { ...opts, ...deps, projects: opts.projects ?? workspaceProjects() });
    return result.match ? { ...result, intent, match: { ...result.match, intent } } : { ...result, intent };
  } catch (err) {
    await deps.speak(`Não consegui mexer nos e-mails. ${err.message}`);
    return { action: "error", intent };
  }
}

/** "Abre o agente no projeto X para corrigir o login": o que vem depois de "para". */
const goalOf = (said) => String(said ?? "").match(/\b(?:para|pra)\s+(?!mim\b|eu\b|gente\b|a gente\b)(.{6,300})$/iu)?.[1].replace(/[\s.!?]+$/, "");

/** Abre o agente já no projeto, sem perguntas no terminal. Sempre no modo que só planeja. */
async function openAgent(match, cwd, speak, openWindow) {
  const project = match.project ?? currentProject(cwd);
  const goal = goalOf(match.said);
  const id = saveRequest({ projeto: project.name, pasta: project.path, objetivo: goal ?? "Pergunte à pessoa o que ela quer fazer neste projeto e planeje junto com ela." });
  const { ok } = openWindow(["agente", "--pedido", id, "--no-sync"], project.path, "new-window");
  await speak(ok ? `Abri uma janela com o agente no ${project.name}${goal ? `, para ${goal}` : ""}.` : "Não consegui abrir a janela do agente.");
  return ok ? "done" : "error";
}

/** Abre o comando em uma janela visível. */
export function openInWindow(argv, cwd, mode) {
  cleanupOldScripts();
  try {
    return openTerminalRunningScript(generateJarvisScript(argv, cwd), mode);
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

/**
 * Executa o intent e fala o resultado. Todo caminho termina em uma resposta.
 *
 * @param {object} match - resultado de matchIntent
 * @param {object} opts - ver handleText
 * @returns {Promise<HandleResult>}
 */
export async function executeIntent(match, opts = {}) {
  const { argv, intent } = match;
  const {
    speak = speakAndWait,
    signal,
    hasTerminal = Boolean(process.stdin.isTTY),
    run = runJarvisCommand,
    openWindow = openInWindow,
    open = openWeb,
    copy = copyToClipboard,
    show = showInPanel,
    focus = panelEmail,
    emails = emailCard,
    system = systemAction,
  } = opts;
  const cwd = match.project?.path ?? opts.cwd ?? process.cwd();
  const cfg = readRuntimeVoiceConfig();
  const outputMode = cfg.voiceOutputMode || "same-terminal";
  const command = "jarvis " + argv.join(" ");

  if (argv[0] === "__cancel__") return { action: "cancel", intent };
  if (argv[0] === "__pause__") return { action: "pause", intent };
  if (argv[0] === "__search__") return { action: await searchWeb(argv[1], speak, open), intent };
  if (argv[0] === "__copy_last__") return { action: await copyLast(speak, copy), intent };
  if (argv[0] === "__emails__") return { action: await speakEmails(speak, emails), intent };
  if (argv[0] === "__mail__" || argv[0] === "__mail_run__") return runMail(match, opts, { speak, show, focus, openWindow });
  if (argv[0] === "__local__") {
    try {
      const result = await localAction(match.local, { speak, confirmed: Boolean(opts.confirmed), fromAI: Boolean(opts.fromAI), project: match.project ?? currentProject(cwd), projects: opts.projects ?? workspaceProjects(), toPhone: opts.toPhone, openWindow, onOutput: opts.onOutput, onCards: opts.onCards, fromKeyboard: opts.fromKeyboard, deps: opts.local });
      if (match.local.tipo === "projeto-novo") projectsCache.at = 0;
      return { ...result, intent, tipo: match.local.tipo, ...(result.match ? { match: { ...result.match, intent } } : {}) };
    } catch (err) {
      await speak(err.message);
      return { action: "error", intent, tipo: match.local.tipo };
    }
  }
  if (argv[0] === "__web__") {
    const { ok, speech } = await webAction(match.request, opts.web);
    await speak(speech);
    return { action: ok ? "done" : "error", intent };
  }
  if (argv[0] === "__pc__") {
    const request = match.request ?? pcRequest(`abre ${argv[2]}`) ?? { acao: "abrir", alvo: argv[2] };
    try {
      const result = await pcAction(request, { speak, pc: opts.pc, confirmed: Boolean(opts.confirmed), projects: opts.projects ?? workspaceProjects() });
      return { ...result, intent, ...(result.match ? { match: { ...result.match, intent } } : {}) };
    } catch (err) {
      await speak(err.message);
      return { action: "error", intent };
    }
  }
  if (intent === "agente") return { action: await openAgent(match, cwd, speak, openWindow), intent };
  if (argv[0] === "__explain__") {
    await speak(argv[1], { maxChars: 1500 });
    return { action: "done", intent };
  }
  if (argv[0] === "__readme__") {
    const target = match.project ?? currentProject(cwd);
    return { action: await (wantsAloud(match.said) ? speakReadme(target, speak) : showReadme(target, speak, show)), intent };
  }
  if (argv[0] === "__quiet__") return { action: "quiet", intent };
  if (argv[0] === "__system__") {
    const { ok, speech } = await system(argv[1]);
    await speak(speech);
    return { action: ok ? "done" : "error", intent };
  }
  if (argv[0] === "__project__") return { action: await speakProject(match.project ?? currentProject(cwd), speak, show), intent };
  if (argv[0] === "__presence__") {
    await speak("Estou aqui. Pode falar.");
    return { action: "done", intent };
  }
  // "Faz o review do projeto X" sem nada pendente: o que faz sentido é o projeto inteiro
  if (intent === "review" && match.project && (await (opts.state ?? projectState)(cwd))?.changes === 0) {
    const whole = inProject({ ...match, intent: "review-project", argv: ["review", "projeto"], description: "Avalia o projeto inteiro com IA" }, match.project);
    return { action: "confirm", intent, match: whole, question: `O ${match.project.name} não tem alterações pendentes. Avalio o projeto inteiro? O código vai para a IA.` };
  }
  if (argv[0] === "help") {
    if (await show({ tela: "comandos" })) {
      await speak("Abri a lista de comandos no painel. Lá você pode buscar, copiar e executar.");
    } else {
      const { printCatalogBoxes } = await import("../commands/menu.js");
      printCatalogBoxes();
      await speak("A lista fica no painel, no botão Comandos. Para abrir, diga: abre o painel.");
    }
    return { action: "done", intent };
  }

  blank();
  const wantsNewTerminal = outputMode === "new-tab" || outputMode === "new-window";
  const interactive = needsWindow(intent);

  // Com teclado disponível (--ouvir), o comando interativo roda aqui mesmo.
  if (interactive && hasTerminal && !wantsNewTerminal) {
    info("Executando: " + command);
    const result = await run(argv, { cwd, interactive: true, signal });
    const ok = result.code === 0;
    await speak(ok ? "Pronto." : "O comando terminou com erro.");
    return { action: ok ? "done" : "error", intent };
  }

  if (interactive || wantsNewTerminal) {
    info("Abrindo em uma janela: " + command);
    const opened = openWindow(argv, cwd, outputMode === "new-tab" ? "new-tab" : "new-window");
    if (!opened.ok) {
      warn(opened.message);
      await speak("Esse comando precisa de confirmação no teclado e não consegui abrir a janela.");
      return { action: "error", intent };
    }
    success(opened.message);
    const name = match.description?.replace(/\s*\(.*\)\s*$/, "") || argv.join(" ");
    await speak(interactive ? `${name}: abri uma janela. Continue por lá.` : `${name}: abri em uma janela.`);
    return { action: "done", intent };
  }

  info("Executando: " + command);
  blank();

  // Avisa se demorar. A resposta final espera o aviso terminar, para as duas
  // falas não se sobreporem.
  let notice = Promise.resolve();
  const noticeTimer = cfg.slowNotice === false
    ? null
    : setTimeout(() => { notice = Promise.resolve(speak(match.project ? `Tá rodando no projeto ${match.project.name}, um instante.` : "Tá rodando, um instante.", { bargeIn: false })).catch(() => {}); }, opts.slowNoticeMs ?? SLOW_NOTICE_MS);

  let result;
  try {
    result = await run(argv, {
      cwd,
      signal,
      timeoutMs: cfg.commandTimeoutMs,
      onLine: (line) => console.log(line),
    });
  } finally {
    clearTimeout(noticeTimer);
  }
  await notice;
  opts.onOutput?.(match.project ? `${command} · ${match.project.name}` : command, result.lines);

  if (outputMode === "session-window") {
    appendToTerminal(["__TITLE__ " + command, "", "> " + command, "", ...result.lines]);
  }

  rememberFile(result.lines);
  if (result.cancelled) return { action: "cancelled", intent };

  const { ok, speech } = describeResult(match, result);
  if (!ok) {
    await speak(speech);
    return { action: "error", intent };
  }

  // Lista curta: lê os itens. Longa: diz o total e devolve para a sessão perguntar.
  const items = extractListItems(result.lines);
  const isList = /^(jira-list|pr-list|today$)/.test(intent || "");
  const limit = cfg.speakListLimit ?? DEFAULT_LIST_LIMIT;
  if (isList && items.length > 0 && items.length <= limit) {
    await speak(speech + " " + items.join(". ") + ".", { maxChars: 700 });
    return { action: "done", intent };
  }
  await speak(speech);
  return { action: "done", intent, ...(isList && items.length > limit ? { items } : {}) };
}

/**
 * Texto para ler uma lista longa a pedido.
 * @param {string[]} items
 * @returns {string}
 */
export function buildListSpeech(items) {
  const spoken = items.slice(0, MAX_SPOKEN_ITEMS).join(". ") + ".";
  const rest = items.length - MAX_SPOKEN_ITEMS;
  return rest > 0 ? `${spoken} E mais ${rest}, que estão na janela.` : spoken;
}

export const forgetTopic = () => drop("projeto");

const WRITES_DOCS = /\b(ger\w+|atualiz\w+|cri\w+|escrev\w+|melhor\w+|faz\w*|faca|refa\w+|document\w+)\b/;
const PUT_HERE = /\b(colo[cq]\w+|bota\w*|poe|ponha|mostr\w+|abr\w+|exib\w+|manda|cade|quero ver|quero ler|le|leia|ler)\b/;

/**
 * O README é o assunto? Cobre o que o Whisper ouve ("regime") e a continuação
 * sem o nome: "não precisa ler, só coloca aqui na tela".
 */
function aboutReadme(text, project, now) {
  const t = normalize(text);
  if (WRITES_DOCS.test(t) || /\b(quant[oa]s?|quais)\b/.test(t)) return false; // pergunta sobre os projetos, não pede o arquivo
  if (/\breadme\b/.test(t) || (project && /\bregime\b/.test(t))) return true;
  return recall("projeto", now)?.readme && tokenize(t).length <= 20 && PUT_HERE.test(t) && /\b(ele|isso|aqui|tela|chat|conversa|terminal|painel|inteiro|completo)\b/.test(t);
}

/** "Qual é o código que eu tenho que colocar no meu telefone?" */
function asksPhone(text) {
  const t = normalize(text);
  return /\b(celular|telefone|smartphone)\b/.test(t) && /\b(codigo|conect\w*|pare(ar|ia|amento)|emparelh\w*|vincul\w*)\b/.test(t) && !/\b(nao|desconect\w*|projeto|emails?)\b/.test(t);
}

const POINTS_PROJECT = /\b(nele|nela|dele|dela|n?esse projeto|n?este projeto|desse projeto|deste projeto|nesse mesmo|no mesmo projeto)\b/;
const ON_PROJECT = /^(auditoria|check|analyze|ux|review|review-project|context|status|history|project-readme|project-detail|docs)/;
const ASKS_OTHERS = /\b(outr[oa]s?|qualquer|algum|alguns|meus) (dos (meus )?)?projetos?\b/;
const WHICH_MS = 60 * 1000;
let which = { at: 0 };

/** "Você pode fazer auditoria de outros projetos?": responde, pergunta qual, e o nome dito em seguida roda. */
async function whichProject(text, match, speak, projects) {
  const waiting = Date.now() - which.at < WHICH_MS ? which.match : null;
  which = { at: 0 };
  if (waiting && tokenize(text).length <= 7) {
    const named = findMention(`no projeto ${stripWakeWord(text).replace(/^\s*(?:(?:o|a|do|no|da|na|pode ser|quero|faz|é|e|eh)\s+)+/iu, "")}`, projects).project ?? findAnywhere(text, projects);
    if (named) return inProject(waiting, named);
  }
  if (!ON_PROJECT.test(match.intent ?? "") || !ASKS_OTHERS.test(normalize(text)) || /\btodos\b/.test(normalize(text))) return null;
  which = { at: Date.now(), match };
  const some = projects.filter((p) => !/^jarvis$/i.test(p.name)).slice(0, 3).map((p) => p.name.replace(/[_-]+/g, " "));
  await speak(`Consigo, em qualquer um dos seus projetos. Em qual?${some.length ? ` Por exemplo: ${some.join(", ")}.` : ""} Ou diga: todos os projetos.`);
  return { asked: true };
}

const LONG = 12;
const JIRA_WORDS = /\b(taref\w+|tasks?|jira|issues?|tickets?|cards?|chamados?|sprint|pendenc\w+|pendentes?|(para|a|que) fazer|andamento|atribuid\w+|backlog)\b/;
/** "Que eu tenho" e "que fazer" cabem em qualquer conversa: sem palavra de tarefa, só é Jira em frase curta e sem outro assunto. */
const HOME_TOPIC = /\b(tv|televisao|celular|telefone|monitor|tela|mouse|teclado|microfone|whats ?app|discord|video|jogo|wi ?fi|internet|e ?mails?|computador|pc|notion|agenda|terminal|terminais|powershell|janelas?|abas?|programas?|aplicativos?)\b/;
const offJira = (match, said) => /^jira-/.test(match.intent ?? "") && (HOME_TOPIC.test(normalize(said)) || (normalize(said).split(" ").length > 9 && !/\b(fazer|hoje|trabalho)\b/.test(normalize(said)))) && !JIRA_WORDS.test(normalize(said).replace(/\b(para|a|que) fazer\b/g, " "));
/** A IA leu "tudo que eu já trabalhei" numa frase sobre arquivos e escolheu as tarefas. */
const farFetched = (match, said) => (/^jira-/.test(match.intent) && tokenize(said).length > LONG && !JIRA_WORDS.test(normalize(said))) || offJira(match, said) || noise(match, said) || (match.intent === "painel" && !SEES_PANEL.test(normalize(said)));
/** Conversa de fundo comprida, sem nenhuma palavra do comando: "além do meu próprio poder reagiu a tempo" não é status. */
const REPORTS = /^(status|today|history|branch-list|scan|checkup|workspace|profile-show|voice-status|presence)$/;
const ASKS = /\b(quer\w*|qual|quais|quant\w+|como|mostr\w+|fal[ae]|diz|ver|ve|veja|tenho|tem|lista\w*|roda\w*|abr\w+|resum\w+)\b/;
const noise = (match, said) => REPORTS.test(match.intent) && tokenize(said).length >= 9 && !JIRA_WORDS.test(normalize(said)) && !ASKS.test(normalize(said).replace(/\bnao tem\b/g, ''));

/** O que sobra de "abre o projeto X", "como está o projeto X", "é o projeto X". */
const PROJECT_QUESTION = /^((e|eh|abre|abrir|abra|mostra|mostrar|ver|entra|entrar|sobre|fala|fale|falar|detalhes|resumo|o que e|o que tem|como (esta|ta|anda)|me (fala|conta)( sobre)?|vai|ir)( (para|pra|em|sobre|o|a))?)?$/;

/**
 * Reconhece o comando na frase e executa (padrao), pergunta (confirm) ou só
 * mostra (simulação).
 *
 * @param {string} text
 * @param {{
 *   execute?: boolean,
 *   confirm?: boolean,
 *   speak?: (text: string, opts?: object) => Promise<any>,
 *   signal?: AbortSignal,
 *   cwd?: string,
 *   hasTerminal?: boolean,
 *   slowNoticeMs?: number,
 *   run?: Function,
 *   openWindow?: Function,
 *   onOutput?: (command: string, lines: string[]) => void,
 *   confirmed?: object,
 *   interpret?: typeof interpretWithAI,
 *   projects?: { name: string, path: string }[],
 *   show?: typeof showInPanel,
 *   focus?: typeof panelEmail,
 *   mail?: object,
 *   system?: typeof systemAction,
 * }} [opts] - `confirmed`: ação já aceita pela pessoa, vinda de um "confirm"
 * @returns {Promise<HandleResult>}
 */
/** Um pedido por vez. Se um deles pergunta algo, os seguintes esperam o "sim". */
/** Oito passos, oito "Abri tal coisa" seria comprido demais: só fala o que deu errado ou o que foi perguntado. */
const ASKS_INFO = /^(?:quais|qual|quant|o que|que horas|me fal|fala|diz|le |lê )/i;
const quietFor = (step, speak) => (t, o) => (ASKS_INFO.test(step) || /(?<!\p{L})não(?!\p{L})/iu.test(t) ? speak(t, o) : Promise.resolve(true));

/** "Não" a uma parte: conta também o que ficou por fazer. */
export const refusal = (match) => {
  const rest = (match?.depois ?? []).filter((s) => typeof s === "string");
  return rest.length ? `Tudo bem, não fiz isso nem o resto: ${rest.map((s) => `“${s}”`).join(" e ")}.` : "Tudo bem, não fiz nada.";
};
/** "Manda um oi pra ele", "pesquisa lá": só faz sentido se a parte anterior deu certo. */
const DEPENDS = /\b(nele|nela|dele|dela|ele|ela|la|isso)\b/;

/** @param {object} opts - `cada`: partes independentes, ditas pela pessoa; uma que falha não impede as outras */
async function runSteps(steps, opts) {
  const { confirmed: _c, ...rest } = opts;
  let result = { action: "none" };
  const failed = [];
  const say = opts.speak || speakAndWait;
  for (const [i, step] of steps.entries()) {
    if (opts.signal?.aborted) return { action: "cancelled" };
    if (opts.cada && failed.at(-1) === steps[i - 1] && failed.length && DEPENDS.test(normalize(step))) {
      failed.push(step);
      await say(`Não fiz “${step}”, porque dependia da parte anterior.`);
      continue;
    }
    // Ferramenta pedida pela IA: já é a ação, sem frase para entender de novo
    result = typeof step === "object" ? await perform(step, { ...rest, fromAI: true }) : await handleText(step, { ...rest, single: true, ...(opts.brief ? { speak: quietFor(step, opts.speak || speakAndWait) } : {}) });
    if (result.action === "confirm") return { ...result, match: { ...result.match, depois: steps.slice(i + 1), daIA: opts.fromAI, ...(opts.cada ? { cada: true } : {}), ...(opts.brief ? { curto: true } : {}) } };
    if (result.action !== "done" && opts.cada && result.action !== "cancelled") {
      failed.push(step);
      if (result.action === "unknown" || result.action === "none") await say(`Não entendi esta parte: “${step}”.`);
      continue;
    }
    if (result.action !== "done") {
      if (result.action === "unknown" || result.action === "none") await (opts.speak || speakAndWait)(`Parei nesta parte: ${step.description ?? step}.`);
      return result.action === "cancelled" ? result : { ...result, action: "error" };
    }
  }
  if (failed.length) {
    const made = steps.length - failed.length;
    if (steps.length > 1) await say(`${made ? `Fiz ${made} de ${steps.length} partes.` : "Não consegui fazer nenhuma das partes."} ${made ? `Faltou: ${failed.map((s) => `“${s}”`).join(" e ")}.` : ""}`.trim());
    return { ...result, action: "error" };
  }
  return result;
}

/** Anota o que foi falado neste pedido. */
function followed(opts) {
  const spoke = [];
  const speak = opts.speak || speakAndWait;
  return { ...opts, spoke, speak: (t, o) => { spoke.push(String(t)); return speak(t, o); } };
}

/**
 * As ferramentas que a IA pediu viram ações. Todas são conferidas antes de a
 * primeira rodar: metade de um pedido é pior que nenhum.
 * @returns {object[]|null} null se alguma não combina com o que foi dito
 */
function planTools(calls, said, { fromPhone, projects = workspaceProjects() }) {
  const findProject = (name) => findMention(`no projeto ${name}`, projects).project ?? findAnywhere(name, projects);
  try {
    return calls.map((call) => {
      const { emProjeto, ...match } = toolMatch(call, { said, fromPhone, projects, findProject });
      if (!chosenSite(match.request?.site ?? (match.request?.alvo && normalize(match.request.alvo)), said)) throw new Error(`${call.tool}: a pessoa não escolheu esse serviço`);
      if (!grounded(match.request, match.local, said)) throw new Error(`${call.tool}: a pessoa não pediu isso`);
      return emProjeto ? inProject({ ...match, said }, emProjeto) : { ...match, said };
    });
  } catch (err) {
    dim("[voz] Ferramenta recusada: " + err.message);
    return null;
  }
}

export async function handleText(text, opts = {}) {
  const { spoke, ...flow } = followed(opts);
  const result = await route(text, flow);
  // O fio da conversa: serve para "pronto, permiti" e "tenta de novo" repetirem o pedido certo
  if (!opts.single && !opts.fromAI && !opts.confirmed && result.intent && !/^(ai-answer|cancel|presence|quiet)$/.test(result.intent)) noteRequest({ texto: result.refeito ?? text, intent: result.intent, tipo: result.tipo, resposta: spoke.join(' ') });
  // Só o que a pessoa disse por inteiro: nem o "sim", nem passos, nem sugestões da IA
  if (!opts.single && !opts.fromAI && !opts.confirmed && !opts.mailRequest) watchPhrase(text, result.action);
  return result;
}

async function route(text, opts) {
  // "Blues, é dark blues": vale para mensagem, pesquisa, IA e programa. No ditado e na resposta a uma pergunta, vai como foi dito
  if (!opts.confirmed && !opts.pending && !opts.mailRequest && !dictating()) text = settle(text);
  if (opts.mailRequest) return executeIntent({ intent: "email-lixeira", argv: ["__mail__", "lixeira"], request: opts.mailRequest, description: "Pedido sobre e-mail" }, opts);
  if (opts.confirmed) {
    const { depois, daIA, curto, cada, ...accepted } = opts.confirmed;
    const result = await executeIntent(accepted, { ...opts, confirmed: accepted });
    return depois?.length && result.action === "done" ? runSteps(depois, { ...opts, fromAI: daIA, brief: curto, cada }) : result;
  }
  // "É Fellipe com dois L": corrige a pergunta em aberto em vez de virar outro assunto
  const event = opts.pending?.local?.tipo === "agenda" ? calendarCorrection(text, opts.pending.local.pedido) : null;
  if (event) return executeIntent({ ...opts.pending, local: { ...opts.pending.local, pedido: event } }, opts);
  const fixed = opts.pending?.local?.tipo === "conversa" ? chatCorrection(text, opts.pending.local.pedido) : null;
  if (fixed?.mesmo) return { action: "confirm", question: opts.pending.pergunta, match: opts.pending };
  // Corrigiu o que ia ser enviado: confere de novo antes de mandar
  if (fixed) return executeIntent({ ...opts.pending, local: { ...opts.pending.local, pedido: { ...fixed.pedido, duvida: true } } }, opts);
  if (opts.pending) text = afterNo(text) ?? text;
  if (!opts.single && !opts.fromAI && !dictating()) {
    const again = movedToPhone(text, opts.pending) ?? retryOf(text);
    if (again) return { ...(await route(again, { ...opts, pending: undefined, single: true })), refeito: again };
    if (!leavingRequest(text) && saidTurnOff(text)) return { action: "cancel", intent: "cancel" };
    const subject = opts.pending ? null : searchTalk(text);
    if (subject) return executeIntent({ intent: "web", argv: ["__web__", "pesquisar"], request: { acao: "pesquisar", ...subject }, description: "Abre ou pesquisa em um site" }, opts);
  }
  // No ditado, o que se fala é texto: não é comando nem vai para a IA
  if (dictating() && !opts.fromKeyboard) {
    const pedido = dictationRequest(text)?.acao === "parar" ? { acao: "parar" } : { acao: "digitar", texto: text, continuo: true };
    return executeIntent({ intent: "local", argv: ["__local__", "ditado"], local: { tipo: "ditado", pedido, descricao: "Ditado" }, description: "Ditado" }, opts);
  }
  const noting = opts.fromAI ? null : draftRequest(text) ?? notesRequest(text);
  if (noting) return executeIntent({ intent: "local", argv: ["__local__", "ditado"], local: { tipo: "ditado", pedido: noting, descricao: "Escreve enquanto você fala" }, description: "Escreve enquanto você fala" }, opts);
  const mixed = opts.single || opts.fromAI ? [] : splitChat(text, { fromPhone: opts.fromPhone });
  if (mixed.length) return runSteps(mixed, { ...opts, cada: true });
  // Mensagem para alguém: o texto pode ter qualquer palavra, então vem antes dos comandos. A IA não envia nada: no máximo propõe, e a pessoa confirma
  const chat = opts.fromAI && !saidMessage(text, opts.dito) ? null : chatRequest(text);
  if (chat) return executeIntent({ intent: "local", argv: ["__local__", "conversa"], local: { tipo: "conversa", pedido: { ...chat, dito: text }, descricao: "Conversa no WhatsApp ou Discord" }, description: "Conversa no WhatsApp ou Discord" }, opts);
  if (!opts.single) {
    const routine = routineRequest(text);
    const planned = routine?.acao === "rodar" && routineSteps(routine.nome);
    if (planned) {
      const say = opts.speak || speakAndWait;
      if (planned.length > 1) await say(`${routineTitle(routine.nome)}! Já estou fazendo.`, { bargeIn: false });
      // Os passos não dependem um do outro: o que falha é contado no fim, e o resto continua
      const result = await runSteps(planned, { ...opts, brief: planned.length > 1, cada: true });
      if (planned.length > 1 && result.action === "done") await say(routineEnd(planned));
      return { ...result, intent: result.intent ?? "rotina" };
    }
    const steps = splitSteps(text, { fromPhone: opts.fromPhone });
    if (steps.length) return runSteps(steps, { ...opts, cada: true });
  }

  const projectKey = getProjectConfig("jira.projectKey") || undefined;
  const speak = opts.speak || speakAndWait;
  const cfg = readRuntimeVoiceConfig();
  const mention = findMention(stripWakeWord(text), opts.projects ?? workspaceProjects());
  const fresh = newProjectRequest(text);
  if (mention.ambiguous && !fresh && pcRequest(text)?.tipo !== "pasta" && !reminderRequest(text)) {
    await speak(`Mais de um projeto combina: ${mention.ambiguous.map((p) => p.name).join(", ")}. Diga o nome completo.`);
    return { action: "done", intent: "project-ambiguous" };
  }
  const { project } = mention;
  const said = text;
  if (project) text = mention.text;
  let match = matchIntent(text, { projectKey });
  // "Agora faz o check nele": o projeto de que se falou por último
  const about = !project ? recall("projeto")?.project : undefined;
  if (about && POINTS_PROJECT.test(normalize(text))) {
    const again = matchIntent(normalize(text).replace(POINTS_PROJECT, " ").replace(/\s+/g, " ").trim(), { projectKey });
    if (ON_PROJECT.test(again.intent ?? "")) return executeIntent(inProject(again, about), opts);
  }
  if (!project && !opts.fromAI) {
    const which = await whichProject(text, match, speak, opts.projects ?? workspaceProjects());
    if (which?.asked) return { action: "done", intent: "which-project" };
    if (which) { put("projeto", { project: which.project }); return executeIntent(which, opts); }
  }
  const explained = fresh ? null : explainCommands(text);
  const extension = explained || fresh ? null : extensionRequest(text);
  const phone = explained || extension || fresh ? false : asksPhone(said);
  const closing = !explained && !extension && !project && closesPanel(said);
  const panel = closing || (!explained && !extension && !project && opensPanel(said));
  const local = explained || extension || phone || panel ? null : localRequest(said, { project, projects: opts.projects ?? workspaceProjects(), fromPhone: opts.fromPhone });
  // A IA não dita texto no computador nem mexe nas rotinas
  if (opts.fromAI && /^(ditado|rotina|jogar|saindo)$/.test(local?.tipo ?? "")) return { action: "unknown" };
  // "Coloca na minha tela agora", sem nada aberto há pouco: pergunta, em vez de não entender
  if (!opts.fromAI && !explained && !extension && !phone && !panel && !local && !project && putsSomething(said)) return { action: "confirm", question: "Coloco o painel na sua tela? Se for outra coisa, diga o nome do programa.", match: { ...matchIntent("abre o painel"), argv: [...matchIntent("abre o painel").argv, "--frente"] } };
  const site = explained || extension || phone || panel || local ? null : webRequest(said);
  const asked = explained || extension || phone || site || panel || local ? null : pcRequest(said);
  // Uma conversa comprida não desliga nem fecha tudo por palpite da IA
  if (opts.fromAI && !grounded(asked, local, opts.dito)) return { action: "unknown" };
  // "Abre o painel" e outras frases prontas ganham de um programa de nome parecido
  const pc = asked && (!/^(abrir|fechar)$/.test(asked.acao) || !match.intent || match.matchedBy !== "phrase" || asked.claro) ? asked : null;
  const mail = explained || extension || phone || site || pc || panel || local ? null : mailRequest(correctMishearing(text), { project, recent: Boolean(mailTopic()) || Number.isInteger(await (opts.focus ?? panelEmail)()) });
  if (explained) match = { intent: "explain", argv: ["__explain__", explained.speech], confidence: "high", matchedBy: "phrase", description: "Explica comandos do Jarvis" };
  else if (extension) match = { intent: extension, argv: ["__system__", extension], confidence: "high", matchedBy: "phrase", description: "Extensão do Thunderbird" };
  else if (phone) match = matchIntent("conecta meu celular");
  else if (closing) match = matchIntent("fecha o painel");
  else if (panel) {
    match = matchIntent("abre o painel");
    if (wantsInFront(said)) match = { ...match, argv: [...match.argv, "--frente"] };
    notePanel();
  }
  else if (local) match = { intent: "local", argv: ["__local__", local.tipo], local, ...(project ? { project } : {}), confidence: "high", matchedBy: "phrase", description: local.descricao };
  else if (site) match = { intent: "web", argv: ["__web__", site.acao], request: site, confidence: "high", matchedBy: "phrase", description: "Abre ou pesquisa em um site" };
  else if (pc) match = { intent: "pc", argv: ["__pc__", pc.acao], request: pc, confidence: "high", matchedBy: "phrase", description: "Abre ou controla algo no computador" };
  else if (mail) match = { intent: `email-${mail.acao}`, argv: ["__mail__", mail.acao], request: mail, confidence: "high", matchedBy: "phrase", description: "Pedido sobre e-mail" };
  else if (match.intent === "agente") match = { ...match, said: text };
  const now = Date.now();
  const recent = recall("projeto", now)?.project;
  let target = project;
  if (!mention.unknown && (!match.intent || match.matchedBy === "keyword" || match.intent === "project-readme") && !mail && !explained && !pc && !extension && !phone && !site && !panel && !local && aboutReadme(text, project, now)) {
    match = { ...matchIntent("mostra o readme"), said: text };
    target ??= recent;
  }
  if (target || match.intent) put("projeto", { project: target ?? recent, readme: match.intent === "project-readme" }, now);
  if (project && !match.intent && PROJECT_QUESTION.test(normalize(stripPoliteness(text)))) match = matchIntent("detalhes do projeto");
  // Rodar no projeto errado seria pior que não rodar
  if (mention.unknown && !pc && !site && !phone && !local && !panel && (match.intent || matchIntent(mention.rest, { projectKey }).intent)) {
    await speak(`Não achei o projeto ${mention.unknown}. Diga: meus projetos, para ver a lista.`);
    return { action: "done", intent: "project-unknown" };
  }

  // Duas regras para a mesma frase: a ordem decide, e a disputa fica anotada para a auditoria
  if (!opts.fromAI && !explained && !extension && !phone && !mention.unknown && match.intent && match.matchedBy !== "keyword") {
    const winner = local?.tipo ?? (site ? "site" : pc ? "computador" : mail ? "email" : panel ? "painel" : `comando:${match.intent}`);
    const dispute = noteCollision(said, [winner, ...rulesFor(said, { project, projects: opts.projects ?? workspaceProjects(), fromPhone: opts.fromPhone })]);
    if (dispute) dim(`[voz] Regras em disputa: ${dispute.venceu} venceu ${dispute.tambem.join(", ")}`);
  }

  // Em frase comprida, uma palavra-chave não diz nada: "tenho dois arquivos" não é Jira
  if ((match.matchedBy === "keyword" && tokenize(text).length > LONG) || offJira(match, text)) match = { intent: null };
  // "Como eu crio um projeto?" quer explicação; e uma frase pronta perdida no meio de outra é só palpite
  if (match.matchedBy === "phrase" && match.matched && /^como (eu|a gente|se)\b/.test(normalize(stripWakeWord(text)))) match = { intent: null };
  else if (match.matchedBy === "phrase" && match.matched && normalize(text).split(" ").length > Math.max(20, 5 * match.matched.split(" ").length)) match = { ...match, matchedBy: "keyword" };

  // Palavra-chave solta é palpite, não frase pronta: a IA decide, e o palpite
  // fica de reserva para quando ela não estiver disponível.
  const guessed = !match.intent || match.matchedBy === "keyword";
  if (guessed && opts.fromAI) return { action: "unknown" }; // a IA não chama a si mesma
  // Voz baixa, de longe, sem pedir nada: é outra pessoa conversando
  if (guessed && opts.far && !opts.pending && !looksLikeOrder(text)) return { action: "none" };
  if (guessed && (tokenize(text).length >= 2 || continues(text)) && isAssistantEnabled(cfg)) {
    dim("[voz] Frase fora da lista: enviando só o texto para a IA...");
    const reply = await (opts.interpret ?? interpretWithAI)(text, { projectKey, signal: opts.signal, cfg });
    if (opts.signal?.aborted) return { action: "cancelled" };
    if (reply?.answer && !opts.fromPhone && !opts.fromKeyboard && !looksLikeOrder(text) && !/\?\s*$/.test(text) && (reply.answer === NO_ACTION || reply.answer === NOT_LINKED || LOST.test(normalize(reply.answer)))) {
      dim("[voz] Parece conversa de fundo: não respondi.");
      return { action: "none", intent: "ai-answer" };
    }
    if (reply?.answer) {
      if (reply.answer !== NO_ACTION && reply.answer !== NOT_LINKED) noteTalk({ pergunta: text, assunto: reply.assunto, resposta: reply.answer });
      info("Jarvis (IA): " + reply.answer);
      if (reply.provider) dim("[voz] Respondido por: " + reply.provider);
      if (/\b(nao (tenho|posso|consigo) (acesso|um comando|como|fazer|realizar|executar|abrir|enviar|apagar)|nao e possivel)\b/.test(normalize(reply.answer))) noteFailure(text, "a IA respondeu que não dá");
      else if ((reply.answer === NO_ACTION || reply.answer === NOT_LINKED) && looksLikeOrder(text)) noteFailure(text, "não entendi");
      await speak(reply.answer, { maxChars: 1000 });
      return { action: "done", intent: "ai-answer" };
    }
    if (reply?.tools) {
      const plan = planTools(reply.tools, said, opts);
      if (plan) return runSteps(plan, { ...opts, fromAI: true, dito: said });
      if (looksLikeOrder(text)) noteFailure(text, "não entendi");
      await speak(NO_ACTION);
      return { action: "done", intent: "ai-answer" };
    }
    if (reply?.steps) {
      // "Abre o WhatsApp" sem falar do celular é aqui: a IA às vezes acrescenta
      if (!opts.fromPhone && !/\b(celular|telefone|smartphone|aparelho|android)\b/.test(normalize(said))) reply.steps = reply.steps.map((s) => s.replace(/\s+(?:l[aá] )?no (?:meu )?(?:celular|telefone)\b/i, ""));
      const invented = reply.steps.some((s) => /\bpainel\b/.test(normalize(s))) && !SEES_PANEL.test(normalize(said));
      if (!invented && reply.steps.every((s) => saidMessage(s, said) || isKnown(s, { fromPhone: opts.fromPhone }))) return runSteps(reply.steps, { ...opts, fromAI: true, dito: said });
      if (looksLikeOrder(text)) noteFailure(text, "não entendi");
      await speak(NO_ACTION);
      return { action: "done", intent: "ai-answer" };
    }
    const guess = match.intent ? match : null;
    if (reply?.match && !farFetched(reply.match, said)) match = reply.match;
    else if (reply?.match) match = { intent: null };
    else if (project && !match.intent) match = matchIntent("detalhes do projeto");
    // Sobrou só a palavra-chave: a IA falhou ou não viu pedido nenhum. Palpite não roda sozinho
    if (guess && match === guess) {
      const forMe = opts.fromPhone || opts.fromKeyboard || looksLikeOrder(text) || /\?\s*$/.test(text) || (reply?.error && tokenize(text).length <= 6);
      match = forMe ? { ...guess, palpite: true } : { intent: null };
      if (forMe) noteFailure(text, "só um palpite");
    }
    if (reply?.error) {
      dim("[voz] IA indisponível: " + reply.error);
      if (!match.intent) {
        await speak("Não tenho um comando pronto para isso, e a IA não respondeu agora.");
        return { action: "error", intent: "ai-answer" };
      }
    }
  }

  // Sem a IA (desligada, ou uma palavra só), o palpite que só mostra continua valendo; o que altera algo pergunta
  if (match.matchedBy === "keyword" && needsConfirmation({ ...match, matchedBy: "ai" })) match = { ...match, palpite: true };
  if (match.intent && target && !match.request) match = inProject(match, target);

  if (!match.intent) {
    dim("[voz] Nenhum comando reconhecido.");
    // Uma palavra solta costuma ser ruído; duas ou mais, alguém falando com ele.
    // Conversa de fundo ("vou ter que tomar outro banho"): fica quieto.
    const forMe = opts.fromPhone || opts.fromKeyboard || looksLikeOrder(text) || /\?\s*$/.test(text);
    return { action: tokenize(text).length >= 2 && forMe ? "unknown" : "none" };
  }

  // Para "e as do Caio?" fazer sentido. Vai só o nome do comando, não a frase.
  if (match.matchedBy !== "ai") rememberTurn({ jarvis: `[${match.description || match.intent}]` });
  return perform(match, opts);
}

/** Mostra o que entendeu, pergunta se for preciso e faz. */
async function perform(match, opts) {
  const speak = opts.speak || speakAndWait;
  printBox(
    chalk.bold("Intent") + "       " + match.intent + "\n" +
    chalk.bold("Comando") + "      " + (match.argv[0].startsWith("__") ? "(interno)" : "jarvis " + match.argv.join(" ")) + "\n" +
    chalk.bold("Confianca") + "    " + confidenceLabel(match.confidence) +
      (match.matchedBy ? " " + muted("(" + (match.matchedBy === "ai" ? "IA" : match.matchedBy) + ")") : "") + "\n" +
    chalk.bold("Descricao") + "    " + (match.description || "-"),
    { title: "reconhecimento", borderColor: "green" }
  );
  blank();

  if (opts.confirm) {
    const shouldRun = await confirm({
      message: "Executar este comando?",
      default: true,
    });
    if (!shouldRun) {
      dim("Nao executado.");
      await speak("Comando cancelado.");
      return { action: "cancelled", intent: match.intent };
    }
  } else if (!opts.execute) {
    dim("  (modo simulacao - use --run para executar o comando de verdade)");
    return { action: "none", intent: match.intent };
  } else if (match.palpite || needsConfirmation(opts.fromAI ? { ...match, matchedBy: "ai" } : match)) {
    const question = confirmQuestion(match);
    const hasTerminal = opts.hasTerminal ?? Boolean(process.stdin.isTTY);
    if (!hasTerminal) return { action: "confirm", intent: match.intent, match, question };
    if (!(await confirm({ message: question, default: false }))) {
      dim("Nao executado.");
      return { action: "cancelled", intent: match.intent };
    }
  }

  const result = await executeIntent(match, opts);
  // Com teclado (--ouvir) não há sessão para ouvir o "sim"
  if (result.action === "confirm" && (opts.hasTerminal ?? Boolean(process.stdin.isTTY))) {
    if (!(await confirm({ message: result.question, default: false }))) return { action: "cancelled", intent: match.intent };
    return executeIntent(result.match, opts);
  }
  return result;
}

/**
 * Mostra o que falta para usar o modo --ouvir / --wake.
 * @param {object} deps - resultado de checkVoiceDependencies()
 */
export function printMissingDependencies(deps) {
  blank();
  warn("Captura de voz nao esta pronta neste ambiente.");
  blank();

  if (!deps.recorder.ok) {
    section("Gravador de audio");
    console.log(deps.recorder.reason);
    blank();
  }

  if (!deps.whisper.ok) {
    section("whisper.cpp");
    console.log(deps.whisper.reason);
    blank();
  }

  if (!deps.model.ok) {
    section("Modelo do whisper");
    console.log(deps.model.reason);
    blank();
  }

  if (deps.recorder.ok && !deps.audioDevice && process.platform === "win32") {
    section("Dispositivo de audio (Windows)");
    console.log(
      "Nenhum microfone foi detectado automaticamente.\n" +
      "  Rode: jarvis voz --listar-microfones"
    );
    blank();
  }

  dim("Config: " + getVoiceConfigPath());
  blank();
}
