import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { handsOff } from '../utils/hands-off.js';
import { powershell } from './apps.js';
import { readVoiceConfig } from '../voice/config.js';
import { browserName, openWeb, ownBrowser, rememberTabs } from './web.js';
import { WINDOW_LIST } from './window-list.js';
import { drop, recall } from '../voice/context.js';

/**
 * "Fecha as três primeiras abas do Brave", "fecha a aba do YouTube". Usa o botão
 * de fechar da própria aba, sem teclado nem mouse e sem trazer a janela para a
 * frente. Os títulos não vão à IA nem a log.
 */
const PROCESS = { brave: 'brave', chrome: 'chrome', edge: 'msedge', opera: 'opera' };
const NUMBERS = { uma: 1, um: 1, duas: 2, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const ORDER = { primeira: 0, segunda: 1, terceira: 2, quarta: 3, quinta: 4, sexta: 5, setima: 6, oitava: 7, nona: 8, decima: 9 };
const N = `\\d{1,2}|${Object.keys(NUMBERS).join('|')}`;
const TALK_MS = 2 * 60 * 1000;
export const forgetTabs = () => drop('abas');

/** @returns {{ acao: 'fechar'|'listar'|'nova', navegador?: string, quais?: object }|null} */
export function tabsRequest(text, now = Date.now()) {
  const all = normalize(stripWakeWord(String(text))).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const about = /\b(abas?|guias?)\b/.test(all);
  const talk = recall('abas', now, TALK_MS);
  const going = Boolean(talk);
  if ((!about && !going) || /\bnao\b|\b(planilha|excel|terminal|painel|celular|telefone)\b/.test(all) || all.split(' ').length > 30) return null;
  const navegador = all.match(/\b(brave|chrome|edge|opera)\b/)?.[1] ?? (going ? talk.navegador : undefined);
  const base = navegador ? { navegador } : {};
  const at = all.search(about ? /\b(fech|encerr|tir|elimin|apag|exclu|delet|remov)\w*/ : /\b(fech|encerr|tir|elimin)\w*/);
  if (at < 0) {
    if (!about) return null;
    if (/\b(quantas|quais)\b/.test(all) && !/\b(abr|pesquis|clic)\w*/.test(all)) return { acao: 'listar', ...base };
    if (/^(?:\w+ ){0,3}abr\w* (?:uma |mais uma )?(?:nova|outra) (?:aba|guia) (?:n?o|do) (?:brave|chrome|edge|opera)(?: (?:para|pra) mim| por favor)*$/.test(all)) return { acao: 'nova', ...base };
    return null;
  }
  const t = all.slice(at);
  const count = (m) => Number(m) || NUMBERS[m];
  const ask = (quais) => ({ acao: 'fechar', ...base, quais });
  const first = t.match(new RegExp(`\\b(?:(${N}) (primeir|ultim)as|(primeir|ultim)as (${N}))\\b`));
  if (first) return ask({ [(first[2] ?? first[3]) === 'primeir' ? 'primeiras' : 'ultimas']: count(first[1] ?? first[4]) });
  const nth = [...t.matchAll(new RegExp(`\\b(${Object.keys(ORDER).join('|')})\\b`, 'g'))].map((m) => ORDER[m[1]]);
  if (nth.length && !/\bfeira\b/.test(t)) return ask({ ordem: nth });
  if (/\bultima\b/.test(t)) return ask({ ultimas: 1 });
  if (!about) return null;
  if (/\b(outras|resto|demais)\b|\b(menos|so nao|exceto) (essa|esta|a atual|a que)/.test(t)) return ask({ outras: true });
  if (/\btodas\b/.test(t)) return ask({ todas: true });
  const nome = t.match(/\b(?:abas?|guias?) (?:d[aeo]s? |que (?:tem|esta|ta) (?:o |a |no |na )?|com (?:o |a )?)(.+?)(?: (?:n?o|do) (?:brave|chrome|edge|opera))?(?: (?:para|pra) mim| por favor| ai| la)*$/)?.[1];
  if (nome && !PROCESS[nome]) return ask({ nome: nome.replace(/^(?:o|a) /, '') });
  return null;
}

const SCRIPT = `${WINDOW_LIST}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $o=$env:JARVIS_ABAS | ConvertFrom-Json;
$A=[Windows.Automation.AutomationElement]; $C=[Windows.Automation.ControlType];
function Tipo($t) { New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,$t) }
function Sair($e,$x=@{}) { $x.estado=$e; ConvertTo-Json -Compress -Depth 4 $x; exit }
$w=$janelas | Where-Object { !$_.painel -and $_.p -match '^(brave|chrome|msedge|opera)$' -and (!$o.processo -or $_.p -eq $o.processo) -and (!$o.h -or "$($_.h)" -eq $o.h) } | Select-Object -First 1; if (!$w) { Sair 'sem-janela' }
$raiz=$A::FromHandle($w.h);
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;namespace JarvisTela{public static class T{[DllImport("shell32.dll")]static extern int SHQueryUserNotificationState(out int s);[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int c);public static bool Cheia(){int s;return SHQueryUserNotificationState(out s)==0&&s>=2&&s<=4;}}}';
function Abas { @($raiz.FindAll('Descendants',(Tipo $C::TabItem)) | Where-Object { $_.Current.ClassName -match 'Tab$' }) }
function Escolhida($a) { $s=$null; if ($a.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$s)) { $s.Current.IsSelected } else { $false } }
$abas=@(Abas); if (!$abas.Count) { Sair 'sem-abas' }
if ($o.op -eq 'ir') { $raizes=@($janelas | Where-Object { !$_.painel -and $_.p -match '^(brave|chrome|msedge|opera)$' -and (!$o.processo -or $_.p -eq $o.processo) })
  foreach ($j in $raizes) { $raiz=$A::FromHandle($j.h); foreach ($a in (Abas)) { if ($a.Current.Name -notmatch $o.padrao) { continue }
    $f=Frente; $cheia=[JarvisTela.T]::Cheia(); if ($cheia -and $f -and "$($f.h)" -eq "$($j.h)") { Sair 'ok' @{ atras=$false } } # mudar de aba tiraria o vídeo da tela cheia
    $s=$null; if (!(Escolhida $a) -and $a.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$s)) { $s.Select() }
    if (!$cheia) { [void][JarvisLista.L]::Front($j.h); [void][JarvisTela.T]::ShowWindow($j.h,3) }; Sair 'ok' @{ atras=[bool]$cheia } } }
  Sair 'sem-aba' }
if ($o.op -eq 'listar') { Sair 'ok' @{ h="$($w.h)"; processo=$w.p; abas=@($abas | ForEach-Object { @{ nome=$_.Current.Name; atual=[bool](Escolhida $_) } }) } }
# Confere que cada aba ainda é a que a pessoa ouviu antes de fechar a primeira
foreach ($x in $o.alvos) { if ($x.i -ge $abas.Count -or !$abas[$x.i].Current.Name.StartsWith($x.nome)) { Sair 'mudou' @{ fechadas=0 } } }
$antes=$abas | Where-Object { Escolhida $_ } | Select-Object -First 1; $n=0;
foreach ($x in $o.alvos) { $a=$abas[$x.i]; $b=$null;
  for ($k=0; $k -lt 12 -and !$b; $k++) { $b=$a.FindAll('Descendants',(Tipo $C::Button)) | Where-Object { $_.Current.ClassName -match 'CloseButton' -or $_.Current.Name -match '^(Fechar|Close)' } | Select-Object -First 1
    if (!$b) { if ($k -eq 0) { $s=$null; if ($a.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$s)) { $s.Select() } }; Start-Sleep -Milliseconds 120 } }
  if (!$b) { Sair 'nao-fechou' @{ fechadas=$n } }
  $id=$a.GetRuntimeId() -join '.'; $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); $foi=$false;
  for ($k=0; $k -lt 15 -and !$foi; $k++) { Start-Sleep -Milliseconds 120; try { $foi=!(Abas | Where-Object { ($_.GetRuntimeId() -join '.') -eq $id }) } catch { $foi=![JarvisLista.L]::Open($w.h) } }
  if (!$foi) { Sair 'nao-fechou' @{ fechadas=$n } }; $n++ }
try { $s=$null; if ($antes -and $antes.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$s)) { $s.Select() } } catch {}
Sair 'ok' @{ fechadas=$n }`;
/** O site já está em uma aba desse navegador? Vai até ela, sem abrir outra. @returns {Promise<true|'atras'|false>} */
export async function goToTab(nome, navegador, { largo = false, drive = driveTabs, windows = process.platform === 'win32' } = {}) {
  if (!windows || handsOff() && drive === driveTabs) return false;
  const name = nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // `largo`: "My project ・ Render Dashboard" também é o Render
  const wide = largo ? `|[-–—|・·•:] ${name}( [^\\s-–—|・·•:]+){0,2}$` : '';
  const r = await drive({ op: 'ir', processo: PROCESS[navegador], padrao: `^(\\(\\d+\\) )?${name}( [-–—|].*)?$|[-–—|/] ${name}( [-–—] .*)?$${wide}` }).catch(() => null);
  return r?.estado === 'ok' ? (r.atras ? 'atras' : true) : false;
}
/** Procura no navegador em que esse site abriria. */
export const siteTab = (nome, url, navegador) => goToTab(nome, navegador ?? ownBrowser(url) ?? readVoiceConfig().navegador);
export const driveTabs = async (order, { run = powershell } = {}) => JSON.parse(await run(SCRIPT, { JARVIS_ABAS: JSON.stringify(order) }, 40000));

const title = (s) => String(s).replace(/\s+[-–—]\s+(?:uso de mem[óo]ria|memory usage|reproduzindo|playing|[áa]udio|inativ|inactive).*$/iu, '').replace(/\s+/g, ' ').trim();
const short = (s) => { const t = title(s); return t.length > 45 ? `${t.slice(0, 42)}…` : t || 'sem título'; };
const key = (s) => normalize(s).replace(/[^a-z0-9]+/g, '');

/** Posições das abas que a pessoa disse. */
export function pickTabs(abas, quais) {
  const all = abas.map((_, i) => i);
  if (quais.primeiras) return all.slice(0, quais.primeiras);
  if (quais.ultimas) return all.slice(-quais.ultimas);
  if (quais.ordem) return [...new Set(quais.ordem)].filter((i) => i < abas.length).sort((a, b) => a - b);
  if (quais.outras) return all.filter((i) => !abas[i].atual);
  if (quais.todas) return all;
  return all.filter((i) => quais.nome && key(title(abas[i].nome)).includes(key(quais.nome)));
}

/** @returns {Promise<{ fala: string }|{ pergunta: string, pedido: object }>} */
export async function runTabs(r, { confirmed = false, drive = driveTabs, open = openWeb, windows = process.platform === 'win32', now = Date.now } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  const named = browserName(r.navegador);
  if (r.acao === 'nova') return { fala: (await open('https://www.google.com', { navegador: r.navegador })) ? `Abri outra aba no ${named}.` : `Não consegui abrir o ${named}.` };
  if (confirmed && r.alvos) return closing(r, drive);
  const seen = await drive({ op: 'listar', processo: PROCESS[r.navegador] });
  if (seen.estado !== 'ok') return { fala: seen.estado === 'sem-janela' ? `Não achei ${named ? `o ${named}` : 'nenhum navegador'} aberto.` : 'Não consegui ver as abas dessa janela.' };
  const abas = [seen.abas].flat();
  const navegador = Object.keys(PROCESS).find((id) => PROCESS[id] === seen.processo);
  const nome = browserName(navegador) ?? 'navegador';
  rememberTabs(navegador, now());
  if (r.acao === 'listar') return { fala: `O ${nome} tem ${abas.length === 1 ? 'uma aba' : `${abas.length} abas`}: ${abas.slice(0, 10).map((a, i) => `${i + 1}, ${short(a.nome)}`).join('; ')}.` };
  const picked = pickTabs(abas, r.quais);
  if (!picked.length) return { fala: r.quais.nome ? `Não achei uma aba com ${r.quais.nome} no ${nome}.` : `O ${nome} só tem ${abas.length === 1 ? 'uma aba' : `${abas.length} abas`}.` };
  const pedido = { ...r, navegador, h: seen.h, processo: seen.processo, alvos: picked.map((i) => ({ i, nome: abas[i].nome.slice(0, 60) })) };
  if (picked.length === 1 && abas.length > 1) return closing(pedido, drive);
  const every = picked.length === abas.length;
  return { pergunta: `Fecho ${picked.length === 1 ? 'a única aba' : `${every ? 'todas as' : 'estas'} ${picked.length} abas`} do ${nome}: ${picked.slice(0, 6).map((i) => short(abas[i].nome)).join('; ')}${picked.length > 6 ? ` e mais ${picked.length - 6}` : ''}?${every ? ' A janela fecha junto.' : ''}`, pedido };
}

async function closing(r, drive) {
  const res = await drive({ op: 'fechar', h: r.h, processo: r.processo, alvos: r.alvos });
  const n = res.fechadas ?? 0;
  if (res.estado === 'ok') return { fala: n === 1 ? `Fechei a aba ${short(r.alvos[0].nome)}.` : `Fechei ${n} abas.` };
  if (res.estado === 'mudou') return { fala: 'As abas mudaram enquanto eu perguntava, então não fechei nenhuma. Peça de novo.' };
  return { fala: n ? `Fechei ${n}, mas uma não quis fechar. Veja se a página está perguntando algo.` : 'Não consegui fechar. Veja se a página está perguntando algo.' };
}
