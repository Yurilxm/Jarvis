import { normalize } from '../voice/intentMatcher.js';
import { powershell } from './apps.js';
import { CODE } from './chat-window.js';
import { WINDOW_LIST } from './window-list.js';

/**
 * Enxerga o que está escrito em uma janela que não conta os seus botões (jogos,
 * por exemplo), com o leitor de texto do próprio Windows. A imagem fica só na
 * memória: não vai a disco, à internet nem à IA. Ler não traz a janela para a
 * frente; clicar traz por um instante e devolve.
 */
const SCRIPT = `${CODE}
${WINDOW_LIST}
Add-Type -AssemblyName System.Drawing,System.Runtime.WindowsRuntime;
$u=Add-Type -PassThru -Name V -Namespace J -MemberDefinition '[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr d, uint f); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);';
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;namespace J{public static class Mouse{[StructLayout(LayoutKind.Sequential)]struct P{public int X,Y;}[DllImport("user32.dll")]static extern bool GetCursorPos(out P p);[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);public static int[] Onde(){P p;GetCursorPos(out p);return new[]{p.X,p.Y};}}}';
function Espera($op,$tipo) { $m=[WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1; $t=$m.MakeGenericMethod($tipo).Invoke($null,@($op)); [void]$t.Wait(15000); $t.Result }
function Foto($direto) {
  $b=$c::Bounds(); $w=$b.r-$b.l; $a=$b.b-$b.t; if ($w -lt 50 -or $a -lt 50) { return $null }
  $i=New-Object Drawing.Bitmap $w,$a; $g=[Drawing.Graphics]::FromImage($i);
  if ($direto) { $d=$g.GetHdc(); [void]$u::PrintWindow($w0,$d,2); $g.ReleaseHdc($d) } else { $g.CopyFromScreen($b.l,$b.t,0,0,$i.Size) }
  $g.Dispose(); $i }
function Vazia($i) { $x=$i.GetPixel([int]($i.Width/2),[int]($i.Height/2)).ToArgb(); foreach ($p in 1..9) { foreach ($q in 1..9) { if ($i.GetPixel([int]($i.Width*$p/10),[int]($i.Height*$q/10)).ToArgb() -ne $x) { return $false } } }; $true }
# Letra branca em botão colorido some na leitura normal: lê também só o vermelho e só o azul, em cinza
function Cor($i,$cor) {
  $m=New-Object Drawing.Bitmap ([int]($i.Width*$z)),([int]($i.Height*$z)); $g=[Drawing.Graphics]::FromImage($m); $g.InterpolationMode='HighQualityBicubic'; $at=New-Object Drawing.Imaging.ImageAttributes;
  if ($cor -ge 0) { $k=New-Object Drawing.Imaging.ColorMatrix; foreach ($q in 0..2) { foreach ($p in 0..2) { $k.Item($q,$p)=[single]$(if ($q -eq $cor) { 1 } else { 0 }) } }; $at.SetColorMatrix($k) }
  $g.DrawImage($i,(New-Object Drawing.Rectangle 0,0,$m.Width,$m.Height),0,0,$i.Width,$i.Height,[Drawing.GraphicsUnit]::Pixel,$at); $g.Dispose(); $m }
function Le($i) {
  [void][Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]; [void][Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]; [void][Windows.Graphics.Imaging.SoftwareBitmap,Windows.Foundation,ContentType=WindowsRuntime];
  $m=New-Object IO.MemoryStream; $i.Save($m,[Drawing.Imaging.ImageFormat]::Bmp); $m.Position=0;
  $d=Espera ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync([IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($m))) ([Windows.Graphics.Imaging.BitmapDecoder]);
  $s=Espera ($d.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap]);
  $e=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages(); if (!$e) { Sair 'sem-leitor' }
  $r=Espera ($e.RecognizeAsync($s)) ([Windows.Media.Ocr.OcrResult]);
  foreach ($l in $r.Lines) { $script:n++; foreach ($p in $l.Words) { @{ n=$p.Text; f=$n; l=[int]($p.BoundingRect.X/$z); t=[int]($p.BoundingRect.Y/$z); w=[int]($p.BoundingRect.Width/$z); a=[int]($p.BoundingRect.Height/$z) } } } }
try {
if ($o.processo) { $w=$janelas | Where-Object { $_.p -match $o.processo } | Select-Object -First 1 } elseif ($o.h) { $w=$janelas | Where-Object { "$($_.h)" -eq $o.h } | Select-Object -First 1 } else { $w=Frente }
if (!$w) { Sair 'sem-janela' }
$w0=$w.h; $c::Use($w0);
if ($o.op -eq 'clicar') { if (!$c::Front()) { Sair 'foco' }; Start-Sleep -Milliseconds 350; $b=$c::Bounds(); $ok=$c::ClickAt($b.l+$o.x,$b.t+$o.y); Start-Sleep -Milliseconds 200; if ($o.devolve) { $c::Return() }; Sair $(if ($ok) { 'ok' } else { 'nao-clicou' }) }
if ($o.op -eq 'escolher') {
  # Os quadros não têm nome: ele só aparece embaixo, com o mouse em cima. Clica apenas onde leu o nome certo
  function Chave($t) { ($t.ToLower() -replace '[^a-z0-9]','') -replace '0','o' -replace '[1l]','i' -replace '5','s' }
  if (!$c::Front()) { Sair 'foco' }; Start-Sleep -Milliseconds 400; $b=$c::Bounds(); $e=($b.r-$b.l)/$o.larg; $z=2; $n=0; $quer=Chave $o.nome; $antes=[J.Mouse]::Onde(); $achou=$null; $vistos=0;
  foreach ($px in $o.xs) {
    [void][J.Mouse]::SetCursorPos([int]($b.l+$px*$e),[int]($b.t+$o.y*$e)); Start-Sleep -Milliseconds 450; if (![JarvisLista.L]::Now().Equals([IntPtr]$w.h)) { Sair 'foco' }
    $i=Foto $false; $m=Cor $i (-1); $x=@(Le $m); $m.Dispose(); $i.Dispose();
    $perto=@($x | Where-Object { [Math]::Abs($_.l+$_.w/2-$px*$e) -lt 60*$e -and $_.t -gt ($o.y+45)*$e -and $_.t -lt ($o.y+90)*$e }); if ($perto.Count) { $vistos++ }
    if ($perto | Where-Object { (Chave $_.n) -ceq $quer }) { $achou=$px; break } }
  if ($achou -ne $null -and !$o.ensaio) { [void]$c::ClickAt([int]($b.l+$achou*$e),[int]($b.t+$o.y*$e)); Start-Sleep -Milliseconds 300 }
  [void][J.Mouse]::SetCursorPos($antes[0],$antes[1]); if ($o.devolve) { $c::Return() }; Sair $(if ($achou -ne $null) { 'ok' } else { 'nao-achei' }) @{ em=$achou; vistos=$vistos } }
if ($o.calado -and $u::IsIconic($w.h)) { Sair 'minimizada' }; $i=$null; if (!$u::IsIconic($w.h)) { $i=Foto $true; if ($i -and (Vazia $i)) { $i.Dispose(); $i=$null } }
if (!$i -and $o.calado) { Sair 'sem-imagem' }
if (!$i) { if (!$c::Front()) { Sair 'foco' }; Start-Sleep -Milliseconds 600; $i=Foto $false; if ($o.devolve) { $c::Return() } }
if (!$i) { Sair 'sem-imagem' }
$z=2; $n=0; $x=@(); foreach ($cor in -1,0,2) { $m=Cor $i $cor; $x+=@(Le $m); $m.Dispose() }; $i.Dispose(); Sair 'ok' @{ h="$($w.h)"; palavras=$x }
} catch { Sair $(if ("$_" -match 'foco') { 'foco' } else { 'erro' }) }`;

