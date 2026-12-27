import { editDistance, normalize } from '../voice/intentMatcher.js';
import { listChannels, savedTabs, saveChannels } from './channels.js';
import { titleRequest } from './title-request.js';
import { listTvs } from './store.js';
import { durationOf, knownTitles, saveDuration, seriesLength } from './titles.js';
import { episodeRow, has, videoOnly } from './tree.js';
import { fullscreen } from './ui.js';

/**
 * Assistir pela TV Box: YouTube e Brasil TV. No Brasil TV, os botões são achados
 * pelo nome interno, nunca por posição decorada. Só navega e toca: não apaga
 * histórico, não compra nada e não abre a seção adulta.
 */
const YT = 'com.google.android.youtube.tv';
const BR = 'com.interactive.brasiliptv';
const KEY = { voltar: 4, ok: 23, cima: 19, baixo: 20, esquerda: 21, direita: 22, proximo: 87, anterior: 88, tocar: 126, pausar: 127, alternar: 85, avancar: 90, retroceder: 89 };
/** Quanto cada toque pula: a seta no Brasil TV, conferida na TV; no YouTube, o costumeiro da tecla de avançar. */
const STEP = { [BR]: 5, [YT]: 10 };

/** "Creed II" é o "Creed 2" que a pessoa fala. V e X sozinhos podem ser só letras. */
const ROMAN = { ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9 };
const words = (s) => normalize(String(s)).replace(/\btemporada\b/g, 'temp').replace(/\b(?:i{2,3}|iv|vi{1,3}|ix)\b/g, (n) => ROMAN[n]).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w && !/^(o|a|os|as|de|do|da|the|normal)$/.test(w));
const near = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && editDistance(a, b) <= (a.length >= 8 ? 2 : 1));
/** O nome falado cabe nesse título? "black cover" vale para "Black Clover Temp.1". */
export function sameTitle(said, title) {
  const want = words(said);
  const have = words(title);
  return want.length > 0 && (want.every((w) => have.some((h) => near(w, h))) || (want.every((w) => !/^\d+$/.test(w) || have.includes(w)) && near(want.filter((w) => !/^\d+$/.test(w)).join(''), have.filter((w) => !/^(temp|\d+)$/.test(w)).join(''))));
}
/** Sem número no pedido, a continuação ("Creed III") fica depois do primeiro filme. */
const sequel = (said, title) => words(String(title).replace(/ ?Temp\.? ?\d+/i, '')).some((w) => /^\d$/.test(w) && !words(said).includes(w));
const inOrder = (said, list) => [...list].sort((a, b) => sequel(said, a.texto) - sequel(said, b.texto));
const best = (said, list) => list.find((n) => words(n.texto).join(' ') === words(said).join(' ')) ?? inOrder(said, list).find((n) => sameTitle(said, n.texto));
/** "HD mais" e "HD+" são outro canal, não o HD. */
const plus = (s) => String(s).replace(/\b(u?hd) ?(?:\+|mais\b|plus\b)/gi, '$1mais').replace(/\bsport tv\b/i, 'sportv').replace(/\bbandeirantes\b/i, 'band');
const bestChannel = (said, list) => { const hit = best(plus(said), list.map((n, i) => ({ texto: plus(n.texto), i }))); return hit ? list[hit.i] : null; };
/** Esse canal está nos favoritos salvos? @returns {string|null} */
export const favoriteChannel = (said, saved = listChannels()) => bestChannel(said, saved.map((texto) => ({ texto })))?.texto ?? null;
const byId = (nodes, id) => nodes.filter((n) => n.id === id);
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x < b.x + b.w && a.y < b.y + b.h;

class Lost extends Error {}

/** O título de que se falou por último: "agora coloca na temporada 2, episódio 16". */
let talked = { at: 0 };
const TALKED_MS = 3 * 60 * 60 * 1000;
export const forgetTitle = () => { talked = { at: 0 }; lastPage = { mark: null }; };
const lastTitle = (ms = TALKED_MS, now = Date.now()) => (now - talked.at < ms ? talked.nome : null);

/**
 * A página de cada título tem textos de tamanhos próprios (elenco, direção, ano). O desenho
 * interno dá os tamanhos em 0,1 s; ler o nome, com vídeo tocando, leva até 11 s.
 */
let lastPage = { mark: null };
const pageMark = (nodes) => { const l = nodes.filter((n) => /^(tvTime|mTextTimeType|mTextActor|mTextDirector|mTvGenre)$/.test(n.id)).map((n) => `${n.id}${n.w}x${n.h}`); return l.length > 3 ? l.join() : null; };

/** O que está aberto agora, lido na página que continua atrás do vídeo. @returns {Promise<{ nome: string, temporada: number|null }|null>} */
async function current(d, { season = false } = {}) {
  if (!/brasiliptv\/.*VodDetailsActivity$/.test(await d.focus())) return null;
  const mark = pageMark(await d.top());
  if (mark && lastPage.mark === mark && !season) return { nome: lastPage.nome, temporada: null };
  const nodes = await d.read();
  const nome = byId(nodes, 'mTextTitle').find((n) => n.y < 120 && !/^\d+( ?- ?\d+)?$/.test(n.texto))?.texto;
  if (nome && mark) lastPage = { mark, nome };
  return nome ? { nome, temporada: seasonOf(nodes) } : null;
}
/** Com uma temporada só não há o que escolher: ela aparece como "S1 - E220". */
function seasonOf(nodes) { return Number((byId(nodes, 'tvSeanson')[0]?.texto ?? byId(nodes, 'mTextUpdate')[0]?.texto.match(/^S\d+/)?.[0])?.match(/\d+/)?.[0] ?? 0) || null; }
/** É esse mesmo? "Creed" não serve para "Creed II": sem número, é o primeiro. */
const isOpen = (said, nome) => sameTitle(said, nome) && words(nome).filter((w) => /^\d+$/.test(w)).every((n) => words(said).includes(n));

/** Botões pelo nome interno, sem textos: 0,1 s, contra 3 a 8 s de `read`. */
async function look(d) {
  const nodes = (await d.top()).filter((n) => n.visivel && n.w > 0 && n.h > 0);
  return nodes.length ? nodes : d.read();
}
/** Espera um botão aparecer. */
async function untilSeen(d, id, ms = 5000) {
  for (let spent = 0; ; spent += 250) { const nodes = await look(d); if (byId(nodes, id).length || spent >= ms) return nodes; await d.wait(250); }
}

async function until(d, test, ms = 12000) {
  for (let spent = 0; spent <= ms; spent += 300) { if (test(await d.focus())) return true; await d.wait(300); }
  return false;
}

/** Leva o Brasil TV à tela inicial, de onde estiver. */
async function home(d) {
  for (let i = 0; i < 16; i++) {
    const at = await d.focus();
    if (!at.startsWith(`${BR}/`)) {
      const out = String(await d.shell('monkey', '-p', BR, '-c', 'android.intent.category.LEANBACK_LAUNCHER', '1').catch((err) => err.message));
      if (!/Events injected: 1/.test(out)) throw new Lost('Não achei o Brasil TV nessa TV Box.');
      await until(d, (f) => /HomeActivity$/.test(f), 20000);
    } else if (/WelcomeActivity$/.test(at)) await d.wait(1200);
    else if (/HomeActivity$/.test(at)) {
      const nodes = await look(d);
      // Com um canal em tela cheia, os botões do início continuam na lista, mas por baixo
      if (byId(nodes, 'mImgRecords').length && !fullscreen(nodes)) return nodes;
      await d.key(KEY.voltar);
      await d.wait(900);
    } else {
      // Com o cursor no campo da pesquisa, "voltar" não faz nada
      if (/VodSearchActivity$/.test(at) && (await d.top()).some((n) => n.foco && n.id === 'etSearchInput')) { await d.press(KEY.baixo); await d.wait(300); }
      await d.key(KEY.voltar);
      await d.wait(900);
    }
  }
  throw new Lost('O Brasil TV não chegou à tela inicial. Veja se apareceu algum aviso na TV.');
}

async function press(d, nodes, id) {
  const [node] = byId(nodes, id);
  if (!node) throw new Lost('A tela do Brasil TV não está como eu esperava. Me peça de novo.');
  await d.tap(node);
}

/** Toca em um botão do início só quando ele parou de mudar de lugar. */
async function steady(d, id) {
  let [node] = byId(await home(d), id);
  for (let i = 0; i < 6; i++) { await d.wait(250); const [now] = byId(await look(d), id); const same = now && node && now.x === node.x && now.y === node.y; node = now ?? node; if (same) break; }
  await press(d, node ? [node] : [], id);
}

