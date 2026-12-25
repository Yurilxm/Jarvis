import { discover } from '../tv/discover.js';
import { connectAdb } from '../tv/control.js';
import { ALLOW, runTv } from '../tv/requests.js';
import { isHomeIp, KINDS, listTvs, removeTv, saveTv } from '../tv/store.js';
import { printBanner, info, success, dim, blank } from '../ui.js';

const KEY = { ligar: 'ligar', desligar: 'desligar', mudo: 'mudo', inicio: 'inicio', pausar: 'pausar' };

/** jarvis tv [procurar | usar <endereço> [nome] | esquecer <endereço> | ligar | desligar | mudo | pausar | inicio] */
export async function runTvCommand(args) {
  printBanner();
  const [action, ip, ...rest] = args.filter((a) => !a.startsWith('--'));
  if (!action) {
    const all = listTvs();
    for (const t of all) { info(t.nome); dim(`    ${t.ip}  ${KINDS[t.tipo]}`); }
    if (!all.length) info('Nenhuma TV guardada. Rode: jarvis tv procurar');
  } else if (action === 'procurar') {
    info('Procurando na rede de casa. Leva uns dez segundos...');
    const { fala, linhas = [] } = await runTv({ acao: 'procurar' }, { find: discover });
    linhas.forEach((l) => dim(`  ${l}`));
    blank();
    info(fala);
  } else if (action === 'usar') {
    if (!isHomeIp(ip)) throw new Error('Use: jarvis tv usar 192.168.0.10 "TV da sala"');
    const roku = (await fetch(`http://${ip}:8060/query/device-info`, { redirect: 'error', signal: AbortSignal.timeout(4000) }).then((r) => r.ok, () => false));
    const state = roku ? 'pronta' : await connectAdb(ip);
    if (state === 'sem-resposta') throw new Error('Esse aparelho não aceita controle pela rede. Se for Android, ligue a depuração pela rede nas opções do desenvolvedor.');
    saveTv({ nome: rest.join(' ') || (roku ? 'Roku' : 'TV Box'), ip, tipo: roku ? 'roku' : 'adb' });
    if (state === 'permitir') info(ALLOW); else success('TV guardada. Experimente: jarvis tv ligar');
  } else if (action === 'esquecer') {
    info(removeTv(ip) ? 'Esqueci essa TV.' : 'Eu não tinha essa TV. Veja as guardadas: jarvis tv');
  } else if (Object.hasOwn(KEY, action)) info((await runTv({ acao: 'tecla', tecla: KEY[action] })).fala);
  else throw new Error('Use: jarvis tv [procurar | usar <endereço> | esquecer <endereço> | ligar | desligar | mudo | pausar | inicio]');
  blank();
}
