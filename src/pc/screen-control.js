import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { powershell } from './apps.js';
import { CODE } from './chat-window.js';
import { stripHead } from './requests.js';
import { driveVision, findText } from './vision.js';
import { WINDOW_LIST } from './window-list.js';

/**
 * "Clica em Entrar", "escreve oi no campo Pesquisar", "rola para baixo": mexe na
 * janela que está na frente (nunca no painel). O que está na tela só é usado
 * para achar o botão: não vai à IA, a log nem à conversa. Botão que envia, apaga
 * ou compra pergunta antes.
 */
const KEYS = {
  enter: [0x0d], esc: [0x1b], escape: [0x1b], tab: [0x09], espaco: [0x20], backspace: [0x08], delete: [0x2e], f5: [0x74], f11: [0x7a], home: [0x24], end: [0x23],
  'seta para baixo': [0x28], 'seta para cima': [0x26], 'seta para a direita': [0x27], 'seta para a esquerda': [0x25],
};
const COMBOS = [
  [/^(copia|copiar|copie)( isso| o texto)?$/, 0x43, 'Copiei.'], [/^(cola|colar|cole)( isso| o texto| ai| aqui)?$/, 0x56, 'Colei.'],
  [/^selecion\w+ tudo$/, 0x41, 'Selecionei tudo.'], [/^(desfaz|desfazer|desfaca)( isso)?$/, 0x5a, 'Desfiz.'], [/^(salva|salvar|salve) (o arquivo|o documento)$/, 0x53, 'Salvei.'],
  [/^(abr\w+ )?(uma )?nova aba$/, 0x54, 'Abri uma aba nova.'], [/^fech\w+ (a|essa|esta) (aba|guia)$/, 0x57, 'Fechei a aba.'],
  [/^(atualiz\w+|recarreg\w+) (a|essa|esta) (pagina|aba)$/, 0x52, 'Atualizei a página.'],
];
const CLICK = /^(?:da |de )?(?:um )?(?:(?:clic|cliq|clik)\w*|(?:aperta|aperte|apertar|toca|toque|tocar|seleciona|selecione|escolhe|escolha|marca|marque)(?= (?:n?[oa]s?|em|ali|la)\b))\s*(duas vezes|dois cliques|duplo)?\s*(?:(?:la|ali|ai)\s+)?(?:em cima d[eoa]\s+|n[oa]s?\s+|em\s+|o\s+|a\s+)?(?:(?:botao|link|aba|menu|opcao|item|icone|campo|texto|caixa|video|foto|perfil)\s+(?:(?:d[eoa]s?|que (?:diz|fala|esta escrito)|escrito|chamad[oa]|com o nome)\s+)?)?(.+)$/;
const NTH = /^(primeir|segund|terceir|quart|quint)[oa](?: (?:video|resultado|link|item|opcao))?(?: (?:da lista|da pagina|que aparece\w*))?$/;
const ORDER = { primeir: 0, segund: 1, terceir: 2, quart: 3, quint: 4 };
const RISKY = /^(envi\w+|mandar|send|public\w+|post(ar)?|exclu\w+|apag\w+|delet\w+|remov\w+|descart\w+|compr\w+|pag(ar|ue)|finaliz\w+|confirm\w+|transfer\w+|assin(ar|e)|aceit\w+|autoriz\w+|permitir|instalar|desinstalar|sair|encerrar|log ?out|sign out|buy|pay|delete|remove|submit|ligar|chamada)\b/;

