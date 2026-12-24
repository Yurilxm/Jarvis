import { GEMINI_API_KEY, GEMINI_MODEL } from '../config/env.js';
import { generateWithGeminiParts } from '../ai/gemini.js';
import { generateWithLocal, getLocalAIConfig } from '../ai/local.js';

/** Responde em cerca de 1 s e tem cota própria. O modelo configurado fica de reserva. */
const FAST_MODEL = 'gemini-flash-lite-latest';
const GEMINI_TIMEOUT_MS = 6000;
const LOCAL_TIMEOUT_MS = 10000;
const PAUSE_QUOTA_MS = 10 * 60 * 1000;
const PAUSE_DOWN_MS = 60 * 1000;

const paused = new Map();

/**
 * Provedores da voz, na ordem de uso: servidor local (se configurado), Gemini
 * leve e o Gemini principal. `aiProviders` no voice.json muda a ordem ou tira
 * um deles, por exemplo ["local"] para nunca usar o Gemini.
 *
 * @param {{ aiProviders?: string[], aiModel?: string }} cfg
 * @returns {{ id: string, label: string, generate: (prompt: string, opts: { schema: object, signal?: AbortSignal }) => Promise<string> }[]}
 */
export function listProviders(cfg = {}) {
  let local = null;
  try {
    local = getLocalAIConfig();
  } catch { /* endereço inválido: "jarvis ia" mostra o motivo */ }

  const available = {
    local: local ? [{
      id: 'local',
      label: `servidor local (${local.model.split('/').pop() || 'modelo rápido'})`,
      generate: (prompt, { signal }) => generateWithLocal(prompt, { config: local, json: true, signal, timeoutMs: LOCAL_TIMEOUT_MS }),
    }] : [],
    gemini: GEMINI_API_KEY ? [...new Set([cfg.aiModel || FAST_MODEL, GEMINI_MODEL])].map((model) => ({
      id: `gemini:${model}`,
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
 * Tenta cada provedor até um responder. Quem falha descansa um pouco, para
 * uma queda ou cota esgotada não atrasar todas as frases seguintes.
 *
 * @returns {Promise<{ text: string, provider: string }>}
 */
export async function askProviders(providers, prompt, { schema, signal, now = Date.now } = {}) {
  let lastError = Object.assign(new Error('nenhum provedor de IA disponível agora'), { quota: false });
  for (const provider of providers) {
    const pause = paused.get(provider.id);
    if (pause && now() < pause.until) {
      lastError = pause.error;
      continue;
    }
    try {
      const text = await provider.generate(prompt, { schema, signal });
      paused.delete(provider.id);
      return { text, provider: provider.label };
    } catch (err) {
      if (signal?.aborted) throw err;
      const quota = err.status === 429;
      lastError = Object.assign(new Error(err.message), { quota });
      paused.set(provider.id, { until: now() + (quota ? PAUSE_QUOTA_MS : PAUSE_DOWN_MS), error: lastError });
    }
  }
  throw lastError;
}

/** Só para testes. */
export const resetProviders = () => paused.clear();