const TABS = ['tv', 'jogos', 'destaques', 'filmes', 'series', 'kids', 'anime', 'explorar'];
async function openTab(d, aba) {
  await home(d);
  const nodes = await d.read();
  const tabs = byId(nodes, 'mRlTabItem').map((box) => ({ box, nome: normalize(byId(nodes, 'mTextTitle').find((t) => inside(t, box))?.texto ?? '') }));
  // "Kids" é um desenho, sem texto
  const tab = tabs.find((t) => t.nome === aba) ?? (aba === 'kids' ? tabs.find((t) => !t.nome) : null);
  if (!tab) throw new Lost(`Não achei a parte ${aba} no Brasil TV.`);
  await d.tap(tab.box);
  await d.wait(900);
}

const LISTS = { historico: 'mRbHistory', favoritos: 'mRbFavorite', 'minha lista': 'mRbSubscribe' };
async function openList(d, lista = 'historico') {
  let open = false;
  // Logo que o início aparece, os botões ainda mudam de lugar: errou, tenta de novo
  for (let i = 0; i < 3 && !open; i++) {
    await steady(d, 'mImgRecords');
    // Nada abriu: há uma janela por cima, como um aviso do aplicativo
    if (!await until(d, (f) => f && !/HomeActivity$/.test(f), 5000)) { await d.press(KEY.voltar); await d.wait(900); }
    open = /MyRecordActivity$/.test(await d.focus());
  }
  if (!open) throw new Lost('A listagem do Brasil TV não abriu.');
  // A página abre na última parte usada, que pode não ser a pedida
  await press(d, await untilSeen(d, LISTS[lista]), LISTS[lista]);
  await d.wait(900);
  return d.read();
}

const shows = (nodes) => byId(nodes, 'tvVideoName').map((n) => {
  const above = byId(nodes, 'tvUpdateNum').find((e) => Math.abs(e.x - n.x) < 60 && e.y < n.y && n.y - e.y < 200);
  const visto = above?.texto.match(/(\d+):(\d\d):(\d\d)/)?.slice(1).reduce((a, b) => a * 60 + Number(b), 0) ?? null;
  const state = byId(nodes, 'tvVideoState').find((e) => Math.abs(e.x - n.x) < 60 && e.y < n.y && n.y - e.y < 200);
  return { ...n, visto, temporada: Number(`${state?.texto ?? ''} ${n.texto}`.match(/temp\.? ?(\d+)/i)?.[1] ?? 0) || null, episodio: Number(above?.texto.match(/episodio (\d+)|episódio (\d+)/i)?.slice(1).find(Boolean) ?? 0) || null };
});

/** "Começar a partir de: 00:41:55", na pergunta do aplicativo, em segundos. */
const savedTime = (nodes) => byId(nodes, 'mTvPlayPositon')[0]?.texto.match(/(\d+):(\d+):(\d+)/)?.slice(1).reduce((a, b) => a * 60 + Number(b), 0) ?? null;
/** Série tem temporada ou lista de episódios; filme, não. */
const isSeries = (nodes) => ['llSeanson', 'mSelectionView'].some((id) => byId(nodes, id).length);

/** Na página do título: responde "Continuar" ou "Começar do início" (`zero`) e devolve a tela com os botões. */
async function details(d, zero = () => false) {
  if (!await until(d, (f) => /VodDetailsActivity$/.test(f))) throw new Lost('O título não abriu no Brasil TV.');
  for (let i = 0; i < 12; i++) {
    await d.wait(i ? 500 : 900); // a pergunta "Continuar" aparece um pouco depois
    const nodes = await look(d);
    if (byId(nodes, 'mBtnContinue').length) { await press(d, nodes, byId(nodes, 'mBtnReplay').length && zero(nodes) ? 'mBtnReplay' : 'mBtnContinue'); await d.wait(700); }
    // Tocando, a pergunta já não vem; carregando, ela ainda pode aparecer
    else if ((byId(nodes, 'mLayoutFullscreen').length || fullscreen(nodes)) && (i > 6 || await d.playing())) return nodes;
  }
  throw new Lost('O título abriu, mas não achei os botões dele.');
}

/** Espera a tela ficar como se quer, olhando o desenho interno, que é rápido. */
async function untilTop(d, test, ms = 1500) {
  for (let spent = 0; ; spent += 150) { const nodes = await d.top(); const ok = test(nodes); if (ok) return ok; if (spent >= ms) return null; await d.wait(150); }
}
/** Na página do título, põe o vídeo na tela cheia, onde as teclas dele valem. @returns {Promise<boolean>} */
export async function onVideo(d) {
  let nodes = await d.top();
  if (videoOnly(nodes)) return true;
  if (has(nodes, 'mPlaySettingView')) { await d.press(KEY.voltar); return Boolean(await untilTop(d, videoOnly)); }
  for (let i = 0; i < 3; i++) {
    const button = nodes.find((n) => n.visivel && n.id === 'mBtnContinue') ?? nodes.find((n) => n.visivel && n.id === 'mLayoutFullscreen');
    if (!button) return false;
    // O foco costuma estar no próprio vídeo: OK é mais rápido que o toque
    if (nodes.some((n) => n.foco && (n.id === 'mPlayerWindow' || n.id === button.id))) await d.press(KEY.ok); else await d.tap(button);
    if (await untilTop(d, (n) => videoOnly(n) || (button.id === 'mBtnContinue' && !has(n, 'mBtnContinue')), 3000) && videoOnly(nodes = await d.top())) return true;
  }
  return false;
}

/** Abre a lista de episódios por cima do vídeo. Depois de um toque na tela, a primeira tecla só acorda o controle. */
async function openRow(d) {
  let row = null;
  // Enquanto o episódio carrega ela não abre: insiste. Aberta sem episódios, é filme
  for (let i = 0; i < 8 && !row; i++) {
    if (i && has(await d.top(), 'mPlaySettingView')) break;
    await d.press(KEY.baixo);
    row = await untilTop(d, episodeRow, 900);
  }
  return row;
}

const playingSoon = async (d, ms = 20000) => { for (let spent = 0; spent <= ms; spent += 400) { if (await d.playing()) return true; await d.wait(400); } return false; };
const BAR_EDGE = 24; // a barra tem essa margem de cada lado, medida na TV
/** Toca na barra do vídeo: 0 é o começo, 1 é o fim. */
async function seekBar(d, part) {
  if (!await onVideo(d)) return false;
  if (has(await d.top(), 'mIvPlayStatus')) await d.press(KEY.alternar);
  if (!await playingSoon(d)) return false; // enquanto carrega, ele ignora o pulo
  await d.wait(800);
  for (let i = 0; i < 4; i++) {
    const find = (nodes) => nodes.find((n) => n.id === 'mPreviewSeekBar' && n.visivel && n.w > 0);
    let bar = find(await d.top());
    if (!bar) { await d.press(KEY.direita); bar = await untilTop(d, find, 900); }
    if (!bar) continue;
    // O relógio ao lado se atualiza a cada segundo e, passando de uma hora, estreita a barra: mede depois disso
    await d.wait(1100);
    bar = find(await d.top());
    if (!bar) continue;
    const before = await d.seeks();
    await d.tap({ ...bar, x: bar.x + BAR_EDGE + (bar.w - 2 * BAR_EDGE) * part, w: 0 });
    for (let j = 0; j < 12; j++) { if (await d.seeks() !== before) return true; await d.wait(250); }
  }
  return false;
}
/**
 * Vai a um tempo exato. O aplicativo não conta a duração, mas diz onde parou ao
 * reabrir o título: pula para o meio, sai, lê, e daí calcula o lugar na barra.
 * @returns {Promise<'ok'|'passou'|null>}
 */
async function goTo(d, segundos, card, key = null) {
  if (segundos <= 0) return await seekBar(d, 0) ? 'ok' : null;
  // Já medido: vai direto, sem sair do vídeo
  const known = durationOf(key);
  if (known) return segundos >= known - 20 ? 'passou' : await seekBar(d, segundos / known) ? 'ok' : null;
  if (!await seekBar(d, 0.5)) return null;
  await d.wait(1500);
  await d.press(KEY.alternar);
  await d.wait(400);
  let page = [];
  for (let i = 0; i < 4 && /VodDetailsActivity$/.test(await d.focus()); i++) {
    // Sem o nome no pedido, quem diz qual é o título é a página dele
    if (!card && !page.length && !videoOnly(await d.top())) page = await d.read();
    await d.press(KEY.voltar);
    await d.wait(900);
  }
  // Veio da pesquisa, ou de outro lugar: o histórico é onde está o minuto
  if (!/MyRecordActivity$/.test(await d.focus())) await openList(d);
  if (/MyRecordActivity$/.test(await d.focus())) {
    // A ordem do histórico pode ter mudado ou não: acha pelo nome, para nunca abrir outro título
    const list = shows(await d.read());
    const texts = page.map((n) => words(n.texto).join(' '));
    const bare = (s) => words(String(s).replace(/ ?Temp\.? ?\d+/i, '')).join(' ');
    const same = list.filter((n) => (card ? n.texto === card.texto : texts.includes(bare(n.texto))));
    card = same.length === 1 ? { ...same[0] } : null;
  }
  if (!card) return null;
  // A pergunta some sozinha em 5 segundos: abre e lê na mesma ida
  // O histórico já diz o minuto dos filmes; das séries, só a pergunta ao abrir
  let middle = card.visto ?? null;
  if (middle) await d.tap(card); else middle = savedTime(await d.read([`input tap ${Math.round(card.x + card.w / 2)} ${Math.round(card.y + card.h / 2)}`, 'sleep 1.5']));
  await details(d);
  if (!middle) return null;
  const total = (middle - 2) * 2;
  saveDuration(key, total);
  if (segundos >= total - 20) return 'passou';
  return await seekBar(d, segundos / total) ? 'ok' : null;
}

