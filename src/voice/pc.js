import { browserTabs, closeApp, closestOpen, closeWindow, closeWindows, openWindows, pendingPower, terminalTabs, terminalWindows, findApp, findFolder, frontWindow, launchApp, listApps, lockScreen, mediaKey, openFolder, power, showDesktop } from '../pc/apps.js';
import { normalize } from './intentMatcher.js';
import { lastOpened, rememberOpen } from '../pc/requests.js';
import { runVolume, systemVolume } from '../pc/volume.js';
import { isRiot, openRiot, riotSaid } from '../pc/games.js';
import { siteTab } from '../pc/tabs.js';
import { findBrowser, openWeb } from '../pc/web.js';
import { monitorOn } from '../pc/monitor.js';

/** Ações no computador, por voz, no painel ou pelo celular. */
const DEFAULTS = { monitorOn, openRiot, siteTab, browserTabs, listApps, launchApp, findFolder, openFolder, closeApp, closeWindow, closeWindows, openWindows, terminalWindows, terminalTabs, pendingPower, frontWindow, mediaKey, volume: systemVolume, lockScreen, showDesktop, power, openUrl: openWeb, browser: findBrowser, windows: process.platform === 'win32' };

const capital = (s) => s.replace(/^./, (c) => c.toUpperCase());

/**
 * @param {ReturnType<typeof import('../pc/requests.js').pcRequest>} r
 * @returns {Promise<{ action: string, question?: string, match?: object }>}
 */
