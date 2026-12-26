import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { findApp, listApps, powershell } from './apps.js';
import { lastOpened, stripHead } from './requests.js';
import { FILL_CODE, WINDOW_LIST } from './window-list.js';

/** Organiza janelas: "Chrome na esquerda, VS Code na direita". Nunca fecha nada. */
const PLACE = [
  [/^(?:(?:l[a] )?(?:n?[ao]|para [ao]|pr[ao]) (?:lado )?)?(?:metade )?(?:d[ao] )?esquerd[ao]$/, 'esquerda'], [/^(?:(?:n?[ao]|para [ao]|pr[ao]) (?:lado )?)?(?:metade )?(?:d[ao] )?direit[ao]$/, 'direita'],
  [/^(?:n?a )?(?:metade de |parte de |em |para |pra |de )?cima$/, 'cima'], [/^(?:n?a )?(?:metade de |parte de |em |para |pra |de )?baixo$/, 'baixo'],
  [/^(?:em |na )?tela (?:cheia|inteira|toda)$/, 'cheia'], [/^(?:n?o |para o |pro )?(?:outro|segundo) monitor$|^(?:n?a |para a |pra )?(?:outra|segunda) tela$/, 'outro'],
];
const POS = '(?:(?:la |ali |ai )?(?:(?:n[ao]|para [ao]|pr[ao]|a|em) )?(?:lado (?:da |de )?|metade (?:da |de )?|parte de )?(?:esquerd[ao]|direit[ao]|cima|baixo)|embaixo|(?:em |na )?tela (?:cheia|inteira|toda)|(?:n?o |para o |pro )(?:outro|segundo) monitor|(?:n?a |para a |pra )(?:outra|segunda) tela)';
const ONE = new RegExp(`^(?:(?:colo[cq]\\w+|bot[ae]\\w*|deix\\w+|p[oe]e?|ponha|jog\\w+|mand[ae]\\w*|mov[ae]\\w*|arrast\\w+|abr\\w+|organiz\\w+)\\s+)?(?:(?:a janela d[eoa]|o|a|os|as|janela d[eoa]|minha?s?|meu)\\s+)*(.+?)\\s+(${POS})$`);
const place = (s) => PLACE.find(([re]) => re.test(s.replace(/^(la|ali|ai) /, '')))?.[1] ?? (/esquerd/.test(s) ? 'esquerda' : /direit/.test(s) ? 'direita' : /cima/.test(s) ? 'cima' : /baixo/.test(s) ? 'baixo' : null);
const NOT_WINDOW = /\b(volume|som|musica|emails?|branch|commit|celular|telefone|projeto|brilho|texto|botao|menu|css|codigo|carro|rua|vira|politica|partido|mao|foto|imagem|barra de tarefas)\b/;

/** @returns {{ acao: 'organizar', janelas: { alvo: string, lugar: string }[] }|null} */
export function windowsRequest(text) {
  const t = stripHead(normalize(stripWakeWord(text)).replace(/[.!?]+$/, '')).replace(/^que (voce )?/, '').replace(/\s*\b(por favor|pra mim|para mim|agora)$/, '');
  if (NOT_WINDOW.test(t) || /\bnao\b/.test(t)) return null;
  // "Agora coloca ele na minha tela": traz para a frente o que acabou de abrir
  const front = t.replace(/\s+(por favor|(?:pra|para) mim|agora)$/, '').match(/^(?:(?:e|ai|agora) )*(?:coloc\w+|bot[ae]\w*|p[oo]e|mostr\w+|deix\w+|tra[zg]\w*|pass\w*|jog\w+) (?:(?:o|a|meu|minha) )*(.+?) (?:aqui )?(?:n?a|pra|para)(?: a)?(?: minha)? (?:tela|frente)(?: (?:pra|para) mim)?$/)?.[1];
  const opened = lastOpened();
  if (opened && /^(?:(?:e|ai|agora) )*(?:coloc|bot[ae]|p[oo]e|mostr|deix|tra[zg]|pass|jog)\w* (?:aqui )?(?:n?a|pra|para)(?: a)? (?:minha (?:tela|frente)|frente|tela)$/.test(t.replace(/,/g, '').replace(/\s+(por favor|(?:pra|para) mim|agora)$/, ''))) return { acao: 'organizar', janelas: [{ alvo: opened, lugar: 'frente' }] };
  if (front && opened && (/^(ele|ela|isso)$/.test(front) || normalize(opened).startsWith(front) || front.startsWith(normalize(opened)))) return { acao: 'organizar', janelas: [{ alvo: opened, lugar: 'frente' }] };
  const alone = t.match(/^(maximiz\w+|minimiz\w+|restaur\w+)\s+(?:(?:a janela d[eoa]|o|a|meu|minha)\s+)*(.+)$/);
  if (alone && !/^(tudo|todas?|as janelas|janelas|tela)/.test(alone[2])) return { acao: 'organizar', janelas: [{ alvo: alone[2], lugar: alone[1].startsWith('max') ? 'cheia' : alone[1].startsWith('min') ? 'minimizada' : 'normal' }] };
  const parts = t.split(new RegExp(`(?<=${POS})\\s*(?:,\\s*(?:e\\s+)?|\\s+e\\s+(?:tambem\\s+)?|\\s*;\\s*|\\s+)`)).map((p) => p.replace(/^(e|depois|ai)\s+/, '').trim()).filter(Boolean);
  if (!parts.length || parts.length > 4) return null;
  const janelas = parts.map((p) => { const m = p.match(ONE); return m && m[1].split(' ').length <= 4 ? { alvo: m[1].trim(), lugar: place(m[2]) } : null; });
  return janelas.every((j) => j?.lugar) ? { acao: 'organizar', janelas } : null;
}

