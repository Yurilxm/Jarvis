import { spawn } from 'node:child_process';

/** WAV → Opus: um décimo do tamanho, para a voz não falhar na rede do celular. Sem ffmpeg, vai o WAV. @returns {Promise<{ som: Buffer, tipo: string }>} */
export function compressSpeech(wav, { run = spawn } = {}) {
  return new Promise((resolve) => {
    const raw = () => resolve({ som: wav, tipo: 'audio/wav' });
    const child = run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe', '-f', 'wav', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', '40k', '-f', 'webm', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const out = [];
    const timer = setTimeout(() => child.kill(), 8000);
    child.once('error', () => { clearTimeout(timer); raw(); });
    child.stdout.on('data', (d) => out.push(d));
    child.once('close', (code) => { clearTimeout(timer); if (code === 0 && out.length) resolve({ som: Buffer.concat(out), tipo: 'audio/webm' }); else raw(); });
    child.stdin.on('error', () => {});
    child.stdin.end(wav);
  });
}
