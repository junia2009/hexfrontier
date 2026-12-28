// @ts-check
// 島の「歩ける地面」の判定。
//
// THREE を使わない純粋な計算にしてあるので、node --test で検証できる
// (盤の幾何を1つ間違えると、海の上を歩けたり島の真ん中に穴が空いたりする)。

/** @import { FishingSpot, GroundAt, Obstacle, Place, TableSeat, WatchPost, XY, XZ } from '../island.d.ts' */
/** @import { GameState } from '../types.d.ts' */

import { LAYOUT } from '../rules/board.js';
import { isLandHex } from '../rules/sea.js';
import { s as sc } from './scale.js';
import { ARCHERY_MODES } from './archery.js';
import { TILE_TOP, SEA_Y, surfaceHeight, tokenRadius, tokenTop, hexCenter } from '../terrain.js';

export { hexCenter };

// ---- 盤の幾何(board3d.js と同じ計算。歩ける範囲の判定に使う)----

// ヘックスの中心は terrain.js が持っている(地表の高さと同じ幾何を使うため)。
// ここからも読めるように再輸出してある(上の export { hexCenter })。

// 六角形の内接円半径と、辺の法線3本。点がヘックスの中かを厳密に見るのに使う。
function hexMetrics() {
  const hid = LAYOUT.hexIds[0];
  const c = hexCenter(hid);
  const v0 = LAYOUT.vertices[LAYOUT.hexVertices[hid][0]];
  const R = Math.hypot(v0.x - c.x, v0.y - c.y);      // 外接円
  const inR = R * Math.cos(Math.PI / 6);             // 内接円
  const th0 = Math.atan2(v0.y - c.y, v0.x - c.x);
  // 辺の法線は頂点から30°ずらして60°おき。3本見れば足りる(対辺は符号違い)
  const normals = [0, 1, 2].map((k) => {
    const a = th0 + Math.PI / 6 + (k * Math.PI) / 3;
    return { x: Math.cos(a), y: Math.sin(a) };
  });
  return { R, inR, normals };
}

// 歩ける(=陸の)ヘックス。海に踏み出すと落ちる。
/**
 * @param {GameState} state
 * @returns {{ hid: string, c: XY }[]}
 */
function landHexes(state) {
  const land = [];
  for (const hid of state.board.hexIds) {
    if (state.mode === 'sea' && !isLandHex(state.board, hid)) continue;
    land.push({ hid, c: hexCenter(hid) });
  }
  return land;
}

// 歩ける地面の判定を、その対戦の盤から作る。
// 戻り値: (x, z) => { y, ok }
//
// y は**見えている地面の高さ**。タイルの上面(TILE_TOP)は平らだが、
// その上に地形の起伏と数字トークンが載っている(terrain.js)。平らな
// TILE_TOP に立たせていたころは、盛り上がったところで足が地面に埋まり、
// トークンの上では膝まで潜っていた。
/**
 * @param {GameState} state
 * @returns {GroundAt}
 */
export function makeGround(state) {
  const { R, inR, normals } = hexMetrics();
  const land = landHexes(state);
  // 円盤の大きさと厚みは盤の広さで決まる。毎フレーム測り直さない
  const token = { r: tokenRadius(state.board), top: tokenTop(state.board) };
  /**
   * @param {XY} p
   * @param {XY} c
   */
  const inside = (p, c) => {
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    if (dx * dx + dy * dy > R * R) return false; // 外接円で早く落とす
    return normals.every((n) => Math.abs(dx * n.x + dy * n.y) <= inR + 1e-6);
  };
  return (x, z) => {
    const p = { x, y: z };
    for (const t of land) {
      if (!inside(p, t.c)) continue;
      return {
        y: TILE_TOP + surfaceHeight(state.board, t.hid, x, z, token),
        ok: true,
        hexId: t.hid,
      };
    }
    return { y: TILE_TOP, ok: false, hexId: null };
  };
}

