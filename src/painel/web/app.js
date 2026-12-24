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
    falando: ['falando', 'Falando', 'Diga “Jarvis, para” para interromper.'],
    pausado: ['desligado', 'Pausado', 'Diga “Jarvis, volta” para retomar.'],
    erro: ['problema', 'Problema na voz', 'Confira no terminal: jarvis voz --diagnostico'],
  };
  let vozLigada = false;

  function mostrarEstado({ voz, ocupado, problema }) {
    const parado = voz === 'desligado' || voz === 'aguardando' || voz === 'pausado';
    const [classe, titulo, dica] = ESTADOS[ocupado && parado ? 'processando' : voz] ?? ESTADOS.erro;
    vozLigada = voz !== 'desligado';
    $('voz').className = `voz ${classe}`;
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
        el('button', { type: 'button', texto: 'Não', onclick: responder(false) })));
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

  $('pedido').onsubmit = async (evento) => {
    evento.preventDefault();
    const campo = $('texto');
    const texto = campo.value.trim();
    if (!texto) return;
    $('erro').textContent = '';
    try {
      await pedir('/api/falar', { texto });
      campo.value = '';
    } catch (err) { mostrarErro(err); }
  };

  const eventos = new EventSource('/api/eventos');
  eventos.addEventListener('inicio', (e) => {
    const { mensagens, status } = JSON.parse(e.data);
    itens.clear();
    lista.replaceChildren();
    if (mensagens.length === 0) lista.append(el('li', { classe: 'vazio', texto: 'Peça algo como “quais são minhas tarefas”, “quantos e-mails eu tenho” ou “pesquisa o clima no Google”.' }));
    mensagens.forEach(mostrarMensagem);
    mostrarEstado(status);
    $('erro').textContent = '';
  });
  eventos.addEventListener('mensagem', (e) => mostrarMensagem(JSON.parse(e.data)));
  eventos.addEventListener('status', (e) => mostrarEstado(JSON.parse(e.data)));
  eventos.onerror = () => {
    $('voz').className = 'voz problema';
    $('estado').textContent = 'Painel encerrado';
    $('dica').textContent = 'Para voltar, rode no terminal: jarvis painel';
    $('microfone').disabled = true;
    $('cancelar').hidden = true;
  };

  // ─── Cartões ──────────────────────────────────────────────────────────

  const plural = (n, um, varios) => `${numero.format(n)} ${n === 1 ? um : varios}`;

  function email(d) {
    const partes = [['importante', 'Importantes'], ['normal', 'Normais'], ['lixo', 'Lixo e envio em massa']];
    return [
      el('p', { classe: 'total', texto: numero.format(d.total) }),
      el('p', { classe: 'nota', texto: `${d.total === 1 ? 'não lido' : 'não lidos'} · Thunderbird sincronizou em ${hora.format(d.atualizadoEm)}` }),
      ...(d.aviso ? [el('p', { classe: 'aviso', texto: d.aviso })] : []),
      el('ul', { classe: 'partes' }, ...partes.map(([chave, nome]) => el('li', { classe: chave },
        el('span', { texto: nome }), el('b', { texto: numero.format(d.contagem[chave]) }),
        el('progress', { max: Math.max(d.total, 1), value: d.contagem[chave], ariaLabel: nome })))),
      ...(d.importantes.length ? [
        el('h3', { classe: 'nota', texto: 'Importantes mais recentes' }),
        el('ul', { classe: 'lista' }, ...d.importantes.map((m) => el('li', {},
          el('strong', { texto: m.assunto }), el('span', { texto: `${m.de} · ${m.data ? dia.format(m.data) : 'sem data'} · ${m.motivo}` })))),
      ] : [el('p', { texto: 'Nenhum e-mail importante sem ler.' })]),
    ];
  }

  function jira(d) {
    return [
      el('p', { classe: 'total', texto: numero.format(d.total) }),
      el('p', { classe: 'nota', texto: `${plural(d.total, 'tarefa ativa', 'tarefas ativas').replace(/^\S+ /, '')} no projeto ${d.projeto}` }),
      d.tarefas.length
        ? el('ul', { classe: 'lista' }, ...d.tarefas.map((t) => el('li', {},
          el('strong', {}, el('a', { href: t.link, target: '_blank', rel: 'noopener noreferrer', texto: t.titulo })),
          el('span', { texto: `${t.chave} · ${t.status} · prioridade ${t.prioridade}` }))))
        : el('p', { texto: 'Nada atribuído a você agora.' }),
    ];
  }

  const CARTOES = { email, jira };
  async function carregar(nome, forcar = false) {
    const botao = document.querySelector(`[data-atualizar="${nome}"]`);
    botao.disabled = true;
    try {
      $(nome).replaceChildren(...CARTOES[nome](await pedir(`/api/cartao/${nome}${forcar ? '?forcar=1' : ''}`)));
    } catch (err) {
      $(nome).replaceChildren(el('p', { classe: 'aviso', texto: err instanceof TypeError ? 'Sem conexão com o painel.' : err.message }));
    }
    botao.disabled = false;
  }
  for (const nome of Object.keys(CARTOES)) {
    carregar(nome);
    document.querySelector(`[data-atualizar="${nome}"]`).onclick = () => carregar(nome, true);
  }
  setInterval(() => { if (!document.hidden) Object.keys(CARTOES).forEach((n) => carregar(n)); }, 120000);
}
