import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { readVoiceConfig } from '../voice/config.js';
import { powershell } from './apps.js';
import { createDraft, draftCommand, draftRequest } from './draft.js';
import { createNotes, endsNotes, notesRequest } from './notes.js';
import { rememberOpen } from './requests.js';

/**
 * Ditado: o que a pessoa fala é digitado onde o cursor dela estiver. O texto
 * não vai à IA nem à área de transferência, e a tecla Enter nunca é apertada
 * sozinha: assim nenhuma mensagem é enviada por engano. A janela é a do começo: em
 * outra, nada é digitado, e o que foi dito espera a pessoa voltar.
 */
const IDLE_MS = 90 * 1000; // esquecido ligado, digitaria o próximo comando
const idleMs = () => { const ms = Number(readVoiceConfig().dictationIdleMs); return ms >= 10000 && ms <= 600000 ? ms : IDLE_MS; };
const MAX = 4000;
const NOTES_IDLE_MS = 3 * 60 * 1000; // quem anota para para pensar
let until = 0;
let notes = null;
/** Ditado rápido: a janela do começo, e o que foi dito com outra na frente. */
let target = null;
let held = '';
/** Rascunho em andamento, e o último, que ainda dá para colar. Só na memória. */
let draft = null;
let saved = null;
const SAVED_MS = 30 * 60 * 1000;
const lastDraft = (now = Date.now()) => (saved && now - saved.at < SAVED_MS ? saved.draft : null);
/** Anotando ou no rascunho: a escuta espera mais, porque a pessoa pensa entre uma frase e outra. */
export const takingNotes = (now = Date.now()) => dictating(now) && Boolean(notes || draft);
export const dictating = (now = Date.now()) => now < until;
/** Quanto a escuta ainda espera pela próxima fala. */
export const dictationLeft = (now = Date.now()) => Math.max(0, until - now);
/** Acaba o modo, mas não perde o que ainda não foi escrito. */
export const stopDictation = () => {
  const left = draft?.text() ? draft : held ? createDraft({ texto: held }) : null;
  if (left) saved = { draft: left, at: Date.now(), pendente: true };
  until = 0; notes = null; draft = null; target = null; held = '';
};
/** Dito ao encerrar por silêncio. @returns {string|null} */
export const unwritten = () => (draft?.text() ? 'Guardei o rascunho por meia hora. Para usar, clique onde ele deve entrar e diga: cola o rascunho.'
  : held ? 'Um trecho não foi escrito, porque a janela mudou. Clique onde ele deve entrar e diga: cola o rascunho.' : null);
export const forgetDraft = () => { draft = null; held = ''; saved = null; stopDictation(); };
const keep = (now = Date.now()) => { until = now + (notes || draft ? NOTES_IDLE_MS : idleMs()); };

const START = /^(?:(?:quero|vou|queria|deixa eu|posso) (?:te )?ditar(?: (?:um|uma|o|algo|para voce).{0,30})?|(?:(?:comec\w+|inici\w+|lig\w+|ativ\w+|entr\w+|abr\w+|quero)(?: n?o| um| em)? )?(?:modo (?:de )?)?ditado)(?: agora| ai| por favor)?$/;
const STOP = /^(?:(?:para|pare|parar|fim|termin\w+|encerr\w+|acab\w+|sai|sair|deslig\w+|chega|cancel\w+) (?:(?:com )?o |do |de |d[oe] modo |o modo (?:de )?)?(?:ditado|ditar)|(?:pode |ja pode )?(?:para|pare|parar|chega) de (?:digitar|escrever|ditar)|fim do texto|pronto,? (?:acabei|terminei))$/;
const FOLLOW = /^(?:(?:voce )?(?:pode|consegue) )?(?:digit\w+|escrev\w+|dita) (?:ai |aqui |isso |tudo |para mim |pra mim )*(?:o )?que eu (?:for |vou |estou |to )?(?:fal|dit|diz|diss)\w*(?: agora| ai| por favor)?$/;
const ONCE = /^(?:(?:voce )?(?:pode|consegue) )?(?:digit(?:a|e|ar)|escrev(?:e|a|er) (?:a[ií]|aqui|isso|isto|o seguinte|assim|pra mim|para mim)|dita)(?:\s+(?:a[ií]|aqui|isso|isto|o seguinte|assim|pra mim|para mim|onde (?:est[aá]|t[aá]) o cursor))*\s*[:,]?\s+(.+)$/isu;

