// 買った品の「見た目」を盤と空に効かせる(サイコロ・コマ・盤の柄、砂時計、灯り)
//
// app は main.js の窓口(中身は main.js の `const app`)。

import { gearOf } from '../gear.js';
import { lampGlow } from '../minigame/decor.js';
import { skyTimeOf } from '../minigame/daynight.js';
import { setBoardSkin, setPieceRoof } from '../render/board-render.js';
import { owns } from '../shop.js';
import { lsGet, lsSet } from '../storage.js';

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

  function setSkyTime(id) {
    if (!owns(app.progress, 'skyGlass')) return;
    skyTime = skyTimeOf(id).id;
    lsSet('skyTime', skyTime);
    applySkyTime();
    app.sfx.play('ui');
    app.renderBag();
  }

  return {
    applyGear,
    applySkyTime,
    applyNightGlow,
    setSkyTime,
    get skyTime() { return skyTime; },
  };
}
