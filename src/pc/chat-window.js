import { powershell } from './apps.js';

/**
 * Mexe nas janelas do WhatsApp e do Discord como a pessoa faria. Só lê nomes de
 * conversas e de botões, nunca mensagens. Antes de cada tecla confere se a
 * janela certa está na frente, e antes de escrever, se a conversa é a pedida.
 *
 * O leitor de tela do .NET não enxerga dentro desses programas; por isso a
 * interface COM atual, declarada aqui na ordem do UIAutomationClient.h.
 */
const CODE = `
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Text.RegularExpressions; using System.Threading;
namespace JarvisConversa {
[ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface ICond { }
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int l, t, r, b; }
[ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IEl {
  void SetFocus(); void GetRuntimeId(out IntPtr a); void FindFirst(int s, ICond c, out IEl e); void FindAll(int s, ICond c, out IArr a);
  void B1(); void B2(); void B3(); void GetProp(int id, [MarshalAs(UnmanagedType.Struct)] out object v); void P1(); void P2(); void P3(); void P4(); void P5();
  void GetPattern(int id, [MarshalAs(UnmanagedType.IUnknown)] out object p); }
[ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IArr { void Length(out int n); void Get(int i, out IEl e); }
[ComImport, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IUia {
  void C1(); void C2(); void GetRoot(out IEl e); void FromHandle(IntPtr h, out IEl e); void M5(); void M6(); void M7(); void M8(); void M9(); void M10(); void M11(); void M12(); void M13(); void M14(); void M15(); void M16(); void M17(); void M18(); void M19(); void M20();
  void PropCond(int id, [MarshalAs(UnmanagedType.Struct)] object v, out ICond c); }
[ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IInvoke { void Invoke(); }
[ComImport, Guid("828055ad-355b-4435-86d5-3b51c14a9b1b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface ILegacy { void Select(int f); void DoDefaultAction(); }
[ComImport, Guid("ff48dba4-60ef-4201-aa87-54103eef594e")] public class Uia { }
[StructLayout(LayoutKind.Sequential)] public struct KEY { public ushort vk, scan; public uint flags, time; public IntPtr extra; public int p1, p2; }
[StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public KEY k; }
public class Item { public IEl e; public string nome; public RECT r; }
public static class C {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);
  static IUia uia; public static IntPtr win;
  public static string Title() { var s = new StringBuilder(300); GetWindowText(win, s, 300); return s.ToString(); }
  public static bool Find(string process, string cls) {
    win = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (!IsWindowVisible(h)) return true; var s = new StringBuilder(99); GetClassName(h, s, 99); var t = new StringBuilder(9); GetWindowText(h, t, 9); if (s.ToString() != cls || t.Length == 0) return true;
      try { if (System.Diagnostics.Process.GetProcessById((int)p).ProcessName == process) { win = h; return false; } } catch { } return true; }, IntPtr.Zero);
    return win != IntPtr.Zero;
  }
  static INPUT K(ushort vk, ushort scan, uint f) { var i = new INPUT(); i.type = 1; i.k.vk = vk; i.k.scan = scan; i.k.flags = f; return i; }
  static void Send(params INPUT[] i) { if (!Ours()) throw new Exception("foco"); SendInput((uint)i.Length, i, Marshal.SizeOf(typeof(INPUT))); }
  // A página do WhatsApp roda em um processo filho, e o foco do teclado vai para a janela dele
  static HashSet<uint> kids = new HashSet<uint>();
  public static uint Pid() { uint p; GetWindowThreadProcessId(win, out p); return p; }
  public static void Kid(uint p) { kids.Add(p); }
  static bool Ours() { var h = GetForegroundWindow(); if (h == win) return true; uint p; GetWindowThreadProcessId(h, out p); return kids.Contains(p); }
  public static bool Front() {
    if (IsIconic(win)) ShowWindow(win, 9);
    for (int n = 0; n < 12 && !Ours(); n++) {
      var alt = new INPUT[] { K(0x12, 0, 0), K(0x12, 0, 2) }; SendInput(2, alt, Marshal.SizeOf(typeof(INPUT))); // o Windows só deixa trocar a janela depois de uma tecla
      SetForegroundWindow(win); Thread.Sleep(150);
    }
    return Ours();
  }
  public static void Key(ushort vk) { Send(K(vk, 0, 0), K(vk, 0, 2)); Thread.Sleep(40); }
  public static void Ctrl(ushort vk) { Send(K(0x11, 0, 0), K(vk, 0, 0), K(vk, 0, 2), K(0x11, 0, 2)); Thread.Sleep(80); }
  public static void Type(string t) { foreach (char c in t) { if (c == '\\n') Send(K(0x10, 0, 0), K(0x0D, 0, 0), K(0x0D, 0, 2), K(0x10, 0, 2)); else Send(K(0, c, 4), K(0, c, 6)); Thread.Sleep(6); } }
  public static List<Item> All(int type) {
    if (uia == null) uia = (IUia)new Uia();
    IEl root, page; uia.FromHandle(win, out root); ICond c; uia.PropCond(30003, 50030, out c); root.FindFirst(4, c, out page); if (page != null) root = page; // a janela repete a página dezenas de vezes
     uia.PropCond(30003, 50000 + type, out c); IArr a; root.FindAll(4, c, out a); int n; a.Length(out n);
    var list = new List<Item>(); var seen = new HashSet<string>();
    for (int i = 0; i < n; i++) { try { IEl e; a.Get(i, out e); object v; e.GetProp(30005, out v); var name = v as string; if (string.IsNullOrWhiteSpace(name)) continue; object b; e.GetProp(30001, out b); var q = b as double[]; var r = new RECT(); if (q != null && q.Length == 4) { r.l = (int)q[0]; r.t = (int)q[1]; r.r = (int)(q[0] + q[2]); r.b = (int)(q[1] + q[3]); } name = Regex.Replace(name, "[\\u200e\\u200f\\u202a-\\u202e\\\\s]+", " ").Trim(); if (seen.Add(name + r.l + "," + r.t)) list.Add(new Item { e = e, nome = name, r = r }); } catch { } }
    return list;
  }
  public static Item First(int type, string pattern, int minLeft) { foreach (var i in All(type)) if (i.r.r > i.r.l && i.r.l >= minLeft && Regex.IsMatch(i.nome, pattern, RegexOptions.IgnoreCase)) return i; return null; }
  public static Item Wait(int type, string pattern, int minLeft, int ms) { var end = DateTime.Now.AddMilliseconds(ms); do { var i = First(type, pattern, minLeft); if (i != null) return i; Thread.Sleep(300); } while (DateTime.Now < end); return null; }
  public static void Focus(Item i) { i.e.SetFocus(); }
  public static bool Press(Item i) {
    object p; try { i.e.GetPattern(10000, out p); if (p != null) { ((IInvoke)p).Invoke(); return true; } } catch { }
    try { i.e.GetPattern(10018, out p); if (p != null) { ((ILegacy)p).DoDefaultAction(); return true; } } catch { }
    return false;
  }
} }
'@;
$o=ConvertFrom-Json $env:JARVIS_CONVERSA; $c=[JarvisConversa.C];
function Sair($estado,$mais) { $r=@{ estado=$estado }; if ($mais) { $r+=$mais }; ConvertTo-Json -Compress -Depth 4 $r; exit }
function Simples($s) { (($s.Normalize('FormD') -replace '\\p{M}','').ToLower() -replace '[^a-z0-9]+',' ').Trim() }
`;

