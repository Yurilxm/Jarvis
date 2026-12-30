import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { handsOff } from '../utils/hands-off.js';
import { powershell } from './apps.js';
import { createLineProcess } from './line-process.js';

/**
 * Carga e DPI do mouse sem fio. O Windows não informa: nem o WMI nem as propriedades do
 * dispositivo trazem a bateria. Quem sabe é o próprio mouse, e os da Logitech com
 * receptor respondem por HID++, o canal que o G HUB usa. Aqui só se pergunta (função
 * 0x1001, tensão da bateria; 0x2201, DPI): nada no mouse muda.
 *
 * O mouse diz a tensão, não a porcentagem: ela é estimada pela curva abaixo, a
 * mesma do Solaar. Medido no G703 HERO: 3884 mV deram 64%, igual ao G HUB.
 */
const CODE = `
using System; using System.IO; using System.Runtime.InteropServices; using Microsoft.Win32.SafeHandles;
public static class JarvisMouse {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern SafeFileHandle CreateFile(string n, uint a, uint s, IntPtr p, uint c, uint f, IntPtr t);
  [StructLayout(LayoutKind.Sequential)] struct P { public int x, y; }
  [DllImport("user32.dll")] static extern bool GetCursorPos(out P p);
  static P before; static bool started;
  static byte[] Ask(FileStream f, byte dev, byte feature, byte fn, int arg) {
    var m = new byte[20]; m[0] = 0x11; m[1] = dev; m[2] = feature; m[3] = (byte)((fn << 4) | 0x0B); m[4] = (byte)(arg >> 8); m[5] = (byte)arg;
    if (!f.WriteAsync(m, 0, 20).Wait(800)) return null;
    var end = DateTime.UtcNow.AddMilliseconds(800);
    while (DateTime.UtcNow < end) {
      var r = new byte[20]; var t = f.ReadAsync(r, 0, 20);
      if (!t.Wait(Math.Max(1, (int)(end - DateTime.UtcNow).TotalMilliseconds))) return null;
      // O G HUB conversa pelo mesmo canal: só vale a resposta a esta pergunta
      if (r[1] == dev && r[2] == feature && r[3] == m[3]) return r;
      if (r[1] == dev && r[2] == 0xFF && r[3] == feature && r[4] == m[3]) return null;
    }
    return null;
  }
  public static string Read(string path) {
    using (var h = CreateFile(path, 0xC0000000, 3, IntPtr.Zero, 3, 0x40000000, IntPtr.Zero)) {
      if (h.IsInvalid) return "sem-acesso";
      using (var f = new FileStream(h, FileAccess.ReadWrite, 1, true)) {
        for (byte dev = 1; dev <= 2; dev++) {
          var kind = Ask(f, dev, 0, 0, 0x0005); if (kind == null || kind[4] == 0) continue;
          var type = Ask(f, dev, kind[4], 2, 0); if (type == null || type[4] != 3) continue;
          var volt = Ask(f, dev, 0, 0, 0x1001); if (volt == null) continue; if (volt[4] == 0) return "sem-tensao";
          var r = Ask(f, dev, volt[4], 0, 0); if (r == null) continue;
          int dpi = Dpi(f, dev); return ((r[4] << 8) | r[5]) + "," + r[6] + (dpi > 0 ? "," + dpi : "");
        }
      }
    }
    return "sem-resposta";
  }
  static int Dpi(FileStream f, byte dev) {
    var at = Ask(f, dev, 0, 0, 0x2201); if (at == null || at[4] == 0) return 0;
    var r = Ask(f, dev, at[4], 2, 0); return r == null ? 0 : (r[5] << 8) | r[6];
  }
  // Só pergunta se o mouse andou desde a última vez: perguntar sem parar não o deixaria dormir
  public static string Live(string path) {
    P p; if (GetCursorPos(out p)) { if (started && p.x == before.x && p.y == before.y) return "parado"; before = p; started = true; }
    using (var h = CreateFile(path, 0xC0000000, 3, IntPtr.Zero, 3, 0x40000000, IntPtr.Zero)) {
      if (h.IsInvalid) return "sem-acesso";
      using (var f = new FileStream(h, FileAccess.ReadWrite, 1, true)) for (byte dev = 1; dev <= 2; dev++) { int d = Dpi(f, dev); if (d > 0) return d.ToString(); }
    }
    return "sem-resposta";
  }
}`;
const FIND = `$d=@(Get-PnpDevice -PresentOnly -Class HIDClass -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -match 'VID_046D&PID_C5[0-9A-F]{2}&MI_02&COL02' } | ForEach-Object { '\\\\?\\'+($_.InstanceId -replace '\\\\','#')+'#{4d1e55b2-f16f-11cf-88cb-001111000030}' });
if ($d.Count) { Add-Type -TypeDefinition '${CODE}' }`;
const SCRIPT = `${FIND}
if (!$d.Count) { 'sem-receptor' } else { $s='sem-resposta'; foreach ($x in $d) { $s=[JarvisMouse]::Read($x); if ($s -match ',') { break } }; $s }`;
const LOOP = `${FIND}
while ($null -ne ($l=[Console]::In.ReadLine())) { $r='sem-receptor'; try { foreach ($x in $d) { $r=[JarvisMouse]::Live($x); if ($r -match '^\\d') { break } } } catch { $r='-' }; [Console]::Out.WriteLine($r); [Console]::Out.Flush() }`;

