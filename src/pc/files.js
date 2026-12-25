import { spawn } from 'node:child_process';
import { handsOff } from '../utils/hands-off.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';

/** Acha arquivos da pessoa pelo nome. Programa ou script nunca é aberto: só mostrado na pasta. */
const PLACES = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music', 'OneDrive'];
const SKIP = /^(node_modules|\.git|\.gradle|build|dist|venv|\.venv|__pycache__|AppData)$|^[.$]/i;
const OPENABLE = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|txt|md|csv|rtf|png|jpe?g|gif|webp|bmp|heic|mp3|wav|m4a|flac|mp4|mkv|mov|avi|webm|zip|psd|cdr|ai|epub)$/i;
const KINDS = { foto: /\.(png|jpe?g|gif|webp|bmp|heic)$/i, print: /\.(png|jpe?g)$/i, video: /\.(mp4|mkv|mov|avi|webm)$/i, musica: /\.(mp3|wav|m4a|flac)$/i, pdf: /\.pdf$/i, planilha: /\.(xlsx?|csv|ods)$/i, documento: /\.(docx?|pdf|odt|txt)$/i, download: /./ };
const MAX_FILES = 80000;

const LITTLE = /^(de|da|do|o|a|os|as|que|com|meu|minha|chamado|chamada|nome|alguma?|coisa|assim|acho|tipo|um|uma|outro|outra|e|eu|esta|ta|algum|lugar)$/;
const NAMED = /(?:chamad[oa]s?(?: de)?|com o nome(?: de)?|nome (?:e|eh)|outr[oa] (?:e|eh))\s+(.+?)(?=\s+(?:e )?alguma coisa|\s+(?:e )?(?:o )?outr[oa]\b|\s+um fala|\s+(?:tipo|que)\b|$)/g;

/** "Dois arquivos: um chamado contexto, outro é contexto mobile". @returns {string[][]} */
function severalNames(t) {
  if (!/\barquivos\b/.test(t)) return [];
  const names = [...t.matchAll(NAMED)].map((m) => m[1].split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !LITTLE.test(w)).slice(0, 4)).filter((w) => w.length);
  return [...new Map(names.map((n) => [n.join(' '), n])).values()].slice(0, 4);
}

/** @returns {{ acao: 'achar'|'abrir', palavras: string[], nomes?: string[][], tipo?: string, ultimo?: boolean }|null} */
export function fileRequest(text) {
  const t = normalize(stripWakeWord(text));
  const nomes = severalNames(t);
  if (nomes.length && /\b(ach\w+|encontr\w+|procur\w+|busc\w+|cade|onde)\b/.test(t)) return { acao: 'achar', palavras: nomes[0], ...(nomes.length > 1 ? { nomes } : {}) };
  if (/\b(emails?|projetos?|commits?|branch(es)?|repositorio|celular|telefone|extensao|quarentena|codigo)\b|\bnao\b/.test(t)) return null;
  const last = t.match(/\bultim[oa] (foto|imagem|print|video|musica|pdf|planilha|documento|download|arquivo)( (?:que|baixad\w).*)?/);
  const verb = t.match(/\b(abr\w+|mostr\w+|ach\w+|encontr\w+|procur\w+|busc\w+|cade|onde (?:esta|ta|fica|foi))\b/);
  if (!verb) return null;
  const acao = /^(abr|mostr)/.test(verb[1]) ? 'abrir' : 'achar';
  if (last) return { acao, palavras: [], tipo: { imagem: 'foto', arquivo: 'download' }[last[1]] ?? last[1], ultimo: true };
  const m = t.match(/\b(arquivo|pdf|planilha|documento|foto|video)\b(?: (?:chamad[oa]|com nome|com o nome|de nome|d[aeo]s?|que chama))?\s+(.+)$/);
  if (!m) return null;
  const palavras = m[2].replace(/\b(pra mim|para mim|por favor|ai|la|aqui|no (meu )?(pc|computador)|do (meu )?(pc|computador))\b/g, ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !/^(de|da|do|o|a|os|as|que|com|meu|minha|chamado|chamada|nome)$/.test(w));
  return palavras.length ? { acao, palavras, ...(m[1] !== 'arquivo' ? { tipo: m[1] } : {}) } : null;
}

/** Sem travar: a mesma linha de execução cuida do painel e do microfone. */
export async function searchFiles({ palavras, tipo, ultimo }, { home = os.homedir(), extra = [], maxMs = 5000, now = Date.now } = {}) {
  const roots = tipo === 'download' ? ['Downloads'] : tipo === 'print' ? ['Pictures', 'OneDrive', 'Desktop'] : PLACES;
  const queue = [...roots.map((p) => path.join(home, p)), ...(ultimo ? [] : extra)].map((dir) => ({ dir, depth: 0 }));
  const limit = now() + maxMs;
  const found = [];
  let seen = 0;
  while (queue.length && seen < MAX_FILES && now() < limit) {
    const { dir, depth } = queue.shift();
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (SKIP.test(e.name) || /^(desktop\.ini|thumbs\.db)$/i.test(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 6) queue.push({ dir: full, depth: depth + 1 }); continue; }
      if (!e.isFile()) continue;
      seen += 1;
      if (tipo && KINDS[tipo] && !KINDS[tipo].test(e.name)) continue;
      const name = normalize(e.name.replace(/[_\-.]+/g, ' '));
      if (palavras.every((w) => name.includes(w))) {
        try { found.push({ nome: e.name, caminho: full, em: (await fs.promises.stat(full)).mtimeMs, exato: name.split(' ').length }); } catch { /* sumiu no meio */ }
      }
    }
  }
  return found.sort((a, b) => (ultimo ? 0 : a.exato - b.exato) || b.em - a.em);
}

const start = (args) => new Promise((resolve) => {
  if (handsOff()) { resolve(false); return; }
  const child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: true });
  child.once('error', () => resolve(false));
  child.once('spawn', () => { child.unref(); resolve(true); });
});

/** @returns {Promise<string>} a resposta */
export async function runFile(r, deps = {}) {
  const { search = searchFiles, run = start, windows = process.platform === 'win32', extra = [] } = deps;
  if (!windows) return 'Isso só funciona no Windows.';
  if (r.nomes) {
    const answers = [];
    for (const palavras of r.nomes) answers.push(await runFile({ acao: 'achar', palavras }, deps));
    return answers.join(' ');
  }
  const found = await search(r, { extra });
  const [first] = found;
  if (!first) return `Não achei ${r.ultimo ? 'nada desse tipo' : `arquivo com ${r.palavras.join(' ')} no nome`} nas suas pastas.`;
  const open = r.acao === 'abrir' && OPENABLE.test(first.nome);
  if (!(await run([open ? `"${first.caminho}"` : `/select,"${first.caminho}"`]))) return 'Achei, mas não consegui abrir.';
  const more = found.length > 1 && !r.ultimo ? ` Há mais ${found.length - 1} parecidos.` : '';
  return `${open ? 'Abri' : 'Achei e mostrei na pasta'}: ${first.nome}, em ${path.basename(path.dirname(first.caminho))}.${more}`;
}
