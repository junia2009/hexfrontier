// @ts-check
// GameState 定義・初期化(設計書 §4)
// 単一のシリアライズ可能なオブジェクト。Map は使わず plain object をIDで引く。

/**
 * @import {
 *   DevCardType, DiceMode, Difficulty, FishToken, GameState, Mode, Player, Resource, Track,
 * } from './types.d.ts'
 */

import { makeRng, shuffled } from './rng.js';
import { generateBoard } from './rules/board.js';
import { buildProgressDecks } from './rules/cak/progress-cards.js';
import { dragonNestHex } from './rules/dragon.js';
import { FISH_POOL } from './rules/fish.js';
import { generateSeaBoard } from './rules/sea.js';

/** @type {Resource[]} */
export const RESOURCES = ['wood', 'brick', 'sheep', 'wheat', 'ore'];
/**
 * 資源の名前か(商品・でたらめな値と見分ける)
 * @param {unknown} k
 * @returns {k is Resource}
 */
export const isResource = (k) => RESOURCES.includes(/** @type {Resource} */ (k));

/** @type {Record<Resource, string>} */
export const RES_JP = { wood: '木材', brick: 'レンガ', sheep: '羊毛', wheat: '小麦', ore: '鉱石' };
/** @type {Record<Resource, string>} */
export const RES_JP_SHORT = { wood: '木', brick: '土', sheep: '羊', wheat: '麦', ore: '鉄' };

export const DEV_JP = {
  knight: '騎士',
  roadBuilding: '街道建設',
  yearOfPlenty: '収穫',
  monopoly: '独占',
  vp: '勝利点',
};

/** @type {Track[]} */
const TRACK_IDS = ['trade', 'politics', 'science'];

/** @type {DevCardType[]} */
const DEV_POOL = [
  ...Array(14).fill('knight'),
  ...Array(5).fill('vp'),
  ...Array(2).fill('roadBuilding'),
  ...Array(2).fill('yearOfPlenty'),
  ...Array(2).fill('monopoly'),
];

