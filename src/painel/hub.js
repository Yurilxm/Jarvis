import { EventEmitter } from 'node:events';
import path from 'node:path';
import { amends, openInWindow, handleText, refusal, retarget } from '../voice/handlers.js';
import { describeResult } from '../voice/tts-summaries.js';
import { runJarvisCommand } from '../voice/runner.js';
import { parseConfirmation } from '../voice/session.js';
import { parseVoicePauseDuration, pauseVoice, spokenDuration } from '../voice/state.js';
import { dropAll, peek } from '../voice/context.js';

const MAX_MESSAGES = 100;
const MAX_TEXT = 4000;
const MAX_NOTICES = 20;
const MAX_OUTPUT_LINES = 200;
/** Um "sim" falado só vale para pergunta recente: depois disso, a pessoa já está em outro assunto. */
const SPOKEN_ANSWER_MS = 3 * 60 * 1000;

/** Muda a cada recado enviado, conversa visualizada ou reação. */
const chatMark = () => ['enviada', 'pessoa', 'reacao'].map((s) => peek(s).at).join();

/**
 * Conversa do painel. O que é digitado passa pelo mesmo handleText da voz:
 * mesmas frases, mesma IA e mesmas confirmações. Só existe na memória.
 *
 * Eventos: "mensagem" (nova ou atualizada), "ocupado" (boolean), "saindo" (e-mails a caminho da lixeira) e "emails" (saíram da entrada).
 */
export class PanelHub extends EventEmitter {
  /** @param {{ handle?: typeof handleText, enterProject?: () => string }} [deps] */
  constructor({ run = runJarvisCommand, openWindow = openInWindow, handle = handleText, enterProject = () => process.cwd(), show, focus, toPhone, aloud = () => {} } = {}) {
    super();
    this.handle = handle;
    this.run = run;
    this.openWindow = openWindow;
    this.enterProject = enterProject;
    this.screen = { show, focus };
    this.toPhone = toPhone;
    this.aloud = aloud;
    this.messages = [];
    this.notices = [];
    this.nextId = 1;
    this.busy = false;
    this.pending = null;
    this.leaving = new Set(); // e-mails confirmados que ainda estão saindo
    this.mailQueue = Promise.resolve();
    this.chatMark = chatMark();
  }

  /** Enviou, visualizou ou reagiu, aqui ou pela escuta: o cartão "Mensagens" se atualiza na hora. */
  noteChat() {
    const mark = chatMark();
    if (mark === this.chatMark) return;
    this.chatMark = mark;
    this.emit('cartao', { dados: 'mensagens' });
  }

  /** @param {'voce'|'jarvis'|'saida'|'leitura'} de */
  add(de, texto, extra = {}) {
    const message = { id: this.nextId++, de, texto: String(texto).slice(0, MAX_TEXT), em: Date.now(), ...extra };
    this.messages.push(message);
    if (this.messages.length > MAX_MESSAGES) this.messages.shift();
    this.emit('mensagem', message);
    return message;
  }

  /** "Limpa a conversa": some daqui e das telas abertas. */
  clear() {
    this.messages = [];
    this.pending = null;
    dropAll();
    this.emit('limpo');
  }

  /** Aviso para o celular, mesmo com o aplicativo fechado. Só na memória. */
  notice(titulo, texto) {
    const last = this.notices.at(-1)?.id ?? 0;
    const aviso = { id: Math.max(Date.now(), last + 1), titulo: String(titulo).slice(0, 100), texto: String(texto).slice(0, 300) };
    this.notices = [...this.notices, aviso].slice(-MAX_NOTICES);
    this.emit('aviso', aviso);
  }

  /** Documento para ler na conversa. */
  addReading(titulo, { texto, cortado }) {
    return this.add('leitura', '', { titulo, texto, cortado });
  }

  /** Cartões com as notificações do celular: só na memória, como o resto da conversa. */
  addNotifications(itens) {
    const s = (v, max) => String(v ?? '').slice(0, max);
    const cards = (Array.isArray(itens) ? itens : []).slice(0, 20).map((n) => ({ app: s(n?.app, 40), marca: n?.marca ? s(n.marca, 30) : null, de: s(n?.de, 80), texto: s(n?.texto, 400), em: Number(n?.em) || 0 }));
    return cards.length ? this.add('avisos', '', { itens: cards }) : null;
  }

  addOutput(command, lines) {
    if (lines.length) this.add('saida', lines.slice(0, MAX_OUTPUT_LINES).join('\n'), { titulo: command });
  }