/** "uma janela do terminal com 2 abas: npm test; PowerShell" */
const terminals = (tabs) => {
  const names = tabs.flat().slice(0, 6).map((t) => t.replace(/[^\p{L}\p{N} ._:-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'sem nome');
  const total = tabs.flat().length;
  return `${tabs.length === 1 ? 'uma janela' : `${tabs.length} janelas`} do terminal${total > tabs.length ? `, com ${total} abas` : ''}: ${names.join('; ')}`;
};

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
    case 'vai-desligar': { const p = d.pendingPower(); return { ...(await say(p ? `Sim, vai ${p.acao} em ${Math.max(1, Math.round((p.em - Date.now()) / 1000))} segundos. Para desistir, diga: cancela o desligamento.` : 'Não. Não há nenhum desligamento marcado.')), aside: true }; }
    case 'nao-desligar': { const p = d.pendingPower(); await d.power('cancelar'); return say(p ? 'Cancelei. O computador continua ligado.' : 'Não vou desligar. O computador continua ligado, sem nenhum desligamento marcado.'); }
    case 'fechar-tudo': {
      if (confirmed && r.janelas) {
        const left = await d.closeWindows(r.janelas.map((w) => w.h));
        const names = [...new Set(r.janelas.filter((w) => left.includes(w.h)).map((w) => w.nome))];
        return say(names.length ? `Fechei o que dava. Ainda ${names.length === 1 ? 'está aberto' : 'estão abertos'}: ${names.join(', ')}. Veja se há algo para salvar.` : 'Fechei tudo. O painel e o terminal continuam abertos.');
      }
      const keep = (w) => (r.menos ?? []).some((m) => [w.nome, w.p, w.t].some((x) => normalize(x ?? '').includes(m)));
      const janelas = (await d.openWindows()).filter((w) => !keep(w));
      if (!janelas.length) return say('Não há nenhum programa aberto para fechar.');
      const names = [...new Set(janelas.map((w) => w.nome))];
      return { action: 'confirm', question: `Fecho ${names.length === 1 ? 'este programa' : `estes ${names.length} programas`}: ${names.slice(0, 10).join(', ')}${names.length > 10 ? ` e mais ${names.length - 10}` : ''}? O painel e o terminal ficam.`, match: { argv: ['__pc__'], request: { ...r, janelas }, description: 'Fecha os programas abertos' } };
    }
    case 'ver-terminais': {
      const tabs = await d.terminalTabs();
      return { ...(await say(tabs.length ? `Vejo ${terminals(tabs)}. Para fechar, diga: fecha o terminal.` : 'Não há terminal aberto.')), aside: true };
    }
    case 'fechar-terminal': {
      if (confirmed && r.janelas) return say((await d.closeWindows(r.janelas)).length ? 'Pedi para fechar, mas o terminal está perguntando se é para fechar todas as abas. Confirme na janela dele.' : 'Fechei o terminal.');
      const janelas = await d.terminalWindows();
      const tabs = janelas.length ? await d.terminalTabs().catch(() => []) : [];
      return janelas.length ? { action: 'confirm', question: `Fecho ${tabs.flat().length > 1 ? terminals(tabs) : 'o terminal'}? O que estiver rodando ${tabs.flat().length > 1 ? 'em todas elas' : 'nele'} para.`, match: { argv: ['__pc__'], request: { ...r, janelas }, description: 'Fecha o terminal' } } : say('Não há terminal aberto.');
    }
    case 'desligar': case 'reiniciar':
      if (!confirmed) return { action: 'confirm', question: `${r.acao === 'desligar' ? 'Desligo' : 'Reinicio'} o computador em um minuto? Salve o que estiver aberto.`, match: { argv: ['__pc__'], request: r, description: `${capital(r.acao)} o computador` } };
      // Desligado por DDC/CI, o monitor não voltaria sozinho na próxima vez
      Promise.resolve().then(d.monitorOn).catch(() => {});
      return (await d.power(r.acao)) ? say(`Vou ${r.acao} o computador em um minuto. Para desistir, diga: cancela o desligamento.`) : say('Não consegui.', 'error');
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

  const last = lastOpened();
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
  if (r.tipo === 'site') {
    const there = await d.siteTab(r.alvo, r.url);
    if (there) return say(there === 'atras' ? `O ${capital(r.alvo)} já está aberto, atrás da sua tela cheia.` : `O ${capital(r.alvo)} já estava aberto. Fui até a aba.`);
  }
  if (r.tipo === 'site') return (await d.openUrl(r.url)) ? say(`Abri o ${capital(r.alvo)}.`) : say('Não consegui abrir o navegador.', 'error');

  if (r.acao === 'fechar') {
    // Navegador com várias abas: pergunta aqui, e com o "sim" o aviso do navegador é aceito também
    if (!confirmed) {
      const many = [];
      for (const name of [r.alvo, ...(r.mais ?? [])].filter((n) => /^(google |microsoft )?(chrome|brave|edge|opera|vivaldi)( gx)?$/.test(n))) { const n = await d.browserTabs(name).catch(() => 0); if (n > 1) many.push(`o ${capital(name)}, com ${n} abas abertas`); }
      if (many.length) return { action: 'confirm', question: `Fecho ${many.join(', e ')}?`, match: { argv: ['__pc__'], request: r, description: 'Fecha o navegador' } };
    }
    if (r.mais?.length) {
      const said = [];
      const { mais, ...one } = r;
      for (const alvo of [...new Set([r.alvo, ...mais])]) await pcAction({ ...one, alvo }, { speak: async (t) => said.push(t), projects, pc, confirmed });
      return say(said.join(' '));
    }
    const [app] = findApp(r.alvo, await d.listApps());
    const names = [...new Set([app?.nome, r.alvo].filter(Boolean))];
    const tries = [...names, null]; // por último, o que está aberto com nome quase igual
    for (const one of tries) {
      const name = one ?? closestOpen(r.alvo, await Promise.resolve(d.openWindows()).catch(() => []) ?? []);
      if (!name || (one === null && names.includes(name))) continue;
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
  if (found.length === 1 && isRiot(found[0]) && !r.novo) {
    await speak(`Abrindo ${found[0].nome}. Leva alguns segundos.`, { bargeIn: false });
    return say(riotSaid(found[0].nome, (await d.openRiot(found[0], { launch: d.launchApp })).estado));
  }
  if (found.length === 1) {
    const shown = await (r.novo ? d.launchApp(found[0], { novo: true }) : d.launchApp(found[0]));
    if (shown === 'aberto') return say(`O ${found[0].nome} já estava aberto. Coloquei na sua frente.`);
    if (shown === 'aberto-atras') return say(`O ${found[0].nome} já está aberto, atrás. Para ver, diga: coloca na minha tela.`);
    if (shown) return say(shown === 'atras' ? `Abri o ${found[0].nome} atrás, para não atrapalhar. Para ver, diga: coloca na minha tela.` : `Abrindo ${found[0].nome}.`);
  }
  if (found.length === 1) return say(`Não consegui abrir ${found[0].nome}.`, 'error');
  if (found.length > 1) return say(`Achei mais de um: ${found.slice(0, 4).map((a) => a.nome).join(', ')}. Qual deles?`);
  // O Windows nem sempre lista o navegador, mesmo instalado
  const navegador = r.alvo.match(/^(?:google |microsoft )?(chrome|brave|edge|opera|firefox)(?: gx)?$/)?.[1];
  if (navegador && d.browser(navegador) && await d.openUrl('https://www.google.com', { navegador })) return say(`Abri o ${capital(navegador)}.`);
  // "Abre meu altar", logo depois de falar do WhatsApp: ouviu errado. Oferece, não abre sozinho
  if (last) rememberOpen(last); // o que não existe não fica como assunto
  if (last && normalize(last) !== normalize(r.alvo) && !confirmed && findApp(last, await d.listApps()).length === 1) return { action: 'confirm', question: `Não achei ${capital(r.alvo)}. Você quis dizer ${capital(last)}?`, match: { argv: ['__pc__'], request: { ...r, alvo: last }, description: `Abre ${last}` } };
  return say(`Não achei ${capital(r.alvo)} neste computador.`);
}
