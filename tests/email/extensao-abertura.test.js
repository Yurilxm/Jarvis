import { test, expect } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EXTENSION_ID, extensionVersion } from '../../src/email/extension-setup.js';
import { installedState } from '../../src/email/extension-status.js';

test('a extensão volta a trabalhar quando o Thunderbird reabre', async () => {
  const listeners = {};
  const event = (name) => ({ addListener: (fn) => { listeners[name] = fn; } });
  let asked = 0;
  const messenger = {
    runtime: { onStartup: event('startup'), onInstalled: event('installed'), sendNativeMessage: async () => { asked += 1; return {}; } },
    alarms: { onAlarm: event('alarm'), create: () => {} },
  };
  vm.runInNewContext(fs.readFileSync(new URL('../../src/email/extensao/background.js', import.meta.url), 'utf-8'), { messenger, console });
  // Registrados na carga: só assim o Thunderbird acorda a página depois de reaberto
  expect(Object.keys(listeners).sort()).toEqual(['alarm', 'installed', 'startup']);
  await new Promise((r) => setTimeout(r, 10));
  await listeners.startup();
  expect(asked).toBe(2);
});

test('versão antiga instalada é reconhecida', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-ext-'));
  const state = (version) => {
    fs.writeFileSync(path.join(dir, 'extensions.json'), JSON.stringify({ addons: [{ id: EXTENSION_ID, active: true, version }] }));
    return installedState([dir]);
  };
  expect(state('1.0.1')).toBe('antiga');
  expect(state(extensionVersion())).toBe('ativa');
  fs.rmSync(dir, { recursive: true, force: true });
});