const MOVE = `
Add-Type -AssemblyName System.Windows.Forms;
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
namespace JarvisJanela {
[StructLayout(LayoutKind.Sequential)] public struct R { public int l, t, r, b; }
public static class J {
${FILL_CODE}
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int s);
  // As bordas invisíveis do Windows 10 e 11 deixariam um vão entre as janelas
  public static bool Put(IntPtr h, int x, int y, int w, int t) {
    ShowWindow(h, 9); R o, v; GetWindowRect(h, out o);
    if (DwmGetWindowAttribute(h, 9, out v, 16) != 0) v = o;
    int l = v.l - o.l, c = v.t - o.t, r = o.r - v.r, b = o.b - v.b;
    SetWindowPos(h, IntPtr.Zero, x - l, y - c, w + l + r, t + c + b, 0x0040); System.Threading.Thread.Sleep(250);
    // Programa com largura mínima passa do meio, mas foi para o lugar certo
    GetWindowRect(h, out o); return Math.Abs(o.l - (x - l)) <= 40 && Math.Abs(o.t - (y - c)) <= 40;
  }
} }
'@;
[void][JarvisJanela.J]::SetProcessDPIAware();
${WINDOW_LIST}
$out=@(); $usadas=@();
foreach ($j in (ConvertFrom-Json $env:JARVIS_JANELAS)) {
  $w=$null;
  foreach ($n in $j.nomes) { $w=$janelas | Where-Object { $usadas -notcontains $_.h -and (Casa $_ $n) } | Select-Object -First 1; if ($w) { break } }
  if ($w) { $usadas+=$w.h }
  if (!$w) { $out+=$false; continue }
  $h=[IntPtr]$w.h; $s=[Windows.Forms.Screen]::FromHandle($h); $a=$s.WorkingArea; $mw=[int]($a.Width/2); $mh=[int]($a.Height/2);
  switch ($j.lugar) {
    'esquerda' { $ok=[JarvisJanela.J]::Put($h,$a.X,$a.Y,$mw,$a.Height) } 'direita' { $ok=[JarvisJanela.J]::Put($h,$a.X+$mw,$a.Y,$a.Width-$mw,$a.Height) }
    'cima' { $ok=[JarvisJanela.J]::Put($h,$a.X,$a.Y,$a.Width,$mh) } 'baixo' { $ok=[JarvisJanela.J]::Put($h,$a.X,$a.Y+$mh,$a.Width,$a.Height-$mh) }
    'frente' { $ok=[JarvisLista.L]::Front($h); if ($w.p -notmatch '^(Notepad|powershell|pwsh|cmd|conhost|CalculatorApp|Taskmgr)$' -and $w.t -notmatch 'PowerShell') { [JarvisJanela.J]::Inteira($h) } }
    'cheia' { [JarvisJanela.J]::Inteira($h); $ok=$true } 'minimizada' { [void][JarvisJanela.J]::ShowWindow($h,6); $ok=$true } 'normal' { [void][JarvisJanela.J]::ShowWindow($h,9); $ok=$true }
    'outro' { $o=[Windows.Forms.Screen]::AllScreens | Where-Object { $_.DeviceName -ne $s.DeviceName } | Select-Object -First 1; if ($o) { $b=$o.WorkingArea; $ok=[JarvisJanela.J]::Put($h,$b.X,$b.Y,$b.Width,$b.Height) } else { $ok='um' } }
  }
  if ($ok -eq $false) { $ok='preso' }; $out+=$ok
}
ConvertTo-Json -Compress -InputObject @($out)`;

const SAID = { esquerda: 'na esquerda', direita: 'na direita', cima: 'em cima', baixo: 'embaixo', cheia: 'em tela cheia', minimizada: 'minimizado', normal: 'restaurado', outro: 'no outro monitor', frente: 'na sua frente' };
const capital = (s) => s.replace(/^./, (c) => c.toUpperCase());

/** @returns {Promise<string>} a resposta */
export async function runWindows({ janelas }, { run = powershell, apps = listApps, windows = process.platform === 'win32' } = {}) {
  if (!windows) return 'Isso só funciona no Windows.';
  const list = await apps().catch(() => []);
  const wanted = janelas.map((j) => {
    const [app] = findApp(j.alvo, list);
    return { ...j, nome: app?.nome ?? capital(j.alvo), nomes: [...new Set([app?.nome, j.alvo].filter(Boolean))].map((n) => n.replace(/[^\p{L}\p{N} .+#-]/gu, '')) };
  });
  const done = [JSON.parse(await run(MOVE, { JARVIS_JANELAS: JSON.stringify(wanted.map(({ nomes, lugar }) => ({ nomes, lugar }))) }))].flat();
  const ok = wanted.filter((_, i) => done[i] === true).map((j) => `${j.nome} ${SAID[j.lugar]}`);
  const missing = wanted.filter((_, i) => done[i] === false).map((j) => j.nome);
  return [
    ok.length ? `Pronto: ${ok.join(' e ')}.` : '',
    missing.length ? `${missing.join(' e ')} não ${missing.length > 1 ? 'estão abertos' : 'está aberto'}. Peça para abrir e depois para organizar.` : '',
    done.includes('preso') ? 'Uma das janelas não aceitou mudar de lugar.' : '',
    done.includes('um') ? 'Só encontrei um monitor ligado.' : '',
  ].filter(Boolean).join(' ');
}
