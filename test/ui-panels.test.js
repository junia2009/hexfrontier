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
import { createMenuPanels } from '../src/ui/menu-panels.js';
import { createOnlinePanel } from '../src/ui/online-panel.js';
import { createIslandPanels } from '../src/ui/island-panels.js';
import { createIslandMeet } from '../src/ui/island-meet.js';
import { createCardPlay } from '../src/ui/card-play.js';
import { createSkin } from '../src/ui/skin.js';
import { ITEM_BY_ID } from '../src/shop.js';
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
  assert.deepEqual(app.sent[1], ['pick', { cards: [], ranks: [] }]);
});

test('大富豪の卓: ルールは押したものだけ裏返して送る', () => {
  const app = dfgApp();
  createDaifugoPanel(app).onAct('dfg-rule', 'kakumei');
  const base = defaultRules();
  assert.ok('kakumei' in base, 'ルールの id が変わった');
  assert.deepEqual(app.sent, [['rules', { rules: { ...base, kakumei: !base.kakumei } }]]);
  assert.deepEqual(app.contest.rules, base, '届いた表を書き換えている');
});

test('大富豪の卓: 値から選ぶルールは、押した値を送る。初期化で既定に戻す', () => {
  const app = dfgApp();
  const dfg = createDaifugoPanel(app);
  dfg.onAct('dfg-rule', 'joker=1');
  assert.equal(app.sent[0][1].rules.joker, 1);
  dfg.onAct('dfg-rules-reset');
  assert.deepEqual(app.sent[1], ['rules', { rules: defaultRules() }]);
});

test('大富豪の卓: 12ボンバーは数字を選ぶと送れる', () => {
  const app = dfgApp(0);
  app.contest.table.awaiting = { type: 'bomb', player: 0, count: 1 };
  const dfg = createDaifugoPanel(app);
  dfg.render();
  assert.match(el('dfg-act').innerHTML, /data-act="dfg-pick" disabled/);
  dfg.onAct('dfg-rank', '3');
  dfg.onAct('dfg-rank', '5');   // 1つしか選べないので入れ替わる
  assert.doesNotMatch(el('dfg-act').innerHTML, /data-act="dfg-pick" disabled/);
  dfg.onAct('dfg-pick');
  assert.deepEqual(app.sent[0], ['pick', { cards: [], ranks: [5] }]);
});

