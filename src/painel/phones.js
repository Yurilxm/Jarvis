import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

/**
 * Celulares que podem usar o painel. O computador mostra um código de uso
 * único; quem o digita recebe uma chave própria. Aqui fica só o hash dela.
 */
const CODE_MS = 2 * 60 * 1000;
const MAX_TRIES = 5;
const SEEN_EVERY_MS = 60 * 1000;
const file = () => dataPath('celulares.json');
const hash = (key) => createHash('sha256').update(String(key)).digest('hex');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cleanName = (s) => String(s ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40) || 'Celular';

/** @returns {{ id: string, nome: string, hash: string, em: number, visto: number }[]} */
export function listPhones() {
  try {
    const list = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return []; // arquivo ausente ou estragado: ninguém entra
  }
}

function save(list) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(list, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

/** @returns {boolean} vale na hora, também para quem está conectado */
export function removePhone(nameOrId) {
  const list = listPhones();
  const wanted = String(nameOrId).toLowerCase();
  const left = list.filter((p) => p.id !== nameOrId && p.nome.toLowerCase() !== wanted);
  if (left.length === list.length) return false;
  save(left);
  return true;
}

export function findPhone(key, now = Date.now()) {
  if (!key) return null;
  const list = listPhones();
  const given = hash(key);
  const phone = list.find((p) => same(p.hash, given));
  if (!phone) return null;
  if (now - phone.visto > SEEN_EVERY_MS) { phone.visto = now; save(list); }
  return phone;
}

export class Pairing {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.current = null;
  }

  /** @returns {{ codigo: string, validoMs: number }} o anterior deixa de valer */
  start() {
    this.current = { codigo: String(randomInt(1e6)).padStart(6, '0'), ate: this.now() + CODE_MS, erros: 0 };
    return { codigo: this.current.codigo, validoMs: CODE_MS };
  }

  /** @returns {string|null} a chave do aparelho, mostrada uma única vez */
  finish(code, name) {
    const c = this.current;
    if (!c || this.now() > c.ate) { this.current = null; return null; }
    if (!same(String(code ?? '').replace(/\D/g, ''), c.codigo)) {
      if (++c.erros >= MAX_TRIES) this.current = null;
      return null;
    }
    this.current = null;
    const key = randomBytes(32).toString('base64url');
    let nome = cleanName(name);
    // O mesmo aparelho pareando de novo fica com uma chave só; nome genérico pode ser de outro
    const list = listPhones().filter((p) => p.nome !== nome || /celular/i.test(nome));
    for (let i = 2; list.some((p) => p.nome === nome); i++) nome = `${cleanName(name)} ${i}`;
    save([...list, { id: randomBytes(4).toString('hex'), nome, hash: hash(key), em: this.now(), visto: this.now() }]);
    return key;
  }
}
