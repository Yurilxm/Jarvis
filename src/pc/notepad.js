import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { powershell } from './apps.js';
import { lastOpened, rememberOpen } from './requests.js';
import { WINDOW_LIST } from './window-list.js';

/** "Abre uma nova aba no bloco de notas e escreve tal coisa". O texto não vai à IA, a log nem à área de transferência. */
const PAD = /\b(?:blocos? de notas?|notepad)\b/;
const TAB = /\b(?:nova|outra|mais uma) (?:aba|guia|nota)\b|\b(?:aba|guia|nota) nova\b/;
const WRITE = '(?:escrev(?:e|a|er|endo)|anot(?:a|e|ar)|digit(?:a|e|ar)|coloc(?:a|ar)|coloque|bot(?:a|e|ar))';
const PLACE = '(?:l[áa] |a[íi] |ali )?(?:n[oa]|dentro d[oa])s? (?:meu )?(?:blocos? de notas?|notepad)';
const MAX = 4000;
const FILL = `(?:[\\s,.:]+(?:(?:pra|para) mim|por favor|assim|isso|o seguinte|a[íi]|l[áa]|nel[ea]|ness[ea] (?:aba|guia|nota)(?: nova)?|${PLACE})(?!\\p{L}))*`;
/** Tudo o que vem depois do último "escreve": "abre uma aba nova e escreve, por favor, tal coisa". */
const LATE = new RegExp(`(?<!\\p{L})(?:escrev(?:e|a|er)|anot(?:a|e|ar)|digit(?:a|e|ar))(?!\\p{L})${FILL}[\\s,:]+(.+)$`, 'isu');
/** "Você não escreveu. Escreve…": a queixa não é uma negativa. */
const COMPLAINT = /^(?:(?:mas|ent[ãa]o|voc[êe]|ele|ainda|t[áa]|[oó]),?\s+)*n[ãa]o (?:escrev|fez|anot|digit)[^.!?]*[.!?]+\s*/iu;
const ELSEWHERE = /\b(mensage(m|ns)|whats\w*|zap|discord|e ?mails?|comentario|commit|readme|codigo|tarefa|notion|lembrete|agenda)\b|\bescrev\w* (?:um|uma) \w+ (?:sobre|de|para|pra)\b/;

const HERE = '(?:l[áa] )?(?:ness[ea]|nest[ea]|naquel[ea]|n[oa]) (?:(?:mesma|outra|nova) )?(?:aba|guia|nota|bloco)(?: nova)?|nel[ea]';
const trim = (s) => s?.replace(/[\s,]+(?:por favor|(?:pra|para) mim)[.!]?$/iu, '').trim().slice(0, MAX);
/** Com o Bloco de Notas aberto há pouco: "abre uma nova aba" e "escreve pra mim nessa nova aba. Teste". */
function follow(said, t) {
  if (/\b(nao|navegador|chrome|brave|google|site|terminal|celular|telefone|projeto)\b/.test(t)) return null;
  const own = said.match(new RegExp(`(?<!\\p{L})${WRITE}(?!\\p{L})(?:\\s+(?:para|pra) mim)?,?\\s+(?:${HERE})(?!\\p{L})\\s*[.,:;]*\\s+(.+)$`, 'isu'))?.[1]
    ?? said.match(new RegExp(`^${WRITE}(?!\\p{L})(?:\\s+(?:para|pra) mim)?\\s*[:,]?\\s+(.+?)\\s+(?:${HERE})[.!]?$`, 'isu'))?.[1];
  const nova = /\b(?:abr|cri)\w*\b.*/.test(t) && TAB.test(t);
  const late = !own && !ELSEWHERE.test(t) && (nova || /^(?:(?:sim|isso|ok|ta|certo|entao|agora|e|ai|pode|voce|consegue)\s+)*(?:escrev|anot|digit)/.test(t)) ? said.match(LATE)?.[1].replace(/^(?:e|a[íi])\s+/iu, '') : undefined;
  const text = trim(own ?? late);
  if (text) return { acao: 'escrever', nova, texto: text.replace(/^./u, (c) => c.toUpperCase()) };
  return nova && /^(?:agora |entao |ai )*(?:abr|cri)\w*/.test(t) ? { acao: 'aba', nova } : null;
}

