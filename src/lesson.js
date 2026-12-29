// @ts-check
// はじめての対戦の案内。いまの盤と入力の状態から「何が起きて、次に何をするか」を言う。
//
// 台本は持たない。**本物の対戦をそのまま進めて、その場に合う一言を選ぶ**だけなので、
// 出目や CPU の手が毎回違っても案内が食い違わない。DOM には触らない
// (画面に出すのは ui/lesson-panel.js、検証は test/lesson.test.js)。

/**
 * @import {
 *   CardKey, Cost, EdgeId, GameState, HonorSign, LessonAdvice, LessonSpot, Pid, Resource,
 *   UiState, VertexId,
 * } from './types.d.ts'
 */

import {
  legalCityVertices, legalRoadEdges, legalSettlementVertices, legalSetupVertices,
} from './ai/legal-moves.js';
import { LAYOUT, PIPS, TERRAIN_RESOURCE, vertexHexesOf } from './rules/board.js';
import {
  COSTS, canAfford, canPlaceSettlement, piecesLeft, totalCards,
} from './rules/build.js';
import { tradeRate } from './rules/trade.js';
import { computePoints, pointsToWin } from './rules/victory.js';
import { RES_JP, RESOURCES } from './state.js';

// 5点で終わる3人戦。はじめの2軒で2点あるので、あと3点
export const LESSON = { goal: 5, playerCount: 3 };

/** @param {GameState} state */
export const isLesson = (state) => state.goal != null;

// 道と開拓地に使う2つは序盤に効くので、少しだけ重く見る
/** @type {Record<Resource, number>} */
const WEIGHT = { wood: 1.15, brick: 1.15, wheat: 1.1, sheep: 0.9, ore: 0.9 };

// 新しい種類の資源が取れることの重み。BASE は木材・レンガにさらに足すぶん
const FRESH = 2.5;
const BASE = 2.5;

/**
 * その角のまわりの、資源の出る土地
 * @param {GameState} state
 * @param {VertexId} vid
 */
function landsAt(state, vid) {
  return vertexHexesOf(state.board, vid).flatMap((hid) => {
    const { terrain, token } = state.board.hexes[hid];
    const res = TERRAIN_RESOURCE[terrain];
    return res && token ? [{ hid, res, token }] : [];
  });
}

/** 自分の町のまわりで取れる資源 @param {GameState} state @param {Pid} pid */
function ownKinds(state, pid) {
  /** @type {Set<Resource>} */
  const kinds = new Set();
  for (const [vid, b] of Object.entries(state.buildings)) {
    if (b.player === pid) for (const l of landsAt(state, vid)) kinds.add(l.res);
  }
  return kinds;
}

/**
 * 町を置く場所としての良さ
 * @param {GameState} state
 * @param {Pid} pid
 * @param {VertexId} vid
 */
function spotScore(state, pid, vid) {
  const own = ownKinds(state, pid);
  const lands = landsAt(state, vid);
  const fresh = new Set(lands.map((l) => l.res).filter((r) => !own.has(r)));
  // 道に要る木材とレンガが片方でも取れないと、何もできない手番が続く
  const base = [...fresh].filter((r) => r === 'wood' || r === 'brick').length;
  return lands.reduce((a, l) => a + PIPS[l.token] * WEIGHT[l.res], 0) + fresh.size * FRESH + base * BASE;
}

/** なぜ良いのか @param {GameState} state @param {Pid} pid @param {VertexId} vid */
function spotWhy(state, pid, vid) {
  const own = ownKinds(state, pid);
  const lands = landsAt(state, vid);
  const why = [];
  const hot = [...new Set(lands.map((l) => l.token).filter((n) => n === 6 || n === 8))].sort();
  if (hot.length) why.push(`${hot.join('と')}はよく出る`);
  const kinds = new Set(lands.map((l) => l.res));
  const fresh = [...kinds].filter((r) => !own.has(r));
  if (own.size && fresh.length) why.push(`まだ無い${fresh.map((r) => RES_JP[r]).join('・')}が取れる`);
  else if (!own.size && kinds.size === 3) why.push('3種類の資源が取れる');
  return why.join('、') || '出やすい数字がそろっている';
}

/**
 * おすすめの角(3つまで)。となり合う角は、札が重なるうえ似た場所なので飛ばす
 * @param {GameState} state
 * @param {Pid} pid
 * @param {VertexId[]} vids
 * @param {number} [n]
 * @returns {LessonSpot[]}
 */
