import '../config/env.js'; // carrega ~/.jarvis-dev/.env
import { pickFastModels } from './fcc.js';

/**
 * Provedor local de IA: qualquer servidor com API compatível com a da OpenAI
 * (proxy próprio, LiteLLM, Ollama, LM Studio, vLLM, NIM).
 *
 * "Local" é onde está o servidor, não necessariamente o modelo: um proxy pode
 * repassar o texto a um serviço na nuvem.
 */

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ baseUrl: string, model: string, key: string }|null} null se não configurado
 */
export function getLocalAIConfig(env = process.env) {
  const raw = (env.JARVIS_AI_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('JARVIS_AI_BASE_URL não é um endereço válido. Exemplo: http://127.0.0.1:8000/v1');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.test(url.hostname))) {
    throw new Error('JARVIS_AI_BASE_URL precisa usar https quando não for deste computador.');
  }
  // Só o endereço do servidor: as rotas compatíveis com a OpenAI ficam em /v1
  const baseUrl = url.pathname === '/' ? `${raw}/v1` : raw;
  return { baseUrl, model: (env.JARVIS_AI_MODEL || '').trim(), key: (env.JARVIS_AI_KEY || '').trim() };
}

async function request(config, route, { body, signal, timeoutMs }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await fetch(config.baseUrl + route, {
    method: body ? 'POST' : 'GET',
    redirect: 'error', // não leva a chave para outro endereço
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(config.key ? { Authorization: `Bearer ${config.key}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, ' ').slice(0, 160);
    throw Object.assign(new Error(`Servidor local de IA respondeu ${res.status}: ${detail}`), { status: res.status });
  }
  return res.json();
}

/** @returns {Promise<string[]>} modelos que o servidor oferece */
export async function listLocalModels(config, timeoutMs = 5000) {
  const data = await request(config, '/models', { timeoutMs });
  return (data.data ?? []).map((m) => String(m.id)).filter(Boolean);
}

const defaults = new Map();

/** Modelo vazio: usa um rápido que o servidor ofereça, ou o primeiro da lista. */
async function resolveModel(config) {
  if (config.model) return config.model;
  if (!defaults.has(config.baseUrl)) {
    const models = await listLocalModels(config);
    const model = pickFastModels(models)[0] ?? models[0];
    if (!model) throw new Error('O servidor local de IA não oferece nenhum modelo.');
    defaults.set(config.baseUrl, model);
  }
  return defaults.get(config.baseUrl);
}

/** Tira o raciocínio que alguns modelos escrevem antes da resposta. */
const withoutThinking = (text) => text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

/**
 * @param {string} prompt
 * @param {{ config: object, json?: boolean, signal?: AbortSignal, timeoutMs?: number }} opts
 * @returns {Promise<string>}
 */
export async function generateWithLocal(prompt, { config, json = false, signal, timeoutMs = 10000, maxTokens = 700, whole = false }) {
  const body = {
    model: await resolveModel(config),
    messages: [{ role: 'user', content: prompt }],
    temperature: 0,
    max_tokens: maxTokens,
    stream: false,
    ...(json ? { response_format: { type: 'json_object' } } : {}),
  };
  let data;
  try {
    data = await request(config, '/chat/completions', { body, signal, timeoutMs });
  } catch (err) {
    // Nem todo servidor aceita response_format; o formato também está no texto do pedido
    if (!json || (err.status !== 400 && err.status !== 422)) throw err;
    delete body.response_format;
    data = await request(config, '/chat/completions', { body, signal, timeoutMs });
  }
  const text = withoutThinking(String(data.choices?.[0]?.message?.content ?? ''));
  if (!text && data.choices?.[0]?.finish_reason === 'length') throw new Error('O modelo gastou a resposta inteira raciocinando. Escolha um mais direto: jarvis ia configurar');
  if (!text) throw new Error('O servidor local de IA não devolveu texto.');
  if (whole && data.choices[0].finish_reason === 'length') throw new Error('A resposta veio cortada.');
  return text;
}
