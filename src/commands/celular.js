import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPhoneboxEnabled, PHONEBOX_URL, pushTest } from '../phonebox.js';
import { openPanel } from '../painel/launch.js';
import { readPanelLink } from '../painel/link.js';
import { listPhones, removePhone } from '../painel/phones.js';
import { installApk, linkCable, listDevices, unlinkCable } from '../phone/adb.js';
import { connectPhone } from '../phone/connect.js';
import { openUrl } from '../voice/open-url.js';
import { readVoiceConfig, updateVoiceConfig } from '../voice/config.js';
import { printBanner, printBox, info, success, warn, dim, blank, chalk } from '../ui.js';

const ANDROID = fileURLToPath(new URL('../../android/', import.meta.url));
const SEND_MS = 45000;
export const APK = path.join(ANDROID, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
/** Versão do aplicativo gerado aqui, para o celular saber se está atrasado. @returns {{ codigo: number, nome: string }|null} */
export function apkVersion(file = path.join(path.dirname(APK), 'output-metadata.json')) {
  try {
    const [{ versionCode, versionName }] = JSON.parse(fs.readFileSync(file, 'utf-8')).elements;
    return Number.isInteger(versionCode) && fs.existsSync(APK) ? { codigo: versionCode, nome: String(versionName) } : null;
  } catch { return null; }
}
const DEFAULT_PORT = 4747;
const port = () => readPanelLink()?.port ?? DEFAULT_PORT;
const USAGE = 'Use: jarvis celular [instalar|enviar|parear|cabo|sem-cabo|tailscale|lista|remover <nome>]';

const SEM_CABO = 'Nenhum celular pronto no cabo. No celular: Configurações > Opções do desenvolvedor > Depuração USB, conecte o cabo e toque em Permitir.';

async function cable() {
  const devices = await listDevices();
  if (devices.some((d) => d.estado === 'unauthorized')) throw new Error('O celular está esperando você tocar em Permitir na tela dele. Depois rode de novo.');
  if (!(await linkCable(port()))) throw new Error(SEM_CABO);
  updateVoiceConfig({ celularCabo: true });
  success('Cabo ligado ao Jarvis. Enquanto o painel estiver aberto, a ligação volta sozinha ao conectar o cabo.');
}

async function pair() {
  let result = await connectPhone({ port: port() });
  if (result.estado === 'painel') {
    info('Abrindo o painel...');
    await openPanel();
    result = await connectPhone({ port: port() });
  }
  if (result.estado === 'permitir') throw new Error('O celular está esperando você tocar em Permitir na tela dele. Depois rode de novo.');
  if (result.estado === 'conectado') return success('Celular conectado.');
  if (!result.codigo) throw new Error('O painel não respondeu. Rode: jarvis painel --abrir');
  printBox(chalk.bold(`${result.codigo.slice(0, 3)} ${result.codigo.slice(3)}`), { title: 'código do celular', borderColor: 'green' });
  info('Digite no aplicativo do celular em até 2 minutos. Vale uma vez.');
}

/** Gera o aplicativo neste computador. Não baixa nem envia APK a lugar nenhum. */
function build() {
  const windows = process.platform === 'win32';
  info('Gerando o aplicativo. A primeira vez leva alguns minutos...');
  // Com o endereço dentro, o aplicativo novo já abre sem cabo
  const host = readVoiceConfig().celularHost;
  const rede = /^[a-z0-9.-]+\.ts\.net$/.test(host ?? '') ? [`-PjarvisRede=${host}`] : [];
  return new Promise((resolve, reject) => {
    const child = windows
      ? spawn('cmd.exe', ['/d', '/c', '.\\gradlew.bat', ':app:assembleRelease', '-q', ...rede], { windowsHide: true, cwd: ANDROID, stdio: 'inherit' })
      : spawn('sh', ['gradlew', ':app:assembleRelease', '-q', ...rede], { windowsHide: true, cwd: ANDROID, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('O aplicativo não foi gerado. É preciso ter o JDK 17 e o Android SDK (veja docs/celular.md).'))));
  });
}