export function bestSpots(state, pid, vids, n = 3) {
  const sorted = vids.map((vid) => ({ vid, score: spotScore(state, pid, vid) }))
    .sort((a, b) => b.score - a.score || (a.vid < b.vid ? -1 : 1));
  /** @type {VertexId[]} */
  const out = [];
  for (const { vid } of sorted) {
    if (out.length === n) break;
    const near = LAYOUT.vertexEdges[vid].some((e) => LAYOUT.edges[e].v.some((v) => out.includes(v)));
    if (!near) out.push(vid);
  }
  return out.map((vertexId) => ({
    vertexId,
    label: landsAt(state, vertexId).map((l) => `${RES_JP[l.res]}${l.token}`).join('・'),
    why: spotWhy(state, pid, vertexId),
  }));
}

/** 辺のもう片方の角 @param {EdgeId} eid @param {VertexId} vid */
const across = (eid, vid) => LAYOUT.edges[eid].v.find((v) => v !== vid) ?? vid;

/**
 * 次の町をどこに向けて、どの道から始めるか。道3本までの範囲で探す
 * @param {GameState} state
 * @param {Pid} pid
 * @param {EdgeId[]} edges いま置ける道
 * @param {VertexId | null} [from] 置いたばかりの(まだ盤に無い)町
 * @returns {{ edgeId: EdgeId, vertexId: VertexId, steps: number } | null}
 */
export function roadPlan(state, pid, edges, from = null) {
  // まだ盤に無い町のぶんも、2本離す決まりに数える
  const board = from
    ? { ...state, buildings: { ...state.buildings, [from]: { player: pid, type: /** @type {const} */ ('settlement') } } }
    : state;
  const onBoard = new Set(Object.keys(LAYOUT.vertices).filter((v) => vertexHexesOf(state.board, v).length));
  /** すでに自分の道か町がつながっている角か @param {VertexId} v */
  const mine = (v) => board.buildings[v]?.player === pid
    || LAYOUT.vertexEdges[v].some((e) => state.roads[e]?.player === pid);
  let best = null;
  let bestScore = -Infinity;
  for (const first of edges) {
    let front = LAYOUT.edges[first].v.filter((v) => !mine(v));
    const seen = new Set(front);
    for (let steps = 1; steps <= 3 && front.length; steps++) {
      /** @type {VertexId[]} */
      const next = [];
      for (const v of front) {
        const block = board.buildings[v];
        if (!block && canPlaceSettlement(board, pid, v, { needRoad: false }) === null) {
          const score = spotScore(board, pid, v) - steps * 4;
          if (score > bestScore) {
            bestScore = score;
            best = { edgeId: first, vertexId: v, steps };
          }
        }
        if (block && block.player !== pid) continue; // 相手の町は通り抜けられない
        for (const e of LAYOUT.vertexEdges[v]) {
          const w = across(e, v);
          if (state.roads[e] || seen.has(w) || !onBoard.has(w)) continue;
          seen.add(w);
          next.push(w);
        }
      }
      front = next;
    }
  }
  return best;
}

/** @param {Partial<Record<Resource, number>>} list */
const amounts = (list) => RESOURCES.filter((r) => list[r]).map((r) => `${RES_JP[r]}+${list[r]}`).join('・');

/**
 * いまの出目で、自分に何が入ったか(入らなかったなら、なぜか)。
 * **振った直後の盤で呼ぶ** ── あとで建てた町まで数えないように
 * @param {GameState} state
 * @param {Pid} pid
 */
export function yieldNote(state, pid) {
  if (!state.dice) return '';
  const sum = state.dice[0] + state.dice[1];
  if (sum === 7) return '出目は7。資源は出ません。振った人が盗賊を動かします';
  /** @type {Partial<Record<Resource, number>>} */
  const got = {};
  let robbed = false;
  for (const [vid, b] of Object.entries(state.buildings)) {
    if (b.player !== pid) continue;
    for (const l of landsAt(state, vid)) {
      if (l.token !== sum) continue;
      if (l.hid === state.board.robber) robbed = true;
      else got[l.res] = (got[l.res] ?? 0) + (b.type === 'city' ? 2 : 1);
    }
  }
  const list = amounts(got);
  if (list) return `出目は${sum}。${sum}の土地のとなりに自分の開拓地があるので、${list}`;
  if (robbed) return `出目は${sum}。でも${sum}の土地に盗賊がいるので、もらえません`;
  return `出目は${sum}。${sum}の土地のとなりに自分の開拓地がないので、今回はもらえません`;
}

