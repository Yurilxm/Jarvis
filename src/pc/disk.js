import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { listWorkspace } from '../workspace/projects.js';
import { drives } from './system.js';

/** O que mais ocupa o disco. Só mede e explica: nada é apagado aqui. */
const MB = 1024 ** 2;
const GB = 1024 ** 3;
export const human = (bytes) => (bytes >= GB ? `${(bytes / GB).toFixed(1).replace('.', ',')} GB` : `${Math.round(bytes / MB)} MB`);

/** @returns {{ acao: 'info' }|null} */
export function diskRequest(text) {
  const t = normalize(stripWakeWord(text));
  if (/\b(emails?|projeto|branch(es)?|celular|telefone|lixeira|tela|dados)\b|\bnao\b/.test(t)) return null;
  const disk = /\b(disco|hd|ssd|espaco|armazenamento)\b/.test(t);
  if (disk && /\b(limp\w+|liber\w+|desocup\w+|ganhar|sobrar)\b/.test(t)) return { acao: 'info' };
  if (/\b(limpeza|limpa|limpar|faxina)\b.*\b(computador|pc|windows|maquina)\b/.test(t)) return { acao: 'info' };
  if (/\b(o que|quem|quais?|onde|arquivos?|pastas?)\b.*\b(ocup\w+|enchendo|gast\w+|comendo|pesad\w+|maior(es)?)\b/.test(t) && (disk || /\b(pastas?|arquivos?)\b.*\b(computador|pc)\b/.test(t))) return { acao: 'info' };
  return null;
}

/** Soma uma pasta sem seguir atalhos. O robocopy com /L só lista: não copia nem apaga. @returns {Promise<number>} bytes */
export function folderSize(dir, { timeout = 60000 } = {}) {
  if (!fs.existsSync(dir)) return Promise.resolve(0);
  return new Promise((resolve) => {
    const done = (re, scale) => (_err, out) => resolve(Number(String(out ?? '').match(re)?.[1] ?? 0) * scale);
    if (process.platform === 'win32') execFile('robocopy.exe', [dir, path.join(os.tmpdir(), 'jarvis-medir'), '/L', '/S', '/XJ', '/BYTES', '/NFL', '/NDL', '/NJH', '/NC', '/NS', '/NP', '/R:0', '/W:0', '/MT:8'], { windowsHide: true, timeout, encoding: 'latin1' }, done(/^\s*Bytes\s*:\s*(\d+)/m, 1));
    else execFile('du', ['-skx', dir], { windowsHide: true, timeout, encoding: 'utf-8' }, done(/^(\d+)/, 1024));
  });
}

const SAFE = 'dá para limpar';
const LOOK = 'confira antes';

