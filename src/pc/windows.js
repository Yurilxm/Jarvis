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

const MOVES = /\b(?:mov\w+|arrast\w+|movimen\w+|empurr\w+|lev[ae]\w*|desloc\w+|pux\w+)\b/;
const PUTS = /\b(?:colo[cq]\w+|bot[ae]\w*|deix\w+|p[oe]e?|ponha|jog\w+|mand[ae]\w*|pass\w*|joga)\b/;
const SIDE = '(?:esquerd[ao]|direit[ao]|cima|baixo|embaixo|alto|topo|superior|inferior|meio|centro)';
const TIED = '(?:(?:la|ali|ai|aqui|mais|bem|um pouco|um pouquinho|em|n?[ao]s?|para|pra|pro|d[aeo]|e|canto|lado|parte|metade) )*';
const WHERE = new RegExp(`(?:^| )${TIED}${SIDE}(?: ${TIED}${SIDE})?(?: (?:(?:d[ao]|n[ao]) )?(?:minha )?(?:tela|monitor))?$`);
const ANY = /^(?:(?:el[ea]|isso|ess[ae]|est[ae]|a|o|janela|janelinha|aqui|ai|que|voce|abriu|acabou|de|abrir|programa|aplicativo|agora) ?)*$/;
/** Onde pôr, sem mudar o tamanho: "no meio", "em cima na direita", "mais pra esquerda". */
function spot(s) {
  const v = /\b(?:cima|alto|topo|superior)\b/.test(s) ? 'cima' : /\b(?:baixo|embaixo|inferior)\b/.test(s) ? 'baixo' : '';
  const h = /\besquerd/.test(s) ? 'esquerda' : /\bdireit/.test(s) ? 'direita' : '';
  if (v && h) return `${v}-${h}`;
  if (/\b(?:meio|centro)\b/.test(s) && !v && !h) return 'meio';
  return v || h ? `${/\b(?:mais|um pouco|um pouquinho)\b/.test(s) ? 'passo' : 'mover'}-${v || h}` : null;
}
let moved = { at: 0 };
/** "Arrasta o bloco de notas pro meio", "coloca a calculadora em cima na direita", "mais pra esquerda". */
function moveOne(t, now) {
  const where = t.match(WHERE)?.[0];
  const lugar = where && spot(where);
  if (!lugar) return null;
  const rest = t.slice(0, t.length - where.length).trim();
  const verb = MOVES.test(rest) || PUTS.test(rest);
  if (!verb && !(/^passo-/.test(lugar) && !rest && now - moved.at < 3 * 60 * 1000)) return null;
  let alvo = rest.replace(/^(?:.*?\b)?(?:mov\w+|arrast\w+|movimen\w+|empurr\w+|lev[ae]\w*|desloc\w+|pux\w+|colo[cq]\w+|bot[ae]\w*|deix\w+|p[oe]e|ponha|jog\w+|mand[ae]\w*|pass\w*)\b ?/, '')
    .replace(/^(?:ess[ae]|est[ae]|a|aquel[ae]) janel\w+ (?:(?:que )?(?:voce )?(?:acabou de )?abri\w* )?/, '').replace(/^(?:(?:d?[aeo]|meu|minha|janela|programa) )+/, '').trim();
  if (ANY.test(alvo)) alvo = '';
  // "Coloca o Chrome na esquerda" divide a tela, como sempre; aqui, só o que é mover
  if (/^mover-/.test(lugar) && !MOVES.test(rest) && alvo) return null;
  return alvo.split(' ').length > 4 ? null : { alvo: alvo || (now - moved.at < 3 * 60 * 1000 && moved.alvo) || lastOpened() || '', lugar };
}