/** Escolhe a temporada na página do título. */
async function chooseSeason(d, temporada) {
  if (videoOnly(await d.top())) { await d.press(KEY.voltar); await d.wait(900); }
  let nodes = await d.read();
  if (byId(nodes, 'mBtnContinue').length) { await press(d, nodes, 'mBtnContinue'); await d.wait(900); nodes = await d.read(); }
  const is = (n) => Number(n.texto.match(/^temporada (\d+)$/i)?.[1]) === temporada;
  const now = byId(nodes, 'tvSeanson');
  if (now.length === 1 && is(now[0])) return true;
  if (!now.length) return seasonOf(nodes) === temporada;
  await d.tap(now[0]);
  await d.wait(900);
  let before = '';
  for (let i = 0; i < 6; i++) {
    nodes = await d.read();
    const list = byId(nodes, 'tvSeanson').filter((n) => n.y + n.h / 2 < 1075);
    const hit = list.find(is);
    if (hit) { await d.tap(hit); await d.wait(2500); return true; }
    const seen = list.map((n) => n.texto).join();
    if (!list.length || seen === before) break;
    before = seen;
    const x = String(Math.round(list[0].x + 60));
    const up = i < 4 && temporada < Math.max(...list.map((n) => Number(n.texto.match(/\d+/) ?? 0)));
    await d.shell('input', 'swipe', x, up ? '1040' : '760', x, up ? '760' : '1040', '500');
    await d.wait(500);
  }
  await d.press(KEY.voltar);
  return false;
}

const clock = (s) => { const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60; return [h && `${h} ${h === 1 ? 'hora' : 'horas'}`, m && `${m} ${m === 1 ? 'minuto' : 'minutos'}`, x && `${x} segundos`].filter(Boolean).join(' e '); };
/** Quanto dura um episódio dessa série: o que já foi medido, ou o comum em anime. */
function episodeLength(nome, nodes) {
  const known = seriesLength(nome);
  return known ?? (byId(nodes, 'mTvGenre').some((n) => /^anim[ea]/i.test(n.texto)) ? 23 * 60 : null);
}
/** O número do episódio com o símbolo de tocando, que cobre o número: conta pelos vizinhos. */
function markedEpisode(top, nodes) {
  const mark = top.find((n) => n.id === 'mImgPlaying' && n.visivel && n.w > 0)?.pai;
  if (!mark) return null;
  const row = byId(nodes, 'mTextTitle').filter((n) => /^\d+$/.test(n.texto) && Math.abs(n.y - mark.y) < 70).sort((a, b) => a.x - b.x);
  const near = [...row].sort((a, b) => Math.abs(a.x - mark.x) - Math.abs(b.x - mark.x))[0];
  if (!near || row.length < 2) return null;
  const step = Math.min(...row.slice(1).map((n, i) => n.x - row[i].x));
  return Number(near.texto) + Math.round((mark.x - near.x) / step) || null;
}
/**
 * "Em qual episódio eu parei em Naruto?": episódio pelo histórico, minuto pela pergunta que o
 * aplicativo faz ao abrir. Sai antes de tocar, para não mudar o ponto da pessoa.
 */
async function whereStopped(d, r, guess = async () => []) {
  // Página aberta e parada não diz o minuto: aí vale o histórico
  const now = await d.playing() ? await current(d, { season: true }) : null;
  if (now && (!r.nome || isOpen(r.nome, now.nome))) {
    talked = { nome: now.nome, at: Date.now() };
    const numero = markedEpisode(await d.top(), await d.read());
    return numero ? `${now.nome} está aberto agora, no episódio ${numero}${now.temporada ? ` da temporada ${now.temporada}` : ''}.` : `${now.nome} está aberto agora na TV.`;
  }
  const nome = r.nome ?? lastTitle();
  const seek = async (said) => {
    let nodes = await openList(d);
    for (let p = 0; p < 4; p++) {
      const list = shows(nodes);
      const same = said ? inOrder(said, list.filter((n) => sameTitle(said, n.texto) && (!r.temporada || n.temporada === r.temporada))) : list;
      if (same.length || !list.length) return same[0] ?? null;
      await d.shell('input', 'swipe', '1100', '950', '1100', '250', '700');
      await d.wait(800);
      nodes = await d.read();
    }
    return null;
  };
  let card = await seek(nome);
  for (const t of card || !nome ? [] : (await guess(nome)).slice(0, 2)) { card = await seek(t); if (card) break; }
  if (!card) return nome ? `Não achei ${nome} entre os últimos que você assistiu.` : 'Seu histórico do Brasil TV está vazio.';
  const what = title(card.texto);
  talked = { nome: what.replace(/, temporada \d+$/, ''), at: Date.now() };
  if (!card.episodio) return card.visto ? `Em ${what}, você parou em ${clock(card.visto)}.` : `${what} está no seu histórico, mas a TV não diz onde você parou.`;
  // A pergunta some sozinha em poucos segundos: abre e lê na mesma ida
  const asked = await d.read([`input tap ${Math.round(card.x + card.w / 2)} ${Math.round(card.y + card.h / 2)}`, 'sleep 1.5']);
  const at = savedTime(asked);
  await d.press(KEY.voltar);
  await d.wait(700);
  const length = at === null ? null : episodeLength(talked.nome, await d.read());
  for (let i = 0; i < 2 && /VodDetailsActivity$/.test(await d.focus()); i++) { await d.press(KEY.voltar); await d.wait(700); }
  const said = `Você parou no episódio ${card.episodio} de ${what}`;
  if (at === null) return `${said}.`;
  const spot = `${said}, em ${clock(at) || 'zero segundos'}.`;
  if (at < 120) return `${spot} Está bem no começo: falta assistir esse.`;
  if (length && at >= length * 0.9) return `${spot} Já está no fim, então o próximo é o ${card.episodio + 1}.`;
  return length ? `${spot} Falta terminar esse.` : spot;
}

/** Título, temporada, episódio e minuto em um pedido só. Filme sem minuto começa do zero. @returns {Promise<string>} */
async function openTitle(d, r, guess = async () => []) {
  let card = null;
  let nome = 'isso';
  // Antes de pesquisar, vê o que já está aberto
  let now = await current(d, { season: Boolean(r.temporada || (r.episodio && r.segundos)) });
  const last = lastTitle();
  if (!r.nome && !now && last) r = { ...r, nome: last };
  const here = Boolean(now && (!r.nome || isOpen(r.nome, now.nome)));
  if (here) {
    nome = now.nome;
    talked = { nome, at: Date.now() };
    if (!r.temporada && !r.episodio && r.segundos === undefined) { await onVideo(d); await playPause(d, true); return `${nome} já está na TV. Para começar de novo, diga: coloca do início.`; }
  } else if (r.nome) {
    now = null;
    const fits = (list) => { const same = inOrder(r.nome, list.filter((n) => sameTitle(r.nome, n.texto))); return same.find((n) => r.temporada && n.temporada === r.temporada) ?? same.find((n) => words(n.texto).join(' ') === words(r.nome).join(' ')) ?? same[0] ?? null; };
    card = fits(shows(await openList(d)));
    if (!card) {
      let list = await search(d, r.nome);
      // "Supernatural" aqui se chama "Sobrenatural": se só veio um título, é ele
      card = fits(list);
      // Ouvido errado ou descrito ("aquele do boxeador"): a IA diz o nome, e a pesquisa da TV confirma
      for (const t of card ? [] : await guess(r.nome)) {
        const other = sameTitle(t, r.nome) && words(t).join() === words(r.nome).join() ? [] : await search(d, t);
        const same = inOrder(t, other.filter((n) => sameTitle(t, n.texto)));
        card = same.find((n) => r.temporada && n.temporada === r.temporada) ?? same[0] ?? null;
        if (card) break;
      }
      card ??= (list.length && new Set(list.map((n) => n.texto)).size === 1 ? list.find((n) => n.temporada === r.temporada) ?? list[0] : null);
      if (!card) return list.length ? `Não achei ${r.nome} com esse nome. Achei: ${say(list)}. Diga: abre o primeiro na TV.` : `Não achei ${r.nome} no Brasil TV.`;
    }
    nome = title(card.texto).replace(/, temporada \d+$/, '');
    talked = { nome, at: Date.now() };
    await d.tap(card);
  } else return 'Não tem um título aberto no Brasil TV. Diga também o nome dele.';
  let series = !r.filme;
  let resumed = false;
  let asked = false;
  const fresh = r.segundos === 0 && !r.episodio && !r.temporada;
  const page = await details(d, (nodes) => { asked = true; series = isSeries(nodes); resumed = series && !fresh; return !resumed; });
  series = isSeries(page) || (series && fullscreen(page) && !pageMark(page)); // com a página montada atrás do vídeo, dá para saber
  if (r.temporada && (card?.temporada ?? (here ? now.temporada : null)) !== r.temporada && !await chooseSeason(d, r.temporada)) return `Não achei a temporada ${r.temporada} de ${nome}.`;
  const numero = r.episodio ?? (r.temporada ? 1 : null);
  if (numero && !await episode(d, numero)) return series ? `Abri ${nome}, mas não achei o episódio ${numero}.` : `Abri ${nome}. Parece ser um filme: não tem episódios.`;
  if (!await onVideo(d)) return `Abri ${nome}, mas o vídeo não foi para a tela cheia.`;
  if (card) { const mark = pageMark(await d.top()); if (mark) lastPage = { mark, nome }; }
  const what = [`${r.nome || here ? nome : 'Pronto'}`, r.temporada && `temporada ${r.temporada}`, numero && `episódio ${numero}`].filter(Boolean).join(', ');
  // A pergunta não veio: pode ter continuado de onde parou
  if (!series && !asked && !r.segundos && r.nome && !await seekBar(d, 0)) return `Coloquei ${what}, mas não consegui voltar para o início.`;
  if (!r.segundos) return r.nome || numero ? `Coloquei ${what}${resumed && !numero ? ', de onde você parou' : ', do início'}.`.replace('Coloquei Pronto, ', 'Coloquei ') : await seekBar(d, 0) ? 'Voltei para o início.' : 'Não consegui voltar para o início.';
  const season = r.temporada ?? card?.temporada ?? now?.temporada ?? null;
  // De série, só dá para guardar a duração sabendo qual é o episódio
  const key = series ? (numero ? `${nome}|${season ?? ''}|${numero}` : null) : nome === 'isso' ? null : nome;
  const went = await goTo(d, r.segundos, card, key);
  if (went === 'passou') return `Coloquei ${what}, mas ele tem menos de ${clock(r.segundos)}.`.replace('Coloquei Pronto, ', 'Coloquei ');
  return went ? `Coloquei ${what}, em ${clock(r.segundos)}.`.replace(/Coloquei Pronto, /, 'Coloquei ') : `Coloquei ${what}, mas não consegui ir para o minuto pedido.`.replace('Coloquei Pronto, ', 'Coloquei ');
}

