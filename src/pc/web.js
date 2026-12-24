import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readVoiceConfig, updateVoiceConfig } from '../voice/config.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { openUrl } from '../voice/open-url.js';

/**
 * Sites e pesquisas no navegador que a pessoa citou: "entra no YouTube lá no
 * Brave", "pesquisa no YouTube: tal coisa", "eu falei no Brave, não no Chrome".
 */
const EVERYWHERE = ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'];
const BROWSERS = {
  brave: { nome: 'Brave', arquivos: EVERYWHERE.map((e) => [e, 'BraveSoftware/Brave-Browser/Application/brave.exe']) },
  chrome: { nome: 'Chrome', arquivos: EVERYWHERE.map((e) => [e, 'Google/Chrome/Application/chrome.exe']) },
  edge: { nome: 'Edge', arquivos: EVERYWHERE.map((e) => [e, 'Microsoft/Edge/Application/msedge.exe']) },
  opera: { nome: 'Opera', arquivos: [['LOCALAPPDATA', 'Programs/Opera GX/opera.exe'], ['LOCALAPPDATA', 'Programs/Opera/opera.exe']] },
  firefox: { nome: 'Firefox', arquivos: EVERYWHERE.map((e) => [e, 'Mozilla Firefox/firefox.exe']) },
};
export const browserName = (id) => BROWSERS[id]?.nome;

/** @returns {string|null} */
export function findBrowser(id, { env = process.env, exists = fs.existsSync } = {}) {
  if (!Object.hasOwn(BROWSERS, id ?? '')) return null;
  return BROWSERS[id].arquivos.filter(([base]) => env[base]).map(([base, file]) => path.join(env[base], file)).find((f) => exists(f)) ?? null;
}

const launch = (file, args) => new Promise((resolve) => {
  const child = spawn(file, args, { detached: true, stdio: 'ignore' });
  child.once('error', () => resolve(false));
  child.once('spawn', () => { child.unref(); resolve(true); });
});

/** Abre no navegador pedido; sem pedido, no preferido (`navegador` no voice.json); por fim, no padrão. */
export async function openWeb(url, { navegador, find = findBrowser, run = launch, fallback = openUrl, preferred = readVoiceConfig().navegador } = {}) {
  const { protocol, href } = new URL(url);
  if (protocol !== 'https:') return false;
  const exe = find(navegador ?? preferred);
  return exe ? run(exe, [href]) : fallback(href);
}

const SITES = {
  youtube: { nome: 'YouTube', url: 'https://www.youtube.com', busca: 'https://www.youtube.com/results?search_query=' },
  google: { nome: 'Google', url: 'https://www.google.com', busca: 'https://www.google.com/search?q=' },
  gmail: { nome: 'Gmail', url: 'https://mail.google.com' }, github: { nome: 'GitHub', url: 'https://github.com' }, instagram: { nome: 'Instagram', url: 'https://www.instagram.com' }, facebook: { nome: 'Facebook', url: 'https://www.facebook.com' },
  netflix: { nome: 'Netflix', url: 'https://www.netflix.com', busca: 'https://www.netflix.com/search?q=' }, twitch: { nome: 'Twitch', url: 'https://www.twitch.tv', busca: 'https://www.twitch.tv/search?term=' }, twitter: { nome: 'X', url: 'https://x.com' }, linkedin: { nome: 'LinkedIn', url: 'https://www.linkedin.com' }, chatgpt: { nome: 'ChatGPT', url: 'https://chatgpt.com' },
  wikipedia: { nome: 'Wikipédia', url: 'https://pt.wikipedia.org', busca: 'https://pt.wikipedia.org/w/index.php?search=' }, amazon: { nome: 'Amazon', url: 'https://www.amazon.com.br', busca: 'https://www.amazon.com.br/s?k=' }, 'mercado livre': { nome: 'Mercado Livre', url: 'https://www.mercadolivre.com.br', busca: 'https://lista.mercadolivre.com.br/' },
  'google drive': { nome: 'Google Drive', url: 'https://drive.google.com' }, 'whatsapp web': { nome: 'WhatsApp Web', url: 'https://web.whatsapp.com' }, 'google maps': { nome: 'Google Maps', url: 'https://www.google.com/maps', busca: 'https://www.google.com/maps/search/' },
};

const LAST_MS = 10 * 60 * 1000;
let last = { at: 0 };
export const rememberWeb = (what, now = Date.now()) => { last = { ...what, at: now }; };
export const forgetWeb = () => { last = { at: 0 }; };
const recent = (now = Date.now()) => (now - last.at < LAST_MS ? last : null);

