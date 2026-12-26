import { showProgram } from './show.js';
import fs from 'node:fs';
import path from 'node:path';
import { readVoiceConfig, updateVoiceConfig } from '../voice/config.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { soundKey } from '../workspace/mention.js';
import { openUrl } from '../voice/open-url.js';

/** O navegador das abas de que se falou por último (tabs.js avisa). */
let tabs = { at: 0 };
export const rememberTabs = (navegador, now = Date.now()) => { tabs = { navegador, at: now }; };
const tabsBrowser = (now) => (now - tabs.at < 10 * 60 * 1000 && Object.hasOwn(BROWSERS, tabs.navegador ?? '') ? tabs.navegador : null);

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

const launch = (file, args) => showProgram(file, args, { site: true });

/** Cada site no navegador em que a pessoa usa. Muda com "abre o YouTube no Chrome, eu falei no Chrome" (`navegadores` no voice.json). */
const OWN = { youtube: 'brave', kick: 'brave', twitch: 'brave', google: 'chrome', chatgpt: 'chrome', claude: 'chrome', deepseek: 'chrome', perplexity: 'chrome', kimi: 'chrome' };
export function ownBrowser(url, chosen = readVoiceConfig().navegadores ?? {}) {
  const part = new URL(url).hostname.split('.').reverse().find((p) => Object.hasOwn(OWN, p) || Object.hasOwn(chosen, p));
  return part ? chosen[part] ?? OWN[part] : undefined;
}
/** Onde a última página foi aberta: "aonde você abriu o Google?" */
let opened = { at: 0 };

/** Abre no navegador pedido; sem pedido, no do site; depois no preferido (`navegador` no voice.json); por fim, no padrão. */
export async function openWeb(url, { navegador, find = findBrowser, run = launch, fallback = openUrl, preferred = readVoiceConfig().navegador } = {}) {
  const { protocol, href } = new URL(url);
  if (protocol !== 'https:') return false;
  const id = [navegador ?? ownBrowser(href), preferred].find((b) => b && find(b));
  const ok = await (id ? run(find(id), [href]) : fallback(href));
  if (ok) opened = { at: Date.now(), navegador: id };
  return ok;
}

const SITES = {
  youtube: { nome: 'YouTube', url: 'https://www.youtube.com', busca: 'https://www.youtube.com/results?search_query=' },
  google: { nome: 'Google', url: 'https://www.google.com', busca: 'https://www.google.com/search?q=' },
  gmail: { nome: 'Gmail', url: 'https://mail.google.com' }, github: { nome: 'GitHub', url: 'https://github.com' }, instagram: { nome: 'Instagram', url: 'https://www.instagram.com' }, facebook: { nome: 'Facebook', url: 'https://www.facebook.com' },
  netflix: { nome: 'Netflix', url: 'https://www.netflix.com', busca: 'https://www.netflix.com/search?q=' }, twitch: { nome: 'Twitch', url: 'https://www.twitch.tv', busca: 'https://www.twitch.tv/search?term=', canais: true }, twitter: { nome: 'X', url: 'https://x.com' }, linkedin: { nome: 'LinkedIn', url: 'https://www.linkedin.com' }, chatgpt: { nome: 'ChatGPT', url: 'https://chatgpt.com' },
  wikipedia: { nome: 'Wikipédia', url: 'https://pt.wikipedia.org', busca: 'https://pt.wikipedia.org/w/index.php?search=' }, amazon: { nome: 'Amazon', url: 'https://www.amazon.com.br', busca: 'https://www.amazon.com.br/s?k=' }, 'mercado livre': { nome: 'Mercado Livre', url: 'https://www.mercadolivre.com.br', busca: 'https://lista.mercadolivre.com.br/' },
  kick: { nome: 'Kick', url: 'https://kick.com', busca: 'https://kick.com/search?query=', canais: true },
  'google drive': { nome: 'Google Drive', url: 'https://drive.google.com' }, 'whatsapp web': { nome: 'WhatsApp Web', url: 'https://web.whatsapp.com' }, 'google maps': { nome: 'Google Maps', url: 'https://www.google.com/maps', busca: 'https://www.google.com/maps/search/' },
};

const LAST_MS = 10 * 60 * 1000;
let last = { at: 0 };
export const rememberWeb = (what, now = Date.now()) => { last = { ...what, at: now }; };
export const forgetWeb = () => { last = { at: 0 }; };
const recent = (now = Date.now()) => (now - last.at < LAST_MS ? last : null);

const NAMES = `(?:google )?chrome|brave|(?:microsoft )?edge|opera(?: gx)?|firefox`;
const PLACES = `you ?tube|google maps|google drive|gmail|google|github|instagram|facebook|netflix|twitch|kick|kik|quick|kique|kiki|twitter|linkedin|chatgpt|wikip[eé]dia|amazon|mercado livre|whatsapp web`;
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

