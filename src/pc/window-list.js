/** Janelas abertas de verdade, da mais recente para a mais antiga. Um programa pode ter várias. */
export const PANEL_TITLE = 'Painel do Jarvis';

/** Em PowerShell: `$janelas` com h, p (processo), d (descrição), t (título) e painel. `Casa $janela 'nome'` compara. */
export const WINDOW_LIST = `
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
namespace JarvisLista { public static class L {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern void keybd_event(byte b, byte s, uint f, UIntPtr e);
  public static string Title(IntPtr h) { var s = new StringBuilder(400); GetWindowText(h, s, 400); return s.ToString(); }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static bool Open(IntPtr h) { return IsWindowVisible(h); }
  public static bool Close(IntPtr h) { return PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); }
  static void K(byte k, uint f) { keybd_event(k, 0, f, UIntPtr.Zero); }
  /** Alt+F4 só se a janela certa estiver mesmo na frente. */
  public static bool AltF4(IntPtr h) {
    K(0x12, 0); SetForegroundWindow(h); K(0x12, 2); System.Threading.Thread.Sleep(300);
    if (GetForegroundWindow() != h) return false;
    K(0x12, 0); K(0x73, 0); K(0x73, 2); K(0x12, 2); return true;
  }
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  public static IntPtr Now() { return GetForegroundWindow(); }
  public static bool Front(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    K(0x12, 0); SetForegroundWindow(h); K(0x12, 2); System.Threading.Thread.Sleep(300);
    return GetForegroundWindow() == h;
  }
  public static void NewTab() { K(0x11, 0); K(0x54, 0); K(0x54, 2); K(0x11, 2); }
  public static void ToEnd() { K(0x11, 0); keybd_event(0x23, 0, 1, UIntPtr.Zero); keybd_event(0x23, 0, 3, UIntPtr.Zero); K(0x11, 2); }
  public static List<IntPtr> All() {
    var r = new List<IntPtr>();
    EnumWindows((h, l) => { int c; if (IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero && (GetWindowLong(h, -20) & 0x80) == 0 && Title(h).Length > 0 && (DwmGetWindowAttribute(h, 14, out c, 4) != 0 || c == 0)) r.Add(h); return true; }, IntPtr.Zero);
    return r;
  }
} }
'@;
$janelas=@([JarvisLista.L]::All() | ForEach-Object { $w=$_; $x=Get-Process -Id ([JarvisLista.L]::Pid($w)) -ErrorAction SilentlyContinue; $d=''; try { $d=$x.MainModule.FileVersionInfo.FileDescription } catch {}; $t=[JarvisLista.L]::Title($w).Trim(); [pscustomobject]@{ h=$w; p="$($x.ProcessName)"; d="$d"; t=$t; painel=($t -eq '${PANEL_TITLE}') } } | Where-Object { $_.t -ne 'Program Manager' });
# A que a pessoa está usando: o painel não conta, e o terminal só se não houver outra
function Frente { $f=@($janelas | Where-Object { !$_.painel }); $x=$f | Where-Object { $_.p -notmatch '^(WindowsTerminal|conhost|powershell|cmd|OpenConsole)$' } | Select-Object -First 1; if ($x) { $x } else { $f | Select-Object -First 1 } }
function Casa($j,$n) {
  if ($n -match '^(painel|jarvis|painel do jarvis)$') { return $j.painel }; if ($j.painel) { return $false }
  $n=$n.ToLower(); $p=$j.p.ToLower(); $d=$j.d.ToLower(); $t=$j.t.ToLower();
  return ($p -eq $n -or $d -eq $n -or $t -eq $n -or " $d ".Contains(" $n ") -or $t.EndsWith("- $n") -or $p.Split('.')[0] -eq $n -or ($n.Length -ge 4 -and $p.StartsWith("$n-")))
}
`;
