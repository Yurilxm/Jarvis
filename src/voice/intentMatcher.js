import { SIMPLE_INTENTS, ARG_INTENTS, PR_INTENTS } from './intents.js';
import { WAKE_VARIANTS } from './vosk/wakewords.js';

// Reexporta os catálogos para quem importava daqui antes.
export { SIMPLE_INTENTS, ARG_INTENTS, PR_INTENTS };

const WAKE_PREFIX = new RegExp(`^(ei\\s+|ok\\s+|oi\\s+|hey\\s+)?(${WAKE_VARIANTS.join('|')})(?:[\\s,.:!?]+|$)`, 'i');

/**
 * Remove o prefixo "Jarvis" (e variações fonéticas) do começo do texto.
 * @param {string} text
 * @returns {string}
 */
export function stripWakeWord(text) {
  if (!text) return '';
  return String(text)
    .trim()
    .replace(WAKE_PREFIX, '')
    .trim();
}

/**
 * Remove cortesias e verbos de pedido que não agregam ao match.
 * Ex: "por favor, me manda a lista do jira" → "lista do jira"
 * @param {string} text
 * @returns {string}
 */
export function stripPoliteness(text) {
  if (!text) return '';
  let out = String(text);

  out = out.replace(/^(por favor|por gentileza|por obséquio|por favor,|por gentileza,)[\s,]+/i, '');
  out = out.replace(/[\s,]+(por favor|por gentileza|por obséquio|obrigado|obrigada|valeu|vlw)[.!?]?$/i, '');

  const politePatterns = [
    /^(tem como|tem como você|será que|sera que|você pode|voce pode|você consegue|voce consegue|dá pra|da pra|dá para|da para|consegue|consegues)\s+/i,
    /^(queria que você|queria que voce|quero que você|quero que voce|preciso que você|preciso que voce|gostaria que você|gostaria que voce)\s+/i,
    /^(me manda|me mandar|me mande|me mandasse|me manda ai|me mostra|me mostrar|me mostre|me mostrasse|me diz|me dizer|me diga|me fala|me falar|me fale|me traz|me trazer|me traga|me passa|me passar|me passe|me envie|me enviar|me enviasse|me lista|me listar|me liste|me listasse|me dá|me dar|me dê|me desse|me daria)\s+/i,
    /^(pode me|pode mandar|pode mostrar|pode dizer|pode falar|pode listar|pode passar)\s+/i,
    /^(me ajuda a|me ajude a|me auxilia a)\s+/i,
  ];

  let changed = true;
  while (changed) {
    changed = false;
    for (const re of politePatterns) {
      const next = out.replace(re, '');
      if (next !== out) {
        out = next;
        changed = true;
      }
    }
  }

  out = out.replace(/[\s,]+(pra mim|para mim|aí|ai|então|entao)[.!?]?$/i, '');

  return out.trim();
}

/**
 * Normaliza texto para comparação: minúsculo, sem acentos, sem pontuação.
 * @param {string} text
 * @returns {string}
 */
export function normalize(text) {
  const raw = String(text || '');
  const known = seen.get(raw);
  if (known !== undefined) return known;
  const plain = simplify(raw);
  if (raw.length <= 200) { if (seen.size >= 4000) seen.clear(); seen.set(raw, plain); }
  return plain;
}

/** As mesmas frases do catálogo são comparadas a cada pedido: metade do tempo de entender era refazer esta conta. */
const seen = new Map();
const simplify = (text) => {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\be[- ]mail/g, 'email')
    .replace(/\bpra\b/g, 'para')
    .replace(/\b(?:read[- ]me|leia[- ]?me|ridmi|redmi|rid me)\b/g, 'readme')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Palavras de ligacao em PT-BR que nao carregam intencao. Ignoradas
 * no fuzzy matching pra dar robustez a transcricoes que cortam ou
 * trocam artigos.
 */
