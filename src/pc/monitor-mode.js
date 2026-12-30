import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { normalize } from '../voice/intentMatcher.js';
import { monitorPreset } from './monitor.js';

/**
 * Modo de imagem do monitor (FPS, Economia…), pelo comando DDC/CI 0xDC. O monitor diz
 * só o número do modo, nunca o nome, e o número muda de um modelo para outro. Por isso
 * o Jarvis não adivinha: a pessoa escolhe o modo no menu do monitor e pede para guardar.
 * Medido no 27M2N3200L: ele obedece ao FPS (1), mas Economia (8) só entra pelo menu dele. Ele
 * informa 8 quando a pessoa a escolhe; gravar 8, ou outro número que ele não aceita, o joga no
 * modo 0. Por isso o Jarvis lê antes, e não grava de novo um modo que já foi recusado.
 */
const NAMES = { fps: 'FPS', economia: 'Economia', corrida: 'Corrida', rts: 'RTS', padrao: 'Padrão' };
const SAID = '(f ?p ?s|economi(?:a|co)|corrida|rts|padrao)';
const nameOf = (s) => (/^f/.test(s) ? 'fps' : /^econ/.test(s) ? 'economia' : s);
const SCREEN = /\b(monitor|tela)\b/;
const LEARN = new RegExp(`^(?:(?:guard|salv|aprend|grav|memoriz|anot)\\w* |(?:esse|este|isso|agora) (?:aqui )?(?:e|ta|esta) ).*\\b${SAID}\\b`);
const SET = new RegExp(`^(?:coloc|bot|poe|mud|troc|ativ|lig|deix|pass)\\w* .*\\b${SAID}\\b`);
const file = () => dataPath('monitor-modos.json');

export function knownModes() {
  try { return Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(file(), 'utf-8'))).filter(([n, v]) => NAMES[n] && Number.isInteger(v) && v >= 0 && v <= 255)); } catch { return {}; }
}

const refused = () => { try { const { recusa } = JSON.parse(fs.readFileSync(file(), 'utf-8')); return Array.isArray(recusa) ? recusa : []; } catch { return []; } };
const save = (data) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(data), 'utf-8'); };

/** @param {string} t frase já normalizada @returns {{ acao: 'modo-monitor'|'guardar-modo', valor: string }|null} */
export function modeRequest(t) {
  if (!SCREEN.test(t) || t.split(' ').length > 14) return null;
  const learn = t.match(LEARN)?.[1];
  if (learn) return { acao: 'guardar-modo', valor: nameOf(learn) };
  const set = t.match(SET)?.[1];
  return set ? { acao: 'modo-monitor', valor: nameOf(set) } : null;
}

export const teachSaid = (nome) => `Ainda não sei qual é o modo ${NAMES[nome]} do seu monitor. Escolha ${NAMES[nome]} no menu dele e me diga: guarda o modo do monitor como ${NAMES[nome]}.`;
const FAILED = { desligado: 'O monitor está desligado.', 'sem-ddc': 'O monitor não respondeu ao pedido de modo.' };

/** @returns {Promise<{ estado: 'ok'|'nao-sei'|'desligado'|'sem-ddc'|'nao-mudou'|'so-no-menu', fala: string }>} */
export async function setMonitorMode(nome, { preset = monitorPreset } = {}) {
  const wanted = knownModes()[nome];
  if (wanted === undefined) return { estado: 'nao-sei', fala: teachSaid(nome) };
  const menuOnly = refused().includes(nome);
  const got = await (menuOnly ? preset() : preset(wanted));
  if (FAILED[got]) return { estado: got, fala: FAILED[got] };
  if (got === wanted) return { estado: 'ok', fala: `Monitor no modo ${NAMES[nome]}.` };
  if (menuOnly) return { estado: 'so-no-menu', fala: `O monitor não está em ${NAMES[nome]}, e esse modo ele só aceita pelo menu dele.` };
  save({ ...knownModes(), recusa: [...refused(), nome] });
  return { estado: 'nao-mudou', fala: `O monitor não aceitou o modo ${NAMES[nome]} por aqui. Escolha ${NAMES[nome]} no menu dele: não vou tentar de novo.` };
}

/** Guarda o modo em que o monitor está agora. */
export async function learnMonitorMode(nome, { preset = monitorPreset } = {}) {
  const now = await preset();
  if (FAILED[now]) return { fala: `${FAILED[now]} Não guardei nada.` };
  const { [nome]: _old, ...others } = knownModes();
  const same = Object.keys(others).find((n) => others[n] === now);
  if (same) return { fala: `O monitor diz que está no mesmo modo que guardei como ${NAMES[same]}. Troque para ${NAMES[nome]} no menu dele e repita.` };
  save({ ...others, [nome]: now, recusa: refused().filter((n) => n !== nome) });
  return { fala: `Guardei: este é o modo ${NAMES[nome]} do monitor.` };
}

export const isModeStep = (step) => modeRequest(normalize(step))?.acao === 'modo-monitor';
