import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { listTvs } from '../tv/store.js';

export const PHONE_PORT = 4747; // a que o aplicativo usa, seja qual for a do painel

/**
 * Celular no cabo USB. `adb reverse` faz o 127.0.0.1 do celular chegar ao
 * 127.0.0.1 deste computador: o painel não precisa abrir porta na rede.
 */
export function findAdb(env = process.env, exists = fs.existsSync) {
  const name = process.platform === 'win32' ? 'adb.exe' : 'adb';
  return [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Android', 'Sdk')].filter(Boolean).map((d) => path.join(d, 'platform-tools', name)).find((f) => exists(f)) ?? null;
}

/**
 * A TV Box atende um controlador por vez. Sem uso, o computador a solta, para o
 * aplicativo do celular poder controlá-la mesmo se o computador dormir de repente.
 */
export const TV_IDLE_MS = 60000;
const idle = new Map();
/** O painel, a voz e o terminal usam a mesma ligação: a hora do último uso fica em um arquivo, para um não soltar a TV do outro. */
const used = () => dataPath('tv-em-uso');
const lastUse = () => { try { return fs.statSync(used()).mtimeMs; } catch { return 0; } };
let noted = 0;
export function usingTv(ip, { run = runAdb } = {}) {
  if (Date.now() - noted > 5000) { noted = Date.now(); try { fs.mkdirSync(path.dirname(used()), { recursive: true }); fs.writeFileSync(used(), ''); } catch { /* só atrasa a soltura */ } }
  const later = (ms) => {
    clearTimeout(idle.get(ip));
    const timer = setTimeout(() => {
      const rest = TV_IDLE_MS + 5000 - (Date.now() - lastUse());
      if (rest > 0 && rest <= TV_IDLE_MS + 5000) { later(rest); return; }
      idle.delete(ip);
      run(['disconnect', `${ip}:5555`]).catch(() => {});
    }, ms);
    timer.unref?.();
    idle.set(ip, timer);
  };
  later(TV_IDLE_MS);
}

/**
 * A vez de cada um. O celular fala direto com a TV; quando abre a tela dela, pede
 * a vez, e o computador solta na hora. Um pedido em andamento termina antes.
 * Fica em arquivos porque o painel, a voz e o terminal são processos separados.
 */
export const LENT_MS = 90000; // o celular renova a cada 45 s; se sumir, a TV volta sozinha
const WORK_MS = 2 * 60000; // pedido que caiu no meio não segura a TV para sempre
const ageOf = (name) => { try { return Date.now() - fs.statSync(dataPath(name)).mtimeMs; } catch { return Infinity; } };
const touch = (name) => { try { fs.mkdirSync(path.dirname(dataPath(name)), { recursive: true }); fs.writeFileSync(dataPath(name), ''); } catch { /* só perde a vez */ } };
const clear = (name) => { try { fs.rmSync(dataPath(name), { force: true }); } catch { /* vence sozinho */ } };
export const phoneHasTv = () => ageOf('tv-com-celular') < LENT_MS;

let working = 0;
/** Um pedido da pessoa na TV: o celular espera ele acabar. */
export async function tvWork(run) {
  working += 1;
  touch('tv-trabalhando');
  try { return await run(); } finally { working -= 1; if (!working) clear('tv-trabalhando'); }
}
const boxesOf = (tvs) => tvs().filter((t) => t.tipo === 'adb').map((t) => `${t.ip}:5555`);
/** @returns {Promise<{ estado: 'livre'|'trabalhando' }>} */
export async function lendTv({ run = runAdb, tvs = listTvs } = {}) {
  if (ageOf('tv-trabalhando') < WORK_MS) return { estado: 'trabalhando' };
  touch('tv-com-celular'); // antes de soltar: ninguém aqui a pega de volta no meio
  for (const box of boxesOf(tvs)) await run(['disconnect', box]).catch(() => {}); // já estava solta
  return { estado: 'livre' };
}
export const returnTv = () => { clear('tv-com-celular'); return { estado: 'livre' }; };
/** O processo que ligou à TV pode ter fechado antes de soltá-la, e o adb a segura para sempre: quem fica aberto confere. @returns {Promise<number>} quantas soltou */
export async function dropIdleTv({ run = runAdb, tvs = listTvs } = {}) {
  const boxes = boxesOf(tvs);
  if (!boxes.length || Date.now() - lastUse() < TV_IDLE_MS + 5000 || ageOf('tv-trabalhando') < WORK_MS) return 0;
  const held = parseDevices(await run(['devices'])).filter((d) => boxes.includes(d.serial));
  for (const { serial } of held) await run(['disconnect', serial]).catch(() => {});
  return held.length;
}
const tvOf = (args) => (args[0] === '-s' || args[0] === 'connect' ? args[1].match(/^(\d+\.\d+\.\d+\.\d+):5555$/)?.[1] : null);

export const runAdb = (args, timeout = 15000) => new Promise((resolve, reject) => {
  const adb = findAdb();
  const tv = tvOf(args);
  if (adb && tv) usingTv(tv);
  if (!adb) return reject(new Error('Não achei o adb. Instale o Android SDK Platform-Tools.'));
  return execFile(adb, args, { windowsHide: true, timeout, encoding: 'utf-8' }, (err, out, stderr) => (err ? reject(new Error(String(stderr || out || err.message).trim().split('\n').at(-1).slice(0, 200))) : resolve(out)));
});

/** @returns {{ serial: string, estado: 'device'|'unauthorized'|'offline' }[]} */
export const parseDevices = (out) => out.split(/\r?\n/).slice(1).map((l) => l.match(/^(\S+)\s+(device|unauthorized|offline)\b/)).filter(Boolean).map((m) => ({ serial: m[1], estado: m[2] }));
/** Só aparelhos de verdade: emuladores ficam de fora. */
export const listDevices = async ({ run = runAdb, tvs = listTvs } = {}) => {
  const boxes = new Set(tvs().map((t) => `${t.ip}:5555`)); // a TV também aparece no adb, mas não é celular
  return parseDevices(await run(['devices'])).filter((d) => !d.serial.startsWith('emulator-') && !boxes.has(d.serial));
};

/** @returns {Promise<number>} quantos aparelhos ficaram ligados */
export async function linkCable(port, { run = runAdb } = {}) {
  const ready = (await listDevices({ run })).filter((d) => d.estado === 'device');
  for (const { serial } of ready) await run(['-s', serial, 'reverse', `tcp:${PHONE_PORT}`, `tcp:${port}`]);
  return ready.length;
}
export const unlinkCable = async ({ run = runAdb } = {}) => {
  for (const { serial, estado } of await listDevices({ run })) if (estado === 'device') await run(['-s', serial, 'reverse', '--remove', `tcp:${PHONE_PORT}`]).catch(() => {});
};

const APP = 'com.jarvis.celular';
export const appInstalled = async (serial, { run = runAdb } = {}) => (await run(['-s', serial, 'shell', 'pm', 'list', 'packages', APP])).split(/\r?\n/).includes(`package:${APP}`);

/** Abre o aplicativo e entrega o código, sem ninguém digitar. */
export function openApp(serial, codigo, { run = runAdb } = {}) {
  if (!/^\d{6}$/.test(codigo)) throw new Error('Código inválido.');
  return run(['-s', serial, 'shell', 'am', 'start', '-n', `${APP}/.MainActivity`, '--es', 'codigo', codigo]);
}

/** Traz o aplicativo para a frente, sem código. */
export const showApp = (serial, { run = runAdb } = {}) => run(['-s', serial, 'shell', 'am', 'start', '-n', `${APP}/.MainActivity`]);

export async function installApk(apk, serial, { run = runAdb } = {}) {
  await run(['-s', serial, 'install', '-r', apk], 120000);
}
