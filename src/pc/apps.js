import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { editDistance, normalize, oneSlip } from '../voice/intentMatcher.js';
import { noteOpened } from './opened.js';
import { WINDOW_LIST } from './window-list.js';
import { notePower, pendingPower } from './shutdown.js';
import { handsOff } from '../utils/hands-off.js';
import { showProgram } from './show.js';
import { soundKey } from '../workspace/mention.js';

/**
 * Programas, jogos e pastas deste computador. Só abre o que o Windows já
 * lista: o nome falado escolhe um item, nunca vira caminho nem comando.
 */
const TTL_MS = 10 * 60 * 1000;
const PS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];

/** O Windows recusa linha de comando com mais de 32 mil letras: script comprido vai em pedaços, por variável de ambiente. */
const LONG = 24000;
export function packScript(script) {
  if (script.length <= LONG) return { command: script, parts: {} };
  const parts = {};
  for (let i = 0; i * LONG < script.length; i++) parts[`JARVIS_SCRIPT_${i}`] = script.slice(i * LONG, (i + 1) * LONG);
  return { command: `$partes=${Object.keys(parts).map((k) => `$env:${k}`).join('+')}; . ([scriptblock]::Create($partes))`, parts };
}

/** Roda um script fixo. Dado de fora entra só por variável de ambiente. */
export function powershell(script, env = {}, timeout = 20000) {
  if (handsOff()) return Promise.reject(new Error('Desligado nos testes.'));
  const { command, parts } = packScript(script);
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', [...PS, `[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ErrorActionPreference='Stop';${command}`], { windowsHide: true, timeout, encoding: 'utf-8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...env, ...parts } },
      (err, stdout) => (err ? reject(new Error('O Windows não respondeu a esse pedido.')) : resolve(stdout.trim())));
  });
}

const LIST = `
$r=@(Get-StartApps | ForEach-Object { @{ n=$_.Name; a=$_.AppID } });
$d=@([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('CommonDesktopDirectory')) | Where-Object { $_ };
$r+=@(Get-ChildItem -LiteralPath $d -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.lnk','.url' } | ForEach-Object { @{ n=$_.BaseName; f=$_.FullName } });
$s=(Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam' -ErrorAction SilentlyContinue).SteamPath;
ConvertTo-Json -Compress -InputObject @{ apps=$r; steam="$s" }`;