/** `escolher`: passa o mouse em cada ponto de `xs` (em uma janela de largura `larg`) e clica onde o nome lido for o pedido; `ensaio` não clica. @param {{ op: 'ler'|'clicar'|'escolher', nome?: string, xs?: number[], larg?: number, ensaio?: boolean, h?: string, processo?: string, x?: number, y?: number, devolve?: boolean, calado?: boolean }} order - `calado`: só olha; não traz a janela para a frente */
export const driveVision = async (order, { run = powershell } = {}) => {
  const r = JSON.parse(await run(SCRIPT, { JARVIS_CONVERSA: JSON.stringify(order) }, 40000));
  return r.palavras === undefined ? r : { ...r, palavras: [r.palavras].flat().filter(Boolean) };
};

const plain = (s) => normalize(s).replace(/[^a-z0-9]/g, '');
/** O leitor confunde letras em fonte de jogo ("J0GAR"). */
const alike = (s) => plain(s).replace(/0/g, 'o').replace(/[1l]/g, 'i').replace(/5/g, 's');

/** Onde está o texto pedido: palavras seguidas na mesma linha. O maior vence, porque botão é maior que legenda. @returns {{ x: number, y: number }|null} */
export function findText(words, wanted) {
  const want = String(wanted).split(/\s+/).map(alike).filter(Boolean);
  if (!want.length) return null;
  const hits = [];
  for (let i = 0; i + want.length <= words.length; i++) {
    const run = words.slice(i, i + want.length);
    if (run.every((p, k) => p.f === run[0].f && alike(p.n) === want[k])) {
      const l = run[0].l; const r = run.at(-1).l + run.at(-1).w;
      const alone = words.filter((p) => p.f === run[0].f).length === want.length;
      hits.push({ x: Math.round((l + r) / 2), y: Math.round(run[0].t + run[0].a / 2), a: Math.max(...run.map((p) => p.a)) + (alone ? 1000 : 0) });
    }
  }
  hits.sort((a, b) => b.a - a.a);
  return hits[0] ? { x: hits[0].x, y: hits[0].y } : null;
}
