import { powershell } from './apps.js';
import { FILL_CODE, PANEL_TITLE } from './window-list.js';

/**
 * Mexe nas janelas do WhatsApp e do Discord como a pessoa faria. Buscar e enviar
 * rodam em segundo plano (`quieto`): a janela não vem para a frente, e nem
 * o teclado nem o mouse da pessoa são usados, nem quando algo falha: quem está
 * jogando não pode ser interrompido. Só lê nomes de
 * conversas e de botões, nunca mensagens. Antes de cada tecla confere se a
 * janela certa está na frente, e antes de escrever, se a conversa é a pedida.
 *
 * O leitor de tela do .NET não enxerga dentro desses programas; por isso a
 * interface COM atual, declarada aqui na ordem do UIAutomationClient.h.
 */
export const CODE = `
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
[ComImport, Guid("a94cd8b1-0844-4cd6-9d2d-640537ab39e9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IVal { void SetValue([MarshalAs(UnmanagedType.BStr)] string s); }
[ComImport, Guid("ff48dba4-60ef-4201-aa87-54103eef594e")] public class Uia { }
[StructLayout(LayoutKind.Sequential)] public struct KEY { public ushort vk, scan; public uint flags, time; public IntPtr extra; public int p1, p2; }
[StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public KEY k; }
[StructLayout(LayoutKind.Sequential)] public struct POINT { public int x, y; }
[StructLayout(LayoutKind.Sequential)] public struct PLACE { public int size, flags, show; public POINT min, max; public RECT normal; }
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
  // ── Modo quieto: tudo por mensagem direta à janela, sem trazê-la para a frente nem mexer no teclado e no mouse da pessoa
  [DllImport("user32.dll", EntryPoint="PostMessageW", CharSet=CharSet.Unicode)] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int g, uint f);
  [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h, ref PLACE p);
  [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr h, ref PLACE p);
  public static bool quieto; static IntPtr input, before; static PLACE saved; static bool moved, hid; static IntPtr mine; static RECT mineAt;
  static string Class(IntPtr h) { var s = new StringBuilder(99); GetClassName(h, s, 99); return s.ToString(); }
  static List<IntPtr> Pages() { var r = new List<IntPtr>(); EnumWindows((h, l) => { if (Class(h).StartsWith("Chrome_WidgetWin_")) r.Add(h); return true; }, IntPtr.Zero); return r; }
  static bool Hush() {
    if (moved) return true; before = GetForegroundWindow();
    if (IsIconic(win)) Away(); // no fim volta a ficar minimizada no mesmo lugar
    return true;
  }
  /** Fechado pela pessoa, o programa continua vivo com a janela escondida: usa essa, fora da tela, sem abrir nada. */
  public static bool Hidden(string process, string cls) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { if (IsWindowVisible(h) || Class(h) != cls) return true; uint p; GetWindowThreadProcessId(h, out p); var t = new StringBuilder(9); GetWindowText(h, t, 9); if (t.Length == 0) return true; try { if (System.Diagnostics.Process.GetProcessById((int)p).ProcessName == process) { found = h; return false; } } catch { } return true; }, IntPtr.Zero);
    if (found == IntPtr.Zero) return false;
    win = found; before = GetForegroundWindow(); Away(); hid = true; return true;
  }
  /** Mostra a janela fora da tela e atrás das outras, guardando onde ela ficava. */
  static void Away() {
    saved = new PLACE(); saved.size = Marshal.SizeOf(typeof(PLACE)); GetWindowPlacement(win, ref saved); var p = saved; p.show = 4; p.flags = 0;
    int w = Math.Max(1000, saved.normal.r - saved.normal.l), g = Math.Max(700, saved.normal.b - saved.normal.t); p.normal = new RECT { l = -32000, t = 0, r = -32000 + w, b = g };
    SetWindowPlacement(win, ref p); SetWindowPos(win, new IntPtr(1), 0, 0, 0, 0, 0x13); moved = true; Thread.Sleep(700);
  }
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  /** O Windows recusa a troca de quem não está na frente; ligado à fila de quem está, aceita. */
  static void Give(IntPtr h) { uint p; uint a = GetWindowThreadProcessId(GetForegroundWindow(), out p), me = GetCurrentThreadId(); AttachThreadInput(me, a, true); SetForegroundWindow(h); AttachThreadInput(me, a, false); }
  static IntPtr Input() {
    if (input == IntPtr.Zero) { input = win; foreach (var h in Pages()) { uint p; GetWindowThreadProcessId(h, out p); if (kids.Contains(p) && IsWindowVisible(h)) input = h; } }
    PostMessage(input, 7, IntPtr.Zero, IntPtr.Zero); return input; // sem "você tem o cursor", a página ignora as letras
  }
  static void Post(INPUT[] all) { var h = Input(); foreach (var i in all) {
    if ((i.k.flags & 4) != 0) { if ((i.k.flags & 2) == 0) PostMessage(h, 0x102, new IntPtr(i.k.scan), new IntPtr(1)); }
    else if ((i.k.flags & 2) == 0) PostMessage(h, 0x100, new IntPtr(i.k.vk), new IntPtr(1)); else PostMessage(h, 0x101, new IntPtr(i.k.vk), new IntPtr(unchecked((int)0xC0000001))); } }
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
  /** Clique por mensagem, para menu que ignora o Invoke. Não usa o mouse da pessoa. */
  public static void Tap(Item i) {
    var h = Input(); var p = new POINT { x = (i.r.l + i.r.r) / 2, y = (i.r.t + i.r.b) / 2 }; ScreenToClient(h, ref p); var at = new IntPtr((p.y << 16) | (p.x & 0xFFFF));
    PostMessage(h, 0x200, IntPtr.Zero, at); Thread.Sleep(80); PostMessage(h, 0x201, new IntPtr(1), at); Thread.Sleep(50); PostMessage(h, 0x202, IntPtr.Zero, at);
  }
  /** Botão direito por mensagem, para o menu da mensagem. Não usa o mouse da pessoa. */
  public static void Menu(int x, int y) {
    var h = Input(); var p = new POINT { x = x, y = y }; ScreenToClient(h, ref p); var at = new IntPtr((p.y << 16) | (p.x & 0xFFFF));
    PostMessage(h, 0x200, IntPtr.Zero, at); Thread.Sleep(80); PostMessage(h, 0x204, new IntPtr(2), at); Thread.Sleep(50); PostMessage(h, 0x205, IntPtr.Zero, at);
  }
  public static string SetVal(Item i, string t) { object p; try { i.e.GetPattern(10002, out p); if (p == null) return ""; ((IVal)p).SetValue(t); return "ok"; } catch { return ""; } }
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
  [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint c, byte a, uint f);
  static int style;
  /** O navegador não desenha página coberta ou fora da tela. Esta fica por cima, mas transparente, e o mouse passa por ela. */
  static void Ghost(IntPtr h) { style = GetWindowLong(h, -20); SetWindowLong(h, -20, style | 0x80000 | 0x20 | 0x8000000); SetLayeredWindowAttributes(h, 0, 1, 2); SetWindowPos(h, new IntPtr(-1), 0, 0, 1200, 900, 0x10); }
  static void Solid(IntPtr h) { SetWindowLong(h, -20, style); SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x13); }
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  /** Fecha a janela que abrimos. Se a página ainda está salvando, o navegador pergunta "Sair do site?": responde Cancelar, espera e tenta de novo. */
  static void Shut() {
    for (int n = 0; n < 6; n++) {
      PostMessage(mine, 0x10, IntPtr.Zero, IntPtr.Zero); var ask = IntPtr.Zero;
      for (int i = 0; i < 24 && ask == IntPtr.Zero; i++) { Thread.Sleep(50); if (!IsWindow(mine)) return; foreach (var h in Pages()) if (IsWindowVisible(h) && GetWindow(h, 4) == mine) ask = h; }
      if (ask != IntPtr.Zero) { PostMessage(ask, 0x10, IntPtr.Zero, IntPtr.Zero); Thread.Sleep(1500); }
    }
    ShowWindow(mine, 7); // não fechou: melhor à vista, minimizada, do que escondida para sempre
  }
  /** Deixa tudo como estava. */
  public static void Done() {
    if (input != IntPtr.Zero && GetForegroundWindow() != win) PostMessage(input, 8, IntPtr.Zero, IntPtr.Zero);
    if (moved) { if (!hid && (saved.flags & 2) != 0) { saved.show = 2; SetWindowPlacement(win, ref saved); if (GetForegroundWindow() == win) Give(before); } // minimizada, mas inteira ao voltar
      saved.show = hid ? 0 : 7; SetWindowPlacement(win, ref saved); if (hid) ShowWindow(win, 0); moved = hid = false; }
    if (mine != IntPtr.Zero) { ShowWindow(mine, 0); Solid(mine); SetWindowPos(mine, IntPtr.Zero, mineAt.l, mineAt.t, mineAt.r - mineAt.l, mineAt.b - mineAt.t, 0x14); Shut(); mine = IntPtr.Zero; }
  }
  /** Mostra a janela que era só nossa, para a pessoa terminar o que não deu. */
  public static void Reveal() { if (mine != IntPtr.Zero) { Solid(mine); SetWindowPos(mine, IntPtr.Zero, 80, 60, 1200, 850, 0x10); } mine = IntPtr.Zero; }
  /** Abre um programa ou página sem tomar a frente: a janela nova vai na hora para fora da tela. */
  public static bool Launch(string file, string args, string process, string cls, bool keep) {
    var fg = GetForegroundWindow(); var old = new HashSet<IntPtr>(); EachOf(process, cls, h => old.Add(h));
    var clock = System.Diagnostics.Stopwatch.StartNew(); System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(file, args) { UseShellExecute = true, WindowStyle = keep ? System.Diagnostics.ProcessWindowStyle.Minimized : System.Diagnostics.ProcessWindowStyle.Normal }); long seen = -1; win = IntPtr.Zero;
    while (clock.ElapsedMilliseconds < 30000 && (seen < 0 || clock.ElapsedMilliseconds < seen + 1500)) {
      if (seen < 0) EachOf(process, cls, h => { if (old.Contains(h) || win != IntPtr.Zero) return; win = h; GetWindowRect(h, out mineAt); if (!keep) Ghost(h); seen = clock.ElapsedMilliseconds; });
      if (seen >= 0 && GetForegroundWindow() == win) Give(fg);
      if (seen >= 0 && keep) { RECT r; GetWindowRect(win, out r); if (r.l > -20000) SetWindowPos(win, new IntPtr(1), -32000, 0, 1200, 900, 0x10); }
      Thread.Sleep(4);
    }
    if (win == IntPtr.Zero) return false;
    if (keep) { saved = new PLACE(); saved.size = Marshal.SizeOf(typeof(PLACE)); GetWindowPlacement(win, ref saved); saved.normal = mineAt; moved = true; } else mine = win;
    return true;
  }
  static void EachOf(string process, string cls, Action<IntPtr> f) { EnumWindows((h, l) => { if (!IsWindowVisible(h) || Class(h) != cls) return true; var t = new StringBuilder(9); GetWindowText(h, t, 9); if (t.Length == 0) return true; uint p; GetWindowThreadProcessId(h, out p); try { if (System.Diagnostics.Process.GetProcessById((int)p).ProcessName == process) f(h); } catch { } return true; }, IntPtr.Zero); }
  /** Depois de uma ação à vista, devolve a frente para o que a pessoa estava fazendo. */
  public static void Return() { if (before != IntPtr.Zero && before != win) { var alt = new INPUT[] { K(0x12, 0, 0), K(0x12, 0, 2) }; for (int k = 0; k < 6 && GetForegroundWindow() != before; k++) { SendInput(2, alt, Marshal.SizeOf(typeof(INPUT))); SetForegroundWindow(before); Thread.Sleep(120); } } }
  static void Send(params INPUT[] i) { if (quieto) { Post(i); return; } if (!Ours()) throw new Exception("foco"); SendInput((uint)i.Length, i, Marshal.SizeOf(typeof(INPUT))); }
  // A página do WhatsApp roda em um processo filho, e o foco do teclado vai para a janela dele
  static HashSet<uint> kids = new HashSet<uint>();
  public static uint Pid() { uint p; GetWindowThreadProcessId(win, out p); return p; }
  public static void Kid(uint p) { kids.Add(p); }
  static bool Ours() { var h = GetForegroundWindow(); if (h == win) return true; uint p; GetWindowThreadProcessId(h, out p); return kids.Contains(p); }
  public static bool Front() {
    if (quieto) return Hush(); if (before == IntPtr.Zero) before = GetForegroundWindow();
    if (IsIconic(win)) ShowWindow(win, 9);
    for (int n = 0; n < 12 && !Ours(); n++) {
      var alt = new INPUT[] { K(0x12, 0, 0), K(0x12, 0, 2) }; SendInput(2, alt, Marshal.SizeOf(typeof(INPUT))); // o Windows só deixa trocar a janela depois de uma tecla
      SetForegroundWindow(win); Thread.Sleep(150);
    }
    return Ours();
  }
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  /** O que a pessoa vai ver ocupa a tela inteira, mesmo que estivesse dividida. */
${FILL_CODE}
  public static void Fill() { if (quieto) return; bool was = IsZoomed(win); Inteira(win); if (!was) Thread.Sleep(300); }
  /** Confere no fim: a página pode voltar ao tamanho antigo depois de abrir a conversa. */
  public static void Whole() { if (!quieto && Metade(win)) Inteira(win); }
  public static void Key(ushort vk) { Send(K(vk, 0, 0), K(vk, 0, 2)); Thread.Sleep(40); }
  public static void Ctrl(ushort vk) { if (quieto) throw new Exception("foco"); Send(K(0x11, 0, 0), K(vk, 0, 0), K(vk, 0, 2), K(0x11, 0, 2)); Thread.Sleep(80); }
  public static void Type(string t) { foreach (char c in t) { if (c == '\\n') Send(K(0x10, 0, 0), K(0x0D, 0, 0), K(0x0D, 0, 2), K(0x10, 0, 2)); else Send(K(0, c, 4), K(0, c, 6)); Thread.Sleep(6); } }
  /** Campo com texto dentro perde o nome, por isso os campos (4) entram mesmo sem ele. */
  public static List<Item> All(int type) {
    if (uia == null) uia = (IUia)new Uia();
    IEl root, page; uia.FromHandle(win, out root); ICond c; uia.PropCond(30003, 50030, out c); root.FindFirst(4, c, out page); if (page != null) root = page; // a janela repete a página dezenas de vezes
     uia.PropCond(30003, 50000 + type, out c); IArr a; root.FindAll(4, c, out a); int n; a.Length(out n);
    var list = new List<Item>(); var seen = new HashSet<string>();
    for (int i = 0; i < n; i++) { try { IEl e; a.Get(i, out e); object v; e.GetProp(30005, out v); var name = v as string; if (string.IsNullOrWhiteSpace(name)) { if (type != 4) continue; name = ""; } object b; e.GetProp(30001, out b); var q = b as double[]; var r = new RECT(); if (q != null && q.Length == 4) { r.l = (int)q[0]; r.t = (int)q[1]; r.r = (int)(q[0] + q[2]); r.b = (int)(q[1] + q[3]); } name = Regex.Replace(name, "[\\u200e\\u200f\\u202a-\\u202e\\\\s]+", " ").Trim(); if (seen.Add(name + r.l + "," + r.t)) list.Add(new Item { e = e, nome = name, r = r }); } catch { } }
    return list;
  }
  public static Item First(int type, string pattern, int minLeft) { foreach (var i in All(type)) if (i.r.r > i.r.l && i.r.l >= minLeft && Regex.IsMatch(i.nome, pattern, RegexOptions.IgnoreCase)) return i; return null; }
  public static Item Wait(int type, string pattern, int minLeft, int ms) { var end = DateTime.Now.AddMilliseconds(ms); do { var i = First(type, pattern, minLeft); if (i != null) return i; Thread.Sleep(300); } while (DateTime.Now < end); return null; }
  public static void Focus(Item i) { if (!quieto) i.e.SetFocus(); }
  public static string Value(Item i) { try { object v; i.e.GetProp(30045, out v); return Regex.Replace((v as string) ?? "", "[\\\\u200b-\\\\u200f\\\\ufeff\\\\s]+", " ").Trim(); } catch { return ""; } }
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  public static void Aware() { SetProcessDPIAware(); }
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint id, ref Guid g, [MarshalAs(UnmanagedType.IDispatch)] out object o);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint ms, out IntPtr r);
  /** Programas feitos com Chromium só mostram botões e campos depois que alguém pergunta por eles. */
  public static void Wake() { Wake(15); }
  public static void Wake(int times) {
    for (int n = 0; n < times; n++) {
      object o; IntPtr r; var g = new Guid("618736e0-3c3d-11cf-810c-00aa00389b71");
      AccessibleObjectFromWindow(win, 0xFFFFFFFC, ref g, out o); SendMessageTimeout(win, 0x3D, IntPtr.Zero, new IntPtr(1), 2, 500, out r);
      try { if (All(0).Count > 8) return; } catch { } Thread.Sleep(400);
    }
  }
  public static void Use(IntPtr h) { win = h; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  public static RECT Bounds() { RECT r; GetWindowRect(win, out r); return r; }
  public static void Alt(ushort vk) { Send(K(0x12, 0, 0), K(vk, 0, 0), K(vk, 0, 2), K(0x12, 0, 2)); }
  /** Rola no meio da janela e devolve o mouse. */
  public static void Wheel(int d) { if (!Ours()) throw new Exception("foco"); var b = Bounds(); POINT old; GetCursorPos(out old); SetCursorPos((b.l + b.r) / 2, (b.t + b.b) / 2); mouse_event(0x800, 0, 0, unchecked((uint)d), IntPtr.Zero); Thread.Sleep(80); SetCursorPos(old.x, old.y); }
  /** Só clica se o ponto for mesmo desta janela; devolve o mouse para onde estava. */
  public static bool Click(Item i) {
    if (quieto) return Press(i);
    return ClickAt((i.r.l + i.r.r) / 2, (i.r.t + i.r.b) / 2);
  }
  public static bool ClickAt(int x, int y) {
    if (!Ours()) return false; var p = new POINT { x = x, y = y };
    var top = GetAncestor(WindowFromPoint(p), 2); uint pid; GetWindowThreadProcessId(top, out pid);
    if (top != win && !kids.Contains(pid)) return false;
    POINT old; GetCursorPos(out old); SetCursorPos(p.x, p.y); mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero); Thread.Sleep(60); SetCursorPos(old.x, old.y); return true;
  }
  /** Emoji vira figura no campo e some do valor lido: não conta na conferência. */
  static string Words(string t) { return Regex.Replace(Regex.Replace(t, "[\\\\p{So}\\\\p{Cs}\\\\p{Sk}\\\\ufe0f\\\\u200d]+", " "), "\\\\s+", " ").Trim(); }
  public static bool Same(string a, string b) { return Words(a) == Words(b) && (a.Length > 0 || Words(b).Length == 0); }
  /** Escreve em um campo e confere que o texto entrou. */
  public static bool Fill(Item i, string text) {
    var want = Regex.Replace(text, "\\\\s+", " ").Trim();
    if (quieto) { // campo simples aceita o valor direto; o de conversa só aceita letras
      if (SetVal(i, text) == "ok") for (int k = 0; k < 4; k++) { if (Same(Value(i), want)) return true; Thread.Sleep(100); }
      Input(); Thread.Sleep(250); Type(want); for (int k = 0; k < 12; k++) { Thread.Sleep(150); if (Same(Value(i), want)) return true; } return false;
    }
    for (int n = 0; n < 2; n++) {
      Focus(i); if (n == 1 && !Click(i)) return false;
      Thread.Sleep(250); Ctrl(0x41); Type(text);
      for (int k = 0; k < 6; k++) { Thread.Sleep(150); if (Same(Value(i), want)) return true; }
    }
    return false;
  }
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int s);
  /** Jogo, vídeo ou apresentação em tela cheia. */
  public static bool Busy() { int s; var t = new StringBuilder(300); GetWindowText(GetForegroundWindow(), t, 300); return t.ToString() != "${PANEL_TITLE}" && SHQueryUserNotificationState(out s) == 0 && s >= 2 && s <= 4; }
  /** Diz à página que ela está em uso: sem isso, o programa abre a conversa e não marca como lida. */
  public static void Look() { var h = Input(); PostMessage(h, 6, new IntPtr(1), IntPtr.Zero); PostMessage(h, 7, IntPtr.Zero, IntPtr.Zero); }
  /** A linha da conversa mostra mensagem não lida? 1 sim, 0 não, -1 não está à vista. Só olha o aviso. */
  public static int Unread(string nome) { foreach (var j in Chats()) { if (j.nome != nome) continue; object v; try { j.e.GetProp(30005, out v); } catch { continue; } return Regex.IsMatch((v as string) ?? "", "n.o lidas?|unread", RegexOptions.IgnoreCase) ? 1 : 0; } return -1; }
  static int win0() { return Bounds().l; }
  /** Título de cada linha da lista: a célula com o começo do texto da linha, sem o horário no fim. */
  public static List<Item> Chats() {
    var all = All(29); var list = new List<Item>();
    // Abaixo do título "Mensagens" são recados encontrados pela busca, com o nome da conversa repetido
    int end = int.MaxValue; foreach (var h in All(20)) if (Regex.IsMatch(h.nome, "^(Mensagens|Messages)$") && h.r.l < 200 + win0() && h.r.t < end) end = h.r.t;
    // Escondida, a janela não termina a animação e a linha fica com a posição antiga: a ordem na lista também conta
    int cut = all.FindIndex(x => Regex.IsMatch(x.nome, "^(Mensagens|Messages)$") && x.r.l < 200 + win0()); var late = new HashSet<Item>(); if (cut >= 0) for (int k = cut; k < all.Count; k++) late.Add(all[k]);
    foreach (var i in all) foreach (var j in all) {
      // O título é a célula do alto da linha. Antes dele pode vir "Ver status", o tempo de uma foto…
      if (i == j || (j.r.t >= end && (cut < 0 || late.Contains(j))) || j.nome.IndexOf(i.nome) < 0 || i.r.l <= j.r.l || i.r.t < j.r.t || i.r.b > j.r.b || (j.r.b - j.r.t) < 1.5 * (i.r.b - i.r.t) || (i.r.t - j.r.t) > 0.35 * (j.r.b - j.r.t) || (i.r.r - i.r.l) < 0.4 * (j.r.r - j.r.l)) continue;
      var name = Regex.Replace(i.nome, " (\\\\d{1,2}:\\\\d{2}|\\\\d{1,2}/\\\\d{1,2}/\\\\d{2,4}|[Oo]ntem|[Hh]oje|[Aa]gora|(segunda|ter\u00e7a|quarta|quinta|sexta)-feira|s\u00e1bado|domingo)$", "");
      name = Regex.Replace(name, "^\\\\d+ (mensage(m|ns) n.o lidas?|unread messages?) ", ""); // aviso de não lidas vem antes do nome
      if (name.Length <= 80) list.Add(new Item { e = j.e, nome = name, r = i.r }); break;
    }
    return list;
  }
  /** A última mensagem da conversa, como aparece na lista, é esta? 1 sim, 0 não, -1 não deu para ver. */
  public static int Seen(string nome, string texto) {
    var w = Words(texto); if (w.Length > 40) { w = w.Substring(0, 40); int sp = w.LastIndexOf(' '); if (sp > 0) w = w.Substring(0, sp); } if (w.Length == 0) return -1; int found = -1;
    foreach (var j in Chats()) { if (j.nome != nome) continue; object v; try { j.e.GetProp(30005, out v); } catch { continue; }
      var s = Words(Regex.Replace((v as string) ?? "", "[\\u200e\\u200f\\u202a-\\u202e\\\\s]+", " ")); int at = s.IndexOf(nome); if (at >= 0) s = s.Substring(at + nome.Length); found = Regex.IsMatch(s, "(^|\\\\W)" + Regex.Escape(w) + "($|\\\\W)") ? 1 : 0; if (found == 1) return 1; }
    return found;
  }
  public static bool Press(Item i) {
    object p; try { i.e.GetPattern(10000, out p); if (p != null) { ((IInvoke)p).Invoke(); return true; } } catch { }
    try { i.e.GetPattern(10018, out p); if (p != null) { ((ILegacy)p).DoDefaultAction(); return true; } } catch { }
    return false;
  }
} }
'@;
$o=ConvertFrom-Json $env:JARVIS_CONVERSA; $c=[JarvisConversa.C]; $c::Aware();
function Sair($estado,$mais) { $r=@{ estado=$estado }; if ($mais) { $r+=$mais }; if ($c::quieto) { $c::Done() } elseif ($o.op -in 'enviar','imagem') { $c::Return() }; ConvertTo-Json -Compress -Depth 4 $r; exit }
function Simples($s) { (($s.Normalize('FormD') -replace '\\p{M}','').ToLower() -replace '[^a-z0-9]+',' ').Trim() }
`;

