import { jest } from '@jest/globals';
import fs from 'node:fs';
import { dataPath } from '../src/config/paths.js';
import { TV_IDLE_MS, usingTv } from '../src/phone/adb.js';

test('parado, o computador solta a TV; com outro programa usando, espera', async () => {
  jest.useFakeTimers({ now: Date.now() });
  const run = jest.fn(async () => '');
  usingTv('192.168.0.9', { run });
  await jest.advanceTimersByTimeAsync(TV_IDLE_MS - 1000);
  const now = new Date(Date.now());
  fs.utimesSync(dataPath('tv-em-uso'), now, now); // a voz usou a TV agora
  await jest.advanceTimersByTimeAsync(20000);
  expect(run).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(TV_IDLE_MS + 10000);
  expect(run).toHaveBeenCalledWith(['disconnect', '192.168.0.9:5555']);
  jest.useRealTimers();
});
