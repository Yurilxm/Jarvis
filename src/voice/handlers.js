import fs from "node:fs";
import path from "node:path";
import { confirm } from "@inquirer/prompts";
import { matchIntent, tokenize } from "./intentMatcher.js";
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
import { openUrl } from "./open-url.js";
import { interpretWithAI, isAssistantEnabled, needsConfirmation, rememberTurn } from "./assistant.js";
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
 *   action: "none"|"unknown"|"cancel"|"pause"|"done"|"error"|"cancelled"|"confirm",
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
  const ok = await open(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
  await speak(ok ? "Abri a pesquisa no navegador." : "Não consegui abrir o navegador.");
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
    cwd = process.cwd(),
    hasTerminal = Boolean(process.stdin.isTTY),
    run = runJarvisCommand,
    openWindow = openInWindow,
    open = openUrl,
    copy = copyToClipboard,
  } = opts;
  const cfg = readRuntimeVoiceConfig();
  const outputMode = cfg.voiceOutputMode || "same-terminal";
  const command = "jarvis " + argv.join(" ");

  if (argv[0] === "__cancel__") return { action: "cancel", intent };
  if (argv[0] === "__pause__") return { action: "pause", intent };
  if (argv[0] === "__search__") return { action: await searchWeb(argv[1], speak, open), intent };
  if (argv[0] === "__copy_last__") return { action: await copyLast(speak, copy), intent };
  if (argv[0] === "__presence__") {
    await speak("Estou aqui. Pode falar.");
    return { action: "done", intent };
  }
  if (argv[0] === "help") {
    const { printCatalogBoxes } = await import("../commands/menu.js");
    printCatalogBoxes();
    await speak("Posso ver o status, listar tarefas e PRs, revisar código, gerar relatórios e mais. A lista completa está na tela.");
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
    : setTimeout(() => { notice = Promise.resolve(speak("Tá rodando, um instante.")).catch(() => {}); }, opts.slowNoticeMs ?? SLOW_NOTICE_MS);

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
  opts.onOutput?.(command, result.lines);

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
 * }} [opts] - `confirmed`: ação já aceita pela pessoa, vinda de um "confirm"
 * @returns {Promise<HandleResult>}
 */
export async function handleText(text, opts = {}) {
  if (opts.confirmed) return executeIntent(opts.confirmed, opts);

  const projectKey = getProjectConfig("jira.projectKey") || undefined;
  const speak = opts.speak || speakAndWait;
  const cfg = readRuntimeVoiceConfig();
  let match = matchIntent(text, { projectKey });

  // Palavra-chave solta é palpite, não frase pronta: a IA decide, e o palpite
  // fica de reserva para quando ela não estiver disponível.
  const guessed = !match.intent || match.matchedBy === "keyword";
  if (guessed && tokenize(text).length >= 2 && isAssistantEnabled(cfg)) {
    dim("[voz] Frase fora da lista: enviando só o texto para a IA...");
    const reply = await (opts.interpret ?? interpretWithAI)(text, { projectKey, signal: opts.signal, cfg });
    if (opts.signal?.aborted) return { action: "cancelled" };
    if (reply?.answer) {
      info("Jarvis (IA): " + reply.answer);
      if (reply.provider) dim("[voz] Respondido por: " + reply.provider);
      await speak(reply.answer, { maxChars: 1000 });
      return { action: "done", intent: "ai-answer" };
    }
    if (reply?.match) match = reply.match;
    if (reply?.error) {
      dim("[voz] IA indisponível: " + reply.error);
      if (!match.intent) {
        await speak("Não tenho um comando pronto para isso, e a IA não respondeu agora.");
        return { action: "error", intent: "ai-answer" };
      }
    }
  }

  if (!match.intent) {
    dim("[voz] Nenhum comando reconhecido.");
    // Uma palavra solta costuma ser ruído; duas ou mais, alguém falando com ele.
    return { action: tokenize(text).length >= 2 ? "unknown" : "none" };
  }

  // Para "e as do Caio?" fazer sentido. Vai só o nome do comando, não a frase.
  if (match.matchedBy !== "ai") rememberTurn({ jarvis: `[${match.description || match.intent}]` });

  printBox(
    chalk.bold("Intent") + "       " + match.intent + "\n" +
    chalk.bold("Comando") + "      jarvis " + match.argv.join(" ") + "\n" +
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
  } else if (needsConfirmation(match)) {
    const what = (match.description || match.argv.join(" ")).replace(/\s*\(.*\)\s*$/, "") + (match.arg ? `, ${match.arg}` : "");
    const question = `Entendi: ${what}. Posso fazer?`;
    const hasTerminal = opts.hasTerminal ?? Boolean(process.stdin.isTTY);
    if (!hasTerminal) return { action: "confirm", intent: match.intent, match, question };
    if (!(await confirm({ message: question, default: false }))) {
      dim("Nao executado.");
      return { action: "cancelled", intent: match.intent };
    }
  }

  return executeIntent(match, opts);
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
