import { GEMINI_API_KEY, GEMINI_MODEL } from '../config/env.js';
import { generateWithGeminiParts } from '../ai/gemini.js';
import { sanitizeText } from '../contexto/sanitize.js';
import { SIMPLE_INTENTS, ARG_INTENTS, PR_INTENTS } from './intents.js';

/**
 * Interpretação por IA quando nenhuma frase pronta serve.
 *
 * Privacidade: sai do computador só o texto da frase atual, junto com o
 * catálogo fixo de comandos. Não vão áudio, e-mails, resultados de comandos,
 * nome do projeto nem frases anteriores.
 *
 * Segurança: a IA escolhe um item do catálogo, nunca monta um comando. O
 * argumento é validado aqui, e só o que está em READ_ONLY roda sem perguntar.
 */

const MAX_TEXT = 500;
const MAX_ANSWER = 400;
const TIMEOUT_MS = 6000;
/** Responde em cerca de 1 s. O modelo principal, mais lento, fica de reserva. */
const FAST_MODEL = 'gemini-flash-lite-latest';
const QUOTA_PAUSE_MS = 10 * 60 * 1000;

/** O que a IA pode executar direto. Item novo no catálogo pede confirmação até entrar aqui. */
const READ_ONLY = new Set([
  'today', 'status', 'history', 'branch-list', 'scan', 'profile-show', 'voice-status', 'help', 'presence',
  'jira-list', 'jira-list-mine', 'jira-list-done', 'jira-list-all', 'jira-list-of', 'jira-resumo', 'jira-view',
  'pr-list', 'pr-view', 'pr-diff', 'email-clean', 'web-search', 'pause', 'cancel',
]);

/** Alteram algo e não abrem janela: perguntam mesmo quando a frase é do catálogo. */
const ALWAYS_CONFIRM = new Set(['pull', 'history-sync', 'add-project']);

/** @param {{ intent: string, matchedBy?: string }} match */
export function needsConfirmation(match) {
  return match.matchedBy === 'ai' ? !READ_ONLY.has(match.intent) : ALWAYS_CONFIRM.has(match.intent);
}

const CATALOG = new Map([
  ...SIMPLE_INTENTS.map((i) => [i.id, { ...i, arg: null }]),
  ...ARG_INTENTS.map((i) => [i.id, { ...i, arg: 'tarefa' }]),
  ...PR_INTENTS.map((i) => [i.id, { ...i, argv: ['pr', i.sub], arg: 'pr' }]),
  ['jira-list-of', { id: 'jira-list-of', argv: ['jira', 'list', 'of'], description: 'Tarefas de outra pessoa', arg: 'pessoa' }],
]);

const ARG_HINT = { tarefa: ' [argumento: número da tarefa]', pr: ' [argumento: número da PR]', pessoa: ' [argumento: nome da pessoa]' };

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    tipo: { type: 'STRING', enum: ['comando', 'pesquisa', 'resposta', 'nada'] },
    comando: { type: 'STRING' },
    argumento: { type: 'STRING' },
    texto: { type: 'STRING' },
  },
  required: ['tipo', 'comando', 'argumento', 'texto'],
  propertyOrdering: ['tipo', 'comando', 'argumento', 'texto'],
};

/** @param {string} text */
export function buildAssistantPrompt(text) {
  const list = [...CATALOG.values()].map((i) => `- ${i.id}: ${i.description}${ARG_HINT[i.arg] ?? ''}`).join('\n');
  return `Você é o Jarvis, assistente pessoal de um desenvolvedor brasileiro. A frase abaixo foi falada em voz alta e transcrita automaticamente, então pode ter palavras trocadas.

Escolha UMA opção e responda em JSON:
- "comando": a pessoa pediu algo da lista. Preencha "comando" com o id exato e "argumento" se a lista pedir.
- "pesquisa": a resposta muda com o tempo (clima, preço, notícia, horário) ou a pessoa pediu para pesquisar. Conhecimento geral você mesmo responde. "texto" é o que pesquisar no Google.
- "resposta": conversa, dúvida geral ou pergunta sobre o que você faz. "texto" é a resposta em português, em até duas frases curtas, sem formatação, porque será lida em voz alta.
- "nada": frase sem sentido ou que não foi dirigida a você.

Regras:
- Campo que não se aplica fica "".
- Se a frase citar número de tarefa, número de PR ou nome de pessoa, copie para "argumento". Número em algarismos: "setenta e um" vira "71".
- Nunca diga que fez ou vai fazer algo que não esteja na lista. Se não der, diga isso em "resposta".
- Você não vê arquivos, e-mails, tarefas nem resultados anteriores. Não invente dados.
- Só escolha um comando que altera algo se a pessoa pediu isso claramente.

Comandos:
${list}

Frase: ${JSON.stringify(text)}`;
}