// ---- 島の中心の受付 ----
//
// 見た目は desk.js(THREE を使う)だが、**寸法はここに置く**。
// 降り立つ輪との前後関係がこのファイルの中で完結して、テストからも読める
// (desk.js を import すると three が要るので、CI のテストから触れない)。
export const DESK_RADIUS = sc(0.2);  // ぶつかる大きさ
// この距離まで近づいたらエントリーできる
export const DESK_REACH = sc(0.5);
// 受付のまわりを片付ける広さ(木も岩も無い広場にする)。
// **降り立つ輪(0.62)より広く**取ること ── 輪の上に木が残っていると、
// そこに降りた人が最初から木に埋まる。
export const DESK_CLEAR = sc(0.95);

// ---- 円卓(大富豪の島)----
//
// 受付の台の代わりに、島の中心へ円卓を据える島がある。台と同じ扱いに
// してあるので(近づくとパネルが開く)、寸法もここに並べておく。
//
// **腰かけの輪は、降り立つ輪(SPAWN_RING)より内側**に置くこと。
// 外に出すと、島に降りた人がいきなり誰かの席に立っていることになる。
export const TABLE_RADIUS = sc(0.30);   // 天板の半径(ぶつかる大きさでもある)
export const SEAT_R = sc(0.50);         // 腰かけを並べる輪の半径
export const TABLE_CLEAR = sc(1.35);    // 卓のまわりを片付ける広さ
// 卓に「着いている」と見なす距離。**腰かけの輪より外、降り立つ輪より内**。
//   腰かけより内だと … 席を立った人が卓から離れた扱いになり、
//                      結果のあと「もう一度」が押せない
//   降り立つ輪より外だと … 島に降りた瞬間から受付のパネルが開きっぱなしになる
// test/minigame.test.js がこの前後関係を見張っている。
export const TABLE_REACH = sc(0.56);

// 円卓を囲む席。n 人を輪の上に等間隔で並べ、それぞれ卓のほうを向かせる。
// **席0は手前(-z)**。島の中心から見て正面に人が座る。
/**
 * @param {XZ} center
 * @param {number} n
 * @returns {TableSeat[]}
 */
export function tableSeats(center, n) {
  const out = [];
  const total = Math.max(1, n);
  for (let i = 0; i < total; i++) {
    const a = Math.PI + (i / total) * Math.PI * 2;
    const x = center.x + Math.sin(a) * SEAT_R;
    const z = center.z + Math.cos(a) * SEAT_R;
    // 卓の中心を向く。walker の facing と同じ atan2(dx, dz)
    out.push({ x, z, face: Math.atan2(center.x - x, center.z - z), angle: a });
  }
  return out;
}

// 席ごとに散らす輪の半径。人まわりの長さなので縮尺を掛ける(scale.js)。
// **受付の手の届く範囲(DESK_REACH)より外に出すこと** ── でないと、
// 島に降りた瞬間から受付のパネルが開きっぱなしになる。
// 両方に同じ縮尺が掛かるので、この前後関係は縮尺を変えても保たれる。
export const SPAWN_RING = sc(0.62);
// 散策部屋の席数。輪を何等分するか。
const SPAWN_SEATS = 8;

// 島のどこから歩き始めるか(陸のヘックスの中心で、いちばん中央寄り)。
//
// seat を渡すと、その席のぶんだけ輪の上にずらす。散策部屋では全員が
// 同じ一点に立つと、名札だけが重なって「誰も居ないのに名前がある」ように
// 見えるので、入った時点で少し離しておく。
// ずらした先が海なら中心のまま(小さい島で輪がはみ出すことがある)。
/**
 * @param {GameState} state
 * @param {number | null} [seat]
 * @returns {XY}
 */
export function spawnPoint(state, seat = null) {
  let best = null;
  for (const { c } of landHexes(state)) {
    const d = Math.hypot(c.x, c.y);
    if (!best || d < best.d) best = { d, c };
  }
  const c = best ? best.c : { x: 0, y: 0 };
  if (seat == null) return c;
  const a = (seat % SPAWN_SEATS) * ((Math.PI * 2) / SPAWN_SEATS);
  const p = { x: c.x + Math.cos(a) * SPAWN_RING, y: c.y + Math.sin(a) * SPAWN_RING };
  return makeGround(state)(p.x, p.y).ok ? p : c;
}

// ---- 竜の棲む山 ----

