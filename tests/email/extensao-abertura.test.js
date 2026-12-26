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
    runtime: { onStartup: event('startup'), onInstalled: event('installed'), getManifest: () => ({ version: '9' }), connectNative: () => ({ postMessage: () => { asked += 1; }, onMessage: event('message'), onDisconnect: event('disconnect') }) },
    alarms: { onAlarm: event('alarm'), create: () => {} },
  };
  vm.runInNewContext(fs.readFileSync(new URL('../../src/email/extensao/background.js', import.meta.url), 'utf-8'), { messenger, console });
  // Registrados na carga: só assim o Thunderbird acorda a página depois de reaberto
  expect(Object.keys(listeners).sort()).toEqual(['alarm', 'disconnect', 'installed', 'message', 'startup']);
  await new Promise((r) => setTimeout(r, 10));
  await listeners.startup();
  expect(asked).toBe(2);
  // A ligação caiu: o alarme religa
  listeners.disconnect();
  listeners.alarm();
  expect(asked).toBe(3);
});

test('o Thunderbird abre sem janela; só aparece a pedido', async () => {
  const { openThunderbird } = await import('../../src/email/extension-status.js');
  const seen = [];
  const run = (file, args, opts) => { seen.push(opts.windowsHide); return { once() {}, unref() {} }; };
  const deps = { env: { ProgramFiles: 'C:\\p' }, exists: () => true, run };
  openThunderbird(deps);
  openThunderbird({ ...deps, visible: true });
  expect(seen).toEqual([true, false]);
});

test('versão antiga instalada é reconhecida', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-ext-'));
  const state = (version) => {
    fs.writeFileSync(path.join(dir, 'extensions.json'), JSON.stringify({ addons: [{ id: EXTENSION_ID, active: true, version }] }));
    return installedState([dir]);
  };
  expect(state('1.0.1')).toBe('antiga');
  expect(state(extensionVersion())).toBe('ativa');
  expect(state('1.1.0')).toBe('ativa'); // só mais lenta: excluir continua funcionando até a pessoa atualizar
  fs.rmSync(dir, { recursive: true, force: true });
});
