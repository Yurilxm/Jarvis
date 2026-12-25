import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { powershell } from './apps.js';
import { CODE } from './chat-window.js';
import { findBrowser } from './web.js';

/**
 * "Exclui do ChatGPT a conversa capital da França": lê os títulos da barra
 * lateral, pergunta dizendo quais e só então apaga, uma a uma, pela página. Os
 * títulos não vão à IA nem a log. Lá não há lixeira: cada exclusão confere o
 * título na caixa de confirmação do próprio ChatGPT antes de aceitar.
 */
const SCRIPT = `${CODE}
try { $c::quieto=$true;
if (!$c::Launch($o.exe,'--new-window "https://chatgpt.com/"','chrome','Chrome_WidgetWin_1',$false)) { Sair 'nao-abriu' }; $c::Wake(5);
$acoes='^(A..es do chat|Chat actions|Open conversation options)';
function Conversas { $b=@($c::All(0) | Where-Object { $_.nome -match $acoes }); foreach ($l in $c::All(5)) { $y=($l.r.t+$l.r.b)/2; $x=$b | Where-Object { [Math]::Abs(($_.r.t+$_.r.b)/2-$y) -lt 9 -and $_.r.l -ge $l.r.l } | Select-Object -First 1; if ($x) { [pscustomobject]@{ nome=$l.nome; botao=$x } } } }
$a=@(); for ($i=0; $i -lt 30 -and !$a; $i++) { Start-Sleep -Milliseconds 500; $a=@(Conversas) }
if (!$a) { Sair 'sem-conversas' }; Start-Sleep -Milliseconds 700;
if ($o.op -eq 'listar') { Sair 'ok' @{ nomes=@(Conversas | ForEach-Object { $_.nome }) } }
$feitas=@();
foreach ($nome in $o.nomes) {
  $a=@(Conversas | Where-Object { $_.nome -ceq $nome }); if (!$a) { Sair 'sumiu' @{ feitas=$feitas } }; $antes=$a.Count
  $x=$null; for ($k=0; $k -lt 3 -and !$x; $k++) { if ($k) { $c::Key(0x1B); Start-Sleep -Milliseconds 500 }
    # Espera a lista parar: ela se reordena enquanto a página carrega
    $y=-1; for ($i=0; $i -lt 10; $i++) { $a=@(Conversas | Where-Object { $_.nome -ceq $nome }); if ($a -and $a[0].botao.r.t -eq $y) { break }; if ($a) { $y=$a[0].botao.r.t }; Start-Sleep -Milliseconds 300 }
    if (!$a) { Sair 'sumiu' @{ feitas=$feitas } }; $c::Tap($a[0].botao); $x=$c::Wait(11,'^(Excluir|Delete)$',-99999,2500) } if (!$x) { Sair 'sem-botao' @{ feitas=$feitas } }
  [void]$c::Press($x); $sim=$c::Wait(0,'^(Excluir|Delete)( (chat|conversa))?$',-99999,4000); if (!$sim) { Sair 'sem-botao' @{ feitas=$feitas } }
  $texto=(@($c::All(20)) | Where-Object { [Math]::Abs($_.r.t-$sim.r.t) -lt 260 -and $_.r.l -gt 330 } | ForEach-Object { $_.nome }) -join ' ';
  if (!$texto.Contains($nome)) { $c::Key(0x1B); Sair 'outra-conversa' @{ feitas=$feitas } }
  if ($o.ensaio) { $c::Key(0x1B); Start-Sleep -Milliseconds 700; $feitas+=$nome; continue }
  [void]$c::Press($sim); $ok=$false; for ($i=0; $i -lt 16 -and !$ok; $i++) { Start-Sleep -Milliseconds 500; $ok=@(Conversas | Where-Object { $_.nome -ceq $nome }).Count -lt $antes }
  if (!$ok) { Sair 'nao-apagou' @{ feitas=$feitas } }; $feitas+=$nome }
Sair 'ok' @{ feitas=$feitas }
} catch { Sair 'erro' }`;

