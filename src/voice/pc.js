import { closeApp, findApp, findFolder, launchApp, listApps, lockScreen, mediaKey, openFolder, power, showDesktop } from '../pc/apps.js';
import { rememberOpen } from '../pc/requests.js';
import { runVolume, systemVolume } from '../pc/volume.js';
import { findBrowser, openWeb } from '../pc/web.js';

/** Ações no computador, por voz, no painel ou pelo celular. */
const DEFAULTS = { listApps, launchApp, findFolder, openFolder, closeApp, mediaKey, volume: systemVolume, lockScreen, showDesktop, power, openUrl: openWeb, browser: findBrowser, windows: process.platform === 'win32' };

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
    default:
  }

  if (r.acao === 'abrir' && r.tipo !== 'pasta') rememberOpen(r.alvo);
  if (r.tipo === 'site') return (await d.openUrl(r.url)) ? say(`Abri o ${capital(r.alvo)}.`) : say('Não consegui abrir o navegador.', 'error');

  if (r.acao === 'fechar') {
    const [app] = findApp(r.alvo, await d.listApps());
    const names = [...new Set([app?.nome, r.alvo].filter(Boolean))];
    for (const name of names) if (await d.closeApp(name)) return say(`Fechei o ${capital(name)}. Se havia algo para salvar, ele está perguntando.`);
    return say(`Não achei ${capital(r.alvo)} aberto.`);
  }

  const folder = r.tipo === 'pasta' || !r.tipo ? d.findFolder(r.alvo, r.tipo === 'pasta' ? projects : []) : null;
  if (folder && (r.tipo === 'pasta' || folder.caminho.startsWith('shell:'))) return (await d.openFolder(folder)) ? say(`Abri a pasta ${folder.nome}.`) : say('Não consegui abrir a pasta.', 'error');
  if (r.tipo === 'pasta') return say(`Não achei a pasta ${r.alvo}. Procuro nos projetos e nas suas pastas principais.`);

  const found = findApp(r.alvo, await d.listApps());
  if (found.length === 1) return (await d.launchApp(found[0])) ? say(`Abrindo ${found[0].nome}.`) : say(`Não consegui abrir ${found[0].nome}.`, 'error');
  if (found.length > 1) return say(`Achei mais de um: ${found.slice(0, 4).map((a) => a.nome).join(', ')}. Qual deles?`);
  // O Windows nem sempre lista o navegador, mesmo instalado
  const navegador = r.alvo.match(/^(?:google |microsoft )?(chrome|brave|edge|opera|firefox)(?: gx)?$/)?.[1];
  if (navegador && d.browser(navegador) && await d.openUrl('https://www.google.com', { navegador })) return say(`Abri o ${capital(navegador)}.`);
  if (/^(navegador|internet)$/.test(r.alvo) && await d.openUrl('https://www.google.com')) return say('Abri o navegador.');
  return say(`Não achei ${capital(r.alvo)} neste computador.`);
}
