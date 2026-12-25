import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { powershell, screenshot } from './apps.js';
import { WINDOW_LIST } from './window-list.js';

/** Imagens que a pessoa pede. Ficam só em Imagens\Jarvis. */
export const SHOTS = () => path.join(os.homedir(), 'Pictures', 'Jarvis');

export function saveShot(image, dir = SHOTS()) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `tela-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.jpg`);
  fs.writeFileSync(file, image);
  return file;
}

export function lastShot(dir = SHOTS()) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return null; }
  const last = names.filter((n) => /^tela-[\dT-]+\.jpg$/.test(n)).sort().at(-1);
  return last ? path.join(dir, last) : null;
}

export const screenShot = async () => saveShot(await screenshot());

const PANEL = `${WINDOW_LIST}
Add-Type -AssemblyName System.Drawing;
$u=Add-Type -PassThru -Name F -Namespace J -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr d, uint f); [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, int[] r); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);';
[void]$u::SetProcessDPIAware(); $w=$janelas | Where-Object { $_.painel } | Select-Object -First 1; if (!$w) { exit }
if ($u::IsIconic($w.h)) { [void]$u::ShowWindow($w.h,9); Start-Sleep -Milliseconds 700 }
$r=New-Object 'int[]' 4; [void]$u::GetClientRect($w.h,$r); $i=New-Object Drawing.Bitmap $r[2],$r[3]; $g=[Drawing.Graphics]::FromImage($i); $d=$g.GetHdc(); $ok=$u::PrintWindow($w.h,$d,3); $g.ReleaseHdc($d); if (!$ok) { exit }
$m=New-Object IO.MemoryStream; $i.Save($m,[Drawing.Imaging.ImageFormat]::Jpeg); [Convert]::ToBase64String($m.ToArray())`;

/** Só a janela do painel, mesmo com outra na frente. @returns {Promise<string|null>} arquivo */
export async function panelShot({ run = powershell, save = saveShot } = {}) {
  const data = String(await run(PANEL)).trim();
  return data ? save(Buffer.from(data, 'base64')) : null;
}
