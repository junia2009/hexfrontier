// @ts-check
// 手札のカードを使い始める。すぐ使えるものは手を出し、選ぶものがあれば
// 盤面の選択モードかダイアログへ移る
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */
/** @import { DevCardType, UiMode } from '../types.d.ts' */

import { PROGRESS_CARDS } from '../rules/cak/progress-cards.js';
import { roadBuildingCount } from '../rules/road-building.js';

// 盤から選ぶカード: 何を選ぶか → 入力モード
/** @type {Partial<Record<string, UiMode>>} */
const BOARD_MODES = {
  hex: 'prog-hex', vertex: 'prog-vertex', edge: 'prog-edge',
  hex2: 'prog-hex2', edges: 'prog-roads', knights: 'prog-knights',
};

/** @param {App} app */
export function createCardPlay(app) {
  // 発展カード(基本モード)の使用開始: 盤面から選ぶものは選択モードへ
  /** @param {DevCardType} type */
  function startDevPlay(type) {
    if (type === 'knight') {
      app.doAction({ type: 'PLAY_DEV_CARD', player: app.HUMAN, card: 'knight' });
      return;
    }
    if (type === 'roadBuilding') {
      // 置ける場所があるかだけ先に確かめる(なければ理由を出して札を減らさない)
      if (roadBuildingCount(app.state, app.HUMAN) === 0) {
        app.ui.toast = app.state.mode === 'sea'
          ? '道も船も置ける場所がありません'
          : '道を置ける場所がありません';
        app.refresh();
        return;
      }
      app.ui.mode = 'play-road-building';
      app.ui.pendingEdges = [];
      app.ui.pendingPieces = [];
      app.ui.roadPiece = 'road';
      app.refresh();
      return;
    }
    if (type === 'yearOfPlenty') app.ui.dialog = { type: 'yop', picks: [] };
    else if (type === 'monopoly') app.ui.dialog = { type: 'monopoly' };
    app.refresh();
  }

  // 進歩カードの使用開始: パラメータ種別に応じて盤面選択モードかダイアログへ
  /** @param {number} index */
  function startProgressPlay(index) {
    const card = app.state.players[app.HUMAN].progressCards[index];
    if (!card) return;
    const def = PROGRESS_CARDS[card.id];
    const boardMode = BOARD_MODES[def.needsParams ?? ''];
    if (boardMode) {
      app.ui.dialog = null;
      app.ui.mode = boardMode;
      app.ui.progIndex = index;
      app.ui.pending = null;
      app.ui.pendingHexes = [];
      app.ui.pendingEdges = [];
      app.ui.pendingPieces = [];
      app.ui.roadPiece = 'road';
      app.ui.pendingVertices = [];
      app.refresh();
    } else if (def.needsParams === 'commodity') {
      app.ui.dialog = { type: 'prog-commodity', index };
      app.refresh();
    } else if (def.needsParams === 'resource') {
      app.ui.dialog = { type: 'prog-resource', index };
      app.refresh();
    } else if (def.needsParams === 'cardKey') {
      app.ui.dialog = { type: 'prog-cardkey', index };
      app.refresh();
    } else if (def.needsParams === 'player') {
      app.ui.dialog = { type: 'prog-player', index };
      app.refresh();
    } else if (def.needsParams === 'diplomat') {
      app.ui.dialog = { type: 'diplomat', index };
      app.refresh();
    } else if (def.needsParams === 'dice') {
      app.ui.dialog = { type: 'prog-dice', index, red: null, yellow: null };
      app.refresh();
    } else {
      app.doAction({ type: 'PLAY_PROGRESS_CARD', player: app.HUMAN, index, params: null });
    }
  }

  return {
    startDev: startDevPlay,
    startProgress: startProgressPlay,
  };
}
