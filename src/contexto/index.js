import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { parseGithubUrl, looksLikeUrl } from './url.js';
import { withClone } from './clone.js';
import { walk } from './walk.js';
import { buildExclusion, sanitizeText } from './sanitize.js';
import { renderContext } from './render.js';
import { extractStack } from './extractors/stack.js';
import { extractTests } from './extractors/tests.js';
import { extractCi } from './extractors/ci.js';
import { extractGit, safeGit } from './extractors/git.js';
import { extractEnv } from './extractors/env.js';
import { extractReadme } from './extractors/readme.js';
import { extractStats } from './extractors/stats.js';

export const DEFAULT_MAX_CHARS = 20000;
export const DEFAULT_MAX_COMMITS = 50;
const MAX_READ_BYTES = 200 * 1024;

/**
 * Lê só arquivos que o walk listou, que não são links nem sensíveis.
 * @returns {(rel: string) => string|null}
 */
function createReader(root, files) {
  const allowed = new Set(files.map((f) => f.path));
  return (rel) => {
    if (!allowed.has(rel)) return null;
    try {
      const fd = fs.openSync(path.join(root, rel), 'r');
      try {
        const buf = Buffer.alloc(MAX_READ_BYTES);
        return buf.toString('utf-8', 0, fs.readSync(fd, buf, 0, MAX_READ_BYTES, 0));
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return null;
    }
  };
}

/**
 * Analisa uma pasta, só lendo arquivos, e devolve o Markdown.
 *
 * @param {string} root
 * @param {{ name: string, source: string, maxChars?: number, maxCommits?: number, date?: Date }} opts
 * @returns {{ markdown: string, removed: number }}
 */
export function analyzeDirectory(root, opts) {
  const { name, source, maxChars = DEFAULT_MAX_CHARS, maxCommits = DEFAULT_MAX_COMMITS, date = new Date() } = opts;
  const isGit = safeGit(root, ['rev-parse', '--is-inside-work-tree']) === 'true';
  const ignoredByGit = isGit
    ? (safeGit(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']) || '').split('\0').filter(Boolean)
    : [];

  const { files, skipped } = walk(root, { isExcluded: buildExclusion(root, ignoredByGit) });
  const ctx = { root, files, isGit, maxCommits, read: createReader(root, files) };

  const notAnalyzed = [
    'O código não foi executado: testes, scripts e instalação não foram verificados.',
    'O conteúdo dos arquivos de código não foi lido, só manifestos, workflows, README e .env.example.',
    ...(skipped.dirs.length ? [`Pastas de dependências e build: ${skipped.dirs.slice(0, 10).join(', ')}`] : []),
    ...(skipped.ignored ? [`${skipped.ignored} item(ns) sensíveis ou ignorados pelo projeto, como .env`] : []),
    ...(skipped.symlinks ? [`${skipped.symlinks} link(s) simbólico(s)`] : []),
    ...(skipped.truncated ? ['Projeto grande demais: parte dos arquivos ficou de fora.'] : []),
  ];

  // Limpa antes de cortar: o corte poderia dividir um segredo e escondê-lo do filtro.
  let removed = 0;
  const clean = (text) => {
    const r = sanitizeText(text);
    removed += r.removed;
    return r.text;
  };
  const sections = [extractStack, extractStats, extractTests, extractCi, extractEnv, extractGit]
    .map((extract) => extract(ctx))
    .map((s) => ({ ...s, lines: clean(s.lines.join('\n')).split('\n') }));
  const readme = extractReadme(ctx);
  readme.text = clean(readme.text);
  if (removed) notAnalyzed.push('Trechos com aparência de segredo foram removidos.');

  const markdown = renderContext({ name, source, date: date.toLocaleDateString('pt-BR'), sections, readme, notAnalyzed, maxChars });
  return { markdown, removed };
}

/** Dono e nome a partir do remote origin, se for do GitHub. */
export function identifyLocal(root) {
  try {
    const { owner, repo } = parseGithubUrl(safeGit(root, ['remote', 'get-url', 'origin']) || '');
    return { owner, repo };
  } catch {
    return { owner: 'local', repo: path.basename(root).replace(/[^\p{L}\p{N}._-]/gu, '-') || 'projeto' };
  }
}

/**
 * Gera o contexto de uma URL do GitHub ou de uma pasta local.
 *
 * @param {string} target
 * @param {{ maxChars?: number, maxCommits?: number, token?: string }} [opts]
 * @returns {Promise<{ markdown: string, removed: number, owner: string, repo: string, isPublic: boolean }>}
 */
export async function generateContext(target, opts = {}) {
  if (looksLikeUrl(target) || target.startsWith('-')) {
    const repo = parseGithubUrl(target);
    return withClone(repo, { depth: opts.maxCommits ?? DEFAULT_MAX_COMMITS, token: opts.token }, async (dir, { isPrivate }) => ({
      ...analyzeDirectory(dir, { ...opts, name: `${repo.owner}/${repo.repo}`, source: repo.url.replace(/\.git$/, '') }),
      owner: repo.owner,
      repo: repo.repo,
      isPublic: !isPrivate,
    }));
  }

  const root = path.resolve(target);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`Pasta não encontrada: ${root}`);
  const id = identifyLocal(root);
  return {
    ...analyzeDirectory(root, { ...opts, name: id.owner === 'local' ? id.repo : `${id.owner}/${id.repo}`, source: 'pasta local' }),
    ...id,
    isPublic: false, // pode ter código que nunca saiu desta máquina
  };
}

/** Pasta de saída padrão: ~/.jarvis-dev/contexts/<dono>__<repo> */
export function contextDir({ owner, repo }) {
  return dataPath('contexts', `${owner}__${repo}`);
}

/**
 * PROMPT.md: objetivo, instruções e contexto, pronto para colar em uma IA.
 * @param {{ markdown: string, goal: string, rules?: string }} parts
 * @returns {string}
 */
export function buildGoalPrompt({ markdown, goal, rules }) {
  return [
    '# Objetivo', '', goal.trim(), '',
    '# Instruções', '',
    '- Use o contexto abaixo como ponto de partida e confirme no código antes de alterar.',
    '- O que está em "Documentação declarada" e "Interpretação da IA" não foi verificado.',
    '- Siga o estilo e a estrutura que o projeto já tem.',
    '- Se faltar informação para decidir, pergunte.',
    ...(rules ? ['', '# Regras', '', rules.trim()] : []),
    '', '---', '', markdown,
  ].join('\n');
}
