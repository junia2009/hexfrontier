// @ts-check
// 島の飾りを置く/しまう(下見の見本と、遠さ・横・向き・柄のボタン)
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */

import {
  DECOR_BY_ID, lookCount, lookName, placeSpot, whyCannotPlace,
} from '../minigame/decor.js';
import {
  aimLook, aimNudge, aimSide, aimSpot, aimTurn, canLook, canNudge, canSide, newAim,
} from '../minigame/place.js';
import { placeDecor, placedDecor, takeDecor } from '../progress.js';
import { ITEM_BY_ID, stockOf } from '../shop.js';

/** @param {App} app */
export function createDecorPanel(app) {
  // ---- 島の飾り ----
  //
  // **置けるかどうかは、いま立っている場所で決まる。** 持ち物を開いた時点で
  // 判定して、置けないなら理由をボタンの上に出す(押してから断られるより、
  // 押す前に分かるほうがいい)。
  //
  // 持ち物から押すと、すぐ置かずに**下見**に入る(aim)。半透明の見本が
  // 目の前に出て、歩けばついてくる。遠さ・横・向きをボタンで刻んでから置く
  // ── 一点しか選べなかったのを直したもの(minigame/place.js)。
  /** @type {any} */
  let aim = null;          // { id, away, side, turn } 下見の途中。置く/やめるで消える

  function walkerAt() {
    if (!app.walk) return null;
    const w = app.walk.walker;
    return { x: w.pos.x, z: w.pos.z, facing: w.facing };
  }

  // いま見本が出ている場所。下見をしていなければ、今までと同じ「少し前」
  function decorSpot() {
    const at = walkerAt();
    if (!at) return null;
    return aim ? aimSpot(aim, at) : placeSpot(at);
  }

  function whyCannotPlaceHere() {
    if (!app.walk || !app.state) return '島を歩いている間だけ置けます';
    const at = decorSpot();
    return whyCannotPlace(app.state, at, placedDecor(app.progress, app.state.mode));
  }

  // 下見のあいだ、毎コマ見本を動かす(歩くとついてくる)。
  // **置ける/置けないを色で出す** ── 文字だけだと、どこを直せばいいのか
  // 分からない。
  function updateAim() {
    const bar = document.getElementById('walk-aim');
    bar?.classList.toggle('on', !!aim && !!app.walk);
    if (!aim || !app.walk) return;
    const spot = decorSpot();
    const why = whyCannotPlaceHere();
    app.walk.moveGhost(spot, !why);
    const note = document.getElementById('walk-aim-why');
    if (note) note.textContent = why ?? '';
    bar?.classList.toggle('bad', !!why);
    const put = /** @type {HTMLButtonElement | null | undefined} */ (
      bar?.querySelector('[data-act="decor-put"]')
    );
    if (put) put.disabled = !!why;
    // **柄も見本に当てる。** ここで作り直さないと、柄を送っても色が変わらない
    app.walk.setGhost(aim.id, aim.look ?? 0);
    // 柄の名前(柄が1つしかない品では、行ごと隠す)
    const row = bar?.querySelector('.aim-look');
    const many = canLook(aim);
    row?.classList.toggle('off', !many);
    const tag = document.getElementById('walk-aim-look');
    if (tag) {
      tag.textContent = many
        ? `${lookName(aim.id, aim.look)}(${(aim.look ?? 0) + 1}/${lookCount(aim.id)})`
        : '';
    }
    // 帯の端まで来たボタンは押せなくする。**前後も横も同じ扱い** ──
    // 押しても何も動かないボタンが残っていると、効かないのか端なのか分からない
    for (const [act, on] of [
      ['decor-near:-1', canNudge(aim, -1)], ['decor-near:1', canNudge(aim, 1)],
      ['decor-side:-1', canSide(aim, -1)], ['decor-side:1', canSide(aim, 1)],
    ]) {
      const b = /** @type {HTMLButtonElement | null | undefined} */ (
        bar?.querySelector(`[data-act="${act}"]`)
      );
      if (b) b.disabled = !on;
    }
  }

  // 下見をやめる(置いても、やめても通る)
  function endAim() {
    aim = null;
    app.walk?.clearGhost();
    updateAim();
  }

  // 置いてあるもの一式(自分のぶん + 散策部屋の相手のぶん)を島へ流し込む
  function syncDecor() {
    if (!app.walk || !app.state) return;
    const mine = placedDecor(app.progress, app.state.mode);
    app.walk.setDecor([...mine, ...peerDecor()], app.state);
    app.applyNightGlow();   // 灯籠が増減したら夜の明るさも変わる
  }

  // 相手の置いたもの。名簿(seats)に乗ってくる
  function peerDecor() {
    const seats = app.online.kind === 'walk' ? (app.online.lobby?.seats ?? []) : [];
    const me = app.net?.seat ?? null;
    const out = [];
    for (const s of seats) {
      if (!s || s.seat === me) continue;
      for (const d of s.decor ?? []) out.push(d);
    }
    return out;
  }

  // 飾りのそばに来た/離れた
  /** @param {import('../island.d.ts').PlacedDecor | null} hit */
  function onDecorNear(hit) {
    updateDecorButton();
    if (hit) {
      const item = DECOR_BY_ID[hit.id];
      app.walkNote(`${item?.icon ?? ''} ${item?.name ?? '飾り'} ── 🪄 を押すとしまえる`);
    }
  }

  function updateDecorButton() {
    const el = document.getElementById('walk-take');
    el?.classList.toggle('on', !!app.walk?.atDecor && !app.walk?.isFishing);
  }

  // 飾りのボタン(data-act="decor-…")。知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
    // 持ち物から押したら、すぐ置かずに**下見**に入る。持ち物は閉じる
    // ── 開いたままだと島が止まって、歩いて位置を決められない。
    case 'decor-place': {
      if (stockOf(app.progress, arg) <= 0) { app.walkNote('もうありません'); return true; }
      aim = newAim(arg);
      app.setWalkBag(false);
      app.walk?.setGhost(arg);
      updateAim();
      app.sfx.play('ui');
      app.walkNote(`${ITEM_BY_ID[arg]?.icon ?? ''} 置く場所を決めて「ここに置く」`);
      return true;
    }
    // 下見のあいだの手。遠さ・横・向きを刻む
    case 'decor-near': aim = aimNudge(aim, Number(arg)); updateAim(); app.sfx.play('ui'); return true;
    case 'decor-side': aim = aimSide(aim, Number(arg)); updateAim(); app.sfx.play('ui'); return true;
    case 'decor-turn': aim = aimTurn(aim, Number(arg)); updateAim(); app.sfx.play('ui'); return true;
    // 柄を送る。**買い直さなくてよい** ── 1つ買えば、その品の柄は全部置ける
    case 'decor-look': aim = aimLook(aim, Number(arg)); updateAim(); app.sfx.play('ui'); return true;
    case 'decor-cancel': endAim(); app.sfx.play('ui'); return true;
    // 決めた場所に置いて、島へ流し込む
    case 'decor-put': {
      if (!aim) return true;
      const why = whyCannotPlaceHere();
      if (why) { app.walkNote(why); return true; }
      const id = aim.id;
      // **柄は endAim の前に控える**(endAim が aim を捨てるので、
      // あとから読むと undefined になる)
      const kName = lookName(id, aim.look);
      const r = placeDecor(app.progress, app.state.mode, id, decorSpot());
      if (!r.ok) { app.walkNote(r.reason ?? '置けません'); return true; }
      app.setProgress(r.progress);
      endAim();
      syncDecor();
      app.net?.setDecor(placedDecor(app.progress, app.state.mode));
      app.renderBag();
      app.sfx.play('ui');
      app.walkNote(`${ITEM_BY_ID[id]?.icon ?? ''} ${ITEM_BY_ID[id]?.name ?? ''}`
        + `${kName ? `(${kName})` : ''}を置いた`);
      return true;
    }
    // 目の前の飾りをしまう(手持ちへ戻す。捨てない)
    case 'decor-take': {
      const hit = app.walk?.atDecor;
      if (!hit) { app.walkNote('しまえるものがそばにありません'); return true; }
      const mine = placedDecor(app.progress, app.state.mode);
      const i = mine.findIndex((d) => d.id === hit.id && d.x === hit.x && d.z === hit.z);
      if (i < 0) { app.walkNote('これは他の人が置いたものです'); return true; }
      const r = takeDecor(app.progress, app.state.mode, i);
      if (!r.ok) { app.walkNote(r.reason ?? 'しまえません'); return true; }
      app.setProgress(r.progress);
      syncDecor();
      app.net?.setDecor(placedDecor(app.progress, app.state.mode));
      app.renderBag();
      app.sfx.play('ui');
      app.walkNote(`${ITEM_BY_ID[r.id]?.icon ?? ''} ${ITEM_BY_ID[r.id]?.name ?? ''}をしまった`);
      return true;
    }
      default: return false;
    }
  }

  return {
    sync: syncDecor,
    updateAim,
    endAim,
    onNear: onDecorNear,
    onAct,
    get isAiming() { return !!aim; },
  };
}