async function install(argv) {
  if (argv.includes('--gerar') || !fs.existsSync(APK)) await build();
  success(`Aplicativo: ${APK}`);
  const ready = (await listDevices()).filter((d) => d.estado === 'device');
  if (!ready.length) throw new Error(`${SEM_CABO}\nSem cabo, copie o arquivo acima para o celular e abra-o lá.`);
  if (ready.length > 1) throw new Error('Há mais de um aparelho conectado. Deixe só o que vai usar.');
  info('Instalando no celular...');
  await installApk(APK, ready[0].serial);
  success('Aplicativo instalado.');
  await cable();
  await pair();
}

const findTailscale = () => ['C:\\Program Files\\Tailscale\\tailscale.exe', '/usr/bin/tailscale', '/usr/local/bin/tailscale'].find((f) => fs.existsSync(f));

/** Manda o aplicativo ao celular pela rede privada, sem cabo. Quem instala é a pessoa, tocando no arquivo. */
async function send(argv) {
  const exe = findTailscale();
  if (!exe) throw new Error('Sem cabo, o envio usa o Tailscale, que não está instalado neste computador.');
  let phones;
  try {
    const { Peer } = JSON.parse(spawnSync(exe, ['status', '--json'], { encoding: 'utf-8', windowsHide: true, timeout: 10000 }).stdout);
    phones = Object.values(Peer ?? {}).filter((p) => p.OS === 'android').map((p) => ({ nome: p.HostName, alvo: p.TailscaleIPs?.[0] ?? String(p.DNSName).split('.')[0] })); // o nome do aparelho pode ter espaço
  } catch { throw new Error('O Tailscale não respondeu. Abra o programa e tente de novo.'); }
  if (phones.length !== 1) throw new Error(phones.length ? 'Há mais de um Android no seu Tailscale. Envie o arquivo pelo próprio Tailscale.' : 'Não achei um celular Android no seu Tailscale.');
  if (argv.includes('--gerar') || !fs.existsSync(APK)) await build();
  const { celularHost } = readVoiceConfig();
  if (celularHost) {
    info('No celular, abra o Chrome neste endereço e toque em Baixar (o painel precisa estar aberto no computador):');
    info(`https://${celularHost}/aplicativo`);
  }
  // Pelo Tailscale: no Android só chega se a pasta de recebimento estiver escolhida
  info(`Também vou tentar enviar para ${phones[0].nome} pelo Tailscale, por até 45 segundos...`);
  spawnSync(exe, ['ping', '--c', '5', '--timeout', '5s', phones[0].alvo], { windowsHide: true, timeout: 30000 }); // acorda a ligação
  const sent = spawnSync(exe, ['file', 'cp', APK, `${phones[0].alvo}:`], { encoding: 'utf-8', windowsHide: true, timeout: SEND_MS });
  if (sent.status === 0) success('Enviado. No celular, toque no aviso do Tailscale e depois em Instalar. O Android pode pedir para permitir a instalação uma vez.');
  else if (celularHost) info('O celular não recebeu pelo Tailscale. Use o endereço acima.');
  else throw new Error('O celular não recebeu. Ligue o acesso sem cabo com: jarvis celular tailscale. Depois rode este comando de novo.');
}

