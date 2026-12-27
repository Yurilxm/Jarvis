import { dictating, dictationLeft, stopDictation, takingNotes, unwritten } from "../../pc/dictation.js";
import { micBusy } from "../mic-use.js";
import path from "node:path";
import process from "node:process";
import { startAudioStream } from "../audioCapture.js";
import { DEFAULT_WHISPER_PROMPT } from "../whisper.js";
import { WhisperServer, createTranscriber, findWhisperServer } from "../whisper-server.js";
import { readRuntimeVoiceConfig, readVoiceConfig } from "../config.js";
import { openTogetherInBackground } from "../../painel/together.js";
import { answerPanel, notifyPanel, readPanelLink } from "../../painel/link.js";
import { projectsHint } from "../../workspace/mention.js";
import { captureCommandPhrase } from "../capture.js";
import { amends, handleText, printMissingDependencies, retarget, workspaceProjects } from "../handlers.js";
import {
  openSessionTerminal,
  closeSessionTerminal,
  cleanupOldSessions,
} from "../ephemeral-terminal.js";
import { cleanupOldScripts } from "../terminal-output.js";
import { playWakeSound, speakTextControllable } from "../sound.js";
import { neuralInstalled, neuralVoice, stopNeural } from "../neural.js";
import { checkVoiceDependencies } from "../dependencies.js";
import { checkVoskDependencies } from "./dependencies.js";
import {
  readVoiceState,
  pauseVoice,
  resumeVoice,
  setVoiceActivity,
  touchVoiceActivity,
  clearVoiceActivity,
  readVoiceActivity,
  takeVoiceControl,
} from "../state.js";
import { buildGreeting } from "../greeting.js";
import { createVoskListener } from "./listener.js";
import { createMicrophone, createRecognizer } from "../supervisor.js";
import { VoiceSession } from "../session.js";
import { withSharedContext } from "../context-sync.js";
import { describeProviders, isAssistantEnabled } from "../assistant.js";
import { WakeSpotter, attachSpotter, findSpotterModel, CHECK_PROMPT, SPOTTER_PROMPT } from "../spotter.js";
import { getLastProjectPath } from "../../config/preferences.js";
import { printBox, info, warn, dim, blank, chalk, muted } from "../../ui.js";

/**
 * Mostra o que falta para usar o modo --wake (Vosk).
 * @param {object} deps - resultado de checkVoskDependencies()
 */
export function printMissingVoskDependencies(deps) {
  blank();
  warn("Wake word (Vosk) nao esta pronto neste ambiente.");
  blank();

  if (!deps.python.ok) {
    console.log(deps.python.reason);
    blank();
  }
  if (!deps.model.ok) {
    console.log(deps.model.reason);
    blank();
  }
  if (!deps.script.ok) {
    console.log("Script nao encontrado: " + deps.script.path);
    blank();
  }
}

/**
 * O startup do Windows inicia o Jarvis na home; os comandos precisam do
 * último projeto usado. Relido a cada comando, porque `jarvis use` pode mudar.
 */
function enterCurrentProject() {
  const project = getLastProjectPath();
  if (project) {
    try { process.chdir(project); } catch { /* pasta removida: fica onde está */ }
  }
  return process.cwd();
}

/**
 * Modo `jarvis voz --wake`: confere dependências, liga microfone, Vosk,
 * Whisper e TTS à VoiceSession e cuida de Ctrl+C.
 *
 * @param {{ confirm?: boolean }} [opts]
 */
