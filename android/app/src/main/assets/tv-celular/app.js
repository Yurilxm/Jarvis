import { pedir } from './ponte.js';
import { listTvs, saveTv } from './src/tv/store.js';

// As regras da TV são as do computador, e esperam o Node em um ponto só
globalThis.Buffer ??= { from: (texto) => ({ svg: String(texto) }) };
const { runTv, tvRequest } = await import('./src/tv/requests.js');
const { createTvScreen } = await import('./src/tv/screen.js');
const { settle } = await import('./src/voice/self-correct.js');

const $ = (id) => document.getElementById(id);
const dizer = (texto, erro = false) => { $('aviso').textContent = texto; $('aviso').classList.toggle('erro', erro); };
let ocupado = false;

// ─── Achar a TV ───────

const ESTADO = { ocupada: 'Outro aparelho está com a TV, e ela só atende um por vez. Se for o computador, ele a solta sozinho em até um minuto. Continuo tentando.', esperando: 'O computador está terminando um pedido na TV. Já entro, não precisa fazer nada.', permitir: 'A TV está perguntando se este celular pode controlá-la. Na tela dela, marque Sempre permitir e confirme.', 'sem-resposta': 'A TV não está respondendo. O roteador pode ter trocado o endereço dela. Com a TV Box ligada e o celular no Wi-Fi de casa, toque em Procurar a TV.' };
// Com cabo e Wi-Fi juntos, o cabo responde pelo endereço do Wi-Fi e o celular fala com a entrada errada
const DUAS_REDES = 'Não achei a TV. Se a TV Box estiver com o cabo de rede e o Wi-Fi ligados ao mesmo tempo, deixe só um dos dois e procure de novo.';
/** Liga à TV; se ela está com o computador, pede a vez e entra. */
let vezEm = 0;
const pedirVez = () => { vezEm = Date.now(); return pedir('vez'); };
async function ligar(ip) {
  let estado = await pedir('ligar', ip);
  if (estado === 'pronta' && Date.now() - vezEm > 45000) pedirVez(); // já entrou: só avisa o computador
  if (estado !== 'ocupada') return estado;
  const pc = await pedirVez();
  if (pc === 'trabalhando') return 'esperando';
  for (let i = 0; i < 3 && pc === 'livre' && estado === 'ocupada'; i++) {
    await new Promise((r) => setTimeout(r, 600));
    estado = await pedir('ligar', ip);
  }
  return estado;
}
let procurou = false;
let pronta = false;
async function achar(procurar = false) {
  const [tv] = listTvs();
  let estado = tv ? await ligar(tv.ip) : 'sem-resposta';
  // Só procura na rede quando a pessoa toca no botão: ela pode estar no Wi-Fi de outro lugar
  if (estado === 'sem-resposta' && procurar) {
    const guardar = (ip) => { localStorage.setItem('tv.json', '[]'); saveTv({ nome: 'TV Box', ip, tipo: 'adb' }); };
    const achadas = JSON.parse(await pedir('procurar') ?? '[]');
    let ocupada = null;
    procurou = true;
    for (const ip of achadas) {
      estado = await ligar(ip);
      if (/^(ocupada|esperando)$/.test(estado)) ocupada ??= ip;
      if (/^(sem-resposta|ocupada|esperando)$/.test(estado)) continue;
      guardar(ip);
      break;
    }
    // O computador está com ela: guarda o endereço novo, senão a busca teria de ser repetida depois
    if (ocupada && estado !== 'pronta' && estado !== 'permitir') { estado = 'ocupada'; if (achadas.length === 1) guardar(ocupada); }
  }
  const antes = pronta;
  pronta = estado === 'pronta';
  if (pronta) procurou = false;
  if (!pronta) dizer(estado === 'sem-resposta' && procurou ? DUAS_REDES : ESTADO[estado] ?? ESTADO['sem-resposta'], !/^(permitir|esperando)$/.test(estado));
  else if (!antes) dizer('TV conectada. Fale, escreva ou use os botões.');
  $('tela').hidden = !pronta;
  $('procurar').hidden = estado !== 'sem-resposta';
  return pronta;
}

let procurando = false;
$('procurar').onclick = async () => {
  if (procurando) return;
  procurando = true;
  $('procurar').disabled = true;
  dizer('Procurando a TV no Wi-Fi…');
  await achar(true).catch(() => dizer(ESTADO['sem-resposta'], true));
  procurando = false;
  $('procurar').disabled = false;
};

// ─── Ver e tocar ───────

