// @ts-check
// 大富豪の CPU の打ちかた。
//
// **見てよいのは、人と同じもの**(自分の手札・場・みんなの枚数)だけ。
// ほかの人の手札の中身は読まない。
//   弱い … 出せる手からでたらめに。出せてもときどきパスする
//   普通 … 出せる手のいちばん弱いもの(大富豪の基本の打ちかた)
//   強い … 組を崩さず、強い札は終わりまで取っておき、相手が残り少なければ止めにいく

/** @import { DfgAwaiting, DfgPlay, DfgState } from '../../island.d.ts' */

import {
  JOKER, clearsField, classify, finishFoul, isJoker, legalPlays, rankOf, reversed,
} from '../daifugo.js';

// いまの強さの順で、弱いほど小さい数。ジョーカーは逆さでも最強
/** @type {(t: DfgState, rank: number) => number} */
const power = (t, rank) => (rank === JOKER ? 14 : reversed(t) ? 12 - rank : rank);

// いちばん弱い手。反則負けになる手は最後に回す
/**
 * @param {DfgState} t
 * @param {number} who
 */
export function weakestPlay(t, who) {
  /** @param {number[]} cs */
  const key = (cs) => {
    const play = /** @type {DfgPlay} */ (classify(cs, t.rules));   // 出せる手しか来ない
    return [finishFoul(t, t.hands[who], cs) ? 1 : 0, cs.length, play.rank];
  };
  return least(legalPlays(t, who), key);
}

// その手を出すと、残りが「上がれない札」だけになるか。
// 禁止あがりをたくさん入れた卓で強い札を取っておくと、最後に必ず反則になる
/**
 * @param {DfgState} t
 * @param {number[]} hand
 * @param {number[]} cards
 */
function leavesStuck(t, hand, cards) {
  const rest = hand.filter((c) => !cards.includes(c));
  return rest.length > 0 && rest.every((c) => finishFoul(t, [c], [c]));
}

// 普通の打ちかた。いちばん弱い手。ただし、上がれない札だけを残さない
/**
 * @param {DfgState} t
 * @param {number} who
 */
function normalPlay(t, who) {
  const hand = t.hands[who];
  const list = legalPlays(t, who);
  const good = list.filter((cs) => !finishFoul(t, hand, cs) && !leavesStuck(t, hand, cs));
  if (!good.length) return t.field ? null : weakestPlay(t, who);
  return least(good, (cs) => {
    const play = /** @type {DfgPlay} */ (classify(cs, t.rules));
    return [cs.length, play.rank];
  });
}

/**
 * @param {number[][]} list
 * @param {(cards: number[]) => number[]} key
 */
function least(list, key) {
  /** @type {number[] | null} */
  let best = null;
  /** @type {number[]} */
  let bestKey = [];
  for (const cs of list) {
    const k = key(cs);
    const i = best ? k.findIndex((v, j) => v !== bestKey[j]) : 0;
    if (!best || (i >= 0 && k[i] < bestKey[i])) { best = cs; bestKey = k; }
  }
  return best;
}

/**
 * 出す札。null ならパス(場が無いときは必ず何か返す)
 * @param {DfgState} t
 * @param {number} who
 * @param {() => number} rand 0〜1
 */
export function choosePlay(t, who, rand) {
  if (t.rules.cpu === 'easy') {
    const list = legalPlays(t, who);
    const safe = list.filter((cs) => !finishFoul(t, t.hands[who], cs));
    const from = safe.length ? safe : list;
    if (!from.length || (t.field && rand() < 0.3)) return null;
    return from[Math.floor(rand() * from.length)];
  }
  if (t.rules.cpu === 'hard') return strongPlay(t, who);
  return normalPlay(t, who);
}

/**
 * @param {DfgState} t
 * @param {number} who
 */
function strongPlay(t, who) {
  const hand = t.hands[who];
  const list = legalPlays(t, who);
  const safe = list.filter((cs) => !finishFoul(t, hand, cs));
  const win = safe.find((cs) => cs.length === hand.length);
  if (win) return win;
  // 反則にしかならないなら、場があればパス、無ければ仕方なく出す
  if (!safe.length) return t.field ? null : weakestPlay(t, who);

  const others = t.players.filter((p) => p !== who && t.hands[p].length);
  const danger = Math.min(...others.map((p) => t.hands[p].length));   // いちばん上がりに近い人
  /** @param {number} r */
  const same = (r) => hand.filter((c) => rankOf(c) === r).length;
  const late = hand.length <= 6 || danger <= 3;

  /** @param {number[]} cs */
  const cost = (cs) => {
    const play = /** @type {DfgPlay} */ (classify(cs, t.rules));
    const p = power(t, play.rank);
    let v = p + (leavesStuck(t, hand, cs) ? 40 : 0);
    // 組を崩すと、残りが1枚ずつになって出しにくい
    if (play.kind === 'set' && play.rank !== JOKER) {
      const natural = cs.filter((c) => !isJoker(c)).length;
      if (natural < same(play.rank)) v += 5;
    }
    if (play.kind === 'seq') {
      for (const c of cs) if (!isJoker(c) && same(rankOf(c)) > 1) v += 1.5;
    }
    // 切り札(ジョーカー・いちばん強い2つ・場を流す札)は終わりまで取っておく
    v += cs.filter(isJoker).length * (late ? 2 : 9);
    if (!late && p >= 11) v += 5;
    if (clearsField(t, t.field, play, cs)) v += late ? -8 : 4;
    // 自分から出すときは、弱い札をまとめて減らす
    if (!t.field) v -= cs.length * 3;
    // もうすぐ上がる人がいるなら、強い札で止める。1枚は出さない
    if (danger <= 2) v -= t.field ? p * 1.6 : (cs.length > danger ? 6 : p * 1.6);
    return v;
  };
  const best = least(safe, (cs) => [cost(cs), cs.length]);
  // 早いうちに切り札や組を使ってまで取り返さない
  if (best && t.field && !late && cost(best) > 15) return null;
  return best;
}

/**
 * 待ちで選ぶ札。いちばん出しにくいもの(弱い札)から手放す
 * @param {DfgState} t
 * @param {DfgAwaiting} wait
 * @param {() => number} rand
 */
export function choosePick(t, wait, rand) {
  const hand = [...t.hands[wait.player]];
  if (t.rules.cpu === 'easy') hand.sort(() => rand() - 0.5);
  else hand.sort((a, b) => power(t, rankOf(a)) - power(t, rankOf(b)));
  if (wait.type !== 'bomb') return { cards: hand.slice(0, wait.count) };
  // ボンバー: 自分の弱い札を消せば、自分が上がりに近づく。強い札と組は残す
  const mine = [...new Set(hand.map(rankOf))].filter((r) => r !== JOKER);
  const rest = Array.from({ length: 13 }, (_, r) => r).filter((r) => !mine.includes(r));
  return { ranks: [...mine, ...rest].slice(0, wait.count) };
}