/** Um episódio pelo número, sem sair do vídeo. Só escolhe depois de ler o número em foco. @returns {Promise<boolean>} */
async function numberedEpisode(d, numero) {
  if (!await onVideo(d) || !await openRow(d)) return false;
  const texts = async () => { const all = await d.read(); const from = all.findIndex((n) => n.id === 'mPlaySettingView'); const end = all.findIndex((n, i) => i > from && n.id === 'llMeun'); return from < 0 ? [] : all.slice(from, end < 0 ? undefined : end); };
  const close = async () => { await d.press(KEY.voltar); await untilTop(d, videoOnly, 900); return false; };
  const shown = byId(await texts(), 'mTextTitle');
  const range = (n) => n.texto.match(/^(\d+) ?- ?(\d+)$/)?.slice(1).map(Number);
  const group = shown.find((n) => { const r = range(n); return r && numero >= r[0] && numero <= r[1]; });
  if (shown.some(range) && !group) return close();
  if (group) { await d.tap(group); await d.wait(400); }
  for (let i = 0; i < 4 && !episodeRow(await d.top())?.some((e) => e.foco); i++) { await d.press(KEY.cima); await d.wait(200); }
  const first = group ? range(group)[0] : 1;
  await d.press(...Array(20).fill(KEY.esquerda)); // o grupo pode abrir onde parou
  if (numero > first) await d.press(...Array(numero - first).fill(KEY.direita));
  await d.wait(300);
  const seen = await texts();
  const focused = seen.filter((n) => n.foco).at(-1);
  if (!focused) return close();
  const under = byId(seen, 'mTextTitle').find((n) => inside(n, focused))?.texto;
  // O que está tocando mostra um desenho no lugar do número: confere pelos vizinhos e volta ao começo dele
  if (!under && episodeRow(await d.top())?.some((e) => e.foco && e.tocando)
    && byId(seen, 'mTextTitle').some((n) => Math.abs(n.y - focused.y) < 20 && Number(n.texto) === numero + Math.sign(n.x - focused.x) && Math.abs(n.x - focused.x) < 200)) { await close(); await seekBar(d, 0); return true; }
  if (under !== String(numero)) return close();
  await d.press(KEY.ok);
  await d.wait(500);
  if (!videoOnly(await d.top())) await close();
  return true;
}

/**
 * Próximo ou anterior sem sair do vídeo: a seta para baixo abre a lista por
 * cima dele, e o desenho interno diz qual episódio está tocando.
 * @returns {Promise<{ numero: number|null }|'sem-lista'|'limite'|null>} null se não deu para saber
 */
async function besideEpisode(d, passo) {
  if (!await onVideo(d)) return null;
  let row = await openRow(d);
  const close = async (result) => { await d.press(KEY.voltar); await untilTop(d, videoOnly, 900); return result; };
  if (!row) return has(await d.top(), 'mPlaySettingView') ? close('sem-lista') : null;
  for (let i = 0; i < 4 && !row.some((e) => e.foco); i++) { await d.press(KEY.cima); await d.wait(200); row = episodeRow(await d.top()) ?? row; }
  if (!row.some((e) => e.foco)) return close(null);
  const see = async () => { await d.wait(250); return episodeRow(await d.top()) ?? []; };
  // A lista abre no começo do grupo: anda até aparecer o que está tocando
  for (let i = 0; i < 5 && !row.some((e) => e.tocando); i++) { await d.press(...Array(5).fill(KEY.direita)); row = await see(); }
  if (!row.some((e) => e.tocando)) return close(null);
  for (let i = 0; i < 3; i++) {
    const away = row.findIndex((e) => e.tocando) + passo - row.findIndex((e) => e.foco);
    if (!away) break;
    await d.press(...Array(Math.abs(away)).fill(away > 0 ? KEY.direita : KEY.esquerda));
    row = await see();
  }
  const playing = row.findIndex((e) => e.tocando);
  if (playing + passo !== row.findIndex((e) => e.foco)) {
    // Fim do grupo ("1-20"): o seguinte fica na linha de baixo, um para o lado
    if (playing < 0 || !row[playing].foco) return close(null);
    const group = async () => { await d.wait(250); const n = (await d.top()).filter((x) => x.foco).at(-1); return n?.pai ? n.pai.filhos.indexOf(n) : -1; };
    await d.press(KEY.baixo);
    const from = await group();
    await d.press(passo > 0 ? KEY.direita : KEY.esquerda);
    if ((await see()).some((e) => e.foco) || await group() === from) return close('limite');
    await d.press(KEY.cima);
    row = await see();
    if (row.some((e) => e.tocando) || !row.some((e) => e.foco)) return close('limite');
    if (passo < 0) for (let i = 0; i < 4; i++) await d.press(...Array(6).fill(KEY.direita));
  }
  await d.press(KEY.ok);
  await d.wait(500);
  if (!videoOnly(await d.top())) await close(null);
  return { numero: null };
}

/** Acha no histórico, rolando um pouco. Sem nome, é o último assistido. */
async function fromHistory(d, nome) {
  let nodes = await openList(d);
  for (let page = 0; page < 3; page++) {
    const list = shows(nodes);
    const found = nome ? best(nome, list) : list[0];
    if (found) { await d.tap(found); return found; }
    if (!nome || !list.length) break;
    await d.shell('input', 'swipe', '1100', '950', '1100', '250', '700');
    await d.wait(900);
    nodes = await d.read();
  }
  return null;
}

async function search(d, termo) {
  await steady(d, 'mIvSearch');
  if (!await until(d, (f) => /VodSearchActivity$/.test(f))) throw new Lost('A pesquisa do Brasil TV não abriu.');
  await untilSeen(d, 'mBtKeySearch');
  await d.type(termo);
  await press(d, await look(d), 'mBtKeySearch');
  await d.wait(2500);
  const nodes = await d.read();
  return byId(nodes, 'mVpSearchResult').length ? shows(nodes) : [];
}

async function episode(d, numero) {
  if (has(await d.top(), 'mPlayerWindow') && await numberedEpisode(d, numero)) return true;
  if (fullscreen(await details(d))) { await d.key(KEY.voltar); await d.wait(1000); }
  let nodes = await d.read();
  const find = () => byId(nodes, 'mTextTitle').find((n) => n.texto === String(numero));
  const group = byId(nodes, 'mTextTitle').find((n) => { const m = n.texto.match(/^(\d+) ?- ?(\d+)$/); return m && numero >= m[1] && numero <= m[2]; });
  if (!find() && group) { await d.tap(group); await d.wait(900); nodes = await d.read(); }
  for (let i = 0; i < 3 && !find(); i++) {
    const row = byId(nodes, 'mTextTitle').find((n) => /^\d+$/.test(n.texto));
    if (!row) break;
    const y = String(row.y + 30);
    await d.shell('input', 'swipe', '1500', y, '500', y, '600');
    await d.wait(800);
    nodes = await d.read();
  }
  if (!find()) return false;
  await d.tap(find());
  await d.wait(2500);
  await details(d);
  await onVideo(d);
  return true;
}