/** Jogos instalados na Steam, mesmo sem atalho. */
function steamGames(root) {
  if (!root) return [];
  let libraries = [root];
  try {
    libraries = [...fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf-8').matchAll(/"path"\s+"([^"]+)"/g)].map((m) => m[1].replaceAll('\\\\', '\\'));
  } catch { /* só a pasta principal */ }
  return libraries.flatMap((lib) => {
    const dir = path.join(lib, 'steamapps');
    try {
      return fs.readdirSync(dir).filter((f) => /^appmanifest_\d+\.acf$/.test(f)).map((f) => {
        const text = fs.readFileSync(path.join(dir, f), 'utf-8');
        return { nome: text.match(/"name"\s+"([^"]+)"/)?.[1], uri: `steam://rungameid/${f.match(/\d+/)[0]}`, jogo: true };
      }).filter((g) => g.nome && !/redistributable|proton|steam linux/i.test(g.nome));
    } catch {
      return [];
    }
  });
}

const NOISE = /desinstal|uninstall|\b(readme|leia-?me|help|ajuda|manual|faqs?|documentation|release notes|website|support center|modules docs)\b/i;

let cache = { at: 0, list: [] };
/** @returns {Promise<{ nome: string, appId?: string, arquivo?: string, uri?: string, jogo?: boolean }[]>} */
export async function listApps({ now = Date.now(), run = powershell } = {}) {
  if (cache.list.length && now - cache.at < TTL_MS) return cache.list;
  const { apps, steam } = JSON.parse(await run(LIST));
  const seen = new Set();
  const list = [...steamGames(steam), ...apps.map((a) => ({ nome: a.n, ...(a.f ? { arquivo: a.f } : { appId: a.a }) }))]
    .filter((a) => a.nome && !NOISE.test(a.nome) && !/^https?:/i.test(a.appId ?? ''))
    .filter((a) => { const k = normalize(a.nome); if (seen.has(k)) return false; seen.add(k); return true; });
  cache = { at: now, list };
  return list;
}

/** Como se fala → como o Windows chama. */
const NICK = { vscode: 'visual studio code', 'vs code': 'visual studio code', 'visual studio': 'visual studio code', explorador: 'explorador de arquivos', 'windows explorer': 'explorador de arquivos', explorer: 'explorador de arquivos', 'meus arquivos': 'explorador de arquivos', 'gerenciador de arquivos': 'explorador de arquivos', zap: 'whatsapp', whats: 'whatsapp', epic: 'epic games launcher', 'epic games': 'epic games launcher', chrome: 'google chrome', teams: 'microsoft teams', word: 'word', edge: 'microsoft edge', valorante: 'valorant', lol: 'league of legends' };
/** Pega várias janelas de uma vez: "fecha o Windows" fecharia o terminal. */
const TOO_BROAD = /^(windows|microsoft|host|application|aplicativo|sistema|desktop|tudo|google)$/;

/** @returns {object[]} o melhor; mais de um só se empatarem de verdade */
export function findApp(said, list) {
  const wanted = NICK[normalize(said)] ?? normalize(said);
  if (wanted.length < 2) return [];
  const words = wanted.split(' ');
  const scored = list.map((app) => {
    const name = normalize(app.nome);
    const has = words.every((w) => name.split(' ').includes(w));
    if (name === wanted) return { app, s: 0 };
    if (name.startsWith(`${wanted} `)) return { app, s: 1 + name.length / 1000 };
    if (has) return { app, s: 2 + name.length / 1000 };
    const a = soundKey(wanted); const b = soundKey(name);
    if (a === b) return { app, s: 1 };
    const d = a.length >= 5 ? editDistance(a, b) : 99;
    return d <= Math.floor(a.length / 5) ? { app, s: 3 + d } : null;
  }).filter(Boolean).sort((x, y) => x.s - y.s);
  return scored.filter((x) => x.s === scored[0].s).map((x) => x.app);
}

/** Nome falado com uma letra errada → a janela aberta com esse nome. Só se for uma só: fechar o errado seria pior. @param {{ nome: string }[]} open @returns {string|null} */
export function closestOpen(said, open) {
  const want = normalize(said).split(' ').filter((w) => w.length >= 5);
  const hits = new Set(open.map((w) => String(w.nome ?? '')).filter((n) => want.length && !TOO_BROAD.test(normalize(n)) && want.every((w) => normalize(n).split(/[^a-z0-9]+/).some((h) => h.length >= 5 && oneSlip(w, h)))));
  return hits.size === 1 ? [...hits][0] : null;
}

const GAME_URI = /^(?:(steam|com\.epicgames\.launcher):\/\/[\w%./?=&:-]+|notion:\/\/www\.notion\.so\/[\w/]*)$/i;
const start = (file, args) => new Promise((resolve) => {
  if (handsOff()) { resolve(false); return; }
  const child = spawn(file, args, { windowsHide: true, detached: true, stdio: 'ignore' });
  child.once('error', () => resolve(false));
  child.once('spawn', () => { child.unref(); resolve(true); });
});

/** @param {{ appId?: string, arquivo?: string, uri?: string }} app - um item de listApps */
export function launchApp(app, { novo = false, run = (file, args) => showProgram(file, args, { nome: app.nome, ...(novo ? {} : { nomes: [app.nome] }) }) } = {}) {
  if (app.uri) return GAME_URI.test(app.uri) ? run('explorer.exe', [app.uri]) : Promise.resolve(false);
  return run('explorer.exe', [app.arquivo ?? `shell:AppsFolder\\${app.appId}`]);
}

const FOLDERS = [
  [/^(downloads?|baixados)$/, 'shell:Downloads', 'Downloads'], [/^(documentos?|meus documentos)$/, 'shell:Personal', 'Documentos'], [/^(imagens|fotos|minhas fotos|prints?)$/, 'shell:My Pictures', 'Imagens'],
  [/^(videos?|meus videos)$/, 'shell:My Video', 'Vídeos'], [/^(musicas?|minhas musicas)$/, 'shell:My Music', 'Músicas'], [/^(area de trabalho|desktop)$/, 'shell:Desktop', 'Área de Trabalho'],
  [/^(lixeira do (windows|computador|pc))$/, 'shell:RecycleBinFolder', 'Lixeira'], [/^(meu computador|este computador|computador|disco c)$/, 'shell:MyComputerFolder', 'Este Computador'],
];

/** Pastas do Windows, os projetos e as que estão logo abaixo da sua pasta de usuário. */
export function findFolder(said, projects = [], home = os.homedir()) {
  const wanted = normalize(said);
  const known = FOLDERS.find(([re]) => re.test(wanted));
  if (known) return { nome: known[2], caminho: known[1] };
  const key = soundKey(wanted);
  if (key.length < 3) return null;
  const project = projects.find((p) => soundKey(p.name) === key);
  if (project) return { nome: project.name, caminho: project.path };
  for (const base of [home, path.join(home, 'Documents'), path.join(home, 'Desktop'), path.join(home, 'Downloads')]) {
    try {
      const found = fs.readdirSync(base, { withFileTypes: true }).find((e) => e.isDirectory() && !/^[.$]/.test(e.name) && soundKey(e.name) === key);
      if (found) return { nome: found.name, caminho: path.join(base, found.name) };
    } catch { /* pasta que não existe */ }
  }
  return null;
}
export const openFolder = (folder, { run = (file, args) => showProgram(file, args, { nomes: [folder.nome] }) } = {}) => run('explorer.exe', [folder.caminho]);

/** "Fechar todas as guias?": a pessoa já disse sim ao Jarvis, então ele aperta "Fechar tudo". Só o botão do próprio navegador, nunca um da página nem o de sair sem salvar. */
// O navegador ignora clique dado assim que o aviso aparece, e cada clique apressado recomeça a espera
const ACCEPT = `
$espera=@{};
function Aceita($w) { if ($w.p -notmatch '^(brave|chrome|msedge|opera|vivaldi)$' -or [JarvisLista.L]::IsWindowEnabled($w.h) -or ![JarvisLista.L]::Open($w.h)) { return }
  try { Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $A=[Windows.Automation.AutomationElement];
    $b=$A::FromHandle($w.h).FindAll('Descendants',(New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,[Windows.Automation.ControlType]::Button))) | Where-Object { $_.Current.ClassName -eq 'MdTextButton' -and $_.Current.Name -match '^(Fechar tud[oa]s?|Fechar todas( as (guias|abas))?|Close all( tabs)?)$' } | Select-Object -First 1;
    if (!$b) { return }; $k="$($w.h)"; if (!$espera[$k]) { $espera[$k]=(Get-Date).AddMilliseconds(1000) }; if ((Get-Date) -lt $espera[$k]) { return }; $espera[$k]=(Get-Date).AddMilliseconds(1800);
    if ($b) { $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() } } catch {} }
`;
/** Quantas abas há nas janelas desse navegador. @returns {Promise<number>} 0 se não deu para contar */
export async function browserTabs(name, { run = powershell } = {}) {
  const out = await run(`${WINDOW_LIST}Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $A=[Windows.Automation.AutomationElement]; $c=New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,[Windows.Automation.ControlType]::TabItem); $n=0; foreach ($w in $janelas) { if ($w.p -match '^(brave|chrome|msedge|opera|vivaldi)$' -and (Casa $w $env:JARVIS_ALVO)) { $n+=@($A::FromHandle($w.h).FindAll('Descendants',$c) | Where-Object { $_.Current.ClassName -match 'Tab$' }).Count } }; $n`, { JARVIS_ALVO: name.replace(/[*?[\]`]/g, '') });
  return Number(out) || 0;
}

/** Fecha como no X; se a janela ficar, tenta Alt+F4. Quem tem algo a salvar pergunta. */
const CLOSE = `${ACCEPT}
$n=0; foreach ($w in $alvos) { if ([JarvisLista.L]::Close($w.h)) { $n++ } }
if ($alvos.Count) { for ($i=0; $i -lt $(if ($espera.Count) { 24 } else { 10 }) -and @($alvos | Where-Object { [JarvisLista.L]::Open($_.h) }).Count; $i++) { Start-Sleep -Milliseconds 300; foreach ($w in $alvos) { Aceita $w } } }
foreach ($w in $alvos) { if ([JarvisLista.L]::Open($w.h) -and [JarvisLista.L]::IsWindowEnabled($w.h)) { if ([JarvisLista.L]::AltF4($w.h)) { $n++; Start-Sleep -Milliseconds 1200 } } }
$f=@($alvos | Where-Object { [JarvisLista.L]::Open($_.h) }).Count; ConvertTo-Json -Compress @{ achou=$alvos.Count; ficou=$f }`;
const closed = (out) => { const { achou, ficou } = JSON.parse(out); return !achou ? 0 : ficou ? 'aberto' : achou; };

/** @returns {Promise<number|'aberto'>} quantas janelas fechou, 0 se não achou, 'aberto' se alguma continua */
export const closeApp = async (name, { run = powershell } = {}) => (name.trim().length < 3 || TOO_BROAD.test(normalize(name)) ? 0
  : closed(await run(`${WINDOW_LIST}$alvos=@($janelas | Where-Object { $_.p -ne 'explorer' -and (Casa $_ $env:JARVIS_ALVO) });${CLOSE}`, { JARVIS_ALVO: name.replace(/[*?[\]`]/g, '') }, 30000)));

