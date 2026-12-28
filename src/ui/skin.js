// @ts-check
// 買った品の「見た目」を盤と空に効かせる(サイコロ・コマ・盤の柄、砂時計、灯り)
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */

import { gearOf, slotOf } from '../gear.js';
import { lampGlow } from '../minigame/decor.js';
import { skyTimeOf } from '../minigame/daynight.js';
import { useGear, wearHat, wornHat } from '../progress.js';
import { setBoardSkin, setPieceRoof } from '../render/board-render.js';
import { ITEM_BY_ID, owns } from '../shop.js';
import { lsGet, lsSet } from '../storage.js';

/** @param {App} app */
export function createSkin(app) {
  // ---- 盤まわり(gear.js)----
  //
  // **自分の画面だけを塗り替える。** state にも部屋の名簿にも乗せない
  // ── 乗せた瞬間に「相手の盤を見にくくする品」が作れてしまう(gear.js の1つめ)。
  //
  // 2D盤と3D盤の**両方**に効かせる。片方だけだと、見る向きを変えただけで
  // 買った柄が消える。2D は CSS の変数に流し込み(サイコロは CSS の点)、
  // 3D は renderer に渡してテクスチャを焼き直させる。
  function applyGear() {
    const dice = gearOf(app.progress, 'dice');
    if (dice) {
      const css = document.documentElement.style;
      css.setProperty('--die-face', dice.face);
      css.setProperty('--die-edge', dice.edge);
      css.setProperty('--die-pip', dice.pip);
    }
    if (app.renderer3d) app.renderer3d.setDiceSkin(dice);
    // コマの柄。2D盤は輪郭、3D盤はメッシュ ── どちらも次に盤を描いた
    // ときから効く(下の refresh がその1回)
    const piece = gearOf(app.progress, 'piece');
    setPieceRoof(piece?.roof);
    app.renderer3d?.setPieceSkin(piece);
    // 盤の柄。2D も 3D も静的レイヤーを焼いて使い回しているので、
    // **柄を鍵に入れて**組み直させる(入れないと古い色のまま残る)
    const board = gearOf(app.progress, 'board');
    setBoardSkin(board);
    app.renderer3d?.setBoardSkin(board);
    applyNightGlow();   // 卓の灯りも「盤まわり」のひとつ
  }

  // ---- 島の砂時計(空の時刻を選ぶ)----
  //
  // 選んだ時刻はこの端末に覚えておく。**持っていない人と大会の最中は島の時刻**
  // ── 夜の見えにくさで払った人だけが得をする形にしない(shop.js の禁じ手2)。
  let skyTime = skyTimeOf(lsGet('skyTime')).id;

  function applySkyTime() {
    if (!app.renderer3d) return;
    const allowed = owns(app.progress, 'skyGlass') && !app.walk?.contestFishing && !app.contestLive;
    app.renderer3d.skyPhaseOverride = allowed ? skyTimeOf(skyTime).phase : null;
  }

  // ---- 石灯籠で夜が明るくなる ----
  //
  // **島を育てると夜が明ける。** はじめの夜は暗い。石灯籠を買って島へ
  // 置いていくと、置いたぶんだけ島全体が少しずつ明るくなる
  // (「石灯籠を購入して島に置いていくにつれて、少しずつ明るくなる過程を
  //   ゲームとして再現したい」)。
  //
  // 数えるのは**島に出ている灯籠**(自分のぶん + 散策部屋の相手のぶん)。
  // みんなで灯した島がみんなのぶん明るい ── 同じ島に立っている人は
  // 同じ明るさを見る。
  //
  // **大会のあいだは足さない。** 砂時計とまったく同じ理由で、夜の
  // 見えにくさで差が付く形にしない(灯籠そのものは光ったままで、
  // 島ぜんぶの底上げだけを止める)。
  // **対戦の盤には「卓の灯り」が効く**(gear.js の lamp)。島の灯籠とは
  // 別勘定 ── 島に何本立てても対戦の卓は明るくならないし、その逆もない。
  // 効かせる口が nightGlow の1本なので、ここで振り分ける。
  function applyNightGlow() {
    if (!app.renderer3d) return;
    if (app.screen === 'walk') {
      const live = !app.walk?.contestFishing && !app.contestLive;
      app.renderer3d.nightGlow = live ? lampGlow(app.walk?.decorSpecs() ?? []) : 0;
      return;
    }
    app.renderer3d.nightGlow = gearOf(app.progress, 'light')?.glow ?? 0;
  }

  /** @param {string} id */
  function setSkyTime(id) {
    if (!owns(app.progress, 'skyGlass')) return;
    skyTime = skyTimeOf(id).id;
    lsSet('skyTime', skyTime);
    applySkyTime();
    app.sfx.play('ui');
    app.renderBag();
  }

  // ---- ボタン ----

  // 知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
      // かぶりもの。**自分の島にも、散策部屋の相手の画面にも**すぐ反映する
      case 'wear-hat': {
        const id = arg === 'none' ? null : arg;
        app.setProgress(wearHat(app.progress, id));
        const worn = wornHat(app.progress);
        app.walk?.setHat(worn);
        app.net?.setLook(app.myLook, worn);
        app.islandPanels.renderBag();
        app.sfx.play('ui');
        const item = ITEM_BY_ID[worn];
        app.walkNote(worn ? `${item?.icon ?? ''} ${item?.name ?? ''}をかぶった` : 'かぶりものをぬいだ');
        return true;
      }
      // 盤まわり。**素直に選ぶだけ**にした。
      // 前は「使っているものをもう一度押すと既定に戻る」隠しトグルだったが、
      // 既定(いつもの盤など)をタイルとして並べたので戻り道が画面に出ている
      // ── 隠しトグルは残しておくと「選んだのに外れた」にしかならない。
      case 'use-gear': {
        const slot = slotOf(arg);
        if (!slot) return true;
        app.setProgress(useGear(app.progress, slot, arg));
        applyGear();
        app.islandPanels.renderBag();
        app.menu.renderGear();
        // コマの柄は盤を描き直さないと変わらない(2D は輪郭、3D はメッシュ)
        if (app.ui) app.refresh();
        app.sfx.play('ui');
        const g = gearOf(app.progress, slot);
        app.walkNote(`${g?.icon ?? ''} ${g?.name ?? ''}にした`);
        return true;
      }
      case 'walk-sky-set': setSkyTime(arg); return true;
      default: return false;
    }
  }

  return {
    applyGear,
    applySkyTime,
    applyNightGlow,
    setSkyTime,
    onAct,
    get skyTime() { return skyTime; },
  };
}