/** Canais da lista aberta no painel do lado. A lista da tela de baixo usa os mesmos nomes internos. */
function panelChannels(nodes) {
  const from = nodes.findIndex((n) => n.id === 'mFlChildContent');
  const start = nodes.findIndex((n, i) => from >= 0 && i > from && n.id === 'mLvChannelList');
  if (start < 0) return [];
  const end = nodes.findIndex((n, i) => i > start && n.id === 'mLvChannelList');
  return byId(nodes.slice(start, end < 0 ? undefined : end), 'mTvChannelName');
}
const panelTitle = (nodes) => normalize(byId(nodes, 'mTvColumnTitle')[0]?.texto ?? '');

const onFavorites = (nodes) => /^favorit/.test(panelTitle(nodes));
const PANEL_CLOSES = 7000; // o painel do lado se fecha sozinho sem uso

/** Um canal em tela cheia, com o painel do lado fechado: ponto de partida de tudo. */
/** @returns {Promise<boolean>} true se a TV já estava em um canal */
async function toLive(d) {
  let nodes = /brasiliptv\/.*HomeActivity$/.test(await d.focus()) ? await look(d) : [];
  if (fullscreen(nodes) && byId(nodes, 'mFlMainLive').length) {
    if (byId(nodes, 'mLvTab').length) await d.wait(PANEL_CLOSES);
    return true;
  }
  nodes = await home(d);
  if (!byId(nodes, 'mFlMainLive').length) { await openTab(d, 'tv'); nodes = await untilSeen(d, 'mFlMainLive'); }
  await press(d, nodes, 'mFlMainLive');
  await d.wait(2000);
  return false;
}

/** A barra de ícones do painel é medida uma vez e lembrada. */
async function tabsBar(d) {
  const known = savedTabs();
  if (known) return known;
  for (let i = 0; i < 3; i++) {
    const nodes = await d.read(['input keyevent 23', 'sleep 1']);
    const bar = byId(nodes, 'mLvTab')[0];
    await d.wait(PANEL_CLOSES);
    if (bar) { saveChannels({ barra: bar }); return bar; }
  }
  throw new Lost('O painel de canais não abriu. Me peça de novo.');
}

/** Abre o painel em um ícone (0 é a pesquisa, 2 é a estrela), faz os gestos e lê, tudo antes de ele fechar. */
async function panel(d, index, gestures, ready) {
  const bar = await tabsBar(d);
  const at = `${Math.round(bar.x + bar.w / 2)} ${Math.round(bar.y + (bar.h / 4) * (index + 0.5))}`;
  for (let i = 0; i < 3; i++) {
    const nodes = await d.read(['input keyevent 23', 'sleep 1', `input tap ${at}`, 'sleep 1', ...gestures]);
    if (ready(nodes)) return nodes;
    await d.wait(PANEL_CLOSES);
  }
  return [];
}

const UP = ['input swipe 460 250 460 900 300', 'sleep 0.6'];
const DOWN = ['input swipe 460 900 460 250 700', 'sleep 0.8'];
/** Uma página dos favoritos, contada do começo: a lista abre onde parou da última vez. */
const favoritesPage = async (d, page) => panelChannels(await panel(d, 2, [...UP, ...UP, ...Array(page).fill(DOWN).flat()], onFavorites));

/** Lê a estrela inteira, ou para no canal pedido. */
async function browseFavorites(d, stop = () => null) {
  const all = [];
  for (let page = 0; page < 8; page++) {
    const list = await favoritesPage(d, page);
    const fresh = list.map((n) => n.texto).filter((t) => !all.includes(t));
    all.push(...fresh);
    const found = stop(list);
    if (found) return { found, all };
    if (!fresh.length || list.length < 5) break;
    await d.wait(PANEL_CLOSES);
  }
  if (all.length) saveChannels({ canais: all });
  return { found: null, all };
}

/** Qual canal está no ar, pela faixa de informações. */
async function onAir(d) {
  // A tecla também fecha a faixa: só aperta se ela não estiver à vista
  for (let i = 0; i < 2; i++) {
    const nome = byId(await d.read(has(await d.top(), 'mChannelName') ? [] : ['input keyevent 82', 'sleep 1']), 'mChannelName')[0]?.texto;
    if (nome) return nome;
  }
  return null;
}

/**
 * Um canal dos favoritos. A lista abre onde parou da última vez: olha primeiro, e só
 * rola se ele não estiver à vista, para o lado certo e o tanto que falta.
 */
async function favorite(d, nome) {
  const order = listChannels();
  const want = order.indexOf(nome);
  let gestures = [];
  for (let i = 0; i < 4; i++) {
    const list = panelChannels(await panel(d, 2, gestures, onFavorites));
    const found = list.find((n) => n.texto === nome);
    if (found) return found;
    const seen = list.map((n) => order.indexOf(n.texto)).filter((x) => x >= 0);
    await d.wait(PANEL_CLOSES);
    if (!seen.length || want < 0) return null; // a lista mudou: procura inteira
    const down = want > Math.max(...seen);
    const far = down ? want - Math.max(...seen) : Math.min(...seen) - want;
    gestures = Array(Math.max(1, Math.min(6, Math.ceil(far / Math.max(1, seen.length))))).fill(down ? DOWN : UP).flat();
  }
  return null;
}

/** Abre o canal: direto se está nos favoritos salvos; senão, pela lupa. */
async function channel(d, nome) {
  const live = await toLive(d);
  const saved = favoriteChannel(nome);
  const air = await onAir(d);
  if (air && (saved ? air === saved : bestChannel(nome, [{ texto: air }]))) return { canal: air, outros: [], ja: live };
  let found = saved ? await favorite(d, saved) : null;
  let outros = [];
  if (!found && (saved || !listChannels().length)) {
    ({ found } = await browseFavorites(d, (list) => (saved ? list.find((n) => n.texto === saved) : bestChannel(nome, list))));
    if (!found) await d.wait(PANEL_CLOSES);
  }
  if (!found) {
    const open = await panel(d, 0, [], (n) => byId(n, 'mEditSearch').length > 0);
    await press(d, open, 'mEditSearch');
    await d.type(nome.replace(/\bsport tv\b/, 'sportv').replace(/ ?(?:mais|plus)$/, ''));
    await d.wait(1200);
    let nodes = await d.read();
    if (!byId(nodes, 'mTextChannel').length) nodes = await d.read();
    const list = byId(nodes, 'mTextChannel');
    found = bestChannel(nome, list);
    outros = list.filter((n) => n !== found).map((n) => n.texto);
    if (!found) { await d.key(KEY.voltar); return { outros }; }
  }
  await d.tap(found);
  await d.wait(1500);
  const now = await onAir(d);
  return { canal: found.texto, outros: saved ? [] : outros, outro: now && now !== found.texto ? now : null };
}

async function playPause(d, tocar) {
  const at = await d.focus();
  if (/brasiliptv\/.*VodDetailsActivity$/.test(at) && await onVideo(d)) {
    // O som some também enquanto o vídeo carrega: quem diz se está pausado é o ícone
    const right = (nodes) => videoOnly(nodes) && has(nodes, 'mIvPlayStatus') !== tocar;
    if (right(await d.top())) return true;
    await d.key(KEY.alternar);
    return Boolean(await untilTop(d, right, 2500));
  }
  // O Brasil TV só obedece à tecla que alterna: confere antes, para não fazer o contrário
  if (at.startsWith(`${BR}/`) && await d.playing() === tocar) return true;
  const code = at.startsWith(`${BR}/`) ? KEY.alternar : tocar ? KEY.tocar : KEY.pausar;
  await d.key(code);
  for (let i = 0; i < 8; i++) { await d.wait(250); if (await d.playing() === tocar) return true; }
  return false;
}

