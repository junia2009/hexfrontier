// はじめての対戦の案内(src/lesson.js)。
//
// 案内は「言っていることが本当か」がすべて。押せないボタンを勧めたり、
// 建てられない角を指したりすると、初めての人はそこで止まる。だから
// **案内どおりに打つだけの人**を作って、最後まで通るかを見る。

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { dispatch, validateAction } from '../src/actions.js';
import { chooseAction } from '../src/ai/cpu-player.js';
import { legalRoadEdges, legalSettlementVertices, legalSetupEdges, legalSetupVertices } from '../src/ai/legal-moves.js';
import {
  LESSON, advise, bestSpots, cpuRests, firstNote, isLesson, lessonSigns, nextMove, roadPlan, yieldNote,
} from '../src/lesson.js';
import { controlsHtml, dialogHtml, nextBuildHint } from '../src/render/hud-render.js';
import { LAYOUT, vertexHexesOf } from '../src/rules/board.js';
import { tradeRate } from '../src/rules/trade.js';
import { pointsToWin } from '../src/rules/victory.js';
import { createGame } from '../src/state.js';
import { freshUi } from '../src/ui-sync.js';

const lesson = (seed) => createGame({ ...LESSON, seed, difficulty: 'easy', diceMode: 'balanced' });
function cpuStep(s) {
  const pid = s.awaiting ? s.awaiting.players[0] : s.currentPlayer;
  return dispatch(s, cpuRests(s, pid) ? { type: 'END_TURN', player: pid } : chooseAction(s, pid));
}

// 自分が置く直前まで進める
function toMyPlacement(seed, round = 1) {
  let s = lesson(seed);
  while (!(s.awaiting?.players.includes(0) && s.awaiting.context.round === round)) s = cpuStep(s);
  return s;
}
function toMyTurn(seed, rolled = true) {
  let s = lesson(seed);
  while (!(s.phase === 'main' && s.currentPlayer === 0 && !s.awaiting && s.turnFlags.rolled === rolled)) s = cpuStep(s);
  return s;
}
const hold = (s, res) => {
  s.players[0].resources = { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0, ...res };
  return s;
};

test('はじめての対戦: 5点で決着し、ふつうの対戦の点は変わらない', () => {
  const s = lesson(3);
  assert.equal(pointsToWin(s), 5);
  assert.ok(isLesson(s));
  const plain = createGame({ seed: 3 });
  assert.equal(pointsToWin(plain), 10);
  assert.equal('goal' in plain, false, 'ふつうの対戦の state に余計な項目が付いた');
  assert.equal(isLesson(plain), false);
});

test('配置: 置ける角を3つ、となり合わずに、わけを添えて勧める', () => {
  for (let seed = 1; seed <= 12; seed++) {
    for (const round of [1, 2]) {
      const s = toMyPlacement(seed, round);
      const legal = legalSetupVertices(s, 0);
      const spots = bestSpots(s, 0, legal);
      assert.equal(spots.length, 3);
      for (const a of spots) {
        assert.ok(legal.includes(a.vertexId));
        assert.ok(a.label && a.why);
        for (const b of spots) assert.equal(LAYOUT.vertexAdj[a.vertexId].includes(b.vertexId), false);
      }
    }
  }
});

test('配置: 出やすい数字の角を、出にくい角より上に勧める', () => {
  const s = toMyPlacement(2);
  for (const id of s.board.hexIds) if (s.board.hexes[id].token) s.board.hexes[id].token = 12;
  const hex = s.board.hexIds.find((id) => s.board.hexes[id].token);
  s.board.hexes[hex].token = 6;
  const [top] = bestSpots(s, 0, legalSetupVertices(s, 0));
  assert.match(top.label, /6/);
  assert.match(top.why, /6はよく出る/);
});

test('道: 行き先は、着いたら本当に開拓地を置ける角', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const s = toMyPlacement(seed);
    const [{ vertexId }] = bestSpots(s, 0, legalSetupVertices(s, 0));
    const plan = roadPlan(s, 0, legalSetupEdges(s, vertexId, 'road'), vertexId);
    assert.ok(plan, `種${seed}: 行き先が無い`);
    assert.ok(plan.steps >= 2, '町のすぐ隣を指している');
    assert.equal(LAYOUT.vertexAdj[vertexId].includes(plan.vertexId), false);
    // 次の町の札を盤に出す
    const ui = { ...freshUi(), mode: 'setup-road', pendingVertex: vertexId, highlights: { edges: legalSetupEdges(s, vertexId, 'road') } };
    assert.deepEqual(lessonSigns(s, ui, 0, advise(s, ui, 0)), [{ kind: 'tip', player: 0, count: 0, vertexId: plan.vertexId }]);
  }
});

test('出目: 入った資源・盗賊・となりに町が無い・7 を言い分ける', () => {
  const s = toMyTurn(4);
  const [vid] = Object.entries(s.buildings).find(([, b]) => b.player === 0);
  const hex = vertexHexesOf(s.board, vid).find((h) => s.board.hexes[h].token);
  for (const id of s.board.hexIds) if (id !== hex && s.board.hexes[id].token) s.board.hexes[id].token = 11;
  s.board.hexes[hex].token = 5;
  s.board.robber = null;
  s.dice = [2, 3];
  assert.match(yieldNote(s, 0), /出目は5。.*\+1/);
  s.buildings[vid].type = 'city';
  assert.match(yieldNote(s, 0), /\+2/);
  s.board.robber = hex;
  assert.match(yieldNote(s, 0), /盗賊/);
  s.dice = [1, 1];
  assert.match(yieldNote(s, 0), /もらえません/);
  s.dice = [3, 4];
  assert.match(yieldNote(s, 0), /7/);
});