/** @returns {{ acao: 'escrever'|'aba', nova: boolean, texto?: string }|null} */
export function notepadRequest(text) {
  const said = stripWakeWord(String(text)).trim().replace(COMPLAINT, '');
  const t = normalize(said).replace(/[.,!?;:"“”]+/g, ' ').replace(/\s+/g, ' ');
  if (!PAD.test(t) && PAD.test(normalize(lastOpened() ?? ''))) return follow(said, t);
  if (!PAD.test(t) || /\b(nao|como|por ?que|fech\w+|celular|telefone)\b/.test(t.split(/\b(?:escrev|anot|digit)\w*/)[0])) return null;
  const nova = TAB.test(t);
  const quoted = said.match(/["“]([^"“”]{1,4000})["”]/u)?.[1];
  const after = said.match(new RegExp(`${PLACE}.*?(?<!\\p{L})${WRITE}(?!\\p{L})(?:\\s+(?:assim|isso|a[íi]|l[áa]|o seguinte))*\\s*[:,]?\\s+(.+)$`, 'isu'))?.[1];
  const before = said.match(new RegExp(`(?<!\\p{L})${WRITE}(?!\\p{L})\\s*[:,]?\\s+(.+?)\\s+${PLACE}`, 'isu'))?.[1];
  const raw = quoted ?? after ?? (before && !/^(?:uma?|outra|mais uma) (?:nova )?(?:aba|guia|nota)\b|^(?:ele|ela|isso|o|a)$/i.test(before) ? before : undefined);
  const texto = trim(raw ?? said.match(LATE)?.[1]);
  if (texto) return { acao: 'escrever', nova, texto: texto.replace(/^./u, (c) => c.toUpperCase()) };
  return nova ? { acao: 'aba', nova } : null;
}

/** O campo do Bloco de Notas aceita o texto inteiro por mensagem. Tecla por tecla, ele perdia letras. */
export const PAGE_CODE = `
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
namespace JarvisNota { public static class N {
  delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  /** A página da aba que está à mostra. */
  public static IntPtr Page(IntPtr win) { var r = IntPtr.Zero; EnumChildWindows(win, (h, l) => { var c = new StringBuilder(60); GetClassName(h, c, 60); var n = c.ToString(); if (IsWindowVisible(h) && (n == "RichEditD2DPT" || n == "Edit")) { r = h; return false; } return true; }, IntPtr.Zero); return r; }
  public static int Size(IntPtr h) { return (int)SendMessage(h, 0xE, IntPtr.Zero, IntPtr.Zero); }
  static string Text(IntPtr h) { int n = Size(h); var s = new StringBuilder(n + 2); SendMessage(h, 0xD, new IntPtr(n + 1), s); return s.ToString(); }
  static string Flat(string s) { return s.Replace("\\r", "").Replace("\\n", ""); }
  static string One(string s) { return s.Replace("\\r\\n", "\\r").Replace("\\n", "\\r"); }
  /** Onde começa a última linha igual a esta; -1 se não há. */
  static int Line(string all, string line) { int at = all.Length; while (at > 0 && (at = all.LastIndexOf(line, at - 1, StringComparison.Ordinal)) >= 0) { int e = at + line.Length; if ((at == 0 || all[at - 1] == '\\r') && (e == all.Length || all[e] == '\\r')) return at; if (at == 0) break; } return -1; }
  public static bool Has(IntPtr h, string line) { return Line(One(Text(h)), line) >= 0; }
  /** Troca ou apaga uma linha que o Jarvis escreveu; o resto do texto não muda. */
  public static bool Swap(IntPtr h, string old, string t, bool gone) {
    var all = One(Text(h)); int at = Line(all, old); if (at < 0) return false; int n = old.Length; if (gone) { t = ""; if (at + n < all.Length) n++; else if (at > 0) { at--; n++; } }
    var c = new StringBuilder(60); GetClassName(h, c, 60); int extra = 0, more = 0; if (c.ToString() == "Edit") { foreach (var x in all.Substring(0, at)) if (x == '\\r') extra++; foreach (var x in all.Substring(at, n)) if (x == '\\r') more++; } // o campo antigo conta duas letras por quebra
    SendMessage(h, 0xB1, new IntPtr(at + extra), new IntPtr(at + extra + n + more)); SendMessage(h, 0xC2, new IntPtr(1), t);
    var want = all.Substring(0, at) + t + all.Substring(at + n);
    for (int i = 0; i < 10; i++) { if (One(Text(h)) == want) return true; System.Threading.Thread.Sleep(80); } return false;
  }
  /** Escreve no fim e confere se ficou igual. */
  public static bool Add(IntPtr h, string t) {
    int n = Size(h); SendMessage(h, 0xB1, new IntPtr(n), new IntPtr(n)); var before = Text(h);
    SendMessage(h, 0xC2, new IntPtr(1), (n > 0 && !before.EndsWith("\\r") && !before.EndsWith("\\n") ? "\\r\\n" : "") + t.Replace("\\r", "").Replace("\\n", "\\r\\n"));
    for (int i = 0; i < 10; i++) { if (Flat(Text(h)) == Flat(before + t)) return true; System.Threading.Thread.Sleep(80); } return false;
  }
} }
'@;`;

const SCRIPT = `${PAGE_CODE}
${WINDOW_LIST}
$w=$janelas | Where-Object { $_.p -eq 'Notepad' } | Select-Object -First 1; $h=$null; $aberto=[bool]$w;
if ($w) { $h=[IntPtr]$w.h } else {
  Start-Process notepad.exe;
  for ($i=0; $i -lt 40 -and !$h; $i++) { Start-Sleep -Milliseconds 200; foreach ($x in [JarvisLista.L]::All()) { if ((Get-Process -Id ([JarvisLista.L]::Pid($x)) -ErrorAction SilentlyContinue).ProcessName -eq 'Notepad') { $h=$x; break } } }
}
$r='sem-janela';
if ($h) {
  $r='foco';
  if ([JarvisLista.L]::Front($h)) {
    $q=[JarvisNota.N]::Page($h); $vazia=$q -ne [IntPtr]::Zero -and [JarvisNota.N]::Size($q) -eq 0 # não junta abas em branco
    if ($env:JARVIS_NOVA -eq '1' -and $aberto -and !$vazia) { [JarvisLista.L]::NewTab(); for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 100; $novo=[JarvisNota.N]::Page($h); if ($novo -ne [IntPtr]::Zero -and [JarvisNota.N]::Size($novo) -eq 0 -and $i -ge 3) { break } }; if ($i -ge 30) { $r='sem-aba' } }
    if ($r -ne 'sem-aba') { $r='ok'; if ($env:JARVIS_TEXTO) { $p=[IntPtr]::Zero; for ($i=0; $i -lt 30 -and $p -eq [IntPtr]::Zero; $i++) { if ($i) { Start-Sleep -Milliseconds 100 }; $p=[JarvisNota.N]::Page($h) }
      if ($p -eq [IntPtr]::Zero -or ![JarvisNota.N]::Add($p,$env:JARVIS_TEXTO)) { $r='nao-escreveu' } } }
  }
}
ConvertTo-Json -Compress @{ estado=$r }`;

export const driveNotepad = async ({ nova, texto = '' }, { run = powershell } = {}) => JSON.parse(await run(SCRIPT, { JARVIS_NOVA: nova ? '1' : '', JARVIS_TEXTO: texto }, 30000));

/** @returns {Promise<{ fala: string }>} */
export async function runNotepad(r, { drive = driveNotepad, windows = process.platform === 'win32' } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  const { estado } = await drive(r);
  if (estado !== 'ok') return { fala: { 'sem-janela': 'O Bloco de Notas não abriu.', foco: 'O Windows não me deixou usar o Bloco de Notas. Clique nele uma vez e peça de novo.' }[estado] ?? 'Não consegui escrever no Bloco de Notas.' };
  rememberOpen('bloco de notas');
  return { fala: r.acao === 'aba' ? 'Abri uma aba nova no Bloco de Notas.' : `Escrevi ${r.nova ? 'em uma aba nova do' : 'no'} Bloco de Notas.` };
}