/** O controle está no vídeo, e não na página que ficou por trás? */
const inPlayer = (nodes) => nodes.some((n) => { if (!n.foco) return false; for (let p = n; p; p = p.pai) if (p.id === 'mPlayerWindow') return true; return false; });
/** Pula `times` vezes no vídeo aberto. No Brasil TV, com a barra do vídeo escondida, o primeiro toque só a mostra. @returns {Promise<boolean>} */
export async function skip(d, times) {
  const n = Math.abs(times);
  if (!/brasiliptv\/.*VodDetailsActivity$/.test(await d.focus())) { await d.key(times > 0 ? KEY.avancar : KEY.retroceder, n); return true; }
  if (!await onVideo(d)) return false;
  const key = times > 0 ? KEY.direita : KEY.esquerda;
  // As setas só pulam com o foco na barra. Depois de um toque na tela, ele fica na página
  // de trás. Um toque no vídeo esconde a barra; com ela escondida, a primeira seta a mostra e leva o foco
  const ready = (nodes) => has(nodes, 'mSeekBar') && inPlayer(nodes);
  for (let i = 0; i < 3 && !ready(await d.top()); i++) {
    if (has(await d.top(), 'mSeekBar')) await d.tap({ id: 'video', x: 960, y: 400, w: 0, h: 0 });
    if (!await untilTop(d, (nodes) => !has(nodes, 'mSeekBar'), 6000)) return false;
    await d.press(key);
    await untilTop(d, ready, 900);
  }
  if (!ready(await d.top())) return false;
  await d.key(key, n);
  return true;
}

/** Avança ou volta alguns segundos. @returns {Promise<string>} */
async function jump(d, segundos) {
  const at = await d.focus();
  const app = at.split('/')[0];
  if (!Object.hasOwn(STEP, app)) return 'Não tem um vídeo aberto na TV.';
  if (/brasiliptv\/.*HomeActivity$/.test(at)) return 'Canal ao vivo não avança nem volta.';
  if (app === BR) {
    if (!/VodDetailsActivity$/.test(at)) return 'Não tem um vídeo aberto na TV.';
  }
  const times = Math.max(1, Math.min(120, Math.round(Math.abs(segundos) / STEP[app])));
  if (!await skip(d, segundos > 0 ? times : -times)) return 'O vídeo não aceitou o pulo agora. Me peça de novo em alguns segundos.';
  const total = times * STEP[app];
  const tempo = total >= 60 && total % 60 === 0 ? `${total / 60} ${total === 60 ? 'minuto' : 'minutos'}` : `${total} segundos`;
  return `${segundos > 0 ? 'Avancei' : 'Voltei'} ${tempo}.`;
}

/** O que vai no endereço passa pelo terminal da TV: nada além de letras, números, % e hífen. */
const query = (s) => encodeURIComponent(String(s).slice(0, 120)).replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
async function youtube(d, termo, tocar) {
  await d.shell('am', 'start', '-a', 'android.intent.action.VIEW', '-d', `https://www.youtube.com/results?search_query=${query(termo)}`, YT);
  if (!await until(d, (f) => f.startsWith(`${YT}/`))) throw new Lost('O YouTube não abriu na TV.');
  if (!tocar) return;
  await d.wait(6500); // a lista demora a aparecer, e já vem no primeiro
  await d.key(KEY.ok);
}

const title = (s) => String(s).replace(/ Temp\.(\d+)/, ', temporada $1');
const say = (list) => list.slice(0, 4).map((n) => title(n.texto)).join('; ');

/** @param {object} r - Pedido de `watchRequest`. @param {ReturnType<typeof import('./ui.js').device>} d @returns {Promise<string>} a fala */
export async function runWatch(r, d, { guess } = {}) {
  try {
    if (r.acao === 'pausar' || r.acao === 'tocar') {
      const tocar = r.acao === 'tocar';
      if (await playPause(d, tocar)) return tocar ? 'Voltou a tocar na TV.' : 'Pausei a TV.';
      return tocar ? 'Mandei tocar, mas a TV continua sem som. Veja se tem algum vídeo aberto.' : 'Mandei pausar, mas o som continua. Canal ao vivo costuma não pausar.';
    }
    if (r.acao === 'pular') return await jump(d, r.segundos);
    if (r.acao === 'youtube') { await youtube(d, r.termo, r.tocar); return r.tocar ? 'Abri o primeiro resultado do YouTube na TV.' : 'Pesquisei no YouTube da TV. Diga: abre o primeiro na TV.'; }
    if (r.acao === 'escolher') {
      const at = await d.focus();
      if (at.startsWith(`${YT}/`)) { if (r.numero > 1) await d.key(KEY.direita, r.numero - 1); await d.wait(300); await d.key(KEY.ok); return 'Abri na TV.'; }
      if (!at.startsWith(`${BR}/`)) return 'Não tem uma lista aberta na TV. Pesquise primeiro.';
      const item = shows(await d.read())[r.numero - 1];
      if (!item) return 'Não achei esse item na tela da TV.';
      await d.tap(item);
      await details(d);
      await onVideo(d);
      return `Abri ${title(item.texto)}.`;
    }
    if (r.acao === 'inicio-app') { await home(d); return 'Abri o Brasil TV.'; }
    if (r.acao === 'aba') { await openTab(d, r.aba); return `Abri ${r.aba} no Brasil TV.`; }
    if (r.acao === 'lista') { const list = shows(await openList(d, r.lista)); return list.length ? `Abri. Os primeiros são: ${say(list)}.` : 'Abri, mas não tem nada nessa lista.'; }
    if (r.acao === 'salvar-canais') {
      await toLive(d);
      const { all } = await browseFavorites(d);
      if (!all.length) return 'Não achei canais na estrela do Brasil TV.';
      return `Salvei ${all.length} canais favoritos: ${all.slice(0, 30).join(', ')}.`;
    }
    if (r.acao === 'canal') {
      const { canal, outros, outro, ja } = await channel(d, r.nome);
      if (ja) return `Já está em ${canal}.`;
      if (ja === false) return `Voltei para ${canal}.`;
      if (outro) return `Escolhi ${canal}, mas a TV mostra ${outro}. Me peça de novo.`;
      if (canal) return `Coloquei em ${canal}.${outros.length ? ` Também tem ${outros.slice(0, 3).join(', ')}.` : ''}`;
      return `Não achei o canal ${r.nome}.${outros.length ? ` Parecidos: ${outros.slice(0, 4).join(', ')}.` : ''}`;
    }
    if (r.acao === 'onde') return await whereStopped(d, r, guess);
    if (r.acao === 'episodio') {
      let show = null;
      const at = await d.focus();
      const open = /brasiliptv\/.*VodDetailsActivity$/.test(at);
      if (r.passo && !r.nome) {
        const vez = r.passo > 0 ? 'próximo' : 'anterior';
        if (at.startsWith(`${YT}/`)) { await d.key(r.passo > 0 ? KEY.proximo : KEY.anterior); return r.passo > 0 ? 'Passei para o próximo vídeo.' : 'Voltei para o vídeo anterior.'; }
        if (open) {
          const done = await besideEpisode(d, r.passo);
          if (done?.numero === null) return r.passo > 0 ? 'Coloquei o próximo episódio.' : 'Voltei para o episódio anterior.';
          if (done === 'sem-lista') return 'Isso não tem lista de episódios. Deve ser um filme.';
          if (done === 'limite') return `Não há episódio ${vez} nesta temporada.`;
          if (!await d.playing()) return 'O episódio ainda está carregando. Me peça de novo em alguns segundos.';
          return 'Não consegui ver qual episódio está passando. Diga o número, por exemplo: coloca o episódio 5 na TV.';
        }
      }
      if (r.passo || r.nome || !open) {
        // "Então coloca o próximo", logo depois de perguntar onde parou
        if (!r.nome && !open) r = { ...r, nome: lastTitle(10 * 60 * 1000) ?? undefined };
        show = await fromHistory(d, r.nome);
        if (!show) return r.nome ? `Não achei ${r.nome} no seu histórico.` : 'Seu histórico do Brasil TV está vazio.';
        if (r.passo && !show.episodio) return `Abri ${title(show.texto)}, mas não sei em qual episódio você estava.`;
      }
      const numero = r.numero ?? show.episodio + r.passo;
      return numero > 0 && await episode(d, numero) ? `Coloquei o episódio ${numero}${show ? ` de ${title(show.texto)}` : ''}.` : `Não achei o episódio ${Math.max(0, numero)}.`;
    }
    if (r.acao === 'titulo') return await openTitle(d, r, guess);
    // "Coloca Creed 2": acha onde estiver e já põe para tocar
    if (r.acao === 'continuar' && r.nome && !r.retomar) return await openTitle(d, { nome: r.nome }, guess);
    if (r.acao === 'continuar') {
      const show = await fromHistory(d, r.nome);
      if (show) {
        await details(d);
        await onVideo(d);
        return `Abri ${title(show.texto)}${show.episodio ? `, episódio ${show.episodio}` : ''}, de onde você parou.`;
      }
      if (!r.nome) return 'Seu histórico do Brasil TV está vazio.';
    }
    const list = await search(d, r.nome ?? r.termo);
    if (!list.length) return `Não achei ${r.nome ?? r.termo} no Brasil TV.`;
    return `${r.acao === 'continuar' ? 'Não está no seu histórico, então pesquisei. ' : ''}Achei: ${say(list)}. Diga: abre o primeiro na TV.`;
  } catch (err) {
    if (err instanceof Lost) return err.message;
    // Defeito do Jarvis: não culpa a TV
    if (err instanceof TypeError || err instanceof ReferenceError) return 'Tive um erro meu ao mexer na TV, e parei. Tente de novo; se repetir, é defeito do Jarvis.';
    return 'A TV Box parou de responder no meio do pedido. Veja se ela está ligada e tente de novo.';
  }
}