/** @returns {object|null} */
export function screenRequest(text) {
  const said = stripWakeWord(String(text)).trim().replace(/[.!?]+$/, '');
  const t = stripHead(normalize(said).replace(/[.!?,]+$/, '')).replace(/\s+(por favor|pra mim|para mim|agora|ai na tela|na tela)$/, '');
  if (/\bnao\b/.test(t) || /\b(celular|telefone|extensao|agente|branch|commit|calendario|agenda|notion|tarefas?|e-?mails?)\b/.test(t)) return null;
  const scroll = t.match(/^(?:rol\w+|desc\w+|sob\w+|scroll)(?: (?:a|essa|esta) (?:pagina|tela|lista))?(?: (?:mais |um pouco |tudo |bastante )*)?(?:(?:para|pra) )?(?:o )?(baixo|cima|fim|final|topo|comeco)?(?: mais| um pouco)?$/);
  if (scroll && (/^(rol|scroll)/.test(t) || /pagina|tela|lista/.test(t))) return { acao: 'rolar', para: /^sob/.test(t) || /cima/.test(scroll[1] ?? '') ? 'cima' : /fim|final/.test(scroll[1] ?? '') ? 'fim' : /topo|comeco/.test(scroll[1] ?? '') ? 'topo' : 'baixo' };
  const key = t.match(/^(?:aperta|aperte|apertar|pressiona|pressione|da|de|tecla)\s+(?:um |o |a |no |na )?(?:tecla |botao )?(?:do teclado )?(enter|esc|escape|tab|espaco|backspace|delete|f5|f11|home|end|seta (?:para |pra )?(?:a )?(?:baixo|cima|direita|esquerda))$/)?.[1];
  if (key) return { acao: 'tecla', tecla: key.replace(/^seta (?:para |pra )?(?:a )?(baixo|cima)$/, 'seta para $1').replace(/^seta (?:para |pra )?(?:a )?(direita|esquerda)$/, 'seta para a $1') };
  if (/^(volta|voltar|volte)( (a|uma|para a) pagina( anterior)?)$/.test(t)) return { acao: 'voltar' };
  const combo = COMBOS.findIndex(([re]) => re.test(t));
  if (combo >= 0) return { acao: 'atalho', qual: combo };
  const field = said.match(/^(?:.{0,30}?\s)?(?:escrev|digit|coloc|bot|preench)\p{L}*\s+(.+?)\s+(?:n[oa]|dentro d[oa])\s+(?:campo|caixa|barra)(?:\s+(?:de|do|da)(?=\s))?(?:\s+(.+))?$/iu);
  if (field) return { acao: 'preencher', texto: field[1].replace(/^["“”']|["“”']$/g, ''), alvo: field[2] ?? '' };
  const click = t.match(CLICK);
  if (!click) return null;
  const alvo = click[2].replace(/^["“”']+|["“”']+$/g, '').replace(/^(que (diz|fala|esta escrito)|escrito) /, '').trim();
  if (!alvo || alvo.split(' ').length > 9 || /^(ele|ela|isso|la|ali|ai|aqui|video|musica|som|volume)$/.test(alvo)) return null;
  if (/^(n?(aquele|aquela|esse|essa|este|esta)|la)( (botao|link|item|negocio|coisa))?( (la|ai|ali|aqui))?$/.test(alvo)) return { acao: 'qual' };
  const nth = alvo.match(NTH) ?? t.match(/\b(primeir|segund|terceir|quart|quint)[oa] (?:video|resultado|link|item|opcao)\b/);
  return { acao: 'clicar', ...(nth ? { ordem: ORDER[nth[1]] } : { alvo }), ...(click[1] ? { duplo: true } : {}) };
}

const SCRIPT = `${CODE}
${WINDOW_LIST}
try {
if ($o.h) { $w=$janelas | Where-Object { "$($_.h)" -eq $o.h } | Select-Object -First 1 } else { $w=Frente }; if (!$w) { Sair 'sem-janela' }
$c::Use($w.h); $nome=$w.d; if (!$nome) { $nome=$w.p }
if (!$c::Front()) { Sair 'foco' }
if ($w.p -match '^(brave|chrome|msedge|opera|Discord|Code|Spotify|slack|Notion|Riot Client)$') { $c::Wake(5) }
function Itens { $n=0; foreach ($k in $o.tipos) { foreach ($i in $c::All($k)) { if ($i.r.r -gt $i.r.l -and $i.r.b -gt $i.r.t -and $i.r.l -lt $b.r -and $i.r.r -gt $b.l -and $i.r.t -lt $b.b -and $i.r.b -gt $b.t) { [pscustomobject]@{ i=$i; k=$k }; if (++$n -ge 900) { return } } } } }
$b=$c::Bounds();
switch ($o.op) {
  'listar' { $x=@(Itens | ForEach-Object { @{ n=$_.i.nome.Substring(0,[Math]::Min(160,$_.i.nome.Length)); k=$_.k; l=$_.i.r.l; t=$_.i.r.t; w=($_.i.r.r-$_.i.r.l); a=($_.i.r.b-$_.i.r.t) } }); Sair 'ok' @{ h="$($w.h)"; janela=$nome; l=$b.l; t=$b.t; largura=($b.r-$b.l); itens=$x } }
  'clicar' {
    $a=Itens | Where-Object { $_.k -eq $o.item.k -and $_.i.nome.StartsWith($o.item.n) } | Sort-Object { [Math]::Abs($_.i.r.l-$o.item.l)+[Math]::Abs($_.i.r.t-$o.item.t) } | Select-Object -First 1; if (!$a) { Sair 'sumiu' }
    if ($o.texto) { if ($c::Fill($a.i,$o.texto)) { Sair 'ok' } else { Sair 'nao-escreveu' } }
    $ok=$c::Click($a.i); if ($ok -and $o.duplo) { Start-Sleep -Milliseconds 60; $ok=$c::Click($a.i) }; if (!$ok) { $ok=$c::Press($a.i) }; if ($ok) { Sair 'ok' } else { Sair 'nao-clicou' } }
  'tecla' { $c::Key($o.tecla); Sair 'ok' @{ janela=$nome } }
  'atalho' { $c::Ctrl($o.tecla); Sair 'ok' @{ janela=$nome } }
  'voltar' { $c::Alt(0x25); Sair 'ok' }
  'rolar' { if ($o.para -eq 'fim') { $c::Ctrl(0x23) } elseif ($o.para -eq 'topo') { $c::Ctrl(0x24) } else { $c::Wheel($(if ($o.para -eq 'cima') { 720 } else { -720 })) }; Sair 'ok' }
}
} catch { Sair $(if ("$_" -match 'foco') { 'foco' } else { 'erro' }) }`;

/** @returns {Promise<object>} */
export const driveScreen = async (request, { run = powershell } = {}) => JSON.parse(await run(SCRIPT, { JARVIS_CONVERSA: JSON.stringify(request) }, 30000));

const CLICKABLE = [0, 5, 11, 19, 2, 13, 3, 7, 24, 4, 29, 31, 6, 20]; // botão, link, menu, aba, caixas, listas…; texto por último
const simple = (s) => normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** O item que a pessoa disse: igual, começo, todas as palavras. @returns {object|null} */
export function pickItem(items, alvo) {
  const want = simple(alvo);
  const words = want.split(' ');
  const score = ({ n }) => {
    const name = simple(n);
    if (!name) return 0;
    if (name === want) return 5;
    if (name.startsWith(`${want} `)) return 4;
    if (` ${name} `.includes(` ${want} `)) return name.length < 90 ? 3 : 2;
    if (words.length > 1 && words.every((w) => name.includes(w))) return 2;
    return want.length >= 4 && name.split(' ')[0].startsWith(want.slice(0, -1)) && name.length < want.length + 12 ? 1 : 0;
  };
  const ranked = items.map((i) => ({ i, s: score(i) })).filter((x) => x.s);
  ranked.sort((a, b) => b.s - a.s || CLICKABLE.indexOf(a.i.k) - CLICKABLE.indexOf(b.i.k) || a.i.t - b.i.t || a.i.l - b.i.l);
  return ranked[0]?.i ?? null;
}

/** "O primeiro vídeo": links grandes, no meio da página, de cima para baixo. */
export function nthItem({ itens, l, t, largura }, n) {
  // No YouTube, só vídeo tem duração no nome: anúncio não tem
  const videos = itens.filter((i) => i.k === 5 && /\b\d+ (minutos?|segundos?|horas?|minutes?|seconds?|hours?)\b/.test(i.n));
  const list = (videos.length ? videos : itens).filter((i) => i.k === 5 && i.n.length > 14 && i.l > l + largura * 0.08 && i.t > t + 150 && i.w > 120).sort((a, b) => a.t - b.t || a.l - b.l);
  return list.filter((i, x) => !x || i.n.slice(0, 30) !== list[x - 1].n.slice(0, 30))[n] ?? null;
}

const FAILS = { 'sem-janela': 'Não há nenhuma janela aberta para eu mexer.', foco: 'O Windows não me deixou usar essa janela. Clique nela uma vez e peça de novo.', sumiu: 'Esse item saiu da tela antes de eu clicar.', 'nao-clicou': 'Achei, mas não consegui clicar. Pode haver outra janela por cima.', 'nao-escreveu': 'Achei o campo, mas o texto não entrou.' };
const short = (s) => (s.length > 60 ? `${s.slice(0, 57)}…` : s);

/** @returns {Promise<{ fala: string, pergunta?: undefined }|{ pergunta: string, pedido: object }>} */
export async function runScreen(r, { confirmed = false, drive = driveScreen, vision = driveVision, windows = process.platform === 'win32' } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  const done = (res, fala) => ({ fala: res.estado === 'ok' ? fala : FAILS[res.estado] ?? 'Não consegui mexer nessa janela agora.' });
  switch (r.acao) {
    case 'qual': return { fala: 'Em qual? Diga o que está escrito nele, por exemplo: clica em Entrar.' };
    case 'rolar': return done(await drive({ op: 'rolar', para: r.para }), 'Pronto.');
    case 'tecla': return done(await drive({ op: 'tecla', tecla: KEYS[r.tecla][0] }), `Apertei ${r.tecla}.`);
    case 'atalho': return done(await drive({ op: 'atalho', tecla: COMBOS[r.qual][1] }), COMBOS[r.qual][2]);
    case 'voltar': return done(await drive({ op: 'voltar' }), 'Voltei a página.');
    default:
  }
  const filling = r.acao === 'preencher';
  if (confirmed && r.item) return done(await drive({ op: 'clicar', h: r.h, tipos: [r.item.k], item: r.item, duplo: r.duplo }), `Cliquei em ${short(r.item.n)}.`);
  if (confirmed && r.ponto) return done(await vision({ op: 'clicar', h: r.h, ...r.ponto }), `Cliquei em ${r.alvo}.`);
  const seen = await drive({ op: 'listar', tipos: filling ? [4, 3] : CLICKABLE });
  if (seen.estado !== 'ok') return done(seen);
  const itens = [seen.itens ?? []].flat();
  const item = filling ? pickItem(itens, r.alvo) ?? (itens.length === 1 || !r.alvo ? itens[0] : null) : r.ordem === undefined ? pickItem(itens, r.alvo) : nthItem({ ...seen, itens }, r.ordem);
  // O programa não conta os botões: procura o texto na imagem da janela, e pergunta porque pode ser só um texto parecido
  if (!item && !filling && r.alvo) {
    const image = await Promise.resolve(vision({ op: 'ler', h: seen.h })).catch(() => ({}));
    const ponto = findText(image.palavras ?? [], r.alvo);
    if (ponto) return { pergunta: `Vi “${r.alvo}” escrito na janela ${seen.janela}. Clico ali?`, pedido: { ...r, ponto, h: seen.h } };
  }
  if (!item) return { fala: filling ? `Não achei esse campo na janela ${seen.janela}.` : r.alvo ? `Não vi “${r.alvo}” na janela ${seen.janela}. Diga o nome como está escrito na tela.` : 'Não achei uma lista de resultados nessa janela.' };
  if (filling) return done(await drive({ op: 'clicar', h: seen.h, tipos: [item.k], item, texto: r.texto }), 'Escrevi. Para enviar, diga: aperta enter.');
  if (RISKY.test(simple(item.n))) return { pergunta: `Clico em “${short(item.n)}”, na janela ${seen.janela}?`, pedido: { ...r, item, h: seen.h } };
  return done(await drive({ op: 'clicar', h: seen.h, tipos: [item.k], item, duplo: r.duplo }), `Cliquei em ${short(item.n)}.`);
}

const TAP = `
Add-Type -AssemblyName System.Windows.Forms;
$u=Add-Type -PassThru -Name T -Namespace J -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, int d, IntPtr e);';
[void]$u::SetProcessDPIAware(); $p=ConvertFrom-Json $env:JARVIS_TOQUE; $b=[Windows.Forms.SystemInformation]::VirtualScreen;
[void]$u::SetCursorPos([int]($b.X+$p.x*($b.Width-1)),[int]($b.Y+$p.y*($b.Height-1)));
if ($p.rolar) { $u::mouse_event(0x800,0,0,[int]$p.rolar,[IntPtr]::Zero) } else { for ($i=0; $i -lt $p.vezes; $i++) { $u::mouse_event(2,0,0,0,[IntPtr]::Zero); $u::mouse_event(4,0,0,0,[IntPtr]::Zero); Start-Sleep -Milliseconds 60 } }`;

const part = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
/** Toque da pessoa na imagem da tela, pelo celular. @param {{ x: number, y: number, rolar?: number, duplo?: boolean }} p de 0 a 1 */
export async function tapScreen(p, { run = powershell } = {}) {
  if (!part(p?.x) || !part(p?.y)) return false;
  const rolar = Number.isFinite(p.rolar) ? Math.max(-1200, Math.min(1200, Math.round(p.rolar))) : 0;
  await run(TAP, { JARVIS_TOQUE: JSON.stringify({ x: p.x, y: p.y, rolar, vezes: p.duplo === true ? 2 : 1 }) });
  return true;
}
