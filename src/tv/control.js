import { phoneHasTv, runAdb } from '../phone/adb.js';
import { remoteFor } from './remote.js';
import { isHomeIp } from './store.js';

/** Teclas do controle remoto: [código do Android, nome no Roku]. Lista fechada. */
export const KEYS = {
  ligar: [224, 'PowerOn'], desligar: [223, 'PowerOff'], mais: [24, 'VolumeUp'], menos: [25, 'VolumeDown'], mudo: [164, 'VolumeMute'], pausar: [85, 'Play'],
  inicio: [3, 'Home'], voltar: [4, 'Back'], ok: [23, 'Select'], cima: [19, 'Up'], baixo: [20, 'Down'], esquerda: [21, 'Left'], direita: [22, 'Right'],
  avancar: [90, 'Fwd'], retroceder: [89, 'Rev'], // o Brasil TV ignora estas: lá quem pula é a seta (`skip`, em watch.js)
};
/** Aplicativos conhecidos: [pacote no Android TV, número no Roku, pacote de celular, que muita TV Box usa]. */
export const APPS = {
  netflix: ['com.netflix.ninja', 12, 'com.netflix.mediaclient'], youtube: ['com.google.android.youtube.tv', 837, 'com.google.android.youtube'], 'prime video': ['com.amazon.amazonvideo.livingroom', 13, 'com.amazon.avod.thirdpartyclient'], 'disney plus': ['com.disney.disneyplus', 291097],
  globoplay: ['com.globo.globotv'], max: ['com.wbd.stream'], spotify: ['com.spotify.tv.android', 22297, 'com.spotify.music'], kodi: ['org.xbmc.kodi'],
};

const roku = async (ip, route, get = fetch) => { if (!(await get(`http://${ip}:8060/${route}`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000) })).ok) throw new Error('recusou'); };

/** Liga este computador à TV. Na primeira vez, ela pergunta se pode. @returns {Promise<'pronta'|'permitir'|'sem-resposta'>} */
export async function connectAdb(ip, { run = runAdb } = {}) {
  if (!isHomeIp(ip)) throw new Error('Endereço inválido.');
  if (phoneHasTv()) return 'com-celular'; // ela atende um por vez, e agora é a vez dele
  await run(['connect', `${ip}:5555`], 8000).catch(() => '');
  const line = String(await run(['devices']).catch(() => '')).split(/\r?\n/).find((l) => l.startsWith(`${ip}:5555`)) ?? '';
  return /\tdevice\b/.test(line) ? 'pronta' : /unauthorized/.test(line) ? 'permitir' : 'sem-resposta';
}

const LAUNCH = ['android.intent.category.LEANBACK_LAUNCHER', 'android.intent.category.LAUNCHER'];

/** Volume do que está tocando, no aparelho de som em uso. @returns {{ atual: number, max: number }|null} */
export function musicVolume(dump) {
  const block = String(dump).split(/^- (?=STREAM_)/m).find((b) => b.startsWith('STREAM_MUSIC:')) ?? '';
  const device = block.match(/Devices: (\w+)/)?.[1] ?? 'default';
  const atual = Number(block.match(new RegExp(`\\(${device}\\): (\\d+)`))?.[1] ?? NaN);
  const max = Number(block.match(/Max: (\d+)/)?.[1] ?? NaN);
  return atual >= 0 && max > 0 ? { atual, max } : null;
}

/**
 * Sem nada tocando, a tecla de volume mexe nos avisos, não no vídeo. No Android
 * 7.1 dá para mudar o certo direto; o número da chamada muda em cada versão, por
 * isso só vale nela, e confere depois.
 */
async function setVolume(shell, { tecla, vezes, valor }) {
  if (!/^25\s*$/.test(String(await shell('getprop', 'ro.build.version.sdk')))) return false;
  const now = musicVolume(await shell('dumpsys', 'audio'));
  if (!now) return false;
  const step = Math.max(1, Math.round(vezes * now.max / 40)); // 5 toques em 15 níveis seria um susto
  const to = Math.max(0, Math.min(now.max, valor !== undefined ? Math.round(valor * now.max / 100) : now.atual + (tecla === 'mais' ? step : -step)));
  await shell('service', 'call', 'audio', '3', 'i32', '3', 'i32', String(to), 'i32', '1', 's16', 'com.android.shell');
  return musicVolume(await shell('dumpsys', 'audio'))?.atual === to;
}

/** @param {{ ip: string, tipo: string }} tv @param {{ tecla?: string, vezes?: number, app?: string, valor?: number }} what - `valor`: volume de 0 a 100 @returns {Promise<'ok'|'sem-volume'|'permitir'|'sem-resposta'|'sem-app'>} */
export async function sendTv(tv, { tecla, vezes = 1, app, valor }, { run = runAdb, get = fetch, remote = run === runAdb && tv.tipo === 'adb' ? remoteFor(tv.ip) : null } = {}) {
  if (!isHomeIp(tv.ip) || (tecla && !Object.hasOwn(KEYS, tecla)) || (app && !Object.hasOwn(APPS, app)) || (valor !== undefined && !(valor >= 0 && valor <= 100))) throw new Error('Pedido inválido para a TV.');
  const times = Math.max(1, Math.min(20, Math.round(vezes)));
  if (tv.tipo === 'roku') {
    if (valor !== undefined) return 'sem-volume';
    if (app && !APPS[app][1]) return 'sem-app';
    try {
      if (app) await roku(tv.ip, `launch/${APPS[app][1]}`, get);
      else for (let i = 0; i < times; i++) await roku(tv.ip, `keypress/${KEYS[tecla][1]}`, get);
      return 'ok';
    } catch { return 'sem-resposta'; }
  }
  // Tecla comum, com o terminal já aberto: sem o segundo que o `input` leva
  if (tecla && !/^(mais|menos)$/.test(tecla) && await remote?.press(...Array(times).fill(KEYS[tecla][0]))) return 'ok';
  const state = await connectAdb(tv.ip, { run });
  if (state !== 'pronta') return state;
  const shell = (...args) => run(['-s', `${tv.ip}:5555`, 'shell', ...args]);
  try {
    if ((valor !== undefined || /^(mais|menos)$/.test(tecla)) && await setVolume(shell, { tecla, vezes: times, valor }).catch(() => false)) return 'ok';
    if (valor !== undefined) return 'sem-volume';
    if (!app) { await shell('input', 'keyevent', ...Array(times).fill(String(KEYS[tecla][0]))); return 'ok'; }
    for (const pack of [APPS[app][0], APPS[app][2]].filter(Boolean)) for (const category of LAUNCH) {
      const out = String(await shell('monkey', '-p', pack, '-c', category, '1').catch((err) => err.message));
      if (/Events injected: 1/.test(out)) return 'ok';
    }
    return 'sem-app';
  } catch { return 'sem-resposta'; }
}