/** @returns {{ acao: 'organizar', janelas: { alvo: string, lugar: string }[] }|null} */
export function windowsRequest(text) {
  const t = stripHead(normalize(stripWakeWord(text)).replace(/[.!?]+$/, '')).replace(/^que (voce )?/, '').replace(/\s*\b(por favor|pra mim|para mim|agora)$/, '');
  if (NOT_WINDOW.test(t) || /\bnao\b/.test(t)) return null;
  const plain = t.replace(/[,;:]+/g, ' ').replace(/\s+/g, ' ').replace(/^(?:(?:e|ai|agora|entao|voce|consegue|pode|poderia|tem como|quero|queria|que) )+/, '');
  const list = plain.split(new RegExp(`(?<=\\b${SIDE}) e (?=(?:(?:colo|bot|mov|arrast|deix|p[oe]e|o |a )))`)).map((p, i) => moveOne(i && !PUTS.test(p) && !MOVES.test(p) ? `coloca ${p}` : p, Date.now()));
  if (list.length <= 4 && list.every(Boolean)) { moved = { at: Date.now(), alvo: list[0].alvo }; return { acao: 'organizar', janelas: list }; }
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
  /** Como está a janela, já fora de tela cheia: esquerda, topo, largura e altura do que se vê. */
  public static int[] Box(IntPtr h) { if (IsIconic(h) || FZoom(h)) { ShowWindow(h, 9); System.Threading.Thread.Sleep(250); } R v; if (DwmGetWindowAttribute(h, 9, out v, 16) != 0) GetWindowRect(h, out v); return new int[] { v.l, v.t, v.r - v.l, v.b - v.t }; }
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
  if (!$w -and !@($j.nomes).Count) { $w=Frente }
  if ($w) { $usadas+=$w.h }
  if (!$w) { $out+=$false; continue }
  $h=[IntPtr]$w.h; $s=[Windows.Forms.Screen]::FromHandle($h); $a=$s.WorkingArea; $mw=[int]($a.Width/2); $mh=[int]($a.Height/2);
  if ($j.lugar -match '^(meio|(cima|baixo)-(esquerda|direita)|(mover|passo)-[a-z]+)$') {
    # Mover não muda o tamanho, a não ser que a janela ocupe quase a tela toda: aí não haveria para onde ir
    $x=[JarvisJanela.J]::Box($h); $l=$x[2]; $t=$x[3]; if ($l -gt $a.Width*0.75) { $l=$(if ($j.lugar -eq 'meio') { [int]($a.Width*0.6) } else { $mw }) }; if ($t -gt $a.Height*0.8) { $t=$(if ($j.lugar -eq 'meio') { [int]($a.Height*0.7) } elseif ($j.lugar -match '^(cima|baixo)-') { $mh } else { $x[3] }) }
    $px=$x[0]; $py=$x[1]; $dx=[int]($a.Width*0.15); $dy=[int]($a.Height*0.15); $fx=$a.Right-$l; $fy=$a.Bottom-$t;
    if ($j.lugar -eq 'meio') { $px=$a.X+[int](($a.Width-$l)/2); $py=$a.Y+[int](($a.Height-$t)/2) }
    elseif ($j.lugar -match '^passo-') { switch -regex ($j.lugar) { 'esquerda' { $px-=$dx } 'direita' { $px+=$dx } 'cima' { $py-=$dy } 'baixo' { $py+=$dy } } }
    else { switch -regex ($j.lugar) { 'esquerda' { $px=$a.X } 'direita' { $px=$fx } 'cima' { $py=$a.Y } 'baixo' { $py=$fy } } }
    $px=[Math]::Max($a.X,[Math]::Min($px,$fx)); $py=[Math]::Max($a.Y,[Math]::Min($py,$fy));
    $ok=[JarvisJanela.J]::Put($h,$px,$py,$l,$t); [void][JarvisLista.L]::Front($h);
  }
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

const SAID = { esquerda: 'na esquerda', direita: 'na direita', cima: 'em cima', baixo: 'embaixo', cheia: 'em tela cheia', minimizada: 'minimizado', normal: 'restaurado', outro: 'no outro monitor', frente: 'na sua frente',
  meio: 'no meio da tela', 'cima-esquerda': 'em cima, na esquerda', 'cima-direita': 'em cima, na direita', 'baixo-esquerda': 'embaixo, na esquerda', 'baixo-direita': 'embaixo, na direita', 'mover-esquerda': 'na esquerda', 'mover-direita': 'na direita', 'mover-cima': 'em cima', 'mover-baixo': 'embaixo', 'passo-esquerda': 'mais para a esquerda', 'passo-direita': 'mais para a direita', 'passo-cima': 'mais para cima', 'passo-baixo': 'mais para baixo' };
const capital = (s) => s.replace(/^./, (c) => c.toUpperCase());

/** @returns {Promise<string>} a resposta */
export async function runWindows({ janelas }, { run = powershell, apps = listApps, windows = process.platform === 'win32' } = {}) {
  if (!windows) return 'Isso só funciona no Windows.';
  const list = await apps().catch(() => []);
  const wanted = janelas.map((j) => {
    const [app] = j.alvo ? findApp(j.alvo, list) : [];
    return { ...j, nome: app?.nome ?? (j.alvo ? capital(j.alvo) : 'A janela'), nomes: [...new Set([app?.nome, j.alvo].filter(Boolean))].map((n) => n.replace(/[^\p{L}\p{N} .+#-]/gu, '')) };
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
