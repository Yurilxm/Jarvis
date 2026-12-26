import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { powershell } from './apps.js';
import { driveVision } from './vision.js';
import { WINDOW_LIST } from './window-list.js';

/**
 * "Quem vai jogar?": a Steam mostra as contas do computador sem o nome, que só
 * aparece com o mouse em cima. Passa por cada quadro, lê e clica apenas no da
 * pessoa. Nunca digita senha. O nome fica neste computador, fora de log e IA.
 */
const PROCESS = '^steamwebhelper$';
const WIDTH = 700; // tamanho da tela de contas; os pontos abaixo são proporcionais a ele
const ROW = 240;
const SPOTS = [250, 370, 310, 190, 430, 490, 130, 550];
const file = () => dataPath('steam-conta.json');

export function readSteamAccount() {
  try { const { minha } = JSON.parse(fs.readFileSync(file(), 'utf-8')); return typeof minha === 'string' && minha ? minha : null; } catch { return null; }
}
export function saveSteamAccount(minha) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ minha }), { encoding: 'utf-8', mode: 0o600 });
}

const titles = async () => (await powershell(`${WINDOW_LIST}\n$janelas | Where-Object { $_.p -eq 'steamwebhelper' } | ForEach-Object { $_.t }`, {}, 15000)).split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
/** @returns {'entrada'|'aberta'|'nada'} */
export const steamScreen = (list) => (list.some((t) => /inicia|sign in|log ?in/i.test(t)) ? 'entrada' : list.includes('Steam') ? 'aberta' : 'nada');

/** @returns {Promise<{ estado: 'aberta'|'entrou'|'nada'|'sem-nome'|'nao-achei'|'sem-confirmar'|'foco' }>} */
export async function enterSteam({ conta = readSteamAccount(), look = titles, vision = driveVision, wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); }), tries = 10 } = {}) {
  let screen = 'nada';
  for (let i = 0; i < tries && screen === 'nada'; i++) {
    if (i) await wait(1000);
    screen = steamScreen(await look());
  }
  if (screen !== 'entrada') return { estado: screen };
  if (!conta) return { estado: 'sem-nome' };
  let seen = {};
  for (let i = 0; i < 3 && seen.estado !== 'ok'; i++) {
    if (i) await wait(1000);
    seen = await vision({ op: 'escolher', processo: PROCESS, nome: conta, larg: WIDTH, y: ROW, xs: SPOTS, devolve: true });
    if (seen.estado === 'nao-achei' && seen.vistos) break; // leu os nomes, e nenhum é o da pessoa
  }
  if (seen.estado !== 'ok') return { estado: seen.estado === 'nao-achei' ? 'nao-achei' : 'foco' };
  for (let i = 0; i < 10; i++) {
    await wait(1000);
    if (steamScreen(await look()) !== 'entrada') return { estado: 'entrou' };
  }
  return { estado: 'sem-confirmar' };
}

/** Só fala quando a pessoa precisa fazer algo. */
export const steamSaid = (estado) => ({
  'sem-nome': 'A Steam está perguntando a conta. Clique na sua e me diga: minha conta da Steam é, e o nome.',
  'nao-achei': 'A Steam está perguntando a conta, e não achei a sua na lista. Escolha por lá.',
  'sem-confirmar': 'Cliquei na sua conta da Steam, mas ela não entrou. Pode estar pedindo a senha.',
  foco: 'Não consegui escolher a sua conta na Steam. Clique nela por lá.',
}[estado] ?? '');