const NAMES = `(?:google )?chrome|brave|(?:microsoft )?edge|opera(?: gx)?|firefox`;
const PLACES = `you ?tube|google maps|google drive|gmail|google|github|instagram|facebook|netflix|twitch|twitter|linkedin|chatgpt|wikip[eé]dia|amazon|mercado livre|whatsapp web`;
const IN = '(?:l[aá] |ali |a[ií] )?(?:n[oa]|pel[oa]|d[oa]|usando o|com o|em|pr[oa]|para o|ao?)(?: (?:site|navegador|app)(?: d[oa])?)?';
const E = '(?![\\p{L}\\p{N}])';
const B = '(?<![\\p{L}\\p{N}])';
const re = (source, flags = 'iu') => new RegExp(source, flags);
const DENIED = re(`[,.]?\\s*(?:e |mas )?${B}n[ãa]o\\s+(?:[eé] |era |foi )?(?:${IN}|o|a)\\s+(?:${NAMES}|${PLACES})${E}`, 'giu');
const BROWSER = re(`${B}(?:${IN}|o)\\s+(${NAMES})${E}`);
const SITE = re(`${B}(?:${IN}|o)\\s+(${PLACES})${E}`);
const SEARCH = re(`${B}(?:pesquis\\p{L}*|procur\\p{L}*|busc[ao]\\p{L}*|busque|toca|toque|tocar)${E}`);
const DICTATED = re(`${B}(?:bota|coloca|escreve|digita|p[oõ]e)\\s+(?:l[aá] |a[ií] )?(?:assim|isso|o seguinte)?\\s*[:,]?\\s+(.+)$`);
const OPEN = re(`${B}(?:abr[aei]\\p{L}*|entr\\p{L}*|acess\\p{L}*|vai|v[aá]|ir|bota|coloca)${E}`);
const EDGE = '(?:pra mim|para mim|por favor|por|sobre|l[aá]|a[ií]|agora|ent[aã]o|t[aá]|e|o|a|os|as|um|uma|no navegador|na internet|v[ií]deos? d[eoa]s?|uma? v[ií]deo d[eoa]s?)';
const MAIL = /\b(e-?mails?|caixa de entrada|quarentena)\b/i;

const idOf = (name) => normalize(name).replace('you tube', 'youtube');
const browserId = (name) => idOf(name).replace(/^(google|microsoft) /, '').replace(/ gx$/, '');

function clean(text) {
  let t = text;
  for (let before = ''; before !== t;) {
    before = t;
    t = t.replace(/^[\s,.:;!?"“”]+|[\s,.:;!?"“”]+$/g, '').replace(re(`^${EDGE}${E}`), '').replace(re(`${B}(?:pra mim|para mim|por favor|l[aá]|a[ií]|agora)$`), '');
  }
  return t;
}

const SAME = /\b(ess[ae]|est[ae]|mesm[ao]|[uú]ltima|a) (mesma )?(pesquisa|busca)\b/i;

