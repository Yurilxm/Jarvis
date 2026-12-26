import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { powershell } from './apps.js';
import { TYPE_CODE } from './dictation.js';
import { lastOpened, rememberOpen } from './requests.js';
import { WINDOW_LIST } from './window-list.js';

/** "Abre uma nova aba no bloco de notas e escreve tal coisa". O texto não vai à IA, a log nem à área de transferência. */
const PAD = /\b(?:blocos? de notas?|notepad)\b/;
const TAB = /\b(?:nova|outra|mais uma) (?:aba|guia|nota)\b|\b(?:aba|guia|nota) nova\b/;
const WRITE = '(?:escrev(?:e|a|er|endo)|anot(?:a|e|ar)|digit(?:a|e|ar)|coloc(?:a|ar)|coloque|bot(?:a|e|ar))';
const PLACE = '(?:l[áa] |a[íi] |ali )?(?:n[oa]|dentro d[oa])s? (?:meu )?(?:blocos? de notas?|notepad)';
const MAX = 4000;

const HERE = '(?:l[áa] )?(?:ness[ea]|nest[ea]|naquel[ea]|n[oa]) (?:(?:mesma|outra|nova) )?(?:aba|guia|nota|bloco)(?: nova)?|nel[ea]';
/** Com o Bloco de Notas aberto há pouco: "abre uma nova aba" e "escreve pra mim nessa nova aba. Teste". */
function follow(said, t) {
  if (/\b(nao|navegador|chrome|brave|google|site|terminal|celular|telefone|projeto)\b/.test(t)) return null;
  const own = said.match(new RegExp(`(?<!\\p{L})${WRITE}(?!\\p{L})(?:\\s+(?:para|pra) mim)?,?\\s+(?:${HERE})(?!\\p{L})\\s*[.,:;]*\\s+(.+)$`, 'isu'))?.[1]
    ?? said.match(new RegExp(`^${WRITE}(?!\\p{L})(?:\\s+(?:para|pra) mim)?\\s*[:,]?\\s+(.+?)\\s+(?:${HERE})[.!]?$`, 'isu'))?.[1];
  const nova = /\b(?:abr|cri)\w*\b.*/.test(t) && TAB.test(t);
  if (own) return { acao: 'escrever', nova, texto: own.trim().slice(0, MAX).replace(/^./u, (c) => c.toUpperCase()) };
  return nova && /^(?:agora |entao |ai )*(?:abr|cri)\w*/.test(t) ? { acao: 'aba', nova } : null;
}

/** @returns {{ acao: 'escrever'|'aba', nova: boolean, texto?: string }|null} */
export function notepadRequest(text) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said).replace(/[.,!?;:"“”]+/g, ' ').replace(/\s+/g, ' ');
  if (!PAD.test(t) && PAD.test(normalize(lastOpened() ?? ''))) return follow(said, t);
  if (!PAD.test(t) || /\b(nao|como|por ?que|fech\w+|celular|telefone)\b/.test(t.split(/\b(?:escrev|anot|digit)\w*/)[0])) return null;
  const nova = TAB.test(t);
  const quoted = said.match(/["“]([^"“”]{1,4000})["”]/u)?.[1];
  const after = said.match(new RegExp(`${PLACE}.*?(?<!\\p{L})${WRITE}(?!\\p{L})(?:\\s+(?:assim|isso|a[íi]|l[áa]|o seguinte))*\\s*[:,]?\\s+(.+)$`, 'isu'))?.[1];
  const before = said.match(new RegExp(`(?<!\\p{L})${WRITE}(?!\\p{L})\\s*[:,]?\\s+(.+?)\\s+${PLACE}`, 'isu'))?.[1];
  const raw = quoted ?? after ?? (before && !/^(?:uma?|outra|mais uma) (?:nova )?(?:aba|guia|nota)\b|^(?:ele|ela|isso|o|a)$/i.test(before) ? before : undefined);
  const texto = raw?.replace(/[\s,]+(?:por favor|(?:pra|para) mim)[.!]?$/iu, '').trim().slice(0, MAX);
  if (texto) return { acao: 'escrever', nova, texto: texto.replace(/^./u, (c) => c.toUpperCase()) };
  return nova ? { acao: 'aba', nova } : null;
}

const SCRIPT = `${TYPE_CODE}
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
    if ($env:JARVIS_NOVA -eq '1' -and $aberto) { [JarvisLista.L]::NewTab(); Start-Sleep -Milliseconds 700 } elseif ($env:JARVIS_TEXTO) { [JarvisLista.L]::ToEnd(); Start-Sleep -Milliseconds 150 }
    # Só digita se o Bloco de Notas continua na frente: o texto não pode cair em outro programa
    if ([JarvisLista.L]::Now() -eq $h) { $r='ok'; if ($env:JARVIS_TEXTO -and ![JarvisDita.Dita]::Type($env:JARVIS_TEXTO)) { $r='nao-escreveu' } }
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
