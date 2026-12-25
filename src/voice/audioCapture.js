import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/**
 * Gera um caminho temporário para o WAV.
 * @returns {string}
 */
export function getTempWavPath() {
  const dir = path.join(os.tmpdir(), 'jarvis-voz');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const name = `captura-${process.pid}-${Date.now()}.wav`;
  return path.join(dir, name);
}

/**
 * Monta os argumentos do ffmpeg para gravar áudio.
 * @param {{ type: 'ffmpeg'|'sox', audioDevice: string|null, outputPath: string }} opts
 * @returns {string[]}
 */
export function buildRecorderArgs({ type, audioDevice, outputPath }) {
  if (type === 'ffmpeg') {
    if (process.platform === 'win32') {
      if (!audioDevice) {
        throw new Error(
          'Nenhum microfone configurado.\n' +
          '  Rode: jarvis voz --listar-microfones\n' +
          '  Depois: jarvis voz --config'
        );
      }
      return [
        '-y',
        '-f', 'dshow',
        '-i', `audio=${audioDevice}`,
        '-ar', '16000',
        '-ac', '1',
        '-c:a', 'pcm_s16le',
        outputPath,
      ];
    }
    if (process.platform === 'darwin') {
      return [
        '-y',
        '-f', 'avfoundation',
        '-i', ':0',
        '-ar', '16000',
        '-ac', '1',
        '-c:a', 'pcm_s16le',
        outputPath,
      ];
    }
    return [
      '-y',
      '-f', 'alsa',
      '-i', 'default',
      '-ar', '16000',
      '-ac', '1',
      '-c:a', 'pcm_s16le',
      outputPath,
    ];
  }

  if (type === 'sox') {
    return ['-d', '-r', '16000', '-c', '1', '-b', '16', outputPath];
  }

  throw new Error(`Gravador desconhecido: ${type}`);
}

/**
 * Grava áudio do microfone até o callback `stop()` ser chamado.
 *
 * @param {{
 *   recorderPath: string,
 *   type: 'ffmpeg'|'sox',
 *   audioDevice: string|null,
 *   maxDurationMs?: number,
 * }} options
 * @returns {Promise<{ outputPath: string, stopped: boolean, reason: 'manual'|'timeout' }>}
 */
export function startRecording(options) {
  const {
    recorderPath,
    type,
    audioDevice,
    maxDurationMs = 30000,
  } = options;

  const outputPath = getTempWavPath();

  let args;
  try {
    args = buildRecorderArgs({ type, audioDevice, outputPath });
  } catch (err) {
    // Repassa o erro em promise rejeitada para quem chamou
    return Promise.reject(err);
  }

  const child = spawn(recorderPath, args, {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  let stderrBuf = '';
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString();
    if (stderrBuf.length > 8000) stderrBuf = stderrBuf.slice(-8000);
  });

  let timeoutHandle = null;
  let stopped = false;
  let reason = 'manual';
  let stopFn = null;

  const promise = new Promise((resolve, reject) => {
    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      try { child.kill('SIGINT'); } catch { /* ignore */ }
    };

    const stopWithReason = (r) => {
      reason = r;
      stop();
    };

    // Guarda a referência para ser usada FORA do executor
    stopFn = stopWithReason;

    timeoutHandle = setTimeout(() => stopWithReason('timeout'), maxDurationMs);

    child.on('error', (err) => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      reject(new Error(`Falha ao iniciar gravador: ${err.message}`));
    });

    child.on('close', (code, signal) => {
      if (timeoutHandle) clearTimeout(timeoutHandle);

      if (!fs.existsSync(outputPath)) {
        const detail = stderrBuf.trim().split('\n').slice(-5).join('\n');
        reject(new Error(
          `Gravador encerrou sem produzir arquivo (code=${code}, signal=${signal}).\n` +
          (detail ? `  Últimas linhas:\n${detail}` : '  Verifique o microfone e o dispositivo configurado.')
        ));
        return;
      }

      resolve({ outputPath, stopped: true, reason });
    });
  });

  // Anexa o stop DEPOIS que o promise existe (corrige o bug)
  promise.stop = (r) => {
    if (stopFn) stopFn(r || 'manual');
  };

  return promise;
}