/** @param {{ op: 'listar'|'apagar', nomes?: string[], ensaio?: boolean }} order */
export async function driveChatGpt(order, { run = powershell, find = findBrowser } = {}) {
  const exe = find('chrome');
  if (!exe) return { estado: 'sem-navegador' };
  const go = async () => JSON.parse(await run(SCRIPT, { JARVIS_CONVERSA: JSON.stringify({ ...order, exe }) }, 90000));
  let r = await go();
  if (r.estado === 'sem-conversas') r = await go(); // a página às vezes não termina de carregar; aqui nada foi clicado ainda
  return { ...r, nomes: [r.nomes ?? []].flat(), feitas: [r.feitas ?? []].flat() };
}

const NUMBERS = { zero: 0, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const LOOSE = /^(o|a|os|as|e|x|de|da|do|das|dos|que|eh|em|no|na|um|uma|vezes|por|para|com)$/;
const words = (s) => normalize(s).replace(/(\d)\s*x\s*(?=\d)/g, '$1 ').split(/[^a-z0-9]+/).map((w) => String(NUMBERS[w] ?? w)).filter((w) => w && !LOOSE.test(w));

/** Títulos ditos na frase, com as palavras seguidas: "7x8" não acha "9 vezes 9". */
export function titlesIn(said, titles) {
  const heard = ` ${words(said).join(' ')} `;
  return titles.filter((t) => { const w = words(t); return w.length && heard.includes(` ${w.join(' ')} `); });
}

const GPT = /\b(chat ?g[pb]t|chat de pt|gpt)\b/;
/** @returns {{ acao: 'apagar', dito: string }|null} */
export function chatGptRequest(text) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said);
  if (!GPT.test(t) || !/\b(exclu\w*|apag\w*|delet\w*|remov\w*)\b/.test(t) || /\bnao (exclu|apag|delet|remov)\w*|\b(whats\w*|discord|notion|agenda|e-?mails?|aba|commit)\b/.test(t)) return null;
  if (/^(como|por ?que|da para|tem como)\b/.test(t) || /\b(pergunt\w*|escrev\w*|digit\w*)\b/.test(t)) return null;
  return { acao: 'apagar', dito: said.slice(0, 600) };
}

const FAILS = {
  'sem-navegador': 'Não achei o Chrome neste computador.', 'nao-abriu': 'O Chrome demorou para abrir. Peça de novo em instantes.', 'sem-conversas': 'Não achei suas conversas no ChatGPT. Veja se a conta está aberta no Chrome.',
  sumiu: 'Essa conversa não está mais na lista.', 'sem-botao': 'Não achei o botão de excluir do ChatGPT.', 'outra-conversa': 'O ChatGPT ia excluir outra conversa, então parei.', 'nao-apagou': 'Pedi para excluir, mas a conversa continua na lista.',
};
const short = (s) => (s.length > 50 ? `${s.slice(0, 47)}…` : s);

/** @returns {Promise<{ fala: string }|{ pergunta: string, pedido: object }>} */
export async function runChatGpt(r, { confirmed = false, drive = driveChatGpt, windows = process.platform === 'win32' } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  const failed = (res) => FAILS[res.estado] ?? 'Não consegui mexer no ChatGPT agora.';
  if (!confirmed || !r.nomes) {
    const res = await drive({ op: 'listar' });
    if (res.estado !== 'ok') return { fala: failed(res) };
    const nomes = titlesIn(r.dito, res.nomes);
    if (!nomes.length) return { fala: `Não reconheci o nome da conversa. As mais recentes são: ${res.nomes.slice(0, 8).map(short).join('; ')}. Diga, por exemplo: exclui a conversa ${short(res.nomes[0])} do ChatGPT.` };
    return { pergunta: `Excluo do ChatGPT ${nomes.length === 1 ? 'a conversa' : `estas ${nomes.length} conversas`}: ${nomes.map((n) => `“${short(n)}”`).join(', ')}? Lá não tem lixeira, então não dá para desfazer.`, pedido: { ...r, nomes } };
  }
  const res = await drive({ op: 'apagar', nomes: r.nomes });
  const n = res.feitas?.length ?? 0;
  if (res.estado === 'ok') return { fala: n === 1 ? 'Pronto, excluí a conversa do ChatGPT.' : `Pronto, excluí as ${n} conversas do ChatGPT.` };
  return { fala: `${n ? `Excluí ${n} de ${r.nomes.length}. ` : ''}${failed(res)}` };
}
