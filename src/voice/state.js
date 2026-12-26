import fs from "node:fs";
import path from "node:path";
import { dataPath } from "../config/paths.js";

/**
 * Estado compartilhado entre o listener (`jarvis voz --wake`) e outros
 * terminais, em três arquivos dentro de ~/.jarvis-dev:
 *   voice-state.json    pausa (com ou sem prazo)
 *   voice-live.json     o que o listener está fazendo agora
 *   voice-control.json  pedido pontual (cancelar / encerrar)
 */
const statePath = () => dataPath("voice-state.json");
const livePath = () => dataPath("voice-live.json");
const controlPath = () => dataPath("voice-control.json");

const ACTIVE = Object.freeze({ paused: false, until: null, pausedAt: null });
const CONTROL_TTL_MS = 10000;
const LIVE_TTL_MS = 30000;

/** Atividades do listener e como aparecem na tela. */
export const ACTIVITY_LABELS = {
  iniciando: "iniciando",
  aguardando: 'aguardando "Jarvis"',
  escutando: "escutando você",
  transcrevendo: "transcrevendo a fala",
  processando: "processando o comando",
  falando: "falando",
  pausado: "pausado",
  erro: "erro",
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

/** Grava via arquivo temporário para o leitor nunca ver JSON pela metade. */
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
  try {
    fs.renameSync(tmp, file);
  } catch {
    // No Windows o rename falha se outro processo estiver lendo o arquivo.
    fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf-8");
    fs.rmSync(tmp, { force: true });
  }
}

// ─── Pausa ────────────────────────────────────────────────────────────

/**
 * Le o estado atual. Se o arquivo nao existir ou estiver corrompido, ou se o
 * prazo da pausa ja passou, retorna "ativo".
 *
 * @returns {{ paused: boolean, until: number|null, pausedAt: number|null }}
 */
export function readVoiceState() {
  const raw = readJson(statePath());
  if (!raw || !raw.paused) return { ...ACTIVE };

  const until = typeof raw.until === "number" ? raw.until : null;
  const pausedAt = typeof raw.pausedAt === "number" ? raw.pausedAt : null;

  if (until && Date.now() > until) {
    fs.rmSync(statePath(), { force: true });
    return { ...ACTIVE };
  }
  return { paused: true, until, pausedAt };
}

/**
 * Escreve o estado pausado.
 * @param {{ until?: number|null }} [opts] - timestamp de termino, ou null pra indefinido
 * @returns {{ ok: boolean, until: number|null, reason?: string }}
 */
export function pauseVoice(opts = {}) {
  const until = typeof opts.until === "number" ? opts.until : null;
  try {
    writeJson(statePath(), { paused: true, until, pausedAt: Date.now() });
    return { ok: true, until };
  } catch (err) {
    return { ok: false, until: null, reason: err.message };
  }
}

/**
 * Remove o estado pausado (retoma).
 * @returns {{ ok: boolean, wasPaused: boolean, reason?: string }}
 */
export function resumeVoice() {
  const wasPaused = readVoiceState().paused;
  try {
    fs.rmSync(statePath(), { force: true });
    return { ok: true, wasPaused };
  } catch (err) {
    return { ok: false, wasPaused, reason: err.message };
  }
}

// ─── Atividade ao vivo ────────────────────────────────────────────────

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

/**
 * Publica o que o listener esta fazendo. Nunca lanca: falhar em gravar o
 * status nao pode derrubar a escuta.
 *
 * @param {keyof typeof ACTIVITY_LABELS} status
 * @param {string} [detail] - comando ou motivo do erro (nunca a transcricao)
 */
export function setVoiceActivity(status, detail = "") {
  try {
    writeJson(livePath(), { pid: process.pid, status, detail, since: Date.now() });
  } catch {
    // disco cheio ou sem permissao: segue sem status
  }
}

/** Sinal de vida periodico, para distinguir listener ativo de arquivo velho. */
export function touchVoiceActivity() {
  try {
    const now = new Date();
    fs.utimesSync(livePath(), now, now);
  } catch {
    // sem arquivo: o proximo setVoiceActivity recria
  }
}

/** Remove o status ao encerrar (so se for deste processo). */
export function clearVoiceActivity() {
  if (readJson(livePath())?.pid !== process.pid) return;
  try { fs.rmSync(livePath(), { force: true }); } catch { /* ignore */ }
}

/**
 * Atividade do listener em execucao, ou null se nenhum estiver rodando.
 * @returns {{ pid: number, status: string, detail: string, since: number }|null}
 */
export function readVoiceActivity() {
  const live = readJson(livePath());
  if (!live || !isProcessAlive(live.pid)) return null;
  // O Windows reaproveita PIDs: sem sinal de vida recente, o processo e outro.
  return Date.now() - fs.statSync(livePath()).mtimeMs < LIVE_TTL_MS ? live : null;
}

