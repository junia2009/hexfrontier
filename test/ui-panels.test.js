// src/ui/ に切り出した画面のテスト。
// main.js の中にあったあいだ、ここは1行もテストが触っていなかった。
// DOM は「書かれた HTML を覚えるだけ」の代役で足りる。

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/state.js';
import { createTable, defaultRules, viewFor } from '../src/minigame/daifugo.js';
import { createBoardFx } from '../src/ui/board-fx.js';
import { createDaifugoPanel } from '../src/ui/daifugo-panel.js';
import { createMeetPanel } from '../src/ui/meet-panel.js';

function fakeEl() {
  const cls = new Set();
  return {
    innerHTML: '', children: [], dataset: {}, style: { setProperty() {} },
    className: '',
    classList: {
      add: (c) => cls.add(c),
      remove: (c) => cls.delete(c),
      toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)),
      contains: (c) => cls.has(c),
    },
    querySelector: () => null,
    appendChild(c) { this.children.push(c); },
    remove() {},
  };
}

let els;
let realDocument;
let realTimeout;
const el = (id) => (els[id] ??= fakeEl());
beforeEach(() => {
  els = {};
  realDocument = globalThis.document;
  realTimeout = globalThis.setTimeout;
  globalThis.document = {
    getElementById: el, createElement: fakeEl, body: fakeEl(),
  };
  globalThis.setTimeout = () => 0;   // 演出を消す時計は要らない
});
afterEach(() => {
  globalThis.document = realDocument;
  globalThis.setTimeout = realTimeout;
});

// ---- 手番の合図 ----

function boardApp(over = {}) {
  const state = createGame({ seed: 3, playerCount: 4, humanIndex: 0 });
  return { state, HUMAN: 0, screen: 'game', progress: {}, demoRunning: false, isMobile: () => true, ...over };
}

test('手番の合図: 同じ手番では1度だけ、新しい対戦では出し直す', () => {
  const app = boardApp();
  const fx = createBoardFx(app);
  fx.maybeTurnFx();
  fx.maybeTurnFx();
  assert.equal(el('fx').children.length, 1, '同じ手番を二度告げている');
  assert.match(el('fx').children[0].innerHTML, /あなたの番/);
  assert.ok(document.body.classList.contains('myturn'));

  app.state = { ...app.state, setup: { ...app.state.setup, index: 1 }, awaiting: { ...app.state.awaiting, players: [1] } };
  fx.maybeTurnFx();
  assert.equal(el('fx').children.length, 2, '手番が移ったのに告げていない');
  assert.ok(!document.body.classList.contains('myturn'));

  fx.resetTurn();
  fx.maybeTurnFx();
  assert.equal(el('fx').children.length, 3, '新しい対戦で出し直していない');
});

test('手番の合図: 寄り道の画面とデモの再生中は出さない', () => {
  for (const over of [{ screen: 'rules' }, { demoRunning: true }]) {
    els = {};
    createBoardFx(boardApp(over)).maybeTurnFx();
    assert.equal(el('fx').children.length, 0, JSON.stringify(over));
  }
});

// ---- 大富豪の卓 ----

function dfgApp(seat = 0) {
  const table = createTable({ seed: 9, players: [0, 1, 2] });
  const turn = table.players[table.turn];
  const sent = [];
  const app = {
    sent,
    walk: null,
    contest: { kind: 'daifugo', phase: 'running', table: viewFor(table, seat ?? turn), rules: defaultRules(), turnRemain: 30000 },
    sfx: { play() {} },
    mySeat: () => seat ?? turn,
    seatName: (s) => `席${s}`,
    seatIcon: () => '',
    meetSend: (what, extra) => sent.push([what, extra]),
    setWalkExitLabel() {}, setTableExitLabel() {},
  };
  return app;
}

