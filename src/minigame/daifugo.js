// @ts-check
// 大富豪(基本の島の集まり)。進行の計算だけ。
//
// THREE も DOM も知らない。見た目は table.js、席ごとの伏せ処理と配信は
// src/minigame/meet/daifugo-table.js。**この遊びだけは手札という隠し情報を持つ**ので、
// 対戦(src/actions.js)と同じ作りにしてある:
//   validate → clone → apply の一本道、状態は plain object 1つ、
//   乱数は state に持つ種だけ(Math.random は使わない)。
//
// 入れるルールはホストが選ぶ。判定は全て state.rules を見るので、
// RULES の表がそのまま設定画面になる(進歩カードと同じ考え方)。
//
// 札の番号:
//   0〜51 … スート×13 + 強さ(0='3' 〜 12='2')
//   52,53 … ジョーカー
// 番号は通信に乗るので**並びを変えない**(相手が古い版だと別の札に見える)。

/** @import { DfgAction, DfgAwaiting, DfgBoard, DfgPlay, DfgRules, DfgState, DfgTitle, DfgTitles, DfgWhy } from '../island.d.ts' */

import { rngNext } from '../rng.js';

export const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
// スートの番号は「番号 → マーク」の対応でしかなく、強弱には関わらない
// (大富豪はスートで強弱を付けない)。しばりとスペ3返しだけが見る。
export const SUITS = ['♠', '♥', '♦', '♣'];
export const JOKER = 13;          // ジョーカーの強さ(数字の上)
export const DECK = 54;

// 数字 → 強さの位置。**8切りの「8」を 5 と書くと誰も読めない**ので、
// 数字を見たいところは必ずこの表を通す。
/** @type {Record<string, number>} */
const R = Object.fromEntries(RANKS.map((label, i) => [label, i]));

export const SPADE3 = 0 * 13 + R['3'];    // ♠3(スペ3返し)
const DIA3 = 2 * 13 + R['3'];             // ♦3(1回戦の親)

/** @param {number} c */
export const isJoker = (c) => c >= 52;
/** @param {number} c */
export const rankOf = (c) => (isJoker(c) ? JOKER : c % 13);
/** @param {number} c */
export const suitOf = (c) => (isJoker(c) ? -1 : Math.floor(c / 13));
/** @param {number} c */
export const cardName = (c) => (isJoker(c) ? '🃏' : `${SUITS[suitOf(c)]}${RANKS[rankOf(c)]}`);

// 手札の並び順(弱い順。同じ数字はマーク順)
/**
 * @param {number} a
 * @param {number} b
 */
export const byStrength = (a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b);

// ---- 入れるルール ----
//
// `on` は既定値。「これだけ入っていれば大富豪として成立する」ところに置く。
// opts を持つものは入/切ではなく、並んだ値から1つ選ぶ。
// needs は「これが入っていないと働かない」相手(画面で沈めて見せる)。
/** @type {import('../island.d.ts').DfgRuleDef[]} */
export const RULES = [
  { id: 'kaidan', group: 'basic', name: '階段', on: true, desc: '同じマークの連番3枚以上を、ひとまとまりで出せる' },
  { id: 'kakumei', group: 'basic', name: '革命', on: true, desc: '同じ数字4枚(階段なら5枚)で、強さが逆さになる' },
  { id: 'shibari', group: 'basic', name: 'しばり', on: false, desc: '同じマークが続けて出ると、場が流れるまでそのマークしか出せない' },
  { id: 'down', group: 'basic', name: 'ダウンナンバー', on: false, desc: '1枚の場には、同じマークなら1つ弱い札も出せる(♦10 に ♦9)' },
  { id: 'miyakoochi', group: 'basic', name: '都落ち', on: false, desc: '大富豪が1番に上がれなかったら、その場で大貧民になる' },
  { id: 'koukan', group: 'basic', name: 'カード交換', on: true, desc: '2回戦から、大貧民は強い札を大富豪へ渡す(大富豪は好きな札を返す)' },

  { id: 'gotobashi', group: 'number', name: '5飛ばし', on: false, desc: '5を出すと、その枚数だけ次の人を飛ばす' },
  { id: 'rokuro', group: 'number', name: 'ろくろ首', on: false, desc: '6を2枚で出すと場が流れ、続けて自分から出せる' },
  { id: 'watashi7', group: 'number', name: '7渡し', on: false, desc: '7を出すと、その枚数だけ手札を次の人へ渡す' },
  { id: 'kiri8', group: 'number', name: '8切り', on: true, desc: '8を含めて出すと場が流れ、続けて自分から出せる' },
  { id: 'reverse9', group: 'number', name: '9リバース', on: false, desc: '9を出すと、順番が逆回りになる' },
  { id: 'kyukyu', group: 'number', name: '救急車', on: false, desc: '9を2枚で出すと場が流れ、続けて自分から出せる' },
  { id: 'sute10', group: 'number', name: '10捨て', on: false, desc: '10を出すと、その枚数だけ手札を捨てられる' },
  { id: 'jback', group: 'number', name: '11バック', on: false, desc: 'J を出すと、場が流れるまで強さが逆さになる' },
  { id: 'bomber12', group: 'number', name: '12ボンバー', on: false, desc: 'Q を出すと、その枚数だけ数字を指名し、全員がその数字を全部捨てる(クイーンボンバー)' },

  { id: 'joker', group: 'joker', name: 'ジョーカーの枚数', on: 2, opts: [[0, 'なし'], [1, '1枚'], [2, '2枚']], desc: '山札に入れるジョーカーの数' },
  { id: 'jokerFx', group: 'joker', name: 'ジョーカーの効果', on: false, desc: '混ぜたジョーカーも、その数字の1枚として効果に数える(7とジョーカーなら2枚渡す)' },
  { id: 'spade3', group: 'joker', name: 'スペ3返し', on: true, desc: 'ジョーカー1枚だけの場には ♠3 で返せる' },

  { id: 'kin2', group: 'finish', name: '2あがり禁止', on: false, desc: '2 を出して上がると反則負け(いちばん下になる)' },
  { id: 'kinJoker', group: 'finish', name: 'ジョーカーあがり禁止', on: false, desc: 'ジョーカーを出して上がると反則負け' },
  { id: 'kinS3', group: 'finish', needs: 'spade3', name: 'スペ3あがり禁止', on: false, desc: 'スペ3返しで上がると反則負け' },
  { id: 'kin8', group: 'finish', needs: 'kiri8', name: '8切りあがり禁止', on: false, desc: '8切りで上がると反則負け' },
  { id: 'kin7', group: 'finish', needs: 'watashi7', name: '7渡しあがり禁止', on: false, desc: '7を出して、または7渡しで手札が無くなると反則負け' },
  { id: 'kin10', group: 'finish', needs: 'sute10', name: '10捨てあがり禁止', on: false, desc: '10を出して、または10捨てで手札が無くなると反則負け' },
  { id: 'kin11', group: 'finish', needs: 'jback', name: '11バックあがり禁止', on: false, desc: 'J を出して上がると反則負け' },
  { id: 'kin12', group: 'finish', needs: 'bomber12', name: '12ボンバーあがり禁止', on: false, desc: 'Q を出して、または自分のボンバーで手札が無くなると反則負け' },

  { id: 'cpu', group: 'flow', name: 'CPUの強さ', on: 'normal', opts: [['easy', '弱い'], ['normal', '普通'], ['hard', '強い']], desc: '席に入れた CPU の打ちかた' },
  { id: 'limit', group: 'flow', name: '持ち時間', on: 45, opts: [[15, '15秒'], [30, '30秒'], [45, '45秒'], [60, '60秒'], [90, '90秒']], desc: '過ぎると、代わりに弱い手が打たれる' },
  { id: 'start', group: 'flow', name: 'スタート', on: 'dia3', opts: [['dia3', '♦3'], ['spade3', '♠3'], ['random', 'ランダム']], desc: '1回戦で最初に出す人。♦3・♠3 はその札を持つ人。2回戦からは大貧民' },
  { id: 'sekigae', group: 'flow', name: '席替え', on: 'off', opts: [['off', 'なし'], ['random', 'ランダム'], ['rank', '順位順']], desc: '回が始まるたびに、座る順番を入れ替える' },
  { id: 'agari', group: 'flow', name: 'あがり流し', on: false, desc: '誰かが上がると場が流れ、次の人から好きな札を出せる' },
  { id: 'passLimit', group: 'flow', name: 'パス制限', on: true, desc: '一度パスすると、場が流れるまで出せない。切ると、次に回ってきたときまた出せる' },
];