/**
 * Inicia um stream de áudio PCM 16kHz mono 16-bit do microfone,
 * escrevendo para stdout do processo gravador. Usado pelo wake word.
 *
 * @param {{
 *   recorderPath: string,
 *   type: 'ffmpeg'|'sox',
 *   audioDevice: string|null,
 * }} options
 * @returns {{ child: import('node:child_process').ChildProcess, stream: NodeJS.ReadableStream, stop: () => void }}
 */
export function startAudioStream(options) {
  const { recorderPath, type, audioDevice } = options;

  if (type === 'ffmpeg' && process.platform === 'win32' && !audioDevice) {
    throw new Error('Nenhum microfone configurado. Rode: jarvis voz --listar-microfones');
  }

  // Argumentos equivalentes ao startRecording, mas escrevendo para pipe:1
  let args;
  if (type === 'ffmpeg') {
    if (process.platform === 'win32') {
      args = [
        '-f', 'dshow',
        '-audio_buffer_size', '50', // ms; o padrão (~500) atrasa a wake word
        '-i', `audio=${audioDevice}`,
        '-ar', '16000',
        '-ac', '1',
        '-c:a', 'pcm_s16le',
        '-f', 's16le',
        '-',
      ];
    } else if (process.platform === 'darwin') {
      args = [
        '-f', 'avfoundation',
        '-i', ':0',
        '-ar', '16000',
        '-ac', '1',
        '-c:a', 'pcm_s16le',
        '-f', 's16le',
        '-',
      ];
    } else {
      args = [
        '-f', 'alsa',
        '-i', 'default',
        '-ar', '16000',
        '-ac', '1',
        '-c:a', 'pcm_s16le',
        '-f', 's16le',
        '-',
      ];
    }
  } else if (type === 'sox') {
    args = ['-d', '-r', '16000', '-c', '1', '-b', '16', '-t', 'raw', '-'];
  } else {
    throw new Error(`Gravador desconhecido: ${type}`);
  }

  if (type === 'ffmpeg') args.unshift('-hide_banner', '-nostats', '-loglevel', 'error');

  const child = spawn(recorderPath, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const stream = child.stdout;

  // O stderr precisa ser consumido (senão o buffer enche e o ffmpeg trava).
  // Só o final interessa: é onde está o motivo da queda.
  let stderrTail = '';
  child.stderr.setEncoding('utf-8');
  child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk).slice(-2000); });

  // Uma única notificação de fim, venha de spawn falho ou de queda do ffmpeg.
  let onEndCb = null;
  let endError = null;
  const end = (err) => {
    if (endError) return;
    endError = err;
    onEndCb?.(err);
  };
  child.on('error', (err) => end(new Error(`Falha ao abrir o gravador: ${err.message}`)));
  child.on('close', () => end(new Error(describeRecorderError(stderrTail))));

  const stop = () => {
    try { child.kill('SIGINT'); } catch { /* ignore */ }
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
  };

  return {
    child,
    stream,
    stop,
    onEnd(cb) {
      onEndCb = cb;
      if (endError) cb(endError);
    },
  };
}

/**
 * Traduz o erro do ffmpeg/sox para algo acionável.
 * @param {string} stderr
 * @returns {string}
 */
export function describeRecorderError(stderr) {
  const text = String(stderr || '').trim();
  if (/could not find audio|no such (file|device)|cannot find a proper/i.test(text)) {
    return 'Microfone não encontrado. Confira se está conectado ou rode: jarvis voz --listar-microfones';
  }
  if (/access is denied|permission denied|0x80070005/i.test(text)) {
    return 'Sem permissão para usar o microfone. Veja Configurações > Privacidade > Microfone.';
  }
  if (/could not run graph|i\/o error|resource busy|already in use/i.test(text)) {
    return 'O microfone está ocupado por outro programa ou foi desconectado.';
  }
  const last = text.split('\n').pop();
  return last ? `O gravador encerrou: ${last}` : 'O gravador encerrou sem informar o motivo.';
}