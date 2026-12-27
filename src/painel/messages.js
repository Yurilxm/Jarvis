import { spawn } from 'node:child_process';
import { createLineProcess } from '../pc/line-process.js';
import { parseNotifications } from '../phone/notifications.js';
import { handsOff } from '../utils/hands-off.js';
import { recall } from '../voice/context.js';
import { normalize } from '../voice/intentMatcher.js';

/**
 * Cartão "Mensagens". Quantas: o número que o WhatsApp e o Discord já põem no
 * título da própria janela; nada é aberto nem lido. De quem: as notificações que
 * o celular mandou, o nome, a hora e a última mensagem (pedido do usuário). Fica só na memória e na tela: nunca em log, disco ou IA.
 */
const CODE = `
Add-Type -TypeDefinition 'using System;using System.Text;using System.Collections.Generic;using System.Runtime.InteropServices;public static class JarvisTitulos{delegate bool P(IntPtr h,IntPtr l);[DllImport("user32.dll")]static extern bool EnumWindows(P p,IntPtr l);[DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr h,P p,IntPtr l);[DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);public static List<string> De(HashSet<uint> quem){var r=new List<string>();P f=(h,l)=>{uint p;GetWindowThreadProcessId(h,out p);if(quem.Contains(p)){var s=new StringBuilder(300);GetWindowText(h,s,300);if(s.Length>0)r.Add(s.ToString());}return true;};EnumWindows((h,l)=>{f(h,l);EnumChildWindows(h,f,l);return true;},IntPtr.Zero);return r;}}';
function Conta($nomes,$quais) { $ids=New-Object 'System.Collections.Generic.HashSet[uint32]'; Get-Process -Name $nomes -ErrorAction SilentlyContinue | ForEach-Object { [void]$ids.Add([uint32]$_.Id) }; if (!$ids.Count) { return '-' }
  $n=$null; foreach ($t in [JarvisTitulos]::De($ids)) { if ($t -match $quais) { $v=0; if ($t -match '^\\((\\d+)\\)') { $v=[int]$matches[1] }; if ($n -eq $null -or $v -gt $n) { $n=$v } } }; if ($n -eq $null) { '-' } else { "$n" } }
while (($l=[Console]::In.ReadLine()) -ne $null) { [Console]::Out.WriteLine("$(Conta 'msedgewebview2' '^(\\(\\d+\\) )?WhatsApp( Business)?$') $(Conta 'Discord' ' - Discord$')") }`;

const createCounter = () => createLineProcess({ idleMs: 90000, start: () => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(CODE, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }) });
const number = (s) => (/^\d{1,5}$/.test(s ?? '') ? Number(s) : null);

/** @returns {{ whatsapp: number|null, discord: number|null }} null: o programa está fechado */
export const parseCounts = (line) => { const [whatsapp, discord] = String(line ?? '').split(' '); return { whatsapp: number(whatsapp), discord: number(discord) }; };

/** Uma linha por pessoa, a mais recente primeiro. */
export function senders(list) {
  const people = new Map();
  for (const n of list ?? []) {
    if (!/^(whatsapp|discord)$/.test(n.marca ?? '') || !n.de) continue;
    const key = `${n.marca} ${n.de}`;
    const old = people.get(key);
    people.set(key, !old || n.em >= old.em ? { app: n.marca, de: n.de, em: n.em, texto: String(n.texto ?? '').slice(0, 200) } : old);
  }
  return [...people.values()].sort((a, b) => b.em - a.em).slice(0, 12);
}

const EACH_MS = 30000; // o celular é perguntado menos vezes, para poupar bateria
const AGAIN_MS = [3000, 10000]; // leu no computador: a notificação de lá some alguns segundos depois

/** @returns {(force?: boolean) => Promise<{ whatsapp: number|null, discord: number|null, celular: boolean, pessoas: object[] }>} */
export function createMessagesCard({ toPhone, sent = () => recall('enviada'), count = process.platform === 'win32' && !handsOff() ? createCounter() : async () => null, now = Date.now } = {}) {
  let line; let list = null; let askedAt = -Infinity; let again = []; let asking = null;
  const askPhone = () => {
    askedAt = now();
    asking ??= Promise.resolve(toPhone({ acao: 'notificacoes', alvo: 'texto' })).then(parseNotifications, () => null).then((l) => { list = l; asking = null; });
    return asking;
  };
  const card = async (force = false) => {
    const fresh = await count('1');
    const first = line === undefined;
    if (fresh !== line && !first) again = AGAIN_MS.map((ms) => now() + ms);
    const changed = fresh !== line;
    line = fresh;
    const due = again.length && now() >= again[0];
    if (due) again.shift();
    if (force || first) await askPhone();
    else if (changed || due || now() - askedAt > (list ? EACH_MS : EACH_MS / 2)) askPhone(); // a resposta entra na próxima volta
    const counts = parseCounts(line);
    // Nada por ler no computador: a notificação que sobrou no celular é antiga
    const last = sent();
    const enviada = last ? { app: last.app, para: last.nome, texto: String(last.texto ?? '').slice(0, 200), em: last.em, conferida: last.visto === true } : null;
    // Respondida pelo Jarvis: não fica como se ainda esperasse resposta
    const answered = (q) => enviada && q.app === enviada.app && normalize(q.de) === normalize(enviada.para) && enviada.em >= q.em;
    return { ...counts, celular: Boolean(list), ...(enviada ? { enviada } : {}), pessoas: senders(list).filter((q) => (q.app !== 'whatsapp' || counts.whatsapp !== 0) && !answered(q)) };
  };
  /** O Jarvis acabou de enviar ou visualizar: pergunta ao celular já, e de novo quando a notificação de lá some. */
  card.soon = () => { again = [now(), ...AGAIN_MS.map((ms) => now() + ms)]; };
  card.stop = () => count.stop?.();
  return card;
}