const CURVE = [[4186, 100], [4067, 90], [3989, 80], [3922, 70], [3859, 60], [3811, 50], [3778, 40], [3751, 30], [3717, 20], [3671, 10], [3646, 5], [3579, 2], [3500, 0]];
/** @param {number} mv @returns {number} porcentagem estimada */
export function percentOf(mv) {
  const i = CURVE.findIndex(([v]) => mv >= v);
  if (i === 0) return 100;
  if (i < 0) return 0;
  const [[top, high], [low, base]] = [CURVE[i - 1], CURVE[i]];
  return Math.round(base + ((mv - low) / (top - low)) * (high - base));
}

const TTL_MS = 5 * 60 * 1000;
const RETRY_MS = 30 * 1000; // dormindo: ele acorda no primeiro movimento
let cache = { at: 0, now: null };
let live = null; // o DPI de agora
const file = () => dataPath('mouse.json');
/** A última leitura de verdade, para mostrar quando ele dorme. Vale também entre o terminal e o painel. */
const lastRead = () => { try { const l = JSON.parse(fs.readFileSync(file(), 'utf-8')); return Number.isInteger(l.carga) && Number.isFinite(l.em) ? l : null; } catch { return null; } };
const keep = (l) => { try { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(l), 'utf-8'); } catch { /* só perde a lembrança */ } };
const validDpi = (n) => (Number.isInteger(n) && n >= 50 && n <= 50000 ? n : null);
export const forgetMouse = () => { cache = { at: 0, now: null }; live = null; fs.rmSync(file(), { force: true }); };

/**
 * @returns {Promise<{ estado: 'ok'|'carregando'|'sem-receptor'|'sem-resposta'|'sem-tensao'|'sem-acesso', carga?: number, dpi?: number, ultima?: { carga: number, em: number } }>}
 *   Carregando, a tensão sobe e a conta não vale: não há `carga`.
 */
export async function mouseBattery({ now = Date.now(), run = powershell, windows = process.platform === 'win32' } = {}) {
  if (!windows) return { estado: 'sem-receptor' };
  const withDpi = (r) => (live && /^(ok|carregando)$/.test(r.estado) ? { ...r, dpi: live } : r);
  if (cache.now && now - cache.at < (cache.now.estado === 'sem-resposta' ? RETRY_MS : TTL_MS)) return withDpi(cache.now);
  const out = await run(SCRIPT, {}, 15000);
  const [mv, flags, dpi] = out.split(',').map(Number);
  let read;
  if (/^\d+,\d+(,\d+)?$/.test(out) && mv > 2500 && mv < 5000) {
    read = flags & 0x80 ? { estado: 'carregando' } : { estado: 'ok', carga: percentOf(mv) };
    live = validDpi(dpi) ?? live;
    if (read.carga !== undefined) keep({ carga: read.carga, em: now });
  } else read = { estado: /^sem-[a-z]+$/.test(out) ? out : 'sem-resposta', ...(lastRead() ? { ultima: lastRead() } : {}) };
  cache = { at: now, now: read };
  return withDpi(read);
}

