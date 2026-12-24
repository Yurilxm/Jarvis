import { EventEmitter } from 'node:events';
import { handleText } from '../voice/handlers.js';
import { parseVoicePauseDuration, pauseVoice, spokenDuration } from '../voice/state.js';

const MAX_MESSAGES = 100;
const MAX_TEXT = 4000;
const MAX_OUTPUT_LINES = 200;

/**
 * Conversa do painel. O que é digitado passa pelo mesmo handleText da voz:
 * mesmas frases, mesma IA e mesmas confirmações. Só existe na memória.
 *
 * Eventos: "mensagem" (nova ou atualizada) e "ocupado" (boolean).
 */
export class PanelHub extends EventEmitter {
  /** @param {{ handle?: typeof handleText, enterProject?: () => string }} [deps] */
  constructor({ handle = handleText, enterProject = () => process.cwd() } = {}) {
    super();
    this.handle = handle;
    this.enterProject = enterProject;
    this.messages = [];
    this.nextId = 1;
    this.busy = false;
    this.pending = null;
  }

  /** @param {'voce'|'jarvis'|'saida'} de */
  add(de, texto, extra = {}) {
    const message = { id: this.nextId++, de, texto: String(texto).slice(0, MAX_TEXT), em: Date.now(), ...extra };
    this.messages.push(message);
    if (this.messages.length > MAX_MESSAGES) this.messages.shift();
    this.emit('mensagem', message);
    return message;
  }

  addOutput(command, lines) {
    if (lines.length) this.add('saida', lines.slice(0, MAX_OUTPUT_LINES).join('\n'), { titulo: command });
  }

  /** @returns {boolean} false se já há um pedido em andamento */
  say(text) {
    if (this.busy) return false;
    this._forget();
    this.add('voce', text);
    this._run(text);
    return true;
  }

  /** Resposta a "Posso fazer?". @returns {boolean} false se a pergunta não vale mais */
  answer(id, accepted) {
    if (this.busy || this.pending?.message.id !== id) return false;
    const { match } = this.pending;
    this._forget();
    this.add('voce', accepted ? 'Sim' : 'Não');
    if (accepted) this._run('', match);
    else this.add('jarvis', 'Tudo bem, não fiz nada.');
    return true;
  }

  /** Pergunta sem resposta perde a validade quando a conversa segue. */
  _forget() {
    if (!this.pending) return;
    this.pending.message.confirmar = false;
    this.emit('mensagem', this.pending.message);
    this.pending = null;
  }

  async _run(text, confirmed) {
    this.busy = true;
    this.emit('ocupado', true);
    let spoke = false;
    try {
      const result = await this.handle(text, {
        execute: true,
        hasTerminal: false, // o que pede digitação abre uma janela
        cwd: this.enterProject(),
        speak: async (t) => { spoke = true; this.add('jarvis', t); },
        onOutput: (command, lines) => this.addOutput(command, lines),
        ...(confirmed ? { confirmed } : {}),
      });
      if (result.action === 'confirm') {
        this.pending = { match: result.match, message: this.add('jarvis', result.question, { confirmar: true }) };
      } else if (result.action === 'pause') {
        const ms = parseVoicePauseDuration(text);
        const ok = pauseVoice({ until: ms ? Date.now() + ms : null }).ok;
        this.add('jarvis', ok ? `Escuta pausada${ms ? ` por ${spokenDuration(ms)}` : ''}.` : 'Não consegui pausar.');
      } else if (!spoke) {
        this.add('jarvis', result.action === 'cancel' ? 'Certo.' : 'Não entendi. Pode escrever de outro jeito?');
      }
    } catch {
      this.add('jarvis', 'Aconteceu um erro ao executar o comando. O detalhe está no terminal.');
    } finally {
      this.busy = false;
      this.emit('ocupado', false);
    }
  }
}
