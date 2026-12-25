import { readVoiceConfig, updateVoiceConfig } from '../voice/config.js';
import { powershell } from './apps.js';
import { CODE } from './chat-window.js';
import { findBrowser, openWeb } from './web.js';

/**
 * Salva o compromisso no Google Agenda pela página já preenchida, no navegador
 * em que a pessoa está com a conta aberta. Só aperta Salvar se o título na
 * tela for o pedido, e só diz que salvou quando a página de edição fecha.
 */
const PROCESS = { brave: 'brave', chrome: 'chrome', edge: 'msedge', opera: 'opera' };

const SAVE = `${CODE}
try {
$ed='(Detalhes do evento|Event details)'; $ok=$false;
for ($i=0; $i -lt 40; $i++) { Start-Sleep -Milliseconds 400;
  if (!$c::Find($o.processo,'Chrome_WidgetWin_1')) { continue }; $t=$c::Title();
  if ($t -match $ed) { $ok=$true; break }
  if ($i -gt 6 -and $t -match '(Google (Agenda|Calendar)|Contas? do Google|Google Accounts|Fazer login|Sign in)') { if ($c::Front() -and $c::Title() -eq $t) { $c::Ctrl(0x57) }; Sair 'sem-conta' } }
if (!$ok) { Sair 'nao-abriu' }; if (!$c::Front()) { Sair 'foco' }; $c::Wake();
$b=$c::Wait(0,'^(Salvar|Save)$',-99999,8000); if (!$b) { Sair 'sem-botao' }
$campo=$c::All(4) | Where-Object { $c::Value($_) -eq $o.titulo } | Select-Object -First 1; if (!$campo) { Sair 'outro-titulo' }
if ($o.ensaio) { Sair 'ok' }
[void]$c::Press($b); for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 400; if ($c::Title() -notmatch $ed) { Sair 'ok' } }; Sair 'nao-salvou'
} catch { Sair $(if ("$_" -match 'foco') { 'foco' } else { 'erro' }) }`;

const drive = async (request) => JSON.parse(await powershell(SAVE, { JARVIS_CONVERSA: JSON.stringify(request) }, 45000)).estado;

/** @returns {Promise<{ estado: string, navegador?: string }>} */
export async function saveEvent(url, titulo, { open = openWeb, find = findBrowser, run = drive, config = readVoiceConfig, remember = updateVoiceConfig, ensaio = false } = {}) {
  const { navegadorAgenda, navegador } = config();
  const ids = [...new Set([navegadorAgenda, navegador, 'chrome', 'brave', 'edge', 'opera'])].filter((id) => PROCESS[id] && find(id));
  let estado = 'sem-navegador';
  for (const id of ids) {
    if (!(await open(url, { navegador: id }))) continue;
    try { estado = await run({ processo: PROCESS[id], titulo, ensaio }); } catch { estado = 'erro'; }
    if (estado === 'sem-conta') continue; // a conta está em outro navegador
    if (estado === 'ok' && navegadorAgenda !== id) remember({ navegadorAgenda: id });
    return { estado, navegador: id };
  }
  return { estado };
}

const ERASE = `${CODE}
try {
$data=[regex]::Escape($o.data); $nome='(^|, )' + [regex]::Escape($o.titulo) + '(,|$)';
function Meus { @($c::All(0) | Where-Object { $_.nome -match $data -and $_.nome -cmatch $nome -and $_.r.r -gt $_.r.l }) }
$ok=$false; for ($i=0; $i -lt 30 -and !$ok; $i++) { Start-Sleep -Milliseconds 400; if ($c::Find($o.processo,'Chrome_WidgetWin_1')) { $ok=$c::Title() -match 'Google (Agenda|Calendar)' } }
if (!$ok) { Sair 'nao-abriu' }; if (!$c::Front()) { Sair 'foco' }; $c::Wake();
$a=@(); for ($i=0; $i -lt 20 -and !$a; $i++) { if ($i) { Start-Sleep -Milliseconds 400 }; $a=Meus }
if (!$a) { Sair 'nao-achou' }; if ($a.Count -gt 1) { Sair 'repetido' }
[void]$c::Press($a[0]); $x=$c::Wait(0,'^(Excluir evento|Delete event)$',-99999,8000); if (!$x) { Sair 'sem-botao' }
if ($o.ensaio) { $c::Key(0x1B); Sair 'ok' }
[void]$c::Press($x); for ($i=0; $i -lt 20; $i++) { Start-Sleep -Milliseconds 400; if (!(Meus)) { Sair 'ok' } }; Sair 'nao-apagou'
} catch { Sair $(if ("$_" -match 'foco') { 'foco' } else { 'erro' }) }`;

const erase = async (request) => JSON.parse(await powershell(ERASE, { JARVIS_CONVERSA: JSON.stringify(request) }, 45000)).estado;

/** Exclui pela página do dia. O Google guarda na lixeira da agenda por 30 dias. @returns {Promise<string>} */
export async function deleteEvent({ titulo, inicio }, { open = openWeb, run = erase, config = readVoiceConfig, ensaio = false } = {}) {
  const { navegadorAgenda, navegador } = config();
  const id = [navegadorAgenda, navegador, 'chrome'].find((x) => PROCESS[x]);
  const d = new Date(inicio);
  if (!(await open(`https://calendar.google.com/calendar/r/day/${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`, { navegador: id }))) return 'sem-navegador';
  const data = d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
  try { return await run({ processo: PROCESS[id], titulo, data, ensaio }); } catch { return 'erro'; }
}
