// 盤のどこを光らせるか(src/ui-highlights.js)。
//
// main.js の中にあったあいだ、ここは1行もテストが触っていなかった。
//
// 守りたいのは「**光っているところを押したら、必ず通る**」。
// 光る → 選ぶ(board-click)→ アクションにする(ui-confirm)→ validate を
// 実際の対戦の途中の盤で端から通す。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/state.js';
import { dispatch, validateAction } from '../src/actions.js';
import { chooseAction } from '../src/ai/cpu-player.js';
import { applyBoardClick } from '../src/board-click.js';
import { actionForPending } from '../src/ui-confirm.js';
import { longestRoadLength } from '../src/rules/victory.js';
import { LAYOUT } from '../src/rules/board.js';
import { computeHighlights, honorSigns, longestRoute } from '../src/ui-highlights.js';

const ui0 = (over = {}) => ({
  mode: 'idle', pending: null, pendingVertex: null, pendingEdges: [], pendingPieces: [],
  pendingHexes: [], pendingVertices: [], setupPiece: 'road', roadPiece: 'road',
  knightFrom: null, shipFrom: null, progIndex: null, dialog: null, toast: null,
  highlights: {}, ...over,
});

// 対戦を進めながら、手番の人の盤を配る
function* boards(mode, seed, steps) {
  let s = createGame({ seed, mode, playerCount: 4, humanIndex: -1 });
  for (let i = 0; i < steps && s.phase !== 'ended'; i += 1) {
    const pid = s.awaiting ? s.awaiting.players[0] : s.currentPlayer;
    yield { s, pid };
    s = dispatch(s, chooseAction(s, pid));
  }
}

// 光っている場所を1つずつ押して、出てくるアクションが通るか
function pressAll(s, pid, over) {
  const lit = computeHighlights(s, ui0(over), pid);
  let n = 0;
  for (const [list, kind] of [['vertices', 'vertex'], ['edges', 'edge'], ['hexes', 'hex']]) {
    for (const id of lit[list] ?? []) {
      const ui = ui0({ ...structuredClone(over), highlights: lit });
      applyBoardClick(s, ui, pid, (k, c) => (k === kind && (c ?? []).includes(id) ? id : null));
      const a = actionForPending(s, ui, pid);
      assert.ok(a, `${over.mode}: 光っている ${id} を押しても手にならない`);
      const err = validateAction(s, a);
      assert.equal(err, null, `${over.mode}: 光っている ${id} が通らない (${err})`);
      n += 1;
    }
  }
  return n;
}

const RICH = { wood: 5, brick: 5, sheep: 5, wheat: 5, ore: 5 };
const BUILD = {
  base: ['build-road', 'build-settlement', 'build-city'],
  cak: ['build-road', 'build-settlement', 'build-city', 'build-knight', 'build-wall'],
  sea: ['build-road', 'build-ship', 'build-settlement', 'build-city'],
};
for (const [mode, modes] of Object.entries(BUILD)) {
  test(`ハイライト(${mode}): 光っているところを押せば必ず建つ`, () => {
    const pressed = Object.fromEntries(modes.map((m) => [m, 0]));
    let i = 0;
    for (const { s, pid } of boards(mode, 5, 260)) {
      i += 1;
      if (s.phase !== 'main' || s.awaiting || !s.turnFlags.rolled || i % 5) continue;
      // 見たいのは場所なので、払えないせいで光らない分を除く
      const rich = structuredClone(s);
      Object.assign(rich.players[pid].resources, RICH);
      for (const m of modes) pressed[m] += pressAll(rich, pid, { mode: m });
    }
    for (const m of modes) assert.ok(pressed[m] > 0, `${m} を一度も確かめていない`);
  });
}

