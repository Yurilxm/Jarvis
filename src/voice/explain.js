import { COMMAND_CATALOG, commandHelp } from '../commands/menu.js';
import { normalize } from './intentMatcher.js';

/** "O que fazem o review, o check e o UX?": resposta pronta, sem a IA inventar. */

/** O que se diz em voz alta. Os outros usam o resumo do menu. */
const SPOKEN = {
  review: 'lê as alterações que você ainda não commitou e aponta erros, com arquivo e linha. Usa a IA e não muda nada',
  'review-project': 'faz a mesma revisão no projeto inteiro, mesmo sem alterações pendentes',
  docs: 'lê o código e escreve ou atualiza o README com a IA. Mostra o texto antes de salvar',
  'docs-changelog': 'atualiza o CHANGELOG a partir dos commits',
  ux: 'analisa as telas do projeto: se é fácil de usar, acessível e se funciona no celular. Usa a IA e não muda nada',
  analyze: 'analisa a arquitetura: como o projeto está organizado, os riscos e o que melhorar primeiro. Usa a IA e não muda nada',
  check: 'procura senhas esquecidas no código e dependências com falhas de segurança conhecidas',
  commit: 'lê o que mudou, sugere a mensagem e faz o commit depois que você aprova',
  contexto: 'junta o essencial do projeto em um arquivo, para colar em outra IA',
  checkup: 'mostra o que merece atenção hoje: e-mails, tarefas, projetos e credenciais vencendo',
  auditoria: 'testa o Jarvis de verdade: vê se cada parte responde, quais frases falharam, roda os testes e procura falhas de segurança. Não muda nada; para corrigir, abre o agente com a sua aprovação',
  agente: 'abre o Claude Code em um projeto. Ele planeja primeiro e pergunta antes de alterar',
  'email-quarentena': 'tira e-mails da entrada e guarda na pasta Jarvis Quarentena, também no Yahoo. Nada é apagado: você pode trazer de volta, ou pedir para excluir, e aí vão para a lixeira',
  today: 'junta suas tarefas, pull requests e a situação do projeto no dia',
  undo: 'desfaz o último commit e mantém suas alterações',
};

/** Como o Whisper escreve os nomes. */
const HEARD = {
  review: 'review reviu revil rewiew reviwer riviu', docs: 'docs doc doque dox', ux: 'ux uex eux yux ex x', analyze: 'analyze analise analyse analaize analisa analaise', check: 'check cheque chek tcheck xeque checa',
  'email-quarentena': 'quarentena', checkup: 'checkup', auditoria: 'auditoria', contexto: 'contexto', agente: 'agente',
};
const WEAK = /^(ex|x|doque|analisa|checa|xeque|quarentena|agente|contexto)$/; // também são palavras comuns
const SAID = new Map(Object.entries(HEARD).flatMap(([id, list]) => list.split(' ').map((w) => [w, id])));
for (const e of COMMAND_CATALOG) {
  const name = e.label.replace(/^jarvis /, '');
  if (!name.includes(' ') && !SAID.has(name)) SAID.set(name, e.id);
}
const PAIRS = [[/\breview (do )?projeto( inteiro)?\b/g, 'review-project'], [/\bdocs? changelog\b/g, 'docs-changelog'], [/\bcheck up\b/g, 'checkup'], [/\bu x\b/g, 'ux']];

const ASKS = /\b(expli\w*|(para|pra) que servem?|como funcionam?|qual (e )?a diferenca|o que .{0,60}\b(faz|fazem|significam?)|o que (e|sao) (o|os|a|as)?|quero saber)\b/;
const REFERS = /\b(esses|desses|os|estes) comandos?\b|\b(eu|que) (falei|perguntei|disse)\b/;

/** @returns {string[]} ids dos comandos citados, na ordem */
export function namedCommands(text) {
  let t = ` ${normalize(text).replace(/-/g, ' ')} `;
  const found = [];
  for (const [re, id] of PAIRS) t = t.replace(re, () => { found.push([0, id]); return ' '; });
  const sure = /\b(comandos?|jarvis)\b/.test(t);
  const words = t.trim().split(/\s+/);
  const hits = words.map((w, i) => [i, SAID.get(w), WEAK.test(w)]).filter(([, id]) => id);
  const strong = hits.some(([, , weak]) => !weak);
  // "ex" só é UX ao lado de outro comando ou depois de "comando"
  for (const [i, id, weak] of hits) if (!weak || sure || strong || id === 'email-quarentena') found.push([i, id]);
  return [...new Set(found.map(([, id]) => id))];
}

const KEEP_MS = 5 * 60 * 1000;
let last = { at: 0, ids: [] };
export const forgetCommands = () => { last = { at: 0, ids: [] }; };

/**
 * @param {string} text
 * @returns {{ ids: string[], speech: string }|null} null se não é uma pergunta sobre comandos
 */
export function explainCommands(text, now = Date.now()) {
  const t = normalize(text);
  if (!ASKS.test(t)) return null;
  let ids = namedCommands(text);
  // "O que é um commit?" é pergunta geral: a IA explica melhor
  if (ids.length === 1 && /\bo que (e|sao|significa) (um|uma)\b/.test(t) && !/\b(comando|jarvis)\b/.test(t)) return null;
  if (ids.length) last = { at: now, ids };
  else if (REFERS.test(t) && now - last.at < KEEP_MS) ids = last.ids;
  if (!ids.length) return null;
  const parts = ids.map((id) => {
    const entry = COMMAND_CATALOG.find((e) => e.id === id);
    const name = entry.label.replace(/^jarvis /, '').replace(/^ux$/, 'UX');
    const what = SPOKEN[id] ?? commandHelp(entry).resumo.replace(/^./, (c) => c.toLowerCase());
    return `${name}: ${what}.`;
  });
  return { ids, speech: parts.join(' ') };
}