/** Os programas com janela aberta. O painel, a área de trabalho e o terminal ficam de fora: no terminal pode haver algo rodando. */
const TERMINAL = '^(WindowsTerminal|conhost|powershell|pwsh|cmd|OpenConsole)$';
export async function openWindows({ run = powershell } = {}) {
  const out = await run(`${WINDOW_LIST}ConvertTo-Json -Compress @($janelas | Where-Object { !$_.painel -and $_.p -notmatch '${TERMINAL}' -and !($_.p -match '^(TextInputHost|SystemSettings)$' -and !$_.t) } | ForEach-Object { $nome=$_.d; if ($_.p -eq 'ApplicationFrameHost' -or !$nome) { $nome=$_.t }; if ($_.p -eq 'explorer') { $nome='Explorador de Arquivos' }; $nome=$nome -replace '\\.Root$',''; @{ h="$($_.h)"; nome=$nome; p=$_.p; t=$_.t } })`);
  const list = JSON.parse(out || '[]');
  return Array.isArray(list) ? list : [list];
}
/** Pede para fechar, como no X, e conta o que ficou aberto. Quem tem algo a salvar pergunta e fica. @returns {Promise<string[]>} */
export async function closeWindows(handles, { run = powershell } = {}) {
  const out = await run(`${WINDOW_LIST}${ACCEPT}$alvos=@($janelas | Where-Object { ($env:JARVIS_ALVO -split ',') -contains "$($_.h)" }); foreach ($w in $alvos) { [void][JarvisLista.L]::Close($w.h) }; for ($i=0; $i -lt 20 -and @($alvos | Where-Object { [JarvisLista.L]::Open($_.h) }).Count; $i++) { Start-Sleep -Milliseconds 300; foreach ($w in $alvos) { Aceita $w } }; ConvertTo-Json -Compress @($alvos | Where-Object { [JarvisLista.L]::Open($_.h) } | ForEach-Object { "$($_.h)" })`, { JARVIS_ALVO: handles.filter((h) => /^\d+$/.test(h)).join(',') }, 40000);
  const left = JSON.parse(out || '[]');
  return Array.isArray(left) ? left : [left];
}
/** As abas de cada janela do terminal. Só lê os títulos. @returns {Promise<string[][]>} */
export async function terminalTabs({ run = powershell } = {}) {
  const out = await run(`${WINDOW_LIST}Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $c=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::TabItem); ConvertTo-Json -Compress -Depth 4 @($janelas | Where-Object { $_.p -match '${TERMINAL}' } | ForEach-Object { $w=$_; $n=@(try { [Windows.Automation.AutomationElement]::FromHandle($w.h).FindAll('Descendants',$c) | ForEach-Object { $_.Current.Name } } catch {}); if (!$n.Count) { $n=@($w.t) }; @{ abas=$n } })`);
  const list = JSON.parse(out || '[]');
  return (Array.isArray(list) ? list : [list]).map((w) => [w.abas].flat().map(String));
}
export const terminalWindows = async ({ run = powershell } = {}) => { const l = JSON.parse(await run(`${WINDOW_LIST}ConvertTo-Json -Compress @($janelas | Where-Object { $_.p -match '${TERMINAL}' } | ForEach-Object { "$($_.h)" })`) || '[]'); return Array.isArray(l) ? l : [l]; };

