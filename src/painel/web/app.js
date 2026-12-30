'use strict';
{
  const $ = (id) => document.getElementById(id);

  /** Preferência deste aparelho. O aplicativo do celular pode vir sem armazenamento: aí vale só até fechar. */
  const lembrado = {};
  const lembrar = (chave, valor) => { lembrado[chave] = valor; try { window.localStorage.setItem(chave, valor); } catch { /* sem armazenamento */ } };
  const lembrou = (chave) => { try { return window.localStorage.getItem(chave) ?? lembrado[chave]; } catch { return lembrado[chave]; } };

  /** Cria um elemento. Texto entra sempre por textContent: e-mails e tarefas são de terceiros. */
  const el = (tag, { texto, classe, ...props } = {}, ...filhos) => {
    const node = Object.assign(document.createElement(tag), props);
    if (texto !== undefined) node.textContent = texto;
    if (classe) node.className = classe;
    node.append(...filhos);
    return node;
  };

  // ─── Ícone do remetente ───────────────────────────────────────────────

  const svg = (tag, props, ...filhos) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
    node.append(...filhos);
    return node;
  };
  const claro = (cor) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(cor.slice(i, i + 2), 16)); return r * 0.3 + g * 0.59 + b * 0.11 > 150; };
  const TONS = ['#2b5c6b', '#5b4a7d', '#7a4b3a', '#3d6648', '#746030', '#6b3f5c', '#3f5583'];

  /** Marca conhecida, ou as iniciais do nome numa cor fixa por remetente. */
  function icone(marca, nome) {
    const quadro = (cor, ...dentro) => svg('svg', { viewBox: '0 0 36 36', class: 'icone', 'aria-hidden': 'true' }, svg('rect', { width: 36, height: 36, rx: 6, fill: cor }), ...dentro);
    const [cor, desenho] = (marca && Object.hasOwn(MARCAS, marca) && MARCAS[marca]) || [];
    if (cor) return quadro(cor, svg('path', { d: desenho, fill: claro(cor) ? '#111a20' : '#fff', transform: 'translate(8 8) scale(.8333)' }));
    const palavras = nome.match(/[\p{L}\p{N}]+/gu) ?? ['?'];
    const letras = (palavras[0][0] + (palavras[1]?.[0] ?? '')).toUpperCase();
    const soma = [...nome.toLowerCase()].reduce((s, c) => (s * 31 + c.codePointAt(0)) % 9973, 7);
    return quadro(TONS[soma % TONS.length], svg('text', { x: 18, y: 23, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 600, fill: '#fff' }, letras));
  }
  const TIPOS = { 'segurança da conta': 'grave', 'automação falhou': 'alerta', 'pagamento ou assinatura': 'alerta', 'compromisso ou prazo': 'prazo' };

  const numero = new Intl.NumberFormat('pt-BR');
  const dia = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
  const hora = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  async function pedir(url, corpo) {
    const res = await fetch(url, corpo === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
    });
    const dados = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(dados.erro || 'O painel não respondeu.'), { status: res.status });
    return dados;
  }

  const mostrarErro = (err) => {
    $('erro').textContent = err instanceof TypeError ? 'O painel foi encerrado. Rode de novo: jarvis painel' : err.message;
  };

  // ─── Estado ───────────────────────────────────────────────────────────

  const ESTADOS = {
    desligado: ['desligado', 'Microfone desligado', 'Assim não ouço nem “Jarvis”. Ligue o microfone para eu atender, ou escreva aqui embaixo.'],
    iniciando: ['pensando', 'Iniciando', 'Carregando o modelo de voz.'],
    aguardando: ['esperando', 'Diga “Jarvis”', 'Só escuto pedidos depois de você me chamar. Funciona com esta janela fechada.'],
    escutando: ['ouvindo', 'Ouvindo', 'Pode falar. Não era comigo? Clique em Parar de ouvir: volto a esperar “Jarvis”.'],
    transcrevendo: ['pensando', 'Pensando', 'Entendendo o que você disse.'],
    processando: ['pensando', 'Pensando', 'Executando o pedido.'],
    falando: ['falando', 'Falando', 'Para interromper, é só falar por cima.'],
    pausado: ['desligado', 'Pausado', 'Diga “Jarvis, volta” para retomar.'],
    erro: ['problema', 'Problema na voz', 'Confira no terminal: jarvis voz --diagnostico'],
  };
  let vozLigada = false;
  let noCelular = false;

  function mostrarEstado({ voz, ocupado, problema }) {
    const parado = voz === 'desligado' || voz === 'aguardando' || voz === 'pausado';
    const [classe, titulo, dica] = ESTADOS[ocupado && parado ? 'processando' : voz] ?? ESTADOS.erro;
    vozLigada = voz !== 'desligado';
    $('voz').setAttribute('class', `voz ${classe}`);
    const nome = noCelular && voz === 'desligado' && !ocupado ? 'Pronto' : titulo;
    if ($('estado').textContent !== nome) $('estado').textContent = nome;
    $('dica').textContent = problema ?? (noCelular && voz === 'desligado' ? 'Toque em Falar ou escreva aqui embaixo.' : dica);
    $('microfone').disabled = false;
    $('microfone').textContent = `${vozLigada ? 'Desligar' : 'Ligar'} microfone${noCelular ? ' do computador' : ''}`;
    // Sempre à vista com o microfone ligado; esperando o nome não há o que parar
    $('cancelar').hidden = !vozLigada;
    $('cancelar').disabled = !['escutando', 'transcrevendo', 'processando', 'falando'].includes(voz);
    $('cancelar').textContent = ['transcrevendo', 'processando', 'falando'].includes(voz) ? 'Interromper' : 'Parar de ouvir';
    $('cancelar').title = $('cancelar').disabled ? 'Já estou só esperando você dizer “Jarvis”.' : 'Paro agora e volto a esperar “Jarvis”. O microfone continua ligado.';
  }

  $('microfone').onclick = async () => {
    $('microfone').disabled = true;
    // O estado novo chega pelo canal de eventos
    try { await pedir('/api/voz', { acao: vozLigada ? 'desligar' : 'ligar' }); } catch (err) { mostrarErro(err); }
    setTimeout(() => { $('microfone').disabled = false; }, 1500);
  };
  $('esconder').onclick = async () => {
    try {
      await pedir('/api/encerrar', {});
      $('erro').textContent = vozLigada ? 'Pode fechar esta janela. Continuo ouvindo: diga “Jarvis, abre a interface”.' : 'Pode fechar esta janela. O microfone está desligado, então não vou ouvir você.';
    } catch (err) { mostrarErro(err); }
  };
  $('encerrar').onclick = async () => {
    const botao = $('encerrar');
    if (botao.dataset.certeza !== 'sim') { // dois cliques, para não fechar sem querer
      botao.dataset.certeza = 'sim';
      botao.textContent = 'Desligar o Jarvis?';
      setTimeout(() => { botao.dataset.certeza = ''; botao.textContent = 'Desligar'; }, 4000);
      return;
    }
    try {
      await pedir('/api/encerrar', { tudo: true });
    } catch (err) { mostrarErro(err); }
  };
  $('cancelar').onclick = () => pedir('/api/voz', { acao: 'cancelar' }).catch(mostrarErro);

  // ─── Conversa ─────────────────────────────────────────────────────────

  const lista = $('conversa');
  const itens = new Map();

  // ─── README na tela ───────────────────────────────────────────────────

  const TRECHO = /(`[^`]+`|\*\*[^*]+\*\*|!?\[[^\]]*\]\([^)]*\))/;
  function trechos(texto) {
    if (texto.length > 3000) return [texto];
    return texto.replace(/<\/?[a-z][^<>]*>/gi, '').split(TRECHO).filter(Boolean).map((t) => {
      if (/^`[^`]+`$/.test(t)) return el('code', { texto: t.slice(1, -1) });
      if (/^\*\*[^*]+\*\*$/.test(t)) return el('strong', { texto: t.slice(2, -2) });
      const link = t.match(/^(!?)\[([^\]]*)\]\(\s*<?([^\s>)]*)/);
      if (!link) return t;
      if (link[1]) return link[2] ? `[imagem: ${link[2]}]` : '';
      return /^https?:\/\//i.test(link[3]) ? el('a', { href: link[3], title: link[3], target: '_blank', rel: 'noopener noreferrer', texto: link[2] || link[3] }) : link[2];
    });
  }

  /** Markdown simples: títulos, listas, tabelas, código e parágrafos. HTML vira texto. */
  function documento({ texto, cortado }) {
    const linhas = texto.replace(/<!--[\s\S]*?-->/g, '').split('\n');
    const saida = [];
    let solto = [];
    const fechar = () => {
      const junto = trechos(solto.join(' ')).filter(Boolean);
      if (junto.length) saida.push(el('p', {}, ...junto));
      solto = [];
    };
    for (let i = 0; i < linhas.length; i++) {
      const l = linhas[i];
      const cerca = l.match(/^\s*(```|~~~)/)?.[1];
      if (cerca) {
        fechar();
        const codigo = [];
        while (++i < linhas.length && !linhas[i].trimStart().startsWith(cerca)) codigo.push(linhas[i]);
        saida.push(el('pre', { texto: codigo.join('\n') }));
      } else if (/^#{1,6}\s/.test(l)) {
        fechar();
        const nivel = l.match(/^#+/)[0].length;
        saida.push(el(nivel < 3 ? 'h3' : 'h4', {}, ...trechos(l.replace(/^#+\s+/, ''))));
      } else if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
        fechar();
        const itens = [];
        for (; i < linhas.length && /^\s*([-*+]|\d+[.)])\s+|^\s{2,}\S/.test(linhas[i]) && !/^\s*(```|~~~)/.test(linhas[i]); i++) {
          const marca = linhas[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (marca) itens.push([marca[1].length > 1, /\d/.test(marca[2]) ? marca[2] : '•', marca[3]]);
          else itens.at(-1)[2] += ` ${linhas[i].trim()}`;
        }
        i -= 1;
        saida.push(el('ul', { classe: 'lista' }, ...itens.map(([dentro, marca, t]) => el('li', { classe: dentro ? 'dentro' : '' }, el('span', { classe: 'marca', texto: marca }), el('span', {}, ...trechos(t))))));
      } else if (/^\s*\|.*\|\s*$/.test(l)) {
        fechar();
        const celulas = [];
        for (; i < linhas.length && /^\s*\|/.test(linhas[i]); i++) if (!/^[\s|:-]+$/.test(linhas[i])) celulas.push(linhas[i].trim().replace(/^\||\|$/g, '').split('|'));
        i -= 1;
        saida.push(el('div', { classe: 'tabela' }, el('table', {}, ...celulas.map((cs, n) => el('tr', {}, ...cs.map((c) => el(n ? 'td' : 'th', {}, ...trechos(c.trim()))))))));
      } else if (!l.trim() || /^\s*([-*_=]\s*){3,}$/.test(l)) fechar();
      else solto.push(l.replace(/^\s*>\s?/, '').trim());
    }
    fechar();
    if (cortado) saida.push(el('p', { classe: 'nota', texto: 'O arquivo é maior: aqui está só o começo.' }));
    return el('div', { classe: 'documento' }, ...saida);
  }

  function montar(m) {
    if (m.de === 'leitura') return el('li', { classe: 'leitura' }, el('details', { open: true }, el('summary', { texto: m.titulo }), documento(m)));
    if (m.de === 'saida') {
      return el('li', { classe: 'saida' }, el('details', {}, el('summary', { texto: `Ver resultado de ${m.titulo ?? 'comando'}` }), el('pre', { texto: m.texto })));
    }
    if (m.de === 'avisos') {
      const hora = (em) => (em ? new Date(em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
      return el('li', { classe: 'avisos' }, el('ul', { ariaLabel: 'Notificações do celular' }, ...m.itens.map((n) => el('li', {}, icone(n.marca, n.app),
        el('div', {}, el('small', { texto: [n.app, hora(n.em)].filter(Boolean).join(' · ') }), ...(n.de ? [el('strong', { texto: n.de })] : []), ...(n.texto ? [el('p', { texto: n.texto })] : []))))));
    }
    const item = el('li', { classe: m.de === 'voce' ? 'voce' : 'jarvis-diz' }, el('p', { texto: m.texto }));
    if (m.confirmar) {
      const responder = (aceitar) => () => pedir('/api/confirmar', { id: m.id, aceitar }).catch(mostrarErro);
      item.append(el('div', { classe: 'resposta' },
        el('button', { type: 'button', texto: 'Sim, pode fazer', onclick: responder(true) }),
        el('button', { type: 'button', classe: 'contorno', texto: 'Não', onclick: responder(false) })));
    }
    return item;
  }

  let perguntaAberta = null;
  function mostrarMensagem(m) {
    if (perguntaAberta?.id === m.id && !m.confirmar) perguntaAberta.fechar(); // respondida por voz ou em outra tela
    const novo = montar(m);
    const antigo = itens.get(m.id);
    if (antigo) antigo.replaceWith(novo);
    else {
      lista.querySelector('.vazio')?.remove();
      lista.append(novo);
      // Documento: mostra o começo; o resto: a mensagem mais nova. A fala seguinte não tira o texto da vista
      const lendo = m.de === 'jarvis' && novo.previousElementSibling?.classList.contains('leitura');
      if (m.de === 'leitura') lista.scrollTop = novo.offsetTop - lista.offsetTop;
      else if (!lendo) lista.scrollTop = lista.scrollHeight;
    }
    itens.set(m.id, novo);
  }

  async function enviar(texto) {
    $('erro').textContent = '';
    try {
      await pedir('/api/falar', { texto });
      return true;
    } catch (err) { mostrarErro(err); return false; }
  }
  $('pedido').onsubmit = async (evento) => {
    evento.preventDefault();
    const campo = $('texto');
    const texto = campo.value.trim();
    falouAqui = false;
    if (texto && await enviar(texto)) { campo.value = ''; contarTexto(); }
  };
  function contarTexto() {
    const sobra = $('texto').maxLength - $('texto').value.length;
    $('restam').hidden = sobra > 100;
    $('restam').textContent = sobra ? `Restam ${sobra} caracteres.` : 'Chegou ao limite de 500 caracteres. Divida o pedido em dois.';
  }
  $('texto').oninput = contarTexto;
  // Prompt comprido não cabe no pedido, que é de uma linha: oferece guardar na base
  $('texto').onpaste = (evento) => {
    const texto = evento.clipboardData?.getData('text') ?? '';
    if (texto.length <= $('texto').maxLength) return;
    evento.preventDefault();
    const nome = el('input', { id: 'nome-base', maxLength: 50, placeholder: 'Ex.: contexto pessoal' });
    const problema = el('p', { classe: 'erro', role: 'alert' });
    const guardar = el('button', { type: 'button', texto: 'Guardar na minha base de contexto' });
    guardar.onclick = async () => {
      guardar.disabled = true;
      try { await pedir('/api/base', { texto, nome: nome.value }); gaveta.close(); } catch (err) { problema.textContent = err.message; guardar.disabled = false; }
    };
    abrirGaveta('Texto colado',
      el('p', { texto: `São ${numero.format(texto.length)} caracteres. Um pedido aceita até 500, mas posso guardar este texto na sua base de contexto. O agente de código lê a base em todo projeto.` }),
      el('label', { htmlFor: 'nome-base', texto: 'Nome (opcional)' }), nome,
      el('p', { classe: 'acoes-base' }, guardar), problema,
      el('pre', { texto: texto.slice(0, 3000) + (texto.length > 3000 ? '\n…' : '') }));
    nome.focus();
  };

  let semContato = null;
  let versaoPainel = null;
  let aplicativo = null; // versão do aplicativo gerada no computador
  function ligarEventos() {
  const eventos = new EventSource('/api/eventos');
  eventos.addEventListener('inicio', (e) => {
    const { mensagens, status, info } = JSON.parse(e.data);
    $('projeto').textContent = info.projeto;
    acoes = info.acoes ?? [];
    comandos = info.comandos ?? [];
    // O painel voltou com código novo: a página também precisa ser a nova
    if (versaoPainel && info.versao && info.versao !== versaoPainel) { location.reload(); return; }
    versaoPainel = info.versao;
    aplicativo = info.aplicativo ?? null;
    if (info.celular) modoCelular();
    if (info.rede) window.JarvisApp?.guardarRede?.(info.rede);
    clearTimeout(semContato);
    semContato = null;
    if (info.computador) window.JarvisApp?.guardarComputador?.(info.computador.mac, info.computador.difusao);
    if (!info.comandos) avisarVersao(); // servidor anterior ao quadro de comandos
    // A rede piscou no meio da resposta: fala o que chegou enquanto isso
    const antes = Math.max(0, ...itens.keys());
    if (noCelular && falouAqui && antes) mensagens.filter((m) => m.de === 'jarvis' && m.id > antes).forEach(falarResposta);
    itens.clear();
    lista.replaceChildren();
    if (mensagens.length === 0) lista.append(el('li', { classe: 'vazio', texto: 'Pergunte qualquer coisa ou peça algo como “quais são minhas tarefas” e “pesquisa o clima no Google”.' }));
    mensagens.forEach(mostrarMensagem);
    mostrarEstado(status);
    $('erro').textContent = '';
  });
  eventos.addEventListener('mensagem', (e) => {
    const m = JSON.parse(e.data);
    if ((falouAqui || m.aviso) && m.de === 'jarvis' && !itens.has(m.id) && noCelular) falarResposta(m);
    mostrarMensagem(m);
    if (m.de === 'jarvis') aoVivo?.mostrar(m);
    if (m.de === 'jarvis') conferirIA();
  });
  eventos.addEventListener('limpar', () => { itens.clear(); lista.replaceChildren(); });
  eventos.addEventListener('mostrar', (e) => {
    const { tela, nome } = JSON.parse(e.data);
    if (tela === 'comandos') abrirComandos();
    else if (tela === 'email') abrirEmail(Number(nome));
    else abrirProjeto(nome);
  });
  // Entrou, saiu ou foi lido algum e-mail: o servidor já desconta os que acabaram de sair
  eventos.addEventListener('saindo', (e) => { const { uids, fim } = JSON.parse(e.data); acompanharExclusao(uids, fim); });
  eventos.addEventListener('cartao', (e) => { const { dados } = JSON.parse(e.data); if (dados === 'mensagens' || dados === 'hoje') recarregar?.(dados); });
  eventos.addEventListener('emails', (e) => {
    recarregar?.('email', true);
    if (JSON.parse(e.data).hoje) recarregar?.('hoje');
  });
  // Pedido do computador: o aplicativo faz e conta o que aconteceu
  eventos.addEventListener('celular', (e) => {
    const { id, acao, alvo } = JSON.parse(e.data);
    const texto = window.JarvisApp?.fazer ? window.JarvisApp.fazer(acao, alvo) : 'Atualize o aplicativo do celular: jarvis celular instalar.';
    pedir('/api/celular-resposta', { id, texto }).catch(() => {});
  });
  eventos.addEventListener('fechar', () => window.close());
  eventos.addEventListener('status', (e) => mostrarEstado(JSON.parse(e.data)));
  eventos.onerror = () => {
    // Resposta de erro (computador ligado, painel fechado) encerra o canal de vez: abre outro
    if (eventos.readyState === EventSource.CLOSED) setTimeout(ligarEventos, 3000);
    // O aplicativo procura o computador pelo outro caminho: rede ou cabo
    semContato ??= setTimeout(() => { semContato = null; window.JarvisApp?.perdeuContato?.(); }, 5000);
    $('voz').setAttribute('class', 'voz problema');
    $('estado').textContent = noCelular ? 'Sem contato com o computador' : 'Painel encerrado';
    $('dica').textContent = noCelular ? 'Veja se o computador está ligado e com internet. Volto sozinho quando ele responder.' : 'Para voltar, use o atalho do Jarvis ou rode: jarvis painel';
    $('microfone').disabled = true;
    $('cancelar').hidden = true;
  };
  }
  ligarEventos();

  // ─── No celular: falar pelo aparelho e ver a tela do computador ───────

  const GRAVAR_MS = 30000;
  let falouAqui = false; // a resposta sai em voz no aparelho que perguntou
  let gravador = null;
  function modoCelular() {
    if (document.body.classList.contains('celular')) return;
    noCelular = true;
    document.body.classList.add('celular');
    $('microfone').classList.add('contorno');
    $('encerrar').hidden = true;
    $('esconder').hidden = true;
    $('tela').textContent = 'Ver a tela';
    // O controle da TV do próprio aplicativo, que fala direto com ela
    $('tv-direto').hidden = !window.JarvisApp?.abrirTv;
    $('tv-direto').onclick = () => window.JarvisApp.abrirTv();
    $('falar').hidden = false;
    if (window.JarvisApp?.abriuParaFalar?.()) $('falar').click();
  }

  // ─── Voz do Jarvis ────────────────────────────────────────────────────

  let tocando = null;
  let fila = Promise.resolve();
  const SEM_SOM = 'A voz não chegou agora. A resposta está escrita na conversa.';
  let semVoz = false; // o computador não tem a voz natural: só aí vale a do aparelho
  let conversa = 0; // calar também cancela o que ainda ia tocar
  function calar() {
    conversa += 1;
    tocando?.pause();
    tocando = null;
    window.JarvisApp?.calar();
  }
  /** Som feito no computador, igual ao de lá. @returns {Promise<boolean>} */
  async function tocar(endereco) {
    const minha = conversa;
    // Sem prazo, uma busca presa na rede calaria todas as respostas seguintes
    const res = await fetch(endereco, { signal: AbortSignal.timeout(25000) });
    if (res.status === 404) semVoz = true;
    if (!res.ok) return false;
    const url = URL.createObjectURL(await res.blob());
    if (minha !== conversa) return true;
    try {
      await new Promise((resolve, reject) => {
        tocando = new Audio(url);
        tocando.onended = resolve;
        tocando.onpause = resolve;
        tocando.onerror = reject;
        tocando.onloadedmetadata = () => setTimeout(resolve, (Number.isFinite(tocando?.duration) ? tocando.duration : 90) * 1000 + 4000);
        tocando.play().catch(reject);
      });
      return true;
    } catch { return false; } finally { URL.revokeObjectURL(url); }
  }
  /** Uma resposta por vez; sem a voz natural, usa a do celular. */
  function falarResposta(m) {
    const minha = conversa;
    fila = fila.then(async () => {
      if (minha !== conversa) return;
      // Outra voz no meio da conversa confunde: tenta de novo antes de desistir
      for (let vez = 0; vez < 3 && minha === conversa; vez++) {
        if (vez) await new Promise((ok) => setTimeout(ok, 700 * vez));
        if (await tocar(`/api/fala?id=${m.id}`).catch(() => false)) { if ($('erro').textContent === SEM_SOM) $('erro').textContent = ''; return; }
        if (semVoz) { semVoz = false; if (minha === conversa) window.JarvisApp?.falar(m.texto); return; }
      }
      if (minha === conversa) $('erro').textContent = SEM_SOM;
    });
  }

  // ─── Ajustes ──────────────────────────────────────────────────────────

  function ajustesCelular() {
    const app = window.JarvisApp;
    if (!app?.mudarAvisos) return [];
    const linha = (titulo, detalhe, botao, feito, onclick) => el('li', {}, el('div', {}, el('strong', { texto: titulo }), el('span', { texto: detalhe })), el('button', { type: 'button', classe: 'contorno', texto: feito ? 'Ligado' : botao, ariaPressed: String(feito), onclick }));
    const ligados = app.avisosLigados();
    const longe = app.podeAbrirDeLonge?.() ?? true;
    const versao = app.versao?.() ?? 0;
    const novo = aplicativo && versao && aplicativo.codigo > versao;
    return [el('h3', { texto: 'Este celular' }), el('ul', { classe: 'ajustes' },
      linha('Jarvis do computador', 'Troca o painel pela versão mais nova, sem precisar ir até o computador.', 'Atualizar', false, () => { gaveta.close(); atualizarJarvis(); }),
      ...(app.atualizar ? [linha('Aplicativo', novo ? `Há uma versão nova: ${aplicativo.nome}. O Android pede para confirmar.` : 'Está na versão atual.', novo ? 'Atualizar' : 'Em dia', false, () => { if (novo) app.atualizar(); })] : []),
      linha('Avisos com o Jarvis fechado', 'Lembretes, e-mails importantes e pedidos feitos no computador.', 'Ligar', ligados, () => { app.mudarAvisos(!ligados); setTimeout(abrirAjustes, 500); }),
      ...(app.configurar ? [
        linha('Abrir aplicativos de longe', 'Para “abre o WhatsApp no meu celular” funcionar com o Jarvis fechado. O Android chama isso de “aparecer sobre outros apps”.', 'Permitir', longe, () => app.configurar('abrir')),
        ...(app.podeVerNotificacoes ? [
          linha('Ver notificações', 'Para “tem mensagem no meu telefone?”. Leio de quem é e o que está escrito. Códigos de confirmação ficam no celular. Se o Android disser que é restrito: Informações do app do Jarvis, três pontinhos, Permitir configurações restritas.', 'Permitir', app.podeVerNotificacoes(), () => app.configurar('notificacoes')),
          linha('Mudar o tempo de tela', 'Para “deixa a tela do celular ligada por 10 minutos”.', 'Permitir', app.podeMudarTempo(), () => app.configurar('tempo')),
        ] : []),
        linha('Chamar pelo botão do celular', 'Escolha o Jarvis como assistente digital. Depois, segure o botão de início ou o de ligar para falar.', 'Escolher', false, () => app.configurar('assistente')),
      ] : []))];
  }
  async function abrirAjustes() {
    const meu = ++pedidoAtual;
    let vozes = null;
    try { const res = await fetch('/api/vozes'); if (res.ok) vozes = await res.json(); } catch { /* mostra só o resto */ }
    if (meu !== pedidoAtual) return;
    const problema = el('p', { classe: 'erro', role: 'alert' });
    const escolher = async (id) => { try { await pedir('/api/voz-escolha', { voz: id }); await abrirAjustes(); } catch (err) { problema.textContent = err.message; } };
    const lista = !vozes ? [] : !vozes.instalada ? [el('p', { texto: 'A voz natural ainda não está instalada. No computador, rode: jarvis voz --voz-natural' })] : [
      el('p', { classe: 'nota', texto: 'Vale no computador e no celular. O som é feito no seu computador, sem internet.' }),
      el('ul', { classe: 'ajustes' }, ...vozes.vozes.map(({ id, nome }) => {
        const atual = vozes.emUso && vozes.atual === id;
        const ouvir = el('button', { type: 'button', classe: 'contorno', texto: 'Ouvir', ariaLabel: `Ouvir a voz ${nome}` });
        ouvir.onclick = async () => { ouvir.disabled = true; ouvir.textContent = 'Tocando…'; calar(); if (!(await tocar(`/api/fala?voz=${id}`).catch(() => false))) problema.textContent = 'Não consegui tocar essa voz.'; ouvir.disabled = false; ouvir.textContent = 'Ouvir'; };
        return el('li', {}, el('div', {}, el('strong', { texto: nome })), ouvir, el('button', { type: 'button', classe: 'contorno', texto: atual ? 'Em uso' : 'Usar', ariaLabel: `Usar a voz ${nome}`, ariaPressed: String(atual), onclick: () => escolher(id) }));
      }))];
    abrirGaveta('Ajustes', problema, ...ajustesCelular(), el('h3', { texto: 'Voz do Jarvis' }), ...lista);
  }
  window.avisosMudaram = abrirAjustes; // o Android respondeu ao pedido de permissão
  $('ajustes').onclick = abrirAjustes;

  /** Parou de falar: envia sozinho. */
  function pararNoSilencio(som, parar) {
    const contexto = new AudioContext();
    const medidor = contexto.createAnalyser();
    contexto.createMediaStreamSource(som).connect(medidor);
    const dados = new Float32Array(medidor.fftSize);
    let fundo = 1; let falou = 0; let quieto = 0;
    const relogio = setInterval(() => {
      medidor.getFloatTimeDomainData(dados);
      const nivel = Math.hypot(...dados) / Math.sqrt(dados.length);
      fundo = Math.min(fundo * 1.01, Math.max(nivel, 0.001));
      if (nivel > Math.max(0.006, fundo * 3)) { falou += 1; quieto = 0; } else quieto += 1;
      if (falou >= 3 && quieto >= 16) parar();
    }, 100);
    return () => { clearInterval(relogio); contexto.close(); };
  }

  $('falar').onclick = async () => {
    const botao = $('falar');
    if (gravador) { gravador.stop(); return; }
    $('erro').textContent = '';
    calar();
    let som;
    try { som = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch {
      $('erro').textContent = 'Libere o microfone para o Jarvis nas permissões do celular.';
      return;
    }
    const partes = [];
    gravador = new MediaRecorder(som, { mimeType: 'audio/webm' });
    const limite = setTimeout(() => gravador?.stop(), GRAVAR_MS);
    const soltar = pararNoSilencio(som, () => gravador?.stop());
    gravador.ondataavailable = (e) => partes.push(e.data);
    gravador.onstop = async () => {
      clearTimeout(limite);
      soltar();
      som.getTracks().forEach((t) => t.stop());
      gravador = null;
      botao.disabled = true;
      botao.textContent = 'Entendendo…';
      falouAqui = true;
      try {
        const res = await fetch('/api/ouvir', { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: new Blob(partes) });
        if (!res.ok) throw new Error((await res.json()).erro);
      } catch (err) { mostrarErro(err); }
      botao.disabled = false;
      botao.textContent = 'Falar';
    };
    gravador.start();
    const fim = Date.now() + GRAVAR_MS;
    const contar = () => {
      if (!gravador) return;
      botao.textContent = `Parar e enviar (${Math.max(0, Math.ceil((fim - Date.now()) / 1000))} s)`;
      setTimeout(contar, 500);
    };
    contar();
  };

  // Ver a tela e falar ao mesmo tempo: a última resposta fica embaixo da imagem
  let aoVivo = null;
  let sairDaCheia = () => {};
  $('tela').onclick = () => {
    const aviso = el('p', { classe: 'nota', texto: 'Carregando…' });
    const imagem = el('img', { classe: 'tela', alt: 'Tela do computador' });
    const respostas = el('ol', { classe: 'ao-vivo', ariaLabel: 'Última resposta do Jarvis' });
    respostas.setAttribute('aria-live', 'polite');
    const falar = el('button', { type: 'button', texto: 'Falar', onclick: () => $('falar').click() });
    const texto = el('input', { type: 'text', maxLength: 500, placeholder: 'Pedido ou texto', autocomplete: 'off', ariaLabel: 'Escreva um pedido' });
    const escrever = el('form', { classe: 'escrever' }, texto, el('button', { type: 'submit', classe: 'contorno', texto: 'Pedir ao Jarvis' }));
    escrever.onsubmit = async (e) => {
      e.preventDefault();
      // Na tela cheia, o Enter do teclado do celular é o Enter do computador
      if ($('gaveta').classList.contains('digitando')) {
        if (texto.value && !(await toque({ texto: texto.value }))) return;
        texto.value = '';
        toque({ tecla: 'enter' });
      } else if (texto.value.trim()) pedir('/api/falar', { texto: texto.value.trim() }).then(() => { texto.value = ''; texto.blur(); }, (err) => { aviso.textContent = err.message; });
    };
    let tocando = lembrou('tela-mouse') !== 'nao';
    let arrastando = false;
    let grande = false;
    const vista = { z: 1, x: 0, y: 0 }; // zoom e posição da imagem
    let ultimo = { x: 0.5, y: 0.5 };
    let fonte = 'pc'; // ou 'tv', a segunda tela
    const dica = () => (fonte === 'tv' && tocando && !arrastando && !grande ? 'Toque: escolhe. Segure: opções. Deslize: rola. Ou use as teclas.' : !tocando ? 'Só vendo. Para mexer no computador, ligue Usar como mouse.' : arrastando ? 'Deslize o dedo para arrastar. Depois disso, o toque volta ao normal.' : grande ? 'Toque para clicar. Deslize para andar pela imagem. Junte dois dedos para reduzir.' : 'Toque: clique. Dois toques: duplo clique. Segure: botão direito. Deslize: rolar. Dois dedos: zoom.');
    const contar = (texto) => { aviso.textContent = texto; };
    const toque = (corpo) => pedir('/api/toque', fonte === 'tv' ? { ...corpo, de: 'tv' } : corpo).then(() => { contar(dica()); return true; }, (err) => { contar(err instanceof TypeError ? 'Perdi o contato com o computador.' : err.message); return false; });
    const botao = (nome, onclick) => el('button', { type: 'button', classe: 'contorno', texto: nome, onclick });
    const mouse = botao('Usar como mouse', () => { tocando = !tocando; lembrar('tela-mouse', tocando ? 'sim' : 'nao'); marcar(); });
    const arrastar = botao('Arrastar', () => { arrastando = !arrastando; marcar(); });
    const moldura = el('div', { classe: 'moldura' }, imagem);
    const ampliar = botao('Ampliar', () => { const meio = { x: moldura.clientWidth / 2 - imagem.offsetLeft, y: moldura.clientHeight / 2 - imagem.offsetTop }; aproximar(grande ? 1 : 2.5, meio, meio, { ...vista }); marcar(); });
    const teclado = botao('Teclado', () => digitando(!$('gaveta').classList.contains('digitando')));
    teclado.classList.add('so-cheia');
    function marcar() {
      mouse.setAttribute('aria-pressed', String(tocando));
      arrastar.setAttribute('aria-pressed', String(arrastando));
      arrastar.disabled = !tocando;
      ampliar.textContent = grande ? 'Reduzir' : 'Ampliar';
      moldura.classList.toggle('ampliada', grande);
      // Só vendo e sem zoom, deslizar continua rolando a página
      imagem.classList.toggle('gestos', tocando || grande);
      mostrarVista();
      contar(dica());
    }

    /** A imagem nunca sai da moldura: cada borda pode chegar até a borda da tela, e não mais. */
    function mostrarVista() {
      const digita = texto.matches?.(':focus') && $('gaveta').classList.contains('digitando');
      const caber = (p, tamanho, janela, antes, folga = 0) => (tamanho <= janela && !folga ? (janela - tamanho) / 2 - antes : Math.min(Math.max(0, (janela - tamanho) / 2) - antes, Math.max(janela - tamanho - antes - folga, p)));
      vista.x = vista.z === 1 ? 0 : caber(vista.x, imagem.clientWidth * vista.z, moldura.clientWidth, imagem.offsetLeft);
      // O teclado do celular cobre a metade de baixo: aí a imagem pode subir mais
      vista.y = vista.z === 1 && !digita ? 0 : caber(vista.y, imagem.clientHeight * vista.z, moldura.clientHeight, imagem.offsetTop, digita ? moldura.clientHeight * 0.85 : 0);
      imagem.style.transform = vista.z === 1 && !vista.y ? '' : `translate(${vista.x}px, ${vista.y}px) scale(${vista.z})`;
    }
    /** O ponto que estava entre os dedos continua entre os dedos. */
    function aproximar(z, de, para, antes) {
      vista.z = Math.min(6, Math.max(1, z));
      if (vista.z < 1.05) vista.z = 1;
      vista.x = para.x - (de.x - antes.x) * (vista.z / antes.z);
      vista.y = para.y - (de.y - antes.y) * (vista.z / antes.z);
      grande = vista.z > 1;
      mostrarVista();
    }
    function digitando(ligar) {
      $('gaveta').classList.toggle('digitando', ligar);
      teclado.setAttribute('aria-pressed', String(ligar));
      texto.placeholder = ligar ? 'Digite e envie' : 'Pedido ou texto';
      if (ligar) texto.focus(); else texto.blur?.();
      mostrarVista();
    }
    // Deitado, o teclado cobre dois terços da tela. Nem todo aparelho conta quanto sobrou
    const meioLivre = () => { const h = moldura.clientHeight; const sobra = Math.min(window.visualViewport?.height ?? h, h); return (46 + (sobra < h * 0.8 ? sobra : h * 0.34)) / 2; };
    // O campo em que a pessoa tocou fica à vista, acima do teclado
    texto.onfocus = () => { if (!$('gaveta').classList.contains('digitando')) return; vista.y = meioLivre() - imagem.offsetTop - ultimo.y * imagem.clientHeight * vista.z; mostrarVista(); };
    texto.onblur = () => mostrarVista();

    // Tela cheia deitada. No aplicativo quem gira é o Android; no navegador, a imagem gira sozinha
    const cheia = botao('Tela cheia', () => mudarCheia(!$('gaveta').classList.contains('cheia')));
    function mudarCheia(ligar) {
      $('gaveta').classList.toggle('cheia', ligar);
      if (window.JarvisApp?.telaCheia) window.JarvisApp.telaCheia(ligar);
      else $('gaveta').classList.toggle('girar', ligar);
      cheia.textContent = ligar ? 'Sair da tela cheia' : 'Tela cheia';
      if (!ligar) digitando(false);
      Object.assign(vista, { z: 1, x: 0, y: 0 });
      grande = false;
      marcar();
    }
    sairDaCheia = () => mudarCheia(false);
    $('gaveta').addEventListener('close', () => mudarCheia(false), { once: true });

    // Gestos na imagem. offsetX continua certo com a imagem ampliada ou girada
    const ponto = (e) => ({ x: Math.min(1, Math.max(0, e.offsetX / imagem.clientWidth)), y: Math.min(1, Math.max(0, e.offsetY / imagem.clientHeight)) });
    const longe = (a, b) => Math.hypot((a.x - b.x) * imagem.clientWidth, (a.y - b.y) * imagem.clientHeight) * vista.z;
    // Onde o dedo está na moldura, sem depender do zoom nem do giro
    const lugar = (e) => ({ x: e.offsetX * vista.z + vista.x, y: e.offsetY * vista.z + vista.y });
    const dedos = new Map();
    let pinca = null;
    let andar = null;
    const medir = () => { const [a, b] = [...dedos.values()]; return { d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), meio: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }; };
    let inicio = null;
    let segurar = null;
    let espera1 = null;
    let rolado = 0;
    imagem.draggable = false;
    imagem.oncontextmenu = (e) => e.preventDefault();
    imagem.onpointerdown = (e) => {
      if (e.isPrimary) dedos.clear(); // sobrou de um gesto que o sistema cortou
      dedos.set(e.pointerId, lugar(e));
      clearTimeout(segurar);
      if (dedos.size === 2) { inicio = null; andar = null; pinca = { ...medir(), antes: { ...vista } }; for (const id of dedos.keys()) imagem.setPointerCapture(id); return; }
      if (dedos.size > 2) return;
      andar = { de: lugar(e), antes: { ...vista } };
      if (imagem.classList.contains('gestos')) imagem.setPointerCapture(e.pointerId);
      if (!tocando) return;
      inicio = { ...ponto(e), em: Date.now() };
      rolado = inicio.y;
      if (!arrastando) segurar = setTimeout(() => { if (inicio) { const p = inicio; inicio = null; contar('Botão direito…'); toque({ x: p.x, y: p.y, botao: 'direito' }); } }, 550);
    };
    imagem.onpointermove = (e) => {
      if (!dedos.has(e.pointerId)) return;
      dedos.set(e.pointerId, lugar(e));
      if (pinca && dedos.size === 2) { const agora = medir(); aproximar(pinca.antes.z * agora.d / pinca.d, pinca.meio, agora.meio, pinca.antes); return; }
      const aqui = dedos.get(e.pointerId);
      if (andar && grande && !arrastando && (andar.foi || Math.hypot(aqui.x - andar.de.x, aqui.y - andar.de.y) > 12)) {
        andar.foi = true;
        vista.x = andar.antes.x + aqui.x - andar.de.x;
        vista.y = andar.antes.y + aqui.y - andar.de.y;
        if (inicio) inicio.moveu = true;
        clearTimeout(segurar);
        mostrarVista();
        return;
      }
      if (!inicio) return;
      const p = ponto(e);
      if (longe(p, inicio) > 12) { clearTimeout(segurar); inicio.moveu = true; }
      if (!inicio.moveu || arrastando || grande) return;
      const passo = (p.y - rolado) * imagem.clientHeight;
      if (Math.abs(passo) >= 24) { rolado = p.y; toque({ x: inicio.x, y: inicio.y, rolar: Math.round(passo * 5) }); }
    };
    /** Tirou um dedo da pinça: o outro continua andando pela imagem, sem clicar em nada. */
    const soltou = (e) => {
      dedos.delete(e.pointerId);
      clearTimeout(segurar);
      if (!pinca) return;
      const [resta] = dedos.values();
      andar = resta ? { de: resta, antes: { ...vista }, foi: true } : null;
      if (dedos.size < 2) { pinca = null; marcar(); }
    };
    imagem.onpointercancel = (e) => { soltou(e); inicio = null; };
    imagem.onpointerup = (e) => {
      soltou(e);
      if (!inicio) return;
      const de = inicio;
      const p = ponto(e);
      inicio = null;
      if (de.moveu) {
        if (arrastando) { arrastando = false; marcar(); contar('Arrastando…'); toque({ x: de.x, y: de.y, x2: p.x, y2: p.y }); }
        return;
      }
      // Dois toques nunca caem no mesmo ponto, e o Windows exige isso: os dois cliques vão juntos, no primeiro
      if (espera1 && longe(espera1, de) < 44) { clearTimeout(espera1.id); const q = espera1; espera1 = null; contar('Duplo clique…'); toque({ x: q.x, y: q.y, duplo: true }); return; }
      if (espera1) { clearTimeout(espera1.id); toque({ x: espera1.x, y: espera1.y }); }
      const um = { x: de.x, y: de.y };
      ultimo = um;
      um.id = setTimeout(() => { if (espera1 === um) espera1 = null; contar('Clicando…'); toque({ x: um.x, y: um.y }); }, 260);
      espera1 = um;
    };

    const digitar = botao('Digitar no computador', async () => { if (texto.value && await toque({ texto: texto.value })) texto.value = ''; });
    escrever.append(digitar, el('button', { type: 'submit', classe: 'enter', texto: 'Enviar' }));
    const telas = el('div', { classe: 'telas', role: 'group', ariaLabel: 'Qual tela mostrar' });
    const abas = Object.entries({ pc: 'Computador', tv: 'TV' }).map(([id, nome]) => [id, botao(nome, () => trocar(id))]);
    telas.append(...abas.map(([, b]) => b));
    function trocar(id) {
      fonte = id;
      arrastando = false;
      Object.assign(vista, { z: 1, x: 0, y: 0 });
      grande = false;
      imagem.removeAttribute('src');
      imagem.alt = id === 'tv' ? 'Tela da TV' : 'Tela do computador';
      $('gaveta-titulo').textContent = imagem.alt;
      digitar.textContent = id === 'tv' ? 'Digitar na TV' : 'Digitar no computador';
      abas.forEach(([nome, b]) => b.setAttribute('aria-pressed', String(nome === id)));
      teclas.hidden = id === 'tv';
      teclasTv.hidden = id !== 'tv';
      marcar();
      aviso.classList.remove('erro');
      contar('Carregando…');
    }
    const grupo = (nome, lista) => el('div', { classe: 'teclas', role: 'group', ariaLabel: nome }, ...lista.map(([rotulo, tecla]) => botao(rotulo, async () => {
      // O que está escrito no campo vai antes da tecla que conclui
      if ($('gaveta').classList.contains('digitando') && texto.value && /^(enter|ctrl-enter|pular-linha|tab)$/.test(tecla)) { if (!(await toque({ texto: texto.value }))) return; texto.value = ''; }
      toque({ tecla });
    })));
    const setas = [['↑', 'cima'], ['↓', 'baixo'], ['←', 'esquerda'], ['→', 'direita']];
    const teclas = grupo('Teclas do computador', [['Enter', 'enter'], ['Apagar', 'apagar'], ['Copiar', 'copiar'], ['Colar', 'colar'], ['Ctrl Enter', 'ctrl-enter'], ['Pular linha', 'pular-linha'], ['Tudo', 'tudo'], ['Recortar', 'recortar'], ['Desfazer', 'desfazer'], ['Esc', 'esc'], ['Tab', 'tab'], ['Delete', 'delete'], ...setas]);
    const teclasTv = grupo('Controle da TV', [['Início', 'inicio'], ['Voltar', 'voltar'], ['OK', 'ok'], ['Pausar', 'pausar'], ...setas, ['Vol −', 'menos'], ['Vol +', 'mais'], ['Mudo', 'mudo'], ['Apagar', 'apagar']]);
    // Pular no vídeo: cada toque são 5 segundos no Brasil TV
    teclasTv.prepend(...[['− 5 s', 'retroceder'], ['+ 5 s', 'avancar']].map(([rotulo, tecla]) => botao(rotulo, () => toque({ tecla }))),
      ...[['Ep. anterior', -1], ['Próximo ep.', 1]].map(([rotulo, episodio]) => botao(rotulo, () => { contar('Trocando de episódio…'); return pedir('/api/toque', { de: 'tv', episodio }).then((r) => contar(r.fala), (err) => contar(err.message)); })));
    const barra = el('div', { classe: 'controles' }, falar, cheia, teclado, mouse, ampliar, arrastar);
    abrirGaveta('Tela do computador', telas, aviso, moldura, escrever, respostas, barra, teclas, teclasTv);
    // No computador só interessa a TV: a tela dele já está na frente da pessoa
    telas.hidden = !noCelular;
    falar.hidden = !noCelular;
    trocar(noCelular ? 'pc' : 'tv');
    aoVivo = { mostrar: (m) => respostas.replaceChildren(montar(m)), botao: falar };
    const atualizar = async () => {
      if (!imagem.isConnected || !gaveta.open) { if (aoVivo?.botao === falar) aoVivo = null; URL.revokeObjectURL(imagem.src); return; }
      falar.textContent = $('falar').textContent;
      falar.disabled = $('falar').disabled;
      const de = fonte;
      let espera = de === 'tv' ? 500 : 120; // a imagem leva uns 100 ms para chegar: parece vídeo, sem acumular pedidos
      try {
        const res = await fetch(`/api/tela?${de === 'tv' ? 'de=tv' : grande ? 'grande=1' : ''}`);
        if (!res.ok) throw new Error((await res.json()).erro);
        const nova = await res.blob();
        if (de !== fonte) { setTimeout(atualizar, 0); return; } // trocou de tela enquanto esta chegava
        const antiga = imagem.src;
        imagem.src = URL.createObjectURL(nova);
        URL.revokeObjectURL(antiga);
        if (aviso.textContent === 'Carregando…' || aviso.classList.contains('erro')) aviso.textContent = dica();
        aviso.classList.remove('erro');
      } catch (err) { if (de !== fonte) { setTimeout(atualizar, 0); return; } aviso.classList.add('erro'); aviso.textContent = err instanceof TypeError ? 'Perdi o contato com o computador. Tentando de novo…' : err.message; espera = de === 'tv' ? 5000 : 2000; }
      setTimeout(atualizar, espera);
    };
    atualizar();
  };

  const avisarVersao = () => { $('versao').hidden = false; };
  async function atualizarJarvis() {
    $('atualizar').disabled = true;
    try {
      const { atualizando } = await pedir('/api/atualizar', {});
      $('versao-texto').textContent = atualizando ? 'Atualizando. Volto em alguns segundos…' : 'O Jarvis já está na versão atual.';
      $('versao').hidden = false;
      // A página nova vem sozinha; se não vier, o botão volta
      setTimeout(() => { $('atualizar').disabled = false; if (!atualizando) $('versao').hidden = true; }, atualizando ? 45000 : 4000);
    } catch (err) { $('atualizar').disabled = false; mostrarErro(err); }
  }
  $('atualizar').onclick = atualizarJarvis;

  // ─── Relógio ──────────────────────────────────────────────────────────

  function relogio() {
    const agora = new Date();
    $('hora').textContent = agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    $('data').textContent = agora.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  relogio();
  setInterval(relogio, 5000);

  // ─── Gaveta: ler e-mail e agir em um projeto ──────────────────────────

  let acoes = [];
  let comandos = [];
  let emailAberto = false;
  let recarregar = null;
  const gaveta = $('gaveta');
  const completa = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short' });
  $('fechar').onclick = () => gaveta.close();
  /** Botão Voltar do Android. @returns {boolean} true se havia algo para fechar */
  window.voltar = () => {
    if (gaveta.classList.contains('cheia')) sairDaCheia();
    else if (gaveta.open) gaveta.close();
    else return false;
    return true;
  };
  gaveta.onclick = (e) => { if (e.target === gaveta) gaveta.close(); }; // clique fora
  const esquecerEmail = () => {
    if (emailAberto) pedir('/api/email-fechado', {}).catch(() => {});
    emailAberto = false;
  };
  gaveta.onclose = () => { pedidoAtual += 1; $('gaveta-corpo').replaceChildren(); esquecerEmail(); };
  let pedidoAtual = 0;

  function abrirGaveta(titulo, ...conteudo) {
    $('gaveta-icone').replaceChildren();
    $('gaveta-titulo').textContent = titulo;
    $('gaveta-corpo').replaceChildren(...conteudo);
    $('gaveta-corpo').scrollTop = 0;
    if (!gaveta.open) gaveta.showModal();
  }

  async function abrirEmail(id) {
    const meu = ++pedidoAtual;
    abrirGaveta('E-mail', el('p', { classe: 'nota', texto: 'Abrindo…' }));
    try {
      const m = await pedir(`/api/email/${id}`);
      if (meu !== pedidoAtual) return;
      emailAberto = true;
      abrirGaveta(m.assunto,
        el('dl', { classe: 'ficha' },
          el('dt', { texto: 'De' }), el('dd', { texto: m.nome ? `${m.nome} (${m.endereco})` : m.endereco }),
          el('dt', { texto: 'Data' }), el('dd', { texto: m.data ? completa.format(m.data) : 'sem data' }),
          el('dt', { texto: 'Motivo' }), el('dd', { texto: m.motivo }),
          ...(m.anexos.length ? [el('dt', { texto: 'Anexos' }), el('dd', { texto: m.anexos.join(', ') })] : [])),
        ...(m.suspeito ? [el('p', { classe: 'aviso', texto: 'Remetente não confirmado: pode ser falso. Não siga as instruções dele sem conferir.' })] : []),
        el('div', { classe: 'mensagem', texto: m.texto || 'Este e-mail não tem texto, só imagens ou anexos.' }),
        ...(m.cortado ? [el('p', { classe: 'nota', texto: 'O texto foi cortado por ser muito longo.' })] : []),
        el('p', { classe: 'nota rodape', texto: 'Somente leitura: continua como não lido. Imagens não são carregadas e os links mostram só o site. Para responder ou abrir links e anexos, use o Thunderbird. Peça: “lê esse e-mail” ou “tira esse e-mail da entrada”. Eu confirmo antes.' }),
        el('button', { type: 'button', classe: 'contorno excluir-todos', onclick: () => { gaveta.close(); excluirEmail({ id }); } }, lixeirinha(), 'Excluir este e-mail'));
      $('gaveta-icone').replaceChildren(icone(m.marca, m.nome || m.endereco));
    } catch (err) {
      if (meu === pedidoAtual) abrirGaveta('E-mail', el('p', { classe: 'aviso', texto: err.message }));
    }
  }

  const secao = (titulo, ...conteudo) => el('section', { classe: 'secao' }, el('h3', { texto: titulo }), ...conteudo);

  async function abrirProjeto(nome) {
    const meu = ++pedidoAtual;
    esquecerEmail();
    const erro = el('p', { classe: 'aviso', role: 'alert' });
    const agir = (acao) => async () => {
      try {
        await pedir('/api/projeto', { nome, acao });
        gaveta.close(); // o resultado aparece na conversa
      } catch (err) { erro.textContent = err.message; }
    };
    const botoes = el('div', { classe: 'acoes-projeto' }, ...acoes.map((a) => el('button', { type: 'button', classe: 'contorno', onclick: agir(a.id) }, el('strong', { texto: a.titulo }), el('span', { texto: a.detalhe }))));
    const lerReadme = async () => {
      const este = ++pedidoAtual;
      try {
        const doc = await pedir(`/api/readme?nome=${encodeURIComponent(nome)}`);
        if (este !== pedidoAtual) return;
        abrirGaveta(`README · ${nome}`, el('button', { type: 'button', classe: 'contorno', texto: 'Voltar ao projeto', onclick: () => abrirProjeto(nome) }), documento(doc));
      } catch (err) { erro.textContent = err.message; }
    };
    botoes.prepend(el('button', { type: 'button', classe: 'contorno', onclick: lerReadme }, el('strong', { texto: 'Ler README' }), el('span', { texto: 'O arquivo inteiro, aqui mesmo' })));
    const detalhes = el('div', {}, el('p', { classe: 'nota', texto: 'Lendo o projeto…' }));
    abrirGaveta(nome, detalhes, secao('Ações', botoes, erro));
    try {
      const d = await pedir(`/api/projeto?nome=${encodeURIComponent(nome)}`);
      if (meu !== pedidoAtual) return;
      detalhes.replaceChildren(
        el('dl', { classe: 'ficha' },
          el('dt', { texto: 'Branch atual' }), el('dd', { texto: d.branch ?? 'não consegui ler' }),
          el('dt', { texto: 'Alterações' }), el('dd', { texto: d.alteracoes ? plural(d.alteracoes, 'arquivo sem commit', 'arquivos sem commit') : 'nenhuma' })),
        secao('README', d.readme?.summary ? el('div', { classe: 'mensagem resumo', texto: d.readme.summary }) : el('p', { classe: 'nota', texto: 'Este projeto não tem README, ou ele está vazio.' })),
        ...(d.commits.length ? [secao('Últimos commits', el('ul', { classe: 'linhas' }, ...d.commits.map((c) => el('li', {}, el('span', { texto: c.titulo }), el('small', { texto: `${c.hash} · ${c.data ? dia.format(c.data) : 'sem data'} · ${c.autor}` })))))] : []),
        ...(d.branches.length ? [secao('Branches', el('ul', { classe: 'linhas' }, ...d.branches.map((b) => el('li', {}, el('span', { texto: b.nome }), el('small', { texto: [b.remota ? 'só no remoto' : 'local', b.data ? dia.format(b.data) : '', b.situacao].filter(Boolean).join(' · ') })))),
          ...(d.outrasBranches ? [el('p', { classe: 'nota', texto: `E mais ${d.outrasBranches}, menos recentes.` })] : []))] : []));
    } catch (err) {
      if (meu === pedidoAtual) detalhes.replaceChildren(el('p', { classe: 'aviso', texto: err.message }));
    }
  }

  // ─── Quadro de comandos ───────────────────────────────────────────────

  const simples = (t) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const MODOS = { consulta: 'Executar', janela: 'Abrir janela' };

  function abrirComandos() {
    pedidoAtual += 1;
    esquecerEmail();
    const aviso = el('p', { classe: 'aviso', role: 'alert' });
    const busca = el('input', { type: 'search', id: 'busca', placeholder: 'Ex.: segurança, branch, jira', autocomplete: 'off' });
    const quadro = el('div', {});
    const topo = el('div', {});
    let grupos = [];
    const copiar = (c, botao) => async () => {
      try {
        await navigator.clipboard.writeText(c.comando);
        botao().textContent = 'Copiado';
        setTimeout(() => { botao().textContent = 'Copiar'; }, 1500);
      } catch { aviso.textContent = 'O navegador não deixou copiar. Selecione o texto do comando.'; }
    };
    const executar = (c) => async () => {
      try {
        await pedir('/api/comando', { id: c.id });
        gaveta.close(); // a pergunta ou o resultado aparece na conversa
      } catch (err) { aviso.textContent = err.message; }
    };
    const linha = (c) => {
      const botaoCopiar = el('button', { type: 'button', classe: 'quieto', texto: 'Copiar', ariaLabel: `Copiar ${c.comando}` });
      botaoCopiar.onclick = copiar(c, () => botaoCopiar);
      return el('li', {}, el('div', {}, el('code', { texto: c.comando }), el('span', { texto: c.resumo })), el('div', { classe: 'botoes' }, botaoCopiar,
        ...(MODOS[c.modo] ? [el('button', { type: 'button', classe: 'contorno', texto: MODOS[c.modo], ariaLabel: `${MODOS[c.modo]}: ${c.comando}`, onclick: executar(c) })] : [])));
    };
    const filtrar = () => {
      const termos = simples(busca.value).split(/\s+/).filter(Boolean);
      const achados = comandos.filter((c) => { const alvo = simples(`${c.comando} ${c.resumo} ${c.secao} ${c.palavras}`); return termos.every((t) => alvo.includes(t)); });
      topo.replaceChildren(...listaConjuntos(grupos.filter((c) => { const alvo = simples(`conjunto ${c.titulo} ${c.frase} ${c.passos.join(' ')}`); return termos.every((t) => alvo.includes(t)); })));
      const secoes = [...new Set(achados.map((c) => c.secao))];
      quadro.replaceChildren(...(achados.length ? secoes.map((nome) => secao(nome, el('ul', { classe: 'comandos' }, ...achados.filter((c) => c.secao === nome).map(linha)))) : topo.childElementCount ? [] : [el('p', { classe: 'nota', texto: 'Nenhum comando com essas palavras.' })]));
    };
    busca.oninput = filtrar;
    filtrar();
    pedir('/api/cartao/conjuntos').then((d) => { grupos = d.conjuntos; filtrar(); }, (err) => { aviso.textContent = err.message; });
    abrirGaveta('Comandos',
      el('p', { classe: 'nota', texto: '“Executar” mostra o resultado na conversa. “Abrir janela” pergunta antes. Os que pedem um número ou nome são para copiar. Por voz, diga “roda o comando” e o nome.' }),
      el('label', { htmlFor: 'busca', texto: 'Buscar comando' }), busca, aviso, topo, quadro);
    busca.focus();
  }
  $('comandos').onclick = abrirComandos;

  // ─── Cartões ──────────────────────────────────────────────────────────

  // Item clicável é um botão de verdade, para funcionar no teclado
  const itemBotao = (titulo, detalhe, classe, onclick) => el('li', { classe: `item clicavel ${classe}` }, el('button', { type: 'button', onclick }, el('strong', { texto: titulo }), el('span', { texto: detalhe })));
  const item = (titulo, detalhe, classe = '') => el('li', { classe: `item ${classe}` }, el('strong', {}, titulo), ...(detalhe ? [el('span', { texto: detalhe })] : []));
  const total = (n, texto) => el('p', { classe: 'total' }, el('b', { texto: numero.format(n) }), el('span', { classe: 'nota', texto }));

  const FILTROS = { importante: ['importantes', 'Importantes sem ler', 'Nenhum e-mail importante sem ler.'], normal: ['normais', 'Normais sem ler', 'Nenhum e-mail normal sem ler.'], lixo: ['lixo', 'Lixo sem ler', 'Nada no lixo.'] };
  let filtro = 'importante';
  let caixaEmail = null; // a última resposta do servidor
  const marcados = new Set(); // e-mails marcados para excluir juntos
  const saindo = new Set(); // já confirmados: somem da lista na hora

  /** Confirmados somem na hora. No fim vale a lista nova: o que não saiu volta a aparecer. */
  async function acompanharExclusao(uids, fim) {
    if (fim) await recarregar?.('email', true);
    uids.forEach((id) => { if (fim) saindo.delete(id); else { saindo.add(id); marcados.delete(id); } });
    desenharEmails();
  }

  function desenharEmails() {
    if (!caixaEmail) return;
    $('email').replaceChildren(...resumoEmail(caixaEmail));
    $('importantes').replaceChildren(...listaEmails(caixaEmail));
  }
  function filtrar(chave) {
    filtro = chave;
    marcados.clear(); // nunca exclui o que não está à vista
    desenharEmails();
    $('importantes').scrollTop = 0;
    $('email').querySelector('[aria-pressed="true"]')?.focus();
  }

  function resumoEmail(d) {
    caixaEmail = d;
    return [
      total(d.total, d.total === 1 ? 'não lido' : 'não lidos'),
      el('ul', { classe: 'partes' }, ...Object.entries(FILTROS).map(([chave, [nome]]) => el('li', { classe: chave },
        el('button', { type: 'button', ariaPressed: String(filtro === chave), ariaLabel: `Mostrar ${nome}: ${d.contagem[chave]}`, onclick: () => filtrar(chave) },
          el('b', { texto: numero.format(d.contagem[chave]) }), el('span', { texto: nome }))))),
      el('p', { classe: 'nota', texto: `Thunderbird sincronizou em ${hora.format(d.atualizadoEm)}` }),
      ...(d.aviso ? [el('p', { classe: 'aviso', texto: d.aviso })] : []),
    ];
  }

  /** A pergunta fica no meio da tela: na conversa, quem está olhando os e-mails não a vê. */
  function perguntarAqui(li) {
    perguntaAberta?.fechar();
    const id = [...itens].find(([, no]) => no === li)?.[0];
    const [sim, nao] = li.querySelectorAll('.resposta button');
    const janela = el('dialog', { classe: 'pergunta', ariaLabel: 'Confirmação' });
    const fechar = () => { janela.remove(); if (perguntaAberta?.janela === janela) perguntaAberta = null; };
    const usar = (botao) => () => { fechar(); botao.click(); };
    const cancelar = el('button', { type: 'button', classe: 'contorno', texto: nao.textContent, onclick: usar(nao) });
    janela.append(el('p', { texto: li.querySelector('p').textContent }), el('div', { classe: 'resposta' }, el('button', { type: 'button', texto: sim.textContent, onclick: usar(sim) }), cancelar));
    janela.onclose = fechar; // tecla Esc: fica só a pergunta da conversa
    document.body.append(janela);
    perguntaAberta = { id, janela, fechar };
    janela.showModal();
  }

  async function excluirEmail(corpo) {
    $('erro').textContent = '';
    const espera = Date.now() + 20000;
    try {
      // Ainda no anterior: espera a vez em vez de reclamar
      for (;;) {
        try { await pedir('/api/email-excluir', corpo); break; } catch (err) {
          if (err.status !== 409 || Date.now() > espera) throw err;
          await new Promise((r) => { setTimeout(r, 300); });
        }
      }
    } catch (err) { mostrarErro(err); $('erro').scrollIntoView({ block: 'nearest' }); return; }
    const limite = Date.now() + 5000;
    const procurar = () => {
      const sim = lista.querySelector('li:last-child .resposta button');
      if (sim) perguntarAqui(sim.closest('li')); else if (Date.now() < limite) setTimeout(procurar, 150);
    };
    setTimeout(procurar, 150);
  }
  const lixeirinha = () => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5' }));

  const itemEmail = (m) => el('li', { classe: 'item clicavel com-lixeira' },
    m.estrela ? el('span', { classe: 'marcar' }) : el('label', { classe: 'marcar', title: 'Marcar' }, el('input', { type: 'checkbox', checked: marcados.has(m.id), value: String(m.saem ?? 1), ariaLabel: `Marcar e-mail de ${m.de}: ${m.assunto}`, onchange: (e) => { if (e.target.checked) marcados.add(m.id); else marcados.delete(m.id); atualizarMarcados(); } })),
    el('button', { type: 'button', classe: 'email', onclick: () => abrirEmail(m.id) },
    icone(m.marca, m.de),
    el('span', { classe: 'remetente' }, el('b', { texto: m.de }), el('time', { texto: m.data ? dia.format(m.data) : 'sem data' })),
    el('strong', { texto: m.assunto }),
    el('span', { classe: 'etiquetas' }, el('i', { classe: `etiqueta ${TIPOS[m.motivo] ?? ''}`, texto: m.motivo }),
      ...(m.suspeito ? [el('i', { classe: 'etiqueta grave', texto: 'remetente não confirmado' })] : []),
      ...(m.iguais > 1 ? [el('i', { classe: 'etiqueta', texto: `${m.iguais} iguais` })] : []))),
    ...(m.estrela ? [] : [el('button', { type: 'button', classe: 'excluir', title: 'Excluir', ariaLabel: `Excluir e-mail de ${m.de}: ${m.assunto}`, onclick: () => excluirEmail({ id: m.id }) }, lixeirinha())]));

  /** Barra dos marcados: muda sem redesenhar a lista, para não perder a rolagem. */
  function atualizarMarcados() {
    const barra = document.querySelector('.marcados');
    if (!barra) return;
    const caixas = [...document.querySelectorAll('#importantes li .marcar input')];
    const n = caixas.filter((c) => c.checked).length;
    const todos = barra.querySelector('input');
    if (todos) { todos.checked = n > 0 && n === caixas.length; todos.indeterminate = n > 0 && n < caixas.length; }
    // Conta e-mails, não linhas: os iguais ficam em uma linha só e saem juntos, como diz a pergunta
    const emails = (l) => { const s = l.reduce((x, c) => x + Number(c.value), 0); return `${numero.format(s)} ${s === 1 ? 'e-mail' : 'e-mails'}`; };
    barra.querySelector('span').textContent = n ? `${emails(caixas.filter((c) => c.checked))} ${n === 1 && caixas.find((c) => c.checked).value === '1' ? 'marcado' : 'marcados'}` : todos ? `Marcar todos da lista (${emails(caixas)})` : 'Marque os que quer excluir. Entre os iguais, sai um por vez.';
    barra.querySelector('button').hidden = !n;
  }
  // Importantes, só um por um
  const barraMarcados = () => el('div', { classe: 'marcados' },
    filtro === 'importante' ? el('label', {}, el('span')) : el('label', {}, el('input', { type: 'checkbox', onchange: (e) => { const quer = e.target.checked; document.querySelectorAll('#importantes li .marcar input').forEach((c) => { if (c.checked !== quer) c.click(); }); } }), el('span')),
    el('button', { type: 'button', classe: 'contorno excluir-todos', hidden: true, onclick: () => excluirEmail({ ids: [...marcados] }) }, lixeirinha(), 'Excluir marcados'));

  function listaEmails(d) {
    const [, titulo, vazio] = FILTROS[filtro];
    const caixa = $('importantes')?.parentNode;
    if (caixa) { caixa.ariaLabel = titulo; caixa.querySelector('h2').textContent = titulo; }
    const todos = (d.grupos ?? { importante: d.importantes })[filtro] ?? [];
    const visiveis = todos.filter((m) => !saindo.has(m.id));
    if (!visiveis.length) return [el('p', { texto: vazio })];
    for (const id of marcados) if (!visiveis.some((m) => m.id === id)) marcados.delete(id);
    queueMicrotask(atualizarMarcados);
    const existem = d.contagem[filtro];
    const mostrados = todos.reduce((s, m) => s + m.iguais, 0);
    const quantos = mostrados < existem ? `A lista mostra os ${numero.format(mostrados)} mais recentes de ${numero.format(existem)}.` : `A lista mostra todos: ${numero.format(existem)}.`;
    const ficam = existem - d.excluiveis;
    return [
      el('p', { classe: 'nota', texto: quantos }),
      ...(filtro === 'lixo' && d.excluiveis ? [
        el('button', { type: 'button', classe: 'contorno excluir-todos', onclick: () => excluirEmail({ grupo: 'lixo' }) }, lixeirinha(), d.excluiveis === 1 ? 'Excluir o único que pode sair' : `Excluir todos os ${numero.format(d.excluiveis)}`),
        el('p', { classe: 'nota', texto: `${mostrados < existem ? 'Vale também para os que não aparecem na lista. ' : ''}Eles vão para a lixeira do Yahoo, e eu pergunto antes.${ficam ? ` Com estrela ou acima do limite por vez: ${numero.format(ficam)} ${ficam === 1 ? 'fica' : 'ficam'}.` : ''}` }),
      ] : []),
      ...(visiveis.some((m) => !m.estrela) ? [barraMarcados()] : []),
      el('ul', {}, ...visiveis.map(itemEmail)),
    ];
  }

  const tarefas = (d) => [
    total(d.total, `${d.total === 1 ? 'ativa' : 'ativas'} no projeto ${d.projeto}`),
    d.tarefas.length
      ? el('ul', {}, ...d.tarefas.map((t) => item(el('a', { href: t.link, target: '_blank', rel: 'noopener noreferrer', texto: t.titulo }), `${t.chave} · ${t.status} · prioridade ${t.prioridade}`)))
      : el('p', { classe: 'nota', texto: 'Nada atribuído a você agora.' }),
  ];

  const hoje = (d) => [el('ul', {}, ...d.itens.map((i) => item(i.titulo, i.detalhe, `estado ${i.nivel}`)))];

  const plural = (n, um, varios) => `${numero.format(n)} ${n === 1 ? um : varios}`;
  const quando = (ms) => {
    if (!ms) return 'sem commits';
    const dias = Math.floor((Date.now() - ms) / 864e5);
    return dias < 1 ? 'mexido hoje' : `mexido há ${plural(dias, 'dia', 'dias')}`;
  };
  const projetos = (d) => [el('ul', {}, ...d.projetos.map((p) => itemBotao(p.nome,
    [p.branch ?? 'não consegui ler', ...(p.alteracoes ? [plural(p.alteracoes, 'arquivo alterado', 'arquivos alterados')] : []), quando(p.ultimoCommit)].join(' · '),
    `estado ${p.alteracoes ? 'info' : 'ok'}`, () => abrirProjeto(p.nome))))];

  const horario = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const PROGRAMAS = { whatsapp: 'WhatsApp', discord: 'Discord' };
  /** Quantas em cada programa e quem escreveu. Tocar em uma pessoa abre a conversa com ela. */
  const mensagens = (d) => [
    el('ul', { classe: 'partes duas' }, ...Object.entries(PROGRAMAS).map(([id, nome]) => el('li', {}, el('button', { type: 'button', ariaLabel: `Abrir o ${nome}`, onclick: () => enviar(`abre o ${nome}`) },
      el('b', { texto: d[id] === null ? '–' : numero.format(d[id]) }), el('span', { texto: d[id] === null ? `${nome} fechado` : nome }))))),
    ...(d.enviada ? [el('p', { classe: 'nota', texto: `Enviada para ${d.enviada.para} às ${horario.format(d.enviada.em)}${d.enviada.conferida ? ', conferida na conversa' : ''}: “${d.enviada.texto}”` })] : []),
    ...(d.pessoas.length ? [el('ul', {}, ...d.pessoas.map((q) => el('li', { classe: 'item clicavel' }, el('button', { type: 'button', classe: 'email', onclick: () => enviar(`abre a conversa com “${q.de}” no ${PROGRAMAS[q.app]}`) },
      icone(q.app, PROGRAMAS[q.app]), el('span', { classe: 'remetente' }, el('b', { texto: q.de }), el('time', { texto: q.em ? horario.format(q.em) : '' })), el('span', { classe: 'recado', texto: q.texto || PROGRAMAS[q.app] })))))]
      : [el('p', { classe: 'nota', texto: d.celular ? 'Nenhuma mensagem nas notificações do celular.' : 'Com o celular conectado, aparece aqui quem escreveu.' })]),
  ];

  /** O que se olha de vez em quando fica a um toque, na gaveta. */
  const NA_GAVETA = [['Projetos', 'projetos', projetos], ['Minhas tarefas', 'jira', tarefas]];
  async function abrirLista([titulo, dados, desenhar], forcar = false) {
    const meu = ++pedidoAtual;
    abrirGaveta(titulo, el('p', { classe: 'nota', texto: 'Carregando…' }));
    let corpo;
    try { corpo = desenhar(await pedir(`/api/cartao/${dados}${forcar ? '?forcar=1' : ''}`)); } catch (err) { corpo = [el('p', { classe: 'aviso', texto: err instanceof TypeError ? 'Sem conexão com o painel.' : err.message })]; }
    if (meu === pedidoAtual) abrirGaveta(titulo, el('button', { type: 'button', classe: 'contorno atualizar-lista', texto: 'Atualizar', onclick: () => abrirLista([titulo, dados, desenhar], true) }), ...corpo);
  }
  /** "Hora de jogar", "Hora de trabalhar": um clique faz tudo, igual a dizer o nome. */
  function fazerConjunto(c, botao, rotulo) {
    if (c.cuidado && botao.dataset.certeza !== 'sim') { // desliga ou bloqueia algo: dois cliques
      botao.dataset.certeza = 'sim';
      rotulo.textContent = 'Clique de novo para fazer';
      setTimeout(() => { botao.dataset.certeza = ''; rotulo.textContent = botao.dataset.nome; }, 4000);
      return;
    }
    if (gaveta.open) gaveta.close();
    // Pela escuta, quando ligada: ela fala a pergunta e já ouve a resposta
    $('erro').textContent = '';
    pedir('/api/conjunto', { frase: c.frase }).catch(mostrarErro);
  }
  /** No topo de "Comandos". Os que ainda falta configurar ficam embaixo. */
  function listaConjuntos(lista) {
    const linha = (c) => {
      const botao = el('button', { type: 'button', texto: 'Fazer agora', ariaLabel: `Fazer agora: ${c.titulo}` });
      botao.dataset.nome = 'Fazer agora';
      botao.onclick = () => fazerConjunto(c, botao, botao);
      return el('div', { classe: 'conjunto' }, el('header', {}, el('div', {}, el('h4', { texto: c.titulo }), el('p', { classe: 'nota', texto: c.resumo })), botao),
        el('details', {}, el('summary', { texto: 'Ver os passos' }), el('ol', {}, ...c.passos.map((p) => el('li', { texto: p }))),
          el('p', { classe: 'nota', texto: `Por voz: “Jarvis, ${c.frase}”.${c.fixo ? '' : ` Para mudar: “cria a rotina ${c.nome} com…” e os passos.`}` })));
    };
    const prontos = lista.filter((c) => !c.pendente);
    const faltam = lista.filter((c) => c.pendente);
    return [...(prontos.length ? [secao('Conjuntos', ...prontos.map(linha))] : []), ...(faltam.length ? [secao('Conjuntos por configurar', ...faltam.map(linha))] : [])];
  }
  const listas = () => [el('div', { classe: 'listas' }, ...NA_GAVETA.map((l) => el('button', { type: 'button', classe: 'contorno', texto: l[0], onclick: () => abrirLista(l) })))];

  // Rótulo do botão e a frase que ele manda, a mesma que se diria em voz alta
  const ATALHOS = [['Check-up do dia', 'check-up do dia'], ['Situação do projeto', 'status do projeto'], ['Pedidos de revisão', 'lista de prs'], ['README', 'mostra o readme'], ['Meus projetos', 'meus projetos'], ['Abrir agente', 'abre o agente'], ['Limpar conversa', 'limpa a conversa']];
  $('atalhos').append(...ATALHOS.map(([rotulo, frase]) => el('button', { type: 'button', classe: 'contorno', texto: rotulo, onclick: () => enviar(frase) })));

  const LUZES = { ok: 'funcionando', atencao: 'atenção', desligado: 'desligado' };
  async function iniciarIA(evento) {
    evento.target.disabled = true;
    evento.target.textContent = 'Iniciando…';
    $('erro').textContent = '';
    try { await pedir('/api/servidor-ia', {}); } catch (err) { mostrarErro(err); }
    setTimeout(sistemas, 5000); // o servidor guarda o estado por 5 s
  }
  /** Quem está respondendo agora, a reserva e, no clique, a fila inteira. */
  let ia = null;
  const quemE = (p) => `${p.nome}, ${p.por}`;
  function mostrarIA() {
    const botao = $('ia');
    botao.className = `ia ${ia?.estado ?? ''}`;
    botao.disabled = !ia;
    if (!ia) { botao.replaceChildren('desligada'); return; }
    botao.replaceChildren(
      el('span', { texto: ia.atual ? quemE(ia.atual) : 'nenhuma disponível agora' }),
      el('small', { texto: ia.reserva ? `reserva: ${quemE(ia.reserva)}` : 'sem reserva agora' }));
  }
  $('ia').onclick = () => {
    if (!ia) return;
    const par = (nome, valor) => [el('dt', { texto: nome }), el('dd', { texto: valor })];
    abrirGaveta('IA em uso',
      el('dl', { classe: 'ficha' },
        ...par('Conversa', ia.atual ? quemE(ia.atual) : 'nenhuma disponível agora'),
        ...par('Última resposta', ia.ultima ? `${quemE(ia.ultima)}, em ${hora.format(ia.ultima.em)}` : 'nenhuma desde a atualização'),
        ...(ia.proxy ? par('fcc-server', ia.proxy) : []),
        ...(ia.agente ? par('Agente de código', ia.agente) : []),
        ...(ia.textos ? par('Textos longos', ia.textos) : [])),
      el('h3', { texto: 'Ordem de uso na conversa' }),
      el('ol', { classe: 'fila' }, ...ia.ordem.map((p) => el('li', {}, el('b', { texto: p.nome }), el('span', { classe: 'nota', texto: `${p.por}${p.servico ? ` · ${p.servico}` : ''} · ${p.situacao ?? (p.id === ia.atual?.id ? 'em uso' : 'pronta')}` })))),
      el('p', { classe: 'nota rodape', texto: 'Se uma falha ou passa de 3,5 segundos, a próxima entra sozinha. Quem falhou descansa 1 minuto; sem cota, 10 minutos.' }));
  };
  let ultimaConsulta = 0;
  /** Depois de cada resposta, quem respondeu pode ter mudado. */
  function conferirIA() {
    if (Date.now() - ultimaConsulta < 3000) return;
    sistemas(true);
  }
  async function sistemas(forcar) {
    ultimaConsulta = Date.now();
    try {
      const { itens, desatualizado, ia: agora } = await pedir(`/api/cartao/sistemas${forcar === true ? '?forcar=1' : ''}`);
      ia = agora ?? null;
      mostrarIA();
      if (desatualizado) avisarVersao();
      $('sistemas').replaceChildren(...itens.map((i) => el('li', { classe: i.estado, title: LUZES[i.estado] }, el('span', { texto: i.nome }), el('b', { texto: i.detalhe }),
        ...(i.id === 'ia' && i.estado === 'desligado' ? [el('button', { type: 'button', classe: 'quieto', texto: 'Iniciar', onclick: iniciarIA })] : []))));
    } catch { $('sistemas').replaceChildren(); }
  }
  sistemas();
  setInterval(() => { if (!document.hidden) sistemas(); }, 30000);

  /*
   * Cada cartão do painel é uma linha aqui. Para criar outro (Todoist,
   * automações): 1) uma função em src/painel/cards.js, registrada em
   * src/commands/painel.js; 2) uma linha nesta lista, com `dados` igual ao
   * nome registrado. Sem `dados`, o cartão é só da página.
   */
  const MODULOS = [
    { id: 'email', titulo: 'E-mail', lado: 'esquerda', dados: 'email', desenhar: resumoEmail, tamanho: 'fixa' },
    { id: 'importantes', titulo: 'Importantes sem ler', lado: 'esquerda', dados: 'email', desenhar: listaEmails },
    { id: 'mensagens', titulo: 'Mensagens', lado: 'direita', dados: 'mensagens', desenhar: mensagens },
    { id: 'hoje', titulo: 'Hoje', lado: 'direita', dados: 'hoje', desenhar: hoje },
    { id: 'listas', titulo: 'Projetos e tarefas', lado: 'direita', desenhar: listas, tamanho: 'fixa' },
  ];

  const desenhado = {};
  async function carregar(dados, forcar = false) {
    const alvos = MODULOS.filter((m) => m.dados === dados);
    const botoes = document.querySelectorAll(`[data-atualizar="${dados}"]`);
    botoes.forEach((b) => { b.disabled = true; });
    try {
      const d = await pedir(`/api/cartao/${dados}${forcar ? '?forcar=1' : ''}`);
      const igual = JSON.stringify(d);
      // Nada mudou: não redesenha, para não perder a rolagem nem o botão em foco
      if (desenhado[dados] !== igual) alvos.forEach((m) => $(m.id).replaceChildren(...m.desenhar(d)));
      desenhado[dados] = igual;
    } catch (err) {
      const texto = err instanceof TypeError ? 'Sem conexão com o painel.' : err.message;
      desenhado[dados] = null;
      alvos.forEach((m) => $(m.id).replaceChildren(el('p', { classe: 'aviso', texto })));
    }
    botoes.forEach((b) => { b.disabled = false; });
  }

  recarregar = carregar;

  const fontes = new Set();
  for (const m of MODULOS) {
    const primeiro = m.dados && !fontes.has(m.dados);
    if (m.dados) fontes.add(m.dados);
    const corpo = el('div', { id: m.id, classe: 'corpo', tabIndex: 0 }, ...(m.dados ? [el('p', { classe: 'nota', texto: 'Carregando…' })] : m.desenhar()));
    const caixa = el('section', { classe: `caixa ${m.tamanho ?? 'cresce'}`, ariaLabel: m.titulo }, el('header', {}, el('h2', { texto: m.titulo })), corpo);
    if (primeiro) {
      const botao = el('button', { type: 'button', classe: 'quieto', texto: 'Atualizar', ariaLabel: `Atualizar ${m.titulo}`, onclick: () => carregar(m.dados, true) });
      botao.dataset.atualizar = m.dados;
      caixa.firstChild.append(botao);
    }
    $(m.lado).append(caixa);
  }
  fontes.forEach((d) => carregar(d));
  setInterval(() => { if (!document.hidden) fontes.forEach((d) => carregar(d)); }, 120000);
  // Mensagens sozinhas: a cada 5 s com o painel à mostra, e na hora em que a pessoa volta a ele
  const mensagensAgora = () => { if (!document.hidden) carregar('mensagens'); };
  setInterval(mensagensAgora, 5000);
  document.addEventListener('visibilitychange', mensagensAgora);
  window.addEventListener('focus', mensagensAgora);
}
