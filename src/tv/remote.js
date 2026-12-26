import { spawn } from 'node:child_process';
import { findAdb, usingTv } from '../phone/adb.js';
import { handsOff } from '../utils/hands-off.js';

/**
 * Teclas pelo mesmo caminho do controle remoto da TV Box. O comando `input` do
 * Android prepara um programa inteiro a cada tecla (1,2 s em uma caixa fraca);
 * por aqui, em um terminal que fica aberto, leva uns 0,2 s. Quando não dá,
 * devolve false e quem chamou usa o `input`.
 */
const NAMES = { 3: 'HOME', 4: 'BACK', 19: 'DPAD_UP', 20: 'DPAD_DOWN', 21: 'DPAD_LEFT', 22: 'DPAD_RIGHT', 23: 'DPAD_CENTER', 24: 'VOLUME_UP', 25: 'VOLUME_DOWN', 82: 'MENU', 85: 'MEDIA_PLAY_PAUSE', 89: 'MEDIA_REWIND', 90: 'MEDIA_FAST_FORWARD', 164: 'VOLUME_MUTE' };
const IDLE_MS = 50000; // menos que o tempo em que o computador solta a TV
const GAP = 0.05; // segundos entre toques: medido, nenhum se perde

/** Do que o aparelho conta de si: qual entrada é o controle e o número de cada tecla. */
export function parseKeypad(text) {
  // As teclas que cada entrada tem de verdade: outra pode usar a mesma tabela e ignorar tudo
  const events = new Map([...String(text).matchAll(/add device \d+: (\/dev\/input\/event\d+)\s+name:\s+"([^"]+)"([\s\S]*?)(?=add device|^@|(?![\s\S]))/gm)].map((m) => [m[2], { path: m[1], has: new Set((m[3].match(/KEY \(0001\):([\s\da-f]*)/)?.[1].match(/\b[\da-f]{4}\b/g) ?? []).map((h) => parseInt(h, 16))) }]));
  const clock = /^@bits\s+02/m.test(String(text)) ? 16 : 8; // o horário ocupa o dobro em sistema de 64 bits
  let best = null;
  for (const [, name, layout] of String(text).matchAll(/^@teclado (.+?)\r?\n([\s\S]*?)(?=^@|(?![\s\S]))/gm)) {
    const keys = {};
    for (const [, scan, key] of layout.matchAll(/^key\s+(\d+)\s+(\w+)/gm)) if (events.get(name)?.has.has(Number(scan))) keys[key] ??= Number(scan);
    if ( keys.DPAD_CENTER && keys.BACK && (!best || Object.keys(keys).length > Object.keys(best.keys).length)) best = { path: events.get(name).path, keys, clock };
  }
  return best;
}
/** Os quatro avisos do kernel para um toque: aperta, fim, solta, fim. Horário zero, que ele mesmo preenche. */
const event = (clock, type, code, value) => [...Array(clock).fill(0), type, 0, code & 255, code >> 8, value, 0, 0, 0];
const tap = (clock, scan) => [event(clock, 1, scan, 1), event(clock, 0, 0, 0), event(clock, 1, scan, 0), event(clock, 0, 0, 0)].flat().map((b) => `\\x${b.toString(16).padStart(2, '0')}`).join('');
const ASK = 'echo "@bits $(dd if=/system/bin/sh bs=1 skip=4 count=1 2>/dev/null | od -An -tx1)"; getevent -p 2>/dev/null; dumpsys input | grep -E "^    [0-9]+: |KeyLayoutFile: /" | while read a b c; do case "$a" in KeyLayoutFile:) echo "@teclado $n"; cat "$b" 2>/dev/null;; *) n="$b${c:+ $c}";; esac; done';

/** Um terminal aberto na TV: um pedido por vez, com a resposta inteira. */
export function createShell(ip, { start } = {}) {
  let child = null;
  let queue = Promise.resolve();
  let idle = null;
  let turn = 0;
  const open = start ?? (() => { const adb = findAdb(); if (!adb || handsOff()) return null; return spawn(adb, ['-s', `${ip}:5555`, 'shell'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); });
  const stop = () => { clearTimeout(idle); const old = child; child = null; old?.kill(); };
  const once = (command, ms) => new Promise((resolve) => {
    if (!child) {
      const mine = open();
      if (!mine) { resolve(null); return; }
      child = mine;
      mine.stdout.setEncoding('utf8');
      mine.stdin.on('error', () => {});
      mine.on('error', () => { if (child === mine) child = null; });
      mine.on('exit', () => { if (child === mine) child = null; });
    }
    const mine = child;
    const mark = `@fim${++turn}@`;
    let text = '';
    const done = (value) => { clearTimeout(timer); mine.stdout.off('data', onData); mine.off('exit', onExit); resolve(value); };
    const onData = (d) => { text += d; const at = text.lastIndexOf(`${mark}\n`) >= 0 ? text.lastIndexOf(mark) : text.lastIndexOf(`${mark}\r`); if (at >= 0) done(text.slice(0, at)); };
    const onExit = () => done(null);
    const timer = setTimeout(() => { if (child === mine) stop(); done(null); }, ms);
    mine.stdout.on('data', onData);
    mine.on('exit', onExit);
    if (!start) usingTv(ip);
    mine.stdin.write(`${command}\necho "@fim"${turn}"@"\n`);
    clearTimeout(idle);
    idle = setTimeout(stop, IDLE_MS);
    idle.unref?.();
    mine.unref?.(); mine.stdin.unref?.(); mine.stdout.unref?.();
  });
  /** @returns {Promise<string|null>} null se a TV não respondeu */
  const ask = (command, ms = 6000) => { const next = queue.then(() => once(command, ms)); queue = next.catch(() => null); return next; };
  return Object.assign(ask, { stop });
}

export function createRemote(ip, { shell = createShell(ip) } = {}) {
  let pad;
  /** Comando que aperta as teclas, ou null se este aparelho não tem uma delas. */
  const command = async (codes) => {
    if (!codes.length || !codes.every((c) => Object.hasOwn(NAMES, c))) return null;
    if (!pad) pad = parseKeypad(await shell(ASK) ?? '');
    const scans = codes.map((c) => pad?.keys[NAMES[c]]);
    if (!pad || !scans.every(Number.isInteger)) return null;
    // Apertar e soltar em uma escrita só: quatro `sendevent` levavam quatro vezes mais
    return scans.map((s) => `printf '${tap(pad.clock, s)}' > ${pad.path}`).join(`; sleep ${GAP}; `);
  };
  return {
    shell,
    /** @param {number[]} codes @returns {Promise<boolean>} */
    press: async (...codes) => { const line = await command(codes); return line !== null && (await shell(line, 6000 + codes.length * 400)) !== null; },
    stop: shell.stop,
  };
}

const open = new Map();
/** O mesmo terminal para todos os pedidos a uma TV. */
export const remoteFor = (ip) => { if (!open.has(ip)) open.set(ip, createRemote(ip)); return open.get(ip); };
