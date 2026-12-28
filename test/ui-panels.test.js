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
import { createFishingPanel } from '../src/ui/fishing-panel.js';
import { createArcheryPanel } from '../src/ui/archery-panel.js';
import { createAdminPanel } from '../src/ui/admin-panel.js';
import { createOnlinePanel } from '../src/ui/online-panel.js';
import { FISH_BY_ID } from '../src/minigame/fish.js';
import { emptyProgress } from '../src/progress.js';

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

// ---- 釣り ----

function islandApp(over = {}) {
  const notes = [];
  const sounds = [];
  const app = {
    notes, sounds,
    state: createGame({ seed: 3, playerCount: 4, humanIndex: -1 }),
    screen: 'walk', contest: null, walkBookOpen: false, myLook: 1,
    online: { kind: 'game', lobby: null, status: 'online', error: null, busy: false },
    net: null, HUMAN: 0,
    sfx: { play: (n) => sounds.push(n) },
    jumpEl: () => el('walk-jump'),
    walkNote: (t) => notes.push(t),
    mySeat: () => 0, noteQuestsDone() {}, isOnline: () => false, isHost: () => false,
    saved: 0,
    setProgress(p) { app.progress = p; app.saved += 1; },
    ...over,
  };
  for (const k of ['setWalkExitLabel', 'setWalkEmotes', 'setWalkLooks', 'setWalkBag', 'updateStoreButton',
    'renderBag', 'applyNightGlow', 'endAim', 'applyGear', 'applyOwned', 'syncDecor', 'refresh', 'meetSend']) app[k] ??= () => {};
  return app;
}

test('釣り: 釣れたら図鑑に残して保存し、大会中だけ記録を申告する', () => {
  for (const [contest, expected] of [
    [null, 0],
    [{ kind: 'fishing', phase: 'running', entries: [0] }, 1],
    [{ kind: 'fishing', phase: 'running', entries: [1] }, 0],   // 見ているだけの人
    [{ kind: 'raid', phase: 'running', entries: [0] }, 0],
  ]) {
    const sent = [];
    const app = islandApp({
      progress: emptyProgress(), contest, meetSend: (...a) => sent.push(a),
      walk: { fishing: { phase: 'landed', fish: FISH_BY_ID.aji, cm: 20 } },
    });
    createFishingPanel(app).onEvent('landed');
    assert.equal(app.saved, 1, '釣果を保存していない');
    assert.match(el('fish-result').innerHTML, /20 cm/);
    assert.equal(sent.length, expected, `申告の数が違う: ${JSON.stringify(contest)}`);
    if (expected) assert.deepEqual(sent[0], ['land', { cm: 20 }]);
  }
});

test('釣り: ボタン1つで、段階ごとに役目が変わる', () => {
  const calls = [];
  const app = islandApp({
    walk: {
      fishing: null,
      startFishing: () => { calls.push('cast'); return true; },
      hookFish: () => { calls.push('hook'); return true; },
      setReeling: (v) => calls.push(`reel:${v}`),
      recast: () => { calls.push('recast'); return true; },
    },
  });
  const f = createFishingPanel(app);
  f.press();
  for (const phase of ['wait', 'bite', 'fight', 'landed']) { app.walk.fishing = { phase }; f.press(); }
  f.release();
  assert.deepEqual(calls, ['cast', 'hook', 'hook', 'reel:true', 'recast', 'reel:false']);
  // 図鑑を開いている間は効かない
  app.walkBookOpen = true;
  f.press();
  assert.equal(calls.length, 6);
});

// ---- 弓 ----

test('弓: 1回ぶんは1度だけ記録し、大会で力尽きたら構え直せない', () => {
  const sent = [];
  const raid = { score: 5, wave: 2, shots: 8, hits: 5, lives: 0 };
  const seeds = [];
  const walk = {
    isAiming: false, atPost: true, raid,
    startArchery(seed) { seeds.push(seed); this.isAiming = true; return true; },
    stopArchery() { this.isAiming = false; },
  };
  const contest = { kind: 'raid', phase: 'running', entries: [0], seed: 77 };
  const app = islandApp({ progress: emptyProgress(), walk, contest, meetSend: (...a) => sent.push(a) });
  el('aim-fx'); el('aim-marks').replaceChildren = () => {}; el('aim-fx').replaceChildren = () => {};
  el('walk-jump').style.removeProperty = () => {};
  document.querySelector = () => null;
  const bow = createArcheryPanel(app);
  bow.syncContest(contest);
  assert.deepEqual(seeds, [77], '大会の種で撃っていない');
  bow.onRaidEvent({ type: 'over' });
  assert.deepEqual(sent.at(-1), ['report', { score: 5, wave: 2, over: true }]);
  bow.stop();
  assert.equal(app.saved, 1, '同じ回を二重に数えている');
  bow.press();
  assert.equal(seeds.length, 1, '力尽きた回をもう一度撃てている');
  // 島を出れば、次はひとりで撃てる
  bow.reset();
  app.contest = null;
  bow.press();
  assert.equal(seeds.length, 2);
});

// ---- 管理者の隠し口 ----

test('管理者の隠し口: 手放すのは2回押してから', () => {
  const app = islandApp({ progress: emptyProgress() });
  const admin = createAdminPanel(app);
  admin.onAct('admin-all');
  const owned = JSON.stringify(app.progress);
  admin.onAct('admin-drop');
  assert.equal(JSON.stringify(app.progress), owned, '1回で手放した');
  assert.match(el('admin-body').innerHTML, /本当に手放す/);
  admin.onAct('admin-drop');
  assert.notEqual(JSON.stringify(app.progress), owned);
  assert.equal(admin.onAct('unknown'), false);
});

// ---- オンライン ----

test('オンライン: 「対戦開始」はホストにだけ出る', () => {
  const lobby = {
    code: 'ABCD', hostSeat: 0,
    settings: { mode: 'base', difficulty: 'normal', cpuFill: true, diceMode: 'random' },
    seats: [{ seat: 0, name: 'A', occupied: true, online: true }, { seat: 1, name: 'B', occupied: true, online: true }],
  };
  for (const host of [true, false]) {
    const app = islandApp({ screen: 'online', isHost: () => host, net: { seat: host ? 0 : 1 } });
    app.online.lobby = lobby;
    createOnlinePanel(app).render();
    assert.equal(/data-act="net-start"/.test(el('online-panel').innerHTML), host);
    assert.match(el('online-panel').innerHTML, /接続済み/);
  }
});
