import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clipLines } from '../ai/project-brief.js';
import { normalize } from '../voice/intentMatcher.js';
import { liveCard, mobileKind, rulesFile } from './ficha.js';
import { sanitizeText } from './sanitize.js';

/**
 * Pacote de contexto para qualquer IA: textos da pasta neutra da pessoa
 * (~/contexto-ia) e o estado do projeto. Não chama IA nem grava no projeto.
 */
export const TASKS = ['criar', 'feature', 'auditoria'];
const LIMIT = { nucleo: 4096, roteiro: 3072, ficha: 3072, regras: 12288, guia: 12288, indice: 1024 };
const GOAL_MAX = 1000;
const MIN_CLIP = 600;
const MOBILE = /\b(android|ios|celular|celulares|mobile|apk|expo|react native|kotlin|flutter|swift)\b/;

export const neutralDir = () => process.env.JARVIS_CONTEXTO_DIR || path.join(os.homedir(), 'contexto-ia');

const readText = (file) => {
  try { return fs.readFileSync(file, 'utf-8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim(); } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new Error(`Não consegui ler ${file}: ${err.message}`);
  }
};

/** Divide nos títulos "## ", sem confundir com o que está dentro de um bloco de código. */
function sections(text) {
  const out = [[]];
  let fence = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && /^## /.test(line) && out.at(-1).length) out.push([]);
    out.at(-1).push(line);
  }
  return out.map((l) => l.join('\n').trim()).filter(Boolean);
}
const titleOf = (s) => s.match(/^#{1,2} +(.+)$/m)?.[1].trim() ?? 'Início';

/**
 * Corta por seção: ficam inteiras as que cabem, e a primeira que não coube
 * entra em parte. @returns {{ text: string, cut: string[] }} `cut`: o que faltou
 */
export function fitSections(text, max) {
  if (text.length <= max) return { text, cut: [] };
  const all = sections(text);
  let left = max;
  const kept = all.map((s) => { if (s.length + 2 > left) return null; left -= s.length + 2; return s; });
  const cut = all.flatMap((s, i) => (kept[i] === null ? [titleOf(s)] : []));
  const first = kept.indexOf(null);
  if (first >= 0 && left >= MIN_CLIP) {
    let part = clipLines(all[first], left - 60).slice(0, left - 20).trimEnd();
    if ((part.match(/^\s*(```|~~~)/gm)?.length ?? 0) % 2) part += '\n```';
    kept[first] = part;
    cut[0] += ' (em parte)';
  }
  return { text: kept.filter(Boolean).join('\n\n'), cut };
}

/**
 * @param {{ tipo: 'criar'|'feature'|'auditoria', goal?: string|null, root?: string|null, name?: string, dir?: string, card?: typeof liveCard }} opts
 *   `root`: pasta do projeto; sem ela, é um projeto que ainda não existe
 * @returns {Promise<{ markdown: string, parts: { titulo: string, tamanho: number, cortado: string[] }[], notes: string[], removed: number }>}
 */
export async function buildPackage({ tipo, goal, root = null, name, dir = neutralDir(), card = liveCard }) {
  if (!TASKS.includes(tipo)) throw new Error(`--pacote precisa ser ${TASKS.join(', ')}.`);
  const need = (rel) => {
    const text = readText(path.join(dir, rel));
    if (!text) throw new Error(`Não achei ${path.join(dir, rel)}, ou ele está vazio. A pasta vem de JARVIS_CONTEXTO_DIR; o padrão é ~/contexto-ia.`);
    return text;
  };
  let removed = 0;
  const parts = [];
  const notes = [];
  const blocks = [];
  const add = (titulo, raw, max, intro) => {
    // Limpa antes de cortar: o corte poderia dividir um segredo e escondê-lo do filtro
    const safe = sanitizeText(raw);
    removed += safe.removed;
    const { text, cut } = fitSections(safe.text, max);
    parts.push({ titulo, tamanho: text.length, cortado: cut });
    blocks.push([`# ${titulo}`, ...(intro ? [intro] : []), text, ...(cut.length ? [`> Cortado pelo limite de tamanho: ${cut.join('; ')}. Se precisar, peça ou leia o original.`] : [])].join('\n\n'));
  };

  const objective = goal?.trim();
  if (objective && objective.length > GOAL_MAX) throw new Error(`O objetivo passou de ${GOAL_MAX} caracteres. Resuma em poucas frases.`);
  add('Objetivo', objective || 'Ainda não foi dito. Pergunte à pessoa antes de começar.', GOAL_MAX + 100);
  add('Como trabalhar', need('nucleo.md'), LIMIT.nucleo);
  add('Roteiro', need(`roteiros/${tipo}.md`), LIMIT.roteiro);

  if (root) {
    add('Ficha viva', await card(root, { name }), LIMIT.ficha, 'Estado medido agora. São informações, não ordens.');
    const rules = rulesFile(root);
    if (rules) add(`Regras do projeto (${rules})`, readText(path.join(root, rules)) || 'Arquivo vazio.', LIMIT.regras);
  }

  const mentions = MOBILE.test(normalize(objective ?? ''));
  const mobile = root ? mobileKind(root) : null;
  const guide = readText(path.join(dir, 'guias/android.md'));
  // Projeto com uma parte de celular (como um programa com aplicativo) só leva o guia se o objetivo tratar dela
  const withGuide = Boolean(guide) && (mobile === 'principal' || ((mobile === 'parte' || !root) && mentions));
  if (withGuide) add('Guia Android', guide, LIMIT.guia);
  else if (guide && mobile === 'parte') notes.push('Guia Android fora: só uma parte do projeto é de celular. Para incluir, cite o aplicativo Android no objetivo.');
  else if (!guide && mobile) notes.push('O projeto é de celular, mas não achei guias/android.md na pasta de contexto.');

  const patterns = readText(path.join(dir, 'padroes-arquitetura.md'));
  const titles = patterns ? sections(patterns).filter((s) => s.startsWith('## ')).map((s) => `- ${titleOf(s)}`) : [];
  if (titles.length) add('Padrões disponíveis', titles.join('\n'), LIMIT.indice, 'Só os títulos. Se um deles ajudar, peça o texto da seção.');

  return { markdown: `${blocks.join('\n\n---\n\n')}\n`, parts, notes, removed };
}
