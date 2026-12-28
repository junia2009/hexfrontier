// @ts-check
// HUD とダイアログが共有する小物。
//
// **なぜ別ファイルか。** ダイアログ(dialogs.js)と HUD 本体(hud-render.js)の
// 両方が同じ表と判定を使う。どちらかに置くと互いを import し合って循環するので、
// 共有するものだけをここに置く。
//
// HUMAN と playerTitle は可変。ES モジュールのライブバインディングで配るので、
// setHumanSeat を呼べば import している側の値も一緒に変わる。

/**
 * @import {
 *   AwaitingOf, AwaitingType, CardKey, Commodity, DevCard, DevCardType, GameState, Pick,
 *   Pid, Player, ProgressCard, Resource, Track,
 * } from '../types.d.ts'
 */

import { COM_JP, PROGRESS_CARDS } from '../rules/cak/progress-cards.js';
import { RES_JP, isResource } from '../state.js';
import { icon } from './icons.js';

// 人間プレイヤーの席。オンラインでは自分の席が 0 とは限らない。
// 観戦中は -1(どの席でもない)── players[HUMAN] は無いので、手札や手番のボタンを
// 描く前に isSpectator() を見る
export let HUMAN = 0;
/** @param {Pid} seat */
export function setHumanSeat(seat) {
  HUMAN = seat;
}
export const isSpectator = () => HUMAN < 0;

// 自分が名乗っている称号。progress は render の管轄外なので main.js から渡す
/** @type {string | null} */
export let playerTitle = null;
/** @param {string | null} t */
export function setPlayerTitle(t) {
  playerTitle = t || null;
}

/** @type {Record<Resource, string>} */
export const RES_ICON = {
  wood: icon('wood'), brick: icon('brick'), sheep: icon('sheep'), wheat: icon('wheat'), ore: icon('ore'),
};
/** @type {Record<Commodity, string>} */
export const COM_ICON = { cloth: icon('cloth'), coin: icon('coin'), paper: icon('paper') };
/** @type {Record<DevCardType, string>} */
export const DEV_ICON = {
  knight: icon('knight'), roadBuilding: icon('road'), yearOfPlenty: icon('wheat'), monopoly: icon('coin'), vp: icon('city'),
};
/** @type {Record<Track, string>} */
export const TRACK_ICON = { trade: icon('cloth'), politics: icon('coin'), science: icon('paper') };

// 資源か商品か、どちらでも引ける口
/** @param {CardKey} k */
export const cardIcon = (k) => (isResource(k) ? RES_ICON[k] : COM_ICON[k]);
/** @param {CardKey} k */
export const cardJp = (k) => (isResource(k) ? RES_JP[k] : COM_JP[k]);
/**
 * 手札(または銀行)にある枚数
 * @param {{ resources: Record<Resource, number>, commodities: Record<Commodity, number> }} o
 * @param {CardKey} k
 */
export const cardCount = (o, k) => (isResource(k) ? o.resources[k] : o.commodities[k]);

/**
 * いま待っている割り込みの中身。違う割り込みなら null
 * (オンラインではサーバーの state で入れ替わるので、画面側は型を決め打ちしない)
 * @template {AwaitingType} T
 * @param {GameState} state
 * @param {T} type
 * @returns {AwaitingOf<T>['context'] | null}
 */
export function contextOf(state, type) {
  const aw = state.awaiting;
  return aw?.type === type ? /** @type {any} */ (aw).context : null;
}

// 出目まわり。棒グラフ(ダイアログ)とダイス行(HUD)の両方が数える
export const DICE_TOTALS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
/**
 * @param {GameState} state
 * @param {number} n
 */
export function diceCountOf(state, n) {
  return state.diceCounts?.[n] ?? 0;
}

/** @param {GameState} state */
export function rollTotal(state) {
  return DICE_TOTALS.reduce((s, n) => s + diceCountOf(state, n), 0);
}

/** @type {Record<DevCardType, string>} */
export const DEV_DESC = {
  knight: '盗賊を好きなヘックスへ動かし、隣接する相手から資源を1枚奪います。3枚使うと最大騎士力(+2点)。',
  roadBuilding: '道を2本まで無料で建設します。使うと盤面が光るので、建てたい辺をタップして選びます。',
  yearOfPlenty: '銀行から好きな資源を2枚もらいます。',
  monopoly: '資源を1種類選び、全員の手札からその資源を全て奪います。',
  vp: '持っているだけで+1点。使うカードではありません(得点は自動で入ります)。',
};

// 発展カードが「今」使えない理由(使えるなら null)
/**
 * @param {GameState} state
 * @param {DevCard} card
 */
export function devPlayableWhy(state, card) {
  if (card.type === 'vp') return '勝利点カードは使いません(持っているだけで+1点)';
  if (state.phase !== 'main' || state.currentPlayer !== HUMAN || state.awaiting) {
    return '自分の手番に使えます';
  }
  if (card.boughtTurn >= state.turn) return '購入したターンには使えません';
  if (state.turnFlags.playedDev) return 'このターンはすでに発展カードを使いました';
  if (card.type !== 'knight' && !state.turnFlags.rolled) return 'ダイスを振ったあとに使えます';
  return null;
}

// 進歩カードが「今」使えるか(手番・タイミング・獲得ターン)
/**
 * @param {GameState} state
 * @param {ProgressCard} card
 */
export function progressPlayable(state, card) {
  const def = PROGRESS_CARDS[card.id];
  const isMyTurn =
    state.phase === 'main' && state.currentPlayer === HUMAN && !state.awaiting;
  const timing = def.preRoll ? !state.turnFlags.rolled : state.turnFlags.rolled;
  return isMyTurn && timing && card.boughtTurn < state.turn;
}
