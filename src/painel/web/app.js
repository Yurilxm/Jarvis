'use strict';
{
  const $ = (id) => document.getElementById(id);

  /** Cria um elemento. Texto entra sempre por textContent: e-mails e tarefas são de terceiros. */
  const el = (tag, { texto, classe, ...props } = {}, ...filhos) => {
    const node = Object.assign(document.createElement(tag), props);
    if (texto !== undefined) node.textContent = texto;
    if (classe) node.className = classe;
    node.append(...filhos);
    return node;
  };

  const numero = new Intl.NumberFormat('pt-BR');
  const dia = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
  const hora = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  async function pedir(url, corpo) {
    const res = await fetch(url, corpo === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
    });
    const dados = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(dados.erro || 'O painel não respondeu.');
    return dados;
  }

  const mostrarErro = (err) => {
    $('erro').textContent = err instanceof TypeError ? 'O painel foi encerrado. Rode de novo: jarvis painel' : err.message;
  };

  // ─── Estado ───────────────────────────────────────────────────────────

  const ESTADOS = {
    desligado: ['desligado', 'Microfone desligado', 'Você pode escrever aqui embaixo ou ligar o microfone.'],
    iniciando: ['pensando', 'Iniciando', 'Carregando o modelo de voz.'],
    aguardando: ['esperando', 'Diga “Jarvis”', 'Estou esperando você me chamar.'],
    escutando: ['ouvindo', 'Ouvindo', 'Pode falar.'],
    transcrevendo: ['pensando', 'Pensando', 'Entendendo o que você disse.'],
    processando: ['pensando', 'Pensando', 'Executando o pedido.'],
    falando: ['falando', 'Falando', 'Para interromper, é só falar por cima.'],
    pausado: ['desligado', 'Pausado', 'Diga “Jarvis, volta” para retomar.'],
    erro: ['problema', 'Problema na voz', 'Confira no terminal: jarvis voz --diagnostico'],
  };
  let vozLigada = false;

  function mostrarEstado({ voz, ocupado, problema }) {
    const parado = voz === 'desligado' || voz === 'aguardando' || voz === 'pausado';
    const [classe, titulo, dica] = ESTADOS[ocupado && parado ? 'processando' : voz] ?? ESTADOS.erro;
    vozLigada = voz !== 'desligado';
    $('voz').setAttribute('class', `voz ${classe}`);
    if ($('estado').textContent !== titulo) $('estado').textContent = titulo;
    $('dica').textContent = problema ?? dica;
    $('microfone').disabled = false;
    $('microfone').textContent = vozLigada ? 'Desligar microfone' : 'Ligar microfone';
    $('cancelar').hidden = !['escutando', 'transcrevendo', 'processando', 'falando'].includes(voz);
  }

  $('microfone').onclick = async () => {
    $('microfone').disabled = true;
    // O estado novo chega pelo canal de eventos
    try { await pedir('/api/voz', { acao: vozLigada ? 'desligar' : 'ligar' }); } catch (err) { mostrarErro(err); }
    setTimeout(() => { $('microfone').disabled = false; }, 1500);
  };
  $('encerrar').onclick = async () => {
    const botao = $('encerrar');
    if (botao.dataset.certeza !== 'sim') { // dois cliques, para não fechar sem querer
      botao.dataset.certeza = 'sim';
      botao.textContent = 'Encerrar mesmo?';
      setTimeout(() => { botao.dataset.certeza = ''; botao.textContent = 'Encerrar'; }, 4000);
      return;
    }
    try { await pedir('/api/encerrar', {}); } catch (err) { mostrarErro(err); }
  };
  $('cancelar').onclick = () => pedir('/api/voz', { acao: 'cancelar' }).catch(mostrarErro);

  // ─── Conversa ─────────────────────────────────────────────────────────

  const lista = $('conversa');
  const itens = new Map();

  function montar(m) {
    if (m.de === 'saida') {
      return el('li', { classe: 'saida' }, el('details', {}, el('summary', { texto: `Ver resultado de ${m.titulo ?? 'comando'}` }), el('pre', { texto: m.texto })));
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

  function mostrarMensagem(m) {
    const novo = montar(m);
    const antigo = itens.get(m.id);
    if (antigo) antigo.replaceWith(novo);
    else {
      lista.querySelector('.vazio')?.remove();
      lista.append(novo);
      lista.scrollTop = lista.scrollHeight;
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
    if (texto && await enviar(texto)) campo.value = '';
  };

  const eventos = new EventSource('/api/eventos');
  eventos.addEventListener('inicio', (e) => {
    const { mensagens, status, info } = JSON.parse(e.data);
    $('projeto').textContent = info.projeto;
    $('ia').textContent = info.ia;
    acoes = info.acoes ?? [];
    comandos = info.comandos ?? [];
    if (!info.comandos) avisarVersao(); // servidor anterior ao quadro de comandos
    itens.clear();
    lista.replaceChildren();
    if (mensagens.length === 0) lista.append(el('li', { classe: 'vazio', texto: 'Pergunte qualquer coisa ou peça algo como “quais são minhas tarefas” e “pesquisa o clima no Google”.' }));
    mensagens.forEach(mostrarMensagem);
    mostrarEstado(status);
    $('erro').textContent = '';
  });
  eventos.addEventListener('mensagem', (e) => mostrarMensagem(JSON.parse(e.data)));
  eventos.addEventListener('mostrar', (e) => {
    const { tela, nome } = JSON.parse(e.data);
    if (tela === 'comandos') abrirComandos();
    else abrirProjeto(nome);
  });
  eventos.addEventListener('status', (e) => mostrarEstado(JSON.parse(e.data)));
  eventos.onerror = () => {
    $('voz').setAttribute('class', 'voz problema');
    $('estado').textContent = 'Painel encerrado';
    $('dica').textContent = 'Para voltar, use o atalho do Jarvis ou rode: jarvis painel';
    $('microfone').disabled = true;
    $('cancelar').hidden = true;
  };

  const avisarVersao = () => { $('versao').hidden = false; };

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
  const gaveta = $('gaveta');
  const completa = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short' });
  $('fechar').onclick = () => gaveta.close();
  gaveta.onclick = (e) => { if (e.target === gaveta) gaveta.close(); }; // clique fora
  const esquecerEmail = () => {
    if (emailAberto) pedir('/api/email-fechado', {}).catch(() => {});
    emailAberto = false;
  };
  gaveta.onclose = () => { pedidoAtual += 1; $('gaveta-corpo').replaceChildren(); esquecerEmail(); };
  let pedidoAtual = 0;

  function abrirGaveta(titulo, ...conteudo) {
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
        el('p', { classe: 'nota rodape', texto: 'Somente leitura: continua como não lido. Imagens não são carregadas e os links mostram só o site. Para responder ou abrir links e anexos, use o Thunderbird. Para tirar da entrada, peça “tira esse e-mail da entrada”: uma janela pede a confirmação.' }));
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
      const secoes = [...new Set(achados.map((c) => c.secao))];
      quadro.replaceChildren(...(achados.length ? secoes.map((nome) => secao(nome, el('ul', { classe: 'comandos' }, ...achados.filter((c) => c.secao === nome).map(linha)))) : [el('p', { classe: 'nota', texto: 'Nenhum comando com essas palavras.' })]));
    };
    busca.oninput = filtrar;
    filtrar();
    abrirGaveta('Comandos',
      el('p', { classe: 'nota', texto: '“Executar” mostra o resultado na conversa. “Abrir janela” pergunta antes. Os que pedem um número ou nome são para copiar. Por voz, diga “roda o comando” e o nome.' }),
      el('label', { htmlFor: 'busca', texto: 'Buscar comando' }), busca, aviso, quadro);
    busca.focus();
  }
  $('comandos').onclick = abrirComandos;

  // ─── Cartões ──────────────────────────────────────────────────────────

  // Item clicável é um botão de verdade, para funcionar no teclado
  const itemBotao = (titulo, detalhe, classe, onclick) => el('li', { classe: `item clicavel ${classe}` }, el('button', { type: 'button', onclick }, el('strong', { texto: titulo }), el('span', { texto: detalhe })));
  const item = (titulo, detalhe, classe = '') => el('li', { classe: `item ${classe}` }, el('strong', {}, titulo), ...(detalhe ? [el('span', { texto: detalhe })] : []));
  const total = (n, texto) => el('p', { classe: 'total' }, el('b', { texto: numero.format(n) }), el('span', { classe: 'nota', texto }));

  function resumoEmail(d) {
    const partes = [['importante', 'importantes'], ['normal', 'normais'], ['lixo', 'lixo']];
    return [
      total(d.total, d.total === 1 ? 'não lido' : 'não lidos'),
      el('ul', { classe: 'partes' }, ...partes.map(([chave, nome]) => el('li', { classe: chave },
        el('b', { texto: numero.format(d.contagem[chave]) }), el('span', { texto: nome })))),
      el('p', { classe: 'nota', texto: `Thunderbird sincronizou em ${hora.format(d.atualizadoEm)}` }),
      ...(d.aviso ? [el('p', { classe: 'aviso', texto: d.aviso })] : []),
    ];
  }

  const importantes = (d) => [d.importantes.length
    ? el('ul', {}, ...d.importantes.map((m) => itemBotao(m.assunto, [m.de, m.data ? dia.format(m.data) : 'sem data', m.motivo, ...(m.iguais > 1 ? [`${m.iguais} iguais`] : [])].join(' · '), '', () => abrirEmail(m.id))))
    : el('p', { texto: 'Nenhum e-mail importante sem ler.' })];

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

  // Rótulo do botão e a frase que ele manda, a mesma que se diria em voz alta
  const ATALHOS = [['Check-up do dia', 'check-up do dia'], ['Situação do projeto', 'status do projeto'], ['Pedidos de revisão', 'lista de prs'], ['Meus projetos', 'meus projetos'], ['Abrir agente de código', 'abre o agente']];
  $('atalhos').append(...ATALHOS.map(([rotulo, frase]) => el('button', { type: 'button', classe: 'contorno', texto: rotulo, onclick: () => enviar(frase) })));

  const LUZES = { ok: 'funcionando', atencao: 'atenção', desligado: 'desligado' };
  async function iniciarIA(evento) {
    evento.target.disabled = true;
    evento.target.textContent = 'Iniciando…';
    $('erro').textContent = '';
    try { await pedir('/api/servidor-ia', {}); } catch (err) { mostrarErro(err); }
    setTimeout(sistemas, 5000); // o servidor guarda o estado por 5 s
  }
  async function sistemas() {
    try {
      const { itens, desatualizado } = await pedir('/api/cartao/sistemas');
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
    { id: 'importantes', titulo: 'Importantes sem ler', lado: 'esquerda', dados: 'email', desenhar: importantes },
    { id: 'jira', titulo: 'Minhas tarefas', lado: 'direita', dados: 'jira', desenhar: tarefas },
    { id: 'hoje', titulo: 'Hoje', lado: 'direita', dados: 'hoje', desenhar: hoje },
    { id: 'projetos', titulo: 'Projetos', lado: 'direita', dados: 'projetos', desenhar: projetos },
  ];

  async function carregar(dados, forcar = false) {
    const alvos = MODULOS.filter((m) => m.dados === dados);
    const botoes = document.querySelectorAll(`[data-atualizar="${dados}"]`);
    botoes.forEach((b) => { b.disabled = true; });
    try {
      const d = await pedir(`/api/cartao/${dados}${forcar ? '?forcar=1' : ''}`);
      alvos.forEach((m) => $(m.id).replaceChildren(...m.desenhar(d)));
    } catch (err) {
      const texto = err instanceof TypeError ? 'Sem conexão com o painel.' : err.message;
      alvos.forEach((m) => $(m.id).replaceChildren(el('p', { classe: 'aviso', texto })));
    }
    botoes.forEach((b) => { b.disabled = false; });
  }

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
}
