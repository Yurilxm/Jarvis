import { execFile } from 'node:child_process';
import { findAdb, phoneHasTv, runAdb, tvWork } from '../phone/adb.js';
import { connectAdb, KEYS } from './control.js';
import { reachTv } from './reach.js';
import { isHomeIp, listTvs } from './store.js';
import { outline, videoOnly } from './tree.js';
import { device, drawUi, plainText } from './ui.js';
import { onVideo, runWatch, skip } from './watch.js';

/**
 * A segunda tela do aplicativo: a TV Box, vista e controlada pelo celular.
 * Usa o adb já autorizado na TV. O navegador manda só posições, teclas de uma
 * lista fechada e texto, que nunca vira comando.
 */
export const NO_TV = 'A TV ainda não está ligada ao Jarvis. Na TV Box, ligue a Depuração USB nas Opções do desenvolvedor. Depois diga: procura a TV na rede.';
const ASKING = 'A TV está perguntando se este computador pode controlá-la. Na tela dela, marque Sempre permitir e confirme.';
const WITH_PHONE = 'A TV está com o celular agora. Ela volta para cá alguns segundos depois de você sair da tela da TV no aplicativo.';
const GONE = 'A TV não respondeu. Veja se ela está ligada e na mesma rede.';

const shoot = (serial) => new Promise((resolve, reject) => {
  const adb = findAdb();
  if (!adb) { reject(new Error('sem adb')); return; }
  execFile(adb, ['-s', serial, 'exec-out', 'screencap', '-p'], { windowsHide: true, timeout: 12000, encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out)));
});

/** Largura e altura escritas no começo de todo PNG. */
export const pngSize = (b) => (b?.length > 24 && b.readUInt32BE(0) === 0x89504e47 ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null);

const KEEP_MS = 20000;
const EXTRA = { enter: 66, apagar: 67, esc: 4, tab: 61 };
const part = (n) => Number.isFinite(n) && n >= 0 && n <= 1;

/** Traduz o gesto do celular para o `input` do Android. @returns {string[][]|null} null se é inválido */
export function tvInput(p, size) {
  if (typeof p?.texto === 'string') {
    const plain = plainText(p.texto);
    return plain ? [['input', 'text', plain.replace(/ /g, '%s')]] : null;
  }
  if (p?.tecla !== undefined) {
    const code = Object.hasOwn(EXTRA, p.tecla) ? EXTRA[p.tecla] : Object.hasOwn(KEYS, p.tecla) ? KEYS[p.tecla][0] : null;
    return code === null ? null : [['input', 'keyevent', String(code)]];
  }
  if (!size || !part(p?.x) || !part(p?.y)) return null;
  const at = (x, y) => [String(Math.round(x * (size.w - 1))), String(Math.round(y * (size.h - 1)))];
  const from = at(p.x, p.y);
  if (p.x2 !== undefined || p.y2 !== undefined) return part(p.x2) && part(p.y2) ? [['input', 'swipe', ...from, ...at(p.x2, p.y2), '600']] : null;
  if (Number.isFinite(p.rolar) && Math.round(p.rolar)) return [['input', 'swipe', ...from, from[0], String(Math.max(0, Math.min(size.h - 1, Number(from[1]) + Math.round(p.rolar * 2)))), '200']];
  if (p.botao === 'direito') return [['input', 'swipe', ...from, ...from, '800']];
  const tap = ['input', 'tap', ...from];
  return p.duplo === true ? [tap, tap] : [tap];
}