/** 画面での見出し */
export const RULE_GROUPS = [
  ['basic', '基本のルール'], ['number', '数字の効果'], ['joker', 'ジョーカー'],
  ['finish', '禁止あがり'], ['flow', 'ゲームの進行'],
];

export const RULE_IDS = RULES.map((r) => r.id);

export function defaultRules() {
  /** @type {DfgRules} */
  const out = {};
  for (const r of RULES) out[r.id] = r.on;
  return out;
}

// 知らない名前や壊れた値が来ても遊べるように、表にあるものだけを拾う
/**
 * @param {any} src
 * @returns {DfgRules}
 */
export function cleanRules(src) {
  const out = defaultRules();
  if (!src || typeof src !== 'object') return out;
  for (const r of RULES) {
    if (!(r.id in src)) continue;
    if (!r.opts) out[r.id] = !!src[r.id];
    else if (r.opts.some(([v]) => v === src[r.id])) out[r.id] = src[r.id];
  }
  // 禁止あがりが1つにまとまっていたころの設定
  if (src.kinshi) for (const id of ['kin2', 'kinJoker', 'kin8', 'kinS3']) if (!(id in src)) out[id] = true;
  return out;
}

// ---- 称号 ----

/** @type {DfgTitle[]} */
export const TITLES = ['daifugo', 'fugo', 'heimin', 'hinmin', 'daihinmin'];
/** @type {Record<string, string>} */
export const TITLE_JP = {
  daifugo: '大富豪', fugo: '富豪', heimin: '平民', hinmin: '貧民', daihinmin: '大貧民',
};
/** @param {string} id */
export const titleJp = (id) => TITLE_JP[id] ?? '';

// 上がった順から称号を決める。人数が少ないと真ん中が無くなる。
//   2人 … 大富豪 / 大貧民
//   3人 … 大富豪 / 平民 / 大貧民
//   4人〜… 大富豪 / 富豪 / 平民… / 貧民 / 大貧民
/**
 * @param {number[]} order
 * @returns {DfgTitles}
 */
export function titlesFor(order) {
  const n = order.length;
  /** @type {DfgTitles} */
  const out = {};
  order.forEach((pid, i) => {
    if (i === 0) out[pid] = 'daifugo';
    else if (i === n - 1) out[pid] = 'daihinmin';
    else if (n >= 4 && i === 1) out[pid] = 'fugo';
    else if (n >= 4 && i === n - 2) out[pid] = 'hinmin';
    else out[pid] = 'heimin';
  });
  return out;
}

// 交換で何枚やり取りするか
/** @param {DfgTitle} title */
export function swapCount(title) {
  if (title === 'daifugo' || title === 'daihinmin') return 2;
  if (title === 'fugo' || title === 'hinmin') return 1;
  return 0;
}

// 交換の相手(富む側 ↔ 貧しい側)
/** @type {Partial<Record<DfgTitle, DfgTitle>>} */
const SWAP_PAIR = { daifugo: 'daihinmin', fugo: 'hinmin', daihinmin: 'daifugo', hinmin: 'fugo' };