test('大富豪の卓: 起きた技を卓の上に出す。着席したときの古いぶんは出さない', () => {
  const app = dfgApp(0);
  app.walk = { setTableField() {}, setTableTurn() {}, setTableHands() {}, setTableActs() {} };
  const t = app.contest.table;
  t.log = [{ t: 'clear', by: 1, cut: 'kiri8' }];
  const dfg = createDaifugoPanel(app);
  dfg.render();
  assert.doesNotMatch(el('dfg-pop').innerHTML ?? '', /8切り/);
  const more = [{ t: 'bomb', by: 2, ranks: [3, 9], n: 5 }, { t: 'clear', by: 1, cut: 'kyukyu' }];
  app.contest.table = { ...t, log: [...t.log, ...more] };
  dfg.render();
  assert.match(el('dfg-pop').innerHTML, /12ボンバー.*席2: 6・Q が消えた\(5枚\).*救急車/);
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

// ---- 対戦を始める画面 ----

test('島えらび: 相手や出目は1行で見せ、「変える」で開く', () => {
  const app = islandApp({
    screen: 'select', progress: emptyProgress(),
    settings: { mode: 'fish', cpuCount: 2, difficulty: 'hard', diceMode: 'balanced', seed: '', bgm: true, sfx: true },
  });
  const menu = createMenuPanels(app);
  app.refresh = () => menu.renderAll();
  document.querySelector = () => null;
  menu.renderAll();
  const html = () => el('select-panel').innerHTML;
  assert.match(html(), /相手2人・強い・出目はバランス</);
  assert.match(html(), /data-act="start-game"/);
  assert.doesNotMatch(html(), /set-diff|seed-input/);
  menu.onAct('setup-more');
  assert.match(html(), /set-diff:easy/);
  assert.match(html(), /id="seed-input"/);
  app.settings.seed = '42';
  menu.onAct('setup-more');
  assert.match(html(), /シード指定/, '閉じるとシードを入れたことが分からない');
});

// ---- オンライン ----

test('オンライン: 「対戦開始」はホストにだけ出る', () => {
  const lobby = {
    code: 'ABCD', hostSeat: 0,
    settings: { mode: 'base', difficulty: 'normal', cpuFill: true, diceMode: 'random' },
    seats: [{ seat: 0, name: 'A', occupied: true, online: true }, { seat: 1, name: 'B', occupied: true, online: true }],
  };
  for (const host of [true, false]) {
    const app = islandApp({ screen: 'online', isHost: () => host, net: { seat: host ? 0 : 1 }, session: { isWatching: () => false } });
    app.online.lobby = lobby;
    createOnlinePanel(app).render();
    assert.equal(/data-act="net-start"/.test(el('online-panel').innerHTML), host);
    assert.match(el('online-panel').innerHTML, /接続済み/);
  }
});

test('オンライン: 観戦の待機画面では、設定も開始も押せない', () => {
  const app = islandApp({
    screen: 'online', isHost: () => false, net: { seat: -1 }, session: { isWatching: () => true },
  });
  app.online.lobby = {
    code: 'ABCD', hostSeat: 0, watchers: ['W'],
    settings: { mode: 'base', difficulty: 'normal', cpuFill: true, diceMode: 'random' },
    seats: [{ seat: 0, name: 'A', occupied: true, online: true }],
  };
  createOnlinePanel(app).render();
  const html = el('online-panel').innerHTML;
  assert.match(html, /観戦の待機中/);
  assert.match(html, /観戦 1人: W/);
  assert.doesNotMatch(html, /net-start|あなた/);
  for (const m of html.matchAll(/<button[^>]*data-act="net-(mode|fill|diff|dice)[^>]*>/g)) assert.match(m[0], /disabled/);
});

// ---- 島のパネル ----

function panelsApp(over = {}) {
  document.querySelector = () => null;
  const paused = [];
  const app = islandApp({
    progress: { ...emptyProgress(), coins: 5000 },
    walk: { isFishing: false, spots: [], mode: 'base', setPaused: (v) => paused.push(v) },
    settings: { mode: 'base' }, mapOn: false, skyTime: 'island', walkStickHide() {},
    paused, ...over,
  });
  return app;
}
const shown = () => ['shop', 'bag', 'quests', 'book', 'guide', 'emotes', 'looks']
  .filter((n) => el(`walk-${n}`).classList.contains('on'));

test('島のパネル: 開くと島が止まり、閉じると動く', () => {
  const app = panelsApp();
  const p = createIslandPanels(app);
  for (const name of ['shop', 'bag', 'quests', 'book', 'guide']) {
    app.paused.length = 0;
    assert.equal(p.onAct(`walk-${name}`), true);
    assert.deepEqual(shown(), [name]);
    assert.equal(app.paused.at(-1), true, `${name} を開いても島が動いている`);
    p.onAct(`walk-${name}-close`);
    assert.deepEqual(shown(), []);
    assert.equal(app.paused.at(-1), false, `${name} を閉じても島が止まったまま`);
  }
});

test('島のパネル: 図鑑の上にあそびかたを開くと入れ替わり、島は止まったまま', () => {
  const app = panelsApp();
  const p = createIslandPanels(app);
  p.onAct('walk-book');
  p.onAct('walk-guide');
  assert.deepEqual(shown(), ['guide']);
  assert.equal(p.bookOpen, false);
  assert.equal(app.paused.at(-1), true);
});

test('島のパネル: 「もどる」は開いているものから1つずつ閉じる', () => {
  const p = createIslandPanels(panelsApp());
  assert.equal(p.closeTop(), false, '何も開いていないのに閉じたと言っている');
  p.onAct('walk-emote');
  p.onAct('walk-look');
  assert.deepEqual(shown(), ['looks'], '一覧が2つ重なっている');
  assert.equal(p.closeTop(), true);
  assert.deepEqual(shown(), []);
  p.onAct('walk-book');
  assert.equal(p.closeTop(), true);
  assert.equal(p.closeTop(), false);
});

test('島のパネル: 屋台を離れたら店が閉じる。掲示板は閉じない', () => {
  const p = createIslandPanels(panelsApp());
  p.onAct('walk-shop');
  p.onShopNear(false);
  assert.deepEqual(shown(), []);
  p.onAct('walk-quests');
  p.onShopNear(false);
  assert.deepEqual(shown(), ['quests']);
  p.onBoardNear(false);
  assert.deepEqual(shown(), []);
});

test('島のパネル: 島を出るときは、どれが開いていても全部閉じる', () => {
  for (const name of ['shop', 'bag', 'quests', 'book', 'guide', 'emote', 'look']) {
    const p = createIslandPanels(panelsApp());
    p.onAct(`walk-${name}`);
    assert.equal(shown().length, 1);
    p.closeAll();
    assert.deepEqual(shown(), [], `${name} が開いたまま残っている`);
  }
});

test('島の店: 買うと銀貨が減って保存され、足りなければ何も変わらない', () => {
  let applied = 0;
  const app = panelsApp({ applyOwned: () => { applied += 1; } });
  const p = createIslandPanels(app);
  const { price } = ITEM_BY_ID.deepRod;
  p.onAct('shop-buy', 'deepRod');
  assert.equal(app.progress.coins, 5000 - price);
  assert.equal(app.progress.owned.deepRod, true);
  assert.deepEqual([app.saved, applied], [1, 1]);
  app.progress = { ...emptyProgress(), coins: 0 };
  p.onAct('shop-buy', 'deepRod');
  assert.deepEqual([app.saved, applied], [1, 1], '買えていないのに保存している');
});

// ---- 島の集まり ----

function islandMeetApp(over = {}) {
  const calls = [];
  const app = islandApp({
    calls, progress: emptyProgress(), online: { lobby: null },
    walk: {
      setContestFishing: (v) => calls.push(['fishing', v]), setDragon() {},
      putWalkers() {}, setWalkerNames: (r) => calls.push(['names', r.length]),
      setLogRoll() {}, clearLogRoll() {}, onLogs: false,
      standOnLogs: (i, n) => calls.push(['logs', i, n]),
    },
    dfg: { syncTable() {}, renderRules() {}, render() {} },
    noteQuestsDone: (...a) => calls.push(['quests', a[2]]),
    ...over,
  });
  for (const k of ['applySkyTime', 'updateCastButton', 'syncRaidContest', 'renderMeetPanel', 'syncMusic']) app[k] = () => {};
  return app;
}

test('集まり: ひとりでも受付から始められ、席は0', () => {
  const app = islandMeetApp();
  const m = createIslandMeet(app);
  assert.equal(m.mySeat(), null);
  m.openLocal({ name: 'わたし', look: 1 });
  assert.equal(m.mySeat(), 0);
  assert.equal(m.seatName(0), 'わたし');
  m.onAct('meet-cpu', '2');
  m.onAct('meet-enter');
  assert.equal(m.contest.cpus.length, 2);
  assert.match(m.seatTag(m.contest.cpus[0].seat), /CPU/);
  assert.equal(m.seatTag(0), '');
  assert.ok(m.contest.entries.includes(0));
  m.stopLocal();
  m.reset();
  assert.equal(m.contest, null);
  assert.equal(m.mySeat(), null);
});

test('集まり: 部屋にいるときは、操作をサーバーへ送る', () => {
  const sent = [];
  const app = islandMeetApp({ net: { seat: 2, contest: (...a) => sent.push(a) } });
  const m = createIslandMeet(app);
  m.openLocal(null);
  m.onAct('meet-enter');
  assert.equal(m.mySeat(), 2);
  assert.equal(sent[0][0], 'enter');
});

test('集まり: 結果は1回ぶん1度だけ数え、見ていただけの回は数えない', () => {
  const app = islandMeetApp({ net: { seat: 0, code: 'ABCD' } });
  const m = createIslandMeet(app);
  const c = {
    kind: 'raid', phase: 'result', round: 1, entries: [0, 1],
    rank: [{ seat: 0, score: 9 }, { seat: 1, score: 2 }],
  };
  m.apply(c);
  m.apply({ ...c });
  assert.equal(app.saved, 1);
  assert.ok(m.coins > 0, '銀貨が出ていない');
  m.apply({ ...c, round: 2, entries: [1], rank: [{ seat: 1, score: 2 }] });
  assert.equal(app.saved, 1, '見ていただけの回を数えている');
  assert.equal(m.coins, 0, '前の回の銀貨が残っている');
});

test('丸太乗り: 1回に乗るのも、落ちたと言うのも1度だけ', () => {
  const sent = [];
  const app = islandMeetApp({ net: { seat: 1, contest: (...a) => sent.push(a[0]) } });
  const m = createIslandMeet(app);
  const c = {
    kind: 'logroll', phase: 'running', round: 1, seed: 5, anchor: { x: 0, z: 0 },
    total: 60, remain: 60, entries: [3, 1], shore: null,
  };
  m.apply(c);
  m.apply({ ...c, remain: 59 });
  assert.deepEqual(app.calls.filter((x) => x[0] === 'logs'), [['logs', 0, 2]]);
  assert.equal(m.live, true);
  m.noteLogFall();
  m.noteLogFall();
  assert.deepEqual(sent, ['fell']);
});

// ---- カードを使い始める ----

test('カード: すぐ使えるものは手を出し、選ぶものは選択モードかダイアログへ', () => {
  const acts = [];
  const app = boardApp({ ui: {}, doAction: (a) => acts.push(a), refresh() {} });
  const cards = createCardPlay(app);
  cards.startDev('knight');
  assert.deepEqual(acts, [{ type: 'PLAY_DEV_CARD', player: 0, card: 'knight' }]);
  cards.startDev('yearOfPlenty');
  assert.equal(app.ui.dialog.type, 'yop');
  // 駒が1つも無い盤では、道を置ける場所が無い。札は減らさず理由を出す
  app.ui = {};
  cards.startDev('roadBuilding');
  assert.match(app.ui.toast, /置ける場所がありません/);
  assert.equal(app.ui.mode, undefined);
  assert.equal(acts.length, 1);
});

// ---- 買った見た目 ----

test('空の時刻: 砂時計を持っていて、大会に出ていないときだけ変えられる', () => {
  const store = {};
  const realStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; },
  };
  try {
    const app = islandApp({ progress: emptyProgress(), renderer3d: {}, walk: {}, contestLive: false });
    const skin = createSkin(app);
    const before = skin.skyTime;
    skin.setSkyTime('night');
    assert.equal(skin.skyTime, before, '砂時計なしで変わっている');
    app.progress = { ...emptyProgress(), owned: { skyGlass: true } };
    skin.setSkyTime('night');
    assert.equal(skin.skyTime, 'night');
    assert.notEqual(app.renderer3d.skyPhaseOverride, null);
    app.contestLive = true;
    skin.applySkyTime();
    assert.equal(app.renderer3d.skyPhaseOverride, null, '大会中も夜を選べている');
  } finally { globalThis.localStorage = realStorage; }
});