  /** @returns {boolean} false se já há um pedido em andamento */
  say(text, { fromPhone = false, aloud = false } = {}) {
    if (this.busy) return false;
    const moved = this.pending?.match && retarget(text, this.pending.match);
    let answer = this.pending && !moved ? parseConfirmation(text, this.pending.message.texto) : null;
    if (answer === false && this.pending.match && amends(text, this.pending.match)) answer = null; // "Não. Só o oi": corrige
    if (answer !== null) return this.answer(this.pending.message.id, answer, text);
    const waiting = this.pending?.match && !moved ? { match: this.pending.match, question: this.pending.message.texto } : null;
    this._forget();
    if (moved) {
      this.add('voce', text);
      this.pending = { match: moved.match, message: this.add('jarvis', moved.question, { confirmar: true }) };
      return true;
    }
    this.add('voce', text);
    this._run(text, undefined, { fromPhone, waiting, aloud });
    return true;
  }

  /** Resposta a "Posso fazer?". @returns {boolean} false se a pergunta não vale mais */
  answer(id, accepted, said = accepted ? 'Sim' : 'Não', { heard = false } = {}) {
    if (this.busy || this.pending?.message.id !== id) return false;
    const { match, start } = this.pending;
    this._forget();
    if (!heard) this.add('voce', said); // pela voz, a escuta já mostrou
    if (accepted && start) start();
    else if (accepted && /^(lixeira|mover)$/.test(match.run?.tipo)) this._moveMail(match);
    else if (accepted) this._run('', match);
    else if (!heard) this.add('jarvis', refusal(match));
    return true;
  }

  /** A escuta roda em outro processo e não conhece a pergunta daqui. @returns {{ respondida: boolean, aceita?: boolean, corrigida?: boolean }} */
  answerSpoken(text, now = Date.now()) {
    const message = this.pending?.message;
    if (!message || now - message.em > SPOKEN_ANSWER_MS) return { respondida: false };
    // "Quero a Ana Lima" troca a pessoa, e não é um "sim" para a Ana
    if (!this.busy && this.pending.match && retarget(String(text ?? '').slice(0, 200), this.pending.match)) return { respondida: this.say(String(text).slice(0, 200)), aceita: false, corrigida: true };
    const aceita = parseConfirmation(String(text ?? '').slice(0, 200), message.texto);
    if (aceita === false && !this.busy && this.pending.match && amends(text, this.pending.match)) {
      const waiting = { match: this.pending.match, question: message.texto };
      this._forget();
      this._run(text, undefined, { waiting });
      return { respondida: true, aceita: false, corrigida: true };
    }
    return aceita !== null && this.answer(message.id, aceita, undefined, { heard: true }) ? { respondida: true, aceita } : { respondida: false };
  }

  /**
   * Ação rápida em um projeto (ver workspace/actions.js).
   * @returns {boolean} false se já há um pedido em andamento
   */
  runProject({ project, action }) {
    if (this.busy) return false;
    this._forget();
    this.add('voce', `${action.titulo}: ${project.name}`);
    this._runProject(project, action);
    return true;
  }

  /** Lixeirinha do painel: a pergunta e o "Sim" são os mesmos da voz. @param {{ uid?: number, grupo?: 'lixo' }} what */
  trashMail(what) {
    if (this.busy) return false;
    const key = what.grupo ?? what.uids?.join() ?? what.uid;
    if (this.pending && this.pending.key === key) return true; // clicou de novo: a pergunta já está na tela
    this._forget();
    this.add('voce', what.grupo ? 'Excluir todos os e-mails do lixo' : what.uids ? `Excluir os marcados (${what.uids.length})` : 'Excluir este e-mail');
    this._run('', undefined, { mailRequest: { acao: 'lixeira', busca: { palavras: [], falha: false }, ...what } }).then(() => { if (this.pending) this.pending.key = key; });
    return true;
  }

  /**
   * Comando do catálogo (ver painel/commands.js). O que não é só consulta
   * pergunta antes e abre uma janela, onde o próprio comando confirma.
   */
  runCommand({ argv, titulo, janela }) {
    if (this.busy) return false;
    this._forget();
    this.add('voce', titulo);
    const cwd = this.enterProject();
    const project = { name: path.basename(cwd), path: cwd };
    const start = () => this._runProject(project, { titulo, window: janela, argv: () => argv });
    if (janela) this.pending = { start, message: this.add('jarvis', `Vou abrir uma janela com ${titulo}, no projeto ${project.name}. Posso fazer?`, { confirmar: true }) };
    else start();
    return true;
  }

