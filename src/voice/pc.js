import { closeApp, closeWindow, findApp, findFolder, frontWindow, launchApp, listApps, lockScreen, mediaKey, openFolder, power, showDesktop } from '../pc/apps.js';
import { normalize } from './intentMatcher.js';
import { rememberOpen } from '../pc/requests.js';
import { runVolume, systemVolume } from '../pc/volume.js';
import { findBrowser, openWeb } from '../pc/web.js';

/** Ações no computador, por voz, no painel ou pelo celular. */
const DEFAULTS = { listApps, launchApp, findFolder, openFolder, closeApp, closeWindow, frontWindow, mediaKey, volume: systemVolume, lockScreen, showDesktop, power, openUrl: openWeb, browser: findBrowser, windows: process.platform === 'win32' };

const capital = (s) => s.replace(/^./, (c) => c.toUpperCase());

/**
 * @param {ReturnType<typeof import('../pc/requests.js').pcRequest>} r
 * @returns {Promise<{ action: string, question?: string, match?: object }>}
 */
export async function pcAction(r, { speak, projects = [], pc = {}, confirmed = false }) {
  const d = { ...DEFAULTS, ...pc };
  const say = async (text, action = 'done') => { await speak(text); return { action }; };
  if (!d.windows) return say('Isso só funciona no Windows.', 'error');

  switch (r.acao) {
    case 'qual': return say(`Qual ${r.tipo}? Diga o nome, por exemplo: abre ${r.tipo === 'pasta' ? 'a pasta Downloads' : 'a Steam'}.`);
    case 'volume': case 'mais': case 'menos': case 'mudo': case 'volume-atual': return { ...(await say(await runVolume(r, d))), aside: r.acao === 'volume-atual' };
    case 'proxima': case 'anterior': case 'tocar': await d.mediaKey(r.acao); return say('Pronto.');
    case 'minimizar': await d.showDesktop(); return say('Minimizei tudo.');
    case 'bloquear': return (await d.lockScreen()) ? say('Bloqueei o computador.') : say('Não consegui bloquear.', 'error');
    case 'nao-desligar': await d.power('cancelar'); return say('Cancelei. O computador continua ligado.');
    case 'desligar': case 'reiniciar':
      if (!confirmed) return { action: 'confirm', question: `${r.acao === 'desligar' ? 'Desligo' : 'Reinicio'} o computador em um minuto? Salve o que estiver aberto.`, match: { argv: ['__pc__'], request: r, description: `${capital(r.acao)} o computador` } };
      return (await d.power(r.acao)) ? say('Combinado: um minuto. Para desistir, diga: cancela o desligamento.') : say('Não consegui.', 'error');
    case 'fechar-frente': {
      if (confirmed && r.h) {
        const n = await d.closeWindow(r.h);
        return say(n === 'aberto' ? `Pedi para fechar, mas o ${r.nome} continua aberto. Veja se ele está perguntando algo.` : n ? `Fechei o ${r.nome}.` : 'Essa janela já não está aberta.');
      }
      const w = await d.frontWindow();
      return w ? { action: 'confirm', question: `Fecho a janela do ${w.nome}?`, match: { argv: ['__pc__'], request: { ...r, ...w }, description: `Fecha a janela do ${w.nome}` } } : say('Não achei nenhuma janela aberta.');
    }
    default:
  }

  if (r.acao === 'abrir' && r.tipo !== 'pasta') rememberOpen(r.alvo);
  if (r.acao === 'instalado' || r.acao === 'baixar') {
    const [app] = findApp(r.alvo, await d.listApps());
    if (app) { rememberOpen(app.nome); return say(`Sim, o ${app.nome} está instalado neste computador. Para abrir, diga: abre ele.`); }
    if (r.acao === 'instalado') return say(`Não achei ${capital(r.alvo)} entre os programas instalados.`);
    return (await d.openUrl(`https://www.google.com/search?${new URLSearchParams({ q: `baixar ${r.alvo} para Windows site oficial` })}`)) ? say(`${capital(r.alvo)} não está instalado. Abri a busca: baixe pelo site oficial, porque anúncios costumam vir antes.`) : say('Não consegui abrir o navegador.', 'error');
  }
  // Tem o programa instalado: ele ganha do site, a não ser que a pessoa diga "site"
  if (r.tipo === 'site' && !r.claro && !/^(google|drive|google drive|gmail)$/.test(r.alvo)) {
    const app = (await Promise.resolve(d.listApps()).catch(() => [])).find((a) => normalize(a.nome) === r.alvo);
    if (app && await d.launchApp(app)) return say(`Abri o ${app.nome}.`);
  }
  if (r.tipo === 'site') return (await d.openUrl(r.url)) ? say(`Abri o ${capital(r.alvo)}.`) : say('Não consegui abrir o navegador.', 'error');

  if (r.acao === 'fechar') {
    const [app] = findApp(r.alvo, await d.listApps());
    const names = [...new Set([app?.nome, r.alvo].filter(Boolean))];
    for (const name of names) {
      const n = await d.closeApp(name);
      if (n === 'aberto') return say(`Pedi para fechar o ${capital(name)}, mas ele continua aberto. Veja se está perguntando algo.`);
      if (n) return say(`Fechei o ${capital(name)}.`);
    }
    return say(`Não achei ${capital(r.alvo)} aberto.`);
  }

  const folder = r.tipo === 'pasta' || !r.tipo ? d.findFolder(r.alvo, r.tipo === 'pasta' ? projects : []) : null;
  if (folder && (r.tipo === 'pasta' || folder.caminho.startsWith('shell:'))) return (await d.openFolder(folder)) ? say(`Abri a pasta ${folder.nome}.`) : say('Não consegui abrir a pasta.', 'error');
  if (r.tipo === 'pasta') return say(`Não achei a pasta ${r.alvo}. Procuro nos projetos e nas suas pastas principais.`);

  // Antes da lista: "navegador" é o preferido, não o primeiro com esse nome
  if (/^(navegador|internet)( (padrao|preferido))?$/.test(r.alvo) && await d.openUrl('https://www.google.com')) return say('Abri o navegador.');
  const found = findApp(r.alvo, await d.listApps());
  if (found.length === 1) return (await d.launchApp(found[0])) ? say(`Abrindo ${found[0].nome}.`) : say(`Não consegui abrir ${found[0].nome}.`, 'error');
  if (found.length > 1) return say(`Achei mais de um: ${found.slice(0, 4).map((a) => a.nome).join(', ')}. Qual deles?`);
  // O Windows nem sempre lista o navegador, mesmo instalado
  const navegador = r.alvo.match(/^(?:google |microsoft )?(chrome|brave|edge|opera|firefox)(?: gx)?$/)?.[1];
  if (navegador && d.browser(navegador) && await d.openUrl('https://www.google.com', { navegador })) return say(`Abri o ${capital(navegador)}.`);
  return say(`Não achei ${capital(r.alvo)} neste computador.`);
}
