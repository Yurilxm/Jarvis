import { spawn } from 'node:child_process';
import { createLineProcess } from './line-process.js';

/**
 * Imagens seguidas da tela, para acompanhar pelo celular. Um processo só, que
 * espera pedidos: abrir um por imagem levaria quase um segundo. Fecha sozinho
 * quando ninguém olha. Nada é gravado em disco.
 */
const IDLE_MS = 20000;
const ANSWER_MS = 8000;
const LOOP = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms,System.Drawing;
$u=Add-Type -PassThru -Name E -Namespace J -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'; [void]$u::SetProcessDPIAware();
$jpg=[Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }; $q=New-Object Drawing.Imaging.EncoderParameters 1; $q.Param[0]=New-Object Drawing.Imaging.EncoderParameter -ArgumentList ([Drawing.Imaging.Encoder]::Quality),([long]62);
while ($null -ne ($l=[Console]::In.ReadLine())) {
  try { $b=[Windows.Forms.SystemInformation]::VirtualScreen; $w=[Math]::Min([int]$l,$b.Width); $i=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size);
    try { [Windows.Forms.Cursors]::Default.Draw($g,(New-Object Drawing.Rectangle ([Windows.Forms.Cursor]::Position.X-$b.X),([Windows.Forms.Cursor]::Position.Y-$b.Y),32,32)) } catch {}
    $o=New-Object Drawing.Bitmap $i,$w,([int]($b.Height*$w/$b.Width)); $m=New-Object IO.MemoryStream; $o.Save($m,$jpg,$q); $r=[Convert]::ToBase64String($m.ToArray()); $g.Dispose(); $i.Dispose(); $o.Dispose(); $m.Dispose() } catch { $r='-' }
  [Console]::Out.WriteLine($r); [Console]::Out.Flush() }`;

const open = () => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(LOOP, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });

/** @returns {{ (width?: number): Promise<Buffer>, stop: () => void }} */
export function createScreenFeed({ start = open, idleMs = IDLE_MS, answerMs = ANSWER_MS } = {}) {
  const ask = createLineProcess({ start, idleMs, answerMs });
  return Object.assign(async (width = 1280) => {
    const line = await ask(String(Math.max(320, Math.min(1920, Math.round(width)))));
    if (!line || line === '-') throw new Error('sem imagem');
    return Buffer.from(line, 'base64');
  }, { stop: ask.stop });
}