// ---- 出す札の「形」 ----
//
// 戻り値 { kind, n, rank, suits } または null(出せない組み合わせ)。
//   kind … 'set'(同じ数字。1枚もこれ)/ 'seq'(階段)
//   rank … 強さくらべに使う数字。階段は上の端
//   suits… ジョーカーを除いたマークの並び(しばりが見る)
/**
 * @param {number[]} cards
 * @param {DfgRules} [rules]
 * @returns {DfgPlay | null}
 */
export function classify(cards, rules = {}) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  if (cards.some((c) => !Number.isInteger(c) || c < 0 || c >= DECK)) return null;
  if (new Set(cards).size !== cards.length) return null;
  const plain = cards.filter((c) => !isJoker(c));
  const n = cards.length;
  const suits = plain.map(suitOf).sort((a, b) => a - b);

  // 同じ数字(ジョーカーは何にでもなる)。1枚もここに入る
  if (new Set(plain.map(rankOf)).size <= 1) {
    // ジョーカーだけなら、いちばん強い組として扱う
    const rank = plain.length ? rankOf(plain[0]) : JOKER;
    return { kind: 'set', n, rank, suits };
  }

  // 階段。同じマークで、ジョーカーが隙間をちょうど埋められること
  if (!rules.kaidan || n < 3) return null;
  if (new Set(suits).size !== 1) return null;
  const rs = plain.map(rankOf).sort((a, b) => a - b);
  if (new Set(rs).size !== rs.length) return null;
  const lo0 = rs[0];
  const hi0 = rs[rs.length - 1];
  // 幅が n を超えていたら、ジョーカーを何枚足しても連番にならない
  if (hi0 - lo0 > n - 1) return null;
  // ジョーカーは端を伸ばすのにも使えるので、**いちばん上まで伸ばした形**を採る
  // ── 出す側にとっていちばん強い読み方になる。
  const hi = Math.min(12, Math.max(hi0, lo0 + n - 1));
  if (hi - n + 1 > lo0) return null;   // 下の端が手札からはみ出す
  return { kind: 'seq', n, rank: hi, suits };
}

// その手が「どの数字を何枚出したか」。効果(7渡し・8切り…)はこれで数える。
// ジョーカーは、ふつうは数えない。ジョーカーの効果を入れると、
// 埋めている数字の1枚として数える。
/**
 * @param {DfgRules} rules
 * @param {DfgPlay} play
 * @param {number[]} cards
 */
export function effectRanks(rules, play, cards) {
  if (!rules.jokerFx) return cards.filter((c) => !isJoker(c)).map(rankOf);
  if (play.kind === 'seq') return Array.from({ length: play.n }, (_, i) => play.rank - i);
  return play.rank === JOKER ? [] : cards.map(() => play.rank);
}

/**
 * @param {DfgBoard} st
 * @param {DfgPlay} play
 * @param {number[]} cards
 * @param {string} label
 */
const countOf = (st, play, cards, label) =>
  effectRanks(st.rules, play, cards).filter((r) => r === R[label]).length;

// ---- 強さくらべ ----

// いま強さが逆さかどうか。革命とJバックは重なると打ち消し合う
/** @param {{ revolution: boolean, jback: boolean }} st */
export function reversed(st) {
  return !!st.revolution !== !!st.jback;
}

// a が b より強いか。**ジョーカーは革命の影響を受けない**(常に最強)
/**
 * @param {number} a
 * @param {number} b
 * @param {boolean} rev
 */
function stronger(a, b, rev) {
  if (a === JOKER || b === JOKER) return a === JOKER && b !== JOKER;
  return rev ? a < b : a > b;
}

// ♠3 返し(ジョーカー1枚だけの場に ♠3 を出す)か
/**
 * @param {DfgBoard} st
 * @param {DfgPlay | null} field
 * @param {DfgPlay} play
 * @param {number[]} cards
 */
function isSpade3Return(st, field, play, cards) {
  return !!st.rules.spade3 && !!field && field.n === 1 && field.rank === JOKER
    && play.n === 1 && cards[0] === SPADE3;
}

// ダウンナンバー(1枚の場に、同じマークの1つ弱い札)か。
// 強さが逆さのときは「1つ弱い」も逆を向く
/**
 * @param {DfgBoard} st
 * @param {DfgPlay} field
 * @param {DfgPlay} play
 */
function isDown(st, field, play) {
  if (!st.rules.down || field.n !== 1 || play.n !== 1) return false;
  if (field.rank === JOKER || play.rank === JOKER || field.suits[0] !== play.suits[0]) return false;
  return play.rank === field.rank + (reversed(st) ? 1 : -1);
}

// 場に出せるか。field が null なら何でも出せる(場が流れている)
/**
 * @param {DfgBoard} st
 * @param {DfgPlay} play
 * @param {number[]} cards
 */
export function beatsField(st, play, cards) {
  const f = st.field;
  if (!f) return true;
  if (isSpade3Return(st, f, play, cards)) return true;
  if (f.kind !== play.kind || f.n !== play.n) return false;
  if (isDown(st, f, play)) return true;
  return stronger(play.rank, f.rank, reversed(st));
}

// しばりに合っているか
/**
 * @param {DfgBoard} st
 * @param {DfgPlay} play
 */
export function fitsShibari(st, play) {
  if (!st.shibari) return true;
  return sameSuits(st.shibari, play.suits);
}

// この手で場が流れるか。流れるなら、そのわけを返す。
// **field は「出す前の場」を渡すこと** ── 出したあとの場を渡すと
// スペ3返しが自分自身と比べられて、いつまでも成立しない。
/**
 * @param {DfgBoard} st
 * @param {DfgPlay | null} field
 * @param {DfgPlay} play
 * @param {number[]} cards
 */
export function clearsField(st, field, play, cards) {
  if (isSpade3Return(st, field, play, cards)) return 'spade3';
  if (st.rules.kiri8 && countOf(st, play, cards, '8')) return 'kiri8';
  if (play.kind === 'set' && play.n === 2) {
    if (st.rules.rokuro && countOf(st, play, cards, '6') === 2) return 'rokuro';
    if (st.rules.kyukyu && countOf(st, play, cards, '9') === 2) return 'kyukyu';
  }
  return null;
}

