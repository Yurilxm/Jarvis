import { spawn, spawnSync } from 'node:child_process';
import { handsOff } from '../utils/hands-off.js';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { buildXpi, EXTENSION_ID, extensionVersion, HOST_NAME, registeredManifest } from './extension-setup.js';
import { extensionSeenAt } from './quarantine.js';
import { listProfiles, thunderbirdRoot } from './thunderbird.js';

/** A extensão procura o Jarvis a cada minuto; sem dois contatos seguidos, algo parou. */
export const CONTACT_MS = 150 * 1000;

/** A partir desta, move tudo o que o Jarvis pede; as seguintes só são mais rápidas. */
const WORKS_SINCE = [1, 1];
const works = (version) => { const [a = 0, b = 0] = String(version).split('.').map(Number); return a > WORKS_SINCE[0] || (a === WORKS_SINCE[0] && b >= WORKS_SINCE[1]); };

export function thunderbirdRunning() {
  if (process.platform !== 'win32') return spawnSync('pgrep', ['-x', 'thunderbird']).status === 0;
  const res = spawnSync('tasklist', ['/FI', 'IMAGENAME eq thunderbird.exe', '/NH'], { encoding: 'latin1', windowsHide: true });
  return /thunderbird\.exe/i.test(res.stdout ?? '');
}

/**
 * Abre em segundo plano, sem janela. Clicar no ícone do Thunderbird, ou chamar
 * de novo com `visible`, mostra a janela da mesma sessão.
 * @returns {boolean} false se não achei o programa
 */
export function openThunderbird({ visible = false, env = process.env, exists = fs.existsSync, run = spawn } = {}) {
  if (run === spawn && handsOff()) return false;
  const windows = process.platform === 'win32';
  const file = windows
    ? ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].filter((k) => env[k]).map((k) => path.join(env[k], 'Mozilla Thunderbird', 'thunderbird.exe')).find((f) => exists(f))
    : 'thunderbird';
  if (!file) return false;
  const child = run(file, [], { detached: true, stdio: 'ignore', windowsHide: !visible });
  child.once('error', () => {});
  child.unref();
  return true;
}

/**
 * Espera a extensão falar com o Jarvis. Contato antigo não prova nada: o
 * Thunderbird pode ter sido fechado logo depois.
 * @returns {Promise<'conectada'|'fechado'|'nao-abriu'|'sem-contato'>}
 */
export async function ensureContact({ running = thunderbirdRunning, seen = extensionSeenAt, open = openThunderbird, onWait = () => {}, waitMs = 150 * 1000, pollMs = 1000, now = Date.now } = {}) {
  let isOpen = running();
  if (isOpen && now() - (seen() ?? 0) < CONTACT_MS) return 'conectada';
  const start = now();
  if (!isOpen) {
    if (!open()) return 'nao-abriu';
  }
  onWait();
  while (now() - start < waitMs) {
    if ((seen() ?? 0) >= start) return 'conectada';
    await new Promise((r) => setTimeout(r, pollMs));
  }
  isOpen = running();
  return isOpen ? 'sem-contato' : 'fechado';
}

/** Só leitura do extensions.json do Thunderbird. @returns {'ativa'|'antiga'|'desativada'|'ausente'|'desconhecida'} */
export function installedState(profiles) {
  let read = false;
  let state = 'ausente';
  for (const profile of profiles) {
    try {
      const { addons = [] } = JSON.parse(fs.readFileSync(path.join(profile, 'extensions.json'), 'utf-8'));
      read = true;
      const found = addons.find((a) => a.id === EXTENSION_ID);
      if (found?.active) return found.version && found.version !== extensionVersion() && !works(found.version) ? 'antiga' : 'ativa';
      if (found) state = 'desativada';
    } catch { /* perfil nunca usado */ }
  }
  return read ? state : 'desconhecida';
}

/** Conversa com a ponte do mesmo jeito que o Thunderbird, sem contar como contato dele. */
export function testBridge(manifest) {
  try {
    const { path: launcher } = JSON.parse(fs.readFileSync(manifest, 'utf-8'));
    const body = Buffer.from('{"tipo":"testar"}');
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    const windows = process.platform === 'win32';
    const res = spawnSync(windows ? 'cmd.exe' : launcher, windows ? ['/d', '/s', '/c', `""${launcher}""`] : [], {
      input: Buffer.concat([head, body]), timeout: 10000, windowsHide: true, windowsVerbatimArguments: windows,
    });
    return JSON.parse(res.stdout.subarray(4).toString('utf-8')).ok === true;
  } catch {
    return false;
  }
}

/** @returns {{ ok: boolean, nome: string, detalhe: string, passo?: string, arquivo?: string }[]} na ordem em que precisam funcionar */
export function diagnose({ xpi = dataPath('thunderbird', 'jarvis-quarentena.xpi'), manifest = registeredManifest(HOST_NAME), profiles = listProfiles(thunderbirdRoot()), running = thunderbirdRunning, bridge = testBridge, seen = extensionSeenAt(), now = Date.now() } = {}) {
  const exists = fs.existsSync(xpi);
  const generated = exists && fs.readFileSync(xpi).equals(buildXpi());
  const installed = installedState(profiles);
  const contact = Boolean(seen) && now - seen < CONTACT_MS;
  const works = Boolean(manifest) && bridge(manifest);
  const open = running();
  return [
    { nome: 'Arquivo da extensão', ok: generated, detalhe: generated ? 'gerado' : exists ? 'de uma versão antiga' : 'não foi gerado', passo: 'Rode: jarvis email quarentena --instalar' },
    { nome: 'Ponte com o Jarvis', ok: works, detalhe: works ? 'registrada e respondendo' : manifest ? 'registrada, mas não respondeu' : 'não registrada', passo: 'Rode de novo: jarvis email quarentena --instalar' },
    {
      nome: 'Extensão no Thunderbird', ok: installed === 'ativa', detalhe: { ativa: 'instalada e ativa', antiga: 'versão antiga', desativada: 'instalada, mas desativada', ausente: 'não instalada', desconhecida: 'não consegui conferir' }[installed],
      passo: installed === 'desativada' ? 'No Thunderbird: menu ☰ > Extensões e temas (Add-ons and Themes) > ative "Jarvis Quarentena".' : installed === 'antiga' ? `Rode: jarvis email quarentena --instalar\nDepois instale por cima da antiga, sem remover:\n${INSTALL_STEPS}` : `Instale o arquivo pelo Thunderbird (só você pode fazer isso):\n${INSTALL_STEPS}`, arquivo: xpi,
    },
    { nome: 'Thunderbird aberto', ok: open, detalhe: open ? 'sim' : 'não', passo: 'Abra o Thunderbird e deixe-o aberto.' },
    {
      nome: 'Contato recente', ok: contact, detalhe: seen ? `último em ${new Date(seen).toLocaleString('pt-BR')}` : 'nenhum até agora',
      passo: 'Espere 1 minuto com o Thunderbird aberto. Se continuar, feche e abra o Thunderbird.',
    },
  ];
}

export const INSTALL_STEPS = [
  '1. Abra o Thunderbird, clique no menu ☰ e em "Extensões e temas" (Add-ons and Themes).',
  '2. Clique na engrenagem ⚙ e em "Instalar de um arquivo" (Install Add-on From File).',
  '3. Escolha o arquivo indicado abaixo.',
  '4. Clique em "Adicionar" (Add) e espere 1 minuto.',
].join('\n');
