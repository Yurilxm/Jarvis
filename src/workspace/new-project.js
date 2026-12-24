import fs from 'node:fs';
import path from 'node:path';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { stripHead } from '../pc/requests.js';
import { saveRequest } from './agent-request.js';
import { runGit } from './git-info.js';
import { listContext } from './personal-context.js';
import { workspaceRoot } from './projects.js';

/** "Quero criar um projeto que controle os meus gastos": pasta nova e agente planejando. */
const THING = 'projeto|aplicativo|app|site|sistema|programa|jogo|bot|api';
const START = new RegExp(`^(?:cri(?:a|ar|e)|comec(?:a|ar|e)|faz|fazer|faca|mont(?:a|ar|e)|desenvolv(?:e|er|a)|inici(?:a|ar|e)|constru(?:a|ir)) (?:para mim |comigo |ai |aqui )*(?:um |uma |o |a |outro )?(?:novo |nova |meu )?(${THING})\\b`);
const SMALL = /^(que|com|para|de|da|do|das|dos|um|uma|uns|umas|o|a|os|as|e|em|no|na|meu|minha|meus|minhas|seja|faca|faz|fazer|tenha|tem|possa|funcionalidade|tipo|novo|nova|chamad[oa]|onde|eu|ele|ela|isso|sobre|controle|projeto|app|aplicativo|site|sistema)$/;
const slug = (s) => normalize(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

/** @returns {{ acao: 'criar'|'explicar', nome?: string, objetivo?: string }|null} */
export function newProjectRequest(text) {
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

/** @returns {Promise<{ fala: string }|{ pergunta: string }>} */
export async function runNewProject(r, { confirmed = false, openWindow, root = workspaceRoot(), git = runGit } = {}) {
  if (r.acao === 'explicar') return { fala: 'O que ele deve fazer? Diga tudo em uma frase, por exemplo: cria um projeto que controla os meus gastos do mês.' };
  const name = freeName(root, r.nome);
  if (!confirmed) {
    const base = listContext().length ? 'A sua base de contexto e essa descrição vão' : 'Essa descrição vai';
    return { pergunta: `Crio a pasta ${name} nos seus projetos e abro o agente para planejar? Entendi: ${r.objetivo}. ${base} para a IA dele.` };
  }
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  await git(dir, ['init', '-b', 'main']);
  const id = saveRequest({ projeto: name, pasta: dir, objetivo: `${r.objetivo}. O projeto é novo e a pasta está vazia: proponha as tecnologias, a estrutura e as etapas, e pergunte o que faltar.` });
  const { ok } = openWindow(['agente', '--pedido', id, '--no-sync'], dir, 'new-window');
  return { fala: ok ? `Criei o ${name} e abri o agente. Ele mostra um plano antes de escrever qualquer coisa.` : `Criei a pasta ${name}, mas não consegui abrir a janela do agente.` };
}