/** @returns {{ acao: 'comecar'|'parar'|'digitar'|'anotar'|'rascunho', texto?: string, fazer?: string }|null} */
export function dictationRequest(text) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said).replace(/[.,!?]+$/, '');
  if (STOP.test(t) || (takingNotes() && endsNotes(said))) return { acao: 'parar' };
  const mode = draftRequest(said) ?? notesRequest(said);
  if (mode) return mode;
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
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  /** A janela principal: uma caixa aberta por ela conta como a mesma. */
  public static long Root() { return GetAncestor(GetForegroundWindow(), 3).ToInt64(); }
  public static bool Front(long h) {
    var w = new IntPtr(h); if (IsIconic(w)) ShowWindow(w, 9);
    Send(K(0x12, 0, 0), K(0xE8, 0, 0), K(0xE8, 0, 2)); SetForegroundWindow(w); Send(K(0x12, 0, 2)); System.Threading.Thread.Sleep(300);
    return Root() == h;
  }
  static INPUT K(ushort vk, ushort scan, uint flags) { var i = new INPUT(); i.type = 1; i.k.vk = vk; i.k.scan = scan; i.k.flags = flags; return i; }
  static bool Send(params INPUT[] i) { return SendInput((uint)i.Length, i, Marshal.SizeOf(typeof(INPUT))) == i.Length; }
  /** Quantas letras saíram. Com janela marcada, para na hora em que outra vem para a frente. */
  public static int Type(string t, long only) {
    int n = 0;
    foreach (char c in t) {
      if (only != 0 && Root() != only) return n;
      // Shift+Enter: quebra a linha sem enviar a mensagem
      if (c == '\\n') { if (!Send(K(0x10, 0, 0), K(0x0D, 0, 0), K(0x0D, 0, 2), K(0x10, 0, 2))) return n; }
      else if (!Send(K(0, c, 4), K(0, c, 6))) return n;
      n++; System.Threading.Thread.Sleep(8); // mais rápido que isso, alguns programas perdem letras
    }
    return n;
  }
} }
'@;`;
const TYPE = `${TYPE_CODE}
$alvo=[long]"0$env:JARVIS_ALVO"; $motivo=''; $n=0;
if ($alvo -and ![JarvisDita.Dita]::IsWindow([IntPtr]$alvo)) { $motivo='fechada' }
elseif ($alvo -and [JarvisDita.Dita]::Root() -ne $alvo -and !($env:JARVIS_FRENTE -eq '1' -and [JarvisDita.Dita]::Front($alvo))) { $motivo='outra' }
$c=[JarvisDita.Dita]::Class(); $t=[JarvisDita.Dita]::Title(); $atual=[JarvisDita.Dita]::Root();
if (!$motivo -and $c -in 'Progman','WorkerW','Shell_TrayWnd','') { $motivo='lugar' }
if (!$motivo -and $env:JARVIS_TEXTO) { $n=[JarvisDita.Dita]::Type($env:JARVIS_TEXTO,$alvo); if ($n -lt $env:JARVIS_TEXTO.Length) { $motivo=if ($alvo -and [JarvisDita.Dita]::Root() -ne $alvo) { 'outra' } else { 'lugar' } } }
ConvertTo-Json -Compress @{ ok=!$motivo; motivo=$motivo; n=$n; janela=$t; alvo="$atual" }`;

/**
 * @param {string} [text] - sem texto, só diz qual janela está na frente
 * @param {{ alvo?: string, frente?: boolean }} [opts] - `alvo`: só digita nessa janela; `frente`: traz ela antes
 * @returns {Promise<{ ok: boolean, janela: string, alvo?: string, n?: number, motivo?: 'outra'|'fechada'|'lugar' }>} `n`: letras digitadas
 */
export const typeText = async (text = '', { alvo = '', frente = false, run = powershell } = {}) => JSON.parse(await run(TYPE, { JARVIS_TEXTO: text, JARVIS_ALVO: /^\d+$/.test(alvo) ? alvo : '', JARVIS_FRENTE: frente ? '1' : '' }, 60000 + text.length * 20));

const NOWHERE = 'Não há lugar para digitar. Clique onde o texto deve entrar e peça de novo.';
const windowName = (title) => String(title).split(/ [-–—] /).at(-1).trim().slice(0, 40);

const inWindow = (title) => (title ? ` em ${windowName(title)}` : '');

/** Escreve o rascunho de uma vez. Durante o modo, na janela do começo; "cola aqui" e depois do modo, na que estiver na frente. */
async function deliver({ aqui }, type) {
  const from = draft ?? lastDraft();
  const text = from?.text();
  if (!text) return { fala: draft ? 'O rascunho ainda está vazio.' : 'Não há rascunho guardado.' };
  const alvo = draft && !aqui ? draft.alvo : undefined;
  const { ok, janela, n = 0 } = await type(text, alvo ? { alvo, frente: true } : {});
  if (ok) {
    draft = null;
    stopDictation();
    saved = { draft: from, at: Date.now() };
    return { fala: `Pronto, escrevi${inWindow(janela)}. Confira antes de enviar.` };
  }
  if (n > 0) {
    draft = createDraft({ texto: text.slice(n) });
    stopDictation();
    return { fala: 'Parei no meio, porque a janela mudou. Guardei o resto: clique onde ele continua e diga: cola o rascunho.' };
  }
  if (draft) keep();
  return { fala: `Não consegui escrever. O rascunho está guardado: clique onde ele deve entrar e diga: ${draft ? 'cola aqui' : 'cola o rascunho'}.` };
}

