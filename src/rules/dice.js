// @ts-check
// ダイス・資源分配(設計書 §5, §6)

/** @import { Commodity, GameState, PerPlayer, Resource, Terrain, Track } from '../types.d.ts' */

import { LAYOUT, TERRAIN_RESOURCE } from './board.js';
import { rngInt, shuffled } from '../rng.js';
import { RESOURCES, RES_JP, addLog } from '../state.js';
import { entriesOf } from '../typed.js';

// バランスダイス用の山札: 赤×黄の36通りを1枚ずつ。
// 引き切ったら切り直すので、36回のあいだの出目分布は必ず理論通りになる
// (「6や8が何十回も出ない」「7ばかり続く」といった偏りが起きない)。
export const DICE_DECK_SIZE = 36;

/** @returns {[number, number][]} */
function freshDiceDeck() {
  /** @type {[number, number][]} */
  const deck = [];
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) deck.push([a, b]);
  return deck;
}

// 山札から1枚引く。state.diceDeck を消費し、空なら切り直す。
/** @param {GameState} state */
function drawFromDeck(state) {
  if (!Array.isArray(state.diceDeck) || state.diceDeck.length === 0) {
    [state.rng, state.diceDeck] = shuffled(state.rng, freshDiceDeck());
  }
  // 空なら上で切り直しているので、必ず1枚ある
  return /** @type {[number, number]} */ (state.diceDeck.pop());
}

// 出目は2通り(設計書 §6):
//  'balanced' … 36通りの山札から引く(既定。偏りが体感しにくい)
//  'random'   … 毎回独立に振る(従来どおり)
/**
 * @param {GameState} state
 * @returns {[number, number]}
 */
export function rollTwoDice(state) {
  if (state.diceMode === 'balanced') return drawFromDeck(state);
  let a, b;
  [state.rng, a] = rngInt(state.rng, 6);
  [state.rng, b] = rngInt(state.rng, 6);
  return [a + 1, b + 1];
}

// 山札の残り枚数(HUD 表示用。'random' では null)
/** @param {GameState} state */
export function diceDeckLeft(state) {
  if (state.diceMode !== 'balanced') return null;
  return Array.isArray(state.diceDeck) && state.diceDeck.length > 0
    ? state.diceDeck.length
    : DICE_DECK_SIZE;
}

/** @type {('ship' | Track)[]} */
const EVENT_FACES = ['ship', 'ship', 'ship', 'trade', 'politics', 'science'];

// イベントダイス: 船×3面 + 交易/政治/科学 各1面(設計書 §9.3)
/**
 * @param {GameState} state
 * @returns {'ship' | Track}
 */
export function rollEventDie(state) {
  let f;
  [state.rng, f] = rngInt(state.rng, 6);
  return EVENT_FACES[f];
}

// 都市の商品産出(設計書 §9.1): 森=紙、山=コイン、牧草地=布
/** @type {Partial<Record<Terrain, Commodity>>} */
const TERRAIN_COMMODITY = { forest: 'paper', mountain: 'coin', pasture: 'cloth' };
/** @type {Record<Commodity, string>} */
const COM_JP = { cloth: '布', coin: 'コイン', paper: '紙' };

// 出目 total に対する資源分配。
// 銀行在庫ルール: ある資源の需要が在庫を超える場合、
//  - 需要者が1人ならその人へ在庫分だけ渡す
//  - 複数人なら誰ももらえない
/**
 * @param {GameState} state
 * @param {number} total
 */
export function distributeForRoll(state, total) {
  /** @type {Partial<Record<Resource, PerPlayer>>} */
  const demands = {}; // res -> { pid: count }
  /** @type {Partial<Record<Commodity, PerPlayer>>} */
  const comDemands = {}; // commodity -> { pid: count }(cak のみ)
  const cak = state.mode === 'cak';

  for (const hid of state.board.hexIds) {
    const hex = state.board.hexes[hid];
    if (hex.token !== total || state.board.robber === hid) continue;
    // ドラゴンの島: 炎上中のヘックスは産出しない
    if ((state.burned?.[hid] ?? 0) > state.turn) continue;
    const res = TERRAIN_RESOURCE[hex.terrain];
    if (!res) continue;
    const commodity = cak ? TERRAIN_COMMODITY[hex.terrain] : null;
    for (const vid of LAYOUT.hexVertices[hid]) {
      const b = state.buildings[vid];
      if (!b) continue;
      // 都市: 基本は資源×2。cak では商品の出る地形は資源1+商品1(設計書 §9.1)
      let n = b.type === 'city' ? 2 : 1;
      if (b.type === 'city' && commodity) {
        n = 1;
        const cd = (comDemands[commodity] ??= {});
        cd[b.player] = (cd[b.player] ?? 0) + 1;
      }
      const rd = (demands[res] ??= {});
      rd[b.player] = (rd[b.player] ?? 0) + n;
    }
  }

  /** @type {Partial<Record<Resource, number>>[]} */
  const gains = state.players.map(() => ({}));
  for (const res of RESOURCES) {
    const d = demands[res];
    if (!d) continue;
    const pids = Object.keys(d).map(Number);
    const totalDemand = pids.reduce((s, pid) => s + d[pid], 0);
    const supply = state.bank.resources[res];
    if (totalDemand <= supply) {
      for (const pid of pids) {
        state.bank.resources[res] -= d[pid];
        state.players[pid].resources[res] += d[pid];
        gains[pid][res] = d[pid];
      }
    } else if (pids.length === 1 && supply > 0) {
      const pid = pids[0];
      state.bank.resources[res] -= supply;
      state.players[pid].resources[res] += supply;
      gains[pid][res] = supply;
    } else if (pids.length >= 1) {
      addLog(state, `${RES_JP[res]}の在庫不足のため分配なし`);
    }
  }

  // 商品の分配(在庫内で個別に付与)
  /** @type {Partial<Record<Commodity, number>>[]} */
  const comGains = state.players.map(() => ({}));
  for (const [com, d] of entriesOf(comDemands)) {
    for (const [pidStr, n] of Object.entries(d)) {
      const pid = Number(pidStr);
      const give = Math.min(n, state.bank.commodities[com]);
      if (give <= 0) continue;
      state.bank.commodities[com] -= give;
      state.players[pid].commodities[com] += give;
      comGains[pid][com] = give;
    }
  }

  for (const p of state.players) {
    const got = [
      ...entriesOf(gains[p.id]).map(([r, n]) => `${RES_JP[r]}×${n}`),
      ...entriesOf(comGains[p.id]).map(([c, n]) => `${COM_JP[c]}×${n}`),
    ];
    if (got.length) addLog(state, `${p.name}: ${got.join(' ')}`);
  }
  return gains;
}
