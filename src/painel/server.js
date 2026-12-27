import { compressSpeech } from './compress.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { PHONE_PORT } from '../phone/adb.js';
import { findPhone, listPhones, Pairing } from './phones.js';
import { PHONE_ACTIONS } from '../phone/requests.js';
import { MARK } from '../phone/notifications.js';
import { adopt, snapshot } from '../voice/context.js';

/**
 * Servidor do painel. Escuta só em 127.0.0.1, então a rede não o alcança.
 *
 * Sites abertos no navegador, porém, alcançam o localhost. Por isso todo
 * pedido passa por três barreiras (o celular pareado tem o próprio cookie e as
 * mesmas barreiras; chega pelo cabo USB ou pelo Tailscale, nunca por porta aberta): o Host precisa ser o próprio painel (DNS
 * rebinding), a página precisa do cookie entregue pelo link do terminal, e
 * quem altera algo precisa vir da mesma origem (CSRF).
 */

const COOKIE = 'jarvis_painel';
const PHONE_COOKIE = 'jarvis_celular';
const PHONE_AGE_S = 365 * 24 * 3600;
const MAX_AUDIO = 4 * 1024 * 1024;
const TAILNET = /^[a-z0-9-]+(\.[a-z0-9-]+)+\.ts\.net$/;
const MAX_BODY = 16 * 1024;
const MAX_CONTEXT = 128 * 1024; // vem da escuta, com a chave dela
const MAX_BASE = 900 * 1024; // 200 KB de texto, com folga para os acentos do JSON
const HEARTBEAT_MS = 20000;
const NOTICE_BEAT_MS = 60000;
const VOICE_SAMPLE = 'Oi! Eu sou o Jarvis. Achei dois e-mails importantes. Quer que eu leia?';
const NOTICE_OLD_MS = 12 * 3600 * 1000;
const PHONE_ANSWER_MS = 6000;
const FOCUS_MS = 15 * 60 * 1000;
const SCREENS = new Set(['comandos', 'projeto', 'readme', 'email']);

const web = (name) => new URL(`./web/${name}`, import.meta.url);
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/marcas.js': ['marcas.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

/** O que o celular ainda não pareado pode ver: a tela do código. */
const PUBLIC = {
  '/celular': ['celular.html', 'text/html; charset=utf-8'],
  '/celular.js': ['celular.js', 'text/javascript; charset=utf-8'],
  '/style.css': STATIC['/style.css'],
};

const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data: blob:; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

const newToken = () => randomBytes(24).toString('base64url');

function sameToken(given, expected) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readBody(req, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new HttpError(413, 'Mensagem grande demais.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, max = MAX_BODY) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Esperava JSON.');
  const raw = await readBody(req, max);
  try {
    const data = JSON.parse(raw.toString('utf-8'));
    if (data && typeof data === 'object') return data;
  } catch { /* cai no erro abaixo */ }
  throw new HttpError(400, 'JSON inválido.');
}

/**
 * @param {{
 *   hub: import('./hub.js').PanelHub,
 *   cards: Record<string, (force: boolean) => Promise<object>>,
 *   onQuit?: () => void,
 *   readEmail?: (uid: number) => object|null,
 *   projectAction?: (nome: string, acao: string) => object|null,
 *   startAI?: () => Promise<void>,
 *   projectDetails?: (nome: string) => Promise<object|null>,
 *   readme?: (nome: string) => { texto: string, cortado: boolean }|null,
 *   command?: (id: string) => object|null,
 *   info?: () => { projeto: string, ia: string },
 *   voice: { status: () => object, on: Function, off: Function, command: (action: string) => object },
 * }} deps
 */
