import fs from "node:fs";
import { NoiseMeter, createWindower, voiceLevel } from "./capture.js";
import { rmsLevel } from "./wav.js";
import { buildListSpeech, refusal } from "./handlers.js";
import { normalize, stripWakeWord } from "./intentMatcher.js";
import { soundsLikeBye } from "./followup.js";
import { isCall } from "./called.js";
import { looksLikeOrder } from "./failures.js";
import { mentions } from "./spotter.js";
import { BargeInDetector, soundsLikeEcho } from "./barge-in.js";
import { parseVoicePauseDuration, spokenDuration } from "./state.js";

const SAMPLE_RATE = 16000;
const POLL_MS = 500;
const HEARTBEAT_MS = 5000;
const SPEECH_TAIL_MS = 300;
const DEFAULT_SESSION_TIMEOUT_MS = 15000;
/** Depois de atender, espera pouco por outro pedido: com o microfone aberto por meio minuto, a conversa da pessoa com os outros virava pedido. */
const FOLLOW_UP_MS = 8000;
const QUESTION_MS = 20000;
const KEPT_MAX = 3000;
const DEFAULT_COMMAND_MAX_MS = 25000; // 12 s cortava perguntas no meio
const MAX_EMPTY_TURNS = 3;
const BARGE_PRE_ROLL = 8; // 800 ms: a interrupção só é percebida depois de começar
const BARGE_MAX_WINDOWS = 100;
const JUST_STOP = /^((para|pare|parar|chega|quieto|quieta|silencio|basta|espera|para ai|para de falar|pode parar|pode parar de falar|ta|ta bom|ok|beleza|certo|entendi|ja entendi|ja li|ja vi|ja sei)( |$)){1,3}$/;
const HEARD_ENOUGH_MS = 1500; // menos que isso, a pessoa não ouviu o que estaria aceitando