/** "Essa mesma pesquisa, só que com React na frente". @returns {string|null} o termo novo */
export function refineTerm(said, term) {
  if (!SAME.test(said) && !/\bpesquis\p{L}+ (de novo|outra vez)\b/iu.test(said)) return null;
  const t = said.replace(/[.!?]+$/, '').replace(re(`\\s+(?:para mim|pra mim|por favor|agora)$`), '');
  const swap = t.match(re(`${B}(?:com|troca\\p{L}*|p[oõ]e|coloca\\p{L}*) (?:o |a |por )?(.+?) (?:em vez d[eoa]|no lugar d[eoa]) (.+)$`)) ?? (([, a, b] = t.match(re(`${B}troca\\p{L}* (?:o |a )?(.+?) por (.+)$`)) ?? []) => (a ? [, b, a] : null))();
  if (swap) return term.toLowerCase().includes(swap[2].toLowerCase()) ? term.replace(re(swap[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), () => swap[1]) : null;
  const m = t.match(re(`${B}(?:com|coloca\\p{L}*|bota\\p{L}*|p[oõ]e|acrescenta\\p{L}*|adiciona\\p{L}*) (?:o nome |a palavra |o |a )?(.+?)(?: (?:l[aá] |bem )?(na frente|antes|no come[cç]o|no in[ií]cio|no final|no fim|depois|atr[aá]s|junto|tamb[eé]m))?(?: d(?:ess|ist|el|a pesquis).*)?$`));
  if (!m || m[1].split(' ').length > 8) return null;
  return /frente|antes|come|in[ií]c/i.test(m[2] ?? '') ? `${m[1]} ${term}` : `${term} ${m[1]}`;
}

/** @returns {{ acao: 'pesquisar'|'abrir'|'preferir'|'qual', site?: string, termo?: string, navegador?: string, url?: string, preferir?: boolean }|null} */
export function webRequest(text, now = Date.now()) {
  const said = stripWakeWord(String(text)).trim();
  if (MAIL.test(said)) return null;
  const denied = DENIED.test(said);
  DENIED.lastIndex = 0;
  let t = said.replace(DENIED, ' ');
  if (/(^|\s)n[ãa]o\s/i.test(t)) return null;
  const site = t.match(SITE) && idOf(t.match(SITE)[1]);
  const navegador = t.match(BROWSER) && browserId(t.match(BROWSER)[1]);
  const before = recent(now);
  if (navegador && !site && /\b(usa|use|usar|prefiro|padr[aã]o)\b/i.test(t) && t.split(/\s+/).length <= 12) return { acao: 'preferir', navegador };
  if (before?.termo) {
    const place = t.replace(re(SITE.source, 'giu'), ' ').replace(re(BROWSER.source, 'giu'), ' ').replace(/\s+/g, ' ').trim();
    const termo = refineTerm(place, before.termo);
    const where = site ?? before.site;
    if (termo) return { acao: 'pesquisar', site: SITES[where]?.busca ? where : 'google', termo: termo.slice(0, 200), ...(navegador ?? before.navegador ? { navegador: navegador ?? before.navegador } : {}) };
  }
  if (!site && !navegador) return null;
  const correcting = denied || /\b(eu )?(falei|disse|pedi)\b/i.test(t);
  const extra = { ...(navegador ? { navegador, ...(correcting ? { preferir: true } : {}) } : {}) };

  if (SEARCH.test(t) || (site && correcting && before?.termo)) {
    if (site && !SITES[site].busca) return null;
    const where = site ?? 'google';
    const dictated = t.match(DICTATED)?.[1];
    t = (dictated ?? t.slice(t.search(SEARCH)).replace(SEARCH, ' ')).replace(re(SITE.source, 'giu'), ' ').replace(re(BROWSER.source, 'giu'), ' ').replace(/\s+/g, ' ');
    const same = /\b(ess[ae]|mesm[ao]) (mesma )?(pesquisa|busca|coisa)\b/i.test(said) || (correcting && !SEARCH.test(said));
    if (where === 'google' && !navegador && !same) return null; // a pesquisa comum já tem comando próprio
    const termo = same ? before?.termo : clean(t).slice(0, 200) || before?.termo;
    return termo && !/^(isso|ele|ela)$/i.test(termo) ? { acao: 'pesquisar', site: where, termo, ...extra } : before?.termo ? { acao: 'pesquisar', site: where, termo: before.termo, ...extra } : { acao: 'qual', site: where };
  }
  if (site && OPEN.test(t)) {
    const left = clean(t.replace(OPEN, ' ').replace(SITE, ' ').replace(BROWSER, ' ').replace(/\s+/g, ' '));
    return left.split(' ').length <= 2 ? { acao: 'abrir', site, ...extra } : null;
  }
  // "Eu falei no Brave, não no Chrome": refaz a última no navegador certo
  if (navegador && correcting && before && t.split(/\s+/).length <= 10) return { acao: 'abrir', url: before.url, site: before.site, ...extra };
  return null;
}

export const setPreferred = (navegador) => updateVoiceConfig({ navegador });

/** @returns {Promise<{ ok: boolean, speech: string }>} */
export async function webAction(r, { open = openWeb, find = findBrowser, prefer = setPreferred } = {}) {
  const name = browserName(r.navegador);
  if (r.navegador && !find(r.navegador)) return { ok: false, speech: `Não achei o ${name} neste computador.` };
  if (r.acao === 'preferir') { prefer(r.navegador); return { ok: true, speech: `Certo, daqui em diante uso o ${name}.` }; }
  const site = SITES[r.site];
  if (r.acao === 'qual') return { ok: true, speech: `O que você quer que eu pesquise no ${site.nome}? Diga: pesquisa tal coisa no ${site.nome}.` };
  const url = r.acao === 'pesquisar' ? site.busca + encodeURIComponent(r.termo) : r.url ?? site.url;
  if (!(await open(url, { navegador: r.navegador }))) return { ok: false, speech: 'Não consegui abrir o navegador.' };
  rememberWeb({ url, site: r.site, navegador: r.navegador, termo: r.termo ?? (r.url ? recent()?.termo : undefined) });
  if (r.preferir) prefer(r.navegador);
  const where = name ? `, no ${name}` : '';
  return { ok: true, speech: `${r.acao === 'pesquisar' ? `Pesquisei ${r.termo} no ${site.nome}${where}` : `Abri ${site ? `o ${site.nome}` : 'a página'}${where}`}.${r.preferir ? ` Daqui em diante uso o ${name}.` : ''}` };
}
