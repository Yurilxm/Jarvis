import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handsOff } from '../utils/hands-off.js';

/**
 * Outro programa está com o microfone (ligação no Discord, áudio no ChatGPT,
 * bate-papo do jogo)? Então a pessoa fala com alguém, e o Jarvis só atende o
 * nome dito com clareza e se cala logo depois de responder. O Windows anota
 * quem usa; aqui só se lê o nome do programa, nunca o som.
 */
const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
/** Os gravadores do próprio Jarvis. */
const OURS = /^(ffmpeg|sox|rec|arecord|node|python\w*|py)(\.exe)?$/i;
const EPOCH = 11644473600000; // o Windows conta desde 1601
const since = (hex) => Number(BigInt(hex) / 10000n) - EPOCH;

/** @param {string} out - saída do `reg query` @returns {string[]} programas usando o microfone agora */
export function parseMicUse(out, { bootedAt = Date.now() - os.uptime() * 1000, exists = fs.existsSync } = {}) {
  return String(out).split(/\r?\n(?=HKEY_)/).map((block) => {
    const name = block.split(/\r?\n/)[0].trim().split('\\').at(-1);
    const start = block.match(/LastUsedTimeStart\s+REG_QWORD\s+(0x[\da-f]+)/i)?.[1];
    const stop = block.match(/LastUsedTimeStop\s+REG_QWORD\s+(0x[\da-f]+)/i)?.[1];
    // Programa que caiu fica com o fim em branco para sempre: só vale o que começou depois de ligar o computador
    if (!start || !/^0x0+$/i.test(stop ?? '') || since(start) < bootedAt) return null;
    const file = name.includes('#') ? name.replaceAll('#', '\\') : null;
    if (file && (OURS.test(path.win32.basename(file)) || !exists(file))) return null;
    return file ? path.win32.basename(file) : name;
  }).filter(Boolean);
}

/** @returns {Promise<string[]>} vazio também quando não deu para saber */
export const micUsers = () => new Promise((resolve) => {
  if (process.platform !== 'win32' || handsOff()) { resolve([]); return; }
  execFile('reg.exe', ['query', KEY, '/s'], { windowsHide: true, timeout: 3000, encoding: 'latin1', maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? [] : parseMicUse(out)));
});
export const micBusy = async () => (await micUsers()).length > 0;
