import { askProviders, listProviders } from './assistant-providers.js';
import { sanitizeText } from '../contexto/sanitize.js';
import { SIMPLE_INTENTS, ARG_INTENTS, PR_INTENTS } from './intents.js';
import { normalize } from './intentMatcher.js';

/**
 * Interpretação por IA quando nenhuma frase pronta serve.
 *
 * Privacidade: vai para a IA só o texto falado, com o catálogo fixo de
 * comandos. Para entender "e por quê?", vão também as últimas trocas dos
 * minutos recentes: frases que já tinham ido para a IA e o que ela respondeu.
 * Não vão áudio, e-mails, resultados de comandos nem nome do projeto.
 *
 * Segurança: a IA escolhe um item do catálogo, nunca monta um comando. O
 * argumento é validado aqui, e só o que está em READ_ONLY roda sem perguntar.
 */

const MAX_TEXT = 500;
const MAX_ANSWER = 900;
const MEMORY_TURNS = 3;
const MEMORY_MS = 5 * 60 * 1000;

/** O que a IA pode executar direto. Item novo no catálogo pede confirmação até entrar aqui. */
const READ_ONLY = new Set([
  'today', 'checkup', 'workspace', 'painel', 'status', 'history', 'branch-list', 'scan', 'profile-show', 'voice-status', 'help', 'presence',
  'jira-list', 'jira-list-mine', 'jira-list-done', 'jira-list-all', 'jira-list-of', 'jira-resumo', 'jira-view',
  'pr-list', 'pr-view', 'pr-diff', 'email-clean', 'email-list', 'email-find', 'email-read', 'email-quarantine-status', 'project-readme', 'project-info', 'web-search', 'pause', 'cancel', 'quiet',
  'thunderbird-open', 'ai-start', 'extension-status', 'extension-files', 'pc-open',
  // Estes não rodam direto: a própria ação pergunta antes, dizendo quantos e quais
  'email-remove', 'email-delete', 'email-quarantine-all', 'email-delete-all', 'email-undo', 'email-agent',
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
  ['email-find', { id: 'email-find', argv: ['__mail__', 'achar'], description: 'Acha um e-mail não lido por quem mandou, assunto ou projeto, e mostra no painel', arg: 'busca' }],
  ['pc-open', { id: 'pc-open', argv: ['__pc__', 'abrir'], description: 'Abre um programa, jogo ou site instalado neste computador', arg: 'programa' }],
  ['jira-list-of', { id: 'jira-list-of', argv: ['jira', 'list', 'of'], description: 'Tarefas de outra pessoa', arg: 'pessoa' }],
]);

const ARG_HINT = { tarefa: ' [argumento: número da tarefa]', pr: ' [argumento: número da PR]', pessoa: ' [argumento: nome da pessoa]', programa: ' [argumento: só o nome do programa ou jogo]', busca: ' [argumento: quem mandou e palavras do assunto]' };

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

// ─── Memória curta ────────────────────────────────────────────────────

let memory = [];

/** Guarda uma troca, só na memória do processo. */
export function rememberTurn(turn, now = Date.now()) {
  memory = [...memory, { ...turn, at: now }].slice(-MEMORY_TURNS);
}

/** @returns {{ voce?: string, jarvis: string }[]} */
export function recentTurns(now = Date.now()) {
  memory = memory.filter((t) => now - t.at < MEMORY_MS);
  return memory.map(({ voce, jarvis }) => ({ ...(voce ? { voce } : {}), jarvis }));
}

export const forgetTurns = () => { memory = []; };

// ─── Pedido ───────────────────────────────────────────────────────────

/** "Por que...", "como assim", "me explica": quer ouvir a resposta. */
const EXPLAIN = /\b(por ?que|o porque|porque sera|como assim|explic\w*|o que (e|sao|significa)|qual (e )?a diferenca|como funciona|me (conta|ensina))\b/;
const WANTS_WEB = /\b(google|internet|pesquis\w*|busca\w*|procur\w*|noticias?|cotacao|preco|clima|temperatura|placar|agora|hoje)\b/;

