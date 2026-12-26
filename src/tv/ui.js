import { runAdb } from '../phone/adb.js';
import { remoteFor } from './remote.js';
import { parseTop } from './tree.js';

/**
 * O que está escrito na tela da TV Box e onde, pela acessibilidade do Android.
 * Serve quando o aplicativo não deixa fotografar a tela, e para achar botões
 * pelo nome. Nada daqui vai à IA nem a log.
 */
const FILE = '/data/local/tmp/jarvis-tela.xml';
const READ = (before) => `${before.map((c) => `${c}; `).join('')}rm -f ${FILE}; uiautomator dump ${FILE} >/dev/null 2>&1; cat ${FILE}; rm -f ${FILE}`;
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => (dec || hex ? String.fromCodePoint(Math.min(0x10ffff, parseInt(dec ?? hex, dec ? 10 : 16))) : ENTITY[name] ?? all));

/** @returns {{ texto: string, id: string, x: number, y: number, w: number, h: number, foco: boolean, marcado: boolean, clica: boolean }[]} */
export function parseUi(xml) {
  return [...String(xml).matchAll(/<node ([^>]*)>/g)].map(([, raw]) => {
    const get = (k) => raw.match(new RegExp(`(?:^| )${k}="([^"]*)"`))?.[1] ?? '';
    const [x, y, x2, y2] = (get('bounds').match(/-?\d+/g) ?? [0, 0, 0, 0]).map(Number);
    return { texto: decode(get('text') || get('content-desc')).replace(/\s+/g, ' ').trim(), id: get('resource-id').split('/')[1] ?? '', x, y, w: x2 - x, h: y2 - y, foco: get('focused') === 'true', marcado: get('selected') === 'true', clica: get('clickable') === 'true' || get('focusable') === 'true' };
  }).filter((n) => n.w > 0 && n.h > 0);
}

/** O texto passa pelo terminal da TV: só entra o que não tem significado para ele. */
export const plainText = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9 .,@_:/+-]/g, '').slice(0, 200).trim();

/** Comandos prontos para um aparelho. `ip` já foi conferido por quem chama. */
export function device(ip, { run = runAdb, remote = run === runAdb ? remoteFor(ip) : null, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }) } = {}) {
  const shell = (...args) => run(['-s', `${ip}:5555`, 'shell', ...args], 20000);
  /** Pelo terminal que já está aberto; se ele falhar, por um novo. */
  const quick = async (command) => (await remote?.shell(command)) ?? String(await shell(command));
  const press = async (...codes) => {
    if (await remote?.press(...codes)) return;
    for (const code of codes) await shell('input', 'keyevent', String(code)); // vários no mesmo comando contam como um
  };
  return {
    shell, wait, press,
    /** O desenho interno da tela, rápido e sem textos. */
    top: async () => parseTop(await quick('dumpsys activity top')),
    /** O Android aceita uma leitura por vez: se outra ainda está terminando, espera e tenta de novo. */
    /** `before`: gestos feitos logo antes, na mesma ida, para menus que se fecham sozinhos. */
    read: async (before = []) => {
      for (let i = 0; i < 4; i++) { if (i) await wait(1000); const nodes = parseUi(await shell(READ(i ? [] : before)).catch(() => '')); if (nodes.length) return nodes; }
      return [];
    },
    /** @returns {Promise<string>} "pacote/tela" que está na frente */
    focus: async () => (await quick('dumpsys window windows | grep mCurrentFocus')).match(/ ([\w.]+\/[\w.$]+)\}/)?.[1] ?? '',
    key: (code, times = 1) => press(...Array(times).fill(code)),
    tap: (n) => shell('input', 'tap', String(Math.round(n.x + n.w / 2)), String(Math.round(n.y + n.h / 2))),
    type: (text) => shell('input', 'text', plainText(text).replace(/ /g, '%s')),
    /** Quantos pulos o vídeo do Brasil TV já concluiu: só a contagem, nada do que está no registro sai daqui. */
    seeks: async () => Number((await quick('logcat -d | grep -c SEEK_COMPLETE')).match(/\d+/)?.[0] ?? 0),
    /** Tem som saindo agora? */
    playing: async () => [...(await quick('dumpsys media.audio_flinger')).matchAll(/Tracks of which (\d+) are active/g)].some((m) => Number(m[1]) > 0),
  };
}

