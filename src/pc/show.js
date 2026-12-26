import { spawn } from 'node:child_process';
import path from 'node:path';
import { createLineProcess } from './line-process.js';
import { PANEL_TITLE } from './window-list.js';
import { handsOff } from '../utils/hands-off.js';

/**
 * Único jeito de abrir programa, pasta ou site para a pessoa ver. Abre inteiro na
 * tela (menos o que é pequeno por natureza). Com jogo, filme ou vídeo na frente,
 * abre atrás: a janela dela fica por cima de todas enquanto a nova nasce, então
 * nada pisca, e a nova vai minimizada para a barra. Um processo fica pronto por
 * alguns minutos, para não custar 1 s a cada pedido. Títulos não saem daqui.
 */
const VIDEO = '(YouTube|Netflix|Prime Video|Twitch|Kick|Disney\\+|HBO Max|Globoplay|Crunchyroll|Paramount\\+|VLC.*)( - [^-]+)?$';
/** Janela pequena mesmo: bloco de notas, calculadora e o terminal do PowerShell. */
export const SMALL = /\b(bloco de notas|notepad|powershell|prompt de comando|cmd|calculadora|captura|gerenciador de tarefas)\b/i;

const CODE = `
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text.RegularExpressions;
public static class JarvisAbre {
  delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int g, uint f);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int s);
  static string Title(IntPtr h) { var s = new StringBuilder(400); GetWindowText(h, s, 400); return s.ToString(); }
  static string Name(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); try { return Process.GetProcessById((int)p).ProcessName; } catch { return ""; } }
  static bool Real(IntPtr h) { int c; var t = Title(h); return IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero && (GetWindowLong(h, -20) & 0x80) == 0 && t.Length > 0 && t != "${PANEL_TITLE}" && t != "Program Manager" && (DwmGetWindowAttribute(h, 14, out c, 4) != 0 || c == 0); }
  static List<IntPtr> All() { var r = new List<IntPtr>(); EnumWindows((h, l) => { if (Real(h)) r.Add(h); return true; }, IntPtr.Zero); return r; }
  static bool Big(IntPtr h) { return (GetWindowLong(h, -16) & 0x10000) != 0; }
  static void Give(IntPtr h) { uint p; uint a = GetWindowThreadProcessId(GetForegroundWindow(), out p), me = GetCurrentThreadId(); AttachThreadInput(me, a, true); SetForegroundWindow(h); AttachThreadInput(me, a, false); }
  static void Front(IntPtr h) { if (GetForegroundWindow() == h) return; keybd_event(0x12, 0, 0, UIntPtr.Zero); SetForegroundWindow(h); keybd_event(0x12, 0, 2, UIntPtr.Zero); }
  static IntPtr was; static bool busy, top; static HashSet<IntPtr> old;
  public static string Open(string file, string args, bool site) {
    was = GetForegroundWindow(); int s; var t = Title(was);
    busy = t != "${PANEL_TITLE}" && was != IntPtr.Zero && ((SHQueryUserNotificationState(out s) == 0 && s >= 2 && s <= 4) || (!site && Regex.IsMatch(t, @"${VIDEO}")));
    old = new HashSet<IntPtr>(All()); top = false;
    if (busy && (GetWindowLong(was, -20) & 8) == 0) top = SetWindowPos(was, new IntPtr(-1), 0, 0, 0, 0, 0x13);
    try { Process.Start(new ProcessStartInfo(file, args) { UseShellExecute = true, WindowStyle = busy ? ProcessWindowStyle.Minimized : ProcessWindowStyle.Normal }); }
    catch { Free(); return "erro"; }
    return busy ? "atras" : "ok";
  }
  static void Free() { if (top) SetWindowPos(was, new IntPtr(-2), 0, 0, 0, 0, 0x13); top = false; }
  public static void Settle(string proc, bool small) {
    var clock = Stopwatch.StartNew(); long done = -1; var mine = new HashSet<IntPtr>();
    try {
      while (clock.ElapsedMilliseconds < 7000 && (done < 0 || clock.ElapsedMilliseconds < done + (busy ? 3000 : 1200))) {
        var now = GetForegroundWindow(); var found = new List<IntPtr>();
        foreach (var h in All()) if (!old.Contains(h) && !mine.Contains(h)) found.Add(h);
        // Já estava aberto: o Windows só o traz para a frente
        if (now != was && !mine.Contains(now) && old.Contains(now) && clock.ElapsedMilliseconds < 5000 && Real(now)) found.Add(now);
        if (!busy && done < 0 && proc != "" && now == was && clock.ElapsedMilliseconds > 900 && !mine.Contains(now)) found.Add(now);
        foreach (var h in found) {
          if (proc != "" && !string.Equals(Name(h), proc, StringComparison.OrdinalIgnoreCase)) continue;
          mine.Add(h);
          if (busy) { if (h != was) ShowWindowAsync(h, 7); if (GetForegroundWindow() != was) Give(was); done = clock.ElapsedMilliseconds; }
          else { if (IsIconic(h)) ShowWindowAsync(h, 9); Front(h); if (Big(h)) { if (!small) ShowWindowAsync(h, 3); done = clock.ElapsedMilliseconds; } }
        }
        // O teclado volta na hora para o jogo ou vídeo. Se a pessoa foi para outra janela dela, não mexe
        if (busy) { var f = GetForegroundWindow(); if (f != was && (mine.Contains(f) || !Real(f)) && IsWindow(was)) { if (mine.Contains(f)) ShowWindowAsync(f, 7); Front(was); if (GetForegroundWindow() != was) Give(was); } }
        System.Threading.Thread.Sleep(busy ? 4 : 25);
      }
      // Alguns programas voltam ao último tamanho logo depois de abrir
      if (!busy && !small) foreach (var h in mine) if (IsWindow(h) && Big(h) && !IsZoomed(h) && !IsIconic(h)) ShowWindowAsync(h, 3);
    } finally { Free(); }
  }
}
'@;
while (($l=[Console]::In.ReadLine()) -ne $null) {
  $o=ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($l)));
  $r=[JarvisAbre]::Open($o.file,$o.args,[bool]$o.site); [Console]::Out.WriteLine($r);
  if ($r -ne 'erro') { [JarvisAbre]::Settle($o.proc,[bool]$o.small) }
}`;