/** あと何が足りないか @param {GameState} state @param {Pid} pid @param {Cost} cost */
function lacking(state, pid, cost) {
  const { resources } = state.players[pid];
  return RESOURCES.map((r) => ({ r, n: Math.max(0, (cost[r] ?? 0) - resources[r]) })).filter((x) => x.n);
}

/**
 * 銀行との交易で目標に届くなら、余っている資源を返す
 * @param {GameState} state
 * @param {Pid} pid
 * @param {Cost} cost
 */
function bankFor(state, pid, cost) {
  const need = lacking(state, pid, cost);
  if (need.length !== 1 || need[0].n !== 1) return null;
  const { resources } = state.players[pid];
  const give = RESOURCES.find((r) =>
    resources[r] - (cost[r] ?? 0) >= tradeRate(state, pid, /** @type {CardKey} */ (r)));
  return give ? { give, rate: tradeRate(state, pid, give), get: need[0].r } : null;
}

/** @param {string} act @param {string} head @param {string} text @returns {LessonAdvice} */
const tell = (act, head, text) => ({ head, text, act });

/** 自分の手番で、振ったあとにすること @param {GameState} state @param {Pid} pid @returns {LessonAdvice} */
export function nextMove(state, pid) {
  const p = state.players[pid];
  const spots = piecesLeft(state, pid, 'settlement') > 0 && legalSettlementVertices(state, pid).length > 0;
  const city = piecesLeft(state, pid, 'city') > 0 && Object.values(state.buildings)
    .some((b) => b.player === pid && b.type === 'settlement');
  const edges = piecesLeft(state, pid, 'road') > 0 ? legalRoadEdges(state, pid) : [];

  if (spots && canAfford(p, COSTS.settlement)) {
    return tell('mode:settlement', '開拓地を建てよう(+1点)', '資源がそろいました。「開拓地」を押すと、建てられる角が光ります。');
  }
  if (city && canAfford(p, COSTS.city)) {
    return tell('mode:city', '都市にしよう(+1点)', '開拓地を都市に育てると2点になり、もらえる資源も2倍です。');
  }
  const goals = [
    ...(spots ? [{ jp: '開拓地', cost: COSTS.settlement }] : []),
    ...(city ? [{ jp: '都市', cost: COSTS.city }] : []),
    ...(!spots && edges.length ? [{ jp: '道', cost: COSTS.road }] : []),
  ];
  if (!spots && edges.length && canAfford(p, COSTS.road)) {
    return tell('mode:road', '道をのばそう', '開拓地は、ほかの開拓地から道2本ぶん離れた角にしか建てられません。道をのばして場所を作ります。');
  }
  for (const g of goals) {
    const b = bankFor(state, pid, g.cost);
    if (b) {
      return tell('trade-open', '銀行と交換しよう',
        `余っている${RES_JP[b.give]}${b.rate}枚を${RES_JP[b.get]}1枚に替えると、${g.jp}がつくれます。`);
    }
  }
  // 次の目標まであと1枚なら、カードに使わずに待つ
  const close = goals.some((g) => lacking(state, pid, g.cost).reduce((s, x) => s + x.n, 0) <= 1);
  if (!close && canAfford(p, COSTS.devCard) && state.bank.devDeck.length) {
    return tell('buy-dev', '発展カードを引いてみよう', '盗賊を動かせる騎士や、+1点のカードなどが出ます。使えるのは次の自分の番からです。');
  }
  const near = goals.map((g) => ({ jp: g.jp, need: lacking(state, pid, g.cost) }))
    .sort((a, b) => a.need.reduce((s, x) => s + x.n, 0) - b.need.reduce((s, x) => s + x.n, 0))[0];
  if (!near) return tell('end-turn', '手番を終えよう', 'いまできることはありません。');
  const need = near.need.map((x) => `${RES_JP[x.r]}${x.n}`).join('・');
  return tell('end-turn', `${near.jp}まで、あと${need}`,
    totalCards(p) >= 2
      ? 'この番で足りなければ「終える」。「交易」で相手に交換を持ちかけることもできます。'
      : 'この番は「終える」で次の人へ。出目しだいで、相手の番にも資源が入ります。');
}