// ドラゴンの島で、竜が棲んでいるヘックスの中心。
//
// 場所を決めているのは対戦のルール(rules/dragon.js の dragonNestHex ──
// いちばん出目のいい山)。散策でもそこに竜が居るし、大会が始まればそこから
// 飛び立つ。**受付(島の中心)とは別**で、こちらは「島の住人の居場所」。
//
// サーバーもクライアントもこの1本を通すこと ── 別々に求めると、
// 画面では山に居る竜が、当たり判定では広場から飛んでくることになる。
// 竜の居ない島では null。
/**
 * @param {GameState} state
 * @returns {XY | null}
 */
export function nestPoint(state) {
  const hid = state?.dragon?.nestHex;
  if (hid == null) return null;
  const c = hexCenter(hid);
  return { x: c.x, y: c.y };
}

// 竜が棲んでいるヘックス。距離ではなく**この山に足を踏み入れたか**で
// 目を覚まさせる。
//
// 距離で見ると島ごとに意味が変わってしまう ── 巣が受付の隣に来る島では
// (中心から 1.73、隣のヘックスの中心までの距離)、広場に立っているだけで
// 竜が起きたままになる。「自分の山に人が登ってきた」なら、島の形が
// どうであれ同じ意味になる。
/**
 * @param {GameState} state
 * @returns {string | null}
 */
export function nestHexOf(state) {
  return state?.dragon?.nestHex ?? null;
}

// 大会の「主」がどこから現れるか(いまは竜だけ)。
// 住んでいる場所があればそこ、無ければ島の中心。サーバーの primeMeet が
// ここを通す ── 分岐を Durable Object の中に置くとテストから触れない。
/** @param {GameState} state */
export function meetHome(state) {
  return nestPoint(state) ?? spawnPoint(state);
}

// ---- 射場の板(櫓の足もと)----
//
// **板は海へせり出している。** 陸のヘックスだけで歩ける場所を決めていると、
// 見えている板の上を踏み抜けて海に落ちる(実機で「ここ地面がない」と
// 報告された)。板の上は歩けることにする。
//
// 半径は archery-fx.js の敷く板と同じでなければならない ── あちらが
// ここを読む(2か所に書くと、見た目と足場がずれる)。
export const POST_DECK_R = 0.36;

// 板を支える杭の長さ。**水面より下まで**差し込む ── 板は海へせり出して
// いるので、支えが無いと板が宙に浮いて見える(「梁が下まで伸びてない。
// 物理的におかしい」と言われたのがここ)。
// 見た目を作るのは archery-fx.js だが、長さの決めごとはここに置く
// (水面の高さと島の地面の高さの話なので、THREE のいらない計算)。
export const PILE_DOWN = 0.10;   // 水面より下へ差し込む長さ

/** @param {number | null | undefined} postY */
export function pileDrop(postY) {
  return Math.max(0.12, (postY ?? TILE_TOP) - SEA_Y) + PILE_DOWN;
}

// 板の厚み。**板は島の地面の上に置いてある**ので、上面の高さもこれになる。
// 歩くのは板の**上面**で、見た目(archery-fx.js)もここから作る ──
// 見た目だけ厚みぶん持ち上げて、歩く高さを地面のままにしていたので、
// 板の上に立つと足が丸ごと板に埋まっていた(実測 3.5cm。報告された)。
export const POST_DECK_H = 0.035;

/**
 * @param {XZ | null} post
 * @param {number} x
 * @param {number} z
 */
export function onPostDeck(post, x, z) {
  if (!post) return false;
  return Math.hypot(x - post.x, z - post.z) <= POST_DECK_R;
}

// 板の上面の高さ。**板の下でいちばん高い地面に載せる。**
//
// 中心の地面 + 厚み で決めていたら、起伏の大きい島(実測で最大 6.7cm)で
// 地面が板を突き抜けた。板は平らな一枚なので、高いところに合わせて載せ、
// 低いほうは杭が支える(archery-fx.js の杭は水面下まで届いている)。
/**
 * @param {GameState} state
 * @param {XZ} post
 */
