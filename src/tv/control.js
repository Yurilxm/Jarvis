import { runAdb } from '../phone/adb.js';
import { isHomeIp } from './store.js';

/** Teclas do controle remoto: [código do Android, nome no Roku]. Lista fechada. */
export const KEYS = {
  ligar: [224, 'PowerOn'], desligar: [223, 'PowerOff'], mais: [24, 'VolumeUp'], menos: [25, 'VolumeDown'], mudo: [164, 'VolumeMute'], pausar: [85, 'Play'],
  inicio: [3, 'Home'], voltar: [4, 'Back'], ok: [23, 'Select'], cima: [19, 'Up'], baixo: [20, 'Down'], esquerda: [21, 'Left'], direita: [22, 'Right'],
};
/** Aplicativos conhecidos: [pacote no Android TV, número no Roku]. */
export const APPS = {
  netflix: ['com.netflix.ninja', 12], youtube: ['com.google.android.youtube.tv', 837], 'prime video': ['com.amazon.amazonvideo.livingroom', 13], 'disney plus': ['com.disney.disneyplus', 291097],
  globoplay: ['com.globo.globotv'], max: ['com.wbd.stream'], spotify: ['com.spotify.tv.android', 22297],
};

const roku = async (ip, route, get = fetch) => { if (!(await get(`http://${ip}:8060/${route}`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000) })).ok) throw new Error('recusou'); };

/** Liga este computador à TV. Na primeira vez, ela pergunta se pode. @returns {Promise<'pronta'|'permitir'|'sem-resposta'>} */
export async function connectAdb(ip, { run = runAdb } = {}) {
  if (!isHomeIp(ip)) throw new Error('Endereço inválido.');
  await run(['connect', `${ip}:5555`], 8000).catch(() => '');
  const line = String(await run(['devices']).catch(() => '')).split(/\r?\n/).find((l) => l.startsWith(`${ip}:5555`)) ?? '';
  return /\tdevice\b/.test(line) ? 'pronta' : /unauthorized/.test(line) ? 'permitir' : 'sem-resposta';
}

const LAUNCH = ['android.intent.category.LEANBACK_LAUNCHER', 'android.intent.category.LAUNCHER'];

/** @param {{ ip: string, tipo: string }} tv @param {{ tecla?: string, vezes?: number, app?: string }} what @returns {Promise<'ok'|'permitir'|'sem-resposta'|'sem-app'>} */
export async function sendTv(tv, { tecla, vezes = 1, app }, { run = runAdb, get = fetch } = {}) {
  if (!isHomeIp(tv.ip) || (tecla && !Object.hasOwn(KEYS, tecla)) || (app && !Object.hasOwn(APPS, app))) throw new Error('Pedido inválido para a TV.');
  const times = Math.max(1, Math.min(20, Math.round(vezes)));
  if (tv.tipo === 'roku') {
    if (app && !APPS[app][1]) return 'sem-app';
    try {
      if (app) await roku(tv.ip, `launch/${APPS[app][1]}`, get);
      else for (let i = 0; i < times; i++) await roku(tv.ip, `keypress/${KEYS[tecla][1]}`, get);
      return 'ok';
    } catch { return 'sem-resposta'; }
  }
  const state = await connectAdb(tv.ip, { run });
  if (state !== 'pronta') return state;
  const shell = (...args) => run(['-s', `${tv.ip}:5555`, 'shell', ...args]);
  try {
    if (!app) { await shell('input', 'keyevent', ...Array(times).fill(String(KEYS[tecla][0]))); return 'ok'; }
    for (const category of LAUNCH) {
      const out = String(await shell('monkey', '-p', APPS[app][0], '-c', category, '1').catch((err) => err.message));
      if (/Events injected: 1/.test(out)) return 'ok';
    }
    return 'sem-app';
  } catch { return 'sem-resposta'; }
}
