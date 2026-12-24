import { describe, jest, test, expect, beforeEach, afterAll, beforeAll } from '@jest/globals';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from '../../src/email/crc32.js';

let home;
let q;
let setup;
const old = process.env.JARVIS_DEV_DIR;
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-quarentena-'));
  process.env.JARVIS_DEV_DIR = home;
  q = await import('../../src/email/quarantine.js');
  setup = await import('../../src/email/extension-setup.js');
});
beforeEach(() => fs.rmSync(path.join(home, 'quarentena'), { recursive: true, force: true }));
afterAll(() => {
  if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old;
  fs.rmSync(home, { recursive: true, force: true });
});

const NOW = Date.parse('2026-12-24T12:00:00Z');
const mail = (id, extra = {}) => ({ messageId: `<${id}>`, from: 'x@loja.com', category: 'lixo', date: new Date(NOW - 30 * 864e5), ...extra });
const report = (id, extra) => q.handleExtensionMessage({ tipo: 'resultado', id, ...extra });

test('candidatos: só lixo, sem estrela, com id e antigo; os mais velhos primeiro', () => {
  const { selected, total } = q.pickCandidates([
    mail('a'), mail('velho', { date: new Date(NOW - 90 * 864e5) }), mail('imp', { category: 'importante' }), mail('normal', { category: 'normal' }),
    mail('estrela', { starred: true }), mail('novo', { date: new Date(NOW - 864e5) }), mail('semdata', { date: null }), mail('', { messageId: '' }),
  ], { now: NOW, limit: 1 });
  expect(selected.map((m) => m.messageId)).toEqual(['<velho>']);
  expect(total).toBe(2);
});

describe('ordens', () => {
  test('sem aprovação a extensão não recebe nada', () => {
    expect(q.handleExtensionMessage({ tipo: 'buscar' })).toEqual({ ordem: null });
  });

  test('aprovada, executada e desfeita; assunto e remetente não vão para o disco', () => {
    const order = q.approveMove([mail('a', { subject: 'Segredo' }), mail('b')]);
    expect(q.handleExtensionMessage({ tipo: 'buscar' }).ordem).toEqual({ id: order.id, acao: 'mover', ids: ['a', 'b'], criadaEm: order.criadaEm, de: 'entrada', para: 'quarentena' });
    expect(fs.readFileSync(path.join(home, 'quarentena', `${order.id}.json`), 'utf-8')).not.toMatch(/Segredo|loja/);
    expect(() => q.approveMove([mail('c')])).toThrow('Já existe');
    // relato sobre e-mail fora da ordem é ignorado
    expect(report(order.id, { movidos: ['a', 'intruso'], ignorados: [{ id: 'b', motivo: 'foi lido' }] })).toEqual({ ok: true });
    expect(q.readOrder(order.id)).toMatchObject({ estado: 'concluida', movidos: ['a'], ignorados: [{ id: 'b', motivo: 'foi lido' }] });
    expect(report(order.id, { movidos: [] })).toEqual({ ok: false }); // não reescreve o que já terminou

    expect(q.approveUndo().ids).toEqual(['a']);
    expect(() => q.approveUndo()).toThrow('desfazer');
  });

  test('cancelar o desfazer permite desfazer de novo', () => {
    const order = q.approveMove([mail('a')]);
    report(order.id, { movidos: ['a'] });
    q.approveUndo();
    expect(q.cancelPending()).toBe(true);
    expect(q.approveUndo().ids).toEqual(['a']);
  });

  test('aprovação de ontem não vale mais', () => {
    q.approveMove([mail('a')]);
    expect(q.pendingOrder(Date.now() + 25 * 36e5)).toBeNull();
  });

  test('mensagem estranha não derruba nem sai da pasta', () => {
    for (const m of [null, 1, {}, { tipo: 'resultado', id: '../../voice' }]) expect(q.handleExtensionMessage(m)).toEqual({ ok: false });
  });
});

describe('lixeira', () => {
  const finish = (order, ids = order.ids) => report(order.id, { movidos: ids });

  test('quarentena → lixeira → desfaz os dois, na ordem inversa', () => {
    finish(q.approveMove([mail('a'), mail('b')]));
    expect(q.quarantined().sort()).toEqual(['a', 'b']);
    finish(q.approveTrash(['a'], { de: 'quarentena' }));
    expect(q.quarantined()).toEqual(['b']);
    const back = q.approveUndo();
    expect(back).toMatchObject({ ids: ['a'], de: 'lixeira', para: 'quarentena' });
    finish(back);
    expect(q.quarantined().sort()).toEqual(['a', 'b']);
    finish(q.approveTrash(['b'], { de: 'quarentena' }));
    finish(q.approveUndo()); // devolve o "b"
    expect(q.approveUndo()).toMatchObject({ ids: ['a', 'b'], de: 'quarentena', para: 'entrada' });
  });

  test('desfazer a quarentena não mexe no que já foi para a lixeira por outra ordem', () => {
    const move = q.approveMove([mail('a'), mail('b')]);
    finish(move);
    finish(q.approveTrash(['a'], { de: 'quarentena' }));
    expect(q.lastUndoable(move.id).ids).toEqual(['b']);
  });

  test('a extensão antiga não recebe ordem que não sabe cumprir', () => {
    const order = q.approveTrash(['a'], { de: 'entrada' });
    expect(q.handleExtensionMessage({ tipo: 'buscar' }).ordem).toBeNull();
    expect(q.handleExtensionMessage({ tipo: 'ligar', versao: '1.1.0' }).ordem).toMatchObject({ id: order.id, de: 'entrada', para: 'lixeira' });
  });
});