/** O que se pede sobre o rascunho, dentro ou fora do modo. */
async function runDraft({ fazer, aqui, novo, texto }, { type, rascunho, mostrar }) {
  if (fazer === 'comecar' || fazer === 'continuar') {
    const old = lastDraft();
    if (fazer === 'continuar' && !old) return { fala: 'Não há rascunho guardado. Para começar um, diga: modo rascunho.' };
    if (fazer === 'comecar' && !novo && saved?.pendente && old) return { fala: 'Há um rascunho que ainda não foi usado. Diga: continua o rascunho, ou: novo rascunho.' };
    const { ok, janela, alvo } = await type();
    draft = fazer === 'continuar' ? old : rascunho();
    draft.alvo = ok ? alvo : undefined;
    saved = null;
    keep();
    const first = texto ? await draft.add(texto) : {};
    keep();
    return { fala: first.fala ?? `Pode falar, vou guardando no rascunho. Quando acabar, diga: pode colar${ok && janela ? `, e eu escrevo${inWindow(janela)}` : ''}.` };
  }
  if (fazer === 'colar') return deliver({ aqui }, type);
  const now = draft ?? lastDraft();
  if (!now) return { fala: 'Não há rascunho guardado.' };
  if (draft) keep();
  if (fazer === 'desfazer') return { fala: now.undo() ? 'Desfiz.' : 'Não há o que desfazer.' };
  if (fazer === 'descartar') {
    draft = null;
    stopDictation();
    saved = { draft: now, at: Date.now() };
    return { fala: 'Descartei. Se foi engano, diga: continua o rascunho.' };
  }
  const text = now.text();
  if (!text) return { fala: 'O rascunho ainda está vazio.' };
  // Sem o painel aberto (null), não há onde mostrar
  if (fazer === 'mostrar' && mostrar && (await mostrar(text.split('\n'))) !== null) return { fala: 'Coloquei o rascunho no painel.' };
  return { fala: text };
}

/**
 * @param {{ fromKeyboard?: boolean, mostrar?: (linhas: string[]) => any }} opts - escrito no próprio painel: o cursor está nele
 * @returns {Promise<{ fala?: string }>} sem fala quando só digitou
 */
export async function runDictation(r, { type = typeText, fromKeyboard = false, windows = process.platform === 'win32', novas = createNotes, rascunho = createDraft, mostrar } = {}) {
  if (!dictating()) stopDictation(); // pelo celular, o prazo vence sem ninguém avisar
  if (r.acao === 'parar' && draft) return draft.text() ? deliver({}, type) : (stopDictation(), { fala: 'Pronto. O rascunho estava vazio.' });
  if (r.acao === 'parar' && held) { const fala = unwritten(); stopDictation(); return { fala: `Ditado encerrado. ${fala}` }; }
  if (r.acao === 'parar') { const n = notes?.lines.length; const was = Boolean(notes); stopDictation(); return { fala: was ? (n ? `Pronto, parei de anotar. ${n === 1 ? 'Ficou uma linha' : `Ficaram ${n} linhas`} no Bloco de Notas. Ainda não salvei o arquivo.` : 'Pronto, parei de anotar.') : 'Ditado encerrado.' }; }
  if (!windows) return { fala: 'O ditado só funciona no Windows.' };
  if (fromKeyboard) return { fala: 'O ditado é para usar falando: clique onde o texto deve entrar, me chame e diga “modo ditado”, “modo anotar” ou “modo rascunho”. Pelo celular também funciona.' };
  if (r.acao === 'rascunho') return runDraft(r, { type, rascunho, mostrar });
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
  if (r.continuo && draft) {
    const order = draftCommand(r.texto);
    if (order) return runDraft(order, { type, rascunho, mostrar });
    const said = await draft.add(r.texto);
    keep();
    return said;
  }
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
    const { ok, janela, alvo } = await type();
    if (!ok) return { fala: NOWHERE };
    target = { alvo, janela };
    keep();
    return { fala: `Pode ditar${janela ? `. Vou escrever em ${windowName(janela)}` : ''}. Para acabar, diga: fim do ditado.` };
  }
  const text = spoken(r.texto).trim();
  if (!text) return {};
  if (!r.continuo) return (await type(text)).ok ? {} : { fala: NOWHERE };
  const waited = Boolean(held);
  const whole = `${held}${text} `;
  const { ok, n = 0, motivo } = await type(whole, target?.alvo ? { alvo: target.alvo } : {});
  held = ok ? '' : whole.slice(n);
  if (ok) { keep(); return {}; }
  if (motivo === 'outra' && held.length < MAX) {
    keep();
    // Uma vez só: a pessoa pode estar olhando outra coisa enquanto fala
    return waited ? {} : { fala: `Outra janela veio para a frente. Vou guardando, e escrevo quando você voltar para ${windowName(target.janela) || 'a janela do ditado'}.` };
  }
  stopDictation();
  return { fala: `${motivo === 'fechada' ? 'A janela do ditado foi fechada' : motivo === 'outra' ? 'Já guardei muito texto com outra janela na frente' : 'Não há mais lugar para digitar'}, então encerrei. Guardei o que faltou: clique onde deve entrar e diga: cola o rascunho.` };
}
