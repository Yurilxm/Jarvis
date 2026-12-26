import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { handsOff } from '../utils/hands-off.js';
import { isHomeIp } from './store.js';

/**
 * Procura TVs e TV Boxes na rede de casa. Só pergunta quem está aí e quais
 * portas conhecidas respondem: não manda comando nem tenta senha.
 */
const VIRTUAL = /vethernet|wsl|virtual|vmware|vbox|tailscale|docker|loopback|bluetooth/i;
const PORTS = { 5555: 'adb', 8060: 'roku', 6466: 'google-tv', 6467: 'google-tv', 8008: 'cast', 8009: 'cast', 3000: 'lg', 3001: 'lg', 8001: 'samsung', 8002: 'samsung', 1925: 'philips', 1926: 'philips', 1935: 'video' };
const ABOUT = {
  adb: 'Android com a depuração pela rede ligada. Dá para controlar.',
  roku: 'Roku. Dá para controlar.',
  'google-tv': 'Android TV ou Google TV. Para eu controlar, ligue a depuração pela rede nas opções do desenvolvedor.',
  cast: 'recebe transmissão (Chromecast). Para eu controlar, ligue a depuração pela rede nas opções do desenvolvedor.',
  lg: 'parece uma TV LG. Ainda não sei controlar esse modelo.',
  samsung: 'parece uma TV Samsung. Ainda não sei controlar esse modelo.',
  philips: 'parece uma TV Philips. Ainda não sei controlar esse modelo.',
  video: 'aparelho de vídeo, talvez uma TV Box, com o controle pela rede desligado. Em TV Box Android, ligue a depuração pela rede nas opções do desenvolvedor.',
};
const RANK = Object.keys(ABOUT);
/** Começo do endereço de rede → fabricante, quando ele só faz isso (registro público do IEEE). */
const MAKERS = { '9c:00:d3': 'Shenzhen IK World, que faz TV Box Android' };

/** @returns {{ ip: string, base: string }|null} a placa ligada na rede de casa */
export function homeCard(interfaces = os.networkInterfaces()) {
  const card = Object.entries(interfaces).filter(([n]) => !VIRTUAL.test(n)).flatMap(([, l]) => l ?? []).find((i) => i.family === 'IPv4' && !i.internal && isHomeIp(i.address));
  return card ? { ip: card.address, base: card.address.split('.').slice(0, 3).join('.') } : null;
}

/** Quem já conversou com este computador. @returns {{ ip: string, mac: string }[]} */
export function parseNeighbors(text, base) {
  const seen = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const ip = line.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/)?.[1];
    const mac = line.match(/\b([0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})\b/i)?.[1]?.replaceAll('-', ':').toLowerCase();
    if (ip?.startsWith(`${base}.`) && mac && !/^(ff:|00:00:00:00:00:00|01:00:5e)/.test(mac) && !/\.(0|1|255)$/.test(ip)) seen.set(ip, { ip, mac });
  }
  return [...seen.values()];
}
const neighbors = (base) => new Promise((resolve) => {
  if (process.platform === 'linux') { try { resolve(parseNeighbors(fs.readFileSync('/proc/net/arp', 'utf-8'), base)); } catch { resolve([]); } return; }
  execFile('arp', ['-a'], { windowsHide: true, timeout: 8000, encoding: 'latin1' }, (err, out) => resolve(err ? [] : parseNeighbors(out, base)));
});

/** Um pacote vazio para cada endereço: quem existe aparece na lista de vizinhos, mesmo sem responder. */
const knock = ({ ip, base }) => new Promise((resolve) => {
  const s = dgram.createSocket('udp4');
  s.on('error', () => {});
  s.bind(0, ip, () => { for (let i = 2; i < 255; i++) s.send(Buffer.alloc(1), 9, `${base}.${i}`, () => {}); });
  setTimeout(() => { s.close(); resolve(); }, 2500);
});