test('ハイライト: 初期配置は、開拓地も道も光ったところに置ける', () => {
  const s = createGame({ seed: 3, playerCount: 4, humanIndex: -1 });
  const pid = s.awaiting.players[0];
  const spots = computeHighlights(s, ui0({ mode: 'setup-settlement' }), pid).vertices;
  assert.ok(spots.length > 40);
  for (const v of spots.slice(0, 12)) {
    assert.ok(pressAll(s, pid, { mode: 'setup-road', pendingVertex: v }) >= 2);
  }
});

test('ハイライト: 街道建設は、1本目を選ぶとその先が光り、選んだ道は消える', () => {
  let checked = 0;
  for (const { s, pid } of boards('base', 8, 120)) {
    if (s.phase !== 'main' || s.awaiting) continue;
    const first = computeHighlights(s, ui0({ mode: 'play-road-building' }), pid).edges;
    if (!first.length) continue;
    const next = computeHighlights(s, ui0({
      mode: 'play-road-building', pendingEdges: [first[0]], pendingPieces: ['road'],
    }), pid).edges;
    assert.ok(!next.includes(first[0]), '選んだ道がまだ光っている');
    if (next.some((e) => !first.includes(e))) checked += 1;
  }
  assert.ok(checked > 0, '1本目の先が新しく光る場面が無い');
});

test('ハイライト: 何も選んでいないときは光らない', () => {
  const s = createGame({ seed: 3, playerCount: 4, humanIndex: -1 });
  assert.deepEqual(computeHighlights(s, ui0(), 0), {});
  // 動かす船・騎士を選ぶ前も同じ
  assert.deepEqual(computeHighlights(s, ui0({ mode: 'move-knight' }), 0), {});
  assert.deepEqual(computeHighlights(s, ui0({ mode: 'move-ship-to' }), 0), {});
});

test('最長交易路の光: 持ち主の道と船だけを、つながった順に、記録の本数ぶん光らせる', () => {
  let seen = 0;
  for (const mode of ['base', 'sea', 'cak']) {
    for (const seed of [2, 5]) {
      for (const { s } of boards(mode, seed, 700)) {
        const route = longestRoute(s);
        const { player, length } = s.longestRoad;
        if (player == null) {
          assert.deepEqual(route, [], '持ち主がいないのに光る');
          continue;
        }
        seen += 1;
        assert.equal(route.length, length);
        assert.equal(route.length, longestRoadLength(s, player));
        assert.equal(new Set(route).size, route.length, '同じ辺を2度通っている');
        for (const e of route) assert.equal((s.roads[e] ?? s.ships?.[e])?.player, player);
        for (let i = 1; i < route.length; i += 1) {
          const prev = LAYOUT.edges[route[i - 1]].v;
          assert.ok(LAYOUT.edges[route[i]].v.some((v) => prev.includes(v)), '途中で切れている');
        }
      }
    }
  }
  assert.ok(seen > 50, `最長交易路のある盤が少ない(${seen})`);
});

test('札: 最長交易路は光る道の上、最大騎士力は持ち主の町の上に立ち、記録の数を出す', () => {
  const seen = { road: 0, army: 0 };
  for (const mode of ['base', 'sea', 'cak']) {
    for (const { s } of boards(mode, 3, 900)) {
      const route = longestRoute(s);
      const signs = honorSigns(s, route);
      const road = signs.find((x) => x.kind === 'road');
      const army = signs.find((x) => x.kind === 'army');
      assert.equal(!!road, s.longestRoad.player != null);
      assert.equal(!!army, mode !== 'cak' && s.largestArmy.player != null);
      if (road) {
        seen.road += 1;
        assert.deepEqual([road.player, road.count], [s.longestRoad.player, s.longestRoad.length]);
        assert.ok(route.some((e) => LAYOUT.edges[e].v.includes(road.vertexId)));
      }
      if (army) {
        seen.army += 1;
        assert.deepEqual([army.player, army.count], [s.largestArmy.player, s.largestArmy.count]);
        assert.equal(s.buildings[army.vertexId].player, army.player);
      }
    }
  }
  assert.ok(seen.road > 20 && seen.army > 20, JSON.stringify(seen));
});