/** Lugares que costumam crescer, com o que fazer em cada um. */
export function places({ home = os.homedir(), env = process.env, projects = [] } = {}) {
  const local = env.LOCALAPPDATA ?? path.join(home, '.cache');
  const win = env.SystemRoot ?? 'C:\\Windows';
  const root = path.parse(win).root;
  // `porDentro`: mede cada subpasta, para dizer quais pesam
  const at = (nome, dirs, tipo, dica, porDentro = false) => ({ nome, dirs: [dirs].flat(), tipo, dica, porDentro });
  return [
    at('Downloads', path.join(home, 'Downloads'), LOOK, 'diga: abre a pasta Downloads'),
    at('Vídeos', path.join(home, 'Videos'), LOOK, 'diga: abre a pasta Vídeos'),
    at('Imagens', path.join(home, 'Pictures'), LOOK, 'diga: abre a pasta Imagens'),
    at('Documentos', path.join(home, 'Documents'), LOOK, 'diga: abre a pasta Documentos'),
    at('Área de Trabalho', path.join(home, 'Desktop'), LOOK, 'veja o que não usa mais'),
    at('Arquivos temporários', [path.join(local, 'Temp'), path.join(win, 'Temp')], SAFE, 'diga: abre as configurações de armazenamento'),
    at('Lixeira do Windows', path.join(root, '$Recycle.Bin'), SAFE, 'diga: esvazia a lixeira do Windows'),
    at('Windows anterior', path.join(root, 'Windows.old'), SAFE, 'diga: abre as configurações de armazenamento'),
    at('Atualizações baixadas', path.join(win, 'SoftwareDistribution', 'Download'), SAFE, 'diga: abre as configurações de armazenamento'),
    at('Cache do npm', path.join(local, 'npm-cache'), SAFE, 'no terminal: npm cache clean --force'),
    at('Cache do pip', path.join(local, 'pip', 'cache'), SAFE, 'no terminal: pip cache purge'),
    at('Cache do Gradle', path.join(home, '.gradle', 'caches'), SAFE, 'é refeito no próximo build do Android'),
    at('Emuladores do Android', path.join(home, '.android', 'avd'), LOOK, 'apague os que não usa pelo Android Studio'),
    at('Dependências dos projetos (node_modules e venv)', projects.flatMap((p) => ['node_modules', 'venv', '.venv'].map((d) => path.join(p, d))), SAFE, 'são refeitas com npm install ou pip install'),
    at('Linux no Windows (WSL)', [path.join(local, 'wsl'), path.join(local, 'Docker')], LOOK, 'guarda o seu Ubuntu e o Docker: não apague a pasta'),
    at('Modelos de voz e de IA', [path.join(home, 'whisper.cpp', 'models'), path.join(home, '.jarvis-dev'), path.join(home, '.ollama')], LOOK, 'o Jarvis usa parte deles'),
    at('Programas', [env.ProgramFiles, env['ProgramFiles(x86)'], path.join(root, 'Riot Games'), path.join(root, 'XboxGames')].filter(Boolean), LOOK, 'para desinstalar, diga: abre as configurações de aplicativos', true),
    at('Dados dos programas', [path.join(home, 'AppData', 'Roaming'), path.join(local, 'Packages'), path.join(local, 'Programs')], LOOK, 'não apague à mão: desinstale o que não usa', true),
  ];
}

const children = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)); } catch { return []; } };

/** @returns {Promise<{ nome: string, bytes: number, tipo: string, dica: string, maiores: object[] }[]>} do maior ao menor */
export async function measure(list, { size = folderSize, parallel = 6 } = {}) {
  const out = list.map(({ nome, tipo, dica }) => ({ nome, tipo, dica, bytes: 0, maiores: [] }));
  const queue = list.flatMap((p, i) => (p.porDentro ? p.dirs.flatMap(children) : p.dirs).map((dir) => ({ i, dir, inside: p.porDentro })));
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (queue.length) {
      const { i, dir, inside } = queue.shift();
      const bytes = await size(dir);
      out[i].bytes += bytes;
      if (inside && bytes >= GB) out[i].maiores.push({ nome: path.basename(dir), bytes });
    }
  }));
  for (const x of out) x.maiores = x.maiores.sort((a, b) => b.bytes - a.bytes).slice(0, 6);
  return out.filter((x) => x.bytes >= 200 * MB).sort((a, b) => b.bytes - a.bytes);
}

const projectPaths = () => { try { return listWorkspace().map((p) => p.path); } catch { return []; } };

/** @returns {Promise<{ fala: string, linhas: string[] }>} */
export async function diskReport({ list = () => places({ projects: projectPaths() }), size = folderSize, disks = drives } = {}) {
  const found = await measure(list(), { size });
  const free = disks().map((d) => `${d.nome}: ${human(d.livre)} livres de ${human(d.total)}`);
  if (!found.length) return { fala: 'Não achei nenhuma pasta grande nos lugares comuns.', linhas: free };
  const easy = found.filter((x) => x.tipo === SAFE);
  const linhas = [...free.map((f) => `Disco ${f}`), '', ...found.map((x) => `${human(x.bytes).padStart(9)}  ${x.nome} (${x.tipo})\n           ${x.dica}${x.maiores.length ? `\n           maiores: ${x.maiores.map((m) => `${m.nome} ${human(m.bytes)}`).join(', ')}` : ''}`), '', 'Nada foi apagado.'];
  const say = (x) => `${x.nome}, ${human(x.bytes).replace(' GB', ' gigas').replace(' MB', ' megas')}`;
  return {
    fala: `O que mais ocupa: ${found.slice(0, 3).map(say).join('; ')}.${easy.length ? ` Do que dá para limpar sem perder nada seu: ${easy.slice(0, 3).map(say).join('; ')}.` : ''} A lista com o que fazer em cada um está no painel. Não apaguei nada.`,
    linhas,
  };
}