// ---- 相手のCPU ----

/**
 * 相手が、この手番は何もせずに終えるか。いちばん弱い CPU でも、案内どおりに
 * 打つ人と五分に打ってしまう。初めての1戦は勝って終われるように、
 * 相手は4回に3回、振ったあとの建設や交易をしない(案内どおりに打つ人の勝率は76%)
 * @param {GameState} state
 * @param {Pid} pid
 */
export function cpuRests(state, pid) {
  return isLesson(state) && state.phase === 'main' && !state.awaiting
    && state.currentPlayer === pid && state.turnFlags.rolled
    && Math.floor(state.turn / state.players.length) % REST !== 0;
}
const REST = 4;

// ---- はじめて起きたときだけ添える一言 ----

/** @type {{ id: string, when: (s: GameState, pid: Pid) => boolean, text: string | ((s: GameState, pid: Pid) => string) }[]} */
const FIRSTS = [
  { id: 'goal', when: (s) => s.phase === 'setup',
    text: (s) => `先に${pointsToWin(s)}点とった人の勝ち。開拓地は1点、都市は2点です。` },
  { id: 'second', when: (s, pid) => s.awaiting?.type === 'setupPlacement' && s.awaiting.players.includes(pid) && s.awaiting.context.round === 2,
    text: '2つ目の開拓地のまわりの資源を、1枚ずつ持って始められます。' },
  { id: 'win', when: (s, pid) => s.phase === 'main' && computePoints(s, pid, { includeHidden: true }) === pointsToWin(s) - 1,
    text: 'あと1点で勝ちです!' },
  { id: 'rival', when: (s, pid) => s.phase === 'main' && s.players.some((p) => p.id !== pid && computePoints(s, p.id) === pointsToWin(s) - 1),
    text: (s, pid) => `${s.players.find((p) => p.id !== pid && computePoints(s, p.id) === pointsToWin(s) - 1)?.name}があと1点。交易に応じるときは気をつけて。` },
  { id: 'road', when: (s, pid) => s.longestRoad.player === pid,
    text: '道が5本以上いちばん長くつながったので、最長交易路の+2点が入りました。' },
  { id: 'robbed', when: (s, pid) => s.phase === 'main' && s.turn > 1 && Object.entries(s.buildings)
    .some(([v, b]) => b.player === pid && landsAt(s, v).some((l) => l.hid === s.board.robber)),
    text: '盗賊(黒いコマ)のいる土地からは資源が出ません。7か騎士のカードで動かせます。' },
  { id: 'limit', when: (s, pid) => s.phase === 'main' && totalCards(s.players[pid]) > 7,
    text: '手札が8枚以上のときに7が出ると、半分捨てることになります。早めに使いましょう。' },
  { id: 'card', when: (s, pid) => s.phase === 'main' && s.currentPlayer === pid
    && s.players[pid].devCards.some((c) => c.type !== 'vp' && c.boughtTurn < s.turn),
    text: '手もとの発展カードをタップすると、説明を見て使えます。使えるのは1つの手番に1枚です。' },
  { id: 'theirs', when: (s, pid) => s.phase === 'main' && s.currentPlayer !== pid && s.turnFlags.rolled,
    text: '相手の番の出目でも、自分の開拓地のとなりなら資源がもらえます。' },
];

/**
 * 添える一言。seen には「いつ出したか」を残す ── 同じ手番のあいだは
 * 消えずに読めて、次からはもう出ない
 * @param {GameState} state
 * @param {Pid} pid
 * @param {Record<string, string>} seen
 */
export function firstNote(state, pid, seen) {
  const now = `${state.phase}:${state.turn}:${state.currentPlayer}:${state.setup.index}`;
  const f = FIRSTS.find((x) => (seen[x.id] ?? now) === now && x.when(state, pid));
  if (!f) return '';
  seen[f.id] = now;
  return typeof f.text === 'string' ? f.text : f.text(state, pid);
}

// ---- いまの場面の案内 ----

/**
 * @param {GameState} state
 * @param {UiState} ui
 * @param {Pid} pid
 * @param {string} [rolled] yieldNote を振った直後に取っておいたもの
 * @returns {LessonAdvice | null} null は、案内を引っこめる場面
 */
