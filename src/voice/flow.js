import { runVoiceSetup, runInstallStartup, runRemoveStartup } from './setup.js';
import { runListenMode } from './modes/listen.js';
import { runWakeMode } from './modes/wake.js';
import { runConfigMode, runListMicsMode } from './modes/config.js';
import { runSimulateMode } from './modes/simulate.js';
import { printBanner, printBox, success, info, error, dim, chalk, muted } from '../ui.js';
import {
  pauseVoice,
  resumeVoice,
  readVoiceState,
  readVoiceActivity,
  sendVoiceControl,
  parseDuration,
  formatRemaining,
  ACTIVITY_LABELS,
} from './state.js';
import { readVoiceConfig, updateVoiceConfig } from './config.js';
import { installNeural, neuralInstalled } from './neural.js';
import { runDiagnostics } from './diagnostics.js';

/** `jarvis voz --status`: pausa e atividade do listener. */
function printStatus() {
  const st = readVoiceState();
  const live = readVoiceActivity();
  const lines = [];
  let color = "green";

  if (!live) {
    lines.push(chalk.bold("Estado") + "     " + chalk.yellow("parado"));
    lines.push(muted("Para escutar: jarvis voz --wake"));
    color = "yellow";
  } else {
    const failed = live.status === "erro";
    if (failed) color = "red";
    lines.push(chalk.bold("Estado") + "     " + (failed ? chalk.red : chalk.green)(ACTIVITY_LABELS[live.status] || live.status));
    if (live.detail) lines.push(chalk.bold("Detalhe") + "    " + live.detail);
    lines.push(chalk.bold("Desde") + "      " + new Date(live.since).toLocaleTimeString("pt-BR"));
    lines.push(chalk.bold("Processo") + "   " + live.pid);
  }

  if (st.paused) {
    color = "yellow";
    lines.push(chalk.bold("Pausa") + "      " + chalk.yellow(st.until ? "termina em " + formatRemaining(st.until) : "sem prazo"));
    if (st.pausedAt) lines.push(chalk.bold("Pausado em") + " " + new Date(st.pausedAt).toLocaleString("pt-BR"));
    lines.push(muted("Para retomar: jarvis voz --voltar"));
  }
  printBox(lines.join("\n"), { title: "jarvis voz", borderColor: color });
}

/**
 * Fluxo do `jarvis voz`.
 *
 * Modos:
 *   jarvis voz                                → modo simulação interativo
 *   jarvis voz "frase"                        → simula a frase
 *   jarvis voz "frase" --run                  → simula e executa
 *   jarvis voz --ouvir                        → grava + transcreve + EXECUTA
 *   jarvis voz --ouvir --confirm              → grava + transcreve + pergunta
 *   jarvis voz --wake                         → escuta contínua (executa)
 *   jarvis voz --wake --confirm               → escuta contínua (pergunta)
 *   jarvis voz ajuda                          → lista intents
 *   jarvis voz --listar-microfones            → lista microfones (Windows)
 *   jarvis voz --config                       → configurar caminhos manualmente
 *   jarvis voz --setup [--model <nome>]       → baixa whisper.cpp + modelo
 *   jarvis voz --instalar-startup             → instala wake word no boot (Windows)
 *   jarvis voz --remover-startup              → remove do boot
 *   jarvis voz --pausar [30m] / --voltar      → pausa e retoma a escuta
 *   jarvis voz --status                       → o que o listener está fazendo
 *   jarvis voz --cancelar                     → interrompe a fala/comando atual
 *   jarvis voz --parar                        → encerra o listener
 *   jarvis voz --diagnostico                  → confere cada peça da voz
 *
 * @param {string} [initialText]
 * @param {{
 *   run?: boolean,
 *   listen?: boolean,
 *   listMics?: boolean,
 *   config?: boolean,
 *   setup?: boolean,
 *   wake?: boolean,
 *   confirm?: boolean,
 *   model?: string,
 *   installStartup?: boolean,
 *   removeStartup?: boolean,
 * }} [opts]
 */
/** jarvis voz --voz-natural */
async function setupNaturalVoice() {
  const cfg = readVoiceConfig();
  try {
    if (!neuralInstalled()) {
      info('Baixando a voz natural (cerca de 400 MB). Leva alguns minutos.');
      await installNeural(cfg.piperPythonCmd ? { cmd: cfg.piperPythonCmd, args: cfg.piperPythonArgs ?? [] } : process.platform === 'win32' ? { cmd: 'py', args: ['-3'] } : {});
    }
    updateVoiceConfig({ ttsEngine: 'natural' });
    success('Voz natural pronta. Escolha entre as 10 vozes no painel, em Ajustes.');
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}

export async function runVoice(initialText, opts = {}) {
  printBanner();

  if (opts.naturalVoice) return setupNaturalVoice();

  // Pausa / retomada / status do listener
  if (opts.voicePause !== undefined) {
    const raw = opts.voicePause;
    let until = null;
    if (raw && raw !== true) {
      const ms = parseDuration(raw);
      if (!ms) {
        error("Duracao invalida: " + raw + ". Use 30m, 2h, 45s ou 3d.");
        return;
      }
      until = Date.now() + ms;
    }
    const res = pauseVoice({ until });
    if (!res.ok) {
      error("Falha ao pausar: " + res.reason);
      return;
    }
    const txt = until ? "por " + formatRemaining(until) : "indefinidamente";
    success("Jarvis Voz pausado " + txt + ".");
    dim("  Para retomar: jarvis voz --voltar");
    return;
  }

  if (opts.voiceResume) {
    const res = resumeVoice();
    if (!res.ok) {
      error("Falha ao retomar: " + res.reason);
      return;
    }
    if (res.wasPaused) {
      success("Jarvis Voz retomado.");
    } else {
      info("Jarvis Voz nao estava pausado.");
    }
    return;
  }

  if (opts.voiceStatus) {
    printStatus();
    return;
  }

  if (opts.voiceControl) {
    if (!readVoiceActivity()) {
      info("Nenhum Jarvis Voz em execução.");
      return;
    }
    sendVoiceControl(opts.voiceControl);
    success(opts.voiceControl === "stop" ? "Pedido de encerramento enviado." : "Pedido de cancelamento enviado.");
    return;
  }

  if (opts.diagnostics) {
    runDiagnostics();
    return;
  }

  // Startup (instalar / remover) — não depende do resto
  if (opts.installStartup) {
    runInstallStartup();
    return;
  }
  if (opts.removeStartup) {
    runRemoveStartup();
    return;
  }

  // Setup (baixar whisper + modelo)
  if (opts.setup) {
    await runVoiceSetup({
      model: opts.model,
      engine: opts.engine,
      voskModel: opts.voskModel,
      gpu: opts.gpu,
    });
    return;
  }

  // Wake word (contínuo)
  if (opts.wake) {
    await runWakeMode({ confirm: opts.confirm });
    return;
  }

  // Listar microfones
  if (opts.listMics) {
    runListMicsMode();
    return;
  }

  // Config manual
  if (opts.config) {
    await runConfigMode();
    return;
  }

  // Push-to-talk (uma captura)
  if (opts.listen) {
    await runListenMode({ confirm: opts.confirm });
    return;
  }

  // Simulação (frase digitada)
  await runSimulateMode(initialText, {
    run: opts.run,
    confirm: opts.confirm,
  });
}