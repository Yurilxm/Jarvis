import { pedir } from '../../ponte.js';

/** Aqui a busca só acontece com um toque em "Procurar a TV": o celular pode estar no Wi-Fi de outra casa. */
export const findAgain = async () => null;
export const macOf = async () => null;
export async function discover() {
  return JSON.parse(await pedir('procurar') ?? '[]').map((ip) => ({ ip, mac: '', sobre: 'Android com depuração pela rede', tipo: 'adb' }));
}
