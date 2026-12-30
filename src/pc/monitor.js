import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { handsOff } from '../utils/hands-off.js';
import { powershell } from './apps.js';

/**
 * Liga e desliga o monitor de verdade, por DDC/CI: o comando 0xD6 (energia), com
 * 1 (ligado) e 4 (desligado). O 5, que imita o botão, fica de fora: com ele, alguns
 * monitores param de ouvir o computador.
 *
 * Desligado assim, o Windows acha que a tela continua ligada, e mexer no mouse não
 * a acende. Por isso quem desliga é um vigia, que fica esperando o primeiro toque
 * no mouse ou no teclado (ou o Windows acender a tela) para mandar ligar.
 */
const CODE = `
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading;
public static class JarvisMonitor {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct PM { public IntPtr h; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string d; }
  [StructLayout(LayoutKind.Sequential)] struct LII { public uint cb; public uint t; }
  [StructLayout(LayoutKind.Sequential)] struct SUB { public Notice f; public IntPtr c; }
  delegate bool Each(IntPtr m, IntPtr dc, IntPtr r, IntPtr l);
  delegate uint Notice(IntPtr c, uint type, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr a, IntPtr b, Each c, IntPtr d);
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII i);
  [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr m, out uint n);
  [DllImport("dxva2.dll", CharSet=CharSet.Unicode)] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr m, uint n, [Out] PM[] p);
  [DllImport("dxva2.dll")] static extern bool GetVCPFeatureAndVCPFeatureReply(IntPtr h, byte c, IntPtr t, out uint v, out uint max);
  [DllImport("dxva2.dll")] static extern bool SetVCPFeature(IntPtr h, byte c, uint v);
  [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitor(IntPtr h);
  [DllImport("powrprof.dll")] static extern uint PowerSettingRegisterNotification(ref Guid g, uint f, ref SUB s, out IntPtr h);
  static Notice keep; static bool dark; static volatile bool lit;

  // Os identificadores valem para uma vez só: o monitor pode sumir e voltar
  static List<int> Visit(int send, byte code = 0xD6) {
    var found = new List<int>(); var screens = new List<IntPtr>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (m, a, b, c) => { screens.Add(m); return true; }, IntPtr.Zero);
    foreach (var m in screens) {
      uint n; if (!GetNumberOfPhysicalMonitorsFromHMONITOR(m, out n) || n == 0) continue;
      var list = new PM[n]; if (!GetPhysicalMonitorsFromHMONITOR(m, n, list)) continue;
      foreach (var p in list) {
        if (send >= 0) found.Add(SetVCPFeature(p.h, code, (uint)send) ? 1 : 0);
        else { uint v, max; found.Add(GetVCPFeatureAndVCPFeatureReply(p.h, code, IntPtr.Zero, out v, out max) ? (int)v : -1); }
        DestroyPhysicalMonitor(p.h);
      }
    }
    return found;
  }
  // Modo de imagem (0xDC): só com o monitor ligado, e relendo depois de mudar
  public static string Mode(int want) {
    for (int i = 0; !Visit(-1).Contains(1); i++) { if (i == 2) return "desligado"; Thread.Sleep(900); }
    if (want >= 0 && !Visit(-1, 0xDC).Contains(want)) { if (!Visit(want, 0xDC).Contains(1)) return "sem-ddc"; Thread.Sleep(900); }
    var now = Visit(-1, 0xDC); now.RemoveAll(v => v < 0);
    return now.Count == 0 ? "sem-ddc" : now[0].ToString();
  }
  public static string State() { return string.Join(",", Visit(-1)); }
  public static string On(int tries) {
    bool heard = false;
    for (int i = 0; i < tries; i++) {
      if (Visit(1).Contains(1)) heard = true;
      Thread.Sleep(700);
      var now = Visit(-1); now.RemoveAll(v => v < 0);
      if (now.Count > 0) { heard = true; if (now.TrueForAll(v => v == 1)) return "ok"; }
    }
    return heard ? "nao-ligou" : "sem-ddc";
  }
  public static string Off() {
    var before = Visit(-1);
    // Só desliga se todos respondem: o que não responde também não saberia religar
    if (before.Count == 0 || before.Contains(-1)) return "sem-ddc";
    if (Visit(4).Contains(0)) { Visit(1); return "sem-ddc"; }
    Thread.Sleep(1200);
    if (Visit(-1).Contains(1)) { Visit(1); return "sem-ddc"; }
    return "ok";
  }
  static uint Input() { var i = new LII(); i.cb = (uint)Marshal.SizeOf(i); GetLastInputInfo(ref i); return i.t; }
  public static void Listen() {
    var g = new Guid("6fe69556-704a-47a0-8f24-c28d936fda47");
    keep = (c, type, data) => { if (data != IntPtr.Zero) { int s = Marshal.ReadInt32(data, 20); if (s == 0) dark = true; else if (s == 1 && dark) lit = true; } return 0; };
    var sub = new SUB(); sub.f = keep; IntPtr h; PowerSettingRegisterNotification(ref g, 2, ref sub, out h);
  }
  public static void Guard() {
    Thread.Sleep(2000); // a mão que ainda está no mouse não conta
    uint start = Input();
    while (Input() == start && !lit) Thread.Sleep(250);
    On(10);
  }
}`;
const LOAD = `Add-Type -TypeDefinition '${CODE}';`;
export const OFF = `$ErrorActionPreference='Stop'; ${LOAD}
[JarvisMonitor]::Listen(); $r=[JarvisMonitor]::Off(); [Console]::Out.WriteLine($r); [Console]::Out.Flush();
if ($r -eq 'ok') { $um=New-Object Threading.Mutex($false,'Local\\JarvisMonitor'); $meu=$false; try { $meu=$um.WaitOne(3000) } catch [Threading.AbandonedMutexException] { $meu=$true }
if ($meu) { try { [JarvisMonitor]::Guard() } finally { $um.ReleaseMutex() } } }`;
const GUARD = fileURLToPath(new URL('./monitor-guard.js', import.meta.url));
const START_MS = 12000;

