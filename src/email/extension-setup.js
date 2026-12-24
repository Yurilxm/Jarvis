import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from './crc32.js';
import { dataPath } from '../config/paths.js';

export const HOST_NAME = 'jarvis_quarentena';
export const EXTENSION_ID = 'quarentena@jarvis.local';
export const extensionVersion = () => JSON.parse(fs.readFileSync(path.join(SOURCE, 'manifest.json'), 'utf-8')).version;
const SOURCE = fileURLToPath(new URL('./extensao/', import.meta.url));
const HOST_SCRIPT = fileURLToPath(new URL('./native-host.js', import.meta.url));

/** ZIP sem compressão, o suficiente para um .xpi. @param {{ name: string, data: Buffer }[]} files */
export function buildZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = Buffer.from(name, 'utf-8');
    const common = Buffer.alloc(26); // da versão até o tamanho do campo extra
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x21, 8); // data fixa: 1980-01-01
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(nameBytes.length, 22);
    const local = Buffer.concat([Buffer.from('504b0304', 'hex'), common, nameBytes, data]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from('504b01021400', 'hex'), common, tail, nameBytes]));
    parts.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('504b0506', 0, 'hex');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** @returns {Buffer} o .xpi da versão atual do código */
export function buildXpi(hostName = HOST_NAME) {
  return buildZip(['manifest.json', 'background.js'].map((name) => {
    const text = fs.readFileSync(path.join(SOURCE, name), 'utf-8').replaceAll('\r\n', '\n').replace(`'${HOST_NAME}'`, `'${hostName}'`);
    return { name, data: Buffer.from(text, 'utf-8') };
  }));
}

/**
 * Gera a extensão e a ponte em ~/.jarvis-dev/thunderbird.
 * @param {{ hostName?: string }} [opts] - outro nome serve para testes
 * @returns {{ xpi: string, manifest: string }}
 */
export function buildExtension({ hostName = HOST_NAME } = {}) {
  const out = dataPath('thunderbird');
  fs.mkdirSync(out, { recursive: true });
  const xpi = path.join(out, 'jarvis-quarentena.xpi');
  fs.writeFileSync(xpi, buildXpi(hostName));

  const windows = process.platform === 'win32';
  const bridge = path.join(out, 'ponte'); // à parte: na pasta que a pessoa abre fica só o .xpi
  fs.mkdirSync(bridge, { recursive: true });
  const launcher = path.join(bridge, windows ? 'ponte.cmd' : 'ponte.sh');
  fs.writeFileSync(launcher, windows
    ? `@echo off\r\nchcp 65001 >nul\r\n"${process.execPath}" "${HOST_SCRIPT}"\r\n`
    : `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' '${HOST_SCRIPT.replaceAll("'", "'\\''")}'\n`, { encoding: 'utf-8', mode: 0o700 });

  const manifest = path.join(bridge, `${hostName}.json`);
  fs.writeFileSync(manifest, JSON.stringify({
    name: hostName, description: 'Ponte do Jarvis com o Thunderbird', path: launcher, type: 'stdio', allowed_extensions: [EXTENSION_ID],
  }, null, 2), 'utf-8');
  return { xpi, manifest };
}

/**
 * Depois de uma atualização do Jarvis, refaz os arquivos sem perguntar. Só
 * para quem já instalou: a ponte registrada é a prova. Instalar no Thunderbird
 * continua sendo com a pessoa.
 * @returns {boolean} true se refez
 */
export function refreshExtension({ registered = registeredManifest, register = registerHost } = {}) {
  if (!registered()) return false;
  const xpi = path.join(dataPath('thunderbird'), 'jarvis-quarentena.xpi');
  const old = path.join(dataPath('thunderbird'), `${HOST_NAME}.json`);
  const moved = !fs.existsSync(old);
  if (moved && fs.existsSync(xpi) && fs.readFileSync(xpi).equals(buildXpi())) return false;
  const { manifest } = buildExtension();
  // Até a 2.2 a ponte ficava ao lado do .xpi e era confundida com ele
  if (!moved) register(manifest);
  if (!moved) for (const file of [old, path.join(dataPath('thunderbird'), process.platform === 'win32' ? 'ponte.cmd' : 'ponte.sh')]) fs.rmSync(file, { force: true });
  return true;
}

const registryKey = (hostName) => `HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${hostName}`;

/** Diz ao Thunderbird onde está a ponte. No Windows, uma chave do usuário atual no registro. */
export function registerHost(manifest, hostName = HOST_NAME) {
  if (process.platform !== 'win32') {
    const home = process.platform === 'darwin' ? path.join(process.env.HOME, 'Library', 'Mozilla') : path.join(process.env.HOME, '.mozilla');
    const dir = path.join(home, process.platform === 'darwin' ? 'NativeMessagingHosts' : 'native-messaging-hosts');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(manifest, path.join(dir, `${hostName}.json`));
    return;
  }
  const res = spawnSync('reg', ['add', registryKey(hostName), '/ve', '/t', 'REG_SZ', '/d', manifest, '/f'], { windowsHide: true });
  if (res.status !== 0) throw new Error('Não consegui registrar a ponte com o Thunderbird.');
}

/** @returns {string|null} arquivo que o Thunderbird vai ler, ou null se não registrado */
export function registeredManifest(hostName = HOST_NAME) {
  if (process.platform !== 'win32') {
    const file = path.join(process.env.HOME ?? '', process.platform === 'darwin' ? 'Library/Mozilla/NativeMessagingHosts' : '.mozilla/native-messaging-hosts', `${hostName}.json`);
    return fs.existsSync(file) ? file : null;
  }
  // O caminho registrado é sempre o que buildExtension gera; a saída do reg vem na página de código do console e estraga acentos
  const res = spawnSync('reg', ['query', registryKey(hostName), '/ve'], { windowsHide: true });
  const file = [dataPath('thunderbird', 'ponte', `${hostName}.json`), dataPath('thunderbird', `${hostName}.json`)].find((f) => fs.existsSync(f));
  return res.status === 0 && file ? file : null;
}

export function unregisterHost(hostName = HOST_NAME) {
  if (process.platform === 'win32') spawnSync('reg', ['delete', registryKey(hostName), '/f'], { windowsHide: true });
}
