import { pedir } from '../../ponte.js';

export async function discover() {
  return JSON.parse(await pedir('procurar') ?? '[]').map((ip) => ({ ip, mac: '', sobre: 'Android com depuração pela rede', tipo: 'adb' }));
}