export function postDeckTop(state, post) {
  const base = makeGround(state);
  let top = base(post.x, post.z).y;
  for (let a = 0; a < Math.PI * 2 - 1e-9; a += Math.PI / 12) {
    for (const k of [0.4, 0.7, 0.9, 1]) {
      const g = base(post.x + Math.cos(a) * POST_DECK_R * k, post.z + Math.sin(a) * POST_DECK_R * k);
      if (g.ok && g.y > top) top = g.y;
    }
  }
  return top + POST_DECK_H;
}

// 島の地面に「射場の板」を重ねたもの。**歩く人・他の人・カメラは全部これを
// 通す**(walk-mode.js)。makeGround そのものには足せない ── 櫓の場所を
// 決める watchPost が makeGround を使っているので、輪になってしまう。
/**
 * @param {GameState} state
 * @returns {GroundAt}
 */
export function makeWalkGround(state) {
  const base = makeGround(state);
  const post = ARCHERY_MODES.includes(state?.mode) ? watchPost(state) : null;
  if (!post) return base;
  // 板は**一枚の平らな板**なので、陸の上も海の上も同じ高さで歩く。
  // 海にせり出したぶんだけ差し替えていたころは、陸側で板より下(地面)を
  // 歩いていて、そこだけ足が板にめり込んでいた。
  const deckY = postDeckTop(state, post);
  return (x, z) => {
    const g = base(x, z);
    if (onPostDeck(post, x, z)) return { y: deckY, ok: true, hexId: g.hexId };
    return g;
  };
}

// ---- 島の掲示板(日替わりの依頼)----
//
// **店とまったく同じ置きかた**にする ── 広場のとなりのヘックスの中心、
// つまり**数字トークンの円盤の上**に、広場を向いて建てる(plazaNeighbour)。
//
// はじめは広場のふち(受付から 1.70)に立てていた ── 毎日見るものだから
// 降り立ってすぐ読めるほうがよい、という理由で。**それが嫌だと言われた**
// (「掲示板の位置が好きじゃない。広場に隣接するコマの数字の上に店はあると
// 思う。同じ感じにして欲しい」)。島に建つ物の置きかたが2通りあると、
// それだけで作りが雑に見える。
//
// 店のヘックスは skip で外すので、2つが同じ円盤に重なることはない。
// 実測では、広場をはさんで店の反対がわ(店から 3.0)に建つ。
export const BOARD_RADIUS = sc(0.16);   // ぶつかる大きさ
export const BOARD_REACH = sc(0.42);    // この距離まで寄ると読める
// まわりを片付ける広さ。**数字トークンの円盤(半径 0.33〜0.45 盤単位)より
// 広く取る** ── 0.6(= 0.3 盤単位)だと円盤の上に木が残って、掲示板が
// 藪の中に立っているように見えた(店は 1.05 で円盤ごと片付いている)。
export const BOARD_CLEAR = sc(0.95);

// **建てられるヘックスが無い島のための逃げ道。**(海だらけの島で、
// 広場のとなりが店ひとつで埋まったとき)。広場のふちに立てる ── 昔の置き方。
// 降り立つ輪の席(8等分)のちょうど間に置く(席の真上だと人が埋まる)。
export const BOARD_AWAY = sc(1.7);
const BOARD_ANGLE = Math.PI / 8;

/**
 * @param {GameState} state
 * @returns {Place | null}
 */
export function boardPoint(state) {
  if (!state?.board) return null;
  const home = spawnPoint(state);
  // 店と同じ選びかたで、**店のヘックスを除いた**いちばん近いところ
  const shop = plazaNeighbour(state, SHOP_CLEAR);
  const hex = plazaNeighbour(state, BOARD_CLEAR, shop?.hid ?? null);
  if (hex) return facingPlaza(state, hex);
  const x = home.x + Math.cos(BOARD_ANGLE) * BOARD_AWAY;
  const z = home.y + Math.sin(BOARD_ANGLE) * BOARD_AWAY;
  return { x, z, facing: Math.atan2(home.x - x, home.y - z) };
}