test('ligada, a ponte entrega a ordem assim que ela é aprovada', async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../src/email/native-host.js', import.meta.url))], { env: { ...process.env, JARVIS_DEV_DIR: home } });
  const answers = [];
  let out = Buffer.alloc(0);
  child.stdout.on('data', (d) => {
    out = Buffer.concat([out, d]);
    while (out.length >= 4 && out.length >= 4 + out.readUInt32LE(0)) {
      const size = out.readUInt32LE(0);
      answers.push(JSON.parse(out.subarray(4, 4 + size)));
      out = out.subarray(4 + size);
    }
  });
  const until = async (n) => { for (let i = 0; i < 200 && answers.length < n; i++) await new Promise((r) => setTimeout(r, 25)); };
  const body = Buffer.from('{"tipo":"ligar"}');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  child.stdin.write(Buffer.concat([head, body]));
  await until(1);
  expect(answers).toEqual([{ ordem: null }]);
  const order = q.approveMove([mail('a')]);
  await until(2);
  expect(answers[1].ordem.id).toBe(order.id);
  child.stdin.end();
  await new Promise((r) => child.once('close', r));
});

test('atualização separa a ponte do .xpi, sem deixar o arquivo que confundia', () => {
  const { xpi, manifest } = setup.buildExtension();
  const dir = path.dirname(xpi);
  const old = path.join(dir, 'jarvis_quarentena.json');
  fs.copyFileSync(manifest, old);
  const register = jest.fn();
  expect(setup.refreshExtension({ registered: () => old, register })).toBe(true);
  expect(register).toHaveBeenCalledWith(manifest);
  expect(fs.existsSync(old)).toBe(false);
  expect(fs.readdirSync(dir).filter((f) => /quarentena/.test(f))).toEqual(['jarvis-quarentena.xpi']);
  expect(setup.refreshExtension({ registered: () => manifest, register })).toBe(false);
});

test('a ponte fala o protocolo do Thunderbird, mesmo com a mensagem em pedaços', async () => {
  const order = q.approveMove([mail('ação@x')]);
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../src/email/native-host.js', import.meta.url))], { env: { ...process.env, JARVIS_DEV_DIR: home } });
  let out = Buffer.alloc(0);
  child.stdout.on('data', (d) => { out = Buffer.concat([out, d]); });
  const body = Buffer.from('{"tipo":"buscar"}');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  child.stdin.write(Buffer.concat([head, body.subarray(0, 5)]));
  child.stdin.end(body.subarray(5));
  await new Promise((r) => child.once('close', r));
  expect(out.readUInt32LE(0)).toBe(out.length - 4);
  expect(JSON.parse(out.subarray(4)).ordem).toMatchObject({ id: order.id, ids: ['ação@x'] });
});

test('diagnóstico aponta a primeira etapa que falta', async () => {
  const { diagnose } = await import('../../src/email/extension-status.js');
  const { xpi, manifest } = setup.buildExtension();
  const profile = path.join(home, 'perfil');
  fs.mkdirSync(profile, { recursive: true });
  const missing = (addons, opts = {}) => {
    fs.writeFileSync(path.join(profile, 'extensions.json'), JSON.stringify({ addons }));
    return diagnose({ xpi, manifest, profiles: [profile], running: () => true, seen: null, now: NOW, ...opts }).find((s) => !s.ok);
  };
  const id = 'quarentena@jarvis.local';
  expect(missing([])).toMatchObject({ nome: 'Extensão no Thunderbird', arquivo: xpi }); // a ponte de verdade respondeu
  expect(missing([{ id, active: false }]).detalhe).toMatch(/desativada/);
  expect(missing([{ id, active: true }]).nome).toBe('Contato recente');
  expect(missing([{ id, active: true }], { seen: NOW - 6e4 })).toBeUndefined();
  expect(missing([], { manifest: null }).nome).toBe('Ponte com o Jarvis');
  expect(q.extensionSeenAt()).toBeNull(); // o teste da ponte não finge ser o Thunderbird
  fs.writeFileSync(xpi, 'antigo');
  expect(missing([]).detalhe).toMatch(/versão antiga/);
});

test('extensão: pacote completo, sem permissão de apagar, enviar ou acessar a internet', () => {
  expect(crc32(Buffer.from('123456789')).toString(16)).toBe('cbf43926');
  const { xpi, manifest } = setup.buildExtension();
  expect(fs.readFileSync(xpi).subarray(0, 4).toString('hex')).toBe('504b0304');
  expect(JSON.parse(fs.readFileSync(manifest, 'utf-8'))).toMatchObject({ name: 'jarvis_quarentena', allowed_extensions: ['quarentena@jarvis.local'] });
  const dir = new URL('../../src/email/extensao/', import.meta.url);
  const { permissions, host_permissions: hosts } = JSON.parse(fs.readFileSync(new URL('manifest.json', dir), 'utf-8'));
  expect(permissions).not.toEqual(expect.arrayContaining(['messagesDelete']));
  expect(permissions.join()).not.toMatch(/delete|compose|:\/\//i);
  expect(hosts).toBeUndefined();
  expect(fs.readFileSync(new URL('background.js', dir), 'utf-8')).not.toMatch(/messages\.delete|fetch\(|getFull|getRaw/);
});
