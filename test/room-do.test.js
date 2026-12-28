// Durable Object(server/room-do.js)のテスト。
// 部屋の中身は room.test.js が見ているので、ここは「届いたものを渡しているか」
// 「配ってはいけないものを配っていないか」だけを見る。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomDO } from '../server/room-do.js';
import { RoomCore } from '../server/room-core.js';
import { HATS } from '../src/minigame/hats.js';
import { DECOR } from '../src/minigame/decor.js';
import { DaifugoTable } from '../src/minigame/meet/daifugo-table.js';

function fakeSocket() {
  return {
    got: [],
    send(s) { this.got.push(JSON.parse(s)); },
    close() {},
    last(t) { return this.got.filter((m) => m.t === t).at(-1); },
  };
}

async function newDO(kind) {
  const store = new Map();
  const d = new RoomDO({
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => { store.set(k, structuredClone(v)); },
      delete: async (k) => store.delete(k),
      setAlarm() {},
    },
    blockConcurrencyWhile: (f) => f(),
  }, {});
  await d.ready;
  d.room = new RoomCore({ code: 'TEST', kind, seed: 5 });
  d.makeMeet('base');
  return d;
}

test('DO: 参加者の端末IDを他の人に配らない(席の合鍵なので、なりすませる)', async () => {
  const d = await newDO('game');
  const a = fakeSocket();
  const b = fakeSocket();
  await d.onMessage(a, { t: 'hello', clientId: 'secret-A', name: 'A' });
  await d.onMessage(b, { t: 'hello', clientId: 'secret-B', name: 'B' });
  await d.onMessage(a, { t: 'start' });
  try {
    assert.ok(b.last('state'), '対戦が始まっていない');
    assert.ok(!JSON.stringify(b.got).includes('secret-A'), '相手の端末IDが届いている');
    assert.ok(!JSON.stringify(a.got).includes('secret-B'), '相手の端末IDが届いている');
    // ホストが誰かは席番号で分かる
    assert.equal(b.last('lobby').hostSeat, a.last('joined').seat);
  } finally {
    d.closeAll('テスト終わり');
  }
});

test('DO: 名乗ったときの帽子と飾りが名簿に乗る', async () => {
  const d = await newDO('walk');
  const a = fakeSocket();
  const hat = HATS[0].id;
  const decor = [{ id: DECOR[0].id, x: 1, z: 2, f: 0 }];
  await d.onMessage(a, { t: 'hello', clientId: 'a', name: 'A', look: 2, hat, decor });
  const seat = a.last('lobby').seats[0];
  assert.equal(seat.hat, hat);
  assert.equal(seat.decor.length, 1);
  assert.equal(seat.decor[0].id, DECOR[0].id);
});

test('DO: 大富豪の配りは部屋の種から再現できない', async () => {
  const d = await newDO('walk');
  const play = (c) => {
    c.entries = new Set([0, 1, 2]);
    c.round = 1;
    c._onStart(0);
    return c.table.hands;
  };
  const guess = new DaifugoTable();
  guess.setSeed(5);
  const real = play(d.contest);
  assert.notDeepEqual(real, play(guess));
  // 札は欠けも重なりもない
  const all = Object.values(real).flat();
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, Object.values(guess.table.hands).flat().length);
});

test('DO: 観戦者にも手が進むたびに盤が届き、手札は伏せられている', async () => {
  const d = await newDO('game');
  const a = fakeSocket();
  const w = fakeSocket();
  await d.onMessage(a, { t: 'hello', clientId: 'A', name: 'A' });
  await d.onMessage(w, { t: 'hello', clientId: 'W', name: 'W', watch: true });
  assert.equal(w.last('joined').seat, -1);
  assert.deepEqual(a.last('lobby').watchers, ['W'], '対戦者に観戦者が伝わっていない');
  await d.onMessage(a, { t: 'start' });
  try {
    const s = w.last('state');
    assert.equal(s.seat, -1);
    assert.ok(s.state.players.every((p) => p.hidden), '伏せられていない手札がある');
    assert.ok(!a.last('state').state.players[0].hidden, '自分の手札まで伏せられた');
    // 途中から来た人にも、いまの盤が届く
    const late = fakeSocket();
    await d.onMessage(late, { t: 'hello', clientId: 'L', name: 'L', watch: true });
    assert.ok(late.last('state'));
    // 観戦者が手を出しても断られ、盤は動かない
    const v = d.room.version;
    await d.onMessage(w, { t: 'action', action: { type: 'ROLL_DICE', player: 0 } });
    assert.match(w.last('error').msg, /観戦/);
    assert.equal(d.room.version, v);
    // 抜けたら名簿から消える。席の人には影響しない
    d.onClose(w);
    assert.deepEqual(a.last('lobby').watchers, ['L']);
    assert.ok(d.room.seats[0].online);
  } finally {
    d.closeAll('テスト終わり');
  }
});

test('DO: 対戦者が戻らず部屋を畳むとき、観戦者にも伝えて切る', async () => {
  const d = await newDO('game');
  d.ctx.storage.deleteAll = async () => {};
  const a = fakeSocket();
  const w = fakeSocket();
  await d.onMessage(a, { t: 'hello', clientId: 'A', name: 'A' });
  await d.onMessage(w, { t: 'hello', clientId: 'W', name: 'W', watch: true });
  await d.onMessage(a, { t: 'start' });
  d.onClose(a);
  d.room.lastActivityAt = 0;
  await d.alarm();
  assert.equal(d.room, null);
  assert.ok(w.last('error').fatal);
  assert.equal(d.sockets.size, 0);
});