// ---- 島の店 ----
//
// **店は島の上に建っている。** 画面の上のボタンから開く形にしていたが、
// 島に実体の無いものをアイコンで開くと「何を見ているのか分からない」に
// なる。歩いて行って、店番に話しかけて買う。
//
// 建てる場所は受付の広場の**隣のヘックス**。広場からは見えていて、
// それでいて受付・円卓・降り立つ輪とは重ならない。乱数は使わない ──
// 同じ島なら毎回同じ場所に建っていてほしい(「あそこにある」が覚えられる)。
export const SHOP_RADIUS = sc(0.34);   // ぶつかる大きさ(屋台の横幅の半分ほど)
export const SHOP_REACH = sc(0.72);    // この距離まで寄ると店に入れる
export const SHOP_CLEAR = sc(1.05);    // 屋台のまわりを片付ける広さ

// 屋台のまわりに置いてある物(裏の樽と木箱)。座標は屋台の局所(縮尺を
// 掛ける前)で、+z が店の正面。**見た目(store.js)もぶつかる判定も
// ここを読む** ── 射場の樽をすり抜けていたのと同じ間違いを繰り返さない。
export const STORE_PROPS = [
  { kind: 'barrel', x: -0.25, z: -0.30, r: 0.06, h: 0.14 },
  { kind: 'crate', x: 0.24, z: -0.28, r: 0.075, h: 0.10 },
];

// 屋台の物を盤の座標へ。屋台は WALK_SCALE で縮めてあるので、
// 置き場所も太さも同じ率で縮める(store.js の g.scale と揃える)。
//
// **baseY は屋台の建つ地面の高さ**(タイル上面を 0 とした足の高さ)。
// obstacles.js は「h が足より低い物は跳び越え中」として無視するので、
// 盛り上がった地面に建てると、足すのを忘れた木箱(高さ 0.05)が消える。
/**
 * @param {Place | null} shop
 * @param {number} [baseY]
 * @returns {Obstacle[]}
 */
export function storeBlockers(shop, baseY = 0) {
  if (!shop) return [];
  const f = shop.facing ?? 0;
  const cos = Math.cos(f);
  const sin = Math.sin(f);
  return STORE_PROPS.map((o) => ({
    // rotation.y = facing の回し方(three.js)と同じ式
    x: shop.x + sc(o.x) * cos + sc(o.z) * sin,
    z: shop.z - sc(o.x) * sin + sc(o.z) * cos,
    r: sc(o.r),
    h: baseY + sc(o.h),
  }));
}

// 広場のとなりで、物を建ててよいヘックスを近い順に。
// **店も掲示板もここから取る** ── 選びかたを別々に書くと、
// 「広場のとなりの数字の上」という並びが片方だけ崩れる。
//
// clear は建てる物のまわりに要る広さ。受付の広場(TABLE_CLEAR)と重ならない
// 距離まで離す ── 隣のヘックスの中心までは 1.73 あるので、実際はいつも隣に建つ。
// skip は「もう何か建っているヘックス」。
// 乱数は使わない ── 同じ島なら毎回同じ場所に建っていてほしい
// (「あそこにある」が覚えられる)。
/**
 * @param {GameState} state
 * @param {number} clear
 * @param {string | null} [skip]
 * @returns {{ d: number, c: XY, hid: string } | null}
 */
function plazaNeighbour(state, clear, skip = null) {
  const home = spawnPoint(state);
  const ground = makeGround(state);
  const nest = nestHexOf(state);
  const post = watchPost(state);
  let best = null;
  for (const { hid, c } of landHexes(state)) {
    if (hid === nest) continue;                       // 竜の山には建てない
    if (skip != null && hid === skip) continue;       // もう何か建っている
    if (!ground(c.x, c.y).ok) continue;
    const d = Math.hypot(c.x - home.x, c.y - home.y);
    if (d < TABLE_CLEAR + clear) continue;            // 受付の広場は避ける
    // 櫓とも離す(射場を片付けた広場に物が建つと、狙う先が塞がる)
    if (post && Math.hypot(c.x - post.x, c.y - post.z) < POST_CLEAR + clear) continue;
    if (!best || d < best.d) best = { d, c, hid };
  }
  return best;
}

// 建てたヘックスの中心を、広場を向いた点にする
/**
 * @param {GameState} state
 * @param {{ c: XY }} hex
 * @returns {Place}
 */
function facingPlaza(state, hex) {
  const home = spawnPoint(state);
  return { x: hex.c.x, z: hex.c.y, facing: Math.atan2(home.x - hex.c.x, home.y - hex.c.y) };
}

