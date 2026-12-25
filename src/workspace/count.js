import fs from 'node:fs';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { listWorkspace } from './projects.js';

/** "Quantos projetos eu tenho e quantos têm README?": responde com números, sem abrir arquivo nenhum. */
const hasReadme = (dir) => { try { return fs.readdirSync(dir).some((n) => /^readme(\.\w+)?$/i.test(n)); } catch { return false; } };

/** @returns {{ total: boolean, readme: boolean }|null} */
export function countRequest(text) {
  const t = normalize(stripWakeWord(String(text)));
  if (!/\b(projetos|repositorios)\b/.test(t) || /\b(alterac\w*|branch\w*|commits?|pendent\w*|parad\w*|jira|tarefas?|github|issues?|notion)\b/.test(t)) return null;
  const readme = /\breadmes?\b/.test(t);
  const total = /\bquant[oa]s\b.{0,20}\b(projetos|repositorios)\b|\b(projetos|repositorios)\b.*\bquant[oa]s\b|\b(numero|total) de (projetos|repositorios)\b/.test(t);
  return total || (readme && /\b(quais|quant[oa]s|todos|algum|qual)\b/.test(t)) ? { total, readme } : null;
}

const names = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l.at(-1)}` : l[0]);
/** @returns {string} */
export function runCount({ readme }, { list = listWorkspace, has = hasReadme } = {}) {
  const all = list();
  if (!all.length) return 'Não achei projetos na sua pasta.';
  const total = all.length === 1 ? 'Há um projeto na sua pasta' : `São ${all.length} projetos na sua pasta`;
  if (!readme) return `${total}: ${names(all.slice(0, 12).map((p) => p.name))}${all.length > 12 ? `, e mais ${all.length - 12}` : ''}.`;
  const without = all.filter((p) => !has(p.path)).map((p) => p.name);
  if (!without.length) return `${total}, e todos têm README.`;
  const n = all.length - without.length;
  return `${total}. ${n ? `${n} ${n === 1 ? 'tem' : 'têm'} README` : 'Nenhum tem README'}. Sem README: ${names(without.slice(0, 8))}${without.length > 8 ? `, e mais ${without.length - 8}` : ''}.`;
}