let helper = null;
const ask = (line) => {
  helper ??= createLineProcess({ idleMs: 5 * 60000, answerMs: 12000, start: () => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from('$c=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:JARVIS_ABRE)); . ([scriptblock]::Create($c))', 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, JARVIS_ABRE: Buffer.from(CODE).toString('base64') } }) });
  return helper(line);
};
export const stopShowing = () => { helper?.stop(); helper = null; };

const plain = (file, args) => new Promise((resolve) => {
  const child = spawn(file, args, { windowsHide: true, detached: true, stdio: 'ignore' });
  child.once('error', () => resolve(false));
  child.once('spawn', () => { child.unref(); resolve(true); });
});

/**
 * @param {{ nome?: string, site?: boolean }} [what] `site`: só tela cheia conta como ocupada, porque a pessoa pediu para ver a página
 * @returns {Promise<boolean|'atras'>}
 */
export async function showProgram(file, args = [], { nome = '', site = false } = {}, { send = ask, run = plain, windows = process.platform === 'win32' } = {}) {
  if (handsOff() && send === ask) return false;
  if (!windows || args.some((a) => /["\r\n]/.test(a))) return run(file, args);
  const name = path.win32.basename(file).replace(/\.exe$/i, '');
  const order = { file, args: args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' '), proc: /^explorer$/i.test(name) ? '' : name, small: SMALL.test(nome), site };
  const answer = await send(Buffer.from(JSON.stringify(order)).toString('base64'));
  return answer === 'atras' ? 'atras' : answer === 'ok' ? true : answer === 'erro' ? false : run(file, args);
}
