import { learnMonitorMode, modeRequest, setMonitorMode } from './monitor-mode.js';
import { mouseBattery, mouseSaid } from './mouse-battery.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { copyImage, findApp, launchApp, launchUri, listApps, powershell, screenshot } from './apps.js';
import { lastShot, panelShot, saveShot } from './captures.js';
import { PANEL_IMAGE } from './chat.js';
import { monitorOff, monitorOn } from './monitor.js';

/** Perguntas sobre o computador, telas de configuração e ajustes. Tudo de listas fixas. */

const GB = 1024 ** 3;
const size = (bytes) => (bytes >= 1000 * GB ? `${(bytes / GB / 1024).toFixed(1).replace('.', ',')} terabytes` : `${Math.round(bytes / GB)} gigas`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const json = async (run, script) => JSON.parse(await run(`${script} | ConvertTo-Json -Compress`) || 'null');
const listOf = (x) => (Array.isArray(x) ? x : x ? [x] : []);

export function drives({ stat = fs.statfsSync, windows = process.platform === 'win32' } = {}) {
  const roots = windows ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((l) => `${l}:\\`) : ['/'];
  return roots.flatMap((root) => {
    try {
      const s = stat(root);
      const total = s.blocks * s.bsize;
      return total ? [{ nome: windows ? root[0] : root, total, livre: s.bavail * s.bsize }] : [];
    } catch {
      return []; // letra sem disco ou leitor vazio
    }
  });
}

const INFO = {
  disco: async (d) => {
    const all = d.drives();
    if (!all.length) return 'Não consegui ler o disco.';
    const text = all.map((x) => `${all.length > 1 ? `No disco ${x.nome}: ` : ''}${size(x.total)} no total, ${size(x.total - x.livre)} em uso e ${size(x.livre)} ${all.length > 1 ? 'livres' : 'livres'}`).join('. ');
    const tight = all.filter((x) => x.livre / x.total < 0.1);
    return `${text}.${tight.length ? ` ${all.length > 1 ? `O disco ${tight.map((x) => x.nome).join(' e ')} está` : 'Está'} quase cheio. Se quiser, diga: abre as configurações de armazenamento.` : ''}`;
  },
  memoria: async (d) => {
    const total = d.os.totalmem();
    return `Você tem ${size(total)} de memória, com ${size(total - d.os.freemem())} em uso, ${Math.round((1 - d.os.freemem() / total) * 100)} por cento.`;
  },
  processador: async (d) => {
    const { p } = await json(d.run, '@{ p=[int](Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average }');
    return `O processador está em ${p} por cento. É um ${d.os.cpus()[0]?.model.replace(/\((R|TM)\)|CPU|@.*$/g, '').replace(/\s+/g, ' ').trim()}.`;
  },
  pesados: async (d) => {
    const list = listOf(await json(d.run, "@(Get-Process | Where-Object { $_.ProcessName -ne 'Memory Compression' } | Group-Object ProcessName | ForEach-Object { @{ n=$_.Name; m=($_.Group | Measure-Object WorkingSet64 -Sum).Sum } } | Sort-Object { -$_.m } | Select-Object -First 4)"));
    return `Os que mais usam memória: ${list.map((x) => `${x.n}, ${(x.m / GB).toFixed(1).replace('.', ',')} gigas`).join('; ')}.`;
  },
  abertos: async (d) => {
    const names = listOf(await json(d.run, "@(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | ForEach-Object { $x=''; try { $x=$_.MainModule.FileVersionInfo.FileDescription } catch {}; if ($x) { $x } else { $_.ProcessName } } | Sort-Object -Unique)"));
    return names.length ? `${names.length === 1 ? 'Está aberto' : 'Estão abertos'}: ${names.slice(0, 12).join(', ')}.` : 'Nenhuma janela aberta.';
  },
  bateria: async (d) => {
    const b = await json(d.run, "$b=Get-CimInstance Win32_Battery | Select-Object -First 1; @{ c=$b.EstimatedChargeRemaining; s=$b.BatteryStatus }");
    return b.c == null ? 'Este computador não tem bateria.' : `A bateria está em ${b.c} por cento${b.s === 2 ? ', na tomada' : ''}.`;
  },
  mouse: async (d) => mouseSaid(await mouseBattery({ run: d.run })),
  ligado: async (d) => {
    const min = Math.round(d.os.uptime() / 60);
    const [days, hours] = [Math.floor(min / 1440), Math.floor((min % 1440) / 60)];
    return `O computador está ligado há ${days ? `${plural(days, 'dia', 'dias')} e ` : ''}${days || hours ? plural(hours, 'hora', 'horas') : plural(min, 'minuto', 'minutos')}. No Windows, desligar nem sempre zera essa conta; reiniciar zera.`;
  },
  rede: async (d) => {
    const ip = Object.values(d.os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal && /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(i.address))?.address;
    const online = await d.online();
    return `${online ? 'A internet está funcionando.' : 'Estou sem internet.'}${ip ? ` O endereço deste computador na rede é ${ip}.` : ''}`;
  },
  pecas: async (d) => {
    const x = await json(d.run, "@{ v=@(Get-CimInstance Win32_VideoController | ForEach-Object Name | Where-Object { $_ -notmatch 'Virtual|Basic|Parsec|Meta' }) -join ' e '; w=(Get-CimInstance Win32_OperatingSystem).Caption }");
    return `Processador ${d.os.cpus()[0]?.model.replace(/\((R|TM)\)|CPU|@.*$/g, '').replace(/\s+/g, ' ').trim()}, ${size(d.os.totalmem())} de memória, vídeo ${x.v || 'não identificado'} e ${String(x.w).replace('Microsoft ', '')}.`;
  },
  hora: async (d) => `São ${d.now().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`,
  data: async (d) => `Hoje é ${d.now().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`,
};

/** Assunto → página das Configurações do Windows. */
const PAGES = [
  [/\bblue ?tooth\b/, 'bluetooth', 'Bluetooth'], [/\bwi-? ?fi\b|\brede sem fio\b/, 'network-wifi', 'Wi-Fi'], [/\bvpn\b/, 'network-vpn', 'VPN'], [/\b(rede|internet)\b/, 'network-status', 'rede e internet'],
  [/\b(som|audio|microfone|alto-?falantes?|caixas? de som)\b/, 'sound', 'som'], [/\bresolucao\b/, 'display', 'resolução da tela'], [/\b(tela|monitor(es)?|video|brilho)\b/, 'display', 'tela'], [/\bnotificac(ao|oes)\b/, 'notifications', 'notificações'],
  [/\b(energia|bateria|suspensao)\b/, 'powersleep', 'energia'], [/\b(armazenamento|espaco|disco)\b/, 'storagesense', 'armazenamento'], [/\b(papel de parede|plano de fundo|fundo de tela)\b/, 'personalization-background', 'plano de fundo'],
  [/\b(cores|tema|personaliza\w+|aparencia)\b/, 'personalization', 'personalização'], [/\bbarra de tarefas\b/, 'taskbar', 'barra de tarefas'], [/\b(iniciar com o windows|inicializacao)\b/, 'startupapps', 'inicialização'],
  [/\b(aplicativos padrao|navegador padrao|programas padrao)\b/, 'defaultapps', 'aplicativos padrão'], [/\b(aplicativos|programas|apps|desinstala\w*)\b/, 'appsfeatures', 'aplicativos'], [/\b(mouse|touchpad)\b/, 'mousetouchpad', 'mouse'], [/\bteclado\b/, 'typing', 'teclado'], [/\bimpressoras?\b/, 'printers', 'impressoras'],
  [/\b(atualizac(ao|oes)|update|atualizar o windows)\b/, 'windowsupdate', 'atualizações'], [/\b(data|hora|relogio|fuso)\b/, 'dateandtime', 'data e hora'], [/\b(idioma|regiao)\b/, 'regionlanguage', 'idioma'], [/\b(conta|usuario|senha|login)\b/, 'yourinfo', 'sua conta'],
  [/\b(privacidade)\b/, 'privacy', 'privacidade'], [/\b(seguranca|antivirus|defender)\b/, 'windowsdefender', 'segurança'], [/\b(acessibilidade)\b/, 'easeofaccess', 'acessibilidade'], [/\b(jogos|modo de? jogo|xbox)\b/, 'gaming-gamebar', 'jogos'], [/\b(sobre|sistema)\b/, 'about', 'sistema'],
];
/** Nome da tela → página, para quem já sabe qual quer. */
export const SETTINGS = Object.fromEntries(PAGES.map(([, pagina, nome]) => [nome.toLowerCase(), pagina]));
const TOOLS = [[/\bgerenciador de tarefas\b/, 'Taskmgr.exe', 'Gerenciador de Tarefas'], [/\bpainel de controle\b/, 'control.exe', 'Painel de Controle'], [/\bgerenciador de dispositivos\b/, 'devmgmt.msc', 'Gerenciador de Dispositivos']];

const MACHINE = /\b(computador|pc|windows|maquina|notebook)\b/;
// "Configurações" não é verbo: com configur\w+ aqui, qualquer conversa com essa palavra abria a janela do Windows
const OPEN = /\b(abr\w+|entr\w+|mostr\w+|vai|va|mex\w+|mud\w+|alter\w+|troc\w+|configur(a|ar|e|em)|ajust\w+|ver)\b/;
const OPENS = /\b(abr(e|a|ir|am)|entr(a|e|ar)|mostr(a|e|ar)|vai|va|mex(e|a|er)|mud(a|e|ar)|troc(a|ar|que)|configur(a|ar|e)|ver) (?:\w+ ){0,4}configurac(ao|oes)\b/;
const ELSEWHERE = /\b(discord|whats ?app|zap|google|agenda|chrome|brave|navegador|notion|spotify|steam|valorant|jogos?|youtube|site|tv|televisao|thunderbird|vs ?code|roteador|conta)\b/;
const PROJECT = /\b(projetos?|repositorio|branch(es)?|jarvis|codigo|commits?|emails?|tarefas?|celular|telefone)\b/;

/** @returns {{ acao: string, assunto?: string, valor?: string }|null} */
export function systemRequest(text) {
  const t = normalize(stripWakeWord(text));
  if (/\bnao (quero|precisa|abr|mex|desl|tir|apag|suspend|hibern|e (pra|para) suspend)/.test(t)) return null;
  const mode = modeRequest(t);
  if (mode) return mode;
  const about = !PROJECT.test(t);
  const asks = /\b(qual|quais|quanto|quanta|quantos|como|diz|dizer|diga|fala|falar|fale|me ve|ver|ve|mostra|sabe|saber|ta|esta|tem|tenho|que|sobr\w+)\b/.test(t);
  const info = (assunto) => ({ acao: 'info', assunto });

  if (/\bmodo (escuro|noturno|dark)\b|\btema escuro\b/.test(t) && about) return { acao: 'tema', valor: /\b(tir\w+|deslig\w+|desativ\w+)\b/.test(t) ? 'claro' : 'escuro' };
  if (/\b(modo|tema) claro\b/.test(t) && about) return { acao: 'tema', valor: 'claro' };
  const shows = /\b(print|imagem|foto|captura|screenshot)\b/.test(t);
  if (shows && /\b(mand\w+|envi\w+|compartilh\w+|pass(a|ar|e)|jog(a|ar|ue))\b/.test(t) && /\b(whats ?app|zap|whats)\b/.test(t)) return { acao: 'print-whatsapp', valor: /\b(tir\w+|bat[ae]\w*|captur\w+|faz|fazer)\b/.test(t) ? 'novo' : 'ultimo' };
  if (/\b(copi\w+)\b.*\b(print|captura|screenshot)\b/.test(t)) return { acao: 'copiar-print' };
  if (/\b(tira|tirar|tire|bate|faz|salva|captura)\w* .*\b(print|printscreen|captura de tela|foto da (minha )?tela|screenshot)\b/.test(t) || /^(tira|tire|tirar|bate) print\b/.test(t)) return { acao: 'print', ...(PANEL_IMAGE.test(t) ? { valor: 'painel' } : {}) };
  if (/\b(esvazi\w+|limp\w+) .*lixeira\b/.test(t) && MACHINE.test(t)) return { acao: 'esvaziar-lixeira' };
  if (/\b(suspend\w+|hibern\w+)\b/.test(t) && t.split(' ').length <= 10 && (MACHINE.test(t) || t.split(' ').length <= 2)) return { acao: 'suspender' };
  if (/\b(coloca|bota|poe|manda)\w* (o |meu |esse )*(computador|pc|notebook) (para|pra) dormir\b/.test(t)) return { acao: 'suspender' };
  const ends = t.replace(/( (por favor|agora|ai|de novo|(para|pra) mim))+$/, '');
  if (SLEEP.test(ends)) return { acao: 'suspender' };
  // "Não deixe ligar o monitor": na dúvida, nunca liga
  if (!/\bdeix\w* (\w+ )?lig\w+/.test(ends) && /\b(liga|ligar|ligue|acende|acender|acenda|religa|volta) (a |o )?(meu |minha )?(tela|monitor)( do (meu )?(computador|pc))?$/.test(ends)) return { acao: 'acender-tela' };
  if (/\b(deslig|lig|desativ|ativ|relig|reativ)(a|ar|ue|e) (o )?(meu )?mouse$/.test(ends)) return { acao: 'mouse' };
  if (/\b(desliga|apaga|desligar|apagar|desligue|apague) (a |o )?(meu |minha )?(tela|monitor)( do (meu )?(computador|pc))?$/.test(ends)) return { acao: 'apagar-tela' };
  if (/\bbrilho\b/.test(t) && !/\bconfigurac/.test(t)) {
    const n = Number(t.match(/\b(\d{1,3})\b/)?.[1]);
    return { acao: 'brilho', valor: n <= 100 ? String(n) : /\b(aument\w+|sobe|mais)\b/.test(t) ? 'mais' : 'menos' };
  }
  if (OPEN.test(t)) {
    const tool = TOOLS.find(([re]) => re.test(t));
    if (tool) return { acao: 'ferramenta', valor: tool[1], assunto: tool[2] };
    const page = PAGES.find(([re]) => re.test(t));
    if (OPENS.test(t) && about && !ELSEWHERE.test(t) && t.split(' ').length <= 14 && !/\b(qual|quais|me (fala|diz)|quando|depois que|eu (abri|entrei|mudei))\b/.test(t)) return page ? { acao: 'configuracoes', valor: page[1], assunto: page[2] } : { acao: 'configuracoes', valor: '', assunto: '' };
    if (page?.[2] === 'resolução da tela' && about) return { acao: 'configuracoes', valor: page[1], assunto: page[2] };
    if (page && /^(bluetooth|network-wifi|windowsupdate|printers|personalization-background)$/.test(page[1]) && about && t.split(' ').length <= 9 && !/\b(como|qual|quanto|baixar|pesquis\w+)\b/.test(t)) return { acao: 'configuracoes', valor: page[1], assunto: page[2] };
  }
  if (/\b(expli\w+|como funciona|o que (e|sao|significa)|(para|pra) que serve|por ?que|compr\w+|cust\w+|precos?|melhor(es)?|diferenca|economi\w+|vicia\w*)\b/.test(t)) return null; // conversa: a IA responde
  if (!asks && !/\?\s*$/.test(text)) return null;
  if (/\bque horas\b|\bque hora e\b/.test(t) && !/\b(reuniao|vence|vencimento|jogo|abre|fecha|comeca)\b/.test(t)) return info('hora');
  if (/\b(que dia (e|da semana|estamos|que e)|qual (e )?a? ?data de hoje|que dia e hoje)\b/.test(t)) return info('data');
  if (!about) return null;
  if (/\b(espaco|armazenamento|disco|hd|ssd)\b/.test(t) && (MACHINE.test(t) || !/\b(lua|sol|nasa|planeta|terra|universo|marte|casa|quarto|sala|carro|musical?|vinil|celular)\b/.test(t))) return info('disco');
  if (MACHINE.test(t) && /\b(lent[oa]|devagar|travando|se arrastando)\b/.test(t)) return info('pesados');
  if (/\b(programas?|processos?|aplicativos?|o que|quais?)\b.*\b(pesad\w+|gast\w+|consom\w+|consum\w+|trav\w+|usando (mais )?(a )?memoria)\b/.test(t) && !/\bcelular\b/.test(t)) return info('pesados');
  if (/\b(memoria|ram)\b/.test(t) && (MACHINE.test(t) || /\b(uso|usando|livre|quanto|quanta)\b/.test(t)) && !/\b(o que e|serve|voce tem|sua)\b/.test(t)) return info('memoria');
  if (/\b(processador|cpu)\b/.test(t) && !/\b(o que e|serve|melhor|preco)\b/.test(t)) return info('processador');
  if (/\b(programas?|janelas?|aplicativos?|o que)\b.*\babert[oa]s?\b/.test(t) && !/\bpr\b/.test(t)) return info('abertos');
  if (/\bmouse\b/.test(t) && /\b(bateria|carga|carregad\w)\b/.test(t)) return info('mouse');
  if (/\bdpi\b/.test(t) && /\b(qual|quais|quantos?|que|como|ver|mostr\w+|diz|fala)\b/.test(t) && !/\b(monitor|tela|imagem|foto|celular|melhor|ideal|significa|e dpi)\b/.test(t)) return info('mouse');
  if (/\bbateria\b/.test(t) && !/\bbateria nao\b/.test(t)) return info('bateria');
  if (/\b(quanto tempo|desde quando)\b.*\bligad\w\b/.test(t)) return info('ligado');
  if (/\b(internet|wi-? ?fi|rede)\b.*\b(funciona\w*|caiu|conectad\w|normal|ligad\w|boa)\b|\b(meu|o) ip\b/.test(t)) return info('rede');
  if (/\b(configurac(ao|oes)|pecas|hardware|placa de video|especificac\w+)\b/.test(t) && MACHINE.test(t)) return info('pecas');
  return null;
}

const DEFAULTS = {
  copy: copyImage, panel: panelShot, save: saveShot, lastShot,
  openWhatsApp: async () => { const [app] = findApp('whatsapp', await listApps()); return app ? launchApp(app) : false; },
  monitorOn, monitorOff, run: powershell, os, drives, now: () => new Date(), uri: launchUri, shot: screenshot, windows: process.platform === 'win32',
  online: () => fetch('https://www.google.com/generate_204', { signal: AbortSignal.timeout(4000) }).then((r) => r.status === 204, () => false),
};

/** Suspender, sem precisar dizer "o computador". A frase inteira: "que horas eu vou dormir" é conversa. "Hora de dormir" é o conjunto, em leaving.js. */
const PC = '(?:(?:o |meu |esse |este )*(?:computador|pc|notebook) )?';
const SLEEP = new RegExp(`^(?:(?:eu |ja |agora )*vou dormir|(?:voce )?(?:pode|vai) dormir|(?:(?:ativ|lig|entr|inici|coloc|bot|poe)\\w* ${PC}(?:o |em |no )?)?modo (?:de )?(?:dormir|suspensao|suspender)|(?:coloc|bot|poe|mand)\\w* ${PC}(?:(?:para|pra) dormir|em suspensao))$`);

const ASK = {
  'esvaziar-lixeira': 'Esvazio a lixeira do Windows? O que está nela é apagado de vez, sem volta.',
  suspender: 'Suspendo o computador? Seus programas ficam como estão, e eu paro de responder. Para voltar, mexa no mouse ou use Ligar o computador no celular, em casa.',
};
const THEME = (light) => `$p='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'; Set-ItemProperty $p AppsUseLightTheme ${light}; Set-ItemProperty $p SystemUsesLightTheme ${light}`;

/** @returns {Promise<{ fala: string }|{ pergunta: string }>} */
export async function runSystem(r, { confirmed = false, ...deps } = {}) {
  const d = { ...DEFAULTS, ...deps };
  if (r.acao === 'info' && ['disco', 'memoria', 'hora', 'data', 'ligado', 'rede'].includes(r.assunto)) return { fala: await INFO[r.assunto](d) };
  if (!d.windows) return { fala: 'Isso só funciona no Windows.' };
  if (ASK[r.acao] && !confirmed) return { pergunta: ASK[r.acao] };
  switch (r.acao) {
    case 'info': return { fala: await INFO[r.assunto](d) };
    case 'configuracoes': return { fala: (await d.uri(`ms-settings:${r.valor}`)) ? `Abri as configurações${r.assunto ? ` de ${r.assunto}` : ''}.` : 'Não consegui abrir as configurações.' };
    case 'ferramenta': return { fala: (await d.uri(r.valor)) ? `Abri o ${r.assunto}.` : `Não consegui abrir o ${r.assunto}.` };
    case 'tema': await d.run(THEME(r.valor === 'claro' ? 1 : 0)); return { fala: `Modo ${r.valor} ligado.` };
    case 'print': if (r.valor === 'painel') { const file = await d.panel(); return { fala: file ? `Salvei a imagem do painel em Imagens, na pasta Jarvis: ${path.basename(file)}.` : 'Não achei a janela do painel. Diga: abre a interface, e peça de novo.' }; }
      return { fala: `Salvei o print em Imagens, na pasta Jarvis: ${path.basename(d.save(await d.shot()))}.` };
    case 'print-whatsapp': case 'copiar-print': {
      const file = r.valor === 'novo' ? d.save(await d.shot()) : d.lastShot();
      if (!file) return { fala: 'Ainda não tirei nenhum print. Diga: tira um print.' };
      await d.copy(file);
      if (r.acao === 'copiar-print') return { fala: 'Copiei o último print. É só colar.' };
      return { fala: (await d.openWhatsApp()) ? 'Copiei o print e abri o WhatsApp. Entre na sua conversa, aperte Control V e depois Enter. O envio fica com você, porque eu não mando mensagens.' : 'Copiei o print, mas não achei o WhatsApp neste computador. Abra a conversa e aperte Control V.' };
    }
    case 'esvaziar-lixeira': await d.run('Clear-RecycleBin -Force -ErrorAction SilentlyContinue'); return { fala: 'Esvaziei a lixeira do Windows.' };
    // Desligado por DDC/CI, ele não voltaria com o sinal de vídeo: dorme ligado, e apaga sozinho
    case 'suspender': await d.monitorOn(); d.run(`Start-Sleep ${r.despedida ? 10 : 4}; Add-Type -AssemblyName System.Windows.Forms; [void][Windows.Forms.Application]::SetSuspendState('Suspend',$false,$false)`).catch(() => {}); return { fala: 'Suspendendo em alguns segundos.' };
    // Um toque mínimo no mouse, ida e volta, faz o Windows mandar imagem; o DDC/CI liga o monitor
    case 'acender-tela': {
      await d.run("$k=Add-Type -PassThru -Name N -Namespace J -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void mouse_event(uint f,int x,int y,uint d,UIntPtr e); [DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'; [void]$k::SetThreadExecutionState(2); $k::mouse_event(1,1,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60; $k::mouse_event(1,-1,0,0,[UIntPtr]::Zero)").catch(() => {});
      const lit = await d.monitorOn();
      return { fala: lit === 'ok' ? 'Liguei o monitor.' : lit === 'nao-ligou' ? 'Mandei ligar, mas o monitor continua desligado. Aperte o botão dele.' : 'Acendi a tela. Se ela continuar apagada, aperte o botão do monitor.' };
    }
    case 'mouse': return { fala: 'O mouse eu não consigo ligar nem desligar: isso é no botão dele. O monitor eu consigo.' };
    case 'modo-monitor': return { fala: (await setMonitorMode(r.valor, d.modo)).fala };
    case 'guardar-modo': return learnMonitorMode(r.valor, d.modo);
    case 'apagar-tela': {
      if (await d.monitorOff() === 'ok') return { fala: 'Desliguei o monitor. Para voltar, mexa no mouse ou diga: liga o monitor.' };
      await d.run("(Add-Type -PassThru -Name M -Namespace J -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);')::PostMessage([IntPtr]0xffff,0x112,[IntPtr]0xf170,[IntPtr]2) | Out-Null");
      return { fala: 'Apaguei a tela. Para voltar, diga: liga o monitor. Mexer no mouse também acende.' };
    }
    case 'brilho': {
      const target = /^\d+$/.test(r.valor) ? r.valor : `([Math]::Max(5,[Math]::Min(100,(Get-CimInstance -Namespace root/wmi WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness ${r.valor === 'mais' ? '+' : '-'} 20)))`;
      try {
        await d.run(`$v=${target}; Get-CimInstance -Namespace root/wmi WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=1;Brightness=[byte]$v} | Out-Null`);
        return { fala: 'Ajustei o brilho.' };
      } catch {
        return { fala: 'Este monitor não deixa mudar o brilho por programa. Use os botões dele.' };
      }
    }
    default: return { fala: 'Não sei fazer isso.' };
  }
}
