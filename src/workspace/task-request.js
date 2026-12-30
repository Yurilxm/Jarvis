import { buildPackage } from '../contexto/pacote.js';
import { copyToClipboard } from '../transcribe/clipboard.js';
import { recall } from '../voice/context.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { saveRequest } from './agent-request.js';
import { findMention } from './mention.js';

/**
 * "Quero uma feature nova no topx": abre o agente no projeto, com o roteiro certo.
 * "Copia o pacote do topx": o mesmo contexto, para colar em outra IA.
 * "Faz uma auditoria" continua sendo a do Jarvis, que testa sem IA; a do agente é
 * "quero uma auditoria no topx" ou "com o agente".
 */
const FEATURE = 'features?|fitures?|fetures?|fitchers?|fichers?|funcionalidades?|melhorias?';
const WANT = '(?:quero|queria|preciso(?: de)?|gostaria de|vamos|bora) ';
const MAKE = '(?:cria|criar|crie|faz|fazer|faca|ter|comeca|comecar|inicia|iniciar|adiciona|adicionar|implementa|implementar|planeja|planejar|monta|montar) ';
const ONE = '(?:(?:uma?|a|as|umas|outra|nova|novas) )*';
const NEW = new RegExp(`^(?:eu )?(?:${WANT}(?:${MAKE})?|${MAKE})${ONE}(${FEATURE})\\b`);
const AUDIT = new RegExp(`^(?:eu )?(?:(${WANT})(?:${MAKE})?|${MAKE})${ONE}auditoria\\b`);
const REVIEW = new RegExp(`^(?:eu )?${WANT}auditar\\b`);
const COPY = /^(?:eu )?(?:(?:quero|queria|preciso) )?(?:copi|ger|mont|prepar)(?:a|ar|e) (?:(?:um|o|meu) )?pacote\b/;
/** Logo depois do nome, muda o assunto: "uma feature branch", "uma auditoria no Jira". */
const OTHER = /\b(branch|commit|jira|notion|pull request|pr|readme|todos|todas)\b/;
const EMPTY = /^(?:(?:nova|novas|novo|para mim|pra mim|por favor|agora|ai|aqui|hoje|la|com o agente|com a ia|usando o agente)(?:\s|$))+/i;
/** Rodeio antes do pedido. O "quero" fica: é ele que diz qual auditoria é. */
const HEAD = /^(?:(?:oi|ei|entao|agora|ai|ta|ok|beleza|por favor|voce (?:pode|consegue)|pode|consegue|tem como(?: voce)?) )+/;
const slim = (p) => (p ? { name: p.name, path: p.path } : undefined);

/** O que vem depois da palavra: "para mostrar o ranking", "de cupom". */
function detailOf(text, word) {
  const rest = text.match(new RegExp(`(?<!\\p{L})(?:${word})(?!\\p{L})[\\s,:]*(.*)$`, 'iu'))?.[1] ?? '';
  let out = rest.trim().replace(/[\s.,!?;:]+$/, '');
  out = out.replace(EMPTY, '').replace(/^[\s,:.]+/, '').replace(/\s+(?:por favor|com o agente|com a ia)$/i, '');
  return out.length >= 6 && out.length <= 450 ? out : null;
}

