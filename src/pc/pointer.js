import { spawn } from 'node:child_process';
import { createLineProcess } from './line-process.js';

/**
 * Mouse e teclado do computador, usados pela pessoa na imagem da tela no
 * celular. O que ela digita não vai a log, à conversa nem à IA.
 */
const LOOP = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms;
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing @'
using System; using System.Globalization; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class JarvisMao {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [StructLayout(LayoutKind.Sequential)] struct M { public int x, y; public uint d, f, t; public IntPtr e; }
  [StructLayout(LayoutKind.Sequential)] struct K { public ushort v, s; public uint f, t; public IntPtr e; }
  [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public M m; [FieldOffset(0)] public K k; }
  [StructLayout(LayoutKind.Sequential)] struct I { public uint type; public U u; }
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, I[] i, int size);
  static bool Mouse(uint f, int d) { var i = new I { type = 0 }; i.u.m.f = f; i.u.m.d = unchecked((uint)d); return SendInput(1, new[] { i }, Marshal.SizeOf(typeof(I))) == 1; }
  static bool Key(ushort v, ushort s, uint f) { var i = new I { type = 1 }; i.u.k.v = v; i.u.k.s = s; i.u.k.f = f; return SendInput(1, new[] { i }, Marshal.SizeOf(typeof(I))) == 1; }
  static double N(string s) { return double.Parse(s, CultureInfo.InvariantCulture); }
  static bool Go(double x, double y) { var b = System.Windows.Forms.SystemInformation.VirtualScreen; return SetCursorPos((int)(b.X + x * (b.Width - 1)), (int)(b.Y + y * (b.Height - 1))); }
  public static bool Run(string line) {
    var p = line.Split(' ');
    switch (p[0]) {
      case "clique": { if (!Go(N(p[1]), N(p[2]))) return false; Thread.Sleep(15); int n = int.Parse(p[3]); bool r = p[4] == "direito"; bool ok = true;
        for (int i = 0; i < n; i++) { ok &= Mouse(r ? 8u : 2u, 0); Thread.Sleep(20); ok &= Mouse(r ? 16u : 4u, 0); Thread.Sleep(50); } return ok; }
      case "rolar": return Go(N(p[1]), N(p[2])) && Mouse(0x800, int.Parse(p[3]));
      case "arrastar": { double a = N(p[1]), b = N(p[2]), c = N(p[3]), d = N(p[4]); if (!Go(a, b)) return false; if (!Mouse(2, 0)) return false; Thread.Sleep(60);
        try { for (int i = 1; i <= 16; i++) { Go(a + (c - a) * i / 16, b + (d - b) * i / 16); Thread.Sleep(12); } Thread.Sleep(60); } finally { Mouse(4, 0); } return true; }
      case "tecla": { ushort v = ushort.Parse(p[1]); return Key(v, 0, 0) & Key(v, 0, 2); }
      case "atalho": { ushort m = ushort.Parse(p[1]), v = ushort.Parse(p[2]); bool ok = Key(m, 0, 0); try { Thread.Sleep(15); ok &= Key(v, 0, 0); ok &= Key(v, 0, 2); Thread.Sleep(15); } finally { ok &= Key(m, 0, 2); } return ok; }
      case "texto": { bool ok = true; foreach (char c in Encoding.Unicode.GetString(Convert.FromBase64String(p[1]))) { ok &= Key(0, c, 4) & Key(0, c, 6); Thread.Sleep(3); } return ok; }
    }
    return false;
  }
}
'@
[void][JarvisMao]::SetProcessDPIAware();
while ($null -ne ($l=[Console]::In.ReadLine())) { try { $r=if ([JarvisMao]::Run($l)) { 'ok' } else { '-' } } catch { $r='-' }; [Console]::Out.WriteLine($r); [Console]::Out.Flush() }`;
export const SCRIPT = LOOP;

const open = () => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(LOOP, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });

const TECLAS = { enter: 13, apagar: 8, esc: 27, tab: 9, cima: 38, baixo: 40, esquerda: 37, direita: 39, delete: 46 };
/** Tecla segurada (Ctrl é 17, Shift é 16) e a outra. */
const ATALHOS = { copiar: [17, 67], colar: [17, 86], recortar: [17, 88], tudo: [17, 65], desfazer: [17, 90], 'ctrl-enter': [17, 13], 'pular-linha': [16, 13] };
const part = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
const at = (...n) => n.map((x) => x.toFixed(5)).join(' ');

/** Confere o pedido do celular e o traduz para uma linha. @returns {string|null} null se é inválido */
export function pointerLine(p) {
  if (typeof p?.texto === 'string') return p.texto && p.texto.length <= 500 ? `texto ${Buffer.from(p.texto.replace(/[\u0000-\u001f\u007f]/g, ' '), 'utf16le').toString('base64')}` : null;
  if (Object.hasOwn(ATALHOS, p?.tecla ?? '')) return `atalho ${ATALHOS[p.tecla].join(' ')}`;
  if (p?.tecla !== undefined) return Object.hasOwn(TECLAS, p.tecla) ? `tecla ${TECLAS[p.tecla]}` : null;
  if (!part(p?.x) || !part(p?.y)) return null;
  if (p.x2 !== undefined || p.y2 !== undefined) return part(p.x2) && part(p.y2) ? `arrastar ${at(p.x, p.y, p.x2, p.y2)}` : null;
  if (Number.isFinite(p.rolar) && Math.round(p.rolar)) return `rolar ${at(p.x, p.y)} ${Math.max(-1200, Math.min(1200, Math.round(p.rolar)))}`;
  return `clique ${at(p.x, p.y)} ${p.duplo === true ? 2 : 1} ${p.botao === 'direito' ? 'direito' : 'esquerdo'}`;
}

/** @returns {{ (p: object): Promise<boolean>, stop: () => void }} false se o pedido é inválido; erro se o Windows não deixou */
export function createPointer({ start = open, idleMs = 120000, answerMs = 8000 } = {}) {
  const ask = createLineProcess({ start, idleMs, answerMs });
  return Object.assign(async (p) => {
    const line = pointerLine(p);
    if (!line) return false;
    if (await ask(line) !== 'ok') throw new Error('sem acesso à tela');
    return true;
  }, { stop: ask.stop });
}