test('次の一手: 建てられる場所が無いのに開拓地を勧めない', () => {
  let checked = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const s = hold(toMyTurn(seed), { wood: 1, brick: 1, sheep: 1, wheat: 1 });
    const spots = legalSettlementVertices(s, 0).length > 0;
    if (!spots) checked += 1;
    assert.equal(nextMove(s, 0).act, spots ? 'mode:settlement' : 'mode:road');
    // ふつうの対戦の案内文も同じ
    assert.equal(/開拓地/.test(nextBuildHint(s)), spots);
  }
  assert.ok(checked > 0, '置ける場所が無い場面を1つも見ていない');
});

test('次の一手: 余りがあれば銀行、無ければ手番を終える', () => {
  const s = toMyTurn(5);
  const port = tradeRate(s, 0, 'sheep');
  hold(s, { wood: 1, sheep: port + 1, wheat: 1 });
  assert.equal(nextMove(s, 0).act, 'trade-open');
  hold(s, {});
  assert.equal(nextMove(s, 0).act, 'end-turn');
});

test('一言: 同じ手番のあいだは残り、次からは出ない', () => {
  const s = toMyTurn(6);
  hold(s, { wood: 9 });
  const seen = {};
  const first = firstNote(s, 0, seen);
  assert.ok(first);
  assert.equal(firstNote(s, 0, seen), first);
  const later = { ...s, turn: s.turn + 3 };
  assert.notEqual(firstNote(later, 0, seen), first);
});

test('費用の丸: 持っているぶんは塗り、足りないぶんは輪', () => {
  const s = hold(toMyTurn(7), { wood: 1 });
  const road = controlsHtml(s, true).match(/data-act="mode:road".*?<\/button>/s)[0];
  assert.match(road, /<i class="wood"><\/i><i class="brick no"><\/i>/);
  const city = controlsHtml(hold(s, { ore: 2 }), true).match(/data-act="mode:city".*?<\/button>/s)[0];
  assert.equal((city.match(/class="ore"/g) ?? []).length, 2);
  assert.equal((city.match(/class="ore no"/g) ?? []).length, 1);
});

test('決着: 戦績ではなく、次の対戦へ誘う', () => {
  const s = { ...toMyTurn(8), phase: 'ended', winner: 0 };
  const html = dialogHtml(s, { ...freshUi(), dialog: { type: 'winner' } });
  assert.match(html, /data-act="goto-select"/);
  assert.match(html, /data-act="lesson-start"/);
  assert.doesNotMatch(html, /goto-records|new-game/);
});

// 案内どおりに打つだけの人。勧められたボタンが押せなければ落とす
function follow(s) {
  const ui = freshUi();
  if (s.awaiting?.type === 'setupPlacement') {
    const { vertexId } = advise(s, { ...ui, mode: 'setup-settlement' }, 0).spots[0];
    const edges = legalSetupEdges(s, vertexId, 'road');
    return { type: 'PLACE_INITIAL', player: 0, vertexId, edgeId: roadPlan(s, 0, edges, vertexId)?.edgeId ?? edges[0] };
  }
  if (s.awaiting) return chooseAction(s, 0);
  const a = advise(s, ui, 0);
  const button = controlsHtml(s, true).match(new RegExp(`data-act="${a.act}"[^>]*>`))?.[0];
  assert.ok(button && !/disabled/.test(button), `勧めたボタンが押せない: ${a.act}`);
  switch (a.act) {
    case 'roll': return { type: 'ROLL_DICE', player: 0 };
    case 'mode:settlement':
      return { type: 'BUILD_SETTLEMENT', player: 0, vertexId: bestSpots(s, 0, legalSettlementVertices(s, 0))[0].vertexId };
    case 'mode:city':
      return { type: 'BUILD_CITY', player: 0, vertexId: Object.keys(s.buildings).find((v) => s.buildings[v].player === 0 && s.buildings[v].type === 'settlement') };
    case 'mode:road': {
      const edges = legalRoadEdges(s, 0);
      return { type: 'BUILD_ROAD', player: 0, edgeId: roadPlan(s, 0, edges)?.edgeId ?? edges[0] };
    }
    case 'buy-dev': return { type: 'BUY_DEV_CARD', player: 0 };
    case 'trade-open': {
      // 言っているとおりの交換ができるか
      const jp = { 木材: 'wood', レンガ: 'brick', 羊毛: 'sheep', 小麦: 'wheat', 鉱石: 'ore' };
      const m = a.text.match(/余っている(\D+)(\d)枚を(\D+)1枚/);
      return { type: 'TRADE_BANK', player: 0, give: jp[m[1]], receive: jp[m[3]] };
    }
    default: return { type: 'END_TURN', player: 0 };
  }
}

test('通し: 案内どおりに打つだけで、必ず決着まで進み、よく勝てる', () => {
  let wins = 0;
  const games = 40;
  for (let seed = 1; seed <= games; seed++) {
    let s = lesson(seed);
    for (let i = 0; i < 3000 && s.phase !== 'ended'; i++) {
      const mine = s.awaiting ? s.awaiting.players[0] === 0 : s.currentPlayer === 0;
      if (!mine) { s = cpuStep(s); continue; }
      const act = follow(s);
      assert.equal(validateAction(s, act), null, `種${seed}: ${JSON.stringify(act)}`);
      s = dispatch(s, act);
    }
    assert.equal(s.phase, 'ended', `種${seed}: 終わらない`);
    if (s.winner === 0) wins += 1;
  }
  assert.ok(wins >= games * 0.6, `案内どおりに打っても勝てない: ${wins}/${games}`);
});
