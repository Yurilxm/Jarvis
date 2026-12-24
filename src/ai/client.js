import { GEMINI_API_KEY } from '../config/env.js';
import { dim } from '../ui.js';
import { DEEP_MODELS, startFcc, usesFcc } from './fcc.js';
import { generateWithGemini, generateWithGeminiParts } from './gemini.js';
import { generateWithLocal, getLocalAIConfig } from './local.js';

const EACH_MS = 90 * 1000;
const TOTAL_MS = 4 * 60 * 1000; // os comandos por voz desistem em 5 minutos
const MAX_TOKENS = 8000;

/**
 * Texto longo (review, analyze, docs...). Com servidor local configurado, tenta
 * os modelos dele em sequência e só então o Gemini direto, como último recurso.
 *
 * @param {string} prompt
 * @returns {Promise<string>}
 */
export async function askAI(prompt, { config = getLocalAIConfig(), fcc = usesFcc(), start = startFcc, local = generateWithLocal, gemini = generateWithGemini, hasGemini = Boolean(GEMINI_API_KEY), now = Date.now } = {}) {
  if (!config) return gemini(prompt);
  const limit = now() + TOTAL_MS;
  let lastError;
  try {
    if (fcc) await start(); // a pessoa não precisa abrir o servidor antes
    for (const model of [...new Set([config.model, ...(fcc ? DEEP_MODELS : [])])].filter((m, i) => m || (!fcc && i === 0))) {
      const left = limit - now();
      if (left < 5000) break;
      try {
        const text = await local(prompt, { config: { ...config, model }, timeoutMs: Math.min(EACH_MS, left), maxTokens: MAX_TOKENS, whole: true });
        dim(`  Respondido por: ${(model || 'servidor local').split('/').pop()}`);
        return text;
      } catch (err) {
        lastError = err;
        dim(`  ${(model || 'O servidor local').split('/').pop()} não respondeu. Tentando outro...`);
      }
    }
  } catch (err) {
    lastError = err;
  }
  if (hasGemini) return gemini(prompt);
  throw new Error(`Nenhum modelo do servidor de IA respondeu. ${lastError?.message ?? ''}`.trim());
}

/**
 * Envia um prompt multimodal (texto + imagens / anexos).
 * `parts` segue o formato da API Gemini:
 *   [{ text: "..." }, { inlineData: { mimeType, data } }]
 *
 * @param {Array<object>} parts
 * @returns {Promise<string>}
 */
export async function askAIMultimodal(parts) {
  return generateWithGeminiParts(parts);
}