export function zeroResources() {
  return { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
}

// 遊べるルールの一覧。**ここが唯一の出どころ。**
// 画面の選択肢・サーバーの受け入れ判定・セルフプレイの引数検証が別々に
// 一覧を持っていると、モードを足したときに必ずどこかが取り残される
// (実際、以前は同じ配列が6か所に散らばっていた)。
// 並び順がそのまま画面の並び順になる。
// label は狭いところ、name と desc は選ぶ画面(render/mode-list.js)で使う。
/** @type {{ id: Mode, label: string, name: string, desc: string }[]} */
export const MODES = [
  { id: 'base', label: '基本', name: '基本の島', desc: '道と町を広げる。最初はここ' },
  { id: 'cak', label: '都市と騎士', name: '都市と騎士', desc: '騎士を立て、蛮族を防ぐ' },
  { id: 'dragon', label: 'ドラゴン', name: 'ドラゴンの島', desc: '竜が焼いた土地は実らない' },
  { id: 'fish', label: '漁師', name: '漁師たち', desc: '魚を集めて、資源や道に替える' },
  { id: 'sea', label: '航海者', name: '航海者たち', desc: '船で海を渡り、新しい島へ' },
];
export const MODE_IDS = MODES.map((m) => m.id);
/**
 * @param {any} m
 * @returns {m is Mode}
 */
export const isMode = (m) => MODE_IDS.includes(m);

// humanIndex: 人間プレイヤーの位置(-1 なら全員CPU、セルフプレイ用)
// mode: MODES の id のどれか
/**
 * @param {{
 *   seed?: number, playerCount?: number, humanIndex?: number, names?: string[] | null,
 *   mode?: Mode, difficulty?: Difficulty, diceMode?: DiceMode, goal?: number | null,
 * }} [opts]
 * @returns {GameState}
 */
export function createGame({
  seed = 1, playerCount = 4, humanIndex = 0, names = null, mode = 'base',
  difficulty = 'hard', // CPU難易度: 'easy' | 'normal' | 'hard'(評価ノイズ量)
  diceMode = 'random', // 出目: 'random'(毎回独立。既定) | 'balanced'(36通りの山札)
  goal = null, // 勝利点をルールの既定から変える(はじめての対戦だけ)
} = {}) {
  let rng = makeRng(seed);
  let board;
  if (mode === 'sea') [rng, board] = generateSeaBoard(rng);
  else [rng, board] = generateBoard(rng, { fish: mode === 'fish' });
  // ドラゴンの島: ドラゴン(=盗賊コマ)は巣(最良の山)から始まる
  if (mode === 'dragon') board.robber = dragonNestHex(board);

  /** @type {Player[]} */
  const players = [];
  for (let i = 0; i < playerCount; i++) {
    players.push({
      id: i,
      name: names?.[i] ?? (i === humanIndex ? 'あなた' : `CPU ${i}`),
      isCPU: i !== humanIndex,
      resources: zeroResources(),
      devCards: [], // { type, boughtTurn }
      knightsPlayed: 0,
      offerCooldown: 0, // この手番までは交易を再提案しない(全員に断られたあとの待機)
      // --- 都市と騎士(設計書 §9)---
      commodities: { cloth: 0, coin: 0, paper: 0 },
      improvements: { trade: 0, politics: 0, science: 0 },
      progressCards: [], // { id, deck, boughtTurn }
      progressVP: 0,
      defenderPoints: 0,
      // --- ドラゴンの島 ---
      treasures: 0, // 財宝(1個=+1点)
      // --- 漁師たち ---
      fish: [], // 魚トークン(数値 or 'shoe')。手札上限には数えない
      // --- 航海者たち ---
      islands: [], // 開拓地を建てた島の番号。本島以外は1つにつき+2点
    });
  }

  let devDeck;
  [rng, devDeck] = shuffled(rng, DEV_POOL);

  /** @type {FishToken[] | null} */
  let fishPool = null;
  if (mode === 'fish') [rng, fishPool] = shuffled(rng, FISH_POOL);

  /** @type {GameState['bank']['progressDecks']} */
  let progressDecks = null;
  if (mode === 'cak') {
    const decks = buildProgressDecks();
    const mixed = /** @type {Record<Track, string[]>} */ ({});
    for (const t of TRACK_IDS) {
      [rng, mixed[t]] = shuffled(rng, decks[t]);
    }
    progressDecks = mixed;
  }

  // 初期配置: 1巡目 0..n-1、2巡目 n-1..0(スネーク)
  /** @type {GameState['setup']['queue']} */
  const queue = [];
  for (let i = 0; i < playerCount; i++) queue.push({ player: i, round: 1 });
  for (let i = playerCount - 1; i >= 0; i--) queue.push({ player: i, round: 2 });

  return {
    ...(goal == null ? {} : { goal }),
    seed,
    mode,
    difficulty,
    rng,
    phase: 'setup', // 'setup' | 'main' | 'ended'
    turn: 0,
    currentPlayer: 0,
    awaiting: { type: 'setupPlacement', players: [0], context: { round: 1 } },
    setup: { queue, index: 0 },
    board,
    buildings: {}, // vertexId -> { player, type: 'settlement' | 'city' }
    roads: {}, // edgeId -> { player }
    ships: {}, // edgeId -> { player, builtTurn }(航海者たち)
    players,
    bank: {
      resources: { wood: 19, brick: 19, sheep: 19, wheat: 19, ore: 19 },
      devDeck,
      commodities: { cloth: 12, coin: 12, paper: 12 },
      progressDecks,
      fishPool, // 漁師たちの魚トークンの山(それ以外は null)
    },
    dice: null,
    diceCounts: Array(13).fill(0), // 出目(2〜12)が何回出たか。index 0,1 は未使用
    diceMode, // 'balanced' | 'random'(設計書 §6)
    diceDeck: [], // バランスダイスの残り山札(空なら次のロールで切り直す)
    eventDie: null, // 'ship' | 'trade' | 'politics' | 'science'(cak のみ)
    turnFlags: { rolled: false, playedDev: false },
    longestRoad: { player: null, length: 0 },
    largestArmy: { player: null, count: 0 }, // 都市と騎士では廃止(設計書 §9.1)
    // --- 都市と騎士 ---
    knights: {}, // vertexId -> { player, level, active, activatedTurn }
    merchant: null, // { hexId, player } 商人(進歩カード)。保持者は+1点
    // --- 航海者たち ---
    // 1手番に動かせる船は1隻(turnFlags.movedShip で管理)
    // --- ドラゴンの島 ---
    dragon: mode === 'dragon' ? { nestHex: dragonNestHex(board) } : null,
    towers: {}, // vertexId -> pid(見張り塔)
    burned: {}, // hexId -> この手番まで炎上(産出停止)
    walls: {}, // vertexId(都市) -> player
    barbarians: { position: 0 },
    metropolis: { trade: null, politics: null, science: null }, // vertexId
    winner: null,
    log: [],
  };
}

/**
 * @param {GameState} state
 * @param {string} msg
 */
export function addLog(state, msg) {
  state.log.push(msg);
  if (state.log.length > 200) state.log.splice(0, state.log.length - 200);
}