const ICONS = { mIvSearch: '🔍', mIvFilter: '⚙', mImgRecords: '☰', mIvPersonal: '👤', mIvSupport: '?', mImgMessage: '✉', mBtKeySearch: '🔍', ibKeyClear: '✕', ibKeyDelete: '⌫', mImageClear: '✕', mImageDelete: '⌫', mEditLayout: '✎', mDeleteLayout: '🗑' };
const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '');

/** Vídeo em tela cheia: o resto continua por baixo, mas a pessoa não vê. */
export const fullscreen = (nodes, w = 1920, h = 1080) => nodes.some((n) => /^(mPlayerWindow|mPlayFrameLayout)$/.test(n.id) && n.w >= w * 0.98 && n.h >= h * 0.98);

/** O que a pessoa vê por cima do vídeo: a legenda, ou o painel de canais aberto do lado. */
function overVideo(nodes, w) {
  const bar = nodes.findIndex((n) => n.id === 'mLvTab');
  if (bar < 0) return nodes.filter((n) => n.id === 'mTvSubtitle' && n.w > w / 5);
  const list = nodes.findIndex((n, i) => i > bar && n.id === 'mLvChannelList');
  const under = nodes.findIndex((n, i) => i > bar && (n.texto === 'Lista de Canais' || (n.id === 'mLvChannelList' && i > list)));
  let icon = 0;
  return nodes.slice(bar, under < 0 ? undefined : under).map((n) => (n.id === 'mIvTab' ? { ...n, texto: ['🔍', '📅', '★', '☰'][icon++] ?? '' } : n));
}

/** Desenha os botões e textos nos mesmos lugares da tela, para o toque no celular cair no lugar certo. */
export function drawUi(nodes, { w, h }) {
  const video = fullscreen(nodes, w, h);
  const panel = video && nodes.some((n) => n.id === 'mLvTab');
  const seen = video ? overVideo(nodes, w) : nodes;
  const boxes = seen.filter((n) => n.clica && n.w < w * 0.7 && n.h < h * 0.7).map((n) => `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10" fill="${n.foco || n.marcado ? '#1f6feb' : '#1c2430'}" stroke="#3b4a5e" stroke-width="2"/>`);
  const labels = seen.map((n) => ({ ...n, texto: n.texto || (Object.hasOwn(ICONS, n.id) ? ICONS[n.id] : '') })).filter((n) => n.texto).map((n) => {
    const texto = n.texto.replace(/^Assistiu até o epis[óo]dio /, 'Episódio ');
    let size = Math.max(22, Math.min(44, Math.round(n.h * 0.62)));
    const wide = Math.max(n.w, 60);
    // Não coube: diminui e quebra em até duas linhas
    if (texto.length * size * 0.55 > wide) size = Math.max(n.h >= 60 ? 26 : 22, Math.min(size, Math.floor(wide / (texto.length * 0.55))));
    const fits = Math.max(3, Math.floor(wide / (size * 0.52)));
    const lines = [''];
    for (const word of texto.split(' ')) { if (lines.at(-1) && lines.at(-1).length + word.length + 1 > fits && lines.length < 2 && n.h >= size * 2.2) lines.push(word); else lines[lines.length - 1] = `${lines.at(-1)} ${word}`.trim(); }
    return lines.map((l, i) => `<text x="${n.x + n.w / 2}" y="${n.y + n.h / 2 + size * (0.35 + (i - (lines.length - 1) / 2) * 1.15)}" font-size="${size}" text-anchor="middle" fill="#fff" font-family="sans-serif">${esc(l.length > fits ? `${l.slice(0, fits - 1)}…` : l)}</text>`).join('');
  });
  const note = panel ? '' : video ? 'Vídeo em tela cheia na TV. Use os botões.' : labels.length ? '' : 'Este aplicativo não mostra a tela. Use as teclas.';
  if (note) labels.push(`<text x="${w / 2}" y="${h / 2}" font-size="56" text-anchor="middle" fill="#9fb3c8" font-family="sans-serif">${note}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#0b0f14"/>${boxes.join('')}${labels.join('')}</svg>`;
}