/** @returns {{ nome: () => string|null, ver: () => Promise<Buffer>, tocar: (p: object) => Promise<boolean|string> }} */
export function createTvScreen({ tvs = listTvs, connect = connectAdb, shot = shoot, run = runAdb, open = device, reach = (tv) => reachTv(tv, { connect }) } = {}) {
  let ready = null;
  let size = null;
  let used = 0;
  const box = () => tvs().find((t) => t.tipo === 'adb' && isHomeIp(t.ip)) ?? null;
  const serial = async () => {
    let tv = box();
    if (!tv) throw new Error(NO_TV);
    // Parado, o computador solta a TV para o celular: liga de novo antes de usar
    if (ready !== tv.ip || Date.now() - used > 45000 || phoneHasTv()) {
      const found = await reach(tv);
      const state = found.estado;
      tv = found.tv;
      if (state !== 'pronta') throw new Error(state === 'permitir' ? ASKING : state === 'com-celular' ? WITH_PHONE : GONE);
      ready = tv.ip;
      size = null;
    }
    used = Date.now();
    return `${tv.ip}:5555`;
  };
  /** Aplicativos que não deixam fotografar a tela, descobertos na hora. */
  const noPhoto = new Set();
  let last = { desenho: '', svg: null, em: 0 };
  let current = '';
  /** Ler os textos ocupa a TV Box por segundos e atrasa as teclas: só lê quando a tela muda. */
  const drawing = async (box) => {
    const nodes = await box.top?.().catch(() => []) ?? [];
    const now = nodes.length ? outline(nodes) : '';
    if (nodes.length && videoOnly(nodes)) {
      size = { w: nodes[0].w, h: nodes[0].h };
      return Buffer.from(drawUi([{ id: 'mPlayerWindow', texto: '', x: 0, y: 0, ...size }], size));
    }
    if (now && now === last.desenho && Date.now() - last.em < KEEP_MS) return last.svg;
    const texts = await box.read().catch(() => []);
    if (!texts.length) return null;
    size = { w: Math.max(...texts.map((n) => n.x + n.w)), h: Math.max(...texts.map((n) => n.y + n.h)) };
    last = { desenho: now, svg: Buffer.from(drawUi(texts, size)), em: Date.now() };
    return last.svg;
  };
  const ver = async () => {
    const id = await serial();
    const tela = open(id.split(':')[0], { run });
    current = String(await tela.focus?.().catch(() => '') ?? '').split('/')[0];
    if (noPhoto.has(current)) { const drawn = await drawing(tela); if (drawn) return drawn; }
    const image = await shot(id).catch(() => null);
    const found = pngSize(image);
    if (!found && image) {
      // Aplicativo que não deixa fotografar a tela: mostra os botões e textos nos mesmos lugares
      if (current) noPhoto.add(current);
      const drawn = await drawing(tela);
      if (drawn) return drawn;
    }
    if (!found) { ready = null; throw new Error(GONE); }
    size = found;
    return image;
  };
  let turn = Promise.resolve();
  return {
    nome: () => box()?.nome ?? null,
    ver,
    // Um toque por vez: dois juntos leriam a mesma tela e contariam errado
    tocar: (p) => { const next = turn.then(() => touch(p)); turn = next.catch(() => {}); return next; },
  };
  async function touch(p) {
    const id = await serial();
    const tela = open(id.split(':')[0], { run });
    if (p?.episodio !== undefined) return p.episodio === 1 || p.episodio === -1 ? tvWork(() => runWatch({ acao: 'episodio', passo: p.episodio }, tela)) : false;
    if (!size && p?.x !== undefined) await ver();
    const lines = tvInput(p, size);
    if (!lines) return false;
    try {
      if (tela.top && /^(avancar|retroceder)$/.test(p.tecla)) return await skip(tela, p.tecla === 'avancar' ? 1 : -1);
      const code = lines[0][1] === 'keyevent' ? Number(lines[0][2]) : null;
      // Na janela pequena, o Brasil TV ignora a pausa
      if (code && tela.top && p.tecla === 'pausar' && /brasiliptv\/.*VodDetailsActivity$/.test(await tela.focus())) await onVideo(tela);
      if (code && tela.press) await tela.press(code);
      else for (const line of lines) await run(['-s', id, 'shell', ...line]);
    } catch { ready = null; throw new Error(GONE); }
    return true;
  }
}