/** @returns {Promise<'ok'|'sem-ddc'>} 'sem-ddc': o monitor não aceitou, e continua ligado */
export function monitorOff({ run = spawn, windows = process.platform === 'win32', waitMs = START_MS } = {}) {
  if (!windows || (run === spawn && handsOff())) return Promise.resolve('sem-ddc');
  return new Promise((resolve) => {
    // Solto do Jarvis: se ele fechar, alguém ainda precisa acender a tela
    const child = run(process.execPath, [GUARD], { detached: true, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let text = '';
    const done = (answer) => { clearTimeout(timer); child.stdout.destroy(); child.unref(); resolve(answer); };
    // Sem resposta, o vigia sai de cena: atrasado, ele apagaria a tela depois de o Jarvis dizer que não deu
    const timer = setTimeout(() => { child.kill(); done('sem-ddc'); }, waitMs);
    child.once('error', () => done('sem-ddc'));
    child.once('close', () => done(/^ok/m.test(text) ? 'ok' : 'sem-ddc'));
    child.stdout.on('data', (d) => { text += d; if (/^ok\r?\n/m.test(text)) done('ok'); });
  });
}

/** @returns {Promise<'ok'|'nao-ligou'|'sem-ddc'>} 'nao-ligou': ele ouve, mas diz que continua desligado */
export async function monitorOn({ run = powershell, windows = process.platform === 'win32', tries = 5 } = {}) {
  if (!windows) return 'sem-ddc';
  const out = await Promise.resolve(run(`${LOAD} [JarvisMonitor]::On([int]$env:JARVIS_TENTATIVAS)`, { JARVIS_TENTATIVAS: String(tries) }, 30000)).catch(() => '');
  return ['ok', 'nao-ligou'].find((s) => s === String(out).trim()) ?? 'sem-ddc';
}

/** Lê ou muda o modo de imagem; se já está nele, não grava nada. @param {number} [want] sem ele, só lê @returns {Promise<number|'desligado'|'sem-ddc'>} */
export async function monitorPreset(want = -1, { run = powershell, windows = process.platform === 'win32' } = {}) {
  if (!windows) return 'sem-ddc';
  const out = String(await Promise.resolve(run(`${LOAD} [JarvisMonitor]::Mode([int]$env:JARVIS_MODO)`, { JARVIS_MODO: String(want) }, 30000)).catch(() => '')).trim();
  return /^\d+$/.test(out) ? Number(out) : out === 'desligado' ? out : 'sem-ddc';
}

const TICK_MS = 10 * 1000;
const PHONE_MS = 5 * 60 * 1000;

/**
 * O computador acordou: manda o monitor ligar. O Windows pode ter acordado sozinho,
 * de madrugada, então a tela só é acesa de vez (`light`) se um celular aparecer logo
 * depois: é o "Ligar o computador" do aplicativo.
 */
export function createMonitorWake({ on = monitorOn, light, now = Date.now } = {}) {
  let last = now();
  let woke = 0;
  const quiet = (f) => { Promise.resolve().then(f).catch(() => {}); };
  const tick = () => {
    const slept = now() - last > 4 * TICK_MS; // o relógio pulou: ninguém rodou nesse meio-tempo
    last = now();
    if (slept) { woke = now(); quiet(on); }
  };
  const timer = setInterval(tick, TICK_MS);
  timer.unref?.();
  quiet(on); // o Jarvis acabou de subir
  return {
    tick,
    phones(count) {
      tick();
      if (!count || !woke || now() - woke > PHONE_MS) return;
      woke = 0;
      quiet(light);
    },
    stop: () => clearInterval(timer),
  };
}
