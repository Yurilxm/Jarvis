import { GEMINI_API_KEY, GEMINI_MODEL } from '../config/env.js';
import { FAST_MODELS, usesFcc } from '../ai/fcc.js';
import { generateWithGeminiParts } from '../ai/gemini.js';
import { generateWithLocal, getLocalAIConfig } from '../ai/local.js';
import { noteAnswer, notePause } from '../ai/status.js';

/** Responde em cerca de 1 s e tem cota própria. O modelo configurado fica de reserva. */
const FAST_MODEL = 'gemini-flash-lite-latest';
const GEMINI_TIMEOUT_MS = 6000;
const LOCAL_TIMEOUT_MS = 10000;
const PAUSE_QUOTA_MS = 10 * 60 * 1000;
const PAUSE_DOWN_MS = 60 * 1000;
const HEDGE_MS = 3500; // sem resposta até aqui, chama o próximo ao mesmo tempo

const paused = new Map();

/**
 * Provedores da voz, na ordem de uso: os modelos rápidos do servidor local (se
 * configurado) e, só se todos falharem, o Gemini direto. `aiProviders` no voice.json muda a ordem ou tira
 * um deles, por exemplo ["local"] para nunca usar o Gemini.
 *
 * @param {{ aiProviders?: string[], aiModel?: string }} cfg
 * @returns {{ id: string, label: string, modelo: string, local: boolean, generate: (prompt: string, opts: { schema: object, signal?: AbortSignal }) => Promise<string> }[]}
 */
export function listProviders(cfg = {}) {
  let local = null;
  try {
    local = getLocalAIConfig();
  } catch { /* endereço inválido: "jarvis ia" mostra o motivo */ }

  const available = {
    // Um provedor por modelo: a cota de um acaba e o próximo assume
    local: local ? [...new Set([local.model, ...(usesFcc() ? FAST_MODELS : [])])].filter((m) => m || !usesFcc()).map((model, i) => ({
      id: i ? `local:${model}` : 'local',
      modelo: model,
      local: true,
      label: `servidor local (${model.split('/').pop() || 'modelo rápido'})`,
      generate: (prompt, { signal }) => generateWithLocal(prompt, { config: { ...local, model }, json: true, signal, timeoutMs: LOCAL_TIMEOUT_MS }),
    })) : [],
    gemini: GEMINI_API_KEY ? [...new Set([cfg.aiModel || FAST_MODEL, GEMINI_MODEL])].map((model) => ({
      id: `gemini:${model}`,
      modelo: model,
      local: false,
      label: `Gemini (${model})`,
      generate: (prompt, { schema, signal }) => generateWithGeminiParts([{ text: prompt }], {
        model,
        signal,
        timeoutMs: GEMINI_TIMEOUT_MS,
        retries: 1,
        generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0 },
      }),
    })) : [],
  };
  const order = Array.isArray(cfg.aiProviders) ? cfg.aiProviders : ['local', 'gemini'];
  return order.flatMap((name) => (Object.hasOwn(available, name) ? available[name] : []));
}

/**
 * Tenta cada provedor até um responder, chamando o próximo se um demorar. Quem falha descansa um pouco, para
 * uma queda ou cota esgotada não atrasar todas as frases seguintes.
 *
 * @returns {Promise<{ text: string, provider: string }>}
 */
export async function askProviders(providers, prompt, { schema, signal, now = Date.now, hedgeMs = HEDGE_MS } = {}) {
  let lastError = Object.assign(new Error('nenhum provedor de IA disponível agora'), { quota: false });
  const queue = providers.filter((p) => {
    const pause = paused.get(p.id);
    if (!pause || now() >= pause.until) return true;
    lastError = pause.error;
    return false;
  });
  const rest = (provider, error, quota) => {
    lastError = Object.assign(new Error(error.message), { quota });
    const until = now() + (quota ? PAUSE_QUOTA_MS : PAUSE_DOWN_MS);
    paused.set(provider.id, { until, error: lastError });
    notePause(provider.id, until, quota);
  };
  const running = new Map(); // provedor → { answer, stop }
  try {
    while (queue.length || running.size) {
      if (queue.length) {
        const provider = queue.shift();
        const stop = new AbortController();
        const answer = Promise.resolve().then(() => provider.generate(prompt, { schema, signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal }))
          .then((text) => ({ provider, text }), (err) => ({ provider, err }));
        running.set(provider, { answer, stop });
      }
      let timer;
      const slow = queue.length ? [new Promise((r) => { timer = setTimeout(r, hedgeMs, null); })] : [];
      const first = await Promise.race([...[...running.values()].map((r) => r.answer), ...slow]);
      clearTimeout(timer);
      if (signal?.aborted) throw Object.assign(new Error('Cancelado.'), { quota: false });
      if (!first) continue; // demorou: chama mais um
      running.delete(first.provider);
      if (first.err) {
        if (signal?.aborted) throw first.err;
        rest(first.provider, first.err, first.err.status === 429);
        continue;
      }
      paused.delete(first.provider.id);
      noteAnswer(first.provider.id, now());
      // Quem perdeu a corrida estava lento: as próximas frases não esperam por ele
      for (const slower of running.keys()) if (providers.indexOf(slower) < providers.indexOf(first.provider)) rest(slower, new Error('demorou a responder'), false);
      return { text: first.text, provider: first.provider.label };
    }
  } finally {
    for (const { stop } of running.values()) stop.abort();
  }
  throw lastError;
}

/** Só para testes. */
export const resetProviders = () => paused.clear();