const idOf = (name) => normalize(name).replace('you tube', 'youtube').replace(/^(kik|quick|kique|kiki)$/, 'kick');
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

const swapWord = (term, old, now, last) => {
  const want = normalize(old).split(' ').filter((w) => w.length > 1).map((w) => soundKey(w) || w);
  const words = term.split(' ');
  const hits = words.map((_, i) => i).filter((i) => want.length && want.every((w, k) => near(soundKey(normalize(words[i + k] ?? '')) || normalize(words[i + k] ?? ''), w)));
  if (!hits.length) return null;
  words.splice(last ? hits.at(-1) : hits[0], want.length, now);
  return words.join(' ');
};
/** O Whisper troca "Martim" por "Martin": a última letra não conta. */
const near = (a, b) => a === b || (a.length > 3 && b.length > 3 && a.slice(0, -1) === b.slice(0, -1));
/** "Apaga o primeiro Martim e coloca React", "troca Martim por React". @returns {string|null} */
function fixTerm(said, term) {
  const end = '[\\s,.!?]*(?:(?:no lugar(?: dele)?|para mim|pra mim|por favor|a[ií]|l[aá])[\\s,.!?]*)*$';
  const m = said.match(re(`${B}(?:apag|tir|remov|delet)\\p{L}*\\s+(?:a[ií] )?(.+?)[\\s,.]+e?\\s*(?:coloc|escrev|bot|p[oõ]e|digit)\\p{L}*\\s+(?:o nome |a palavra |o |a )?(.+?)${end}`)) ?? said.match(re(`${B}troc\\p{L}*\\s+(.+?)\\s+por\\s+(.+?)${end}`));
  if (!m || m[2].split(' ').length > 6) return null;
  if (/^(tudo|a pesquisa|o texto)$/i.test(m[1].trim())) return m[2];
  const old = m[1].replace(re(`${B}(?:[oa] )?(?:primeir[oa]|[uú]ltim[oa]|segund[oa]|nome|palavra)${E}`, 'giu'), ' ').replace(/[,.]/g, ' ').replace(re(`^\\s*(?:[oa]|d[oea])\\s+`), ' ').replace(/\s+/g, ' ').trim();
  return swapWord(term, old, m[2], /[uú]ltim/i.test(m[1]));
}

/** "Essa mesma pesquisa, só que com React na frente". @returns {string|null} o termo novo */
export function refineTerm(said, term) {
  const fixed = fixTerm(said, term);
  if (fixed) return fixed;
  if (!SAME.test(said) && !/\bpesquis\p{L}+ (de novo|outra vez)\b/iu.test(said)) return null;
  const t = said.replace(/[.!?]+$/, '').replace(re(`\\s+(?:para mim|pra mim|por favor|agora)$`), '');
  const swap = t.match(re(`${B}(?:com|troca\\p{L}*|p[oõ]e|coloca\\p{L}*) (?:o |a |por )?(.+?) (?:em vez d[eoa]|no lugar d[eoa]) (.+)$`)) ?? (([, a, b] = t.match(re(`${B}troca\\p{L}* (?:o |a )?(.+?) por (.+)$`)) ?? []) => (a ? [, b, a] : null))();
  if (swap) return term.toLowerCase().includes(swap[2].toLowerCase()) ? term.replace(re(swap[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), () => swap[1]) : null;
  const m = t.match(re(`${B}(?:com|coloca\\p{L}*|bota\\p{L}*|p[oõ]e|acrescenta\\p{L}*|adiciona\\p{L}*) (?:o nome |a palavra |o |a )?(.+?)(?: (?:l[aá] |bem )?(na frente|antes|no come[cç]o|no in[ií]cio|no final|no fim|depois|atr[aá]s|junto|tamb[eé]m))?(?: d(?:ess|ist|el|a pesquis).*)?$`));
  if (!m || m[1].split(' ').length > 8) return null;
  return /frente|antes|come|in[ií]c/i.test(m[2] ?? '') ? `${m[1]} ${term}` : `${term} ${m[1]}`;
}

const CHANNEL = re(`${B}(?:canal|live|transmiss[ãa]o|stream)\\s+(?:d[oea]s?\\s+)?(.+)$`);
/** "Kick no canal do TCK", "live do Gaules na Twitch". @returns {string|null} o nome dito */
function channelOf(t, site) {
  if (!OPEN.test(t) && !re(`${B}(?:assist|quero ver|v[eê]|mostra)\\p{L}*${E}`).test(t)) return null;
  const place = re(SITE.source, 'giu');
  const rest = t.replace(place, ' ').replace(re(BROWSER.source, 'giu'), ' ').replace(/\s+/g, ' ').trim();
  const named = rest.match(CHANNEL)?.[1];
  // Na Kick e na Twitch tudo é canal: "coloca o Gaules na Twitch"
  const name = clean(named ?? (SITES[site].canais ? rest.replace(re(`^.*?${B}(?:abr[aei]\\p{L}*|entr\\p{L}*|acess\\p{L}*|bota|coloca|assist\\p{L}*|quero ver|v[eê]|mostra\\p{L}*)${E}`), ' ') : ''));
  return name && name.split(' ').length <= 4 && !/^(isso|ele|ela|site|página|pagina|canal|live)$/i.test(name) ? name.slice(0, 60) : null;
}

const art = (id) => (/^(kick|twitch|netflix)$/.test(id) ? 'a' : 'o');
const squash = (s) => normalize(s).replace(/[^a-z0-9]/g, '');
/** Endereço do canal pelo nome falado. Vai à Kick só esse nome. @returns {Promise<{ url: string, nome: string }|null>} */
export async function findChannel(site, name, { get = fetch } = {}) {
  if (site !== 'kick') return null;
  try {
    const res = await get(`https://kick.com/api/search?searched_word=${encodeURIComponent(name)}`, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } });
    const wanted = squash(name);
    const list = ((await res.json()).channels ?? []).map((c) => String(c?.slug ?? '')).filter((s) => /^[\w-]{1,60}$/.test(s));
    // A busca põe os mais vistos primeiro: "tck" é o tck10, não um canal vazio de mesmo nome
    const slug = list.find((s) => squash(s).startsWith(wanted) || wanted.startsWith(squash(s))) ?? list.find((s) => squash(s).includes(wanted));
    return slug ? { url: `https://kick.com/${slug}`, nome: slug } : null;
  } catch {
    return null; // sem internet ou busca mudou: abre a pesquisa do site
  }
}

