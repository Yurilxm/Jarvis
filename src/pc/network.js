import os from 'node:os';

const VIRTUAL = /vethernet|wsl|virtual|vmware|vbox|tailscale|docker|loopback|bluetooth/i;
const HOME = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** O que o celular precisa para acordar este computador pela rede de casa. @returns {{ mac: string, difusao: string }|null} */
export function wakeInfo(interfaces = os.networkInterfaces()) {
  const all = Object.entries(interfaces).filter(([name]) => !VIRTUAL.test(name)).flatMap(([, list]) => list ?? [])
    .filter((i) => i.family === 'IPv4' && !i.internal && HOME.test(i.address) && !/^(00:){5}00$/.test(i.mac));
  const card = all[0];
  if (!card) return null;
  const mask = card.netmask.split('.').map(Number);
  return { mac: card.mac, difusao: card.address.split('.').map((n, k) => (Number(n) & mask[k]) | (~mask[k] & 255)).join('.') };
}
