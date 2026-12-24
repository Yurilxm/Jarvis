import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { powershell } from './apps.js';
import { digits } from './dates.js';

/** Volume do Windows: lê o valor de verdade, então "aumenta 5" soma 5. */

const TOPIC_MS = 3 * 60 * 1000;
let topic = { at: 0 };
/** Depois de falar de volume, "só 5" e "eu queria 55" ainda são sobre ele. */
export const rememberVolume = (sentido, now = Date.now()) => { topic = { at: now, sentido }; };
export const forgetVolume = () => { topic = { at: 0 }; };

const UP = /\b(aument\w+|sob[ea]|subir|suba|mais alto|levant\w+)\b/;
const DOWN = /\b(abaix\w+|diminu\w+|baix(a|ar|e)|desc[ea]|descer|mais baixo|reduz\w*)\b/;
const ASK = /\b(quanto|qual|em que( altura)?|me (fala|fale|diz|diga|informa)|como (esta|ta))\b/;

/** @returns {{ acao: 'volume'|'mais'|'menos'|'mudo'|'volume-atual', valor?: number|boolean, depois?: string }|null} */
export function volumeRequest(text, now = Date.now()) {
  const t = digits(normalize(stripWakeWord(text)).replace(/\b(por cento|porcento)\b/g, ' ').replace(/\s+/g, ' '));
  const recent = now - topic.at < TOPIC_MS;
  const named = /\bvolume\b/.test(t) || (/\b(som|audio)\b/.test(t) && !/\b(configurac\w+|musica de|driver)\b/.test(t));
  if (/\b(celular|telefone|projeto|codigo|brilho|emails?|vendas|dados)\b/.test(t)) return null;
  if (/^(voce sabe )?como (se |eu |a gente )?\w+(ar|er|ir|o)\b/.test(t)) return null; // quer aprender
  if (/\bnao (aument|abaix|diminu|mex|mud|tir)\w*/.test(t)) return null;
  const up = UP.test(t);
  const down = DOWN.test(t);
  const n = Number(t.match(/\b(\d{1,3})\b/)?.[1] ?? NaN);
  const to = Number(t.match(/\b(?:para|em|ate|a|no|na|fosse|era)(?: o)? (\d{1,3})\b(?! ?(?:minutos?|horas?|segundos?|reais|dias?))/)?.[1] ?? NaN);
  const ok = (x) => x >= 0 && x <= 100;

  if (!named) {
    if (!recent || t.split(' ').length > 16) return null;
    if ((up || down) && ok(n)) return { acao: up ? 'mais' : 'menos', valor: n };
    // "Só 5", "mais 10", "uns 20", logo depois de perguntar quanto
    const bare = t.match(/^(?:(?:nao|sim|entao|eu|quero|so|uns|umas|pode ser|aumenta|bota|coloca|mais|menos|em) )*(\d{1,3})(?: a? ?(mais|menos))?$/);
    if (bare && ok(Number(bare[1]))) {
      const side = /\bmenos\b/.test(t) ? 'menos' : /\bmais\b/.test(t) ? 'mais' : topic.sentido;
      return side ? { acao: side, valor: Number(bare[1]) } : { acao: 'volume', valor: Number(bare[1]) };
    }
    if (ok(to) && /\b(ido|queria|quero|fosse|deixa|coloca|bota|poe|era|fica\w*)\b/.test(t) && !/\b(lembr\w+|alarme|timer|task|tarefa|pr)\b/.test(t)) return { acao: 'volume', valor: to };
    if (/\bbateria nao\b/.test(t)) return { acao: 'volume-atual' };
    return null;
  }

  const changes = up || down;
  // "Aumenta o volume. Me fala quanto tá, que aí eu falo quanto": primeiro a resposta, a mudança espera o número
  if (ASK.test(t) && !(changes && ok(n)) && !(/\bmudo\b/.test(t)) && !/\b(por ?que|como (funciona|se|que|eu)|o que (e|significa))\b/.test(t)) {
    if (/\bvolume\b/.test(t) || /\b(som|audio) (do|no|aqui|esta|ta)\b|\baltura\b|\b(esta|ta) o (som|audio)\b/.test(t)) return { acao: 'volume-atual', ...(changes ? { depois: up ? 'mais' : 'menos' } : {}) };
  }
  if (/\b(por ?que|como (funciona|se|que|eu)|o que (e|significa))\b/.test(t)) return null;
  if (/\b(no )?(maximo|talo)\b/.test(t)) return { acao: 'volume', valor: 100 };
  if (/\bvolume\b.*\b(na |pela )?metade\b/.test(t)) return { acao: 'volume', valor: 50 };
  if (ok(to) && !(changes && /\bem \d/.test(t) && !/\b(para|ate) \d/.test(t))) return { acao: 'volume', valor: to };
  if (changes) return { acao: up ? 'mais' : 'menos', ...(ok(n) ? { valor: n } : {}) };
  if (/\bmais \d/.test(t) && ok(n)) return { acao: 'mais', valor: n };
  if (/\bmenos \d/.test(t) && ok(n)) return { acao: 'menos', valor: n };
  if (/\b(muito|bem|tao) alto\b|\balto demais\b/.test(t)) return { acao: 'menos' };
  if (/\b(muito|bem|tao) baix[oa]\b|\bbaixo demais\b/.test(t)) return { acao: 'mais' };
  if (/\b(volta\w*|lig(a|ar|ue)|reativ\w+|desmut\w+)\b.*\b(som|audio|volume)\b/.test(t)) return { acao: 'mudo', valor: false };
  if (/\b(mut\w+|tir\w+|cort\w+|deslig\w+|silenci\w+|sem)\b.*\b(som|audio|volume)\b|\bno mudo\b/.test(t)) return { acao: 'mudo', valor: true };
  return ok(n) && /\bvolume\b/.test(t) && t.split(' ').length <= 6 ? { acao: 'volume', valor: n } : null;
}