export function createPanelServer({ hub, cards, voice, routines, onQuit = () => {}, readEmail = () => null, projectAction = () => null, startAI = async () => {}, projectDetails = async () => null, command = () => null, readme = () => null, info = () => ({ projeto: '', ia: '' }), remoteHost = () => null, hear = null, appFile = () => null, update = () => false, screen = null, tap = null, tv = null, tvTurn = null, saveText = null, voices = null, compress = compressSpeech, onPhones = () => {}, pairing = new Pairing() }) {
  const accessToken = newToken();
  const eventToken = newToken();
  const streams = new Map(); // resposta → celular, ou null para a janela deste computador
  const windows = () => [...streams.values()].filter((p) => !p).length;
  let openEmail = null; // o e-mail na tela, para "tira esse e-mail da entrada"
  const focus = () => (openEmail && Date.now() - openEmail.at < FOCUS_MS ? openEmail.uid : null);
  const show = ({ tela, nome }) => {
    if (!SCREENS.has(tela)) return false;
    if (tela === 'readme') { // entra na conversa, para ler com calma
      const doc = readme(String(nome ?? ''));
      if (!doc) return false;
      hub.addReading(`README · ${nome}`, doc);
      return streams.size > 0;
    }
    broadcast('mostrar', { tela, nome: String(nome ?? '').slice(0, 200) });
    return streams.size > 0;
  };

  const broadcast = (event, data, only = () => true) => {
    for (const [res, phone] of streams) if (only(phone)) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  /** Pede algo ao celular conectado por último e espera ele contar o que fez. */
  const waiting = new Map();
  let orders = 0;
  const listening = new Map(); // celulares esperando avisos com o aplicativo fechado: não mantêm o computador acordado
  /** Primeiro o aplicativo aberto; fechado ou no fundo, quem atende é o serviço de avisos. */
  const toPhone = async (order) => {
    if (!PHONE_ACTIONS.has(order.acao)) return null;
    const open = [...streams].filter(([, phone]) => phone).at(-1)?.[0];
    const answer = open ? await sendOrder(open, order) : null;
    const service = [...listening.keys()].at(-1);
    return (!answer || answer === '@fundo') && service ? (await sendOrder(service, order)) ?? answer : answer;
  };
  const sendOrder = (target, { acao, alvo }) => {
    const id = ++orders;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, PHONE_ANSWER_MS);
      waiting.set(id, (texto) => { clearTimeout(timer); waiting.delete(id); resolve(texto); });
      target.write(`event: celular\ndata: ${JSON.stringify({ id, acao, alvo: String(alvo ?? '').slice(0, acao === 'mensagem' ? 500 : 60) })}\n\n`);
    });
  };
  const sendNotice = (res, a) => res.write(`data: ${JSON.stringify(a)}\n\n`);
  hub.on('aviso', (a) => { for (const res of listening.keys()) sendNotice(res, a); });
  const pulse = setInterval(() => {
    for (const [res, key] of listening) if (findPhone(key)) res.write(': vivo\n\n'); else res.end();
  }, NOTICE_BEAT_MS);
  pulse.unref();
  const countPhones = () => onPhones(streams.size - windows());
  const status = () => ({ ...voice.status(), ocupado: hub.busy });
  hub.on('mensagem', (m) => broadcast('mensagem', m));
  hub.on('limpo', () => broadcast('limpar', {}));
  hub.on('saindo', (e) => broadcast('saindo', e));
  hub.on('emails', (e) => broadcast('emails', e));
  hub.on('cartao', (e) => broadcast('cartao', e));
  hub.on('ocupado', () => broadcast('status', status()));
  voice.on('status', () => broadcast('status', status()));
  const heartbeat = setInterval(() => {
    for (const [res, phone] of streams) {
      if (phone && !findPhone(phone.key)) res.end(); // removido: cai na hora
      else res.write(': vivo\n\n');
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  const json = (res, code, data) => {
    res.writeHead(code, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  };

  async function route(req, res) {
    const { port } = server.address();
    const { host, origin } = req.headers;
    const local = host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `127.0.0.1:${PHONE_PORT}`; // a última: pelo cabo
    const tailnet = remoteHost();
    if (!local && !(tailnet && TAILNET.test(tailnet) && host === tailnet)) throw new HttpError(403, 'Endereço não permitido.');
    const self = `${local ? 'http' : 'https'}://${host}`; // pela rede privada, quem faz o HTTPS é o Tailscale
    const url = new URL(req.url, self);
    if (!local && (url.pathname.startsWith('/interno/') || url.searchParams.has('chave'))) throw new HttpError(403, 'Só neste computador.');

    if (req.method === 'POST' && url.pathname === '/interno/mensagem') {
      if (origin || !sameToken(req.headers['x-jarvis-token'], eventToken)) throw new HttpError(403, 'Não autorizado.');
      const { de, texto, titulo, itens } = await readJson(req);
      if (de === 'limpar') { hub.clear(); return json(res, 200, { ok: true }); }
      if (de === 'avisos') { hub.addNotifications(itens); return json(res, 200, { ok: true }); }
      if (!['voce', 'jarvis', 'saida'].includes(de) || typeof texto !== 'string') throw new HttpError(400, 'Mensagem inválida.');
      hub.add(de, texto, typeof titulo === 'string' ? { titulo: titulo.slice(0, 200) } : {});
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && ['/interno/mostrar', '/interno/foco', '/interno/janelas', '/interno/parear', '/interno/celular', '/interno/responder', '/interno/contexto'].includes(url.pathname)) {
      if (origin || !sameToken(req.headers['x-jarvis-token'], eventToken)) throw new HttpError(403, 'Não autorizado.');
      const body = await readJson(req, url.pathname === '/interno/contexto' ? MAX_CONTEXT : undefined);
      if (url.pathname === '/interno/celular') return json(res, 200, { fala: await toPhone(body) });
      if (url.pathname === '/interno/contexto') { adopt(body.contexto); hub.noteChat?.(); return json(res, 200, { contexto: snapshot() }); }
      if (url.pathname === '/interno/responder') return json(res, 200, hub.answerSpoken(body.texto));
      if (url.pathname === '/interno/parear') return json(res, 200, pairing.start());
      if (url.pathname === '/interno/janelas') {
        if (body.fechar === true) broadcast('fechar', {}, (phone) => !phone);
        return json(res, 200, { abertas: windows(), celulares: streams.size - windows() });
      }
      return json(res, 200, url.pathname === '/interno/foco' ? { email: focus() } : { visto: show(body) });
    }

    if (req.method === 'GET' && url.pathname === '/' && url.searchParams.has('chave')) {
      if (!sameToken(url.searchParams.get('chave'), accessToken)) throw new HttpError(403, 'Link antigo. Rode de novo: jarvis painel');
      // Troca o link por cookie e tira a chave da barra de endereço
      res.writeHead(302, { ...HEADERS, Location: '/', 'Set-Cookie': `${COOKIE}=${accessToken}; HttpOnly; SameSite=Strict; Path=/` });
      return res.end();
    }

    const cookies = Object.fromEntries((req.headers.cookie ?? '').split(/;\s*/).map((c) => c.split(/=(.*)/s).slice(0, 2)));
    const owner = local && sameToken(cookies[COOKIE], accessToken);
    const phone = owner ? null : findPhone(cookies[PHONE_COOKIE]);
    // O aplicativo, para instalar sem cabo. Vale antes de parear: não tem segredo, e só a rede da pessoa chega aqui
    if (req.method === 'GET' && url.pathname === '/aplicativo') {
      const apk = appFile();
      if (!apk) throw new HttpError(404, 'O aplicativo ainda não foi gerado. No computador, rode: jarvis celular enviar --gerar');
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': 'attachment; filename="jarvis.apk"', 'Content-Length': apk.length });
      return res.end(apk);
    }
    if (!owner && !phone) {
      if (req.method === 'POST' && url.pathname === '/celular/parear') {
        if (origin !== self) throw new HttpError(403, 'Origem não permitida.');
        const { codigo, nome } = await readJson(req);
        const key = pairing.finish(codigo, nome);
        if (!key) throw new HttpError(403, 'Código errado ou vencido. Gere outro no computador: jarvis celular parear');
        hub.add('jarvis', 'Um celular foi conectado. Se não foi você, rode: jarvis celular lista');
        res.setHeader('Set-Cookie', `${PHONE_COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${PHONE_AGE_S}${local ? '' : '; Secure'}`);
        return json(res, 200, { ok: true });
      }
      if (req.method === 'GET' && Object.hasOwn(PUBLIC, url.pathname)) {
        const [file, type] = PUBLIC[url.pathname];
        res.writeHead(200, { ...HEADERS, 'Content-Type': type });
        return res.end(fs.readFileSync(web(file)));
      }
      throw new HttpError(403, 'Abra o painel pelo terminal: jarvis painel');
    }

    if (req.method === 'GET') {
      if (url.pathname === '/celular') {
        res.writeHead(302, { ...HEADERS, Location: '/' });
        return res.end();
      }
      if (url.pathname === '/api/tela' && tv && url.searchParams.get('de') === 'tv') {
        let image;
        try { image = await tv.ver(); } catch (err) { throw new HttpError(409, err.message); }
        res.writeHead(200, { ...HEADERS, 'Content-Type': image.subarray(0, 4).toString() === '<svg' ? 'image/svg+xml' : 'image/png' });
        return res.end(image);
      }
      if (url.pathname === '/api/tela' && phone && screen) {
        let image;
        try { image = await screen(url.searchParams.get('grande') === '1' ? 1920 : 1280); } catch { throw new HttpError(502, 'Não consegui ver a tela. O computador pode estar bloqueado.'); }
        res.writeHead(200, { ...HEADERS, 'Content-Type': 'image/jpeg' });
        return res.end(image);
      }
      if (Object.hasOwn(STATIC, url.pathname)) {
        const [file, type] = STATIC[url.pathname];
        res.writeHead(200, { ...HEADERS, 'Content-Type': type });
        return res.end(fs.readFileSync(web(file)));
      }
      if (url.pathname === '/api/eventos') {
        res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(`event: inicio\ndata: ${JSON.stringify({ mensagens: hub.messages, status: status(), info: { ...info(), ...(phone ? { celular: phone.nome, rede: remoteHost() } : {}) } })}\n\n`);
        streams.set(res, phone && { ...phone, key: cookies[PHONE_COOKIE] });
        countPhones();
        res.on('close', () => { streams.delete(res); countPhones(); });
        return undefined;
      }
      if (url.pathname === '/api/vozes' && voices) return json(res, 200, voices.list());
      // Fala no aparelho com a voz do computador: uma mensagem da conversa, ou a amostra de uma voz
      if (url.pathname === '/api/fala' && voices) {
        const sample = url.searchParams.get('voz');
        if (sample && !voices.list().vozes.some((v) => v.id === sample)) throw new HttpError(400, 'Voz desconhecida.');
        const text = sample ? VOICE_SAMPLE : hub.messages.find((m) => m.id === Number(url.searchParams.get('id')) && m.de === 'jarvis')?.texto;
        // 404: não há voz natural aqui, e o aparelho pode usar a dele. 503: falhou agora, vale tentar de novo
        if (!text || !voices.list().instalada) throw new HttpError(404, 'Sem áudio.');
        const wav = (await voices.sound(text, sample ?? undefined)) ?? (await voices.sound(text, sample ?? undefined));
        if (!wav) throw new HttpError(503, 'A voz falhou agora.');
        const { som, tipo } = phone ? await compress(wav) : { som: wav, tipo: 'audio/wav' };
        res.writeHead(200, { ...HEADERS, 'Content-Type': tipo, 'Content-Length': som.length });
        return res.end(som);
      }
      if (url.pathname === '/api/avisos') {
        if (!phone) throw new HttpError(403, 'Só o celular recebe avisos aqui.');
        res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(': ligado\n\n');
        // O que venceu enquanto o celular estava sem rede. Na primeira vez, nada antigo
        const since = Number(url.searchParams.get('desde')) || Date.now();
        for (const a of hub.notices ?? []) if (a.id > since && Date.now() - a.id < NOTICE_OLD_MS) sendNotice(res, a);
        listening.set(res, cookies[PHONE_COOKIE]);
        res.on('close', () => listening.delete(res));
        return undefined;
      }
      const mail = url.pathname.match(/^\/api\/email\/(\d{1,10})$/)?.[1];
      if (mail) {
        const found = readEmail(Number(mail));
        if (!found) throw new HttpError(404, 'Não achei o texto deste e-mail na cópia local. Abra-o no Thunderbird.');
        openEmail = { uid: Number(mail), at: Date.now() };
        return json(res, 200, found);
      }
      if (url.pathname === '/api/projeto') {
        const details = await projectDetails(url.searchParams.get('nome') ?? '');
        if (!details) throw new HttpError(404, 'Não achei esse projeto. Atualize a lista.');
        return json(res, 200, details);
      }
      if (url.pathname === '/api/readme') {
        const doc = readme(url.searchParams.get('nome') ?? '');
        if (!doc) throw new HttpError(404, 'Este projeto não tem README, ou ele está vazio.');
        return json(res, 200, doc);
      }
      const card = url.pathname.match(/^\/api\/cartao\/(\w+)$/)?.[1];
      if (card && Object.hasOwn(cards, card)) {
        try {
          return json(res, 200, await cards[card](url.searchParams.get('forcar') === '1'));
        } catch (err) {
          return json(res, 502, { erro: err.message });
        }
      }
      throw new HttpError(404, 'Não encontrado.');
    }

    if (req.method === 'POST') {
      if (origin !== self) throw new HttpError(403, 'Origem não permitida.');
      if (url.pathname === '/api/ouvir' && hear) {
        if (!/^audio\/webm\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Esperava áudio WebM.');
        const audio = await readBody(req, MAX_AUDIO);
        let texto;
        try { texto = await hear(audio); } catch (err) { throw new HttpError(502, err.message); }
        if (!texto) throw new HttpError(422, 'Não ouvi nada. Fale mais perto do celular.');
        if (!hub.say(texto.slice(0, 500), { fromPhone: Boolean(phone) })) throw new HttpError(409, 'Ainda estou no pedido anterior.');
        return json(res, 202, { ok: true, texto });
      }
      if (url.pathname === '/api/base' && saveText) {
        const { texto, nome } = await readJson(req, MAX_BASE);
        if (typeof texto !== 'string') throw new HttpError(400, 'Faltou o texto.');
        let saved;
        try { saved = saveText(texto, typeof nome === 'string' && nome.trim() ? nome.slice(0, 60) : undefined); } catch (err) { throw new HttpError(400, err.message); }
        hub.add('jarvis', `Guardei na sua base de contexto: ${saved.nome}. O agente de código passa a ler em todo projeto.`);
        return json(res, 200, saved);
      }
      const body = await readJson(req);
      if (url.pathname === '/api/falar') {
        const texto = typeof body.texto === 'string' ? body.texto.trim() : '';
        if (!texto || texto.length > 500) throw new HttpError(400, 'Escreva até 500 caracteres.');
        if (!hub.say(texto, { fromPhone: Boolean(phone) })) throw new HttpError(409, 'Ainda estou no pedido anterior.');
        return json(res, 202, { ok: true });
      }
      // Conjunto: com a escuta livre, é ela que faz, porque depois da pergunta já ouve a resposta
      if (url.pathname === '/api/conjunto') {
        if (!routines?.().includes(body.frase)) throw new HttpError(400, 'Esse conjunto não existe mais.');
        if (!phone && !hub.busy && voice.ask?.(body.frase)) return json(res, 202, { ok: true, voz: true });
        if (!hub.say(body.frase, { fromPhone: Boolean(phone), aloud: !phone })) throw new HttpError(409, 'Ainda estou no pedido anterior.');
        return json(res, 202, { ok: true });
      }
      if (url.pathname === '/api/celular-resposta') {
        if (!phone) throw new HttpError(403, 'Só o celular responde aqui.');
        waiting.get(body.id)?.(String(body.texto ?? '').slice(0, String(body.texto).startsWith(MARK) ? 12000 : 400));
        return json(res, 200, { ok: true });
      }
      // O aplicativo fala direto com a TV e pede a vez: o computador a solta, ou diz que está terminando um pedido
      if (url.pathname === '/api/tv-vez' && tvTurn) {
        if (!phone) throw new HttpError(403, 'Só o celular pede a vez da TV.');
        return json(res, 200, await (body.devolver === true ? tvTurn.back() : tvTurn.lend()));
      }
      // Toque da pessoa na imagem da tela: vale como o mouse dela, por isso só do celular pareado
      if (url.pathname === '/api/toque' && (tap || tv)) {
        const onTv = body.de === 'tv'; // a TV também se controla pelo painel do computador
        if (!phone && !onTv) throw new HttpError(403, 'Só o celular usa isso.');
        if (!(onTv ? tv : tap)) throw new HttpError(404, 'Não encontrado.');
        let ok;
        try { ok = await (onTv ? tv.tocar(body) : tap(body)); } catch (err) {
          if (onTv) throw new HttpError(409, err.message); throw new HttpError(502, 'Não consegui clicar. O computador pode estar bloqueado.'); }
        if (!ok) throw new HttpError(400, 'Toque inválido.');
        return json(res, 200, { ok: true, ...(typeof ok === 'string' ? { fala: ok } : {}) });
      }
      if (url.pathname === '/api/confirmar') {
        if (!hub.answer(body.id, body.aceitar === true)) throw new HttpError(409, 'Essa pergunta não vale mais.');
        return json(res, 202, { ok: true });
      }
      if (url.pathname === '/api/voz') {
        if (!['ligar', 'desligar', 'cancelar'].includes(body.acao)) throw new HttpError(400, 'Ação desconhecida.');
        return json(res, 200, voice.command(body.acao));
      }
      if (url.pathname === '/api/email-excluir') {
        const many = Array.isArray(body.ids) && body.ids.length > 0 && body.ids.length <= 200 && body.ids.every((n) => Number.isInteger(n) && n > 0);
        const what = body.grupo === 'lixo' ? { grupo: 'lixo' } : many ? { uids: [...new Set(body.ids)] } : Number.isInteger(body.id) && body.id > 0 ? { uid: body.id } : null;
        if (!what) throw new HttpError(400, 'E-mail inválido.');
        if (!hub.trashMail(what)) throw new HttpError(409, 'Ainda estou no pedido anterior.');
        return json(res, 202, { ok: true });
      }
      if (url.pathname === '/api/email-fechado') {
        openEmail = null;
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/comando') {
        const chosen = command(String(body.id ?? ''));
        if (!chosen) throw new HttpError(400, 'Esse comando só pode ser copiado.');
        if (!hub.runCommand(chosen)) throw new HttpError(409, 'Ainda estou no pedido anterior.');
        return json(res, 202, { ok: true });
      }
      if (url.pathname === '/api/projeto') {
        const chosen = projectAction(String(body.nome ?? ''), String(body.acao ?? ''));
        if (!chosen) throw new HttpError(400, 'Projeto ou ação desconhecidos.');
        if (!hub.runProject(chosen)) throw new HttpError(409, 'Ainda estou no pedido anterior.');
        return json(res, 202, { ok: true });
      }
      if (url.pathname === '/api/voz-escolha' && voices) {
        const { vozes, instalada } = voices.list();
        if (!instalada) throw new HttpError(409, 'A voz natural não está instalada. No computador, rode: jarvis voz --voz-natural');
        if (!vozes.some((v) => v.id === body.voz)) throw new HttpError(400, 'Voz desconhecida.');
        voices.choose(body.voz);
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/servidor-ia') {
        try {
          await startAI();
        } catch (err) {
          throw new HttpError(502, err.message);
        }
        return json(res, 200, { ok: true });
      }
      // Troca o painel pelo código novo, também pelo celular: não recebe nada além do pedido
      if (url.pathname === '/api/atualizar') {
        if (hub.busy) throw new HttpError(409, 'Estou no meio de um pedido. Tente de novo quando terminar.');
        return json(res, 202, { atualizando: update() });
      }
      if (url.pathname === '/api/encerrar') {
        if (phone) throw new HttpError(403, 'Só dá para encerrar no computador.');
        // Fecha só as janelas: a escuta continua, e "Jarvis, abre a interface" traz de volta
        if (body.tudo !== true) {
          json(res, 202, { ok: true, segundoPlano: true });
          broadcast('fechar', {}, (p) => !p);
          return undefined;
        }
        json(res, 202, { ok: true });
        res.once('finish', onQuit);
        return undefined;
      }
      throw new HttpError(404, 'Não encontrado.');
    }
    throw new HttpError(405, 'Método não permitido.');
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((err) => {
      if (res.headersSent) return res.end();
      return json(res, err.status ?? 500, { erro: err.status ? err.message : 'Erro interno do painel.' });
    });
  });

  return {
    show,
    toPhone,
    focus,
    /** @param {number} port - 0 escolhe uma livre */
    async listen(port) {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
      });
      const actual = server.address().port;
      return { port: actual, eventToken, url: `http://127.0.0.1:${actual}/?chave=${accessToken}` };
    },
    async close() {
      clearInterval(heartbeat);
      clearInterval(pulse);
      for (const res of [...streams.keys(), ...listening.keys()]) res.end();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