/** Cola a imagem pedida; quem chama já conferiu a conversa. */
const PASTE = `
$c::quieto=$o.op -in 'buscar','enviar','conferir','ver','reagir','conta' -or ($o.op -eq 'gravar' -and $o.ensaio);
if ($o.op -in 'imagem','gravar','abrir' -and !$c::quieto -and !$o.porCima -and $c::Busy()) { Sair 'tela-cheia' }
function Apaga($f) { if ($c::quieto) { for ($v=0; $v -lt 4 -and $c::Value($f); $v++) { 1..($c::Value($f).Length + 6) | ForEach-Object { $c::Key(8) }; Start-Sleep -Milliseconds 350 } } else { $c::Ctrl(0x41); $c::Key(0x2E) } }
function Abre($app,$proc,$classe) { $alvo="shell:AppsFolder\\$($app.AppID)"; if ($c::quieto) { [void]$c::Launch('explorer.exe',$alvo,$proc,$classe,$true) } else { Start-Process $alvo } }
function Cola($campo) { Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $img=[Drawing.Image]::FromFile($o.imagem); [Windows.Forms.Clipboard]::SetDataObject($img,$true); $img.Dispose(); $c::Focus($campo); Start-Sleep -Milliseconds 200; $c::Ctrl(0x56) }`;