  async _runProject(project, action) {
    const argv = action.argv(project);
    this.busy = true;
    this.emit('ocupado', true);
    try {
      if (action.window) {
        const { ok } = this.openWindow(argv, project.path, 'new-window');
        this.add('jarvis', ok ? 'Abri uma janela. Continue por lá.' : 'Não consegui abrir a janela.');
        return;
      }
      const result = await this.run(argv, { cwd: project.path });
      this.addOutput(`${action.titulo} · ${project.name}`, result.lines);
      const { ok, speech } = describeResult({ intent: argv[0], argv, description: action.titulo }, result);
      this.add('jarvis', ok ? speech : `Não deu certo em ${project.name}. O motivo está no resultado acima.`);
    } catch {
      this.add('jarvis', 'Aconteceu um erro ao executar a ação.');
    } finally {
      this.busy = false;
      this.emit('ocupado', false);
    }
  }

  /** Pergunta sem resposta perde a validade quando a conversa segue. */
  _forget() {
    if (!this.pending) return;
    this.pending.message.confirmar = false;
    this.emit('mensagem', this.pending.message);
    this.pending = null;
  }

  /** Mover e-mail leva alguns segundos no Thunderbird: fica em segundo plano, um por vez, e a conversa segue livre. */
  _moveMail(match) {
    const uids = match.run.uids ?? [];
    uids.forEach((u) => this.leaving.add(u));
    this.emit('saindo', { uids });
    this.mailQueue = this.mailQueue.then(async () => {
      try {
        const result = await this.handle('', { execute: true, hasTerminal: false, cwd: this.enterProject(), confirmed: match, speak: async (t) => { this.add('jarvis', t); } });
        if (result.emails) this.emit('emails', result.emails);
      } catch {
        this.add('jarvis', 'Aconteceu um erro ao mover os e-mails.');
      }
      uids.forEach((u) => this.leaving.delete(u));
      this.emit('saindo', { uids, fim: true });
    });
  }

  async _run(text, confirmed, { fromPhone = false, waiting = null, mailRequest, aloud = false } = {}) {
    this.busy = true;
    this.emit('ocupado', true);
    let spoke = false;
    try {
      const result = await this.handle(text, {
        execute: true,
        hasTerminal: false, // o que pede digitação abre uma janela
        cwd: this.enterProject(),
        ...(this.screen.show ? this.screen : {}),
        mail: { fila: true, saindo: this.leaving },
        speak: async (t) => { spoke = true; this.add('jarvis', t); if (aloud) this.aloud(t); },
        onOutput: (command, lines) => this.addOutput(command, lines),
        onCards: (itens) => this.addNotifications(itens),
        ...(this.toPhone ? { toPhone: this.toPhone } : {}),
        fromPhone,
        ...(waiting ? { pending: waiting.match } : {}),
        fromKeyboard: !fromPhone, // o cursor está no próprio painel
        ...(confirmed ? { confirmed } : {}),
        ...(mailRequest ? { mailRequest } : {}),
      });
      if (result.silent) { this.add('jarvis', 'Digitei no computador.'); spoke = true; }
      if (result.emails) this.emit('emails', result.emails);
      if (result.action === 'confirm') {
        this.pending = { match: result.match, message: this.add('jarvis', result.question, { confirmar: true }) };
        if (aloud) this.aloud(result.question);
      } else if (result.action === 'pause') {
        const ms = parseVoicePauseDuration(text);
        const ok = pauseVoice({ until: ms ? Date.now() + ms : null }).ok;
        this.add('jarvis', ok ? `Escuta pausada${ms ? ` por ${spokenDuration(ms)}` : ''}.` : 'Não consegui pausar.');
      } else if (!spoke) {
        this.add('jarvis', result.action === 'cancel' || result.action === 'quiet' ? 'Certo.' : parseConfirmation(text) !== null ? 'Não há nenhuma pergunta em aberto: a anterior já perdeu a validade. Faça o pedido de novo, por favor.' : 'Não entendi. Pode escrever de outro jeito?');
      }
      // Só uma consulta no meio: a pergunta anterior continua valendo
      if (waiting && result.aside) this.pending = { match: waiting.match, message: this.add('jarvis', waiting.question, { confirmar: true }) };
    } catch {
      this.add('jarvis', 'Aconteceu um erro ao executar o comando. O detalhe está no terminal.');
    } finally {
      this.noteChat();
      this.busy = false;
      this.emit('ocupado', false);
    }
  }
}
