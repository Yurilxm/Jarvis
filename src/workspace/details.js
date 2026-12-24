import fs from 'node:fs';
import path from 'node:path';
import { runGit } from './git-info.js';
import { projectState } from './projects.js';

/** Detalhes de um projeto para consulta. Só leitura; nada é executado nem enviado. */
const README_BYTES = 64 * 1024;
const SUMMARY_CHARS = 900;
const MAX_BRANCHES = 12;
const MAX_COMMITS = 8;

const plain = (s) => s
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/<[^>]*>/g, '').replace(/[*`~]+|(?<!\w)_|_(?!\w)/g, '').replace(/\s+/g, ' ').trim();

/** Título e primeiros parágrafos, sem selos, código, tabelas nem índice. */
export function summarizeReadme(markdown) {
  const text = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, '');
  let title = '';
  const parts = [];
  let size = 0;
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => l.trim() && !/^\s*(\||[-=*_]{3,}\s*$)/.test(l));
    const heading = lines[0]?.match(/^#{1,6}\s+(.*)/);
    if (heading) {
      if (!title) title = plain(heading[1]);
      lines.shift();
    }
    if (lines.length === 0 || lines.every((l) => /^\s*([-*+]|\d+\.)\s*\[[^\]]*\]\(#/.test(l))) continue;
    const isList = lines.every((l) => /^\s*([-*+]|\d+\.)\s|^\s{2,}\S/.test(l));
    const body = isList ? lines.map((l) => `• ${plain(l.replace(/^\s*([-*+]|\d+\.)\s+/, ''))}`).filter((l) => l.length > 2).join('\n') : plain(lines.join(' '));
    if (body.length < 3) continue;
    parts.push(body);
    size += body.length;
    if (size >= SUMMARY_CHARS || parts.length >= 4) break;
  }
  const summary = parts.join('\n\n');
  return { title: title.slice(0, 120), summary: summary.length > SUMMARY_CHARS ? `${summary.slice(0, SUMMARY_CHARS).replace(/\s+\S*$/, '')}…` : summary };
}

/** README inteiro, para ler na tela. @returns {{ texto: string, cortado: boolean }|null} */
export function fullReadme(dir) {
  try {
    const name = fs.readdirSync(dir).find((n) => /^readme(\.(md|markdown|txt|rst))?$/i.test(n));
    const file = name && path.join(dir, name);
    if (!file || !fs.lstatSync(file).isFile()) return null; // atalho poderia apontar para fora do projeto
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(README_BYTES);
      const size = fs.readSync(fd, buf, 0, buf.length, 0);
      const texto = buf.toString('utf-8', 0, size).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      return texto.trim() ? { texto, cortado: fs.fstatSync(fd).size > size } : null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** @returns {{ title: string, summary: string }|null} null se não há README */
export function readReadme(dir) {
  const full = fullReadme(dir);
  return full && summarizeReadme(full.texto);
}

/** "ahead 2, behind 1" → "2 à frente, 1 atrás". */
const tracking = (s = '') => s.replace(/ahead (\d+)/, '$1 à frente').replace(/behind (\d+)/, '$1 atrás').replace('gone', 'apagada no remoto');

const lines = (out) => out.split('\n').filter(Boolean);

export async function projectDetails(project) {
  const git = (args) => runGit(project.path, args).catch(() => '');
  const [state, refs, log] = await Promise.all([
    projectState(project.path),
    git(['for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(committerdate:unix)%09%(upstream:track,nobracket)', 'refs/heads', 'refs/remotes']),
    git(['log', `-${MAX_COMMITS}`, '--format=%h%x09%ct%x09%an%x09%s']),
  ]);
  const branches = lines(refs).map((l) => {
    const [ref, date, track] = l.split('\t');
    const remote = ref.startsWith('refs/remotes/');
    return { nome: ref.replace(/^refs\/(heads|remotes)\//, ''), remota: remote, data: Number(date) * 1000 || null, situacao: tracking(track) };
  }).filter((b) => !(b.remota && b.nome.endsWith('/HEAD')));
  const local = new Set(branches.filter((b) => !b.remota).map((b) => b.nome));
  // Remota com o mesmo nome de uma local não traz novidade
  const relevant = branches.filter((b) => !b.remota || !local.has(b.nome.split('/').slice(1).join('/')));
  return {
    nome: project.name,
    branch: state?.branch ?? null,
    alteracoes: state?.changes ?? 0,
    readme: readReadme(project.path),
    branches: relevant.slice(0, MAX_BRANCHES),
    outrasBranches: Math.max(0, relevant.length - MAX_BRANCHES),
    commits: lines(log).map((l) => {
      const [hash, date, author, ...subject] = l.split('\t');
      return { hash, data: Number(date) * 1000 || null, autor: author, titulo: subject.join(' ') };
    }),
  };
}
