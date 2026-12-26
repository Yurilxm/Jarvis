import { describe, test, expect, jest } from '@jest/globals';
import { loudPart, WakeSpotter, spotEvent } from '../../src/voice/spotter.js';

function pcm(ms, amplitude) {
  const buf = Buffer.alloc(ms * 32);
  for (let i = 0; i < buf.length / 2; i++) buf.writeInt16LE(Math.round(Math.sin(i / 5) * amplitude * 32767), i * 2);
  return buf;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('WakeSpotter', () => {
  test('transcreve só fala e emite o chamado', async () => {
    const transcribe = jest.fn(async () => 'Jarvis, tá aí?');
    const s = new WakeSpotter({ transcribe });
    const wake = jest.fn();
    s.on('wake', wake);
    s.write(pcm(5000, 0));
    s.write(pcm(100, 0.4)); // clique
    s.write(pcm(1000, 0));
    await wait(10);
    expect(transcribe).not.toHaveBeenCalled();
    s.write(pcm(800, 0.3));
    s.write(pcm(700, 0));
    await wait(50);
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledTimes(1);
  });

  test('resultado que chega depois da troca de modo é descartado', async () => {
    const s = new WakeSpotter({ transcribe: async () => { await wait(30); return 'Jarvis'; } });
    const wake = jest.fn();
    s.on('wake', wake);
    s.write(Buffer.concat([pcm(800, 0.3), pcm(700, 0)]));
    s.setMode('cancel');
    await wait(80);
    expect(wake).not.toHaveBeenCalled();
  });

  test('falha do Whisper não derruba o detector', async () => {
    let n = 0;
    const s = new WakeSpotter({ transcribe: async () => { if (n++ === 0) throw new Error('x'); return 'Jarvis'; } });
    const wake = jest.fn();
    s.on('wake', wake);
    for (let i = 0; i < 2; i++) { s.write(Buffer.concat([pcm(800, 0.3), pcm(700, 0)])); await wait(40); }
    expect(wake).toHaveBeenCalledTimes(1);
  });
});

test.each([
  ['Jarvis, volta.', 'resume', 'resume'], ['Jarvis!', 'resume', null], ['volta aqui', 'resume', null],
  ['Jarvis, para!', 'cancel', 'cancel'], ['vai para casa', 'cancel', null], ['Bom dia', 'wake', null], ['Oi Jarvis', 'wake', 'wake'],
  ['Cuidado com o jardim da vizinha', 'wake', null], ['Jardim, que horas são?', 'wake', 'wake'], ['Já avis, que horas são?', 'wake', 'wake'], ['Já vi esse vídeo', 'wake', null],
])('spotEvent(%s, %s) → %s', (text, mode, expected) => expect(spotEvent(text, mode)).toBe(expected));

describe('chamado com gente conversando', () => {
  const pcm = (levels) => Buffer.concat(levels.map((l) => { const b = Buffer.alloc(3200); for (let i = 0; i < 1600; i++) b.writeInt16LE(Math.round((i % 2 ? 1 : -1) * l * 32767), i * 2); return b; }));
  test('acha o pedaço mais alto do trecho', () => {
    const part = loudPart(pcm([...Array(12).fill(0.01), ...Array(5).fill(0.05), ...Array(12).fill(0.01)]));
    expect(part.length / 3200).toBe(9);
    expect(loudPart(pcm(Array(29).fill(0.05)))).toBeNull();
  });
  test.each(['Jarvis', 'Javes, tá aí?', 'Fala, Jarvis', 'Jarvis, é você?', 'Ô, Jarvis'])('chamou: %s', (t) => expect(spotEvent(t, 'wake')).toBe('wake'));
  test.each(['O jardim da minha tia ficou bonito.', 'Jarvis é muito engraçado.', 'A Jane foi na garagem buscar a Jarvis.'])('não chamou: %s', (t) => expect(spotEvent(t, 'wake')).toBeNull());
});