const open = () => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(LOOP, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
/**
 * Acompanha o DPI enquanto alguém olha o painel: um clique sem querer no botão aparece em
 * poucos segundos. O processo fecha sozinho quando `watched()` para de valer.
 */
export function createDpiWatch({ watched, changed, start = open, everyMs = 3000, windows = process.platform === 'win32' && !handsOff() }) {
  if (!windows) return { stop() {} };
  const ask = createLineProcess({ start, idleMs: 20000, answerMs: 15000 });
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || !watched()) return;
    busy = true;
    try {
      const dpi = validDpi(Number(await ask('dpi')));
      if (!dpi) return;
      const woke = cache.now?.estado === 'sem-resposta';
      if (woke) cache = { at: 0, now: null };
      if (dpi === live && !woke) return;
      live = dpi;
      changed(dpi);
    } finally { busy = false; }
  }, everyMs);
  return { stop() { clearInterval(timer); ask.stop(); } };
}

export const LOW = 20;
/** O limite do aviso: `mouseAviso` no voice.json. Zero desliga. */
export const lowLimit = (cfg = {}) => (Number.isInteger(cfg.mouseAviso) && cfg.mouseAviso >= 0 && cfg.mouseAviso <= 90 ? cfg.mouseAviso : LOW);

const clock = (ms) => `${new Date(ms).toDateString() === new Date().toDateString() ? 'Às' : `Em ${new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}, às`} ${new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
/** Linha do cartão "Hoje". @returns {{ nivel: string, id: string, titulo: string, detalhe: string }|null} null: não há mouse que responda */
export function mouseItem(read, limit = LOW) {
  if (read.estado === 'ok') {
    const low = read.carga <= limit;
    return { nivel: low ? 'atencao' : 'ok', id: 'mouse', titulo: read.dpi ? `Mouse em ${read.dpi} DPI, com cerca de ${read.carga}%` : `Mouse com cerca de ${read.carga}%`, detalhe: low ? 'Coloque para carregar' : 'Estimado pela tensão da bateria' };
  }
  if (read.estado === 'carregando') return { nivel: 'ok', id: 'mouse', titulo: read.dpi ? `Mouse em ${read.dpi} DPI, carregando` : 'Mouse carregando', detalhe: 'A porcentagem volta quando ele sair do cabo' };
  if (read.estado === 'sem-receptor') return null;
  const why = { 'sem-tensao': 'Este modelo não informa a tensão da bateria', 'sem-acesso': 'O Windows não deixou falar com o receptor' }[read.estado] ?? 'Ele pode estar dormindo ou desligado';
  return { nivel: 'info', id: 'mouse', titulo: 'Mouse sem leitura agora', detalhe: read.ultima ? `${why}. ${clock(read.ultima.em)}, cerca de ${read.ultima.carga}%` : why };
}
export function mouseSaid(read) {
  const m = mouseItem(read, 0);
  return m ? `${m.titulo.replace('%', ' por cento')}. ${m.detalhe}.` : 'Não achei um mouse sem fio que informe a bateria. Eu só leio os da Logitech com receptor.';
}

/** Avisa uma vez por descarga; volta a valer depois de carregar. @returns {() => Promise<string|null>} */
export function createMouseWatcher({ read = mouseBattery, limit = () => LOW } = {}) {
  let told = false;
  return async () => {
    const max = limit();
    if (!max) return null;
    const { estado, carga } = await read();
    if (estado === 'carregando' || carga > max + 10) told = false;
    if (estado !== 'ok' || carga > max || told) return null;
    told = true;
    return `O mouse está com cerca de ${carga}%. Coloque para carregar.`;
  };
}