function buildArgument(kind, value, projectKey) {
  const arg = String(value ?? '').trim();
  if (kind === 'tarefa') {
    const m = arg.toUpperCase().match(/^(?:([A-Z][A-Z0-9]*)-)?(\d{1,7})$/);
    if (!m) return { ask: 'Qual é o número da tarefa?' };
    const key = m[1] ?? projectKey;
    return key ? { arg: `${key}-${m[2]}` } : { ask: 'Diga a tarefa com a sigla do projeto.' };
  }
  if (kind === 'pr') return /^#?\d{1,7}$/.test(arg) ? { arg: arg.replace('#', '') } : { ask: 'Qual é o número da PR?' };
  return /^\p{L}[\p{L}\s.'-]{0,59}$/u.test(arg) ? { arg } : { ask: 'De quem?' };
}

// eslint-disable-next-line no-control-regex
const plain = (s, max) => String(s ?? '').replace(/[\x00-\x1f\x7f-\x9f*_`#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Confere a resposta da IA. Qualquer coisa fora do combinado é recusada.
 * @param {string} raw - JSON devolvido pela IA
 * @param {{ projectKey?: string }} [opts]
 * @returns {{ match: object }|{ answer: string }|null}
 */
export function parseAssistantReply(raw, { projectKey } = {}) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const base = { confidence: 'medium', matchedBy: 'ai' };

  if (data?.tipo === 'resposta') {
    const answer = plain(data.texto, MAX_ANSWER);
    return answer ? { answer } : null;
  }
  if (data?.tipo === 'pesquisa') {
    const query = plain(data.texto, 200);
    return query ? { match: { ...base, intent: 'web-search', argv: ['__search__', query], arg: query, description: 'Pesquisa no Google' } } : null;
  }
  if (data?.tipo !== 'comando') return null;

  const item = CATALOG.get(data.comando);
  if (!item) return null;
  const match = { ...base, intent: item.id, argv: [...item.argv], description: item.description };
  if (item.arg) {
    const { arg, ask } = buildArgument(item.arg, data.argumento, projectKey);
    if (ask) return { answer: ask };
    match.argv.push(arg);
    match.arg = arg;
  }
  return { match };
}

let quotaUntil = 0;

export const isAssistantEnabled = (cfg) => cfg.aiFallback !== false && Boolean(GEMINI_API_KEY);

/**
 * @param {string} text - frase transcrita
 * @param {{ projectKey?: string, signal?: AbortSignal, model?: string, generate?: typeof generateWithGeminiParts }} [opts]
 * @returns {Promise<{ match: object }|{ answer: string }|{ error: string }|null>} null se a IA não ajudou
 */
export async function interpretWithAI(text, { projectKey, signal, model = FAST_MODEL, generate = generateWithGeminiParts } = {}) {
  if (Date.now() < quotaUntil) return { error: 'limite de uso atingido' };
  const safe = sanitizeText(String(text).slice(0, MAX_TEXT)).text;
  let lastError;
  for (const name of new Set([model, GEMINI_MODEL])) {
    try {
      const raw = await generate([{ text: buildAssistantPrompt(safe) }], {
        model: name,
        signal,
        timeoutMs: TIMEOUT_MS,
        retries: 1,
        generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0 },
      });
      return parseAssistantReply(raw, { projectKey });
    } catch (err) {
      if (signal?.aborted) return null;
      lastError = err;
    }
  }
  if (lastError.status !== 429) return { error: lastError.message };
  quotaUntil = Date.now() + QUOTA_PAUSE_MS;
  return { answer: 'O limite de uso da IA acabou por enquanto. Os comandos prontos continuam funcionando.' };
}