// 禁止上がりに触れるか(その手で手札が空になるときだけ見る)。
// 触れていれば**反則負け**の理由を返す(公式どおり、いちばん下へ落とす)。
//
// 一度は「出せない手」にしてみたが、それだと手札の最後の1枚が禁止札の人
// どうしで、場が流れたまま永久にパスし合う盤面ができる。出させて落とす
// ほうが必ず終わるし、公式の扱いでもある。UI は出す前に警告を出すこと。
//
// field は「出す前の場」。8切り・♠3返しの判定に要る。
/**
 * @param {DfgBoard} st
 * @param {DfgPlay} play
 * @param {number[]} cards
 * @param {DfgPlay | null} [field]
 */
export function forbiddenFinish(st, play, cards, field = st.field) {
  const { rules } = st;
  if (rules.kinJoker && cards.some(isJoker)) return 'ジョーカーで上がると反則';
  if (rules.kin2 && cards.some((c) => rankOf(c) === R['2'])) return '2 で上がると反則';
  const cut = clearsField(st, field, play, cards);
  if (rules.kinS3 && cut === 'spade3') return '♠3 返しで上がると反則';
  if (rules.kin8 && cut === 'kiri8') return '8切りで上がると反則';
  /** @type {(rule: string, ban: string, label: string) => boolean} */
  const hit = (rule, ban, label) => !!rules[rule] && !!rules[ban] && countOf(st, play, cards, label) > 0;
  if (hit('watashi7', 'kin7', '7')) return FOUL.give;
  if (hit('sute10', 'kin10', '10')) return FOUL.discard;
  if (hit('jback', 'kin11', 'J')) return '11バックで上がると反則';
  if (hit('bomber12', 'kin12', 'Q')) return FOUL.bomb;
  return null;
}

const FOUL = {
  give: '7渡しで上がると反則', discard: '10捨てで上がると反則', bomb: '12ボンバーで上がると反則',
};
/** 出したあとの選びで手札が尽きたときに見る禁止あがり */
const STEP_BAN = { give: 'kin7', discard: 'kin10', bomb: 'kin12' };

// その手を出すと、反則負けになるか(出す前の警告と CPU が使う)。
// 7渡し・10捨てで残りが全部無くなる場合も含む ── 選ぶ余地なく上がってしまう
/**
 * @param {DfgBoard} st
 * @param {number[]} hand
 * @param {number[]} cards
 */
export function finishFoul(st, hand, cards) {
  const play = classify(cards, st.rules);
  if (!play) return null;
  let rest = hand.length - cards.length;
  if (rest === 0) return forbiddenFinish(st, play, cards);
  if (st.rules.watashi7) {
    rest -= countOf(st, play, cards, '7');
    if (rest <= 0) return st.rules.kin7 ? FOUL.give : null;
  }
  if (st.rules.sute10) {
    rest -= countOf(st, play, cards, '10');
    if (rest <= 0) return st.rules.kin10 ? FOUL.discard : null;
  }
  return null;
}

// ---- 卓を作る ----

// players: 席の並び(円卓の順)。titles: 前回の称号(2回戦以降)
// shuffle: 札の切りかた。渡さなければ seed から切る(ひとり用・テスト)。
//   オンラインではサーバーが、種から読めない切りかたを渡す。
/**
 * @param {{ seed?: number, players: number[], rules?: DfgRules, titles?: DfgTitles | null, game?: number, shuffle?: ((deck: number[]) => number[]) | null }} opts
 * @returns {DfgState}
 */
export function createTable({
  seed = 1, players, rules = {}, titles = null, game = 1, shuffle = null,
}) {
  /** @type {DfgState} */
  const st = {
    seed: seed >>> 0 || 1,
    rng: seed >>> 0 || 1,
    rules: cleanRules(rules),
    players: [...players],
    game,
    hands: {},
    passed: {},
    field: null,
    lastPlayed: [],      // 直前に出した札(7渡しのあと 5飛ばしを数え直すのに要る)
    lead: null,          // 最後に場へ出した人(みんなパスしたらこの人から)
    turn: 0,             // players の添字
    dir: 1,              // 9リバース
    revolution: false,
    jback: false,
    shibari: null,
    out: [],             // 上がった順(下へ落とされた人はここに入れない)
    demoted: [],         // いちばん下へ落とされた人 { player, why, reason }
                         //   why: 'miyakoochi'(都落ち)/ 'foul'(禁止上がりの反則)
    titles: titles ? { ...titles } : null,   // 前回の称号
    swapped: {},         // 交換で「返した」人
    result: null,        // 決着したら { order, titles }
    awaiting: null,      // { type: 'exchange'|'give'|'discard', player, count, to? }
    pendingClear: null,  // 場が流れる手だが、先に7渡し/10捨て/ボンバーを選んでもらっている
    steps: [],           // 出したあとに選ぶことの残り(7渡し → 10捨て → ボンバー)
    phase: 'playing',
    log: [],
  };
  reseat(st);
  deal(st, shuffle);
  // 交換のある回は、まず交換から
  if (st.rules.koukan && st.titles && players.length >= 2) {
    st.phase = 'exchange';
    autoGiveUp(st);
    st.awaiting = nextExchange(st);
    if (!st.awaiting) startPlay(st);
  } else {
    startPlay(st);
  }
  return st;
}

/** @param {DfgState} st */
function draw(st) {
  const [s, v] = rngNext(st.rng);
  st.rng = s;
  return v;
}

// 席替え。座る順番は手番の順番でもある
/** @param {DfgState} st */
function reseat(st) {
  const { titles } = st;
  if (st.rules.sekigae === 'random') {
    for (let i = st.players.length - 1; i > 0; i--) {
      const j = Math.floor(draw(st) * (i + 1));
      [st.players[i], st.players[j]] = [st.players[j], st.players[i]];
    }
  } else if (st.rules.sekigae === 'rank' && titles) {
    st.players.sort((a, b) => TITLES.indexOf(titles[a]) - TITLES.indexOf(titles[b]));
  }
}

