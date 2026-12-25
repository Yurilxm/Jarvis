import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { sanitizeText } from '../contexto/sanitize.js';
import { readClipboard } from '../transcribe/clipboard.js';
import { normalize } from '../voice/intentMatcher.js';

/**
 * Base de contexto: textos que a pessoa escreveu sobre si, o trabalho e as
 * tecnologias que usa. Vai junto em toda tarefa do agente de código, e só
 * nela. Fica em ~/.jarvis-dev, nunca no repositório.
 */
export const contextDir = () => dataPath('base');
const NOTES = 'anotacoes.md';
const TEXT = /\.(md|txt)$/i;
const MAX_FILE = 200 * 1024;
const MAX_TOTAL = 60000;
/** Só interessa em projeto de celular: não ocupa espaço nos outros. */
const MOBILE = /\b(mobile|android|ios|celular|flutter|react native|expo|kotlin|swift)\b/;

/** @returns {{ nome: string, caminho: string, tamanho: number }[]} */
export function listContext() {
  let names;
  try { names = fs.readdirSync(contextDir(), { withFileTypes: true }); } catch { return []; }
  return names.filter((e) => e.isFile() && TEXT.test(e.name)).map((e) => {
    const caminho = path.join(contextDir(), e.name);
    return { nome: e.name, caminho, tamanho: fs.statSync(caminho).size };
  }).sort((a, b) => a.nome.localeCompare(b.nome));
}

export function ensureContextDir() {
  fs.mkdirSync(contextDir(), { recursive: true, mode: 0o700 });
  return contextDir();
}

/** Copia um arquivo para a base. O original fica onde está. @returns {{ nome: string, trocado: boolean }} */
export function addContext(file) {
  const from = path.resolve(file);
  let stat;
  try { stat = fs.statSync(from); } catch { throw new Error(`Não achei o arquivo ${file}.`); }
  if (!stat.isFile() || !TEXT.test(from)) throw new Error('A base aceita arquivos .md ou .txt. No Word, use Salvar como e escolha Texto sem formatação.');
  if (stat.size > MAX_FILE) throw new Error('Esse arquivo é grande demais para a base (máximo de 200 KB).');
  const text = fs.readFileSync(from, 'utf-8');
  if (text.includes('\0') || text.includes('\uFFFD')) throw new Error('Não consegui ler o texto. Salve o arquivo em UTF-8 e tente de novo.');
  const to = path.join(ensureContextDir(), path.basename(from));
  const trocado = fs.existsSync(to);
  if (trocado && path.resolve(to) !== from) fs.copyFileSync(to, `${to}.anterior`);
  if (path.resolve(to) !== from) fs.writeFileSync(to, text, { encoding: 'utf-8', mode: 0o600 });
  return { nome: path.basename(to), trocado };
}

/** "Anota na minha base que eu uso Next.js". */
export function addNote(text) {
  const note = sanitizeText(String(text).replace(/\s+/g, ' ').trim().slice(0, 500)).text;
  if (note.length < 3) throw new Error('O que eu anoto?');
  const file = path.join(ensureContextDir(), NOTES);
  fs.appendFileSync(file, `${fs.existsSync(file) ? '' : '# Anotações\n\n'}- ${note.replace(/^./, (c) => c.toUpperCase())}\n`, { encoding: 'utf-8', mode: 0o600 });
}

/** Um prompt ou texto comprido, com as linhas como vieram. @returns {{ nome: string, trocado: boolean }} */
export function addText(text, name) {
  const clean = sanitizeText(String(text).replace(/\r\n/g, '\n').trim()).text;
  if (clean.length < MIN_TEXT) throw new Error('Esse texto é curto demais. Para uma frase, use: anota na minha base que…');
  if (Buffer.byteLength(clean) > MAX_FILE) throw new Error('Esse texto é grande demais para a base (máximo de 200 KB).');
  const file = path.join(ensureContextDir(), `${nameFor(clean, name)}.md`);
  const trocado = fs.existsSync(file);
  if (trocado) fs.copyFileSync(file, `${file}.anterior`);
  fs.writeFileSync(file, `${clean}\n`, { encoding: 'utf-8', mode: 0o600 });
  return { nome: path.basename(file), trocado };
}
const MIN_TEXT = 15;
const slug = (s) => normalize(String(s)).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
/** O nome dito, ou as primeiras palavras do texto. "anotacoes" é o arquivo das notas curtas. */
export const nameFor = (text, name) => {
  const wanted = slug(name ?? '') || slug(String(text).trim().split('\n')[0].split(/\s+/).slice(0, 6).join(' ')) || 'texto';
  return /^(anotacoes|con|prn|aux|nul|com\d|lpt\d)$/.test(wanted) ? `texto-${wanted}` : wanted;
};

/** Projeto de celular pelo que há na pasta: "corrige o login" não diz isso. */
const isMobileProject = (dir) => Boolean(dir) && ['android', 'ios', 'pubspec.yaml', 'app.json', 'capacitor.config.json', 'capacitor.config.ts', 'AndroidManifest.xml', 'settings.gradle', 'settings.gradle.kts'].some((f) => fs.existsSync(path.join(dir, f)));