export const STOPWORDS_PT = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'uns', 'umas',
  'de', 'do', 'da', 'dos', 'das',
  'me', 'te', 'se', 'lhe', 'nos', 'vos',
  'que', 'qual', 'quais',
  'pra', 'para', 'por', 'com', 'sem', 'em', 'no', 'na',
  'e', 'ou', 'mas',
  'ai', 'entao', 'tipo', 'so', 'apenas', 'ate',
  'favor', 'gentileza',
  'meu', 'minha', 'meus', 'minhas', 'teu', 'tua',
  'este', 'esta', 'esse', 'essa', 'isso', 'aquilo',
  'ja', 'ainda', 'agora', 'depois', 'antes',
  'bem', 'muito', 'pouco', 'mais', 'menos',
  'todo', 'toda', 'todos', 'todas',
]);

/**
 * Tokeniza pra fuzzy: split simples, mantem tokens >= 2 chars e nao
 * stopwords.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function tokenize(text) {
  const norm = normalize(text);
  if (!norm) return [];
  return norm
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS_PT.has(t));
}

/**
 * Extrai uma chave de issue do Jira (ex: SDG-71) de um texto. Com a chave do
 * projeto configurada, entende também a forma falada: "SDG 71", "S D G 71" e
 * "task 71".
 *
 * @param {string} text
 * @param {string} [projectKey]
 * @returns {string|null}
 */
export function extractJiraKey(text, projectKey) {
  if (!text) return null;
  const s = String(text);
  const m = s.match(/\b([A-Z][A-Z0-9]+-\d+)\b/i);
  if (m) return m[1].toUpperCase();

  const key = String(projectKey || '').toUpperCase();
  if (!/^[A-Z][A-Z0-9]+$/.test(key)) return null;
  const spelled = key.split('').join('[\\s.]*');
  const spoken = s.match(new RegExp(`\\b${spelled}[\\s.,-]*(\\d+)\\b`, 'i'))
    || s.match(/\b(?:task|tarefa|issue|card|chamado)\s+(?:n[uú]mero\s+)?(\d+)\b/i);
  return spoken ? `${key}-${spoken[1]}` : null;
}

const NOT_A_PERSON = new Set([
  'jira', 'dia', 'hoje', 'projeto', 'time', 'equipe', 'github', 'git', 'semana',
  'mes', 'mim', 'sprint', 'repositorio', 'quem', 'todos', 'todas',
]);

/**
 * Extrai o nome em "tarefas do Fellipe Prado" → "Fellipe Prado".
 * @param {string} text
 * @returns {string|null}
 */
export function extractPersonFromTasks(text) {
  const m = String(text || '').match(/\b(?:tasks?|tarefas?|issues?)\s+(?:do|da|de)\s+(\p{L}+(?:\s+\p{L}+){0,3})[\s.!?]*$/iu);
  if (!m) return null;
  const name = m[1].replace(/\s+(?:no\s+jira|por favor)$/i, '').trim();
  return NOT_A_PERSON.has(normalize(name).split(' ')[0]) ? null : name;
}

/**
 * Extrai um número de PR (ex: "ver pr 5" → "5").
 * Aceita variações: "pr 5", "pr #5", "pr5", "pull request 5", "#5".
 * @param {string} text
 * @returns {string|null}
 */