const WHATSAPP = `${CODE}${PASTE}
try {
if (!$c::Find('WhatsApp.Root','WinUIDesktopWin32WindowClass') -and !($c::quieto -and $c::Hidden('WhatsApp.Root','WinUIDesktopWin32WindowClass'))) {
  $app=Get-StartApps | Where-Object { $_.AppID -like '5319275A.WhatsAppDesktop_*' } | Select-Object -First 1; if (!$app) { Sair 'sem-programa' }
  Abre $app 'WhatsApp.Root' 'WinUIDesktopWin32WindowClass'; for ($i=0; $i -lt 40 -and !$c::Find('WhatsApp.Root','WinUIDesktopWin32WindowClass'); $i++) { Start-Sleep -Milliseconds 500 }
  if ($c::win -eq [IntPtr]::Zero) { Sair 'nao-abriu' }
}
Get-CimInstance Win32_Process -Filter "ParentProcessId=$($c::Pid()) AND Name='msedgewebview2.exe'" | ForEach-Object { $c::Kid($_.ProcessId) }
if (!$c::Front()) { Sair 'foco' }; if ($o.op -in 'abrir','gravar','ligar') { $c::Fill() }
$busca=$null; for ($i=0; $i -lt 60 -and !$busca; $i++) { if ($i) { Start-Sleep -Milliseconds 300 }; $lista=$c::First(0,'^(Nova conversa|New chat)',-99999)
  if ($lista) { $busca=$c::All(4) | Where-Object { $_.r.r -gt $_.r.l -and $_.r.l -lt $lista.r.l -and $_.r.t -ge $lista.r.t } | Sort-Object { $_.r.t } | Select-Object -First 1 } }
if (!$busca) { Sair 'sem-login' }
function Limpa { if ($c::quieto) { [void]$c::SetVal($busca,''); return }; $c::Focus($busca); $c::Ctrl(0x41); $c::Key(0x2E); $c::Key(0x1B) }
function Campo { $c::All(4) | Where-Object { $_.r.r -gt $_.r.l -and $_.r.l -ge $busca.r.r } | Sort-Object { -$_.r.t } | Select-Object -First 1 }
# A conversa que já está na tela, se for a pedida e não houver outra com o mesmo nome à vista
function Aberta { $quer=Simples $o.nome; $f=Campo; if (!$quer -or !$f -or !(Simples $f.nome).EndsWith(' ' + $quer)) { return $null }
  $topo=@($c::All(0) + $c::All(20) + $c::All(26) | Where-Object { (Simples $_.nome) -eq $quer -and $_.r.l -ge $busca.r.r -and $_.r.b -lt $f.r.t } | ForEach-Object { $_.nome } | Select-Object -Unique)
  if ($topo.Count -eq 1 -and @($c::Chats() | Where-Object { $_.nome -ceq $topo[0] }).Count -le 1) { return $topo[0] } }
if ($o.op -eq 'conferir') { $v=$c::Seen($o.nome,$o.texto); Sair 'ok' @{ visto=($v -eq 1); achou=($v -ge 0) } }
$aberta=Aberta;
if ($o.op -eq 'buscar') {
  if ($aberta) { Sair 'ok' @{ nomes=@($aberta); aberta=$aberta; ocupado=$c::Busy() } }
  if ($o.lista) { $q=Simples $o.nome; $l=@($c::Chats() | Where-Object { (Simples $_.nome) -eq $q } | ForEach-Object { $_.nome }); if ($l.Count -eq 1) { Sair 'ok' @{ nomes=$l; ocupado=$c::Busy() } } }
  $nomes=@(); $dois=@(); foreach ($termo in $o.termos) { if (!$c::Fill($busca,$termo)) { Sair 'sem-busca' }; Start-Sleep -Milliseconds 1300; $l=@($c::Chats() | ForEach-Object { $_.nome }); $nomes+=$l; $dois+=@($l | Group-Object -CaseSensitive | Where-Object { $_.Count -gt 1 } | ForEach-Object { $_.Name }) }
  Limpa; Sair 'ok' @{ ocupado=$c::Busy(); nomes=@($nomes | Select-Object -Unique -First 80); repetidos=@($dois | Select-Object -Unique) }
}
$alvo=@(); $campo=$null; $digitou=$false; $antes=-1; if ($o.op -eq 'ver') { $antes=$c::Unread($o.nome) }
if ($aberta -ceq $o.nome) { $campo=Campo } # As conversas sobem e descem a toda hora: nunca vale a altura na lista, sempre a pesquisa pelo nome
if (!$campo) {
$digitou=$true; if (!$c::Fill($busca,$o.nome)) { Sair 'sem-busca' }; Start-Sleep -Milliseconds 1300
for ($i=0; $i -lt 6 -and $alvo.Count -ne 1; $i++) { if ($i) { Start-Sleep -Milliseconds 400 }; $alvo=@($c::Chats() | Where-Object { $_.nome -ceq $o.nome }) }; if (!$alvo) { Limpa; Sair 'sumiu' }
if ($alvo.Count -gt 1) { Limpa; Sair 'repetido' }
$alvo=$alvo[0]; if ($o.op -eq 'ver' -and $antes -lt 0) { $antes=$c::Unread($o.nome) }
}
function Certo { $f=Campo; if (!$f) { return $null }
  if ((Simples $f.nome) -match '( para| to| message) ' ) { if ((Simples $f.nome).EndsWith(' ' + (Simples $o.nome))) { return $f } else { return $null } }
  $topo=@($c::All(0) + $c::All(20) + $c::All(26) | Where-Object { $_.nome -ceq $o.nome -and $_.r.l -ge ($busca.r.r) -and $_.r.b -lt $f.r.t }); if ($topo) { return $f } }
# Escondida, a pesquisa deixa linhas com posição antiga, umas sobre as outras: ali o clique cairia em outra pessoa
function Sobreposta($a) { $m=($a.r.t+$a.r.b)/2; @($c::All(29) | Where-Object { $_.r.l -le $a.r.l -and ($_.r.b-$_.r.t) -gt 60 -and $_.r.t -le $m -and $_.r.b -ge $m }).Count -gt 1 }
# À vista, a lista ainda se mexe depois de a janela crescer ou de a pesquisa responder: só vale a linha parada no mesmo lugar em duas leituras
function Parada { $x=$null; for ($i=0; $i -lt 12; $i++) { $y=@($c::Chats() | Where-Object { $_.nome -ceq $o.nome }); if ($y.Count -gt 1 -and !$o.unico) { return $null }
    $y=$y | Where-Object { $_.r.b -le ($c::Bounds().b - 10) } | Select-Object -First 1; if ($x -and $y -and $x.r.t -eq $y.r.t -and $x.r.l -eq $y.r.l) { return $y }; $x=$y; Start-Sleep -Milliseconds 200 } }
# Coberta por outra janela, a página não se redesenha e a linha fica com a posição velha, em cima de outra conversa. Ali nunca se clica:
# pesquisa o nome e, se ele é o primeiro resultado, abre pelo teclado. Quem confere se é a pessoa certa é sempre o Certo
function Livre { $x=Parada; if ($x -and !(Sobreposta $x)) { return $x } }
function Pesquisa { $script:digitou=$true; [void]$c::SetVal($busca,''); Start-Sleep -Milliseconds 300; [void]$c::Fill($busca,$o.nome); Start-Sleep -Milliseconds 1300 }
function Primeira { $l=@($c::Chats() | Sort-Object { $_.r.t }); $l.Count -gt 0 -and $l[0].nome -ceq $o.nome -and @($l | Where-Object { $_.nome -ceq $o.nome }).Count -eq 1 }
$via='';
foreach ($jeito in $(if ($c::quieto) { 'teclado','clique','teclado','clique' } else { 0,1,1 })) {
  if ($campo) { break }
  if ($c::quieto) {
    if ($via -and $via -notlike 'nada*') { Pesquisa }
    if ($jeito -eq 'clique') { $alvo=Livre; if (!$alvo) { $via='nada-clique'; continue }; $via='clique'; $c::Tap($alvo) }
    else { if (!$digitou) { Pesquisa }; if (!(Primeira)) { $via='nada-teclado'; continue }; $via='teclado'; $c::Key(0x0D) }
  } else {
    $c::Whole(); $alvo=Parada; if (!$alvo) { if (!$digitou) { $digitou=$true; [void]$c::Fill($busca,$o.nome); Start-Sleep -Milliseconds 1300; $alvo=Parada }; if (!$alvo) { continue } }
    if ($jeito -eq 0) { [void]$c::Press($alvo) } elseif (!$c::Click($alvo)) { continue }
  }
  for ($i=0; $i -lt 8 -and !$campo; $i++) { Start-Sleep -Milliseconds 300; $campo=Certo }
}
if (!$campo) { if ($digitou) { Limpa }; Sair $(if (Campo) { 'outra-conversa' } else { 'sem-campo' }) @{ via=$via } }
if ($digitou) { Limpa }
$c::Whole()
# Reage à última mensagem recebida. Cada mensagem é um grupo "Fulano:"; as da pessoa têm a marca de enviada
if ($o.op -eq 'reagir') {
  $fim=$c::All(0) | Where-Object { $_.nome -match '^(Rolar|Ir|Scroll|Role).*(final|fim|baixo|recente|bottom)' -and $_.r.l -gt $busca.r.r } | Select-Object -First 1; if ($fim) { $c::Tap($fim); Start-Sleep -Milliseconds 900 }
  $marca='^(Enviada|Entregue|Lida|Reproduzida|Pendente|Sent|Delivered|Read|Played|Pending)$'; $dela=$null
  $g=@($c::All(26)); $minhas=@($g | Where-Object { $_.nome.Trim() -match $marca })
  foreach ($m in @($g | Where-Object { $_.nome -match ':\s*$' -and $_.r.l -ge $busca.r.r -and $_.r.b -le $campo.r.t -and ($_.r.r-$_.r.l) -gt 40 } | Sort-Object { -$_.r.b })) {
    $sua=@($minhas | Where-Object { $_.r.l -ge $m.r.l -and $_.r.r -le $m.r.r -and $_.r.t -ge $m.r.t -and $_.r.b -le $m.r.b+4 }).Count -gt 0
    if ($o.minha -eq $true -or !$sua) { $dela=$m; break } }
  if (!$dela) { Sair 'sem-mensagem' }
  function Reagiu { @($c::All(0) | Where-Object { $_.nome -match '^(Rea[çc]|reagiu|Reaction|Ver rea)|rea[çc]([ãa]o|[õo]es)|reagiu' -and $_.r.t -ge $dela.r.t-8 -and $_.r.t -le $dela.r.b+20 -and $_.r.l -ge $dela.r.l-20 -and $_.r.r -le $dela.r.r+20 }) }
  $havia=@(Reagiu); if (@($havia | Where-Object { $_.nome.Contains($o.emoji) }).Count) { Sair 'ja-reagiu' }
  $alto=[Math]::Max($dela.r.t, $busca.r.t); $c::Menu($dela.r.l + 24, [int](($alto + $dela.r.b) / 2)); $b=$null
  # Só o botão com o próprio emoji: no mesmo menu existe "Apagar"
  for ($i=0; $i -lt 10 -and !$b; $i++) { Start-Sleep -Milliseconds 250; $b=$c::All(0) | Where-Object { $_.nome -ceq $o.emoji -and $_.r.l -gt $busca.r.r -and $_.r.r -gt $_.r.l } | Select-Object -First 1 }
  if (!$b -or $o.ensaio) { $c::Key(0x1B); Sair $(if ($b) { 'ok' } else { 'sem-reacao' }) }
  $c::Tap($b) # o Invoke não reage
  for ($i=0; $i -lt 10; $i++) { Start-Sleep -Milliseconds 300; if (@(Reagiu | Where-Object { $_.nome.Contains($o.emoji) }).Count) { Sair 'ok' } }
  Sair 'nao-reagiu'
}
if ($o.op -eq 'ver') { $n=1; for ($i=0; $i -lt 10 -and $n -eq 1; $i++) { $c::Look(); Start-Sleep -Milliseconds 500; $n=$c::Unread($o.nome) }; $c::Focus($campo); $c::Key(0x1B)
  $m=@{}; if ($antes -ge 0) { $m.antes=($antes -eq 1) }; if ($n -ge 0) { $m.depois=($n -eq 1) }; Sair 'ok' $m }
if ($o.op -eq 'abrir') { Sair 'ok' }
# Só liga a gravação: quem fala e quem envia é a pessoa. Com texto começado, o botão some
if ($o.op -eq 'gravar') { if ($c::Value($campo)) { Sair 'rascunho' }; $b=$null;
  for ($i=0; $i -lt 10 -and !$b; $i++) { if ($i) { Start-Sleep -Milliseconds 300 }; $b=$c::All(0) | Where-Object { $_.nome -match '^(Mensagem de voz|Gravar|Voice message|Record)' -and $_.r.l -ge $campo.r.l -and [Math]::Abs($_.r.t-$campo.r.t) -lt 80 } | Select-Object -Last 1 }
  if (!$b) { Sair 'sem-gravar' @{ perto=@($c::All(0) | Where-Object { $_.r.l -ge $busca.r.r -and [Math]::Abs($_.r.t-$campo.r.t) -lt 80 }).Count } }; if ($o.ensaio) { Sair 'ok' @{ via=$via } }; if ($c::Click($b)) { Sair 'ok' } else { Sair 'nao-clicou' } }
if ($o.op -eq 'imagem') { if ($c::Value($campo)) { Sair 'rascunho' }; Cola $campo
  $b=$null; for ($i=0; $i -lt 16 -and !$b; $i++) { Start-Sleep -Milliseconds 300; $b=$c::All(0) | Where-Object { $_.nome -match '^(Enviar|Send)( \\d.*)?$' -and $_.r.l -gt $busca.r.r } | Select-Object -Last 1 }; if (!$b) { Sair 'nao-colou' }
  if ($o.ensaio) { $c::Key(0x1B); Sair 'ok' }; if ($c::Press($b)) { Sair 'ok' } else { Sair 'nao-clicou' } }
if ($o.op -eq 'enviar') { if ($c::Value($campo)) { Sair 'rascunho' }
  if (!$c::Fill($campo,$o.texto)) { $v=$c::Value($campo); if ($c::quieto -and $v) { Apaga $campo; Start-Sleep -Milliseconds 400 }; Sair 'nao-escreveu' }; if (!(Certo)) { Sair 'outra-conversa' }; if ($o.ensaio) { Apaga $campo; Start-Sleep -Milliseconds 500; Sair 'ok' @{ sobrou=$c::Value($campo) } }
  $c::Key(0x0D); for ($i=0; $i -lt 8; $i++) { Start-Sleep -Milliseconds 250; $f=Certo; if ($f -and !$c::Same($c::Value($f),$o.texto)) { break } }; if ($i -ge 8) { Sair 'nao-confirmou' }
  # O campo esvaziar não basta: espera a mensagem aparecer na lista, e dá tempo de a janela terminar
  for ($i=0; $i -lt 14; $i++) { $v=$c::Seen($o.nome,$o.texto); if ($v -ne 0) { break }; Start-Sleep -Milliseconds 350 }; Start-Sleep -Milliseconds 900; if ($v -eq 0) { Sair 'nao-confirmou' }; Sair 'ok' @{ visto=($v -eq 1) } }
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

const DISCORD = `${CODE}${PASTE}
try {
if (!$c::Find('Discord','Chrome_WidgetWin_1') -and !($c::quieto -and $c::Hidden('Discord','Chrome_WidgetWin_1'))) {
  $app=Get-StartApps | Where-Object { $_.AppID -like 'com.squirrel.Discord*' } | Select-Object -First 1; if (!$app) { Sair 'sem-programa' }
  Abre $app 'Discord' 'Chrome_WidgetWin_1'; for ($i=0; $i -lt 40; $i++) { Start-Sleep -Milliseconds 500; if ($c::Find('Discord','Chrome_WidgetWin_1') -and $c::Title() -match ' - Discord$') { Start-Sleep -Seconds 2; break } }
  if ($c::win -eq [IntPtr]::Zero) { Sair 'nao-abriu' }
}
if (!$c::Front()) { Sair 'foco' }; if ($o.op -in 'abrir','gravar','ligar') { $c::Fill() }
$c::Wake(); $qualquer=-99999;
if ($o.op -eq 'conta') { # de quem é a conta: só os textos do cartão com o nome, embaixo à esquerda
  $b=$null; for ($i=0; $i -lt 40 -and !$b; $i++) { if ($i) { Start-Sleep -Milliseconds 500 }; $b=$c::First(0,'^(Configura..es de usu.rio|User Settings)$',$qualquer); if (!$b -and $i -gt 4 -and $c::First(0,'^(Entrar|Log In)$',$qualquer)) { Sair 'sem-login' } }
  if (!$b) { Sair 'nao-abriu' }
  $p=$c::First(0,'^(Gerenciar perfil e status|Definir status|Set Status|Manage profile and status)',$qualquer); if (!$p) { Sair 'sem-botao' }
  $t=@($c::All(20) | Where-Object { $_.r.l -ge $p.r.l -and $_.r.l -lt $p.r.r -and $_.r.t -ge ($p.r.t-6) -and $_.r.b -le ($p.r.b+20) } | Sort-Object { $_.r.t } | ForEach-Object { $_.nome })
  $u=$t | Where-Object { $_ -cmatch '^[a-z0-9._]{2,32}$' } | Select-Object -Last 1; if (!$u) { $u=$t | Select-Object -First 1 }
  if ($u) { Sair 'ok' @{ conta=$u } } else { Sair 'sem-nome' }
}
if ($o.op -eq 'sair') {
  $b=$c::First(0,'^(Configura..es de usu.rio|User Settings)$',$qualquer); if (!$b) { Sair 'sem-login' }; [void]$c::Press($b);
  $s=$c::Wait(5,'^(Sair|Log Out)$',$qualquer,6000); if (!$s) { $c::Key(0x1B); Sair 'sem-botao' }; [void]$c::Press($s);
  $s=$c::Wait(0,'^(Sair|Log Out)$',$qualquer,4000); if (!$s) { $c::Key(0x1B); Sair 'sem-botao' }
  if ($o.ensaio) { $c::Key(0x1B); Start-Sleep -Milliseconds 500; $c::Key(0x1B); Sair 'ok' }
  [void]$c::Press($s); for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 500; if (!$c::First(0,'^(Configura..es de usu.rio|User Settings)$',$qualquer)) { Sair 'ok' } }; Sair 'nao-saiu'
}
function Lista { $c::First(8,'^(Mensagens diretas|Direct Messages)$',$qualquer) }
if (!(Lista)) { Start-Process 'discord://-/channels/@me'; for ($i=0; $i -lt 12 -and !(Lista); $i++) { Start-Sleep -Milliseconds 400 }; if (!(Lista)) { Sair 'sem-login' }; [void]$c::Front() }
function Dms { $l=Lista; $links=$c::All(5); foreach ($i in $c::All(7)) { if ($i.r.l -ge $l.r.l -and $i.r.r -le ($l.r.r+4) -and $i.nome -notmatch '^(Amigos|Friends|Nitro|Loja|Shop|Miss.es|Quests|Solicita..es de mensage.*|Message Requests)$') { foreach ($k in $links) { if ($k.r.t -ge $i.r.t -and $k.r.b -le $i.r.b -and $k.r.l -ge $i.r.l -and $k.r.r -le $i.r.r) { [pscustomobject]@{ nome=$i.nome; link=$k }; break } } } } }
if ($o.op -eq 'buscar') { $t=($c::Title() -replace '^[(\\d) •]+','') -replace ' - Discord$',''; Sair 'ok' @{ nomes=@(Dms | ForEach-Object { $_.nome } | Select-Object -Unique -First 80); aberta=$t.TrimStart('@') } }
$alvo=@(Dms | Where-Object { $_.nome -ceq $o.nome }); if (!$alvo) { Sair 'sumiu' }; if ($alvo.Count -gt 1) { Sair 'repetido' }
function Certo { $c::All(4) | Where-Object { $_.nome -match '^(Conversar|Message|Mensagem)' -and ($_.nome.EndsWith(' @' + $o.nome) -or $_.nome.EndsWith(' ' + $o.nome)) } | Select-Object -First 1 }
[void]$c::Press($alvo[0].link); $campo=$null; for ($i=0; $i -lt 14 -and !$campo; $i++) { Start-Sleep -Milliseconds 300; $campo=Certo }
if (!$campo) { Sair 'outra-conversa' }
if ($o.op -eq 'ver') { $c::Look(); Start-Sleep -Milliseconds 1500; Sair 'ok' }
if ($o.op -eq 'abrir') { Sair 'ok' }
if ($o.op -eq 'ligar') {
  $b=$c::Wait(0,$(if ($o.video) { '^(Iniciar chamada de v.deo|Start Video Call)' } else { '^(Iniciar chamada de voz|Start Voice Call)' }),$qualquer,3000); if (!$b) { Sair 'sem-botao' }
  if ($o.ensaio) { Sair 'ok' }; if ($c::Press($b)) { Sair 'ok' } else { Sair 'nao-clicou' }
}
if ($c::Value($campo)) { Sair 'rascunho' }
if ($o.op -eq 'imagem') { Cola $campo; Start-Sleep -Milliseconds 1500; if (!(Certo)) { Sair 'outra-conversa' }
  if ($o.ensaio) { $x=$c::First(0,'^(Remover anexo|Remove Attachment)',$qualquer); if ($x) { [void]$c::Press($x); Sair 'ok' }; Sair 'nao-colou' }
  $c::Key(0x0D); Sair 'ok' }
