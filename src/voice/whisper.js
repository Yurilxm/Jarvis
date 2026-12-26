import { spawn } from 'node:child_process';
import fs from 'node:fs';

/**
 * Executa o whisper.cpp e retorna o texto transcrito.
 *
 * @param {string} audioPath
 * @param {{
 *   whisperPath: string,
 *   modelPath: string,
 *   language?: string,
 *   timeoutMs?: number,
 *   fast?: boolean,
 * }} options
 * @returns {Promise<{ text: string, raw: string }>}
 */
export function transcribeWithWhisper(audioPath, options) {
  const {
    whisperPath,
    modelPath,
    language = 'pt',
    timeoutMs = 120000,
    prompt = null,
    threads = 4,
    signal,
    fast = false,
  } = options;

  if (!fs.existsSync(audioPath)) {
    return Promise.reject(new Error(`Arquivo de áudio não encontrado: ${audioPath}`));
  }
  if (!fs.existsSync(modelPath)) {
    return Promise.reject(new Error(`Modelo do whisper não encontrado: ${modelPath}`));
  }

  return new Promise((resolve, reject) => {
    const args = [
      '-m', modelPath,
      '-f', audioPath,
      '-l', language,
      '-nt',
      '-t', String(threads),
    ];

    // Busca gulosa e sem novas tentativas: para trechos de 1 a 3 segundos
    if (fast) args.push('-bs', '1', '-bo', '1', '-nf');

    // Prompt priming: enviesa vocabulário para o domínio do Jarvis
    if (prompt) {
      args.push('--prompt', prompt);
    }

    const child = spawn(whisperPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    // Decodifica por stream: um "ç" dividido entre dois chunks viraria "�".
    child.stdout.setEncoding('utf-8');
    child.stderr.setEncoding('utf-8');

    let stdout = '';
    let stderr = '';
    let finished = false;

    const onAbort = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutHandle);
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(Object.assign(new Error('Transcrição cancelada.'), { code: 'aborted' }));
    };

    const timeoutHandle = setTimeout(() => {
      if (finished) return;
      finished = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new Error('Timeout ao transcrever com whisper.cpp.'));
    }, timeoutMs);

    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000); });

    child.on('error', (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutHandle);
      reject(new Error(`Falha ao executar whisper.cpp: ${err.message}`));
    });

    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (finished) return;
      finished = true;
      clearTimeout(timeoutHandle);

      if (code !== 0) {
        const detail = stderr.trim().split('\n').slice(-5).join('\n');
        reject(new Error(
          `whisper.cpp encerrou com código ${code}.\n` +
          (detail ? `  Últimas linhas:\n${detail}` : '  Sem saída de erro.')
        ));
        return;
      }

      const text = parseWhisperOutput(stdout);
      resolve({ text, raw: stdout });
    });
  });
}

export const DEFAULT_WHISPER_PROMPT =
  'Jarvis, quais são as minhas issues? Minhas tarefas. O que eu tenho hoje. ' +
  'Cancelar. Desligar. Status do projeto. Listar as branches. Lista as PRs abertas. ' +
  'Faz o commit. Ver a task 71 do Jira. Pausa. Relatório da semana. ' +
  'Abre meu WhatsApp. Abre o Bloco de Notas, o Discord, o Brave, o Chrome e o YouTube.';

/**
 * Extrai texto puro da saída do whisper.cpp.
 * Lida com dois formatos:
 *   - Com timestamps:  [00:00:00.000 --> 00:00:03.000]  texto
 *   - Sem timestamps:  texto puro
 *
 * Também remove ruídos comuns ([BLANK_AUDIO], (música), etc.).
 *
 * @param {string} raw
 * @returns {string}
 */
export function parseWhisperOutput(raw) {
  if (!raw) return '';

  const lines = raw.split(/\r?\n/);
  const out = [];

  for (const line of lines) {
    let text = line;

    // Remove timestamps se existirem
    text = text.replace(/^\s*\[[\d:.,\s\->]+\]\s*/, '');

    // Remove ruídos comuns emitidos pelo modelo
    text = text
      .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪/g, ''); // [BLANK_AUDIO], (música), *risos*

    text = text.trim();
    if (text) out.push(text);
  }

  const text = out.join(' ').replace(/\s+/g, ' ').trim();
  return isHallucination(text) ? '' : text;
}

/**
 * Frases que o Whisper inventa quando recebe silêncio ou ruído (aprendidas de
 * legendas de vídeo). Só descarta se for a transcrição inteira.
 */
const HALLUCINATIONS = [
  /^legendas? (pela|por|da) /i,
  /amara\.org/i,
  /^a cidade no brasil[.!]*$/i,
  /^(legendas?|tradu[çc][ãa]o|transcri[çc][ãa]o)( e \p{L}+)?( por)?:? \p{Lu}[\p{L} ]{2,40}$/u,
  /^(muito )?obrigad[oa] por assistir/i,
  /^inscreva-se/i,
  /^(e aí,? )?até a próxima[.!]*$/i,
  /^tchau,? tchau[.!]*$/i,
  /^[\s.,!?…-]*$/,
];

/**
 * @param {string} text
 * @returns {boolean}
 */
export function isHallucination(text) {
  return HALLUCINATIONS.some((re) => re.test(String(text || '').trim()));
}