/** Porta aberta responde na hora. O Windows demora segundos para confirmar uma fechada: não espera. */
const isOpen = (host, port, ms = 900) => new Promise((resolve) => {
  const s = net.connect({ host, port });
  const end = (v) => { s.destroy(); resolve(v); };
  s.setTimeout(ms, () => end(false));
  s.once('connect', () => end(true));
  s.once('error', () => end(false));
});

/** "Quem é TV aí?" pelo UPnP. @returns {Promise<Map<string, string>>} endereço → nome do programa */
const ssdp = ({ ip }) => new Promise((resolve) => {
  const found = new Map();
  const s = dgram.createSocket('udp4');
  s.on('error', () => {});
  s.on('message', (b, from) => { const name = b.toString('utf-8').match(/^SERVER:\s*(.+)$/im)?.[1]; if (name) found.set(from.address, name.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 80)); });
  const ask = Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n');
  s.bind(0, ip, () => { for (const wait of [0, 1000]) setTimeout(() => { try { s.send(ask, 1900, '239.255.255.250', () => {}); } catch { /* fechou */ } }, wait); });
  setTimeout(() => { s.close(); resolve(found); }, 3500);
});

const DEFAULTS = { card: homeCard, knock, neighbors, ssdp, isOpen };

/** @returns {Promise<{ ip: string, mac: string, tipo: string|null, portas: number[], sobre: string }[]|null>} null sem rede de casa */
export async function discover(deps = {}) {
  if (handsOff() && !deps.card) return null; // teste não varre a rede de ninguém
  const d = { ...DEFAULTS, ...deps };
  const card = d.card();
  if (!card) return null;
  const [names] = await Promise.all([d.ssdp(card), d.knock(card)]);
  const people = (await d.neighbors(card.base)).filter((n) => n.ip !== card.ip);
  const all = await Promise.all(people.map(async ({ ip, mac }) => {
    const checks = await Promise.all(Object.keys(PORTS).map(async (p) => (await d.isOpen(ip, Number(p)) ? Number(p) : null)));
    const portas = checks.filter(Boolean);
    const maker = MAKERS[mac.slice(0, 8)];
    const tipo = RANK.find((k) => portas.some((p) => PORTS[p] === k)) ?? (maker ? 'video' : null);
    return { ip, mac, tipo, portas, sobre: tipo ? `${maker ? `fabricante ${maker}: ` : ''}${ABOUT[tipo]}` : `${names.get(ip) ? `${names.get(ip)}. ` : ''}não aceita controle pela rede` };
  }));
  return all.sort((a, b) => (a.tipo ? RANK.indexOf(a.tipo) : 99) - (b.tipo ? RANK.indexOf(b.tipo) : 99));
}

/** A placa de quem está nesse endereço agora. @returns {Promise<string|null>} */
export async function macOf(ip, { card = homeCard, neighbors: list = neighbors } = {}) {
  if (handsOff() && card === homeCard) return null;
  const base = card()?.base;
  return base && ip.startsWith(`${base}.`) ? (await list(base)).find((n) => n.ip === ip)?.mac ?? null : null;
}

/**
 * O roteador troca o endereço da TV de tempos em tempos. Com a placa conhecida,
 * acha a mesma; sem ela, só serve se houver um único aparelho com o controle ligado (e quem chama confere se ele já autorizou).
 * @param {{ ip: string, mac?: string }} tv @returns {Promise<{ ip: string, mac: string }|null>}
 */
export async function findAgain(tv, deps = {}) {
  if (handsOff() && !deps.card) return null;
  const d = { ...DEFAULTS, ...deps };
  const card = d.card();
  if (!card) return null;
  await d.knock(card);
  const people = (await d.neighbors(card.base)).filter((n) => n.ip !== card.ip);
  const open = (await Promise.all(people.map(async (n) => (await d.isOpen(n.ip, 5555) ? n : null)))).filter(Boolean);
  // No cabo e no Wi-Fi ao mesmo tempo, a TV Box aparece ora com uma placa, ora com a outra
  return open.find((n) => tv.mac && n.mac === tv.mac) ?? (open.length === 1 ? open[0] : null);
}