/** A foto da tela; vazia quando o aplicativo não deixa fotografar. */
async function foto(aparelho) {
  const texto = await pedir('comando', aparelho.split(':')[0], 'screencap -p | base64', 12000);
  const base64 = (texto ?? '').replace(/\s+/g, '');
  if (base64.length < 100) return { length: 0 };
  const bytes = Uint8Array.from(atob(base64.slice(0, 64)), (c) => c.charCodeAt(0));
  return { length: base64.length, png: base64, readUInt32BE: (i) => new DataView(bytes.buffer).getUint32(i) };
}
const tela = createTvScreen({ shot: foto });
let fora = false; // a pessoa foi para o painel
async function mostrar() {
  if (!fora && document.visibilityState === 'visible') {
    try {
      if (pronta && Date.now() - vezEm > 45000) pedirVez(); // enquanto está aberta, a TV continua daqui
      if (procurando || (!pronta && !await achar())) { setTimeout(mostrar, 3000); return; }
      const nova = await tela.ver();
      $('tela').src = nova.svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(nova.svg)}` : `data:image/png;base64,${nova.png}`;
    } catch { pronta = false; }
  }
  setTimeout(mostrar, pronta ? 500 : 2000);
}
const tocar = async (corpo) => {
  try { const r = await tela.tocar(corpo); if (typeof r === 'string') dizer(r); return r; } catch (err) { dizer(err.message, true); pronta = false; return false; }
};
let inicio = null;
const ponto = (e) => { const r = $('tela').getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
$('tela').onpointerdown = (e) => { inicio = ponto(e); };
$('tela').onpointercancel = () => { inicio = null; };
$('tela').onpointerup = (e) => {
  if (!inicio) return;
  const [de, ate] = [inicio, ponto(e)];
  inicio = null;
  const arrastou = Math.hypot(ate.x - de.x, ate.y - de.y) > 0.05;
  tocar(arrastou ? { ...de, x2: Math.min(1, Math.max(0, ate.x)), y2: Math.min(1, Math.max(0, ate.y)) } : de);
};

// ─── Botões ───────

const TECLAS = [
  [['− 5 s', { tecla: 'retroceder' }], ['Pausar', { tecla: 'pausar' }], ['+ 5 s', { tecla: 'avancar' }], ['Mudo', { tecla: 'mudo' }], ['Ep. anterior', { episodio: -1 }], ['Próximo ep.', { episodio: 1 }], ['Vol −', { volume: 'menos' }], ['Vol +', { volume: 'mais' }]],
  [['Voltar', { tecla: 'voltar' }], ['↑', { tecla: 'cima' }], ['OK', { tecla: 'ok' }], ['Início', { tecla: 'inicio' }], ['←', { tecla: 'esquerda' }], ['↓', { tecla: 'baixo' }], ['→', { tecla: 'direita' }], ['Apagar', { tecla: 'apagar' }]],
];
for (const linha of TECLAS) {
  const grupo = document.createElement('div');
  grupo.className = 'linha';
  for (const [nome, corpo] of linha) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'contorno', textContent: nome });
    b.onclick = async () => {
      if (corpo.episodio) dizer('Trocando de episódio…');
      if (corpo.volume) { const r = await runTv({ acao: 'tecla', tecla: corpo.volume, vezes: 3 }).catch(() => null); if (r) dizer(r.fala); return; }
      await tocar(corpo);
    };
    grupo.append(b);
  }
  $('teclas').append(grupo);
}

// ─── Pedidos por voz ou texto ───────

async function pedido(texto, falado) {
  if (!texto || ocupado) return;
  texto = settle(texto); // "deixe ligar a TV" é "desligar a TV", como no computador
  // Aqui só há a TV: "pausa" e "abre a Globo" são com ela
  const r = tvRequest(texto) ?? tvRequest(`${texto.replace(/[.!?]+$/, '')} na TV`);
  if (!r) { dizer('Com o computador desligado, eu controlo a televisão. Por exemplo: coloca Naruto episódio 5, abre a Globo, pausa.', true); return; }
  ocupado = true;
  $('pedido').querySelectorAll('button').forEach((b) => { b.disabled = true; });
  dizer(`Você pediu: ${texto}. Um instante…`);
  try {
    const { fala } = await runTv(r);
    dizer(fala);
    if (falado) window.JarvisTv.falar(fala);
  } catch { dizer('A TV parou de responder no meio do pedido. Tente de novo.', true); }
  ocupado = false;
  $('pedido').querySelectorAll('button').forEach((b) => { b.disabled = false; });
}
$('pedido').onsubmit = (e) => { e.preventDefault(); const t = $('texto').value.trim(); $('texto').value = ''; $('texto').blur(); pedido(t, false); };
$('falar').onclick = async () => { window.JarvisTv.calar(); const t = await pedir('ouvir'); if (t) pedido(t, true); };

// ─── O computador ───────

$('ligar').hidden = !window.JarvisTv.temComputador();
$('ligar').onclick = async () => { $('pc').textContent = await pedir('ligarComputador') === 'sim' ? 'Chamando o computador. Pode levar até dois minutos; a TV continua funcionando aqui.' : 'Não consegui enviar o sinal. O celular precisa estar no Wi-Fi de casa.'; };
$('opcoes').onclick = () => window.JarvisTv.opcoes();
$('painel').onclick = () => window.JarvisTv.abrirPainel();
window.computador = (achado) => {
  $('painel').hidden = !achado;
  $('ligar').hidden = achado || !window.JarvisTv.temComputador();
  $('opcoes').hidden = achado;
  $('pc').textContent = achado ? 'O computador está ligado.' : 'O computador está desligado. A TV funciona daqui.';
};
window.voltou = () => { fora = false; };
window.saiu = () => { fora = true; pronta = false; };
mostrar();
window.JarvisTv.carregou();
