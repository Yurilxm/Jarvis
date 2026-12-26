import { powershell } from './apps.js';
import { PANEL_TITLE, WINDOW_LIST } from './window-list.js';

/**
 * Mostrar ou não mostrar: o que a pessoa pede para abrir vem para a frente, a não
 * ser que ela esteja em tela cheia (jogo, filme) ou com um vídeo na janela da
 * frente. Aí abre atrás, sem tirar o vídeo da tela. O título não sai daqui.
 */
const VIDEO = '(YouTube|Netflix|Prime Video|Twitch|Kick|Disney\\+|HBO Max|Globoplay|Crunchyroll|Paramount\\+|VLC)( - [^-]+)?$';
const STATE = `Add-Type -Namespace Jarvis -Name Uso -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int s); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);';
$h=[Jarvis.Uso]::GetForegroundWindow(); $b=New-Object System.Text.StringBuilder 400; [void][Jarvis.Uso]::GetWindowText($h,$b,400); $t="$b"; $s=0; [void][Jarvis.Uso]::SHQueryUserNotificationState([ref]$s);
$ocupada=$t -ne '${PANEL_TITLE}' -and (($s -ge 2 -and $s -le 4) -or $t -match '${VIDEO}');
ConvertTo-Json -Compress @{ janela="$h"; ocupada=[bool]$ocupada }`;

/** @returns {Promise<{ janela: string, ocupada: boolean }|null>} como a tela está agora; null se não deu para ver */
export const lookAtScreen = async ({ run = powershell } = {}) => { try { return JSON.parse(await run(STATE, {}, 8000)); } catch { return null; } };

const PLACE = `${WINDOW_LIST}
$pedido=$env:JARVIS_NOME; $antes=[IntPtr][long]$env:JARVIS_ANTES; $w=$null; $ok=$false;
for ($i=0; $i -lt 24 -and !$w; $i++) {
  if ($i) { Start-Sleep -Milliseconds 250 };
  foreach ($x in [JarvisLista.L]::All()) { $p=Get-Process -Id ([JarvisLista.L]::Pid($x)) -ErrorAction SilentlyContinue; $d=''; try { $d=$p.MainModule.FileVersionInfo.FileDescription } catch {}; $j=[pscustomobject]@{ h=$x; p="$($p.ProcessName)"; d="$d"; t=[JarvisLista.L]::Title($x).Trim(); painel=$false }; if ($j.t -ne '${PANEL_TITLE}' -and (Casa $j $pedido)) { $w=$j; break } }
}
if ($w) { Start-Sleep -Milliseconds 300; $alvo=$(if ($env:JARVIS_ATRAS) { $antes } else { [IntPtr]$w.h }); $ok=[JarvisLista.L]::Now() -eq $alvo; if (!$ok) { $ok=[JarvisLista.L]::Front($alvo) } }
ConvertTo-Json -Compress @{ ok=[bool]$ok }`;

/** Traz o programa que acabou de abrir para a frente ou, com a tela ocupada, devolve a frente ao que estava lá. */
export async function placeWindow(nome, screen, { run = powershell } = {}) {
  if (!screen) return false;
  try { return JSON.parse(await run(PLACE, { JARVIS_NOME: nome, JARVIS_ANTES: screen.janela, JARVIS_ATRAS: screen.ocupada ? '1' : '' }, 15000)).ok; } catch { return false; }
}