/**
 * @param {GameState} state
 * @returns {Place | null}
 */
export function shopPoint(state) {
  if (!state?.board) return null;
  const best = plazaNeighbour(state, SHOP_CLEAR);
  // 入口は広場のほう(歩いてきた人の正面に店番が立つ)
  return best ? facingPlaza(state, best) : null;
}

// ---- 釣り場(港)----

// 縁のちょうど上に立たせると、わずかな行き過ぎで海に落ちる。少しだけ陸側に置く。
// 「行き過ぎ」は歩幅の話なので縮尺を掛ける。
const STAND_BACK = sc(0.14);
// 港の看板は辺の中点の沖側に立っている。中点に立つと看板が正面をふさいで
// 浮きも糸も見えないので、岸に沿って横へずらして「桟橋のわき」に立たせる。
// よけたい相手の看板も、島を歩く間は一緒に小さくしてある(walk-mode.js)ので、
// このずれ幅も縮尺を掛ける ── 掛けないと、桟橋から離れて立ちすぎて、
// 釣りのカメラに浮きが入らなくなる(実際そうなっていた)。
const STAND_SIDE = sc(0.42);
// この距離まで近づくと釣れる。港の看板が目印になるので広くしすぎない。
// 「どこまで近づいたか」は人の側の話なので縮尺を掛ける ── 掛けないと、
// 小さくなったぶんだけ範囲が相対的に広がって、狙わずとも竿が出てしまう。
export const SPOT_RADIUS = sc(0.42);

// 港の桟橋ぎわの「釣り場」。盤の港(海岸の辺)から作る。
// 戻り値の out* は沖へ向かう向き ── 立つ向きと、浮きを落とす先に使う。
/**
 * @param {GameState} state
 * @returns {FishingSpot[]}
 */
export function fishingSpots(state) {
  const land = new Map(landHexes(state).map((t) => [t.hid, t.c]));
  const ground = makeGround(state);
  /**
   * @param {number} x
   * @param {number} z
   */
  const walkable = (x, z) => ground(x, z).ok;
  const spots = [];
  for (const port of state.board.ports ?? []) {
    const e = LAYOUT.edges[port.edgeId];
    if (!e) continue;
    // 辺の両隣のうち陸のほう。そこから辺の中点へ向かう向きが「沖」。
    // 盤の中心からの向きで代用すると、島が複数ある航海者たちで破綻する。
    const c = e.hexes.map((hid) => land.get(hid)).find(Boolean);
    if (!c) continue;
    const dx = e.x - c.x;
    const dz = e.y - c.y;
    const len = Math.hypot(dx, dz) || 1;
    const outX = dx / len;
    const outZ = dz / len;
    // 岸に沿った向き(沖の向きを 90° 回したもの)
    const sideX = outZ;
    const sideZ = -outX;
    const base = {
      x: c.x + outX * (len - STAND_BACK),
      z: c.y + outZ * (len - STAND_BACK),
    };
    // 左右どちらへずらすかは、ずらした先の正面がちゃんと海になるほうを採る
    // (辺の端では、斜め隣のヘックスが陸のことがある)
    let stand = { ...base, side: 0 };
    for (const s of [1, -1]) {
      const q = {
        x: base.x + sideX * STAND_SIDE * s,
        z: base.z + sideZ * STAND_SIDE * s,
      };
      if (walkable(q.x, q.z) && !walkable(q.x + outX * 0.4, q.z + outZ * 0.4)) {
        stand = { ...q, side: s };
        break;
      }
    }
    // side は「桟橋のどちら側に立ったか」。カメラは同じ側から撮る
    // (反対側から撮ると、看板が本人と浮きのあいだに入る)。
    spots.push({ edgeId: port.edgeId, type: port.type, ...stand, outX, outZ });
  }
  return spots;
}

// ---- 物見の櫓(蛮族を射る)----

// 櫓のそばと見なす距離。釣り場より広く取る ── 櫓は港の看板より大きく、
// 真下に立つと画面が塞がるので、少し離れて構えられるようにする。
export const POST_RADIUS = sc(0.85);