export function advise(state, ui, pid, rolled = '') {
  if (state.phase === 'ended') return null;
  const aw = state.awaiting;
  switch (ui.dialog?.type) {
    case undefined: break;
    case 'discard': return tell('', '7が出た! 手札を半分捨てます', '手札が8枚以上の人は、半分を選んで捨てます。次に建てたいものに要らない資源から捨てましょう。');
    case 'steal': return tell('', 'だれから奪う?', '盗賊を置いた土地のとなりに建物がある人から、手札を1枚もらえます。');
    case 'tradeOffer': return tell('', '交易を持ちかけられました', 'もらえるのが自分に足りない資源なら応じる、要らない資源なら断る、で大丈夫です。');
    case 'trade': return tell('', '交易のしかた', '銀行とは、同じ資源4枚を好きな1枚に(港に開拓地があれば3枚か2枚)。相手とは、枚数を決めて持ちかけます。');
    default: return null;
  }
  if (aw?.players.includes(pid)) {
    if (aw.type === 'setupPlacement') {
      if (ui.mode === 'setup-road') {
        return ui.pending
          ? tell('confirm', 'ここでよければ「確定」', '「やり直す」で、開拓地の場所から選び直せます。')
          : tell('', 'つづけて、道を1本置こう', '「次はここ」の札のほうへのばすのがおすすめ。開拓地どうしは道2本ぶん離す決まりです。');
      }
      return {
        head: `${aw.context.round === 1 ? '最初の' : '2つ目の'}開拓地を置こう`,
        text: 'まわりの3つの土地から資源がもらえます。赤い6と8がいちばん出やすい数字です。',
        spots: bestSpots(state, pid, legalSetupVertices(state, pid)),
      };
    }
    if (aw.type === 'moveRobber') {
      return ui.pending
        ? tell('confirm', 'ここでよければ「確定」', '')
        : tell('', '盗賊を動かそう', '相手の建物があって、自分の建物がない土地へ。そこは資源が出なくなり、となりの相手から1枚奪えます。');
    }
    return null;
  }
  if (state.phase === 'setup') return tell('', '相手が開拓地を置いています', '順番に2つずつ置きます。');
  if (aw && state.currentPlayer === pid) return tell('', '相手の返事を待っています', '');
  if (state.currentPlayer !== pid) {
    return tell('', `${state.players[state.currentPlayer].name}の番`, state.turnFlags.rolled ? rolled : '');
  }
  if (!state.turnFlags.rolled) return tell('roll', 'あなたの番です。サイコロを振ろう', '出た数字の土地のとなりに建物がある人が、資源をもらえます。');
  if (ui.pending) return tell('confirm', 'ここでよければ「確定」', '');
  switch (ui.mode) {
    case 'build-settlement': return {
      head: '建てる角を選ぼう', text: '光っている角ならどこでも建てられます。',
      spots: bestSpots(state, pid, legalSettlementVertices(state, pid)),
    };
    case 'build-road': return tell('', '道を置く辺を選ぼう', '「次はここ」の札のほうへのばすのがおすすめです。');
    case 'build-city': return tell('', '都市にする開拓地を選ぼう',
      `よく出る数字のとなりがお得です。${legalCityVertices(state, pid).length}か所から選べます。`);
    case 'idle': break;
    default: return null;
  }
  const move = nextMove(state, pid);
  return { ...move, text: `${rolled ? `${rolled}。` : ''}${move.text}` };
}

/**
 * 盤に立てる、おすすめの札
 * @param {GameState} state
 * @param {UiState} ui
 * @param {Pid} pid
 * @param {LessonAdvice | null} advice
 * @returns {HonorSign[]}
 */
export function lessonSigns(state, ui, pid, advice) {
  if (advice?.spots && !ui.pending) {
    return advice.spots.map((s, i) => ({ kind: 'tip', player: pid, count: i + 1, vertexId: s.vertexId }));
  }
  if ((ui.mode === 'setup-road' || ui.mode === 'build-road') && ui.highlights.edges?.length) {
    const plan = roadPlan(state, pid, ui.highlights.edges, ui.pendingVertex);
    if (plan) return [{ kind: 'tip', player: pid, count: 0, vertexId: plan.vertexId }];
  }
  return [];
}