/** Fora de casa ou sem cabo: a rede privada da pessoa. O painel continua só em 127.0.0.1. */
function tailscale(argv) {
  if (argv.includes('desligar')) {
    updateVoiceConfig({ celularHost: undefined });
    return success('O endereço da rede privada deixou de valer. Para parar também o Tailscale: tailscale serve reset');
  }
  const exe = findTailscale();
  if (!exe) throw new Error('O Tailscale não está instalado neste computador. Instale pelo site tailscale.com no computador e no celular, entre com a mesma conta nos dois e rode de novo.');
  const res = spawnSync(exe, ['status', '--json'], { encoding: 'utf-8', windowsHide: true, timeout: 10000 });
  let host;
  try { host = JSON.parse(res.stdout).Self.DNSName.replace(/\.$/, '').toLowerCase(); } catch { /* cai no erro abaixo */ }
  if (!host?.endsWith('.ts.net')) throw new Error('O Tailscale não está conectado. Abra o programa, entre na sua conta e rode de novo.');
  const served = spawnSync(exe, ['serve', '--bg', String(port())], { encoding: 'utf-8', windowsHide: true, timeout: 20000 });
  const enable = `${served.stdout}${served.stderr}`.match(/https:\/\/login\.tailscale\.com\/f\/serve\?node=[\w-]+/)?.[0];
  if (served.status !== 0 && enable) {
    openUrl(enable);
    throw new Error(`Falta um passo que só você pode fazer. Abri a página do Tailscale no navegador: clique em Enable (Ativar) e rode de novo: jarvis celular tailscale\nSe ela não abriu: ${enable}`);
  }
  if (served.status !== 0) throw new Error(`O Tailscale não aceitou publicar na sua rede: ${String(served.stderr || served.stdout || 'sem resposta').trim().slice(0, 300)}`);
  updateVoiceConfig({ celularHost: host });
  success('Pronto. Só os aparelhos da sua conta do Tailscale alcançam este endereço:');
  console.log(`  https://${host}`);
  info('O aplicativo acha esse endereço sozinho depois de conectar uma vez, ou já vem com ele se for gerado agora: jarvis celular instalar --gerar');
}

/** jarvis celular [ação] */
export async function runCelular(argv) {
  printBanner();
  const [action, ...rest] = argv.filter((a) => !a.startsWith('-'));
  switch (action) {
    case undefined: break;
    case 'instalar': return install(argv);
    case 'enviar': return send(argv);
    case 'parear': return pair();
    case 'cabo': return cable();
    case 'sem-cabo':
      updateVoiceConfig({ celularCabo: false });
      await unlinkCable().catch(() => {});
      return success('A ligação pelo cabo foi desfeita.');
    case 'tailscale': return tailscale(argv);
    case 'lista': break;
    case 'remover':
      if (!rest.length) throw new Error('Diga qual: jarvis celular remover <nome>');
      if (!removePhone(rest.join(' '))) throw new Error('Não achei esse celular. Veja os nomes: jarvis celular lista');
      return success('Celular removido. Ele não entra mais.');
    // PhoneBox: opção antiga, só avisos
    case 'ligar': case 'desligar':
      updateVoiceConfig({ phonebox: action === 'ligar' });
      return success(action === 'ligar' ? 'Avisos pelo PhoneBox ligados.' : 'Avisos pelo PhoneBox desligados.');
    case 'testar':
      try { await pushTest(); } catch { throw new Error(`O PhoneBox não respondeu em ${PHONEBOX_URL}. Confira se o agente dele está aberto neste computador.`); }
      return success('Aviso de teste entregue ao PhoneBox.');
    default: throw new Error(USAGE);
  }

  const cfg = readVoiceConfig();
  const phones = listPhones();
  printBox([
    `${chalk.bold('Celulares pareados')}  ${phones.length ? phones.map((p) => `${p.nome} (visto em ${new Date(p.visto).toLocaleString('pt-BR')})`).join('\n                    ') : 'nenhum'}`,
    `${chalk.bold('Cabo USB')}            ${cfg.celularCabo ? chalk.green('ligado') : 'desligado'}`,
    `${chalk.bold('Sem cabo')}            ${cfg.celularHost ? chalk.green(cfg.celularHost) : 'desligado (precisa do Tailscale)'}`,
    ...(isPhoneboxEnabled() ? [`${chalk.bold('PhoneBox')}            ligado`] : []),
  ].join('\n'), { title: 'celular' });
  if (phones.length === 0) info('Para começar, conecte o cabo e rode: jarvis celular instalar');
  if (!readPanelLink()) warn('O painel está fechado. O celular só funciona com ele aberto.');
  dim(`  ${USAGE.replace('Use: ', '')}`);
  dim('  Passo a passo: docs/celular.md');
  blank();
}