// 櫓の正面に、これだけ海が続いていること(タイル)。
// 蛮族船はもっと沖から寄せてくる(archery.js の SPAWN_D)ので、
// ここが足りない浜に建てると、船が島の上に湧く。
export const POST_OPEN_SEA = 6.0;

// 櫓のまわりを片付ける広さ。**受付の広場よりずっと広く取る。**
// 受付は「台に手が届けばよい」だけだが、こちらは**射線が通っていないと
// 遊びが成立しない** ── 木が1本立っているだけで海が隠れて、狙いようが
// なくなる(実測: 浜のすぐ横の松が2本、画面の半分を塞いでいた)。
// 盤の寸法で書く。木の大きさは縮尺を掛けても変わらないため。
export const POST_CLEAR = 1.9;
const OPEN_STEP = 0.25;

// 櫓を建てる浜。**島にひとつだけ**建てて、歩いて向かう先にする。
//
// 2 と 3 は**前提を守るための番人**で、いまの盤では 1 を満たす辺はどれも
// 自動的に 2 も満たす(島は丸く、どの海岸からも沖は開けている)。
// 消しても今日の見た目は変わらないが、盤の形を変えたときに
// 「船が陸の上に湧く」で気づくのでは遅いので残してある。
//
// 選び方:
//   1. 港のない海岸の辺(港と重ねると 🎣 と 🏹 が同じ場所で取り合う)
//   2. 正面に POST_OPEN_SEA ぶんの海が続いていること ── 岬の先や
//      島と島のあいだだと、撃つ先に自分の島が入り、船の湧く場所も陸になる
//   3. そのうち、降り立つ場所からいちばん遠い浜(歩いて向かう先にする)
// 乱数は使わない ── 同じ島なら毎回同じ場所に建っていてほしい
// (「あの浜にある」が覚えられなくなる)。
/**
 * @param {GameState} state
 * @returns {WatchPost | null}
 */
export function watchPost(state) {
  const land = new Map(landHexes(state).map((t) => [t.hid, t.c]));
  const ground = makeGround(state);
  const home = spawnPoint(state);
  const ports = new Set((state.board.ports ?? []).map((p) => p.edgeId));
  // 正面がどこまで海か
  /**
   * @param {number} x
   * @param {number} z
   * @param {number} outX
   * @param {number} outZ
   */
  const openSea = (x, z, outX, outZ) => {
    for (let d = OPEN_STEP; d <= POST_OPEN_SEA; d += OPEN_STEP) {
      if (ground(x + outX * d, z + outZ * d).ok) return d;
    }
    return POST_OPEN_SEA;
  };
  let best = null;
  for (const [eid, e] of Object.entries(LAYOUT.edges)) {
    if (ports.has(eid)) continue;
    // 海岸の辺 = 両隣のうち陸がちょうど1つ
    const near = e.hexes.filter((hid) => land.has(hid));
    if (near.length !== 1) continue;
    const c = land.get(near[0]);
    if (!c) continue;
    const dx = e.x - c.x;
    const dz = e.y - c.y;
    const len = Math.hypot(dx, dz) || 1;
    const outX = dx / len;
    const outZ = dz / len;
    const x = c.x + outX * (len - STAND_BACK);
    const z = c.y + outZ * (len - STAND_BACK);
    if (!ground(x, z).ok) continue;
    if (openSea(x, z, outX, outZ) < POST_OPEN_SEA) continue;
    const far = Math.hypot(x - home.x, z - home.y);
    // 同じ距離なら辺の名前で決める。島が左右対称でも毎回同じ場所になる
    if (best && (far < best.far || (far === best.far && eid > best.edgeId))) continue;
    best = { edgeId: eid, x, z, outX, outZ, far };
  }
  return best;
}

// いま立っている場所からいちばん近い釣り場(範囲外なら null)
/**
 * @param {FishingSpot[]} spots
 * @param {number} x
 * @param {number} z
 * @param {number} [r]
 * @returns {FishingSpot | null}
 */
export function spotNear(spots, x, z, r = SPOT_RADIUS) {
  let best = null;
  for (const s of spots) {
    const d = Math.hypot(s.x - x, s.z - z);
    if (d <= r && (!best || d < best.d)) best = { d, spot: s };
  }
  return best ? best.spot : null;
}