/** @returns {{ acao: 'pesquisar'|'abrir'|'canal'|'preferir'|'qual'|'onde', site?: string, termo?: string, navegador?: string, url?: string, preferir?: boolean }|null} */
export function webRequest(text, now = Date.now()) {
  const said = stripWakeWord(String(text)).trim();
  if (MAIL.test(said)) return null;
  if (/^(?:(?:e|mas|t[áa]|jarvis),?\s+)*(?:aonde|onde|(?:em|no)\s+(?:que|qual)\s+(?:navegador|janela|lugar))(?!\p{L}).{0,30}(?<!\p{L})abriu(?!\p{L})/iu.test(said) && now - opened.at < LAST_MS) return { acao: 'onde' };
  const denied = DENIED.test(said);
  DENIED.lastIndex = 0;
  let t = said.replace(DENIED, ' ');
  if (/(^|\s)n[ãa]o\s/i.test(t)) return null;
  // "Lá onde está o YouTube já aberto" diz em qual navegador, não onde pesquisar
  t = t.replace(re(`,?\\s*(?:l[aá] )?onde (?:que )?(?:est[aá]|t[aá]|tem) (?:o |a )?(?:${PLACES})(?: (?:j[aá]|que))*(?: (?:est[aá]|t[aá]))?(?: aberto| aberta)?${E}`), ' ');
  const site = t.match(SITE) && idOf(t.match(SITE)[1]);
  const inTab = re(`${B}n(?:a|essa|aquela|esta) (?:mesma )?aba${E}`).test(t) && tabsBrowser(now);
  const navegador = t.match(BROWSER) ? browserId(t.match(BROWSER)[1]) : inTab || null;
  const before = recent(now);
  if (navegador && !site && /\b(usa|use|usar|prefiro|padr[aã]o)\b/i.test(t) && t.split(/\s+/).length <= 12) return { acao: 'preferir', navegador };
  if (before?.termo) {
    const place = t.replace(re(SITE.source, 'giu'), ' ').replace(re(BROWSER.source, 'giu'), ' ').replace(/\s+/g, ' ').trim();
    const termo = refineTerm(place, before.termo);
    const where = site ?? before.site;
    if (termo) return { acao: 'pesquisar', site: SITES[where]?.busca ? where : 'google', termo: termo.slice(0, 200), ...(navegador ?? before.navegador ? { navegador: navegador ?? before.navegador } : {}) };
  }
  if (!site && !navegador) return null;
  if (inTab && navegador === inTab && !SEARCH.test(t)) return null;
  const wrongTerm = /\bqueria que (voc[eê]|vc|c[eê])\b|\b(voc[eê]|vc) (s[oó] )?pesquisou\b|\bera (pra|para)\b/i.test(t);
  const correcting = denied || wrongTerm || /\b(eu )?(falei|disse|pedi)\b/i.test(t);
  const extra = { ...(navegador ? { navegador, ...(correcting && !wrongTerm ? { preferir: true } : {}) } : {}) };

  if (site && !correcting && !SEARCH.test(t) && SITES[site].busca && /^(kick|twitch|youtube)$/.test(site)) {
    const termo = channelOf(t, site);
    if (termo) return { acao: 'canal', site, termo, ...extra };
  }

  if (SEARCH.test(t) || (site && correcting && before?.termo)) {
    if (site && !SITES[site].busca) return null;
    const where = site ?? 'google';
    const dictated = t.match(DICTATED)?.[1];
    t = (dictated ?? t.slice(t.search(SEARCH)).replace(SEARCH, ' ')).replace(re(SITE.source, 'giu'), ' ').replace(re(BROWSER.source, 'giu'), ' ').replace(/\s+/g, ' ');
    const same = (wrongTerm && before?.termo && !/pesquis(?!ou|ad)\p{L}*/iu.test(t)) || /\b(ess[ae]|mesm[ao]) (mesma )?(pesquisa|busca|coisa)\b/i.test(said) || (correcting && !SEARCH.test(said));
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

/** Com o site, a preferência é só dele. */
export const setPreferred = (navegador, site) => updateVoiceConfig(site && Object.hasOwn(OWN, site) ? { navegadores: { ...readVoiceConfig().navegadores, [site]: navegador } } : { navegador });

/** @returns {Promise<{ ok: boolean, speech: string }>} */
const capital = (s) => s.replace(/^./, (c) => c.toUpperCase());
export async function webAction(r, { open = openWeb, find = findBrowser, prefer = setPreferred, channel = findChannel, goTo = async (...a) => (await import('./tabs.js')).goToTab(...a) } = {}) {
  if (r.acao === 'onde') return { ok: true, speech: `Abri ${opened.navegador ? `no ${browserName(opened.navegador)}` : 'no seu navegador padrão'}, em uma aba nova.` };
  const name = browserName(r.navegador);
  if (r.navegador && !find(r.navegador)) return { ok: false, speech: `Não achei o ${name} neste computador.` };
  if (r.acao === 'preferir') { prefer(r.navegador); return { ok: true, speech: `Certo, daqui em diante uso o ${name}.` }; }
  const site = SITES[r.site];
  if (r.acao === 'qual') return { ok: true, speech: `O que você quer que eu pesquise no ${site.nome}? Diga: pesquisa tal coisa no ${site.nome}.` };
  if (r.acao === 'canal') {
    const found = await channel(r.site, r.termo);
    const to = found?.url ?? (r.site === 'youtube' ? `${site.busca}${encodeURIComponent(r.termo)}&sp=EgIQAg%3D%3D` : site.busca + encodeURIComponent(r.termo));
    if (!(await open(to, { navegador: r.navegador }))) return { ok: false, speech: 'Não consegui abrir o navegador.' };
    rememberWeb({ url: to, site: r.site, navegador: r.navegador, termo: r.termo });
    return { ok: true, speech: found ? `Abri o canal ${found.nome} na ${site.nome}.` : `Procurei o canal ${r.termo} ${r.site === 'youtube' ? 'no' : 'na'} ${site.nome}. É só escolher na lista.` };
  }
  const url = r.acao === 'pesquisar' ? site.busca + encodeURIComponent(r.termo) : r.url ?? site.url;
  // Só para abrir o site: se ele já está em uma aba, vai até ela
  const there = r.acao !== 'pesquisar' && site && url === site.url && !r.nova && await goTo(site.nome, r.navegador ?? ownBrowser(url) ?? readVoiceConfig().navegador);
  if (there) {
    rememberWeb({ url, site: r.site, navegador: r.navegador });
    if (r.preferir) prefer(r.navegador, r.site);
    return { ok: true, speech: there === 'atras' ? `${capital(art(r.site))} ${site.nome} já está aberto, atrás da sua tela cheia.` : `${capital(art(r.site))} ${site.nome} já estava aberto. Fui até a aba.` };
  }
  const shown = await open(url, { navegador: r.navegador });
  if (!shown) return { ok: false, speech: 'Não consegui abrir o navegador.' };
  const behind = shown === 'atras' ? ' Ficou atrás da sua tela cheia.' : '';
  rememberWeb({ url, site: r.site, navegador: r.navegador, termo: r.termo ?? (r.url ? recent()?.termo : undefined) });
  if (r.preferir) prefer(r.navegador, r.site);
  const where = name ? `, no ${name}` : '';
  return { ok: true, speech: `${r.acao === 'pesquisar' ? `Pesquisei ${r.termo} n${art(r.site)} ${site.nome}${where}` : `Abri ${site ? `${art(r.site)} ${site.nome}` : 'a página'}${where}`}.${behind}${r.preferir ? ` Daqui em diante uso o ${name}${Object.hasOwn(OWN, r.site ?? '') ? ` para ${art(r.site)} ${site.nome}` : ''}.` : ''}` };
}
