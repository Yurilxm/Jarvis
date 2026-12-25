import { execFile } from 'node:child_process';
import { findAdb, runAdb } from '../phone/adb.js';
import { connectAdb, KEYS } from './control.js';
import { isHomeIp, listTvs } from './store.js';
import { device, drawUi, plainText } from './ui.js';

/**
 * A segunda tela do aplicativo: a TV Box, vista e controlada pelo celular.
 * Usa o adb já autorizado na TV. O navegador manda só posições, teclas de uma
 * lista fechada e texto, que nunca vira comando.
 */
export const NO_TV = 'A TV ainda não está ligada ao Jarvis. Na TV Box, ligue a Depuração USB nas Opções do desenvolvedor. Depois diga: procura a TV na rede.';
const ASKING = 'A TV está perguntando se este computador pode controlá-la. Na tela dela, marque Sempre permitir e confirme.';
const GONE = 'A TV não respondeu. Veja se ela está ligada e na mesma rede.';

const shoot = (serial) => new Promise((resolve, reject) => {
  const adb = findAdb();
  if (!adb) { reject(new Error('sem adb')); return; }
  execFile(adb, ['-s', serial, 'exec-out', 'screencap', '-p'], { windowsHide: true, timeout: 12000, encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out)));
});

/** Largura e altura escritas no começo de todo PNG. */
export const pngSize = (b) => (b?.length > 24 && b.readUInt32BE(0) === 0x89504e47 ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null);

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

/** @returns {{ nome: () => string|null, ver: () => Promise<Buffer>, tocar: (p: object) => Promise<boolean> }} */
export function createTvScreen({ tvs = listTvs, connect = connectAdb, shot = shoot, run = runAdb, open = device } = {}) {
  let ready = null;
  let size = null;
  const box = () => tvs().find((t) => t.tipo === 'adb' && isHomeIp(t.ip)) ?? null;
  const serial = async () => {
    const tv = box();
    if (!tv) throw new Error(NO_TV);
    if (ready !== tv.ip) {
      const state = await connect(tv.ip);
      if (state !== 'pronta') throw new Error(state === 'permitir' ? ASKING : GONE);
      ready = tv.ip;
      size = null;
    }
    return `${tv.ip}:5555`;
  };
  const ver = async () => {
    const id = await serial();
    const image = await shot(id).catch(() => null);
    const found = pngSize(image);
    if (!found && image) {
      // Aplicativo que não deixa fotografar a tela: mostra os botões e textos nos mesmos lugares
      const nodes = await open(id.split(':')[0], { run }).read().catch(() => []);
      if (nodes.length) {
        size = { w: Math.max(...nodes.map((n) => n.x + n.w)), h: Math.max(...nodes.map((n) => n.y + n.h)) };
        return Buffer.from(drawUi(nodes, size));
      }
    }
    if (!found) { ready = null; throw new Error(GONE); }
    size = found;
    return image;
  };
  return {
    nome: () => box()?.nome ?? null,
    ver,
    tocar: async (p) => {
      const id = await serial();
      if (!size && p?.x !== undefined) await ver();
      const lines = tvInput(p, size);
      if (!lines) return false;
      try { for (const line of lines) await run(['-s', id, 'shell', ...line]); } catch { ready = null; throw new Error(GONE); }
      return true;
    },
  };
}
