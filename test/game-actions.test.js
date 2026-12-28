// 対戦の画面のボタン(src/ui/game-actions.js)。
//
// ボタンを出したダイアログと、押したときに開いているダイアログは、
// ずれることがある(オンラインで相手の手が先に届いた、など)。
// ずれても落ちず、別のダイアログの中身で手を出さないことを確かめる。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGameActions } from '../src/ui/game-actions.js';
import { freshUi } from '../src/ui-sync.js';

function setup(dialog) {
  const sent = [];
  const app = {
    ui: { ...freshUi(), dialog }, HUMAN: 0, refresh() {},
    doAction: (a) => { sent.push(a); return true; },
  };
  return { app, sent, onAct: createGameActions(app).onAct };
}

test('交易: 枚数の足し引きは0枚で消え、提案に両側の中身が乗る', () => {
  const { app, sent, onAct } = setup({
    type: 'trade', tab: 'players', give: null, receive: null, pgive: {}, precv: {},
  });
  onAct('ptg-add', 'wood'); onAct('ptg-add', 'wood'); onAct('ptg-sub', 'wood');
  onAct('ptr-add', 'ore'); onAct('ptr-add', 'brick'); onAct('ptr-sub', 'brick');
  assert.deepEqual(app.ui.dialog.precv, { ore: 1 });
  onAct('pt-offer');
  assert.deepEqual(sent, [{ type: 'OFFER_TRADE', player: 0, give: { wood: 1 }, receive: { ore: 1 } }]);
});

test('交易: 出す札ともらう札が同じになったら、もらう札を選び直させる', () => {
  const { app, sent, onAct } = setup({
    type: 'trade', tab: 'bank', give: 'wood', receive: 'ore', pgive: {}, precv: {},
  });
  onAct('trade-give', 'ore');
  assert.equal(app.ui.dialog.receive, null);
  onAct('trade-confirm');
  assert.deepEqual(sent, [], '揃っていないうちは送らない');
  onAct('trade-receive', 'wood');
  onAct('trade-confirm');
  assert.deepEqual(sent, [{ type: 'TRADE_BANK', player: 0, give: 'ore', receive: 'wood' }]);
});

test('捨て札: + と − で数えた枚数がそのまま送られる', () => {
  const { sent, onAct } = setup({ type: 'discard', counts: { wood: 0, ore: 0 } });
  onAct('discard-plus', 'wood'); onAct('discard-plus', 'ore'); onAct('discard-minus', 'ore');
  onAct('discard-confirm');
  assert.deepEqual(sent, [{ type: 'DISCARD', player: 0, resources: { wood: 1, ore: 0 } }]);
});

test('進歩カード: 開いているダイアログの札を、選んだ対象に使う', () => {
  for (const [type, act, arg, params] of [
    ['prog-commodity', 'pc', 'cloth', { commodity: 'cloth' }],
    ['prog-resource', 'pres', 'ore', { resource: 'ore' }],
    ['prog-cardkey', 'pkey', 'coin', { key: 'coin' }],
    ['prog-player', 'pplayer', '2', { target: 2 }],
  ]) {
    const { sent, onAct } = setup({ type, index: 3 });
    onAct(act, arg);
    assert.deepEqual(sent, [{ type: 'PLAY_PROGRESS_CARD', player: 0, index: 3, params }]);
  }
});

test('ダイアログが閉じている・別のものに替わっているときは、何も送らない', () => {
  const acts = [
    ['trade-tab', 'bank'], ['ptg-add', 'wood'], ['ptg-sub', 'wood'], ['ptr-add', 'ore'],
    ['ptr-sub', 'ore'], ['pt-offer'], ['trade-give', 'wood'], ['trade-receive', 'ore'],
    ['trade-confirm'], ['discard-plus', 'wood'], ['discard-minus', 'wood'], ['discard-confirm'],
    ['wed-plus', 'wood'], ['wed-minus', 'wood'], ['wed-confirm'], ['mer-plus', 'wood'],
    ['mer-minus', 'wood'], ['mer-confirm'], ['steal', '1'], ['yop', 'wood'], ['yop-confirm'],
    ['pc', 'cloth'], ['pres', 'ore'], ['pkey', 'ore'], ['pplayer', '1'],
    ['pdice-r', '1'], ['pdice-y', '1'], ['pdice-confirm'], ['fish-back'], ['fish-use', 'steal'],
  ];
  for (const dialog of [null, { type: 'log' }]) {
    for (const [act, arg] of acts) {
      const { app, sent, onAct } = setup(dialog && { ...dialog });
      assert.equal(onAct(act, arg), true, act);
      assert.deepEqual(sent, [], act);
      assert.deepEqual(app.ui.dialog, dialog, act);
    }
  }
});
