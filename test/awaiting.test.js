// 割り込みへの返事(盗賊を動かす・捨てる・選ぶ …)は、待たれているときにしか出せない。
//
// 画面からは出せない手でも、オンラインでは相手のクライアントが何を送ってくるか
// 分からない。サーバーは validateAction だけを頼りに通すので、ここが砦になる。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/state.js';
import { dispatch, validateAction } from '../src/actions.js';
import { chooseAction } from '../src/ai/cpu-player.js';
import { stealableTargets } from '../src/rules/robber.js';

// 初期配置を終えて、誰の返事も待っていない盤
function mainPhase(mode = 'base') {
  let s = createGame({ seed: 11, humanIndex: -1, mode });
  while (s.phase === 'setup') s = dispatch(s, chooseAction(s, s.awaiting.players[0]));
  assert.equal(s.awaiting, null);
  return s;
}

test('盗賊: 7も騎士も出していないのに動かせない', () => {
  const s = mainPhase();
  for (const p of s.players) p.resources.ore += 2;
  const hexId = s.board.hexIds.find(
    (h) => h !== s.board.robber && stealableTargets(s, h, 0).length > 0,
  );
  const [targetPlayer] = stealableTargets(s, hexId, 0);
  const act = { type: 'MOVE_ROBBER', player: 0, hexId, targetPlayer };
  assert.match(validateAction(s, act), /選ぶ場面ではありません/);
  // 待たれているときは同じ手が通る(中身のせいで弾いているのではない)
  s.awaiting = { type: 'moveRobber', players: [0], context: { cause: 'seven' } };
  assert.equal(validateAction(s, act), null);
});

test('返事の手は、待たれていなければ理由つきで断る(例外で落ちない)', () => {
  const s = mainPhase('cak');
  const types = [
    'PLACE_INITIAL', 'DISCARD', 'MOVE_ROBBER', 'RAZE_CITY', 'PICK_DEFENDER_DECK',
    'DISCARD_PROGRESS', 'GIVE_WEDDING', 'GIVE_HARBOR', 'PICK_DESERTER', 'PLACE_DESERTER',
    'PLACE_DISPLACED_KNIGHT', 'RESPOND_TRADE', 'CHOOSE_TRADE', 'PICK_AQUEDUCT',
    'PICK_GOLD', 'PICK_MERCHANT', 'PICK_SPY',
  ];
  for (const type of types) {
    assert.match(
      String(validateAction(s, { type, player: 0, resource: 'ore', track: 'trade' })),
      /選ぶ場面ではありません/, type,
    );
  }
});

test('捨て札: 半端な枚数では捨てられない', () => {
  const s = mainPhase();
  Object.assign(s.players[0].resources, { wood: 4, brick: 4 });
  s.awaiting = { type: 'discard', players: [0], context: { required: { 0: 4 }, cause: 'seven' } };
  const act = (resources) => validateAction(s, { type: 'DISCARD', player: 0, resources });
  assert.equal(act({ wood: 2, brick: 2 }), null);
  assert.match(act({ wood: 2.5, brick: 1.5 }), /不正な枚数/);
});
