import { beforeEach, expect, jest, test } from '@jest/globals';
import { findAgain } from '../src/tv/discover.js';
import { forgetSearches, reachTv } from '../src/tv/reach.js';
import { forgetTvTalk, runTv, tvRequest } from '../src/tv/requests.js';
import { listTvs, removeTv, saveTv } from '../src/tv/store.js';

const MAC = 'aa:bb:cc:dd:ee:01';
beforeEach(() => { forgetSearches(); forgetTvTalk(); for (const t of listTvs()) removeTv(t.ip); });
const only = (ip, estado = 'pronta') => jest.fn(async (x) => (x === ip ? estado : 'sem-resposta'));

test('na primeira vez que responde, guarda a placa', async () => {
  saveTv({ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' });
  await reachTv(listTvs()[0], { connect: only('192.168.0.9'), mac: async () => MAC });
  expect(listTvs()).toEqual([{ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb', mac: MAC }]);
});
test('o roteador mudou o endereço: acha, usa e guarda o novo', async () => {
  saveTv({ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb', mac: MAC });
  const r = await reachTv(listTvs()[0], { connect: only('192.168.0.11'), again: async () => ({ ip: '192.168.0.11', mac: MAC }) });
  expect(r).toMatchObject({ estado: 'pronta', tv: { ip: '192.168.0.11' } });
  expect(listTvs()).toHaveLength(1);
  expect(listTvs()[0].ip).toBe('192.168.0.11');
});
test('sem a placa, não adota aparelho que nunca autorizou este computador', async () => {
  saveTv({ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' });
  await reachTv(listTvs()[0], { connect: only('192.168.0.11', 'permitir'), again: async () => ({ ip: '192.168.0.11', mac: MAC }) });
  expect(listTvs()[0].ip).toBe('192.168.0.9');
});
test('TV desligada: não varre a rede a cada quadro da tela', async () => {
  saveTv({ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb', mac: MAC });
  const again = jest.fn(async () => null);
  for (let i = 0; i < 3; i++) await reachTv(listTvs()[0], { connect: only('x'), again, now: () => 1000 + i });
  expect(again).toHaveBeenCalledTimes(1);
  await reachTv(listTvs()[0], { connect: only('x'), again, now: () => 2000, force: true });
  expect(again).toHaveBeenCalledTimes(2);
});
test('procura pela placa; sem ela, só se houver um único candidato', async () => {
  const deps = { card: () => ({ base: '192.168.0', ip: '192.168.0.2' }), knock: async () => {}, isOpen: async () => true, neighbors: async () => [{ ip: '192.168.0.11', mac: MAC }, { ip: '192.168.0.12', mac: 'aa:bb:cc:dd:ee:02' }] };
  expect(await findAgain({ ip: '192.168.0.9', mac: MAC }, deps)).toMatchObject({ ip: '192.168.0.11' });
  expect(await findAgain({ ip: '192.168.0.9' }, deps)).toBeNull();
  // No cabo e no Wi-Fi, a mesma TV responde com a outra placa: serve se já autorizou este computador
  const cabo = { ip: '192.168.0.11', mac: 'aa:bb:cc:dd:ee:99' };
  expect(await findAgain({ ip: '192.168.0.9', mac: MAC }, { ...deps, neighbors: async () => [cabo] })).toEqual(cabo);
  const tv = { ip: '192.168.0.9', mac: MAC };
  expect((await reachTv(tv, { connect: only(cabo.ip), again: async () => cabo, update: () => {} })).estado).toBe('pronta');
  const update = jest.fn();
  await reachTv(tv, { connect: only(cabo.ip, 'permitir'), again: async () => cabo, update });
  expect(update).not.toHaveBeenCalled();
});
test('o volume também acha a TV no endereço novo', async () => {
  saveTv({ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb', mac: MAC });
  const send = jest.fn(async (t) => (t.ip === '192.168.0.11' ? 'ok' : 'sem-resposta'));
  const reach = async (t) => ({ estado: 'pronta', tv: { ...t, ip: '192.168.0.11' } });
  expect((await runTv({ acao: 'volume', valor: 20 }, { send, reach })).fala).toMatch(/em 20/);
});
test('episódio em que parou: responder ou colocar', () => {
  saveTv({ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' });
  expect(tvRequest('Qual episódio parei em Black clover?').pedido).toMatchObject({ acao: 'onde', nome: 'black clover' });
  expect(tvRequest('Coloca no episódio que eu parei de black cover').pedido).toEqual({ acao: 'continuar', retomar: true, nome: 'black cover' });
  expect(tvRequest('Jarvis, coloca lá onde o episódio que eu parei. Quero assistir').pedido).toEqual({ acao: 'continuar', retomar: true });
  expect(tvRequest('abre o projeto onde eu parei')).toBeNull();
});
