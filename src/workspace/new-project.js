import fs from 'node:fs';
import path from 'node:path';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { stripHead } from '../pc/requests.js';
import { saveRequest } from './agent-request.js';
import { runGit } from './git-info.js';
import { cloneProject, sameOrigin } from './clone-project.js';
import { hasCore } from '../contexto/pacote.js';
import { listContext } from './personal-context.js';
import { parseGithubUrl } from '../contexto/url.js';
import { readClipboard } from '../transcribe/clipboard.js';
import { workspaceRoot } from './projects.js';

/** "Quero criar um projeto que controle os meus gastos": pasta nova e agente planejando. */
const THING = 'projeto|aplicativo|app|site|sistema|programa|jogo|bot|api';
const START = new RegExp(`^(?:cri(?:a|ar|e)|comec(?:a|ar|e)|faz|fazer|faca|mont(?:a|ar|e)|desenvolv(?:e|er|a)|inici(?:a|ar|e)|constru(?:a|ir)) (?:para mim |comigo |ai |aqui )*(?:um |uma |o |a |outro )?(?:novo |nova |meu )?(${THING})\\b`);
const SMALL = /^(que|com|para|de|da|do|das|dos|um|uma|uns|umas|o|a|os|as|e|em|no|na|meu|minha|meus|minhas|seja|faca|faz|fazer|tenha|tem|possa|funcionalidade|tipo|novo|nova|chamad[oa]|onde|eu|ele|ela|isso|sobre|controle|projeto|app|aplicativo|site|sistema)$/;
export const slug = (s) => normalize(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

const LINK = /(?:https?:\/\/(?:www\.)?github\.com\/|git@github\.com:)[^\s,;"'<>()]+/i;
const COPIED = /\b(url|link|endereco|repositorio)\b.*\b(que (eu )?(copiei|ta copiad\w|esta copiad\w)|copiad\w)\b|\bcopiei (a |o )?(url|link|endereco)\b/;
const CLONE = /\b(clon\w+|baix\w+|cri\w+|inici\w+|comec\w+|abr\w+|traz\w*|import\w+|mont\w+|toma|pega)\b/;
const NAMED = /(?:chamad[oa]|com o nome(?: de)?|de nome|o nome (?:dele )?[ée])\s+([\p{L}\p{N}_-]+(?:\s+(?!e(?:\s|$)|com(?:\s|$)|a(?:\s|$))[\p{L}\p{N}_-]+)?)(?=\s+(?:e|que|para|pra|com|onde|a|dessa?|desse|toma|usando|nessa?|na)(?:\s|$)|[,.:;]|\s*$)/iu;

/** "Cria o projeto com o nome X e toma aqui a URL do GitHub". */
function repoRequest(said) {
  const t = normalize(said);
  const link = said.match(LINK)?.[0].replace(/[.!?]+$/, '');
  if (!link && !(COPIED.test(t) && /\b(github|repositorio|projeto|clon\w+)\b/.test(t))) return null;
  const words = link ? said.replace(link, ' ') : said;
  if (!CLONE.test(normalize(words)) || /\b(relatorio|contexto do|issue|pull request|pr)\b/.test(normalize(words)) || /\/(pull|issues|actions|blob|commit)\//.test(link ?? '')) return null;
  const nome = words.match(NAMED)?.[1];
  const objetivo = words.match(/(?:^|\s)(?:para|pra|e quero|quero)\s+(?!mim(?:\s|$)|(?:a |o )?(?:minha |meu )?(?:pasta|projeto)|que |criar|clonar|baixar)(.{8,300})$/iu)?.[1]?.replace(/\s+/g, ' ').replace(/[\s,.:;]+$/, '').trim();
  return { acao: 'clonar', url: link ?? 'copiada', ...(nome ? { nome: slug(nome) } : {}), ...(objetivo ? { objetivo } : {}) };
}

/** @returns {{ acao: 'criar'|'explicar'|'clonar', nome?: string, objetivo?: string, url?: string }|null} */
export function newProjectRequest(text) {
  const repo = repoRequest(stripWakeWord(String(text)));
  if (repo) return repo;
  const said = stripWakeWord(String(text)).replace(/[\s.!?]+$/, '');
  const t = stripHead(normalize(said));
  const m = t.match(START);
  if (!m || /\b(jira|tarefa|task|github pages|readme|relatorio|contexto|branch|commit)\b/.test(t.slice(0, m[0].length + 25))) return null;
  // "Abre o jogo", "faz o projeto rodar": já existe
  if (/^(faz|fazer|faca|inici|comec)/.test(m[0]) && / (o|a) \S+$/.test(m[0])) return null;
  const rest = said.match(new RegExp(`(?<!\\p{L})(?:${THING})(?!\\p{L})\\s*(?:novo|nova)?[\\s,:]*(.*)$`, 'iu'))?.[1] ?? '';
  const named = rest.match(/(?:chamad[oa]|com o nome(?: de)?|de nome)\s+([\p{L}\p{N}_-]+(?:\s+[\p{L}\p{N}_-]+)?)(?=\s+(?:que|para|pra|com|onde)\b|[,.:;]|$)/iu);
  const objetivo = (named ? rest.replace(named[0], ' ') : rest).replace(/\s+/g, ' ').replace(/^[\s,.:;]+/, '').trim();
  if (objetivo.split(' ').length < 2) return { acao: 'explicar', ...(named ? { nome: slug(named[1]) } : {}) };
  const words = normalize(objetivo).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !SMALL.test(w)).slice(0, 3).join('-');
  return { acao: 'criar', nome: slug(named?.[1] ?? words) || 'projeto-novo', objetivo: `${m[1] === 'projeto' ? 'Criar um projeto' : `Criar ${/^(api)$/.test(m[1]) ? 'uma' : 'um'} ${m[1]}`} ${objetivo}`.slice(0, 450) };
}

const freeName = (root, name) => {
  for (let i = 1; i < 50; i++) { const n = i === 1 ? name : `${name}-${i}`; if (!fs.existsSync(path.join(root, n))) return n; }
  throw new Error('Já existem muitas pastas com esse nome. Diga outro.');
};

/** Os textos de contexto vão em toda tarefa do agente: aqui a pessoa fica sabendo com o que ele começa. */
function baseNote(what) {
  return hasCore() || listContext().length ? `O agente lê antes os seus textos de contexto. Eles e ${what} vão para a IA dele.` : `Você ainda não tem textos de contexto, então ele começa sem saber as suas preferências. Para a IA dele vai ${what}.`;
}

async function runClone(r, { confirmed, openWindow, root, git, clone, clipboard }) {
  let repo;
  try { repo = parseGithubUrl(r.url === 'copiada' ? (await clipboard()).trim() : r.url); } catch (err) {
    return { fala: r.url === 'copiada' ? 'O que está copiado não é um endereço do GitHub. Copie o endereço que começa com https://github.com e peça de novo.' : err.message };
  }
  const wanted = r.nome || repo.repo;
  const existing = await sameOrigin(path.join(root, wanted), repo, { git });
  const name = existing ? wanted : freeName(root, wanted);
  const dir = path.join(root, name);
  const pedido = { ...r, url: repo.url }; // o "sim" vale para este endereço, mesmo que a área de transferência mude
  if (!confirmed) {
    const what = existing ? `O ${repo.owner}/${repo.repo} já está na pasta ${name}. Abro o agente nele?` : `Baixo o ${repo.owner}/${repo.repo} do GitHub para a pasta ${name}, nos seus projetos, e abro o agente?`;
    return { pergunta: `${what}${r.objetivo ? ` Objetivo: ${r.objetivo}.` : ''} ${baseNote('o código que ele ler')}`, pedido };
  }
  if (!existing) await clone(repo, dir);
  const id = saveRequest({ projeto: name, pasta: dir, objetivo: r.objetivo ?? 'Conhecer este projeto. Leia o código e o pacote de contexto, resuma em poucas linhas o que ele é e em que estado está (se estiver vazio, diga) e pergunte o que a pessoa quer fazer' });
  const { ok } = openWindow(['agente', '--pedido', id, '--no-sync'], dir, 'new-window');
  return { fala: `${existing ? 'Ele já estava aqui' : `Baixei para a pasta ${name}`}${ok ? ' e abri o agente. Ele mostra um plano antes de escrever qualquer coisa.' : ', mas não consegui abrir a janela do agente.'}` };
}

/** @returns {Promise<{ fala: string }|{ pergunta: string, pedido?: object }>} */
export async function runNewProject(r, { confirmed = false, openWindow, root = workspaceRoot(), git = runGit, clone = cloneProject, clipboard = readClipboard } = {}) {
  if (r.acao === 'clonar') return runClone(r, { confirmed, openWindow, root, git, clone, clipboard });
  if (r.acao === 'explicar') return { fala: 'O que ele deve fazer? Diga tudo em uma frase, por exemplo: cria um projeto que controla os meus gastos do mês.' };
  const name = freeName(root, r.nome);
  if (!confirmed) {
    return { pergunta: `Crio a pasta ${name} nos seus projetos e abro o agente para planejar? Entendi: ${r.objetivo}. ${baseNote('essa descrição')}` };
  }
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  await git(dir, ['init', '-b', 'main']);
  const id = saveRequest({ projeto: name, pasta: dir, tipo: 'criar', objetivo: `${r.objetivo}. O projeto é novo e a pasta está vazia: proponha as tecnologias, a estrutura e as etapas, e pergunte o que faltar.` });
  const { ok } = openWindow(['agente', '--pedido', id, '--no-sync'], dir, 'new-window');
  return { fala: ok ? `Criei o ${name} e abri o agente. Ele mostra um plano antes de escrever qualquer coisa.` : `Criei a pasta ${name}, mas não consegui abrir a janela do agente.` };
}
