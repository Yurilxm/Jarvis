import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { powershell } from './apps.js';
import { createNotes, endsNotes, notesRequest } from './notes.js';
import { rememberOpen } from './requests.js';

/**
 * Ditado: o que a pessoa fala é digitado onde o cursor dela estiver. O texto
 * não vai à IA nem à área de transferência, e a tecla Enter nunca é apertada
 * sozinha: assim nenhuma mensagem é enviada por engano.
 */
const IDLE_MS = 90 * 1000; // esquecido ligado, digitaria o próximo comando
const MAX = 4000;
const NOTES_IDLE_MS = 3 * 60 * 1000; // quem anota para para pensar
let until = 0;
let notes = null;
/** Anotando: a escuta espera mais, porque a pessoa pensa entre uma frase e outra. */
export const takingNotes = (now = Date.now()) => dictating(now) && Boolean(notes);
export const dictating = (now = Date.now()) => now < until;
export const stopDictation = () => { until = 0; notes = null; };
const keep = (now = Date.now()) => { until = now + (notes ? NOTES_IDLE_MS : IDLE_MS); };

const START = /^(?:(?:quero|vou|queria|deixa eu|posso) (?:te )?ditar(?: (?:um|uma|o|algo|para voce).{0,30})?|(?:(?:comec\w+|inici\w+|lig\w+|ativ\w+|entr\w+|abr\w+|quero)(?: n?o| um| em)? )?(?:modo (?:de )?)?ditado)(?: agora| ai| por favor)?$/;
const STOP = /^(?:(?:para|pare|parar|fim|termin\w+|encerr\w+|acab\w+|sai|sair|deslig\w+|chega|cancel\w+) (?:(?:com )?o |do |de |d[oe] modo |o modo (?:de )?)?(?:ditado|ditar)|(?:pode |ja pode )?(?:para|pare|parar|chega) de (?:digitar|escrever|ditar)|fim do texto|pronto,? (?:acabei|terminei))$/;
const FOLLOW = /^(?:(?:voce )?(?:pode|consegue) )?(?:digit\w+|escrev\w+|dita) (?:ai |aqui |isso |tudo |para mim |pra mim )*(?:o )?que eu (?:for |vou |estou |to )?(?:fal|dit|diz|diss)\w*(?: agora| ai| por favor)?$/;
const ONCE = /^(?:(?:voce )?(?:pode|consegue) )?(?:digit(?:a|e|ar)|escrev(?:e|a|er) (?:a[ií]|aqui|isso|isto|o seguinte|assim|pra mim|para mim)|dita)(?:\s+(?:a[ií]|aqui|isso|isto|o seguinte|assim|pra mim|para mim|onde (?:est[aá]|t[aá]) o cursor))*\s*[:,]?\s+(.+)$/isu;

/** @returns {{ acao: 'comecar'|'parar'|'digitar', texto?: string }|null} */
export function dictationRequest(text) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said).replace(/[.,!?]+$/, '');
  if (STOP.test(t) || (takingNotes() && endsNotes(said))) return { acao: 'parar' };
  const anotar = notesRequest(said);
  if (anotar) return anotar;
  if (START.test(t) || FOLLOW.test(t)) return { acao: 'comecar' };
  const once = said.match(ONCE)?.[1].trim();
  if (!once || /^\d{6}$/.test(once) || /\bn[oa] (you ?tube|google|site|pesquisa|busca|commit|agenda|calendario|celular)\b/.test(t)) return null;
  return { acao: 'digitar', texto: once };
}

/** "Nova linha" e "novo parágrafo" viram quebra. */
const spoken = (text) => String(text).slice(0, MAX)
  .replace(/[\s,.]*(?<!\p{L})(?:nova linha|pr[oó]xima linha|pula (?:a|uma) linha)(?!\p{L})[\s,.]*/giu, '\n')
  .replace(/[\s,.]*(?<!\p{L})novo par[aá]grafo(?!\p{L})[\s,.]*/giu, '\n\n')
  // eslint-disable-next-line no-control-regex
  .replace(/[\x00-\x09\x0b-\x1f\x7f]+/g, ' ').replace(/(^|\n)(\p{Ll})/gu, (m, a, b) => (a ? a + b.toUpperCase() : m));