/** @param {string} text @returns {boolean} */
export function wantsExplanation(text) {
  const t = normalize(text);
  return EXPLAIN.test(t) && !WANTS_WEB.test(t);
}

/**
 * @param {string} text
 * @param {{ turns?: object[], answerOnly?: boolean }} [opts]
 */
export function buildAssistantPrompt(text, { turns = [], answerOnly = false } = {}) {
  const list = [...CATALOG.values()].map((i) => `- ${i.id}: ${i.description}${ARG_HINT[i.arg] ?? ''}`).join('\n');
  return `Você é o Jarvis, assistente pessoal de um desenvolvedor brasileiro. A frase abaixo foi falada em voz alta e transcrita automaticamente, então pode ter palavras trocadas.

Escolha UMA opção e responda em JSON:
- "comando": a pessoa pediu algo da lista. Preencha "comando" com o id exato e "argumento" se a lista pedir.
- "pesquisa": a resposta muda com o tempo (clima, preço, notícia, horário) ou a pessoa pediu para pesquisar. "texto" é o que pesquisar no Google.
- "resposta": conversa, curiosidade, conhecimento geral de qualquer assunto, explicação ou pergunta sobre o que você faz. "texto" é a resposta em português falado, sem formatação, porque será lida em voz alta: uma ou duas frases para conversa, até cinco para explicar algo.
- "nada": frase sem sentido ou que não foi dirigida a você.

Regras:
- "Por que", "como assim", "me explica", "o que é": use "resposta" e explique você mesmo. Não mande pesquisar o que você sabe.
- Se a frase continuar a conversa recente ("e por quê?", "me fala mais"), responda sobre aquele assunto.
- O campo "tipo" vem primeiro no JSON, com os campos "comando", "argumento" e "texto".
- Campo que não se aplica fica "".
- Se a frase citar número de tarefa, número de PR ou nome de pessoa, copie para "argumento". Número em algarismos: "setenta e um" vira "71".
- Nunca diga que fez ou vai fazer algo que não esteja na lista. Se não der, diga isso em "resposta".
- A lista de comandos fica no painel do Jarvis, no botão "Comandos", onde dá para copiar e executar. Não leia a lista em voz alta.
- Pedido de ação que não está na lista: diga que não consegue. Nunca responda "vou gerar", "vou abrir" ou "entendido" para um pedido.
- Você só responde texto. Não diga que está lendo, abrindo, monitorando ou processando algo.
- Você, a IA, não vê arquivos, e-mails, tarefas nem resultados anteriores. Não invente dados. Mas o Jarvis vê: para e-mail, tarefa, projeto ou README, escolha o comando. Nunca diga que não tem acesso ao que um comando da lista mostra.
- Se perguntarem o que um comando faz, use só a descrição da lista. Não invente funções.
- Só escolha um comando que altera algo se a pessoa pediu isso claramente.

Comandos:
${list}

${turns.length ? `Conversa recente, só para contexto:\n${turns.map((t) => JSON.stringify(t)).join('\n')}\n\n` : ''}${answerOnly ? 'Nesta frase a pessoa quer uma explicação: use obrigatoriamente "resposta".\n\n' : ''}Frase: ${JSON.stringify(text)}`;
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
  if (kind === 'busca') return arg ? { arg: plain(arg, 100) } : { ask: 'De quem é o e-mail?' };
  if (kind === 'programa') return arg ? { arg: plain(arg, 60) } : { ask: 'Qual programa?' };
  return /^\p{L}[\p{L}\s.'-]{0,59}$/u.test(arg) ? { arg } : { ask: 'De quem?' };
}

/** O Jarvis tem acesso; quem não tem é a IA. Dizer isso à pessoa só confunde. */
const DENIES = /\bmodelo de linguagem\b|\bnao (tenho|possuo|consigo ter) (nenhum )?(acesso|como (ver|acessar|ler))\b.*\b(emails?|arquivos?|tarefas?|projetos?|computador|caixa)\b/;
export const NOT_LINKED = 'Não liguei essa frase a nenhum comando meu. Diga de outro jeito. Para e-mail, por exemplo: qual é o meu último e-mail, ou: acha o e-mail do GitHub.';

export const NO_ACTION = 'Não entendi o que você quer que eu faça, então não fiz nada. Diga de outro jeito ou peça: mostra os comandos.';
const DOING = '(ger|abr|le|l|mostr|rod|execut|coloc|exib|envi|busc|verific|analis|cri|atualiz|prepar|carreg|process|monitor|fa[zç]|copi|salv|fech|deslig|lig|mov)';
const PROMISE = new RegExp(`\\b(vou|irei|ja vou|estou|to) (te |lhe |ja |agora |aqui )*${DOING}(ar|er|ir|ando|endo|indo)\\b|\\b(gerei|abri|mostrei|coloquei|executei|rodei|copiei|enviei|salvei|atualizei|criei|fechei|desliguei)\\b`);

/** Uma resposta só de texto não executa nada: "vou gerar o resumo" seria mentira. */
export const promisesAction = (answer) => PROMISE.test(normalize(answer));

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
    // Modelos locais às vezes cercam o JSON com texto ou crases
    data = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? raw);
  } catch {
    return null;
  }
  const base = { confidence: 'medium', matchedBy: 'ai' };

  if (data?.tipo === 'resposta') {
    const answer = plain(data.texto, MAX_ANSWER);
    if (DENIES.test(normalize(answer))) return { answer: NOT_LINKED };
    if (promisesAction(answer)) return { answer: NO_ACTION };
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

export const isAssistantEnabled = (cfg) => cfg.aiFallback !== false && listProviders(cfg).length > 0;

/** @returns {string} para mostrar na tela, na ordem de uso */
export const describeProviders = (cfg) => (isAssistantEnabled(cfg) ? listProviders(cfg).map((p) => p.label).join(', depois ') : 'desligada');

/**
 * @param {string} text - frase transcrita
 * @param {{ projectKey?: string, signal?: AbortSignal, cfg?: object, providers?: object[] }} [opts]
 * @returns {Promise<({ match: object }|{ answer: string }|{ error: string }) & { provider?: string }|null>} null se a IA não ajudou
 */
export async function interpretWithAI(text, { projectKey, signal, cfg = {}, providers = listProviders(cfg) } = {}) {
  const safe = sanitizeText(String(text).slice(0, MAX_TEXT)).text;
  const turns = cfg.aiMemory === false ? [] : recentTurns();
  const ask = async (answerOnly) => {
    const { text: raw, provider } = await askProviders(providers, buildAssistantPrompt(safe, { turns, answerOnly }), { schema: SCHEMA, signal });
    return { reply: parseAssistantReply(raw, { projectKey }), provider };
  };

  try {
    let { reply, provider } = await ask(false);
    // O modelo leve às vezes manda pesquisar o que ele mesmo sabe explicar.
    if (reply?.match?.intent === 'web-search' && wantsExplanation(safe)) {
      const again = await ask(true).catch(() => null);
      if (again?.reply?.answer) ({ reply, provider } = again);
    }
    if (!reply) return null;
    rememberTurn({ voce: safe, jarvis: reply.answer ?? `[${reply.match.description}${reply.match.arg ? `: ${reply.match.arg}` : ''}]` });
    return { ...reply, provider };
  } catch (err) {
    if (signal?.aborted) return null;
    if (err.quota) return { answer: 'O limite de uso da IA acabou por enquanto. Os comandos prontos continuam funcionando.' };
    return { error: err.message };
  }
}