/** A escuta terminou de propósito (apagou o arquivo) ou travou com ele no lugar? */
export const voiceLeftBehind = () => Boolean(readJson(livePath()));

// ─── Controle remoto ──────────────────────────────────────────────────

/**
 * Pede algo ao listener em execucao.
 * @param {"cancel"|"stop"} command
 */
export function sendVoiceControl(command, extra = {}) {
  writeJson(controlPath(), { ...extra, command, at: Date.now() });
}

/**
 * Consome o pedido pendente, se houver. Pedidos antigos sao descartados.
 * @returns {"cancel"|"stop"|{ ask: string }|null} `ask`: conjunto clicado no painel, para fazer e ouvir a resposta
 */
export function takeVoiceControl() {
  if (!fs.existsSync(controlPath())) return null;
  const raw = readJson(controlPath());
  try { fs.rmSync(controlPath(), { force: true }); } catch { /* ignore */ }
  if (!raw || Date.now() - raw.at > CONTROL_TTL_MS) return null;
  if (raw.command === "ask" && typeof raw.text === "string") return { ask: raw.text.slice(0, 100) };
  return raw.command === "cancel" || raw.command === "stop" ? raw.command : null;
}

// ─── Duracoes ─────────────────────────────────────────────────────────

/**
 * Converte string tipo "30m", "2h", "45s", "3d" em milissegundos.
 * Retorna null se invalido.
 *
 * @param {string} str
 * @returns {number|null}
 */
export function parseDuration(str) {
  if (!str || typeof str !== "string") return null;
  const m = str.trim().match(/^(\d+)\s*(s|m|h|d)$/i);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const mult = { s: 1000, m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 }[unit];
  return n * mult;
}

const WORD_NUMS = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
  treze: 13, catorze: 14, quatorze: 14, quinze: 15,
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50,
  sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
};

/**
 * Interpreta duracao natural em PT-BR a partir de uma frase.
 * Ex: "pausa por 30 minutos" -> 1800000
 *     "pausa por uma hora"  -> 3600000
 *     "pausa por meia hora" -> 1800000
 *     "pausa"               -> null (indefinido)
 *
 * @param {string} text
 * @returns {number|null} ms, ou null se nao houver duracao
 */
export function parseVoicePauseDuration(text) {
  if (!text) return null;
  const norm = String(text).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  // Troca numeros por extenso por digitos ("vinte e cinco" -> "25")
  const words = norm.split(/[^a-z0-9]+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const n = WORD_NUMS[words[i]];
    if (n == null) { out.push(words[i]); continue; }
    const unit = words[i + 1] === "e" ? WORD_NUMS[words[i + 2]] : undefined;
    if (n >= 20 && unit && unit < 10) { out.push(String(n + unit)); i += 2; }
    else out.push(String(n));
  }
  const text_ = out.join(" ");

  const hours = text_.match(/(\d+)\s*(?:h|horas?)\b/);
  const minutes = text_.match(/(\d+)\s*(?:min|minutos?|m)\b/);
  const andHalf = /horas?\s+e\s+meia/.test(text_);
  if (!hours && !andHalf && /meia\s+hora/.test(text_)) return 30 * 60 * 1000;
  if (!hours && !minutes && !andHalf) return null;

  const total = (hours ? Number(hours[1]) : andHalf ? 1 : 0) * 60
    + (minutes ? Number(minutes[1]) : 0)
    + (andHalf ? 30 : 0);
  return total > 0 ? total * 60 * 1000 : null;
}

/**
 * Tempo restante ate um timestamp, tipo "23min", "1h45" ou "2d3h".
 *
 * @param {number} until
 * @returns {string}
 */
export function formatRemaining(until) {
  const sec = Math.floor(Math.max(0, until - Date.now()) / 1000);
  if (sec < 60) return sec + "s";
  const min = Math.floor(sec / 60);
  if (min < 60) return min + "min";
  const h = Math.floor(min / 60);
  if (h >= 24) {
    const restH = h % 24;
    return Math.floor(h / 24) + "d" + (restH > 0 ? restH + "h" : "");
  }
  const restMin = min % 60;
  return restMin > 0 ? h + "h" + String(restMin).padStart(2, "0") : h + "h";
}

/**
 * Duracao por extenso, para falar: "1 hora e 30 minutos".
 * @param {number} ms
 * @returns {string}
 */
export function spokenDuration(ms) {
  const min = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(min / 60);
  const parts = [];
  if (h > 0) parts.push(h === 1 ? "1 hora" : `${h} horas`);
  if (min % 60 > 0) parts.push(min % 60 === 1 ? "1 minuto" : `${min % 60} minutos`);
  return parts.join(" e ");
}
