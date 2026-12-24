import { describe, test, expect } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { createMicrophone, createRecognizer } from '../../src/voice/supervisor.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeMic() {
  const opened = [];
  const open = () => {
    const m = { stream: new EventEmitter(), stopped: false, stop() { m.stopped = true; }, onEnd(cb) { m.end = cb; } };
    opened.push(m);
    return m;
  };
  return { opened, open };
}

describe('microfone supervisionado', () => {
  test('reabre depois de cair e continua entregando áudio', async () => {
    const { opened, open } = fakeMic();
    const mic = createMicrophone(open, { delays: [5] });
    const data = [];
    const downs = [];
    mic.on('data', (c) => data.push(c));
    mic.on('down', (e) => downs.push(e.message));
    mic.start();
    opened[0].stream.emit('data', 1);
    opened[0].end(new Error('desconectado'));
    opened[0].end(new Error('duplicado'));
    await wait(30);
    expect(opened).toHaveLength(2);
    opened[1].stream.emit('data', 2);
    expect(data).toEqual([1, 2]);
    expect(downs).toEqual(['desconectado']);
    mic.stop();
    expect(opened[1].stopped).toBe(true);
    await wait(20);
    expect(opened).toHaveLength(2);
  });

  test('processo vivo mas mudo é reiniciado', async () => {
    const { opened, open } = fakeMic();
    const mic = createMicrophone(open, { delays: [5], silentMs: 60 });
    mic.start();
    await wait(200);
    mic.stop();
    expect(opened.length).toBeGreaterThan(1);
    expect(opened[0].stopped).toBe(true);
  });

  test('só avisa que voltou quando chega áudio', async () => {
    let n = 0;
    const { opened, open } = fakeMic();
    const mic = createMicrophone(() => { if (n++ < 2) throw new Error('ocupado'); return open(); }, { delays: [2] });
    let ups = 0;
    mic.on('up', () => ups++);
    mic.start();
    await wait(60);
    expect(ups).toBe(0);
    opened[0].stream.emit('data', 1);
    opened[0].stream.emit('data', 2);
    mic.stop();
    expect(ups).toBe(1);
  });
});

describe('reconhecedor supervisionado', () => {
  test('reaplica o modo ao voltar e desiste depois do limite', async () => {
    const made = [];
    const rec = createRecognizer(() => {
      const l = Object.assign(new EventEmitter(), { modes: [], setMode(m) { l.modes.push(m); }, write() {}, stop() {} });
      made.push(l);
      return l;
    }, { delays: [2], maxFailures: 2 });
    let gaveUp = null;
    rec.on('giveup', (e) => { gaveUp = e.message; });
    rec.start();
    rec.setMode('resume');
    made[0].emit('close', 1, new Error('a'));
    await wait(20);
    made[1].emit('ready');
    expect(made[1].modes).toEqual(['resume']);
    made[1].emit('log', 'sem modelo');
    made[1].emit('close', 1);
    await wait(20);
    made[2].emit('close', 1, new Error('fim'));
    expect(gaveUp).toBe('fim');
  });
});
