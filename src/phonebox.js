import { readVoiceConfig } from './voice/config.js';
import { buildCompanionSummary } from './companion.js';

/**
 * Envio para o PhoneBox (github.com/ersinkoc/phonebox), que mostra um painel
 * no celular. O agente dele roda neste computador; é ele quem fala com o
 * telefone, por Wi-Fi ou Tailscale.
 *
 * Mão única: o Jarvis envia contagens e avisos curtos, e não recebe comandos.
 * Desligado até a pessoa rodar `jarvis celular ligar`.
 */
export const PHONEBOX_URL = 'http://127.0.0.1:8765';
const TIMEOUT_MS = 2500;
const SUMMARY_TTL_S = 15 * 60; // painel fechado: o número some, em vez de ficar velho

export const isPhoneboxEnabled = (cfg = readVoiceConfig()) => cfg.phonebox === true;

async function post(route, body, { send = fetch } = {}) {
  const res = await send(PHONEBOX_URL + route, {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`O PhoneBox respondeu ${res.status}.`);
}

/** Valores para widgets "Pushed value", com chaves jarvis-emails, jarvis-tarefas e jarvis-atencao. */
export function summaryPushes(summary) {
  const item = (key, title, value, extra = {}) => ({ key, body: { title, value, ttl: SUMMARY_TTL_S, ...extra } });
  return [
    ...(summary.email ? [item('jarvis-emails', 'E-mails importantes', summary.email.importantes, { sub: `${summary.email.naoLidos} não lidos` })] : []),
    ...(summary.tarefas ? [item('jarvis-tarefas', 'Tarefas ativas', summary.tarefas.ativas)] : []),
    ...(summary.hoje ? [item('jarvis-atencao', 'Pontos de atenção', summary.hoje.atencao, { level: summary.hoje.atencao ? 'warn' : 'ok' })] : []),
  ];
}

/** @param {{ email?: object|null, jira?: object|null, hoje?: object|null }} cards */
export async function pushSummary(cards, deps) {
  for (const { key, body } of summaryPushes(buildCompanionSummary(cards))) await post(`/api/push/${key}`, body, deps);
}

/** Aviso genérico: o celular pode estar bloqueado ou à vista de outros. */
export const pushMailAlert = (count, deps) => post('/api/notify', {
  title: 'Jarvis', text: count === 1 ? 'Chegou 1 e-mail importante.' : `Chegaram ${count} e-mails importantes.`, level: 'warn', vibrate: true,
}, deps);

export const pushTest = (deps) => post('/api/notify', { title: 'Jarvis', text: 'Teste de aviso. Está funcionando.', level: 'ok' }, deps);
