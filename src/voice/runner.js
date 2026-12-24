import { spawn } from "node:child_process";
import { CLI_PATH } from "./terminal-output.js";

const MAX_OUTPUT_CHARS = 400000;
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

/** Encerra o processo e os filhos dele (git, npm...). */
function killTree(child) {
  if (process.platform === "win32" && child.pid) {
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    killer.on("error", () => { try { child.kill(); } catch { /* ignore */ } });
    return;
  }
  try { child.kill("SIGTERM"); } catch { /* já encerrou */ }
}

/**
 * Executa um comando do Jarvis em um processo filho.
 *
 * Por que não chamar as funções direto: vários comandos encerram o processo
 * (`process.exit`) quando falta configuração, abrem prompts ou bloqueiam com
 * execSync. No mesmo processo, qualquer um deles derrubava ou congelava a
 * escuta. No filho dá para cancelar, limitar o tempo e capturar os erros.
 *
 * @param {string[]} argv - ex.: ["jira", "list"]
 * @param {{
 *   cwd?: string,
 *   signal?: AbortSignal,
 *   timeoutMs?: number,
 *   interactive?: boolean,
 *   onLine?: (line: string) => void,
 *   cliPath?: string,
 * }} [opts] - `interactive` herda o terminal (prompts funcionam; nada é capturado)
 * @returns {Promise<{ code: number|null, lines: string[], cancelled: boolean, timedOut: boolean, error: Error|null }>}
 */
export function runJarvisCommand(argv, opts = {}) {
  const { cwd = process.cwd(), signal, timeoutMs = DEFAULT_TIMEOUT_MS, interactive = false, onLine } = opts;

  return new Promise((resolve) => {
    const lines = [];
    let size = 0;
    let cancelled = false;
    let timedOut = false;
    let settled = false;
    let timer = null;

    if (signal?.aborted) {
      return resolve({ code: null, lines, cancelled: true, timedOut, error: null });
    }

    const child = spawn(process.execPath, [opts.cliPath || CLI_PATH, ...argv], {
      cwd,
      windowsHide: !interactive,
      stdio: interactive ? "inherit" : ["ignore", "pipe", "pipe"],
      env: interactive
        ? process.env
        : { ...process.env, JARVIS_VOZ: "1", NO_COLOR: "1", FORCE_COLOR: "0", TERM: "xterm-256color" },
    });

    const addLine = (raw) => {
      const line = raw.replace(/\r$/, "");
      if (!line.trim() || size > MAX_OUTPUT_CHARS) return;
      size += line.length;
      lines.push(line);
      onLine?.(line);
    };
    const flushers = [];
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      stream.setEncoding("utf-8");
      let buffer = "";
      stream.on("data", (chunk) => {
        buffer += chunk;
        const parts = buffer.split("\n");
        buffer = parts.pop();
        parts.forEach(addLine);
      });
      flushers.push(() => { if (buffer) addLine(buffer); });
    }

    const onAbort = () => { cancelled = true; killTree(child); };
    const finish = (code, error = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      flushers.forEach((flush) => flush());
      resolve({ code, lines, cancelled, timedOut, error });
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    if (!interactive) {
      timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    }
    child.on("error", (err) => finish(null, err));
    child.on("close", (code) => finish(code));
  });
}
