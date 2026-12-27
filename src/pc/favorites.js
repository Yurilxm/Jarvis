import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { handsOff } from '../utils/hands-off.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { soundKey } from '../workspace/mention.js';
import { copyToClipboard } from '../transcribe/clipboard.js';
import { powershell } from './apps.js';
import { CODE } from './chat-window.js';
import { bookmarkRequest, tabNames } from './bookmarks.js';
import { writeQuestion } from './message-text.js';
import { showProgram } from './show.js';
import { goToTab } from './tabs.js';
import { browserName, findBrowser, openWeb, webRequest } from './web.js';
import { WINDOW_LIST } from './window-list.js';
import { drop, put, recall } from '../voice/context.js';

/**
 * Favoritos do Chrome: "entra no ChatGPT que está na pasta IA", "abre a pasta
 * Trabalho dos favoritos", "pergunta no ChatGPT qual a capital da França". Só lê
 * o arquivo de favoritos. Nomes e endereços não vão à IA nem a log.
 */
const bookmarksFile = () => process.env.JARVIS_FAVORITOS ?? path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/User Data/Default/Bookmarks');
let cache = { key: '', list: [] };

/** @returns {{ nome: string, url: string, pasta: string }[]} */
export function readFavorites(file = bookmarksFile()) {
  try {
    const key = `${file}|${fs.statSync(file).mtimeMs}`;
    if (key === cache.key) return cache.list;
    const list = [];
    const walk = (node, pasta) => {
      for (const c of node?.children ?? []) {
        if (c.type === 'folder') walk(c, c.name);
        else if (/^https?:\/\//i.test(c.url ?? '')) list.push({ nome: String(c.name).trim(), url: c.url, pasta });
      }
    };
    const { roots } = JSON.parse(fs.readFileSync(file, 'utf-8'));
    walk(roots.bookmark_bar, ''); walk(roots.other, '');
    cache = { key, list };
    return list;
  } catch { return []; }
}

/** Sites que aceitam a pergunta no endereço. */
const ASKS = {
  chatgpt: { nome: 'ChatGPT', url: 'https://chatgpt.com/', busca: 'https://chatgpt.com/?q=' }, claude: { nome: 'Claude', url: 'https://claude.ai/new', busca: 'https://claude.ai/new?q=' },
  perplexity: { nome: 'Perplexity', url: 'https://www.perplexity.ai/', busca: 'https://www.perplexity.ai/search?q=' },
  gemini: { nome: 'Gemini', url: 'https://gemini.google.com/app' }, deepseek: { nome: 'DeepSeek', url: 'https://chat.deepseek.com/' }, copilot: { nome: 'Copilot', url: 'https://copilot.microsoft.com/' }, kimi: { nome: 'Kimi', url: 'https://www.kimi.com/' },
};
const AI = 'chat ?g[pb]t|chat de pt|gpt|claude|perplexity|gemini|deep ?seek|copilot|kimi';
const aiOf = (t) => { const m = t.match(new RegExp(`\\b(${AI})\\b`))?.[1]; return m ? (/^(chat|gpt)/.test(m) ? 'chatgpt' : m.replace(' ', '')) : null; };
/** "Meu chat", "chat de APT", "chat apt": é como o Whisper ouve ChatGPT. */
const CHATGPT = /(?<!\p{L})(?:chat\s?(?:de\s)?(?:g[pb]t|[ae]pt|p[et]|pt|gepet[oe]|gpet[oe]|jept|jipiti)|(?<=(?:abr\p{L}*|entr\p{L}* (?:n?o))\s+(?:(?:o|no|a)\s+)?(?:meu\s+)?)chat(?=\s*(?:$|[.,!?]|(?:pra|para) mim|por favor|a[íi]\b|agora)))(?!\p{L})/giu;
const chatSite = (list) => findFavorite('chatgpt', list) ?? list.find((f) => /^https:\/\/(?:www\.)?(?:chatgpt\.com|chat\.openai\.com)\//.test(`${f.url}/`));
const OPENS = /\b(abr\w*|entr\w*|acess\w*|vai|va|mostr\w*)\b/;
const WRITE = /(?<!\p{L})(?:escrev\p{L}*|digit\p{L}*|pergunt\p{L}*|pesquis\p{L}*|procur\p{L}*|mand\p{L}*|coloc\p{L}*|bot[ae])\s+/iu;
const RECENT_MS = 90 * 1000;
export const forgetFavorites = () => drop('favorito');

const key = (s) => normalize(s).replace(/[^a-z0-9]+/g, ' ').trim();
const sound = (s) => key(s).split(' ').map((w) => soundKey(w) || w).join(' ');
const same = (a, b) => key(a) === key(b) || (key(a).length > 3 && sound(a) === sound(b));
/** O favorito dito: igual, depois começo, depois todas as palavras. */
export function findFavorite(said, list) {
  const want = key(said);
  if (!want) return null;
  const squash = want.replace(/ /g, '');
  return list.find((f) => key(f.nome).replace(/ /g, '') === squash) ?? list.find((f) => same(f.nome, said))
    ?? (want.length > 2 ? list.find((f) => key(f.nome).startsWith(`${want} `)) ?? list.find((f) => want.split(' ').every((w) => key(f.nome).split(' ').includes(w))) : undefined) ?? null;
}

const LEAD = /^(?:(?:l[áa]|a[íi]|ali|assim|isso|isto|o seguinte|para (?:ele|mim)|pra (?:ele|mim)|sobre)(?=[\s,:])[\s,:]*)+/iu;
const TAIL = /[\s,.]*(?:(?<!\p{L})e\s+)?(?:(?:pesquis|procur|envi|mand)\p{L}*(?:\s+(?:isso|a[íi]))?)?[\s,.]*(?:(?:para|pra) mim|por favor)?[\s,.!]*$/iu;
const dropPlace = (s) => s.replace(new RegExp(`\\s*(?<!\\p{L})(?:l[áa] |a[íi] )?(?:n[oa]|a[o]|para o|pr[oa]|d[oa])\\s+(?:meu\\s+)?(?:${AI})(?!\\p{L})`, 'iu'), ' ');
const question = (said) => {
  const all = said.split(new RegExp(`(?:${WRITE.source})`, 'iu'));
  if (all.length < 2) return '';
  // O que vem depois do primeiro "escreve/pergunta"; o resto só repete a ordem
  const body = said.slice(said.search(WRITE)).replace(WRITE, '');
  return dropPlace(body).replace(LEAD, '').replace(TAIL, '').replace(/^[\s,:"“”]+|[\s,:"“”]+$/g, '').replace(/\s+/g, ' ').slice(0, 1500);
};

/** "Pergunta no ChatGPT e no Gemini o que é jazz"; "abre o Claude e pergunta X, depois abre o Gemini e pesquisa Y". */
function manyAIs(said) {
  const name = new RegExp(`(?<!\\p{L})(?:${AI})(?!\\p{L})`, 'giu');
  const found = [...said.matchAll(name)];
  if (found.length < 2 || !WRITE.test(said)) return null;
  const together = said.match(new RegExp(`(?:(?:l[áa] )?(?:n[oa]|ao?|pr[oa]|para o)\\s+)?(?:${AI})(?:\\s*,\\s*(?:(?:n[oa]|ao?|pr[oa]|para o)\\s+)?(?:${AI}))*\\s+e\\s+(?:(?:n[oa]|ao?|pr[oa]|para o)\\s+)?(?:${AI})(?!\\p{L})`, 'iu'));
  if (together) {
    const ias = [...new Set([...together[0].matchAll(name)].map((m) => aiOf(normalize(m[0]))))];
    const texto = question(said.replace(together[0], ` no ${found[0][0]} `));
    if (ias.length > 1 && texto) return { acao: 'varias', pedidos: ias.map((ia) => ({ acao: 'perguntar', ia, texto: writeQuestion(texto) })) };
  }
  const cuts = [0];
  for (let i = 1; i < found.length; i++) {
    const from = found[i - 1].index + found[i - 1][0].length;
    const links = [...said.slice(from, found[i].index).matchAll(/[,.;]\s*(?:e\s+)?(?:depois|a[íi]|tamb[ée]m|e)?\s*|\s+(?:e\s+)?depois\s+|\s+e\s+/giu)];
    if (!links.length) return null;
    cuts.push(from + links.at(-1).index);
  }
  const pedidos = cuts.map((c, i) => said.slice(c, cuts[i + 1]).replace(/^[\s,.;]*(?:e\s+)?(?:depois|a[íi]|tamb[ée]m)?\s*(?:e\s+)?/iu, '').replace(/[\s,.;]+$/, '')).map((part) => {
    const ia = aiOf(normalize(part));
    const texto = ia && WRITE.test(part) ? question(part) : '';
    return texto ? { acao: 'perguntar', ia, texto: writeQuestion(texto) } : null;
  });
  return pedidos.every(Boolean) ? { acao: 'varias', pedidos } : null;
}

/** @returns {{ acao: 'abrir'|'pasta'|'perguntar', alvo?: string, pasta?: string, ia?: string, texto?: string }|null} */
export function favoriteRequest(text, { read = readFavorites, now = Date.now(), project } = {}) {
  return namedRequest(text, { read, now }) ?? (project ? null : ownBookmark(text, read()));
}

/** "Abre o YouTube no Brave" já tem dono: abre lá e lembra da escolha. */
const ownBookmark = (text, list) => { const r = bookmarkRequest(text, list); return r?.navegador && webRequest(text) ? null : r; };

/** Disse "favoritos", uma pasta deles ou uma IA. */
function namedRequest(text, { read, now }) {
  const said = stripWakeWord(String(text)).trim().replace(CHATGPT, 'ChatGPT');
  const t = normalize(said);
  if (/^nao\b|\b(whats\w*|discord|notion|agente|commit|e-?mails?|celular|telefone|instalad\w*|baix\w+)\b/.test(t)) return null;
  const cue = /\bfavorit\w+\b/.test(t);
  const ia = aiOf(t);
  const inside = WRITE.test(said) && ia && (OPENS.test(t) || /\b(no|na|ao|para o|pro) (meu )?/.test(t)) ? question(said) : '';
  const several = manyAIs(said);
  if (several) return several;
  if (inside && !/^(ele|isso|la)$/i.test(inside)) return { acao: 'perguntar', ia, texto: writeQuestion(inside) };
  if (/\bchatgpt\b/.test(t) && OPENS.test(t) && !/\b(convers\w*|exclu\w*|apag\w*|fech\w*|como|que)\b/.test(t) && (cue || t.split(' ').length <= 9)) return { acao: 'chatgpt', ...(/\b(nov[ao]|outr[ao]|mais uma?)\b/.test(t) ? { novo: true } : {}) };
  const listed = recall('favorito', now, RECENT_MS) ?? {};
  const again = listed.at && t.split(' ').length <= 6 && !cue;
  if (!cue && !/\bpasta\b/.test(t) && !again && !/\b(vai|entra|entre|va)\b.*\b(na|no|em)\b.*\b(entr\w*|abr\w*)\b/.test(t)) return null;
  const list = read();
  if (!list.length) return cue ? { acao: 'pasta' } : null;
  const folders = [...new Set(list.map((f) => f.pasta).filter(Boolean))];
  const plain = key(said);
  const pasta = folders.filter((f) => ` ${plain} `.includes(` ${key(f)} `) || (key(f).length > 3 && ` ${sound(said)} `.includes(` ${sound(f)} `))).sort((a, b) => b.length - a.length)[0]
    ?? folders.find((f) => cue && key(f).split(' ').some((w) => w.length > 4 && ` ${plain} `.includes(` ${w} `)));
  // "Está dentro de IA", depois de ouvir as pastas
  if (again && pasta && listed.alvo) { const f = findFavorite(listed.alvo, list.filter((x) => x.pasta === pasta)); return f ? { acao: 'abrir', alvo: f.nome, pasta } : { acao: 'pasta', pasta }; }
  if (again && !pasta && listed.pasta === null) return null;
  if (again && !pasta) {
    const pool = list.filter((f) => f.pasta === listed.pasta);
    const f = findFavorite(plain.replace(/^((o|a|abre|abrir|entra|no|na|em|quero|site) )+/, ''), pool);
    return f ? { acao: 'abrir', alvo: f.nome, pasta: f.pasta } : null;
  }
  // Sem dizer "favoritos", a pasta precisa existir lá: "abre a pasta Downloads" é do Windows
  if (!cue && !pasta) return null;
  const pool = pasta ? list.filter((f) => f.pasta === pasta) : list;
  const rest = ` ${plain} `.replace(pasta ? ` ${key(pasta)} ` : '  ', ' ').replace(/\b(jarvis|vai|va|la|ali|ai|na|no|nos|nas|da|do|dos|das|de|em|minha|meus?|minhas|pasta|favoritos?|barra|chrome|abr\w*|entr\w*|acess\w*|mostr\w*|o|a|e|que|esta|ta|fica|dentro|site|para|mim|por|favor|quero|voce|consegue|pode|aqui|pc|computador)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const f = rest ? findFavorite(rest, pool) : null;
  if (f) return { acao: 'abrir', alvo: f.nome, pasta: f.pasta };
  if (rest && !cue && rest.split(' ').length > 2) return null;
  if (!rest && !cue && !OPENS.test(t)) return null;
  return { acao: 'pasta', ...(pasta ? { pasta } : {}), ...(rest ? { alvo: rest } : {}) };
}

const launch = (file, args) => new Promise((resolve) => {
  if (handsOff()) { resolve(false); return; }
  const child = spawn(file, args, { windowsHide: true, detached: true, stdio: 'ignore' });
  child.once('error', () => resolve(false));
  child.once('spawn', () => { child.unref(); resolve(true); });
});
/** Favorito é endereço que a pessoa guardou: aceita http, porque há painéis da rede dela. */
const openChrome = async (url) => {
  const { protocol, href } = new URL(url);
  const exe = findBrowser('chrome');
  return exe && /^https?:$/.test(protocol) ? launch(exe, [href]) : false;
};

/** Favorito aberto para a pessoa ver: na conta em que ela já entrou, inteiro na tela e sem repetir a aba que já existe. */
const showInChrome = async (url) => {
  const { protocol, href } = new URL(url);
  const exe = findBrowser('chrome');
  return exe && /^https?:$/.test(protocol) ? showProgram(exe, ['--profile-directory=Default', href], { site: true }) : false;
};
const goToFavorite = async (f) => {
  // O título da página nem sempre é o nome do favorito: a do Gemini é "Google Gemini"
  for (const nome of [...tabNames(f), ...(/^https:\/\/gemini\.google\.com/.test(f.url ?? '') ? ['Google Gemini'] : [])]) { const there = await goToTab(nome, 'chrome', { largo: true }); if (there) return there; }
  return false;
};

/** O endereço só preenche a pergunta: falta apertar Enviar. Aperta apenas com o nosso texto no campo. */
const SEND = `${CODE}
${WINDOW_LIST}
try { $c::quieto=$true; $w=$null;
for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 500;
  if (!$w) { $w=$janelas | Where-Object { $_.p -eq 'chrome' -and [JarvisLista.L]::Title($_.h) -match $o.titulo } | Select-Object -First 1; if (!$w) { Sair 'sem-janela' }; $c::Use($w.h); $c::Wake() }
  $x=$c::First(0,'^(Cancelar|Cancel)$',-99999); if ($x -and (32,33 | Where-Object { $c::First($_,'^(Sair do site|Leave site)',-99999) })) { [void]$c::Press($x); continue }
  $campo=$c::All(4) | Where-Object { $c::Same($c::Value($_),$o.texto) } | Select-Object -First 1;
  # Sem endereço que leve a pergunta: escreve no campo da conversa, uma vez, e confere
  if (!$campo -and $o.digitar -and !$escreveu) { $vazio=$c::All(4) | Where-Object { $_.nome -match 'mensag|messag|pergunt|comando|prompt|^ask|kimi|deepseek' -and $_.r.r-$_.r.l -gt 200 -and $_.r.b -gt $_.r.t } | Sort-Object { -$_.r.b } | Select-Object -First 1; if ($vazio) { Start-Sleep -Milliseconds 800; $escreveu=$true; if ($c::Fill($vazio,$o.texto)) { $campo=$vazio } } }
  if (!$campo) { continue }; if ($o.ensaio) { Sair 'ok' }
  $b=$c::First(0,'^(Enviar|Enviar (prompt|mensagem)|Send|Send (prompt|message))$',-99999); if (!$b) { continue }
  [void]$c::Press($b); Start-Sleep -Milliseconds 900; if (!($c::All(4) | Where-Object { $c::Same($c::Value($_),$o.texto) })) { Sair 'ok' }
}; Sair 'nao-enviou' } catch { Sair 'erro' }`;
const pressSend = async (order) => {
  let estado = 'sem-janela';
  // O Chrome pode ainda estar abrindo: a lista de janelas é refeita a cada tentativa
  for (let i = 0; i < 8 && estado === 'sem-janela'; i++) ({ estado } = JSON.parse(await powershell(SEND, { JARVIS_CONVERSA: JSON.stringify(order) }, 40000)));
  return estado;
};

/** @returns {Promise<{ fala: string }>} */
export async function runFavorite(r, { read = readFavorites, open = openChrome, show = open === openChrome ? showInChrome : open, goTo = open === openChrome ? goToFavorite : async () => false, other = openWeb, copy = copyToClipboard, send = pressSend, now = Date.now } = {}) {
  const FAIL = { fala: 'Não consegui abrir o Chrome.' };
  if (r.acao === 'varias') {
    const falas = [];
    for (const p of r.pedidos.slice(0, 5)) falas.push((await runFavorite(p, { read, open, copy, send, now })).fala);
    const all = falas.every((f) => /^Perguntei/.test(f));
    return { fala: all ? `Perguntei ${r.pedidos.map((p) => `ao ${ASKS[p.ia].nome}`).join(' e ')}. As respostas estão no Chrome, uma em cada aba.` : falas.join(' ') };
  }
  if (r.acao === 'perguntar') {
    const site = ASKS[r.ia];
    if (site.busca) {
      if (!(await open(site.busca + encodeURIComponent(r.texto)))) return FAIL;
      const sent = r.ia === 'perplexity' || (await Promise.resolve(send({ titulo: site.nome, texto: r.texto })).catch(() => 'erro')) === 'ok'; // o Perplexity pesquisa sozinho
      return { fala: sent ? `Perguntei ao ${site.nome}. A resposta está no Chrome.` : `Abri o ${site.nome}. Confira se a pergunta foi enviada; se não, é só apertar enter.` };
    }
    if (!(await open(site.url))) return FAIL;
    if ((await Promise.resolve(send({ titulo: site.nome, texto: r.texto, digitar: true })).catch(() => 'erro')) === 'ok') return { fala: `Perguntei ao ${site.nome}. A resposta está no Chrome.` };
    await copy(r.texto);
    return { fala: `Abri o ${site.nome}. Ele não aceita a pergunta pronta, então copiei o texto: é só colar.` };
  }
  const list = read();
  if (r.acao === 'chatgpt' && !r.novo && await goTo({ nome: 'ChatGPT', url: ASKS.chatgpt.url })) return { fala: 'O ChatGPT já estava aberto no Chrome. Fui até a aba.' };
  if (r.acao === 'chatgpt') return (await show(chatSite(list)?.url ?? ASKS.chatgpt.url)) ? { fala: 'Abri o ChatGPT no Chrome.' } : FAIL;
  if (!list.length) return { fala: 'Não achei favoritos no Chrome deste computador.' };
  if (r.acao === 'abrir') {
    const f = list.find((x) => x.nome === r.alvo && x.pasta === r.pasta);
    if (!f) return { fala: `Não achei ${r.alvo} nos favoritos.` };
    if (r.navegador && r.navegador !== 'chrome') return (await other(f.url, { navegador: r.navegador })) ? { fala: `Abri ${f.nome} no ${browserName(r.navegador)}.` } : { fala: `Não consegui abrir ${f.nome} no ${browserName(r.navegador)}.` };
    const there = r.novo ? false : await goTo(f);
    if (there) return { fala: there === 'atras' ? `${f.nome} já está aberto no Chrome, atrás da sua tela cheia.` : `${f.nome} já estava aberto no Chrome. Fui até a aba.` };
    const shown = await show(f.url);
    return shown ? { fala: `Abri ${f.nome.split(/\s+\|\s+/).at(-1)}${shown === 'atras' ? '. Ficou atrás da sua tela cheia' : ''}.` } : FAIL;
  }
  const missing = r.alvo ? `Não achei ${r.alvo} ${r.pasta ? 'nessa pasta' : 'nos favoritos'}. ` : '';
  if (!r.pasta) put('favorito', { pasta: null, alvo: r.alvo }, now());
  if (!r.pasta) return { fala: `${missing}As pastas dos seus favoritos são: ${[...new Set(list.map((f) => f.pasta).filter(Boolean))].join(', ')}.` };
  put('favorito', { pasta: r.pasta }, now());
  return { fala: `${missing}Na pasta ${r.pasta} tem: ${list.filter((f) => f.pasta === r.pasta).map((f) => f.nome.slice(0, 40)).join(', ')}. Qual eu abro?` };
}