const TV_WORD = /\b(tv|tevê|teve|televisao|televisor)\b/;
const PLACE = /\b(?:(?:la|ai|aqui) )?(?:(?:n[oa]|d[oa]|pel[oa]|pr[oa]) )?(?:minha |meu )?(?:aplicativo )?(?:brasil tv|tv brasil|tv ?box|tv|teve|televisao|televisor)\b/g;
const TUBE = /\b(?:(?:n|d)?[oa] )?you ?tube\b/g;
export const CHANNEL = /^(globo|sbt|record|band|bandeirantes|rede tv|cultura|sport ?tv|espn|premiere|gnt|multishow|telecine|hbo|tnt|warner|discovery|cartoon|megapix|globo ?news|cnn|gloob|combate|nickelodeon|disney channel)\b/;
const ORDER = { primeiro: 1, primeira: 1, segundo: 2, segunda: 2, terceiro: 3, terceira: 3, quarto: 4, quarta: 4, quinto: 5, quinta: 5 };
/** Coisas do computador que a pessoa quer ver na TV: não são título de filme. */
const NOT_TITLE = /^(?:(?:o|a|os|as|um|uma|meu|minha|esse|essa|isso|algo|alguma?) ?)*(?:computador|pc|celular|tela|imagem|hdmi|volume|som|foto|fotos|video|videos|jogo|jogos|filme|filmes|serie|series|musica|musicas|isso|algo|coisa|apresentacao|antena|cabo|mudo|legenda|\d+|)$/;

const COUNT = { um: 1, dois: 2, tres: 3, cinco: 5, dez: 10, quinze: 15, vinte: 20, trinta: 30, quarenta: 40, meio: 0.5 };
/** "Volta 15 segundos", "avança um minuto na TV", "volta um pouco na TV". */
function jumpRequest(t) {
  const m = t.match(/^(?:(?:pode|consegue|da pra) )?(avanc|adiant|pul|retroced|volt|rebobin)\w* (?:(?:o|a|mais|so) )?(?:(?:video|episodio|filme|serie|anime) )?(?:(?:para|pra) (?:frente|tras) )?(?:(\d{1,3}|um|dois|tres|cinco|dez|quinze|vinte|trinta|quarenta|meio) (segundos?|minutos?)|(um pouco|um pouquinho|pouco))(?: (?:para|pra) (frente|tras))?( (?:n[ao]|d[ao]) (?:brasil tv|tv brasil|you ?tube d?n?a tv|minha tv|tv|televisao|video|episodio|filme))?$/);
  // Sem dizer quanto nem onde, pode ser a página do computador
  if (!m || (m[4] && !m[6])) return null;
  const back = m[5] ? m[5] === 'tras' : /^(retroced|volt|rebobin)/.test(m[1]);
  const segundos = m[4] ? 15 : (COUNT[m[2]] ?? Number(m[2])) * (m[3].startsWith('m') ? 60 : 1);
  return segundos > 0 ? { acao: 'pular', segundos: back ? -segundos : segundos } : null;
}

/** "Abre a Globo", "coloca no GNT": basta o nome, se o canal está nos favoritos salvos. */
function favoriteRequest(t) {
  const nome = t.replace(/^(?:(?:ta|ok|agora|entao|ai|e) )+/, '').replace(/ (?:por favor|(?:pra|para) mim)$/, '').replace(/ n[oa] (?:brasil tv|tv brasil|tv ?box|minha tv|televisao)$/, '').replace(/(?<!rede) na tv$/, '').match(/^(?:abr\w+|coloc\w+|bot(?:a|ar|e)|poe|pass\w+|mud\w+|troc\w+|entr\w+|volt\w+|vai|quero (?:ver|assistir)) (?:(?:l[a]|ai) )?(?:(?:n?[oa]|pr[oa]|para(?: [oa])?|em) )?(?:canal (?:d?[oa] )?)?(.+)$/)?.[1];
  if (!nome || nome.split(' ').length > 4) return null;
  if (nome !== 'rede tv' && words(nome).every((w) => /^(rede|tv|hd|uhd|rj|mais|band\w{4,}|\d+)$/.test(w))) return null;
  return favoriteChannel(nome) ? { acao: 'canal', nome } : null;
}