const CORE = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
namespace JarvisSom {
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVol { int a(); int b(); int c(); int d(); int Set(float v, IntPtr c); int e(); int Get(out float v); int f(); int g(); int h(); int i(); int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, IntPtr c); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDev { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IEnum { int a(); int Default(int flow, int role, out IDev d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator { }
public static class Som {
  static IVol Open() { IDev d; Marshal.ThrowExceptionForHR(((IEnum)new Enumerator()).Default(0, 1, out d)); object o; Guid g = typeof(IVol).GUID; Marshal.ThrowExceptionForHR(d.Activate(ref g, 23, IntPtr.Zero, out o)); return (IVol)o; }
  static IVol v = Open();
  public static int Level() { float f; Marshal.ThrowExceptionForHR(v.Get(out f)); return (int)Math.Round(f * 100); }
  public static void Level(int n) { Marshal.ThrowExceptionForHR(v.Set(Math.Max(0, Math.Min(100, n)) / 100f, IntPtr.Zero)); }
  public static bool Mute() { bool m; Marshal.ThrowExceptionForHR(v.GetMute(out m)); return m; }
  public static void Mute(bool m) { Marshal.ThrowExceptionForHR(v.SetMute(m, IntPtr.Zero)); }
} }
'@;
$antes=[JarvisSom.Som]::Level();
if ($env:JARVIS_VOL) { [JarvisSom.Som]::Level([int]$env:JARVIS_VOL) } elseif ($env:JARVIS_SOMA) { [JarvisSom.Som]::Level($antes + [int]$env:JARVIS_SOMA) };
if ($env:JARVIS_MUDO) { [JarvisSom.Som]::Mute($env:JARVIS_MUDO -eq 'sim') };
ConvertTo-Json -Compress @{ antes=$antes; agora=[JarvisSom.Som]::Level(); mudo=[JarvisSom.Som]::Mute() }`;

/**
 * Lê e, se pedido, muda.
 * @param {{ valor?: number, soma?: number, mudo?: boolean }} [change]
 * @returns {Promise<{ antes: number, agora: number, mudo: boolean }>}
 */
export async function systemVolume({ valor, soma, mudo } = {}, { run = powershell } = {}) {
  const whole = (n) => (Number.isFinite(n) ? String(Math.round(n)) : '');
  return JSON.parse(await run(CORE, { JARVIS_VOL: whole(valor), JARVIS_SOMA: whole(soma), JARVIS_MUDO: mudo === undefined ? '' : mudo ? 'sim' : 'nao' }));
}

const STEP = 10;

/** @returns {Promise<string>} a resposta, sempre com o número de verdade */
export async function runVolume(r, { volume = systemVolume } = {}) {
  if (r.acao === 'volume-atual') {
    const { agora, mudo } = await volume();
    rememberVolume(r.depois);
    return `O volume está em ${agora}${mudo ? ', mas no mudo' : ''}.${r.depois ? ` Quanto você quer ${r.depois === 'mais' ? 'aumentar' : 'abaixar'}?` : ''}`;
  }
  if (r.acao === 'mudo') {
    const { agora } = await volume({ mudo: r.valor });
    rememberVolume();
    return r.valor ? 'Tirei o som.' : `Som ligado, em ${agora}.`;
  }
  const side = r.acao === 'mais' ? 1 : -1;
  // Subir o volume com o som mudo não faria diferença nenhuma
  const { antes, agora } = await volume({ ...(r.acao === 'volume' ? { valor: r.valor } : { soma: side * (r.valor ?? STEP) }), ...(r.acao === 'mais' || r.valor > 0 && r.acao === 'volume' ? { mudo: false } : {}) });
  rememberVolume(r.acao === 'volume' ? undefined : r.acao);
  if (antes === agora) return r.acao === 'volume' ? `O volume já está em ${agora}.` : `O volume já está no ${side > 0 ? 'máximo' : 'mínimo'}.`;
  return r.acao === 'volume' ? `Volume em ${agora}.` : `${side > 0 ? 'Aumentei' : 'Abaixei'} de ${antes} para ${agora}.`;
}