/** Cada letra vai como texto, não como tecla: acento e pontuação saem iguais em qualquer teclado. */
export const TYPE_CODE = `
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
namespace JarvisDita {
[StructLayout(LayoutKind.Sequential)] public struct KEY { public ushort vk; public ushort scan; public uint flags; public uint time; public IntPtr extra; public int p1; public int p2; }
[StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public KEY k; }
public static class Dita {
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static string Title() { var s = new StringBuilder(300); GetWindowText(GetForegroundWindow(), s, 300); return s.ToString(); }
  public static string Class() { var s = new StringBuilder(300); GetClassName(GetForegroundWindow(), s, 300); return s.ToString(); }
  static INPUT K(ushort vk, ushort scan, uint flags) { var i = new INPUT(); i.type = 1; i.k.vk = vk; i.k.scan = scan; i.k.flags = flags; return i; }
  static bool Send(params INPUT[] i) { return SendInput((uint)i.Length, i, Marshal.SizeOf(typeof(INPUT))) == i.Length; }
  public static bool Type(string t) {
    foreach (char c in t) {
      // Shift+Enter: quebra a linha sem enviar a mensagem
      if (c == '\\n') { if (!Send(K(0x10, 0, 0), K(0x0D, 0, 0), K(0x0D, 0, 2), K(0x10, 0, 2))) return false; }
      else if (!Send(K(0, c, 4), K(0, c, 6))) return false;
      System.Threading.Thread.Sleep(8); // mais rápido que isso, alguns programas perdem letras
    }
    return true;
  }
} }
'@;`;
const TYPE = `${TYPE_CODE}
$c=[JarvisDita.Dita]::Class(); $t=[JarvisDita.Dita]::Title();
$ok = $c -notin 'Progman','WorkerW','Shell_TrayWnd','';
if ($ok -and $env:JARVIS_TEXTO) { $ok=[JarvisDita.Dita]::Type($env:JARVIS_TEXTO) }
ConvertTo-Json -Compress @{ ok=$ok; janela=$t }`;

/** @returns {Promise<{ ok: boolean, janela: string }>} sem texto, só diz qual janela está na frente */
export const typeText = async (text = '', { run = powershell } = {}) => JSON.parse(await run(TYPE, { JARVIS_TEXTO: text }, 60000));

const NOWHERE = 'Não há lugar para digitar. Clique onde o texto deve entrar e peça de novo.';
const windowName = (title) => String(title).split(/ [-–—] /).at(-1).trim().slice(0, 40);

/**
 * @param {{ fromKeyboard?: boolean }} opts - escrito no próprio painel: o cursor está nele
 * @returns {Promise<{ fala?: string }>} sem fala quando só digitou
 */
export async function runDictation(r, { type = typeText, fromKeyboard = false, windows = process.platform === 'win32', novas = createNotes } = {}) {
  if (r.acao === 'parar') { const n = notes?.lines.length; const was = Boolean(notes); stopDictation(); return { fala: was ? (n ? `Pronto, parei de anotar. ${n === 1 ? 'Ficou uma linha' : `Ficaram ${n} linhas`} no Bloco de Notas. Ainda não salvei o arquivo.` : 'Pronto, parei de anotar.') : 'Ditado encerrado.' }; }
  if (!windows) return { fala: 'O ditado só funciona no Windows.' };
  if (fromKeyboard) return { fala: 'O ditado é para usar falando: clique onde o texto deve entrar, me chame e diga “modo ditado” ou “modo anotar”. Pelo celular também funciona.' };
  if (r.acao === 'anotar') {
    const session = novas();
    const estado = await session.start();
    if (estado !== 'ok') return { fala: 'Não consegui abrir uma aba no Bloco de Notas. Clique nele uma vez e peça de novo.' };
    rememberOpen('bloco de notas');
    notes = session;
    keep();
    if (r.texto) await session.add(r.texto);
    keep();
    return { fala: 'Pode falar, eu vou escrevendo. Para corrigir, diga: tira isso. Para acabar: pode parar.' };
  }
  // O modo já acabou: a fala não pode cair na janela que estiver na frente
  if (r.continuo && !dictating()) return {};
  if (r.continuo && notes) {
    const { estado } = await notes.add(r.texto);
    keep();
    if (estado === 'ok' || estado === 'nada') return {};
    const said = { 'outra-aba': 'A aba das anotações não está mais à mostra, então parei de escrever para não errar de documento.', 'sem-janela': 'O Bloco de Notas foi fechado, então parei de anotar.' }[estado];
    if (said) stopDictation();
    if (estado === 'nao-entendi') return { fala: 'Não entendi a correção. Diga, por exemplo: apaga a última linha.' };
    return { fala: said ?? 'Não consegui escrever essa parte. Pode repetir?' };
  }
  if (r.acao === 'comecar') {
    const { ok, janela } = await type();
    if (!ok) return { fala: NOWHERE };
    keep();
    return { fala: `Pode ditar${janela ? `. Vou escrever em ${windowName(janela)}` : ''}. Para acabar, diga: fim do ditado.` };
  }
  const text = spoken(r.texto).trim();
  if (!text) return {};
  const { ok } = await type(`${text}${r.continuo ? ' ' : ''}`);
  if (!ok) { stopDictation(); return { fala: `${NOWHERE} Encerrei o ditado.` }; }
  if (r.continuo) keep();
  return {};
}