if (!$c::Fill($campo,$o.texto)) { $v=$c::Value($campo); if ($c::quieto -and $v) { Apaga $campo; Start-Sleep -Milliseconds 400 }; Sair 'nao-escreveu' }; if (!(Certo)) { Sair 'outra-conversa' }
if ($o.ensaio) { Apaga $campo; Start-Sleep -Milliseconds 500; Sair 'ok' @{ sobrou=$c::Value($campo) } }
$c::Key(0x0D); for ($i=0; $i -lt 8; $i++) { Start-Sleep -Milliseconds 250; $f=Certo; if ($f -and !$c::Same($c::Value($f),$o.texto)) { Sair 'ok' } }; Sair 'nao-confirmou'
} catch { Sair $(if ("$_" -match 'foco') { 'foco' } else { 'erro' }) }`;

/**
 * @param {'whatsapp'|'discord'} app
 * @param {{ op: 'buscar'|'conferir'|'ver'|'reagir'|'abrir'|'enviar'|'ligar'|'gravar'|'imagem'|'sair'|'conta', nome?: string, unico?: boolean, termos?: string[], texto?: string, imagem?: string, video?: boolean, ensaio?: boolean }} order
 *   `unico`: a busca já mostrou que só há uma conversa com esse nome, então basta achá-la na lista
 *   `ensaio`: faz tudo menos o último passo, para testar sem enviar nem ligar
 * @returns {Promise<{ estado: string, nomes?: string[], repetidos?: string[], aberta?: string }>}
 */
export async function driveChat(app, order, { run = powershell } = {}) {
  const go = async (o) => JSON.parse(String(await run(app === 'discord' ? DISCORD : WHATSAPP, { JARVIS_CONVERSA: JSON.stringify(o) }, 60000)).trim().split(/\r?\n/).at(-1) || '{"estado":"erro"}');
  let data = await go(order);
  // O campo não aceitou as letras, e nada foi enviado: tenta de novo, sempre em segundo plano
  if (data.estado === 'nao-escreveu') data = await go(order);
  return { ...data, ...(data.nomes ? { nomes: [data.nomes].flat() } : {}), ...(data.repetidos ? { repetidos: [data.repetidos].flat() } : {}) };
}