const WHATSAPP = `${CODE}
try {
if (!$c::Find('WhatsApp.Root','WinUIDesktopWin32WindowClass')) {
  $app=Get-StartApps | Where-Object { $_.AppID -like '5319275A.WhatsAppDesktop_*' } | Select-Object -First 1; if (!$app) { Sair 'sem-programa' }
  Start-Process "shell:AppsFolder\\$($app.AppID)"; for ($i=0; $i -lt 40 -and !$c::Find('WhatsApp.Root','WinUIDesktopWin32WindowClass'); $i++) { Start-Sleep -Milliseconds 500 }
  if ($c::win -eq [IntPtr]::Zero) { Sair 'nao-abriu' }
}
Get-CimInstance Win32_Process -Filter "ParentProcessId=$($c::Pid()) AND Name='msedgewebview2.exe'" | ForEach-Object { $c::Kid($_.ProcessId) }
if (!$c::Front()) { Sair 'foco' }
$busca=$c::Wait(4,'^(Pesquisar|Search|Buscar)',-99999,20000); if (!$busca) { Sair 'sem-login' }
$c::Focus($busca); Start-Sleep -Milliseconds 150; $c::Ctrl(0x41); $c::Type($o.nome); Start-Sleep -Milliseconds 1300;
$quer=Simples $o.nome; $achados=@($c::All(26) | Where-Object { $_.r.r -gt $_.r.l -and $_.nome.Length -le 80 -and (" $(Simples $_.nome) ").Contains(" $quer") });
if ($o.op -eq 'buscar') {
  $nomes=@($achados | ForEach-Object { $_.nome } | Select-Object -Unique -First 6); $c::Focus($busca); $c::Key(0x1B); Sair 'ok' @{ nomes=$nomes }
}
$alvo=$achados | Where-Object { $_.nome -ceq $o.nome } | Select-Object -First 1; if (!$alvo) { $c::Focus($busca); $c::Key(0x1B); Sair 'sumiu' }
if (!$c::Press($alvo)) { Sair 'nao-clicou' }
$campo=$c::Wait(4,'^(Digite|Escreva|Mensagem|Type|Message)',-99999,6000); if (!$campo) { Sair 'sem-campo' }
$certo=$false; for ($i=0; $i -lt 10 -and !$certo; $i++) {
  $campo=$c::First(4,'^(Digite|Escreva|Mensagem|Type|Message)',-99999);
  if ($campo) { $certo=(Simples $campo.nome).EndsWith(' ' + (Simples $o.nome)) -or [bool]($c::All(26) + $c::All(0) + $c::All(20) | Where-Object { $_.nome -ceq $o.nome -and $_.r.l -ge ($campo.r.l - 160) -and $_.r.b -lt $campo.r.t } | Select-Object -First 1) }
  if (!$certo) { Start-Sleep -Milliseconds 300 }
}
if (!$certo) { Sair 'outra-conversa' }
if ($o.op -eq 'abrir') { Sair 'ok' }
if ($o.op -eq 'enviar') { $c::Focus($campo); Start-Sleep -Milliseconds 200; $c::Ctrl(0x41); $c::Type($o.texto); Start-Sleep -Milliseconds 250; if (!$o.ensaio) { $c::Key(0x0D) }; Sair 'ok' }
if ($o.op -eq 'ligar') {
  $tipo= if ($o.video) { 'v[ií]deo|video' } else { 'voz|voice|[áa]udio' }; $esq=$campo.r.l - 160;
  $botao=$c::First(0,"(liga|chama|call|inici).*($tipo)|^($tipo)",$esq);
  if ($botao -and $botao.nome -match 'mensagem de voz|voice message|gravar') { $botao=$null }
  if (!$botao) { $menu=$c::First(0,'^(ligar|chamar|chamada|liga[çc][ãa]o|call)',$esq); if ($menu) { [void]$c::Press($menu); $botao=$c::Wait(11,$tipo,-99999,2500); if (!$botao) { $botao=$c::First(0,"^($tipo)|($tipo)$",$esq) } } }
  if (!$botao) { Sair 'sem-botao' }
  if ($o.ensaio) { Sair 'ok' @{ botao=$botao.nome } }
  if ($c::Press($botao)) { Sair 'ok' } else { Sair 'nao-clicou' }
}
} catch { Sair $(if ("$_" -match 'foco') { 'foco' } else { 'erro' }) }`;