test('大富豪の卓: 札は押すたびに選ぶ/外すが入れ替わる', () => {
  const app = dfgApp();
  const dfg = createDaifugoPanel(app);
  const [a, b] = dfg.table().hand;
  dfg.onAct('dfg-card', String(a));
  dfg.onAct('dfg-card', String(b));
  dfg.onAct('dfg-card', String(a));
  dfg.onAct('dfg-play');
  assert.deepEqual(app.sent, [['play', { cards: [b] }]]);
  // 出したあとは何も選んでいない
  dfg.onAct('dfg-pick');
  assert.deepEqual(app.sent[1], ['pick', { cards: [] }]);
});

test('大富豪の卓: ルールは押したものだけ裏返して送る', () => {
  const app = dfgApp();
  createDaifugoPanel(app).onAct('dfg-rule', 'kakumei');
  const base = defaultRules();
  assert.ok('kakumei' in base, 'ルールの id が変わった');
  assert.deepEqual(app.sent, [['rules', { rules: { ...base, kakumei: !base.kakumei } }]]);
  assert.deepEqual(app.contest.rules, base, '届いた表を書き換えている');
});

test('大富豪の卓: 自分の番だけ「出す」が出て、選ぶと押せる', () => {
  const app = dfgApp(null);   // 手番の席から見る
  const dfg = createDaifugoPanel(app);
  dfg.render();
  assert.ok(el('dfg').classList.contains('on'));
  assert.match(el('dfg-act').innerHTML, /data-act="dfg-play" disabled/);
  dfg.select([dfg.table().hand[0]]);
  assert.doesNotMatch(el('dfg-act').innerHTML, /data-act="dfg-play" disabled/);
  // 決着したら畳む
  app.contest = { ...app.contest, phase: 'result' };
  dfg.render();
  assert.ok(!el('dfg').classList.contains('on'));
});

// ---- 集まりの受付 ----

function meetApp(contest, over = {}) {
  return {
    contest,
    walk: { meet: { title: '釣り大会', hint: '大きい魚' }, isSeated: false },
    localMeet: {}, online: { lobby: null }, atDesk: true,
    meetUnlocked: [], meetCoins: 0,
    mySeat: () => 0, seatName: (s) => `席${s}`, seatIcon: () => '', seatTag: () => '',
    ...over,
  };
}
const idle = (entries) => ({
  kind: 'fishing', phase: 'idle', entries, rank: [], total: 180000, minPlayers: 2, hostSeat: 0, cpuMax: 3, cpuCount: 0,
});
const desk = () => el('walk-contest').innerHTML;

test('集まりの受付: 人数がそろうまで「はじめる」を出さない', () => {
  createMeetPanel(meetApp(idle([0]))).render();
  assert.match(desk(), /あと1人ではじめられます/);
  assert.doesNotMatch(desk(), /meet-start/);
  createMeetPanel(meetApp(idle([0, 1]))).render();
  assert.match(desk(), /meet-start/);
  // エントリーしていない人には出さない
  createMeetPanel(meetApp(idle([1, 2]))).render();
  assert.doesNotMatch(desk(), /meet-start/);
  assert.match(desk(), /data-act="meet-enter"/);
});

test('集まりの受付: 離れたら閉じるが、結果だけは離れていても出す', () => {
  createMeetPanel(meetApp(idle([]), { atDesk: false })).render();
  assert.ok(!el('walk-contest').classList.contains('on'));
  const rank = [{ seat: 0, place: 1, cm: 42, count: 2 }, { seat: 1, place: 1, cm: 42, count: 1 }];
  createMeetPanel(meetApp({ ...idle([0, 1]), phase: 'result', rank }, { atDesk: false, meetCoins: 30 })).render();
  assert.ok(el('walk-contest').classList.contains('on'));
  assert.equal(desk().match(/🥇/g).length, 2, '同率1位が2つ並ばない');
  assert.match(desk(), /\+30/);
  assert.match(el('walk-meet').innerHTML, /同率1位/);
});