export async function runVoskWakeLoop(opts = {}) {
  const other = readVoiceActivity();
  if (other && other.pid !== process.pid) {
    warn(`O Jarvis Voz já está escutando (processo ${other.pid}).`);
    dim("  Estado: jarvis voz --status   Encerrar: jarvis voz --parar");
    return;
  }

  const cfg = readVoiceConfig();
  const voskDeps = checkVoskDependencies(cfg);
  if (!voskDeps.ok) {
    printMissingVoskDependencies(voskDeps);
    process.exitCode = 1;
    return;
  }
  const whisperDeps = checkVoiceDependencies();
  if (!whisperDeps.ok) {
    printMissingDependencies(whisperDeps);
    process.exitCode = 1;
    return;
  }

  const spotterModel = cfg.wakeAssist === false ? null : findSpotterModel(whisperDeps.model.path);
  const whisperOptions = {
    whisperPath: whisperDeps.whisper.path,
    modelPath: whisperDeps.model.path,
    language: cfg.language || "pt",
    threads: cfg.whisperThreads || 4,
  };
  const serverPath = findWhisperServer(whisperDeps.whisper.path);
  let server = serverPath ? new WhisperServer({ ...whisperOptions, serverPath }) : null;
  if (server) {
    info("Carregando o modelo de voz...");
    if (!(await server.start().catch(() => false))) {
      server.stop();
      server = null;
      warn("O servidor do Whisper não subiu. As respostas vão demorar mais.");
    }
  }
  const transcribeCommand = createTranscriber(server, whisperOptions);
  const useSpotter = cfg.wakeAssist !== false && Boolean(spotterModel || server?.gpu);

  const sessionSeconds = Math.round((cfg.sessionTimeoutMs ?? 15000) / 1000);
  printBox(
    chalk.bold("Engine") + "       " + (useSpotter ? "Vosk + Whisper" : "Vosk") + " (local, sem API)\n" +
    chalk.bold("IA") + "           " + (isAssistantEnabled(cfg) ? describeProviders(cfg) + ". Só texto" : muted("desligada")) + "\n" +
    chalk.bold("Wake word") + "    jarvis\n" +
    chalk.bold("Python") + "       " + voskDeps.python.python.label + "\n" +
    chalk.bold("Modelo") + "       " + path.basename(voskDeps.model.path) + "\n" +
    chalk.bold("whisper") + "      " + path.basename(whisperDeps.model.path) + (server?.gpu ? " (placa de vídeo)" : " (processador)") + "\n" +
    chalk.bold("Microfone") + "    " + (whisperDeps.audioDevice || muted("default do sistema")) + "\n" +
    chalk.bold("Sessao") + "       " + sessionSeconds + "s sem falar encerra",
    { title: "wake word ativo", borderColor: "green" }
  );
  blank();
  info('Diga "Jarvis" para ativar. Ctrl+C para sair.');
  dim('  "Jarvis, para" interrompe a fala ou o comando em andamento. Falar por cima também corta a fala.');
  dim("  De outro terminal: jarvis voz --status | --pausar | --voltar | --cancelar | --parar");
  if (readVoiceState().paused) warn('A escuta está PAUSADA. Diga "Jarvis, volta" ou rode: jarvis voz --voltar');
  blank();

  if (!useSpotter && cfg.wakeAssist !== false) {
    warn("Sem o modelo base do Whisper a detecção de \"Jarvis\" falha bastante. Instale: jarvis voz --setup --model base, e depois --model small para manter o principal");
    blank();
  }

  if (cfg.ttsEngine === "natural" && neuralInstalled()) neuralVoice().warm();
  cleanupOldSessions();
  cleanupOldScripts();
  takeVoiceControl(); // descarta pedido feito antes de este listener existir

  const mic = createMicrophone(() => startAudioStream({
    recorderPath: whisperDeps.recorder.path,
    type: whisperDeps.recorder.type,
    audioDevice: readVoiceConfig().audioDevice || whisperDeps.audioDevice,
  }));
  const recognizer = createRecognizer(() => createVoskListener({
    pythonCmd: voskDeps.python.python.cmd,
    pythonArgs: voskDeps.python.python.args,
    scriptPath: voskDeps.script.path,
    modelPath: voskDeps.model.path,
    extraVariants: readVoiceConfig().wakeVariants ?? [],
  }));

  if (useSpotter) {
    const cliOptions = { ...whisperOptions, modelPath: spotterModel ?? whisperOptions.modelPath };
    // Só na placa de vídeo o modelo principal é rápido o bastante para isto.
    const spot = createTranscriber(server?.gpu ? server : null, cliOptions);
    attachSpotter(recognizer, new WakeSpotter({
      transcribe: (wavPath) => spot(wavPath, { prompt: SPOTTER_PROMPT, fast: true, timeoutMs: 15000 }),
      // Só a placa de vídeo dá conta de ouvir duas vezes sem atrasar
      check: server?.gpu ? (wavPath) => spot(wavPath, { prompt: CHECK_PROMPT, fast: true, timeoutMs: 15000 }) : null,
      busy: micBusy,
    }));
  }

  const session = new VoiceSession({
    mic,
    recognizer,
    capture: captureCommandPhrase,
    transcribe: (wavPath, { signal }) => transcribeCommand(wavPath, {
      signal,
      prompt: `${readVoiceConfig().whisperPrompt || DEFAULT_WHISPER_PROMPT} ${projectsHint(workspaceProjects())}`.trim(),
    }),
    handle: (text, stepOpts) => withSharedContext(() => handleText(text, {
      ...stepOpts,
      execute: !opts.confirm,
      confirm: opts.confirm,
      cwd: enterCurrentProject(),
      onOutput: (command, lines) => notifyPanel({ de: "saida", titulo: command, texto: lines.join("\n").slice(0, 4000) }),
      onCards: (itens) => notifyPanel({ de: "avisos", texto: "", itens }),
      hasTerminal: false, // o teclado é do loop; comandos interativos abrem janela
    })),
    retarget,
    amends,
    answerPanel,
    micBusy,
    dictating,
    takingNotes,
    dictationLeft,
    unwritten,
    onEnd: stopDictation, // conversa nova não começa digitando
    onWake: () => openTogetherInBackground({ cfg: readVoiceConfig() }),
    speak: speakTextControllable,
    chime: () => playWakeSound(),
    greeting: (current) => current.wakeGreeting || buildGreeting({ name: current.greetingName || null }),
    readConfig: readRuntimeVoiceConfig,
    state: {
      read: readVoiceState,
      pause: pauseVoice,
      resume: resumeVoice,
      setActivity: setVoiceActivity,
      touch: touchVoiceActivity,
      takeControl: takeVoiceControl,
    },
    window: { open: openSessionTerminal, close: closeSessionTerminal },
    log: (message) => dim("  " + message),
    onMessage: (from, text) => notifyPanel({ de: from === "user" ? "voce" : "jarvis", texto: text }),
  });

  // Primeiro Ctrl+C encerra com despedida; o segundo sai na hora.
  let interrupted = false;
  const onSignal = () => {
    if (interrupted) {
      clearVoiceActivity();
      process.exit(130);
    }
    interrupted = true;
    session.stop("sigint");
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  // Ligada pelo painel: se ele fechar, mesmo de repente, o microfone desliga junto.
  const panelWatch = process.env.JARVIS_PAINEL
    ? setInterval(() => { if (!readPanelLink()) session.stop("panel"); }, 2000)
    : null;

  try {
    const reason = await session.run();
    blank();
    if (reason === "recognizer") {
      warn("Wake word encerrado: o reconhecedor não ficou de pé. Rode: jarvis voz --diagnostico");
      process.exitCode = 1;
    } else {
      info("Wake word encerrado.");
    }
  } finally {
    clearInterval(panelWatch);
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    server?.stop();
    stopNeural();
    clearVoiceActivity();
  }
}
