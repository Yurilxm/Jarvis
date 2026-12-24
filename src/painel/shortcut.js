import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { dataPath } from '../config/paths.js';
import { crc32 } from '../email/crc32.js';
import { CLI_PATH } from '../voice/terminal-output.js';

const SIZE = 256;

/** Ícone do painel: anel e ondas, os mesmos do estado da voz. PNG dentro de um .ico. */
export function buildIcon() {
  const rows = [];
  const bars = [[-54, 26], [-27, 46], [0, 62], [27, 46], [54, 26]];
  for (let y = 0; y < SIZE; y++) {
    const row = Buffer.alloc(1 + SIZE * 4);
    for (let x = 0; x < SIZE; x++) {
      const dx = x - 127.5;
      const dy = y - 127.5;
      const r = Math.hypot(dx, dy);
      const edge = (d) => Math.max(0, Math.min(1, 0.5 - d)); // borda suave de 1 px
      const ring = edge(Math.abs(r - 100) - 7);
      const wave = Math.max(...bars.map(([bx, h]) => edge(Math.hypot(dx - bx, Math.max(0, Math.abs(dy) - h + 8)) - 8)));
      const ink = Math.max(ring, wave);
      const mix = (a, b) => Math.round(a + (b - a) * ink);
      row.set([mix(0x11, 0x6f), mix(0x1a, 0xd3), mix(0x20, 0xe6), Math.round(edge(r - 126) * 255)], 1 + x * 4);
    }
    rows.push(row);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(8 + body.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 4 + body.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
  const ico = Buffer.alloc(22);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(1, 4);
  ico.writeUInt16LE(1, 10);
  ico.writeUInt16LE(32, 12);
  ico.writeUInt32LE(png.length, 14);
  ico.writeUInt32LE(22, 18);
  return Buffer.concat([ico, png]);
}

const vbs = (s) => `"${String(s).replace(/"/g, '""')}"`;

/** VBS porque é o jeito de abrir sem piscar uma janela de terminal. */
export function buildLauncher({ nodePath = process.execPath, cliPath = CLI_PATH, logPath = dataPath('atalho.log') } = {}) {
  return [
    "' Gerado por: jarvis atalho",
    'Option Explicit',
    'Dim shell, q, code',
    'Set shell = CreateObject("WScript.Shell")',
    'q = Chr(34)',
    'shell.CurrentDirectory = shell.ExpandEnvironmentStrings("%USERPROFILE%")',
    `code = shell.Run("cmd.exe /d /c " & q & q & ${vbs(nodePath)} & q & " " & q & ${vbs(cliPath)} & q & " painel --abrir --voz --avisos > " & q & ${vbs(logPath)} & q & " 2>&1" & q, 0, True)`,
    `If code <> 0 Then MsgBox ${vbs(`O Jarvis não abriu. Veja o motivo em: ${logPath}`)}, 48, "Jarvis"`,
    '',
  ].join('\r\n');
}

/** Caminhos vão por variável de ambiente, nunca dentro do script. */
const CREATE = `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$dirs = if ($env:JARVIS_ATALHO_PASTA) { @($env:JARVIS_ATALHO_PASTA) } else { @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
foreach ($dir in $dirs) {
  $file = Join-Path $dir 'Jarvis.lnk'
  if ($env:JARVIS_ATALHO_REMOVER) {
    if ((Test-Path -LiteralPath $file) -and $shell.CreateShortcut($file).Arguments.Contains($env:JARVIS_ATALHO_VBS)) { Remove-Item -LiteralPath $file; $file }
    continue
  }
  $link = $shell.CreateShortcut($file)
  $link.TargetPath = Join-Path $env:SystemRoot 'System32\\wscript.exe'
  $link.Arguments = '"' + $env:JARVIS_ATALHO_VBS + '"'
  $link.IconLocation = $env:JARVIS_ATALHO_ICONE + ',0'
  $link.Description = 'Abre o painel do Jarvis'
  $link.Save()
  $file
}
`;

/**
 * Cria (ou remove) os atalhos na área de trabalho e no menu Iniciar.
 * @param {{ remove?: boolean, folder?: string }} [opts] - `folder` serve para testes
 * @returns {string[]} arquivos criados ou removidos
 */
export function manageShortcuts({ remove = false, folder } = {}) {
  if (process.platform !== 'win32') throw new Error('O atalho só está disponível no Windows. Use: jarvis painel --abrir');
  const script = dataPath('jarvis-painel.vbs');
  const icon = dataPath('jarvis.ico');
  if (!remove) {
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.writeFileSync(script, '\uFEFF' + buildLauncher(), 'utf16le'); // o Windows só lê acento em VBS com UTF-16
    fs.writeFileSync(icon, buildIcon());
  }
  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(CREATE, 'utf16le').toString('base64')], {
    windowsHide: true, encoding: 'utf-8', timeout: 20000,
    env: { ...process.env, JARVIS_ATALHO_VBS: script, JARVIS_ATALHO_ICONE: icon, JARVIS_ATALHO_PASTA: folder ?? '', JARVIS_ATALHO_REMOVER: remove ? '1' : '' },
  });
  if (res.status !== 0) throw new Error('O Windows não deixou criar o atalho.');
  return res.stdout.split(/\r?\n/).filter(Boolean);
}