/**
 * @param {DfgState} st
 * @param {((deck: number[]) => number[]) | null} shuffle
 */
function deal(st, shuffle) {
  let deck = [];
  const size = 52 + Number(st.rules.joker);
  for (let i = 0; i < size; i++) deck.push(i);
  if (shuffle) {
    deck = shuffle(deck);
  } else {
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(draw(st) * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
  }
  for (const p of st.players) st.hands[p] = [];
  deck.forEach((c, i) => st.hands[st.players[i % st.players.length]].push(c));
  for (const p of st.players) st.hands[p].sort(byStrength);
}

// 貧しいほうは選べない ── 強い札から決まった枚数を自動で渡す(公式どおり)
/** @param {DfgState} st */
function autoGiveUp(st) {
  const { titles } = st;
  if (!titles) return;
  for (const p of st.players) {
    const t = titles[p];
    if (t !== 'daihinmin' && t !== 'hinmin') continue;
    const to = st.players.find((q) => titles[q] === SWAP_PAIR[t]);
    if (to == null) continue;
    const give = [...st.hands[p]].sort((a, b) => rankOf(b) - rankOf(a)).slice(0, swapCount(t));
    move(st, p, to, give);
    st.log.push({ t: 'swap', from: p, to, n: give.length, forced: true });
  }
}

// 富むほうが返す番。まだ返していない人がいれば、その待ちを返す
/**
 * @param {DfgState} st
 * @returns {DfgAwaiting | null}
 */
function nextExchange(st) {
  const { titles } = st;
  if (!titles) return null;
  for (const t of TITLES.slice(0, 2)) {   // 大富豪・富豪
    const p = st.players.find((q) => titles[q] === t);
    if (p == null || st.swapped[p]) continue;
    const to = st.players.find((q) => titles[q] === SWAP_PAIR[t]);
    if (to == null) continue;   // 相手が居ないなら返す必要もない
    return { type: 'exchange', player: p, count: swapCount(t), to };
  }
  return null;
}

/**
 * @param {DfgState} st
 * @param {number} from
 * @param {number} to
 * @param {number[]} cards
 */
function move(st, from, to, cards) {
  st.hands[from] = st.hands[from].filter((c) => !cards.includes(c));
  st.hands[to] = [...st.hands[to], ...cards].sort(byStrength);
}

// 最初に出す人。1回戦は決めた札(ふつうは ♦3)を持っている人、2回戦からは前回の大貧民
/** @param {DfgState} st */
function startPlay(st) {
  st.phase = 'playing';
  st.awaiting = null;
  let first = 0;
  const { titles } = st;
  if (titles) {
    const last = st.players.findIndex((p) => titles[p] === 'daihinmin');
    if (last >= 0) first = last;
  } else {
    const key = st.rules.start === 'spade3' ? SPADE3 : DIA3;
    const who = st.rules.start === 'random'
      ? Math.floor(draw(st) * st.players.length)
      : st.players.findIndex((p) => st.hands[p].includes(key));
    if (who >= 0) first = who;
  }
  st.turn = first;
  st.lead = st.players[first];
}

// ---- 進行 ----

/**
 * @param {DfgState} st
 * @param {DfgAction} action
 */
export function dispatch(st, action) {
  const err = validate(st, action);
  if (err) return { error: err };
  return { state: apply(structuredClone(st), action) };
}

/**
 * @param {DfgState} st
 * @param {DfgAction} action
 */
export function validate(st, action) {
  if (!st || st.result) return '決着しています';
  const a = action ?? {};
  if (st.awaiting) {
    if (a.player !== st.awaiting.player) return 'あなたの番ではありません';
    const want = { exchange: 'EXCHANGE', give: 'GIVE', discard: 'DISCARD', bomb: 'BOMB' }[st.awaiting.type];
    if (a.type !== want) return 'いま選ぶのは別のものです';
    if (st.awaiting.type === 'bomb') {
      const ranks = Array.isArray(a.ranks) ? a.ranks : [];
      if (ranks.length !== st.awaiting.count) return `数字を${st.awaiting.count}つ 選んでください`;
      if (new Set(ranks).size !== ranks.length) return '同じ数字は選べません';
      if (!ranks.every((r) => Number.isInteger(r) && r >= 0 && r < JOKER)) return '選べない数字です';
      return null;
    }
    const cards = a.cards ?? [];
    if (cards.length !== st.awaiting.count) return `${st.awaiting.count}枚 選んでください`;
    if (new Set(cards).size !== cards.length) return '同じ札は選べません';
    if (!cards.every((c) => st.hands[a.player]?.includes(c))) return '持っていない札です';
    return null;
  }
  if (a.player !== st.players[st.turn]) return 'あなたの番ではありません';
  if (a.type === 'PASS') {
    return st.field ? null : '場が流れているのでパスできません';
  }
  if (a.type !== 'PLAY') return `不明な操作: ${a.type}`;
  const cards = a.cards ?? [];
  if (!cards.length) return '札を選んでください';
  if (!cards.every((c) => st.hands[a.player]?.includes(c))) return '持っていない札です';
  const play = classify(cards, st.rules);
  if (!play) return 'その組み合わせでは出せません';
  if (!beatsField(st, play, cards)) return '場より強くありません';
  if (st.shibari && !fitsShibari(st, play)) return `しばり中です(${st.shibari.map((s) => SUITS[s]).join('')})`;
  // 禁止上がりはここでは止めない。出せるが反則負けになる(forbiddenFinish)
  return null;
}

/**
 * @param {DfgState} st
 * @param {DfgAction} action
 */
export function apply(st, action) {
  if (st.awaiting) return applyChoice(st, action);
  if (action.type === 'PASS') return applyPass(st);
  return applyPlay(st, action);
}

/**
 * @param {DfgState} st
 * @param {DfgAction} action
 */
function applyChoice(st, action) {
  const wait = /** @type {DfgAwaiting} */ (st.awaiting);
  const { player } = wait;
  const cards = action.cards ?? [];
  if (wait.type === 'exchange') {
    const { to } = wait;
    move(st, player, to, cards);
    st.swapped[player] = true;
    st.log.push({ t: 'swap', from: player, to, n: cards.length, forced: false });
    st.awaiting = nextExchange(st);
    if (!st.awaiting) startPlay(st);
    return st;
  }
  if (wait.type === 'give') {
    const { to } = wait;
    move(st, player, to, cards);
    st.log.push({ t: 'give', from: player, to, n: cards.length });
  } else if (wait.type === 'bomb') {
    const ranks = [...(action.ranks ?? [])];
    let n = 0;
    for (const p of st.players) {
      const keep = st.hands[p].filter((c) => !ranks.includes(rankOf(c)));
      n += st.hands[p].length - keep.length;
      st.hands[p] = keep;
    }
    st.log.push({ t: 'bomb', by: player, ranks, n });
  } else {
    st.hands[player] = st.hands[player].filter((c) => !cards.includes(c));
    st.log.push({ t: 'discard', by: player, n: cards.length });
  }
  st.awaiting = null;
  // 渡した・捨てた結果あがることがある。ボンバーでは何人もいっぺんに上がる
  const foul = st.rules[STEP_BAN[wait.type]] ? FOUL[wait.type] : null;
  settle(st, player, foul);
  if (st.result) return st;
  return afterPlay(st, player);
}

/** @param {DfgState} st */
function applyPass(st) {
  const me = st.players[st.turn];
  st.passed[me] = true;
  st.log.push({ t: 'pass', by: me });
  // **場を流すのは「最後に出した人以外が全員パスした」とき。**
  // 「自分以外」で見ると、最後に出した人が自分の札の上にもう一度出せてしまう。
  const others = activePlayers(st).filter((p) => p !== st.lead);
  if (others.length && others.every((p) => st.passed[p])) {
    clearField(st);
    return st;
  }
  if (!others.length) {
    clearField(st);
    return st;
  }
  advance(st, 1);
  return st;
}

/**
 * @param {DfgState} st
 * @param {DfgAction} action
 */
function applyPlay(st, action) {
  const me = action.player;
  const cards = [...(action.cards ?? [])];
  // validate を通った手だけが来るので、必ず組になっている
  const play = /** @type {DfgPlay} */ (classify(cards, st.rules));
  // **場を書き換える前に**、いまの場から決まるものを先に取る
  const before = st.field;
  const wasShibari = !!before && sameSuits(before.suits, play.suits);
  const cleared = clearsField(st, before, play, cards);
  const down = !!before && isDown(st, before, play);
  const has = (/** @type {string} */ label) => countOf(st, play, cards, label);

  st.hands[me] = st.hands[me].filter((c) => !cards.includes(c));
  st.field = { cards, kind: play.kind, n: play.n, rank: play.rank, suits: play.suits, by: me };
  st.lead = me;
  st.lastPlayed = cards;
  // パス制限を切っていると、誰かが出すたびにパスした人も戻ってこられる
  if (!st.rules.passLimit) st.passed = {};
  st.log.push({ t: 'play', by: me, cards });
  if (down) st.log.push({ t: 'down', by: me });

  // 革命(同じ数字4枚 / 階段5枚以上)
  const isKakumei = (play.kind === 'set' && play.n >= 4) || (play.kind === 'seq' && play.n >= 5);
  if (st.rules.kakumei && isKakumei) {
    st.revolution = !st.revolution;
    st.log.push({ t: 'kakumei', by: me, on: st.revolution });
  }
  // Jバック(場が流れるまで)
  if (st.rules.jback && has('J')) {
    st.jback = true;
    st.log.push({ t: 'jback', by: me });
  }
  // しばり(同じマークが続いた)
  if (st.rules.shibari && wasShibari) {
    st.shibari = [...play.suits];
    st.log.push({ t: 'shibari', suits: st.shibari });
  }
  // 9リバース
  if (st.rules.reverse9 && has('9')) {
    st.dir = -st.dir;
    st.log.push({ t: 'reverse', by: me });
  }

  // 禁止上がりに触れていたら、上がりではなく反則負け
  settle(st, me, st.hands[me].length ? null : forbiddenFinish(st, play, cards, before));
  if (st.result) return st;

  // 7渡し・10捨て・ボンバーは出したあとに選ぶ。上がった人はもう選ばない
  st.pendingClear = cleared;
  st.steps = [];
  if (st.hands[me].length) {
    if (st.rules.watashi7 && has('7')) st.steps.push({ type: 'give', count: has('7') });
    if (st.rules.sute10 && has('10')) st.steps.push({ type: 'discard', count: has('10') });
    if (st.rules.bomber12 && has('Q')) st.steps.push({ type: 'bomb', count: has('Q') });
  }
  return afterPlay(st, me);
}

// 次に選んでもらうこと。無ければ null
/**
 * @param {DfgState} st
 * @param {number} me
 * @returns {DfgAwaiting | null}
 */
function nextStep(st, me) {
  const left = st.hands[me].length;
  const step = left ? st.steps?.shift() : null;
  if (!step) return null;
  if (step.type === 'bomb') return { type: 'bomb', player: me, count: step.count };
  const count = Math.min(step.count, left);
  if (step.type === 'give') return { type: 'give', player: me, count, to: nextActive(st, me) };
  return { type: 'discard', player: me, count };
}

// 出したあと。選ぶことが残っていれば待ち、無ければ手番を送る
/**
 * @param {DfgState} st
 * @param {number} me
 */
function afterPlay(st, me) {
  st.awaiting = nextStep(st, me);
  if (st.awaiting) return st;
  st.steps = [];
  const why = st.pendingClear;
  st.pendingClear = null;
  if (why) {
    st.log.push({ t: 'clear', by: me, cut: why });
    clearField(st, me);
    return st;
  }
  // あがり流し: 出した人が上がったら、次の人から出し直す
  if (st.rules.agari && st.out.includes(me)) {
    st.log.push({ t: 'clear', by: me, cut: 'agari' });
    clearField(st, me);
    return st;
  }
  let step = 1;
  if (st.rules.gotobashi && st.field) step += countOf(st, st.field, st.field.cards, '5');
  advance(st, step);
  return st;
}

/**
 * @param {number[]} a
 * @param {number[]} b
 */
function sameSuits(a, b) {
  return a.length === b.length && a.every((s, i) => s === b[i]);
}

// 場を流す。next が居ればその人から、居なければ最後に出した人から
/**
 * @param {DfgState} st
 * @param {number | null} [next]
 */
function clearField(st, next = null) {
  st.field = null;
  st.passed = {};
  st.jback = false;
  st.shibari = null;
  if (!activePlayers(st).length) return;
  const who = next ?? st.lead;
  const at = who == null ? -1 : st.players.indexOf(who);
  // 上がってしまった人からは始められないので、その次へ送る
  st.turn = who != null && at >= 0 && st.hands[who].length > 0 ? at : indexOfNextActive(st, at);
}

/** @param {DfgState} st */
function activePlayers(st) {
  return st.players.filter((p) => st.hands[p].length > 0);
}

/**
 * @param {DfgState} st
 * @param {number} from
 */
function indexOfNextActive(st, from) {
  const n = st.players.length;
  for (let i = 1; i <= n; i++) {
    const at = ((from + i * st.dir) % n + n) % n;
    if (st.hands[st.players[at]].length > 0) return at;
  }
  return from;
}

/**
 * @param {DfgState} st
 * @param {number} me
 */
function nextActive(st, me) {
  return st.players[indexOfNextActive(st, st.players.indexOf(me))];
}

// step 人ぶん進める(5飛ばしで 2 以上になる)。
// 上がった人と、この場でパスした人は飛ばす。
/**
 * @param {DfgState} st
 * @param {number} step
 */
function advance(st, step) {
  const n = st.players.length;
  let at = st.turn;
  let moved = 0;
  for (let i = 1; i <= n * 4 && moved < step; i++) {
    at = ((at + st.dir) % n + n) % n;
    const p = st.players[at];
    if (st.hands[p].length === 0 || st.passed[p]) continue;
    moved++;
    // **5飛ばしで飛ばされた人は「この場ではパスした」ことにする。**
    // 席を素通りするだけにすると、一周して出した本人に手番が戻り、
    // 自分の札の上に自分で出す番ができてしまう(場も流れない)。
    if (moved < step) st.passed[p] = true;
  }
  st.turn = at;
}

// 手札が無くなった人を上がらせる。ボンバーでは何人もいっぺんに無くなるので、
// **出した本人が先、あとは手番の順**に数える。foul は本人の反則のわけ。
/**
 * @param {DfgState} st
 * @param {number} me
 * @param {string | null} foul
 */
function settle(st, me, foul) {
  const at = st.players.indexOf(me);
  const n = st.players.length;
  for (let i = 0; i < n; i++) {
    const p = st.players[((at + i * st.dir) % n + n) % n];
    if (st.hands[p].length || st.out.includes(p) || st.demoted.some((d) => d.player === p)) continue;
    if (p === me && foul) {
      fall(st, p, 'foul', foul);
      continue;
    }
    st.out.push(p);
    st.log.push({ t: 'out', by: p, place: st.out.length });
    // 都落ち: 前回の大富豪が1番に上がれなかった
    const { titles } = st;
    if (st.rules.miyakoochi && st.out.length === 1 && titles) {
      const king = st.players.find((q) => titles[q] === 'daifugo');
      if (king != null && king !== p && !st.demoted.some((d) => d.player === king)) fall(st, king, 'miyakoochi');
    }
  }
  checkFinish(st);
}

// いちばん下へ落とす(都落ち・反則負け)。手札は捨てて、その回から抜ける
/**
 * @param {DfgState} st
 * @param {number} me
 * @param {DfgWhy} why
 * @param {string | null} [reason]
 */
function fall(st, me, why, reason = null) {
  st.hands[me] = [];
  st.demoted.push({ player: me, why, reason });
  st.log.push({ t: why, by: me, reason });
}

/** @param {DfgState} st */
function checkFinish(st) {
  if (st.result) return;
  if (activePlayers(st).length <= 1) finish(st);
}

/** @param {DfgState} st */
function finish(st) {
  const down = st.demoted.map((d) => d.player);
  const rest = st.players.filter((p) => !st.out.includes(p) && !down.includes(p));
  const order = [...st.out, ...rest, ...down];
  st.result = { order, titles: titlesFor(order) };
  st.phase = 'ended';
  st.awaiting = null;
  st.log.push({ t: 'end', order });
}

// 席を立った人。手札は捨てて、いちばん下へ回す。
//
// **卓の途中で抜けられても回が壊れないようにする。** 抜けた人を残すと
// その人の番で永久に止まるし、消してしまうと順位が人数ぶん揃わない。
/**
 * @param {DfgState} st
 * @param {number} pid
 */
export function retire(st, pid) {
  if (!st || st.result) return st;
  if (!st.players.includes(pid)) return st;
  if (st.out.includes(pid) || st.demoted.some((d) => d.player === pid)) return st;
  const wasTurn = st.players[st.turn] === pid;
  const wasAwaited = st.awaiting?.player === pid;
  // 出したあとの 7渡し/10捨てを待っていたなら、そこは飛ばす
  // (選ぶ人がもう居ない)。8切りだけは効かせる。
  if (wasAwaited) {
    st.awaiting = null;
    st.steps = [];
  }
  st.passed[pid] = true;
  fall(st, pid, 'left');
  checkFinish(st);
  if (st.result) return st;
  if (st.pendingClear) {
    st.pendingClear = null;
    clearField(st, null);
    return st;
  }
  // 抜けたことで「残り全員パス」になっていれば場を流す
  if (st.field) {
    const others = activePlayers(st).filter((p) => p !== st.lead);
    if (!others.length || others.every((p) => st.passed[p])) {
      clearField(st);
      return st;
    }
  }
  if (wasTurn || wasAwaited) advance(st, 1);
  return st;
}

// ---- 出せる手 ----

// 空でない部分集合(1つの数字は多くても4枚なので数え上げてよい)
/**
 * @param {number[]} arr
 * @returns {number[][]}
 */
function subsets(arr) {
  const out = [];
  for (let mask = 1; mask < (1 << arr.length); mask++) {
    const pick = [];
    for (let i = 0; i < arr.length; i++) if (mask & (1 << i)) pick.push(arr[i]);
    out.push(pick);
  }
  return out;
}

// k 枚の組み合わせ
/**
 * @param {number[]} arr
 * @param {number} k
 * @returns {number[][]}
 */
function combos(arr, k) {
  if (k === 0) return [[]];
  return subsets(arr).filter((s) => s.length === k);
}

// いま出せる手を全部並べる。UI の「出せる札」と、先の CPU のために使う。
// 手札は多くても18枚なので、数え上げても十分速い。
/**
 * @param {DfgState} st
 * @param {number} pid
 */
export function legalPlays(st, pid) {
  if (!st || st.result || st.awaiting) return [];
  if (st.players[st.turn] !== pid) return [];
  return playsFor(st, st.hands[pid] ?? []);
}

// 手札と「場の様子」から、出せる手を数え上げる。
//
// **場の様子は viewFor が配るものでそのまま足りる。** 判定が読むのは
// rules / field / revolution / jback / shibari だけで、どれも席ごとの
// 中身に入っている ── 自分の手札しか知らないクライアントでも、
// サーバーと同じ答えが出せる(これが出せる札を光らせる仕組み)。
/**
 * @param {DfgBoard} view
 * @param {number[]} [hand]
 */
export function playsFor(view, hand = []) {
  const st = view;
  const jokers = hand.filter(isJoker);
  /** @type {number[][]} */
  const out = [];
  /** @param {number[]} cards */
  const tryAdd = (cards) => {
    if (!cards.length) return;
    const play = classify(cards, st.rules);
    if (!play) return;
    if (!beatsField(st, play, cards) || !fitsShibari(st, play)) return;
    out.push(cards);
  };

  // 同じ数字(ジョーカーを混ぜてもよい)。**どちらのジョーカーでも出せる**ので
  // 組み合わせを全部並べる ── 片方しか並べないと、もう1枚が UI で死んで見える。
  /** @type {Map<number, number[]>} */
  const byRank = new Map();
  for (const c of hand) {
    if (isJoker(c)) continue;
    if (!byRank.has(rankOf(c))) byRank.set(rankOf(c), []);
    byRank.get(rankOf(c))?.push(c);
  }
  const jokerPicks = [[], ...subsets(jokers)];
  for (const group of byRank.values()) {
    for (const pick of subsets(group)) {
      for (const js of jokerPicks) tryAdd([...pick, ...js]);
    }
  }
  for (const js of subsets(jokers)) tryAdd(js);   // ジョーカーだけの組

  // 階段
  if (st.rules.kaidan) {
    for (let s = 0; s < 4; s++) {
      const have = new Set(hand.filter((c) => suitOf(c) === s).map(rankOf));
      for (let lo = 0; lo <= 12; lo++) {
        for (let n = 3; lo + n - 1 <= 12; n++) {
          const want = [];
          let need = 0;
          for (let r = lo; r < lo + n; r++) {
            if (have.has(r)) want.push(s * 13 + r);
            else need++;
          }
          if (need > jokers.length) break;
          for (const js of combos(jokers, need)) tryAdd([...want, ...js]);
        }
      }
    }
  }
  return out;
}

// その席から見た卓。**他人の手札は枚数だけ**にする。
// 通信に乗るのはこれだけなので、ここが伏せ処理の全て。
//
// **戻り値は、そのまま判定の st として渡せる。** beatsField / fitsShibari /
// forbiddenFinish / playsFor が読むもの(rules・field・revolution・jback・
// shibari)を全部入れてあるので、クライアントは自分の手札だけで
// 「出せるか」をサーバーと同じ答えで出せる。項目を減らすときは、
// この約束が崩れていないか確かめること。
/**
 * @param {DfgState} st
 * @param {number} pid
 */
export function viewFor(st, pid) {
  if (!st) return null;
  /** @type {Record<number, number>} */
  const counts = {};
  for (const p of st.players) counts[p] = st.hands[p].length;
  return {
    game: st.game,
    rules: { ...st.rules },
    players: [...st.players],
    counts,
    hand: [...(st.hands[pid] ?? [])],
    field: st.field ? { ...st.field, cards: [...st.field.cards], suits: [...st.field.suits] } : null,
    turn: st.players[st.turn] ?? null,
    passed: { ...st.passed },
    dir: st.dir,
    revolution: st.revolution,
    jback: st.jback,
    reversed: reversed(st),
    shibari: st.shibari ? [...st.shibari] : null,
    out: [...st.out],
    demoted: st.demoted.map((d) => ({ ...d })),
    titles: st.titles ? { ...st.titles } : null,
    phase: st.phase,
    // 待ちは「誰が何枚選ぶか」だけ配る。選ぶ中身は本人の手札にしかない
    awaiting: st.awaiting ? { ...st.awaiting } : null,
    result: st.result
      ? { order: [...st.result.order], titles: { ...st.result.titles } }
      : null,
    log: st.log.slice(-12),
  };
}