/** A janela que a pessoa está usando, sem contar o painel. @returns {Promise<{ h: string, nome: string }|null>} */
export const frontWindow = async ({ run = powershell } = {}) => JSON.parse(await run(`${WINDOW_LIST}$w=Frente; if ($w) { $nome=$w.d; if ($w.p -eq 'ApplicationFrameHost') { $nome=$w.t }; if (!$nome) { $nome=$w.p }; ConvertTo-Json -Compress @{ h="$($w.h)"; nome=$nome } } else { 'null' }`));
export const closeWindow = async (h, { run = powershell } = {}) => closed(await run(`${WINDOW_LIST}$alvos=@($janelas | Where-Object { "$($_.h)" -eq $env:JARVIS_ALVO });${CLOSE}`, { JARVIS_ALVO: String(h) }, 30000));

const KEY = (code) => `$k=Add-Type -PassThru -Name K -Namespace J -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte b,byte s,uint f,UIntPtr e);'; $k::keybd_event(${code},0,1,[UIntPtr]::Zero); $k::keybd_event(${code},0,3,[UIntPtr]::Zero)`;
const MEDIA = { proxima: 0xb0, anterior: 0xb1, tocar: 0xb3 };

/** Teclas de música. O volume fica em volume.js. */
export const mediaKey = (name, { run = powershell } = {}) => run(KEY(MEDIA[name]));
export const lockScreen = ({ run = start } = {}) => run('rundll32.exe', ['user32.dll,LockWorkStation']);
export const showDesktop = ({ run = powershell } = {}) => run('(New-Object -ComObject Shell.Application).MinimizeAll()');
/** Com um minuto para desistir: "cancela o desligamento". */
export const power = async (what, { run = start } = {}) => { const ok = await run('shutdown.exe', what === 'cancelar' ? ['/a'] : [what === 'reiniciar' ? '/r' : '/s', '/t', '60']); if (ok) notePower(what); return ok; };
export { pendingPower };

