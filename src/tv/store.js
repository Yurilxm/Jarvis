import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

/** TVs e TV Boxes que a pessoa escolheu: nome, endereço na rede de casa e como falar com cada uma. */
const file = () => dataPath('tv.json');
/** Só a rede de casa: o endereço vem de uma busca ou da pessoa, nunca aponta para a internet. */
export const isHomeIp = (ip) => {
  const n = String(ip).split('.');
  if (n.length !== 4 || !n.every((x) => /^\d{1,3}$/.test(x) && Number(x) < 256)) return false;
  return n[0] === '10' || (n[0] === '192' && n[1] === '168') || (n[0] === '172' && Number(n[1]) >= 16 && Number(n[1]) < 32);
};
export const KINDS = { adb: 'Android com depuração pela rede', roku: 'Roku' };

export function listTvs() {
  try {
    const l = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    return Array.isArray(l) ? l.filter((t) => t && isHomeIp(t.ip) && Object.hasOwn(KINDS, t.tipo) && typeof t.nome === 'string') : [];
  } catch { return []; }
}
const save = (list) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(list, null, 2), { encoding: 'utf-8', mode: 0o600 }); };
/** Número físico da placa de rede: não muda quando o roteador troca o endereço. */
const isMac = (mac) => /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(mac ?? '');
export function saveTv({ nome, ip, tipo, mac }) {
  if (!isHomeIp(ip)) throw new Error('Esse endereço não é da rede de casa.');
  if (!Object.hasOwn(KINDS, tipo)) throw new Error('Ainda não sei controlar esse tipo de aparelho.');
  save([...listTvs().filter((t) => t.ip !== ip && !(isMac(mac) && t.mac === mac)), { nome: String(nome).slice(0, 40), ip, tipo, ...(isMac(mac) ? { mac } : {}) }]);
}
/** A mesma TV, em outro endereço ou com a placa agora conhecida. Fica no lugar dela na lista. */
export function updateTv(oldIp, { ip = oldIp, mac }) {
  if (!isHomeIp(ip)) throw new Error('Esse endereço não é da rede de casa.');
  save(listTvs().filter((t) => t.ip === oldIp || t.ip !== ip).map((t) => (t.ip === oldIp ? { ...t, ip, ...(isMac(mac) ? { mac } : {}) } : t)));
}
export function removeTv(ip) { const all = listTvs(); const rest = all.filter((t) => t.ip !== ip); if (rest.length !== all.length) save(rest); return rest.length !== all.length; }
