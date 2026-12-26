import { connectAdb } from './control.js';
import { findAgain, macOf } from './discover.js';
import { updateTv } from './store.js';

/**
 * Liga à TV guardada e, se o endereço dela mudou, acha o novo e o guarda. Era a
 * causa do "TV Box não respondeu" com a TV ligada e no Wi-Fi: o roteador tinha
 * dado outro número a ela.
 */
const RETRY_MS = 45000; // TV desligada de verdade: não varre a rede a cada quadro da tela
const failed = new Map();
export const forgetSearches = () => failed.clear();

/** @returns {Promise<{ estado: 'pronta'|'permitir'|'sem-resposta', tv: object }>} `tv` com o endereço que vale agora */
export async function reachTv(tv, { connect = connectAdb, again = findAgain, mac = macOf, update = updateTv, now = Date.now, force = false } = {}) {
  const estado = await connect(tv.ip);
  if (estado !== 'sem-resposta') {
    if (estado === 'pronta' && !tv.mac) {
      const found = await Promise.resolve(mac(tv.ip)).catch(() => null);
      if (found) { update(tv.ip, { mac: found }); return { estado, tv: { ...tv, mac: found } }; }
    }
    return { estado, tv };
  }
  if (!force && now() - (failed.get(tv.ip) ?? -Infinity) < RETRY_MS) return { estado, tv };
  const place = await Promise.resolve(again(tv)).catch(() => null);
  const there = place && place.ip !== tv.ip ? await connect(place.ip) : 'sem-resposta';
  // Sem a placa para comparar, só vale um aparelho que já autorizou este computador
  if (there === 'pronta' || (there === 'permitir' && tv.mac && place.mac === tv.mac)) {
    failed.delete(tv.ip);
    update(tv.ip, place);
    return { estado: there, tv: { ...tv, ...place } };
  }
  failed.set(tv.ip, now());
  return { estado: there, tv };
}