/** "Lá em Naruto, eu parei em qual episódio?" @returns {{ acao: 'onde', nome?: string, temporada?: number }|null} */
export function whereRequest(said, { near = false, hasTv = listTvs().length > 0 } = {}) {
  const t = said.replace(/[,.;:!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!hasTv || t.split(' ').length > 30 || /\b(projeto|codigo|livro|podcast|celular|computador|jogo|tarefa|netflix|spotify|you ?tube)\b|^(?:nao |continu|retom|coloc|bot|poe|abr\w+ .*de onde)/.test(t)) return null;
  const mine = /\b(?:parei|parou|paramos|estou|to|tou|tava|estava|fiquei|(?:eu|que) (?:vi|assisti|estive))\b/;
  const episode = /\b(?:qual|que|quais|quantos?|numero|ultimo) (?:(?:e|foi|era|o|a|do) )*(?:ultimo )?(?:episodio|capitulo)\b/;
  const place = /\bonde\b|\b(?:qual|que) (?:e )?(?:o )?(?:minuto|parte)\b/;
  if (!mine.test(t) || !(episode.test(t) || (place.test(t) && (near || TV_WORD.test(t))))) return null;
  const temporada = Number(t.match(/\b(?:na |da )?temporada (\d+)\b/)?.[1] ?? 0) || undefined;
  let nome = t.replace(PLACE, ' ').replace(/\b(?:na |da )?temporada \d+\b/g, ' ').replace(/\b(?:e )?(?:em |no |o )?(?:qual|que) (?:e )?(?:o )?minuto\b/g, ' ').replace(new RegExp(episode, 'g'), ' ').replace(place, ' ').replace(new RegExp(`(?:\\bque )?(?:\\beu )?${mine.source}`, 'g'), ' ');
  nome = nome.replace(/\b(?:(?:e |me |pode |voce |consegue )*(?:verifi\w+|confer\w+|pesquis\w+|procur\w+|busc\w+|descobr\w+|fal(?:a|ar|e)|diz(?:er)?|diga|ve|ver|veja|olh(?:a|ar|e)|sabe|lembra))\b/g, ' ').replace(/\b(?:por favor|(?:pra|para) mim)\b/g, ' ').replace(/\s+/g, ' ').trim();
  for (let old = ''; old !== nome;) { old = nome; nome = nome.replace(/^(?:ah?|e|ou|la|ai|ali|em|n[oa]s?|d[eoa]s?|o|que|eu|entao|agora|se|serie|anime|filme|desenho|assistindo)(?: |$)/, '').replace(/(?:^| )(?:e|la|ai|em|n[oa]s?|d[eoa]s?|o|a|que|eu|agora|mesmo|assistindo|serie|anime|filme)$/, '').trim(); }
  return { acao: 'onde', ...(nome && nome.split(' ').length <= 7 ? { nome } : {}), ...(temporada ? { temporada } : {}) };
}

/** "Coloca no episódio que eu parei de Black Clover", "coloca lá o episódio que eu parei, quero assistir". @returns {{ acao: 'continuar', retomar: true, nome?: string }|null} */
export function resumeRequest(said, { near = false, hasTv = listTvs().length > 0, known = knownTitles } = {}) {
  const t = said.replace(/[,.;:!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!hasTv || t.split(' ').length > 25 || /\b(nao|projeto|codigo|livro|podcast|celular|computador|jogo|tarefa|netflix|spotify|you ?tube|musica|relatorio|texto|conversa|lembr\w+|avis\w+|pc|navegador|chrome|brave|site|internet|prime|disney|hbo|globoplay|curso|aulas?|leitura|pagina|documento|planilha|branch|estudos?|trabalho|ditado|rascunho|anotac\w+|video)\b/.test(t)) return null;
  const verb = /^(?:(?:entao|agora|ai|e|ah|ta|ok|voce|pode|consegue|eu quero que voce|quero que voce) )*(?:coloc\w+|bot(?:a|ar|e|o)|poe|por|abr\w+|continu\w+|retom\w+|toc(?:a|ar|que)|solt\w+|volt\w+|entr\w+|vai|quero (?:continuar|assistir|ver))\b/;
  const mine = /\b(?:(?:que|de|do|em|n[oa]|la|ali)? ?onde|que|em que|de que) (?:eu |a gente |nos )?(?:parei|parou|paramos|tinha parado|estava|tava|fiquei)\b/;
  if (!verb.test(t) || !mine.test(t)) return null;
  const episode = /\b(?:episodio|capitulo)\b/.test(t);
  let nome = t.replace(PLACE, ' ').replace(verb, ' ').replace(mine, ' ').replace(/\b(?:(?:eu )?quero (?:assistir|ver|continuar)|por favor|(?:pra|para) mim|(?:n?[oa] )?(?:mesmo )?(?:ultimo )?(?:episodio|capitulo)|onde)\b/g, ' ').replace(/\s+/g, ' ').trim();
  for (let old = ''; old !== nome;) { old = nome; nome = nome.replace(/^(?:e|la|ai|ali|em|n[oa]s?|d[eoa]s?|os?|as?|que|eu|agora|assistindo|assistir|serie|anime|filme|desenho)(?: |$)/, '').replace(/(?:^| )(?:e|la|ai|em|n[oa]s?|d[eoa]s?|os?|as?|que|eu|agora|mesmo|assistindo|serie|anime|filme)$/, '').trim(); }
  if (nome.split(' ').length > 7) return null;
  // "Coloca onde eu parei nos Originais": quem tem TV assiste nela, a não ser que diga outro lugar
  const seen = nome && (/\bonde\b/.test(t) || known().some((k) => sameTitle(nome, k)));
  if (!episode && !near && !TV_WORD.test(t) && !seen && !/\b(?:assistir|assistindo|serie|anime|filme|desenho)\b/.test(t)) return null;
  return { acao: 'continuar', retomar: true, ...(nome ? { nome } : {}) };
}

/** @param {string} t - Frase já normalizada, sem o chamado. @returns {object|null} */
export function watchRequest(t, { near = false } = {}) {
  const where = whereRequest(t, { near });
  if (where) return where;
  const resume = resumeRequest(t, { near });
  if (resume) return resume;
  const favorite = favoriteRequest(t);
  if (favorite) return favorite;
  if (/^(?:atualiz|salv|guard|grav|l[ei]|quais|mostr|list)\w* .*\bcana(?:l|is) favoritos\b/.test(t) || /^(?:atualiz|salv|guard)\w* .*\bfavoritos .*\btv\b/.test(t)) return { acao: 'salvar-canais' };
  if (!t || t.split(' ').length > 22 || /\bnao\b|^(por ?que|o que|quanto|quando|qual|quem|onde|sera|se)\b|\b(compr\w+|preco|lembr\w+|avis\w+|agenda|whats ?app|mensagem|navegador|chrome|brave)\b/.test(t)) return null;
  const brasil = /\b(brasil tv|tv brasil)\b/.test(t);
  const jumped = jumpRequest(t);
  if (jumped) return jumped;
  const full = titleRequest(t, { near });
  if (full) return full;
  const clip = TV_WORD.test(t) && t.match(/^(?:(?:coloca|passa|vai|volta|bota|poe|abre|toca|pula)r? )?(?:n?o |pr[oa] |para o )?(proximo video|video seguinte|video anterior)\b/);
  if (clip) return { acao: 'episodio', passo: /anterior/.test(clip[1]) ? -1 : 1 };
  const step = t.match(/^(?:(?:coloca|passa|vai|volta|bota|poe|abre|solta|pula)r? )?(?:n?o |pr[oa] |para o )?(proximo episodio|episodio seguinte|episodio anterior|(?<=pula(?:r)? o )episodio(?= n[ao] ))(?: (?:de|do|da) (.+?))?(?: n[ao] (?:brasil tv|tv brasil|tv|televisao))?$/);
  if (step) return { acao: 'episodio', passo: /anterior/.test(step[1]) ? -1 : 1, ...(step[2] && !/^(brasil tv|tv)$/.test(step[2]) ? { nome: step[2] } : {}) };
  if (!TV_WORD.test(t)) return null;
  if (/\b(volume|som|tela|site|projeto|alt[ao]|baix[ao]|rede|wi ?fi|google|configur\w+|depuracao|conect\w+|control\w+|liga|ligue|ligar|desliga\w*)\b/.test(t)) return null;
  // "Na TV", "no Brasil TV": lugar onde fazer, não o assunto da frase
  if (!brasil && !/\b(?:n[oa]|d[oa]|pel[oa]|pr[oa]) (?:minha )?(?:tv|teve|televisao|televisor)\b(?! \w+ (?:samsung|lg)\b)/.test(t) && !/^(paus|despaus)\w+ /.test(t)) return null;
  const tube = /\byou ?tube\b/.test(t);
  const core = t.replace(PLACE, ' ').replace(TUBE, ' ').replace(/^\s*(?:(?:agora|entao|ai|e|la) )+/, '').replace(/\s+(por favor|pra mim|para mim)$/, '').replace(/\s+/g, ' ').trim();
  const ep = core.match(/^(?:coloca|bota|poe|abre|solta|toca|passa)\w* (?:n?o |pr[oa] )?episodio (\d{1,4})(?: (?:de|do|da) (.+))?$/);
  if (ep) return { acao: 'episodio', numero: Number(ep[1]), ...(ep[2] ? { nome: ep[2] } : {}) };
  if (/^(paus\w+|d[aeá]r? (um )?pause)( (o|a) (video|filme|episodio|serie|anime|desenho))?( [oa])?$/.test(core)) return { acao: 'pausar' };
  if (/^(despaus\w+|tira do pause|d[aeá]r? (um )?play|(continua|volta) (a tocar|a passar|o (video|filme|episodio)))( (o|a) (video|filme|episodio|serie|anime|desenho))?( [oa])?$/.test(core)) return { acao: 'tocar' };
  const nth = core.match(/^(?:abre|abrir|coloca|toca|escolhe|clica|entra|bota|poe|solta)\w* (?:n?[oa] )?(primeir[oa]|segund[oa]|terceir[oa]|quart[oa]|quint[oa])(?: (?:video|resultado|item|da lista|filme|opcao))?$/);
  if (nth) return { acao: 'escolher', numero: ORDER[nth[1]] };
  const find = core.match(/^(?:pesquis|procur|busc)\w* (?:por |pel[oa] |o video |o filme |a serie |o anime )?(.+)$/)?.[1];
  if (find && !NOT_TITLE.test(find) && !/^(rede|aparelho|[oa])\b/.test(find)) return tube ? { acao: 'youtube', termo: find } : { acao: 'pesquisar', termo: find };
  const rest = core.match(/^(?:quero (?:assistir|ver)|assist\w+|abr\w+|coloc\w+|bot(?:a|ar|e)|poe|entr\w+|vai|solt\w+|volt\w+(?= (?:para|pr[oa]|n[oa]) )|toc(?:a|ar|que)|continu\w+|retom\w+|mostr\w+)(?: (.+))?$/)?.[1]?.trim();
  if (tube) return rest && !NOT_TITLE.test(rest) ? { acao: 'youtube', termo: rest.replace(/^(?:o |um )?video (?:d[eoa] )?/, ''), tocar: true } : null;
  const again = /^(continu|retom)/.test(core);
  if (brasil && /^(abr\w+|entr\w+|coloc\w+)(?: n?[oa])?$/.test(core)) return { acao: 'inicio-app' };
  if (!rest) return again ? { acao: 'continuar' } : null;
  const what = rest.replace(/^(?:(?:n?[oa]s?|em|um|uma|meus?|minhas?|pr[oa]|para) )+/, '');
  if (/^(historico|listagem|lista)$/.test(what) && !/minha lista/.test(core)) return { acao: 'lista', lista: 'historico' };
  if (/^(favoritos?)$/.test(what)) return { acao: 'lista', lista: 'favoritos' };
  if (/minha lista$/.test(core)) return { acao: 'lista', lista: 'minha lista' };
  if (brasil && TABS.includes(what.replace(/^(parte|aba) (?:d[eoa] )?/, ''))) return { acao: 'aba', aba: what.replace(/^(parte|aba) (?:d[eoa] )?/, '') };
  if (brasil && /^(filme|serie|jogo)$/.test(what)) return { acao: 'aba', aba: `${what}s` };
  if (/^canal /.test(what) || CHANNEL.test(what)) return { acao: 'canal', nome: what.replace(/^canal (?:d[eoa] )?/, '') };
  if (/^(?:episodio |que |de onde )?.*\b(?:eu )?(?:tava|estava|parei|parou)\b/.test(what)) {
    const nome = what.match(/\bepisodio (?:de|do|da) (.+?) (?:que|de onde)\b/)?.[1] ?? what.match(/\b(?:tava|estava|parou|parei) (?:de|do|da|em|n[oa]) (.+)$/)?.[1] ?? what.match(/^(.+?) (?:que|de onde) (?:eu )?(?:tava|estava|parei)/)?.[1];
    return { acao: 'continuar', retomar: true, ...(nome && !/^(episodio|ultimo|anime|serie|filme)$/.test(nome) ? { nome } : {}) };
  }
  const nome = what.replace(/^(?:assistindo|assistir|ver|vendo|passar) (?:[oa] )?/, '').replace(/^(?:anime|filme|serie|desenho|episodio) (?:d[eoa] )?/, '');
  if (NOT_TITLE.test(nome)) return again ? { acao: 'continuar' } : null;
  return { acao: 'continuar', nome, ...(again ? { retomar: true } : {}) };
}
