// `remote.js` conversa com um terminal aberto; aqui cada pedido vai por um canal próprio da mesma ligação
import { pedir } from '../ponte.js';

export function spawn(_programa, args) {
  const ip = args[1].split(':')[0];
  const ouvintes = { data: new Set(), exit: new Set() };
  const em = (nome) => ({ on: (_n, f) => ouvintes[nome].add(f), off: (_n, f) => ouvintes[nome].delete(f) });
  let vivo = true;
  const fim = () => { if (vivo) { vivo = false; [...ouvintes.exit].forEach((f) => f()); } };
  return {
    stdout: { ...em('data'), setEncoding: () => {} },
    stdin: { on: () => {}, write: (texto) => { pedir('comando', ip, texto, 20000).then((s) => (s === null ? fim() : [...ouvintes.data].forEach((f) => f(s)))); } },
    on: (nome, f) => ouvintes[nome]?.add(f), off: (nome, f) => ouvintes[nome]?.delete(f), kill: fim,
  };
}
export const execFile = () => { throw new Error('não existe no celular'); };
