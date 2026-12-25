import { spawn } from 'node:child_process';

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
  let child = null;
  let waiting = [];
  let text = '';
  let idle = null;
  const stop = () => {
    clearTimeout(idle);
    const old = child;
    child = null;
    text = '';
    const lost = waiting;
    waiting = [];
    lost.forEach((w) => w(null));
    old?.kill();
  };
  const feed = (width = 1280) => new Promise((resolve, reject) => {
    if (!child) {
      const mine = start();
      child = mine;
      mine.stdout.setEncoding('latin1');
      mine.stdout.on('data', (d) => {
        if (child !== mine) return;
        text += d;
        for (let n; (n = text.indexOf('\n')) >= 0;) { const line = text.slice(0, n).trim(); text = text.slice(n + 1); waiting.shift()?.(line); }
      });
      const gone = () => { if (child === mine) stop(); };
      mine.once('error', gone);
      mine.once('exit', gone);
      mine.stdin.on('error', gone);
    }
    clearTimeout(idle);
    idle = setTimeout(stop, idleMs);
    idle.unref?.();
    const timer = setTimeout(stop, answerMs);
    waiting.push((line) => { clearTimeout(timer); if (line && line !== '-') resolve(Buffer.from(line, 'base64')); else reject(new Error('sem imagem')); });
    child.stdin.write(`${Math.max(320, Math.min(1920, Math.round(width)))}\n`);
  });
  return Object.assign(feed, { stop });
}
