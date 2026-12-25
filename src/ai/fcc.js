import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

/**
 * Free Claude Code (`fcc-server`): proxy local que repassa a NVIDIA NIM,
 * Gemini e OpenRouter. O Jarvis só consulta o estado dele e, a pedido, inicia
 * ou encerra o que ele mesmo iniciou. Nunca lê nem altera ~/.fcc.
 */

export const FCC_URL = 'http://127.0.0.1:8082';
const PREFIX = 'claude-3-freecc-no-thinking/';

/**
 * Modelos rápidos o bastante para voz, em ordem. O padrão do proxy costuma ser
 * um modelo enorme, bom para código e lento demais para conversa.
 */
export const FAST_MODELS = [
  `${PREFIX}gemini/models/gemini-3.1-flash-lite`, // 9 de 10 no ensaio de frases, 2,5 s; o seguinte fez 6 de 10
  `${PREFIX}open_router/nvidia/nemotron-3.5-lightning:free`,
  `${PREFIX}nvidia_nim/nvidia/nemotron-3.5-lightning-30b-a3b`,
];

/** Para textos longos (código inteiro), do que respondeu melhor ao mais lento. Medido em dez/2026. */
export const DEEP_MODELS = [
  `${PREFIX}open_router/nvidia/nemotron-3.5-super-vl:free`,
  `${PREFIX}gemini/models/gemini-2.5-flash`,
  `${PREFIX}open_router/nvidia/nemotron-3.5-lightning:free`,
  `${PREFIX}open_router/z-ai/glm-5.3:free`,
];

/** @param {string[]} ids @returns {string[]} os rápidos que o servidor oferece */
export const pickFastModels = (ids) => FAST_MODELS.filter((m) => ids.includes(m));

async function getJson(url, timeoutMs = 2500) {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * @param {string} [base]
 * @returns {Promise<{ online: boolean, isFcc?: boolean, model?: string, host?: string, open?: boolean, providers?: Record<string, string> }>}
 * `open`: escuta fora deste computador e aceita pedidos sem senha
 */
export async function fccStatus(base = FCC_URL) {
  let root;
  try {
    root = await getJson(base + '/');
  } catch {
    return { online: false };
  }
  const admin = await getJson(base + '/admin/api/status').catch(() => null);
  if (!admin?.startup) return { online: true, isFcc: false };
  const noPassword = await getJson(base + '/v1/models').then(() => true, () => false);
  return {
    online: true, isFcc: true, model: root.model, host: admin.host, providers: admin.startup.providers ?? {},
    open: noPassword && !['127.0.0.1', 'localhost', '::1'].includes(admin.host),
  };
}

/** O local configurado é o fcc-server padrão? Só esse o Jarvis sabe iniciar. */
export const usesFcc = (env = process.env) => /^http:\/\/(127\.0\.0\.1|localhost):8082(\/|$)/.test(env.JARVIS_AI_BASE_URL ?? '');

/** O que o Jarvis sabe sobre a parada, só pelos próprios registros. */
export function describeStop() {
  let state;
  try {
    state = JSON.parse(fs.readFileSync(pidFile(), 'utf-8'));
  } catch {
    return 'Ele não foi iniciado pelo Jarvis: foi fechado, ou o computador reiniciou, e ninguém o abriu de novo.';
  }
  const since = state.em ? ` em ${new Date(state.em).toLocaleString('pt-BR')}` : '';
  return `O Jarvis o iniciou${since}, mas ele não está mais respondendo. Registro: ${fccLogPath()}`;
}

// ─── Processo ─────────────────────────────────────────────────────────

const pidFile = () => dataPath('fcc-server.json');
export const fccLogPath = () => dataPath('fcc-server.log');

function ownPid() {
  try {
    const { pid } = JSON.parse(fs.readFileSync(pidFile(), 'utf-8'));
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

const PROVIDERS_WAIT_MS = 10000; // um provedor lento não invalida os outros

/** Inicia em segundo plano e espera responder. @returns {Promise<'ja-estava'|'iniciado'>} */
export async function startFcc({ run = spawn, status = fccStatus, waitMs = 40000 } = {}) {
  if ((await status()).online) return 'ja-estava';
  fs.mkdirSync(path.dirname(fccLogPath()), { recursive: true });
  const log = fs.openSync(fccLogPath(), 'w');
  let failure = null;
  const child = run('fcc-server', ['--auto-started'], { detached: true, windowsHide: true, stdio: ['ignore', log, log], env: { ...process.env, FCC_OPEN_BROWSER: 'false' } }); // sem isso, ele abre a página de administração a cada início
  fs.closeSync(log);
  child.once('error', (err) => { failure = err.code === 'ENOENT' ? 'O fcc-server não está instalado ou não está no PATH.' : err.message; });
  child.once('exit', () => { failure ??= `O fcc-server encerrou ao iniciar. Veja ${fccLogPath()}`; });
  const limit = Date.now() + waitMs;
  let since = null;
  while (Date.now() < limit && !failure) {
    const now = await status();
    // Responde antes de carregar os provedores; pedido nessa hora falharia
    if (now.online) since ??= Date.now();
    const loading = Object.values(now.providers ?? {}).includes('starting');
    if (now.online && (!loading || Date.now() - since > PROVIDERS_WAIT_MS)) {
      fs.writeFileSync(pidFile(), JSON.stringify({ pid: child.pid, em: Date.now() }), 'utf-8');
      child.unref();
      return 'iniciado';
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!failure) {
    child.kill();
    throw new Error(`O fcc-server não respondeu a tempo. Veja ${fccLogPath()}`);
  }
  throw new Error(failure);
}

/** Só encerra o servidor que o Jarvis iniciou. */
export async function stopFcc({ status = fccStatus } = {}) {
  const pid = ownPid();
  const isFcc = (await status()).isFcc; // o PID pode ter sido reaproveitado depois que o servidor caiu
  if (!pid || !isFcc) return false;
  if (process.platform === 'win32') {
    await new Promise((resolve) => spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).once('exit', resolve).once('error', resolve));
  } else process.kill(pid, 'SIGTERM');
  fs.rmSync(pidFile(), { force: true });
  return true;
}