/** O Discord não mostra os botões, mas o título da janela diz com quem é a conversa. */
const DISCORD = `${CODE}
try {
if (!$c::Find('Discord','Chrome_WidgetWin_1')) {
  $app=Get-StartApps | Where-Object { $_.AppID -like 'com.squirrel.Discord*' } | Select-Object -First 1; if (!$app) { Sair 'sem-programa' }
  Start-Process "shell:AppsFolder\\$($app.AppID)"; for ($i=0; $i -lt 60; $i++) { Start-Sleep -Milliseconds 500; if ($c::Find('Discord','Chrome_WidgetWin_1') -and $c::Title() -match ' - Discord$') { Start-Sleep -Seconds 2; break } }
  if ($c::win -eq [IntPtr]::Zero) { Sair 'nao-abriu' }
}
if (!$c::Front()) { Sair 'foco' }
if ($o.op -eq 'ajustes') { $c::Key(0x1B); $c::Ctrl(0xBC); Sair 'ok' }
if ($o.op -eq 'buscar' -or $o.op -eq 'abrir') {
  $c::Ctrl(0x4B); Start-Sleep -Milliseconds 500; $c::Ctrl(0x41); $c::Type('@' + $o.nome); Start-Sleep -Milliseconds 1200; $c::Key(0x0D); Start-Sleep -Milliseconds 900;
}
$t=($c::Title() -replace '^\\(\\d+\\) ','') -replace ' - Discord$','';
$t=$t -replace '^[•\\s]+','';
if ($o.op -eq 'buscar' -or $o.op -eq 'abrir') { if ($t -notmatch '^@') { $c::Key(0x1B); Sair 'nao-achou' }; Sair 'ok' @{ nomes=@($t.Substring(1)) } }
if ($t -cne ('@' + $o.nome)) { Sair 'outra-conversa' }
if ($o.op -eq 'enviar') { $c::Key(0x1B); $c::Ctrl(0x41); $c::Type($o.texto); Start-Sleep -Milliseconds 250; if (!$o.ensaio) { $c::Key(0x0D) }; Sair 'ok' }
if ($o.op -eq 'ligar') { if ($o.ensaio) { Sair 'ok' }; $c::Ctrl(0xDE); Sair 'ok' }
} catch { Sair $(if ("$_" -match 'foco') { 'foco' } else { 'erro' }) }`;

/**
 * @param {'whatsapp'|'discord'} app
 * @param {{ op: 'buscar'|'abrir'|'enviar'|'ligar'|'ajustes', nome?: string, texto?: string, video?: boolean, ensaio?: boolean }} order
 *   `ensaio`: faz tudo menos o último passo, para testar sem enviar nem ligar
 * @returns {Promise<{ estado: string, nomes?: string[] }>}
 */
export async function driveChat(app, order, { run = powershell } = {}) {
  const out = await run(app === 'discord' ? DISCORD : WHATSAPP, { JARVIS_CONVERSA: JSON.stringify(order) }, 60000);
  const data = JSON.parse(String(out).trim().split(/\r?\n/).at(-1) || '{"estado":"erro"}');
  return { ...data, ...(data.nomes ? { nomes: [data.nomes].flat() } : {}) };
}