/** @returns {{ acao: 'abrir'|'copiar', roteiro: 'feature'|'auditoria', projeto?: { name: string, path: string }, objetivo?: string }|null} */
export function taskRequest(text, { projects = [] } = {}) {
  const said = stripWakeWord(String(text)).replace(/\s+/g, ' ').trim();
  const mention = findMention(said, projects);
  let { project } = mention;
  let clean = mention.text;
  // "No Jarvis" costuma ser o assistente, mas uma funcionalidade nova só cabe no projeto
  const own = /\s+(?:n[oa]|d[oa]) jarvis\b/i;
  const mine = !project && own.test(clean) ? projects.find((p) => /^jarvis$/i.test(p.name)) : undefined;
  if (mine) clean = clean.replace(own, '');
  const t = normalize(clean).replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim().replace(HEAD, '');
  const m = [[COPY, 'copiar'], [NEW, 'feature'], [AUDIT, 'auditoria'], [REVIEW, 'auditar']].map(([re, kind]) => ({ kind, hit: t.match(re) })).find((x) => x.hit);
  if (!m || OTHER.test(t.slice(m.hit[0].length, m.hit[0].length + 25))) return null;
  if (m.kind === 'copiar') {
    if (!project && !mine && !/\b(ia|contexto|projeto|feature|auditoria)\b/.test(t)) return null;
    return { acao: 'copiar', roteiro: /\bauditoria\b/.test(t) ? 'auditoria' : 'feature', ...((project ??= mine) ? { projeto: slim(project) } : {}) };
  }
  if (m.kind === 'feature') {
    const detail = detailOf(clean, FEATURE);
    const better = /^melhoria/.test(m.hit[1]);
    return { acao: 'abrir', roteiro: better ? 'auditoria' : 'feature', ...((project ??= mine) ? { projeto: slim(project) } : {}), ...(detail ? { objetivo: `Criar uma ${better ? 'melhoria' : 'funcionalidade'} ${detail}` } : {}) };
  }
  // Sem dizer o projeto, "auditoria" é a do próprio Jarvis
  const agent = /\bcom (?:o agente|a ia)\b/.test(t);
  if (!project && !(mine && agent)) return null;
  if (m.kind === 'auditoria' && !m.hit[1] && !agent) return null;
  const detail = detailOf(clean, m.kind);
  return { acao: 'abrir', roteiro: 'auditoria', projeto: slim(project ?? mine), ...(detail ? { objetivo: `${m.kind === 'auditar' ? 'Auditar' : 'Fazer uma auditoria'} ${detail}` } : {}) };
}

const NO_GOAL = {
  feature: 'Perguntar à pessoa qual é a funcionalidade nova e planejar junto com ela.',
  auditoria: 'Fazer uma auditoria deste projeto. Listar os achados por gravidade, com arquivo e linha, sem corrigir nada.',
};

/** @returns {Promise<{ fala: string, linhas?: string[] }|{ pergunta: string, pedido: object }>} */
export async function runTaskRequest(r, { confirmed = false, openWindow, build = buildPackage, copy = copyToClipboard, save = saveRequest } = {}) {
  const projeto = r.projeto ?? slim(recall('projeto')?.project);
  if (!projeto) return { fala: r.acao === 'copiar' ? 'De qual projeto? Diga, por exemplo: copia o pacote do topx.' : 'Em qual projeto? Diga, por exemplo: quero uma feature nova no topx.' };
  if (r.acao === 'copiar') {
    const { markdown, parts, notes } = await build({ tipo: r.roteiro, goal: null, root: projeto.path, name: projeto.name });
    await copy(markdown);
    const cut = parts.filter((p) => p.cortado.length).map((p) => p.titulo);
    return {
      fala: `Copiei o pacote de ${r.roteiro} do ${projeto.name}. Cole na IA e escreva o objetivo.${cut.length ? ` Uma parte não coube inteira: ${cut.join(', ')}.` : ''} Nada foi enviado.`,
      linhas: [...parts.map((p) => `${p.titulo}: ${p.tamanho.toLocaleString('pt-BR')} caracteres`), ...parts.filter((p) => p.cortado.length).map((p) => `${p.titulo} foi cortado. Faltou: ${p.cortado.join('; ')}`), ...notes],
    };
  }
  if (!confirmed) {
    const what = r.objetivo ? `planejar: ${r.objetivo}` : r.roteiro === 'feature' ? 'planejar uma funcionalidade nova' : 'fazer uma auditoria, sem alterar nada';
    return { pergunta: `Abro o agente no ${projeto.name} para ${what}? O pacote de contexto e o código que ele ler vão para a IA dele.`, pedido: { ...r, projeto } };
  }
  const id = save({ projeto: projeto.name, pasta: projeto.path, tipo: r.roteiro, objetivo: r.objetivo ?? NO_GOAL[r.roteiro] });
  const { ok } = openWindow(['agente', '--pedido', id, '--no-sync'], projeto.path, 'new-window');
  return { fala: ok ? `Abri uma janela com o agente no ${projeto.name}. Ele apresenta um plano antes de escrever.` : 'Não consegui abrir a janela do agente.' };
}