/** Deixa a imagem pronta para colar em outro programa. */
export const copyImage = (file, { run = powershell } = {}) => run("Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $i=[Drawing.Image]::FromFile($env:JARVIS_ARQUIVO); [Windows.Forms.Clipboard]::SetDataObject($i,$true); $i.Dispose()", { JARVIS_ARQUIVO: file });

/** Telas do Windows, de uma lista fixa. Cada abertura fica anotada: se uma janela aparecer do nada, dá para saber se foi o Jarvis. */
export function launchUri(uri, { run = showProgram, note = noteOpened } = {}) {
  if (!/^(ms-settings:[a-z-]*|Taskmgr\.exe|control\.exe|devmgmt\.msc)$/.test(uri)) return Promise.resolve(false);
  note(uri);
  return run('explorer.exe', [uri]);
}

/** Foto da tela, só quando a pessoa pede. Não é gravada em disco. @returns {Promise<Buffer>} JPEG */
export async function screenshot({ run = powershell } = {}) {
  const data = await run(`
Add-Type -AssemblyName System.Windows.Forms,System.Drawing;
$null=(Add-Type -PassThru -Name D -Namespace J -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();')::SetProcessDPIAware();
$b=[Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size);
$w=[Math]::Min(1920,$b.Width); $o=New-Object Drawing.Bitmap $i,$w,([int]($b.Height*$w/$b.Width)); $m=New-Object IO.MemoryStream; $o.Save($m,[Drawing.Imaging.ImageFormat]::Jpeg); [Convert]::ToBase64String($m.ToArray())`);
  return Buffer.from(data, 'base64');
}
