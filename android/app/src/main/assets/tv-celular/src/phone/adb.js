// No celular, quem fala com a TV é o próprio aplicativo (TvPorRede.kt)
import { pedir } from '../../ponte.js';

export const findAdb = () => 'adb';
export const usingTv = () => {};
export const phoneHasTv = () => false; // é ele mesmo
export const tvWork = (fazer) => fazer();
let ultimo = 'sem-resposta';
export async function runAdb(args, ms = 15000) {
  if (args[0] === 'connect') { ultimo = await pedir('ligar', args[1].split(':')[0]); return ''; }
  if (args[0] === 'devices') return `${JSON.parse(localStorage.getItem('tv.json') ?? '[]')[0]?.ip}:5555\t${ultimo === 'pronta' ? 'device' : ultimo === 'permitir' ? 'unauthorized' : 'offline'}`;
  if (args[0] !== '-s' || args[2] !== 'shell') throw new Error('pedido desconhecido');
  const saida = await pedir('comando', args[1].split(':')[0], args.slice(3).join(' '), ms);
  if (saida === null) throw new Error('sem resposta');
  return saida;
}