/** O texto que vai na tarefa, sem segredos. @param {string} goal @param {string} [dir] pasta do projeto @returns {string} vazio se a base está vazia */
export function personalContext(goal = '', dir) {
  const mobile = MOBILE.test(normalize(goal)) || /\b(app|aplicativo)\b/.test(normalize(goal)) || isMobileProject(dir);
  let left = MAX_TOTAL;
  const parts = [];
  for (const f of listContext()) {
    if (f.tamanho > MAX_FILE || (!mobile && MOBILE.test(normalize(f.nome.replace(/[_.-]+/g, ' '))))) continue;
    const text = sanitizeText(fs.readFileSync(f.caminho, 'utf-8')).text.trim().slice(0, left);
    if (!text) continue;
    left -= text.length;
    parts.push(`## ${f.nome}\n\n${text}`);
    if (left <= 0) break;
  }
  return parts.join('\n\n');
}

// ─── Por voz ──────────────────────────────────────────────────────────

const BASE = /\b(base de contextos?|meus? contextos?|minha base|base de conhecimento|base do jarvis|contexto pessoal)\b/;

const PASTE = /\b(ess[ea]|est[ea]|aquele|aquela|o|um) (prompt|texto|conteudo|contexto que)\b|\b(copiei|copiad\w|area de transferencia|colei|colar?|cole)\b/;
const PASTE_VERB = /\b(coloc\w+|guard\w+|salv\w+|bot[ae]\w*|adicion\w+|acrescent\w+|col[ae]r?|jog[ae]\w*|po(e|r|nha)|inclu\w+|toma|pega)\b/;

/** @returns {{ acao: 'abrir'|'listar'|'anotar'|'colar', texto?: string, nome?: string }|null} */
export function contextRequest(text) {
  const t = normalize(text);
  if (/\bo que voce sabe (sobre|de) mim\b/.test(t)) return { acao: 'listar' };
  if (!BASE.test(t) || /\bprojeto\b/.test(t)) return null;
  if (PASTE.test(t) && PASTE_VERB.test(t) && !/\b(apag\w+|tir\w+|remov\w+|exclu\w+|le|leia|mostr\w+)\b/.test(t) && !/\b(base|contextos?)\b\W+que (eu|a gente|o|a) (?!copi|col)/.test(t)) {
    const nome = String(text).match(/(?:com o nome(?: de)?|chamad[oa]|de nome)\s+([\p{L}\p{N} _-]{2,50})/iu)?.[1].trim();
    return { acao: 'colar', ...(nome ? { nome } : {}) };
  }
  const note = String(text).match(/\b(?:anot|acrescent|adicion|coloc|guard|salv|bot)\p{L}*\b.*?\b(?:base de contextos?|meus? contextos?|minha base|base de conhecimento|base do jarvis|contexto pessoal)\b\s*[,:]?\s*(?:que\s+|:\s*)?(.{3,})$/iu)?.[1]?.replace(/[.!?]+$/, '');
  if (note) return { acao: 'anotar', texto: note };
  if (/\b(abr\w+|mostr\w+|entr\w+|quero (ver|mexer|editar)|edit\w+|coloc\w+|adicion\w+|acrescent\w+)\b/.test(t)) return { acao: 'abrir' };
  return /\b(o que tem|list\w+|quais|como esta|ver)\b/.test(t) ? { acao: 'listar' } : null;
}

const spoken = (list) => `${list.length === 1 ? 'Tem um arquivo' : `Tem ${list.length} arquivos`} na sua base: ${list.map((f) => f.nome.replace(TEXT, '')).join(', ')}.`;

const TELL = 'Copie o texto com Control C e peça de novo: coloca o que eu copiei na minha base de contexto.';

/** @returns {Promise<string|{ pergunta: string, pedido: object }>} */
export async function runContextRequest(r, { open, clipboard = readClipboard, confirmed = false }) {
  if (r.acao === 'colar') {
    if (confirmed && r.conteudo) {
      const { nome, trocado } = addText(r.conteudo, r.nome);
      return `Guardei na sua base como ${nome}${trocado ? ', no lugar do que tinha esse nome. O antigo ficou ao lado, com final .anterior' : ''}. O agente de código passa a ler em todo projeto.`;
    }
    let text;
    try { text = String(await clipboard()).trim(); } catch { return `Não há texto copiado. ${TELL}`; }
    if (/^(jarvis|npm|node|npx)\s[^\n]*$/i.test(text)) return `O que está copiado é um comando, não o texto. ${TELL}`;
    if (text.length < MIN_TEXT) return `Não há um texto copiado para guardar. ${TELL}`;
    if (Buffer.byteLength(text) > MAX_FILE) return 'O texto copiado é grande demais para a base (máximo de 200 KB).';
    // O texto lido agora é o que será guardado, mesmo que a pessoa copie outra coisa antes do "sim"
    const start = sanitizeText(text).text.replace(/\s+/g, ' ').slice(0, 80);
    return { pergunta: `O texto copiado tem ${text.length.toLocaleString('pt-BR')} caracteres e começa com: “${start}…”. Guardo na sua base com o nome ${nameFor(text, r.nome)}?`, pedido: { ...r, conteudo: text } };
  }
  if (r.acao === 'anotar') { addNote(r.texto); return `Anotei na sua base: ${r.texto}.`; }
  const list = listContext();
  if (r.acao === 'listar' && list.length) return `${spoken(list)} Isso vai junto quando eu abro o agente de código.`;
  if (r.acao === 'listar') return 'Sua base de contexto está vazia. Diga: abre a minha base de contexto, e coloque nela os seus textos.';
  if (!(await open({ caminho: ensureContextDir() }))) return 'Não consegui abrir a pasta.';
  return list.length ? `Abri a pasta. ${spoken(list)}` : 'Abri a pasta da sua base, que está vazia. Coloque nela os seus textos em .md ou .txt e eu passo a usar em todo projeto.';
}