/** Fala bem mais baixa que o chamado: costuma ser outra pessoa, longe do microfone. */
const FAR = 0.35;
/** "Está captando muito": só quem fala perto. */
const CLOSE_ONLY = { near: 0.65, farStart: 0.4 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Interpreta a resposta a uma pergunta de sim ou não.
 * @param {string} text
 * @returns {boolean|null} null se não for nem sim nem não
 */
export function parseYesNo(text) {
  const t = normalize(text);
  if (/^(sim|quero|pode|claro|isso|por favor|lista|liste|listar|le|leia|ok|ta bom|manda|fala)\b/.test(t) && t.split(" ").length <= 4) return true;
  if (/^(nao|deixa|depois|agora nao|nada)\b/.test(t) && t.split(" ").length <= 4) return false;
  return null;
}

/**
 * Falava com outra pessoa, ou gravava um áudio: 25 segundos sem pausa que não
 * começam com um pedido, ou uma frase longa que fala do Jarvis em vez de falar com ele.
 */
export function overheard(text, reason) {
  const plain = String(text).replace(/\bjarvis\b/gi, " ");
  if (looksLikeOrder(plain)) return false;
  return reason === "max" || (text.split(/\s+/).length > 12 && mentions(text) && !isCall(text));
}

const YES_WORDS = /^(sim|pode|confirm\w+|claro|isso|quero|favor|por|para|pra|mim|gente|voce|jarvis|esse|essa|nesse|nessa|este|esta|dele|tudo|todos|faz|fazer|faca|vai|manda|mandar|abre|abrir|agora|ali|ainda|mesmo|que|com|certeza|beleza|bom|obrigad[oa]|perfeito)$/;

/** A última fala já espera resposta: "Mais alguma coisa?" por cima dela confundiria. */
const AWAITS = /\?\s*(?:Diga[^?]*)?$|\bDiga (?:só )?o nome[^?]*$/;

/**
 * Resposta a "Posso fazer?". Mais rígida que parseYesNo, porque o "sim" altera
 * algo: qualquer "não" na frase nega, e o que não for claro não confirma.
 * @param {string} text
 * @returns {boolean|null}
 */
export function parseConfirmation(text, question = "") {
  // "Não, pode apagar. Pode excluir": o "não" responde a outra coisa. Só com a vírgula, com o verbo da pergunta e se der para desfazer
  const turned = question && !/não dá para desfazer/i.test(question) && String(text).match(/^\s*n[ãa]o\s*[,.]\s*(pode\s+.+)$/iu)?.[1];
  if (turned && /^pode (apagar|excluir|mandar|enviar|fazer|jogar|salvar|marcar)\b/.test(normalize(turned)) && !/\b(nao|nunca|cancela\w*|espera|deixa|mas|depois)\b/.test(normalize(turned))) return true;
  const t = normalize(text);
  // "Jarvis, eu quero que cancele. Eu não quero desligar": recusa comprida. Sem "mas" nem outro pedido no meio
  if (question && !/cancel/i.test(question) && t.split(" ").length <= 20 && /\b(quero que (voce )?cancele|pode cancelar|cancela (isso|tudo|ai)|nao (eu )?(quero|e para|era para|pode|faz|faca|deslig\w+|reinici\w+))\b/.test(t) && !/\b(mas|porem|so|quero que (?!(voce )?(cancele|deslig|reinici|faca))|manda|troca|muda|coloca|abre)\b/.test(t)) return false;
  if (question && /^(sim|pode|confirmo|claro|isso|quero)\b/.test(t) && /\b(mas|porem|antes|depois|outr[oa]|talvez|acho)\b/.test(t)) return null;
  if (question && /^(sim|pode|confirmo|claro|isso|quero)\b/.test(t) && !/\b(nao|nunca|cancela\w*|espera|deixa|mas|porem|antes|depois|outr[oa]|errado|talvez|acho|parar|desist\w*)\b|\b(para|pare)$/.test(t)) {
    // Frase longa vale se só repete a pergunta: "sim, pode abrir o agente nesse projeto".
    // Palavra nova é outro pedido, e o "sim" não pode valer para ele.
    const asked = normalize(question).split(/[^\p{L}\p{N}]+/u);
    const known = (w) => w.length < 3 || YES_WORDS.test(w) || asked.some((q) => q === w || (w.length > 3 && q.slice(0, 3) === w.slice(0, 3)));
    return t.split(/[^\p{L}\p{N}]+/u).every(known) ? true : null;
  }
  // "Sim, pode mandar para a lixeira": aqui o "para" não é "pare"
  if (/^(sim|pode|confirmo)\b/.test(t) && /\bpara (a |o )?(lixeira|quarentena|entrada|agente)$/.test(t) && !/\b(nao|cancela|cancelar|espera|nunca)\b/.test(t)) return true;
  if (t.split(" ").length > 5) return null;
  if (/\b(nao|cancela|cancelar|deixa|espera|para|nunca)\b/.test(t)) return false;
  return /^(sim|pode|confirmo|confirma|confirmado|claro|ok|isso|quero|faz|faca|vai|manda)\b/.test(t) ? true : null;
}

/**
 * Escuta contínua: espera a wake word, conversa por turnos e volta a esperar.
 *
 * A cada momento há no máximo uma atividade (aguardando, escutando,
 * transcrevendo, processando, falando, pausado, erro), publicada em
 * `state.setActivity`. Toda etapa demorada recebe um AbortSignal, então
 * "Jarvis, para", `jarvis voz --cancelar` e Ctrl+C interrompem na hora.
 *
 * As dependências externas entram pelo construtor (ver vosk/wake-loop.js), o
 * que permite testar o fluxo inteiro sem microfone nem áudio.
 */
export class VoiceSession {
  /**
   * @param {{
   *   mic: import('./supervisor.js').Supervisor,
   *   recognizer: import('./supervisor.js').Supervisor & { write: Function, setMode: Function },
   *   capture: Function,
   *   transcribe: (wavPath: string, opts: { signal: AbortSignal }) => Promise<string>,
   *   handle: (text: string, opts: object) => Promise<{ action: string, items?: string[] }>,
   *   speak: (text: string, opts?: object) => { promise: Promise<boolean>, cancel: () => void },
   *   onWake?: () => void,
   *   chime?: () => void,
   *   greeting: (cfg: object) => string,
   *   readConfig: () => object,
   *   state: { read: Function, pause: Function, resume: Function, setActivity: Function, touch: Function, takeControl: Function },
   *   window?: { open: Function, close: Function },
   *   log?: (message: string) => void,
   *   onMessage?: (from: "user"|"jarvis", text: string) => void,
   *   pollMs?: number,
   *   tailMs?: number,
   * }} deps
   */
  constructor(deps) {
    this.deps = { window: { open() {}, close() {} }, chime() {}, log() {}, onMessage() {}, micBusy: async () => false, dictating: () => false, takingNotes: () => false, dictationLeft: () => QUESTION_MS, unwritten: () => null, pollMs: POLL_MS, tailMs: SPEECH_TAIL_MS, ...deps };
    this.running = false;
    this.endReason = null;
    this.noise = new NoiseMeter();
    this.lately = []; // volume dos últimos 3 segundos: é onde está o chamado
    this.voiceLevel = undefined;
    this.aborts = new Set();
    this.status = null;
    this.mode = "wake";
    this.capturing = false;
    this.wakePending = false;
    this.resumePending = false;
    this.micError = null;
    this.bargeIn = new BargeInDetector();
    this.kept = []; // ditando ou anotando: o que foi dito enquanto a frase anterior era escrita
    this.barge = null; // áudio de quem interrompeu, à espera de ser ouvido
    this.hearing = null;
  }

  // ─── Ciclo de vida ──────────────────────────────────────────────────

  /** Encerra o loop, interrompendo o que estiver em andamento. */
  stop(reason = "stop") {
    if (!this.running) return;
    this.running = false;
    this.endReason = reason;
    this.cancelCurrent();
  }

  /** Interrompe a etapa atual (captura, transcrição, comando ou fala). */
  cancelCurrent() {
    this.interrupted = true;
    for (const controller of this.aborts) controller.abort();
  }

  _wire() {
    const { mic, recognizer, state, log } = this.deps;
    const measure = createWindower(SAMPLE_RATE, (win) => {
      const level = rmsLevel(win);
      if (this.status !== "falando") this.noise.push(level); // na despedida ele escuta, e a voz é a dele
      if (this.lately.push(level) > 30) this.lately.shift();
    });

    mic.on("data", (chunk) => {
      if (this.capturing) return; // a captura lê o microfone direto
      if (this.deps.dictating()) { if (this.status === "falando") this.kept = []; else if (this.kept.length < KEPT_MAX) this.kept.push(chunk); }
      if (this.mode !== "cancel") measure(chunk); // a própria voz não é ruído de fundo
      this.hearing?.(chunk);
      recognizer.write(chunk);
    });
    mic.on("down", (err, { delayMs, attempt }) => {
      this.micError = err;
      this._setStatus("erro", err.message);
      if (attempt <= 3) log(`${err.message} Nova tentativa em ${Math.round(delayMs / 1000)}s.`);
    });
    mic.on("up", () => {
      if (!this.micError) return;
      this.micError = null;
      log("Microfone reconectado.");
      this._setStatus(this.mode === "resume" ? "pausado" : "aguardando");
    });

    recognizer.on("wake", () => { this.wakePending = true; this.voiceLevel = voiceLevel(this.lately) || undefined; this.calledAt = this.voiceLevel; });
    recognizer.on("resume", () => { this.resumePending = true; });
    recognizer.on("cancel", () => this.cancelCurrent());
    recognizer.on("down", (err, { delayMs }) =>
      log(`Reconhecedor (Vosk) caiu: ${err.message}. Reiniciando em ${Math.round(delayMs / 1000)}s.`));
    recognizer.on("giveup", (err) => {
      log(`Reconhecedor (Vosk) não voltou: ${err.message}`);
      this._setStatus("erro", err.message);
      this.stop("recognizer");
    });

    let lastBeat = Date.now();
    this.poller = setInterval(() => {
      const control = state.takeControl();
      if (control === "cancel") this.cancelCurrent();
      if (control === "stop") this.stop("stop");
      if (control?.ask) this.asked = control.ask;
      if (Date.now() - lastBeat >= HEARTBEAT_MS) {
        lastBeat = Date.now();
        state.touch();
      }
    }, this.deps.pollMs);
  }

  _setStatus(status, detail = "") {
    if (this.status === status && !detail) return;
    this.status = status;
    this.deps.state.setActivity(status, detail);
    this.deps.log(`[${status}]${detail ? " " + detail : ""}`);
  }

  _setMode(mode) {
    this.mode = mode;
    this.deps.recognizer.setMode(mode);
  }

  /**
   * Roda uma etapa cancelável publicando o status e o modo do reconhecedor.
   * Ao sair, restaura os anteriores (a fala acontece dentro do comando).
   */
  async _step(status, detail, fn, mode = "cancel") {
    const previous = { status: this.status, mode: this.mode };
    const controller = new AbortController();
    this.aborts.add(controller);
    this._setStatus(status, detail);
    if (this.mode !== mode) this._setMode(mode);
    try {
      return await fn(controller.signal);
    } finally {
      this.aborts.delete(controller);
      if (this.mode !== previous.mode) this._setMode(previous.mode);
      if (previous.status === "processando") this._setStatus(previous.status);
    }
  }

  /** Escuta quem fala por cima. O que for dito vira o começo do próximo turno. */
  _hearOver(speech, abort, eager) {
    const recent = [];
    this.playedMs = 0;
    this.bargeIn.begin();
    this.hearing = createWindower(SAMPLE_RATE, (win) => {
      if (this.barge) {
        if (this.barge.length < BARGE_MAX_WINDOWS) this.barge.push(win);
        return;
      }
      recent.push(win);
      if (recent.length > BARGE_PRE_ROLL) recent.shift();
      const playing = speech.isPlaying?.() ?? true;
      if (playing) this.playedMs += 100;
      if (!playing && !eager) return;
      if (!this.bargeIn.push(rmsLevel(win), { noise: this.noise.threshold(), playing, reference: speech.reference?.() ?? null })) return;
      this.barge = [...recent];
      this.deps.log("Interrompido: ouvindo você.");
      abort();
    });
  }

  /**
   * Fala e espera terminar. Falas são serializadas: nunca duas ao mesmo tempo.
   * @param {{ bargeIn?: boolean, eager?: boolean }} [opts] - `bargeIn: false` só para com "Jarvis, para";
   *   `eager` já aceita interrupção enquanto o áudio é gerado
   * @returns {Promise<boolean>} false se foi interrompida ou não saiu som
   */
  async say(text, { bargeIn = true, eager = false, mode = "cancel", ...opts } = {}) {
    if (!text) return false;
    this.lastSaid = String(text);
    this.deps.onMessage("jarvis", text);
    if (this.barge && bargeIn) return false; // a pessoa já está falando
    const turn = (this.speaking || Promise.resolve()).then(() =>
      this._step("falando", "", async (signal) => {
        if (this.barge && bargeIn) return false;
        const speech = this.deps.speak(text, opts);
        const cancel = () => speech.cancel();
        signal.addEventListener("abort", cancel, { once: true });
        this.lastSpoken = text;
        if (bargeIn && this.deps.readConfig().bargeIn !== false) this._hearOver(speech, cancel, eager);
        const spoken = await speech.promise;
        if (this.barge) return false; // sem pausa: cada instante é fala da pessoa
        // Deixa o eco da caixa de som morrer antes de voltar a ouvir.
        await sleep(this.deps.tailMs);
        if (!this.barge) this.hearing = null;
        return spoken && !signal.aborted && !this.barge;
      }, mode)
    );
    this.speaking = turn.catch(() => {});
    return turn;
  }

  // ─── Loop principal ─────────────────────────────────────────────────

  /** @returns {Promise<string>} motivo do encerramento */
  async run() {
    this.running = true;
    this._setStatus("iniciando");
    this._wire();
    this.deps.recognizer.start();
    this.deps.mic.start();

    try {
      while (this.running) {
        if (this.deps.state.read().paused) {
          const resumedByVoice = await this._waitWhilePaused();
          // "Pode falar" precisa valer: já entra ouvindo.
          if (resumedByVoice && this.running) await this._converse({ greet: false });
          continue;
        }
        this._setMode("wake");
        if (!this.micError) this._setStatus("aguardando");
        if (!(await this._waitForWake())) continue;
        if (this.asked) { this.voiceLevel = undefined; this.calledAt = undefined; } // clicou: ninguém falou ainda
        else this.deps.onWake?.();
        await this._converse({ greet: !this.asked });
      }
    } finally {
      clearInterval(this.poller);
      this.deps.recognizer.stop();
      this.deps.mic.stop();
      this.deps.window.close();
    }

    if (this.endReason === "stop" || this.endReason === "sigint") await this._farewell();
    return this.endReason;
  }

  async _waitForWake() {
    // Chamou de novo enquanto ele se despedia: atende
    if (!this.calledAgain) this.wakePending = false;
    this.calledAgain = false;
    while (this.running && !this.wakePending && !this.asked) {
      if (this.deps.state.read().paused) return false;
      await sleep(Math.min(this.deps.pollMs, 100));
    }
    const woke = this.running && (this.wakePending || Boolean(this.asked));
    this.wakePending = false;
    return woke;
  }

  /** @returns {Promise<boolean>} true se a pessoa retomou por voz */
  async _waitWhilePaused() {
    this.resumePending = false;
    this._setMode("resume");
    this._setStatus("pausado");
    while (this.running && this.deps.state.read().paused) {
      if (this.resumePending) {
        this.deps.state.resume();
        await this.say("Voltei, pode falar.", { eager: true });
        return true;
      }
      await sleep(Math.min(this.deps.pollMs, 100));
    }
    return false;
  }

  async _farewell() {
    const cfg = this.deps.readConfig();
    if (cfg.greetOnWake === false) return;
    this._dropBarge();
    this.wakePending = false;
    await this.say(cfg.wakeFarewell ?? "Precisando é só chamar.", { bargeIn: false, mode: "wake" });
    this.calledAgain = this.wakePending;
  }

  _dropBarge() {
    this.barge = null;
    this.hearing = null;
  }

  // ─── Conversa ───────────────────────────────────────────────────────

  async _converse({ greet = true } = {}) {
    const { deps } = this;
    let cfg = deps.readConfig();
    // Perguntado enquanto ele fala ou trabalha, para não atrasar a escuta
    const checkMic = () => deps.micBusy().then((busy) => { this.shared = busy; }, () => {});
    this.shared = false;
    const checked = checkMic();

    if (!greet) { /* já falou ao retomar */ }
    else if (cfg.greetOnWake !== false) await this.say(deps.greeting(cfg), { eager: true });
    else deps.chime();
    if (cfg.voiceOutputMode === "session-window") deps.window.open();

    await checked;
    this.offered = false;
    let emptyTurns = 0;
    let lastWasUnknown = false;
    let pendingItems = null;
    let pendingAction = null;
    let served = false; // já atendeu um pedido nesta conversa

    while (this.running) {
      if (deps.state.read().paused) break;
      cfg = deps.readConfig(); // aceita mudanças no voice.json sem reiniciar

      const asking = Boolean(pendingAction || pendingItems || AWAITS.test(this.lastSaid ?? "") && !this.offered) || deps.dictating();
      // Em ligação ou gravando em outro programa: atendeu, voltou a esperar o nome
      const { shared } = this;
      if (served && shared && !asking && !this.barge) break;
      const { asked } = this;
      this.asked = null;
      const heard = asked ? this._typed(asked) : await this._listen(cfg, deps.dictating() ? Math.max(1000, deps.dictationLeft()) : asking ? QUESTION_MS : served || shared ? FOLLOW_UP_MS : DEFAULT_SESSION_TIMEOUT_MS);
      if (!this.running || heard.end) {
        const left = this.running && deps.unwritten();
        if (left) { await this.say(left, { bargeIn: false }); break; }
        if (heard.farewell && this.running && !shared) await this._farewell();
        break;
      }

      if (heard.stopped) continue; // "para" calou a fala; continua ouvindo
      if (!heard.text) {
        if (deps.dictating()) continue; // ruído não encerra o ditado: quem encerra é o prazo
        // Ruído ou transcrição vazia. Sem limite, um ambiente barulhento
        // manteria a sessão aberta para sempre.
        if (++emptyTurns >= MAX_EMPTY_TURNS) {
          await this._farewell();
          break;
        }
        continue;
      }

      if (pendingItems) {
        const items = pendingItems;
        pendingItems = null;
        const answer = parseYesNo(heard.text);
        if (answer !== null) {
          await this.say(answer ? buildListSpeech(items) : "Tudo bem.", { maxChars: 2000 });
          continue;
        }
      }

      let confirmed = null;
      let waiting = null;
      // "Pode, é no projeto X": o alvo mudou, então pergunta de novo
      const moved = pendingAction && deps.retarget?.(heard.text, pendingAction);
      if (moved) {
        pendingAction = await this._ask(moved);
        continue;
      }
      if (pendingAction) {
        let answer = parseConfirmation(heard.text, this.question);
        if (answer !== true && deps.amends?.(heard.text, pendingAction)) answer = null; // "Não. Só o oi": corrige
        // Cortou a pergunta logo no começo: um "sim" ali pode ser para outra coisa
        if (answer === true && this.cutEarly) {
          pendingAction = await this._ask({ question: this.question, match: pendingAction }, { bargeIn: false });
          continue;
        }
        if (answer === true) confirmed = pendingAction;
        else waiting = { match: pendingAction, question: this.question };
        const refused = pendingAction;
        pendingAction = null; // sem um "sim" claro, a ação é esquecida
        if (answer === false) {
          await this.say(refusal(refused));
          continue;
        }
      }

      // A pergunta pode ter nascido no painel ("Mando para a lixeira?") e o "sim" vir pela voz
      if (!confirmed && !waiting && parseConfirmation(heard.text) !== null) {
        const reply = await deps.answerPanel?.(heard.text);
        if (reply) {
          emptyTurns = 0;
          await this.say(reply.corrigida ? "Corrigi. Veja a pergunta no painel e diga sim ou não." : reply.aceita ? "Certo. O resultado aparece no painel." : "Tudo bem, não fiz nada.");
          continue;
        }
        if (/^(sim )?pode (fazer|excluir|apagar|mandar|enviar)( sim)?$/.test(normalize(heard.text))) {
          await this.say("Não há nenhuma pergunta em aberto. Faça o pedido de novo, por favor.");
          continue;
        }
      }

      // O Whisper troca "isso" e "sim" por "tchau": com uma pergunta aberta, confere uma vez antes de ir embora
      if (waiting && !this.saidBye && soundsLikeBye(heard.text)) {
        this.saidBye = true;
        pendingAction = await this._ask({ ...waiting, question: `Entendi tchau, mas ainda não respondi ao pedido. ${waiting.question}` });
        continue;
      }
      this.saidBye = false;

      this.interrupted = false;
      const rechecked = checkMic();
      const result = await this._execute(heard.text, confirmed, waiting?.match, heard.far);
      await rechecked;
      if (!this.running) break;
      // "Antes, vê se já consertaram": respondeu e a pergunta anterior continua valendo
      if (waiting && result.aside && !this.interrupted) {
        emptyTurns = 0;
        pendingAction = await this._ask(waiting);
        continue;
      }
      // "Jarvis, para" no meio da resposta: volta a ouvir sem perguntar nada.
      if (this.interrupted && (result.action === "done" || result.action === "error")) continue;

      if (this.barge && (result.action === "done" || result.action === "error")) {
        emptyTurns = 0;
        continue;
      }

      if (result.silent) { // ditado: a próxima fala continua o texto
        emptyTurns = 0;
        continue;
      }
      if (result.action === "none") {
        if (served) break; // já atendeu, e isto não era para ele
        if (++emptyTurns >= MAX_EMPTY_TURNS) {
          await this._farewell();
          break;
        }
        continue;
      }
      if (result.action === "unknown") {
        emptyTurns += 1;
        // Uma vez só: repetir a cada frase vizinha seria pior que calar.
        if (!lastWasUnknown) await this.say("Não entendi. Pode repetir?");
        lastWasUnknown = true;
        if (emptyTurns >= MAX_EMPTY_TURNS) {
          await this._farewell();
          break;
        }
        continue;
      }
      emptyTurns = 0;
      lastWasUnknown = false;
      served = true;
      this.offered = false;

      if (result.action === "confirm") {
        pendingAction = await this._ask(result);
        continue;
      }
      if (result.action === "pause") {
        const durationMs = parseVoicePauseDuration(heard.text);
        const paused = deps.state.pause({ until: durationMs ? Date.now() + durationMs : null });
        if (!paused.ok) {
          await this.say("Não consegui pausar.");
          continue;
        }
        await this.say(durationMs
          ? `Pausado por ${spokenDuration(durationMs)}.`
          : "Pausado. Para voltar, diga: Jarvis, volta.", { bargeIn: false });
        break;
      }
      // "Deixa eu ler": sai da conversa sem perguntar mais nada
      if (result.action === "quiet") {
        if (!result.mudo) await this.say("Tudo bem. É só me chamar.");
        break;
      }
      if (result.action === "cancel") {
        await this._farewell();
        break;
      }
      if (result.action === "cancelled") {
        await this.say("Cancelado.");
        continue;
      }
      if (result.items) {
        pendingItems = result.items;
        await this.say("Quer que eu liste tudo?");
      } else if (cfg.followUpEnabled === true && !AWAITS.test(this.lastSaid ?? '') && !this.shared) {
        this.offered = true;
        await this.say(cfg.followUpPhrase || "Mais alguma coisa?", { eager: true });
      }
    }

    this._dropBarge();
    deps.onEnd?.();
    deps.window.close();
  }

  /**
   * Pergunta antes de alterar algo. Falar por cima corta, e a pergunta continua
   * valendo; cortada logo no começo, um "sim" faz perguntar de novo, porque a
   * pessoa precisa saber o que aceita. "Jarvis, para" desiste da ação.
   */
  async _ask({ question, match }, { bargeIn = true } = {}) {
    this.interrupted = false;
    this.question = question;
    this.playedMs = 0;
    const heard = await this.say(question, { bargeIn });
    this.cutEarly = Boolean(this.barge) && this.playedMs < HEARD_ENOUGH_MS;
    return heard || !this.interrupted ? match : null;
  }

  /**
   * Um turno de escuta: captura e transcreve.
   * @returns {Promise<{ text?: string, end?: boolean, farewell?: boolean, stopped?: boolean }>}
   */
  async _listen(cfg, waitMs = DEFAULT_SESSION_TIMEOUT_MS) {
    const { deps } = this;
    let capture;

    const controller = new AbortController();
    this.aborts.add(controller);
    this.capturing = true;
    this._setStatus("escutando");
    const over = this.barge;
    const notes = deps.takingNotes();
    const typing = deps.dictating();
    const kept = typing && this.kept.length ? this.kept : null;
    this.kept = [];
    this._dropBarge();
    try {
      if (this.micError) throw this.micError;
      capture = await deps.capture(deps.mic, SAMPLE_RATE, {
        startTimeoutMs: typing ? waitMs : cfg.sessionTimeoutMs ?? waitMs,
        maxDurationMs: notes ? 60000 : cfg.commandMaxMs ?? DEFAULT_COMMAND_MAX_MS,
        silenceMs: notes ? 1600 : cfg.commandSilenceMs ?? 1100,
        threshold: cfg.voiceThreshold,
        noise: this.noise,
        voiceLevel: this.voiceLevel,
        signal: controller.signal,
        ...(cfg.vozDePerto ? CLOSE_ONLY : {}),
        ...(over ? { preRoll: Buffer.concat(over) } : kept ? { preRoll: Buffer.concat(kept) } : {}),
      });
      if (typing && capture.rest?.length) this.kept = [...capture.rest];
    } catch (err) {
      if (err.code === "aborted") return { end: true };
      deps.log(`Erro ao escutar: ${err.message}`);
      this.capturing = false;
      await this.say("Perdi o microfone. Assim que ele voltar, me chame de novo.");
      this._setStatus("erro", err.message);
      return { end: true };
    } finally {
      this.capturing = false;
      this.aborts.delete(controller);
    }

    if (!capture.hadVoice) return { end: true, farewell: true };
    // Quem passa a falar mais baixo continua sendo ouvido
    const far = Boolean(capture.level && this.calledAt && capture.level < this.calledAt * FAR);
    if (capture.level && !far) this.voiceLevel = Math.min(this.voiceLevel ?? capture.level, capture.level);

    try {
      const text = await this._step("transcrevendo", "", (signal) =>
        deps.transcribe(capture.path, { signal }));
      if (over && JUST_STOP.test(normalize(stripWakeWord(text)))) return { stopped: true };
      if (over && soundsLikeEcho(text, this.lastSpoken)) {
        this.bargeIn.wasEcho();
        deps.log("Era o som da própria fala. Vou exigir uma voz mais alta.");
        return { text: "" };
      }
      if (text && !deps.dictating() && overheard(text, capture.reason)) {
        deps.log("Era conversa com outra pessoa. Voltei a esperar o chamado.");
        return { end: true };
      }
      if (text) {
        deps.log(`Você disse: ${text}`);
        deps.onMessage("user", text);
      }
      return { text, far };
    } catch (err) {
      if (err.code !== "aborted") {
        deps.log(`Erro na transcrição: ${err.message}`);
        await this.say("Não consegui transcrever. Pode repetir?");
      }
      return { text: "" };
    } finally {
      // Gravação da voz da pessoa: não fica no disco.
      fs.rmSync(capture.path, { force: true });
    }
  }

  /** Pedido clicado no painel: vale como falado, e a resposta à pergunta vem pela voz. */
  _typed(text) {
    this.deps.onMessage("user", text);
    return { text };
  }

  async _execute(text, confirmed, pending, far) {
    try {
      return await this._step("processando", "", (signal) =>
        this.deps.handle(text, { signal, speak: (t, o) => this.say(t, o), ...(confirmed ? { confirmed } : {}), ...(pending ? { pending } : {}), ...(far ? { far } : {}) }));
    } catch (err) {
      this.deps.log(`Erro ao executar: ${err.message}`);
      await this.say("Aconteceu um erro ao executar o comando.");
      return { action: "error" };
    } finally {
      // Senão as falas seguintes "voltariam" para processando sem nada rodando
      this.status = null;
    }
  }
}
