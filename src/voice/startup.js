import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { CLI_PATH } from './terminal-output.js';

const STARTUP_FILENAME = 'JarvisVoz.vbs';
const LEGACY_BAT_FILENAME = 'JarvisVoz.bat';

/**
 * Caminho da pasta Startup do usuário atual.
 * @returns {string|null}
 */
export function getStartupDir() {
  if (process.platform !== 'win32') return null;
  const appData = process.env.APPDATA;
  if (!appData) return null;
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

/**
 * Caminho do script .vbs de startup.
 * @returns {string|null}
 */
export function getStartupPath() {
  const dir = getStartupDir();
  return dir ? path.join(dir, STARTUP_FILENAME) : null;
}

/**
 * Caminho do .bat legado (era a versão antiga).
 * @returns {string|null}
 */
export function getLegacyBatPath() {
  const dir = getStartupDir();
  return dir ? path.join(dir, LEGACY_BAT_FILENAME) : null;
}

/** Escapa um valor para dentro de uma string VBS (aspas duplicadas). */
const vbsString = (value) => '"' + String(value).replace(/"/g, '""') + '"';

/**
 * Monta o VBScript que inicia o painel e a escuta no login, sem janela. A
 * janela abre quando a pessoa diz "Jarvis" (ver painel/together.js). Log em
 * arquivo. VBS porque é a forma de rodar no startup sem piscar janela.
 *
 * Chama o node e o cli.js pelo caminho completo. Antes passava pelo jarvis.cmd
 * do npm link: quando a pasta do projeto mudou de lugar, o link quebrou e a
 * voz parou de subir sem nenhum aviso. Agora o motivo vai para o voz.log.
 *
 * @param {{ nodePath?: string, cliPath?: string, logPath?: string }} [opts]
 * @returns {string}
 */
export function buildStartupScript(opts = {}) {
  const {
    nodePath = process.execPath,
    cliPath = CLI_PATH,
    logPath = dataPath('voz.log'),
  } = opts;

  return [
    "' Jarvis Dev — Startup Wake Word",
    "' Gerado por: jarvis voz --instalar-startup",
    'Option Explicit',
    'Dim shell, fso, nodePath, cliPath, logPath, q, logFile',
    'Set shell = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'q = Chr(34)',
    `nodePath = ${vbsString(nodePath)}`,
    `cliPath = ${vbsString(cliPath)}`,
    `logPath = ${vbsString(logPath)}`,
    '',
    'If Not fso.FolderExists(fso.GetParentFolderName(logPath)) Then',
    '  fso.CreateFolder fso.GetParentFolderName(logPath)',
    'End If',
    '',
    'If fso.FileExists(nodePath) And fso.FileExists(cliPath) Then',
    '  shell.CurrentDirectory = shell.ExpandEnvironmentStrings("%USERPROFILE%")',
    "  ' O par extra de aspas é exigido pelo cmd /c quando há mais de um caminho entre aspas",
    '  shell.Run "cmd.exe /d /c " & q & q & nodePath & q & " " & q & cliPath & q & " painel --sem-navegador --voz --avisos > " & q & logPath & q & " 2>&1" & q, 0, False',
    'Else',
    '  Set logFile = fso.CreateTextFile(logPath, True)',
    '  logFile.WriteLine "Jarvis Voz nao iniciou: node ou cli.js nao encontrado."',
    '  logFile.WriteLine "Entre na pasta atual do Jarvis e rode: node src/cli.js voz --instalar-startup"',
    '  logFile.Close',
    'End If',
    '',
  ].join('\r\n');
}

/**
 * Instala o atalho de startup. Remove o .bat antigo se existir.
 * @returns {{ ok: boolean, path?: string, reason?: string, removedLegacy?: boolean }}
 */
export function installStartup() {
  const dir = getStartupDir();
  if (!dir) {
    return {
      ok: false,
      reason:
        'Instalação automática de startup só está disponível no Windows.\n' +
        '  No macOS/Linux, configure manualmente o início do comando "jarvis voz --wake".',
    };
  }

  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
      return { ok: false, reason: `Não foi possível criar a pasta Startup: ${err.message}` };
    }
  }

  // Remove o .bat legado (versão antiga)
  let removedLegacy = false;
  const legacy = getLegacyBatPath();
  if (legacy && fs.existsSync(legacy)) {
    try {
      fs.unlinkSync(legacy);
      removedLegacy = true;
    } catch {
      // silencioso
    }
  }

  const target = path.join(dir, STARTUP_FILENAME);
  try {
    // UTF-16 com BOM: único formato em que o Windows Script Host lê acentos.
    fs.writeFileSync(target, '\uFEFF' + buildStartupScript(), 'utf16le');
    return { ok: true, path: target, removedLegacy };
  } catch (err) {
    return { ok: false, reason: `Erro ao gravar atalho: ${err.message}` };
  }
}

/**
 * Remove o atalho de startup (VBS + BAT legado).
 * @returns {{ ok: boolean, path?: string, removed?: boolean, reason?: string }}
 */
export function removeStartup() {
  const target = getStartupPath();
  if (!target) {
    return { ok: false, reason: 'Startup só está disponível no Windows.' };
  }

  let removed = false;

  if (fs.existsSync(target)) {
    try {
      fs.unlinkSync(target);
      removed = true;
    } catch (err) {
      return { ok: false, reason: `Erro ao remover: ${err.message}` };
    }
  }

  const legacy = getLegacyBatPath();
  if (legacy && fs.existsSync(legacy)) {
    try {
      fs.unlinkSync(legacy);
      removed = true;
    } catch {
      // silencioso
    }
  }

  return { ok: true, removed, path: target };
}

/**
 * Verifica se o atalho está instalado.
 * @returns {boolean}
 */
export function isStartupInstalled() {
  const target = getStartupPath();
  return Boolean(target && fs.existsSync(target));
}

/**
 * O atalho instalado aponta para este Jarvis? Atalhos antigos dependem do
 * npm link e param de funcionar quando a pasta do projeto muda.
 * @returns {boolean}
 */
export function isStartupCurrent() {
  try {
    const raw = fs.readFileSync(getStartupPath());
    const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf-8');
    return text.includes(CLI_PATH) && text.includes('painel --sem-navegador');
  } catch {
    return false;
  }
}