export function extractPrNumber(text) {
  if (!text) return null;
  const s = String(text);

  // Formas com "pr" ou "pull request" antes do número
  const withPrefix = s.match(/\b(?:pr|pull\s*request|pull)\s*(?:n[uú]mero\s*)?#?\s*(\d+)/i);
  if (withPrefix) return withPrefix[1];

  // Só "#N"
  const hashOnly = s.match(/#\s*(\d+)/);
  return hashOnly ? hashOnly[1] : null;
}

const KEYWORD_THRESHOLD = 0.24;
const CONTEXT_BONUS = 0.5;

/** Procura `phrase` como palavras inteiras dentro do texto normalizado. */
function containsWords(normalized, phrase) {
  return ` ${normalized} `.includes(` ${phrase} `);
}

/** Respeita as restrições de posição do intent. */
function phraseMatches(normalized, phrase, intent) {
  if (intent.wholeUtterance) return normalized === phrase;
  if (intent.leading) return ` ${normalized} `.startsWith(` ${phrase} `);
  return containsWords(normalized, phrase);
}

/**
 * Acha a frase mais longa que casa no texto.
 */
function findLongestPhraseMatch(normalized, intents) {
  const textTokens = new Set(tokenize(normalized));
  const FUZZY_THRESHOLD = 0.7;

  let best = null;

  for (const intent of intents) {
    for (const phrase of intent.phrases) {
      const normPhrase = normalize(phrase);
      if (!normPhrase) continue;

      // 1) Match exato (substring) — sempre vence
      if (phraseMatches(normalized, normPhrase, intent)) {
        const candidate = {
          intent,
          phrase,
          normPhrase,
          exact: true,
          fuzzy: false,
          fuzzyRatio: 1,
        };
        if (
          !best ||
          (!best.exact && candidate.exact) ||
          (candidate.exact === best.exact &&
            normPhrase.length > best.normPhrase.length)
        ) {
          best = candidate;
        }
        continue;
      }

      if (intent.wholeUtterance || intent.leading) continue;

      // 2) Fuzzy por tokens (>=70% dos tokens nao-stopword da phrase
      //    precisam estar no texto)
      const phraseTokens = tokenize(phrase);
      if (phraseTokens.length < 2) continue;
      const hits = phraseTokens.filter((t) => textTokens.has(t)).length;
      const ratio = hits / phraseTokens.length;
      if (ratio >= FUZZY_THRESHOLD) {
        // Fuzzy so vence se nao tiver um exato ainda OU se a phrase for
        // substancialmente mais especifica (mais tokens significativos).
        if (
          !best ||
          (!best.exact &&
            (ratio > best.fuzzyRatio ||
              (ratio === best.fuzzyRatio &&
                phraseTokens.length > (best.fuzzyTokens || 0))))
        ) {
          best = {
            intent,
            phrase,
            normPhrase,
            exact: false,
            fuzzy: true,
            fuzzyRatio: ratio,
            fuzzyTokens: phraseTokens.length,
          };
        }
      }
    }
  }
  return best;
}

/**
 * Conta quantos itens de uma lista estão no texto normalizado.
 */
function countMatches(normalized, items) {
  if (!items || items.length === 0) return 0;
  return items.filter((item) => {
    const norm = normalize(item);
    if (!norm) return false;
    // Ignora itens que sao so stopwords ("de", "do", "a"...) — evita
    // casar qualquer texto por conter preposicoes comuns.
    if (STOPWORDS_PT.has(norm)) return false;
    return containsWords(normalized, norm);
  }).length;
}

/**
 * Tenta casar keywords + context em todos os intents.
 */
function findBestKeywordMatch(normalized, intents) {
  let best = null;
  for (const intent of intents) {
    const kwTotal = intent.keywords?.length || 0;
    if (kwTotal === 0) continue;

    const kwHits = countMatches(normalized, intent.keywords);
    if (kwHits === 0) continue;

    const kwScore = kwHits / kwTotal;
    let score = kwScore;

    const ctxTotal = intent.context?.length || 0;
    const ctxHits = countMatches(normalized, intent.context);
    if (intent.needsContext && ctxHits === 0) continue;
    if (ctxTotal > 0) {
      if (ctxHits > 0) {
        score += CONTEXT_BONUS * (ctxHits / ctxTotal);
      }
    }

    if (
      !best ||
      score > best.score ||
      (score === best.score && kwHits > best.kwHits)
    ) {
      best = {
        intent,
        score,
        kwHits,
        matchedKws: intent.keywords.filter((kw) => containsWords(normalized, normalize(kw))),
      };
    }
  }
  return best;
}

/**
 * Tenta casar um texto com um intent conhecido.
 *
 * @param {string} rawText
 * @param {{ projectKey?: string }} [opts] - chave do projeto Jira, para entender "task 71"
 */
export function matchIntent(rawText, opts = {}) {
  const direct = matchText(rawText, opts);
  if (direct.intent) return direct;

  const corrected = correctMishearing(rawText);
  if (corrected !== rawText) {
    const second = matchText(corrected, opts);
    // Só com frase do catálogo: por palavra solta, "paredes brancas" viraria branches.
    if (second.intent && !/keyword|name/.test(second.matchedBy)) return { ...second, matchedBy: 'corrected' };
  }
  // "Já fiz, desliga": despedida curta que termina com a ordem
  const words = normalize(rawText).split(' ');
  if (words.length <= 4 && /^(desliga|desligar|encerra|encerrar)$/.test(words.at(-1)) && !/\b(nao|nunca)\b/.test(words.join(' '))) {
    return { ...matchText('desligar', opts), matchedBy: 'near' };
  }
  return matchNearPhrase(corrected) ?? direct;
}

const ABOUT_WORK = /\b(tasks?|tarefas?|issues?|jira|commits?|branch(es)?|prs?|pull|projeto|repositorio|codigo)\b/;
const SEARCH_FILLER = /\b(algo|alguma coisa|uma coisa|isso|(pra|para) mim|por favor)\b/gi;

/**
 * "Pesquisa pão de queijo no Google", "qual é a temperatura hoje?".
 * @param {string} text
 * @returns {string|null} o que pesquisar; "" se a pessoa não disse; null se não é pesquisa
 */
export function extractWebSearch(text) {
  const said = stripPoliteness(stripWakeWord(text)).trim();
  const plain = normalize(said);
  const verb = said.match(/(?:^|[\s,.])(?:pesquis|busc|procur)\p{L}*\s*(.*)$/iu);
  const onWeb = /\b(?:n[oa]|pel[oa])\s+(?:google|internet|web)\b/i;
  if (verb && onWeb.test(verb[1])) {
    return verb[1].replace(onWeb, ' ').replace(SEARCH_FILLER, ' ')
      .replace(/\s+/g, ' ').replace(/(?:[\s,.;?!]+(?:l[áa]|a[íi]|aqui|agora|v[íi]rgula(?=[\s,.]*(?:v[íi]rgula|l[áa]|$))))+[\s,.;?!]*$/iu, '').replace(/(?:\s*,){2,}\s*/g, ', ').replace(/^[\s,.:;?!]+(?:(?:por|sobre)\s+)?|^(?:por|sobre)\s+|[\s,.;?!]+$/gi, '');
  }
  if (/\b(clima|temperatura|previsao do tempo|vai chover)\b/.test(plain) && !ABOUT_WORK.test(plain)) {
    return said.replace(/[\s.?!]+$/, '');
  }
  return null;
}

/** Termos em inglês que o Whisper escreve de ouvido em português. */
const MISHEARD = [
  [/\b(eixas?|eixos?|ei[jg][oau]s|ixas?|ixos?|ixar|ixus|ichus|ishus|isses|ísis|isicher)\b/giu, 'issues'],
  [/\b(brancas|brandes|brentes|branges|bran[çc]hes|branchs)\b/giu, 'branches'],
  [/\b(comite|comiti|camite|cometi|comit)\b/giu, 'commit'],
  [/\b(camites|comits|comites)\b/giu, 'commits'],
  [/\b(gira|jira?e|dira)\b/giu, 'jira'],
  [/\be meio(?=s? importantes?\b)/giu, 'e-mail'], // "esses dois e meio importante"
  // "Apague os últimos 5 e meio": em pedido de apagar ou ler, número e "e meio" são e-mails
  [/(?<=\b(?:apag|exclu|delet|jog|l[êe](?:ia|r)?(?!\p{L})|mostr|limp|tir|mov|mand)\p{L}*\s(?:[\p{L}]+\s){0,4}?(?<!(?:[àa]s|para|pra)\s)(?:\d{1,3}|um|dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez|quinze|vinte|[úu]ltimos))\s*,?\s+e[\s-]+meios?\b(?!\s+(?:minut|hor|segund|d[aeo]\s+(?:dia|tarde|noite)))/giu, ' e-mails'],
];

/** @param {string} text @returns {string} */
export function correctMishearing(text) {
  return MISHEARD.reduce((t, [re, word]) => t.replace(re, word), String(text ?? ''));
}

/** Distância de edição (Levenshtein). */
export function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** Uma letra trocada, a mais, a menos ou fora de lugar: "chorme", "discrod". */
export function oneSlip(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (editDistance(a, b) <= 1) return true;
  const i = [...a].findIndex((c, k) => c !== b[k]);
  return a.length === b.length && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

/**
 * Última tentativa: a frase inteira é quase igual a uma do catálogo
 * ("conselar" → "cancelar"). Só frases inteiras e com até um quarto das letras
 * trocadas. Comandos que alteram algo continuam abrindo janela.
 */
function matchNearPhrase(rawText) {
  const said = normalize(stripPoliteness(stripWakeWord(rawText)));
  const words = said.split(' ');
  // "Jares, cancelar", "Já, desligar": o nome saiu errado no começo
  const withoutName = words.length > 1 && (/^(ja|ei)$/.test(words[0]) || editDistance(words[0], 'jarvis') <= 2)
    ? words.slice(1).join(' ') : null;

  let best = null;
  let tie = false;
  for (const text of [withoutName, said].filter(Boolean)) {
    for (const intent of SIMPLE_INTENTS) {
      for (const phrase of intent.phrases) {
        const target = normalize(phrase);
        const max = target.length < 6 ? 0 : Math.floor(target.length / 4);
        if (Math.abs(target.length - text.length) > max) continue;
        const ratio = editDistance(text, target) / target.length;
        if (ratio * target.length > max) continue;
        if (!best || ratio < best.ratio) { best = { intent, phrase, ratio }; tie = false; }
        else if (ratio === best.ratio && intent !== best.intent) tie = true;
      }
    }
  }
  if (!best || tie) return null;
  return {
    intent: best.intent.id,
    argv: [...best.intent.argv],
    confidence: 'medium',
    matchedBy: 'near',
    matchedPhrase: best.phrase,
    description: best.intent.description,
  };
}

/** "Roda o comando UX", "faz o check": a pessoa disse o nome do comando. */
function matchCommandName(normalized) {
  const name = normalized.match(/^(?:roda|rodar|rode|executa|executar|execute|faz|faca|fazer|usa|usar)\s+(?:o\s+|um\s+)?(?:comando\s+)?(?:do\s+)?(?:jarvis\s+)?(.+)$/)?.[1];
  const intent = name && SIMPLE_INTENTS.find((i) => !i.argv[0].startsWith('__') && i.argv.join(' ') === name);
  return intent ? { intent: intent.id, argv: [...intent.argv], confidence: 'high', matchedBy: 'command', matched: name, description: intent.description } : null;
}

function matchText(rawText, opts) {
  if (!rawText || !String(rawText).trim()) {
    return { intent: null, argv: null, confidence: 'none', reason: 'Texto vazio' };
  }

  // 1. Limpa wake word + cortesias
  const withoutWake = stripWakeWord(rawText);
  const cleaned = stripPoliteness(withoutWake);

  const text = cleaned || withoutWake || rawText;
  const normalized = normalize(text);
  const jiraKey = extractJiraKey(text, opts.projectKey);
  const prNumber = extractPrNumber(text);

  const search = extractWebSearch(rawText);
  if (search !== null) {
    return {
      intent: 'web-search',
      argv: ['__search__', search],
      confidence: 'high',
      matchedBy: 'phrase+search',
      arg: search,
      description: 'Pesquisa no Google',
    };
  }

  const named = matchCommandName(normalized);
  if (named) return named;

  // 2. Intents com argumento: PR (prioridade porque é mais específico)
  if (prNumber) {
    const phraseHit = findLongestPhraseMatch(normalized, PR_INTENTS);
    if (phraseHit) {
      return {
        intent: phraseHit.intent.id,
        argv: ['pr', phraseHit.intent.sub, prNumber],
        confidence: 'high',
        matchedBy: 'phrase+pr',
        matched: phraseHit.phrase,
        arg: prNumber,
        description: phraseHit.intent.description,
      };
    }

    const kwHit = findBestKeywordMatch(normalized, PR_INTENTS);
    if (kwHit) {
      return {
        intent: kwHit.intent.id,
        argv: ['pr', kwHit.intent.sub, prNumber],
        confidence: kwHit.score >= 1 ? 'high' : 'medium',
        matchedBy: 'keyword+pr',
        matched: kwHit.matchedKws,
        arg: prNumber,
        description: kwHit.intent.description,
      };
    }
  }

  // 3. Intents com argumento: Jira
  if (jiraKey) {
    const phraseHit = findLongestPhraseMatch(normalized, ARG_INTENTS);
    if (phraseHit) {
      return {
        intent: phraseHit.intent.id,
        argv: [...phraseHit.intent.argv, jiraKey],
        confidence: 'high',
        matchedBy: 'phrase+arg',
        matched: phraseHit.phrase,
        arg: jiraKey,
        description: phraseHit.intent.description,
      };
    }

    const kwHit = findBestKeywordMatch(normalized, ARG_INTENTS);
    if (kwHit) {
      return {
        intent: kwHit.intent.id,
        argv: [...kwHit.intent.argv, jiraKey],
        confidence: kwHit.score >= 1 ? 'high' : 'medium',
        matchedBy: 'keyword+arg',
        matched: kwHit.matchedKws,
        arg: jiraKey,
        description: kwHit.intent.description,
      };
    }
  }

  // 4. "Tarefas do Fulano"
  const person = jiraKey ? null : extractPersonFromTasks(text);
  if (person) {
    return {
      intent: 'jira-list-of',
      argv: ['jira', 'list', 'of', person],
      confidence: 'high',
      matchedBy: 'phrase+name',
      arg: person,
      description: `Tasks de ${person}`,
    };
  }

  // 5. Intents simples — frase mais longa vence
  // A frase completa também conta: a limpeza de cortesias corta "tarefas pra mim"
  // e "você tá aí", que são frases do catálogo.
  const phraseHit = [normalize(withoutWake), normalized]
    .map((t) => findLongestPhraseMatch(t, SIMPLE_INTENTS))
    .filter(Boolean)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.normPhrase.length - a.normPhrase.length)[0];
  if (phraseHit) {
    return {
      intent: phraseHit.intent.id,
      argv: phraseHit.intent.argv,
      confidence: 'high',
      matchedBy: 'phrase',
      matched: phraseHit.phrase,
      description: phraseHit.intent.description,
    };
  }

  // 6. Intents simples — keywords + context
  const kwHit = findBestKeywordMatch(normalized, SIMPLE_INTENTS);
  if (kwHit && kwHit.score >= KEYWORD_THRESHOLD) {
    return {
      intent: kwHit.intent.id,
      argv: kwHit.intent.argv,
      confidence: kwHit.score >= 1 ? 'high' : 'medium',
      matchedBy: 'keyword',
      matched: kwHit.matchedKws,
      description: kwHit.intent.description,
    };
  }

  // 7. Fallback: se só veio uma chave Jira, assume jira-view
  if (jiraKey) {
    return {
      intent: 'jira-view',
      argv: ['jira', 'view', jiraKey],
      confidence: 'low',
      matchedBy: 'arg-only',
      arg: jiraKey,
      description: 'Detalhes de uma issue',
    };
  }

  // 8. Fallback: se só veio número de PR, assume pr-view
  if (prNumber) {
    return {
      intent: 'pr-view',
      argv: ['pr', 'view', prNumber],
      confidence: 'low',
      matchedBy: 'arg-only',
      arg: prNumber,
      description: 'Detalhes de uma Pull Request',
    };
  }

  return {
    intent: null,
    argv: null,
    confidence: 'none',
    reason: 'Nenhum comando reconhecido',
  };
}

/**
 * Lista os intents disponíveis (para help e testes).
 */
export function listIntents() {
  return [
    ...SIMPLE_INTENTS.map((i) => ({
      id: i.id,
      description: i.description,
      argv: i.argv,
      needsArg: false,
    })),
    ...ARG_INTENTS.map((i) => ({
      id: i.id,
      description: i.description,
      argv: i.argv,
      needsArg: true,
      argLabel: '<chave>',
    })),
    ...PR_INTENTS.map((i) => ({
      id: i.id,
      description: i.description,
      argv: ['pr', i.sub],
      needsArg: true,
      argLabel: '<n>',
    })),
  ];
}