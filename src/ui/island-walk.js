// @ts-check
// 島への出入り(部屋の島・ひとりの島・後始末)と、歩いている間の上の表示
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App, Walk, WalkIsland } from '../app.d.ts' */
/** @import { Mode } from '../types.d.ts' */

import { track } from '../analytics.js';
import { stepSound } from '../audio/footsteps.js';
import { SOLO_SEAT } from '../minigame/meet/local.js';
import { cleanSpecies, DEFAULT_SPECIES, speciesById } from '../minigame/species.js';
import { savedName } from '../net/client.js';
import { placedDecor, wornHat } from '../progress.js';
import { owns } from '../shop.js';
import { createGame } from '../state.js';
import { lsGet, lsSet } from '../storage.js';

/** @param {App} app */
export function createIslandWalk(app) {
  // 散策部屋の島。合言葉の部屋から届いた「種 + 島の種類」で作る。
  // 盤面そのものは配らない ── 同じ種なら誰の端末でも同じ島になる。
  /** @type {WalkIsland | null} */
  let walkIsland = null;   // { seed, mode }

  /**
   * @param {number} seed
   * @param {Mode} mode
   */
  function makeWalkIsland(seed, mode) {
    app.setGame(createGame({ seed, playerCount: 4, humanIndex: -1, mode }));
    walkIsland = { seed, mode };
  }

  // 自分のすがた(species.js の番号)。選んだら次からも同じ姿で入る
  let myLook = cleanSpecies(lsGet('look') ?? DEFAULT_SPECIES);
  /** @param {unknown} id */
  function setMyLook(id) {
    myLook = cleanSpecies(id);
    lsSet('look', myLook);
    syncLookButton();
  }

  // 歩く画面のボタンは「いまのすがた」を出す。固定の絵にすると、
  // 押すまで自分が何になっているか分からない
  function syncLookButton() {
    const b = document.querySelector('[data-act="walk-look"]');
    if (b) b.textContent = speciesById(myLook).icon;
  }

  /** @type {Walk | null} */
  let walk = null; // WalkMode | null

  // 盤がないと歩けないので、対戦中でなければ今の設定で島を1つ作る。
  // 二重起動よけ。この関数は 3D の準備とモジュールの読み込みで2回待つので、
  // そのあいだにもう一度押されると WalkMode が2つできる。先に作ったほうは
  // 描画の呼び出し先(onFrame)を後から来たほうに奪われ、一度も位置を
  // 書かれないまま原点 ── 島の真ん中 ── に埋まって残る(頭だけ地面から出る)。
  let walkStarting = false;

  async function enterWalk() {
    if (walkStarting || walk) return;
    walkStarting = true;
    if (!app.demoRunning) track('walk', app.online.kind === 'walk' ? app.online.lobby?.settings?.mode : app.menu.walkSetup.mode);
    try {
      await startWalk();
    } finally {
      walkStarting = false;
    }
  }

  let shopHintShown = false;   // 店の場所を教えるのは、ひと遊びにつき1回だけ

  async function startWalk() {
    const r = await app.ensureRenderer3d();
    if (!r) {
      app.ui.toast = '3D が使えないため歩けません';
      app.refresh();
      return;
    }
    // 散策部屋にいるなら、みんなと同じ島を「種 + 島の種類」から作る。
    // ひとりなら、島えらびで選んだものを作る ── **飾りの盤を流用しない**。
    // 流用していたころは、タイトルから歩くと必ず都市と騎士の島だった
    // (showTitleBoard が mode:'cak' で盤を作っているため)。
    const lobby = app.online.kind === 'walk' ? app.online.lobby : null;
    const seat = lobby ? app.net?.seat ?? null : null;
    if (lobby) {
      makeWalkIsland(/** @type {number} */ (lobby.seed), lobby.settings?.mode ?? 'base');
    } else {
      const typed = String(app.menu.walkSetup.seed ?? '').trim();
      const seed = typed ? Number(typed) >>> 0 : (Date.now() % 0x7fffffff) || 1;
      // 出た島の種を書き戻す。「さっきの島をもう一度」ができるように
      app.menu.walkSetup.seed = String(seed);
      makeWalkIsland(seed, app.menu.walkSetup.mode);
    }
    app.stopCpu(); // 歩いている間に CPU が指し進めないように止める
    r.setGame(app.state);
    r.update(app.state, app.freshUi());
    // ひとりで歩くときは、サーバーの代わりに手元で集まりを回す。
    // **席は0**(SOLO_SEAT)。受付のパネルも順位表も、席番号さえあれば
    // オンラインとまったく同じ道が通る。
    app.islandMeet.openLocal(lobby ? null : { name: savedName() || 'あなた', look: myLook });
    const mySeatNo = lobby ? seat : (app.islandMeet.local ? SOLO_SEAT : null);
    const mod = await import('../minigame/walk-mode.js');
    walk = new mod.WalkMode(r, app.state, undefined, mySeatNo, myLook, wornHat(app.progress));
    if (mySeatNo != null) {
      if (lobby) walk.onPos = (p) => app.net?.pos(p);
      walk.setWalkerNames(lobby ? lobby.seats : (app.islandMeet.local?.roster() ?? []));
      // 受付に寄ったらパネルを出す
      walk.onDesk = app.islandMeet.onDesk;
    }
    app.islandMeet.start();
    applyOwned();   // 買ったものをこの島にも効かせる(投げ先・ランタン・時刻)
    app.decor.sync();    // 置いてある飾りを島に出す(自分のぶん + 相手のぶん)
    // 散策部屋なら、自分の置いたものを名簿に乗せる(島の種類ごとに違うので
    // 繋いだときではなく、島に入ってから送る)
    if (lobby) app.net?.setDecor(placedDecor(app.progress, app.state.mode));
    // **店は島の上にある。** 画面にボタンが無いので、最初の1回だけ場所を言う
    // (見取り図にも 🏪 の行が出る)。
    if (!shopHintShown && walk?.shopAt) {
      shopHintShown = true;
      setTimeout(() => { if (app.screen === 'walk') walkNote('🏪 受付の隣に「島の店」があります'); }, 1800);
    }
    syncLookButton();
    app.islandMeet.render();
    // 竜の巣まで登った。ひとりで歩いていても付く ── 大会と違って
    // 勝ち負けではなく「そこへ行った」ことなので、部屋に居るかは関係ない。
    walk.onNest = (near) => { if (near) app.islandMeet.noteNestVisit(); };
    // 落ちた合図は着水の瞬間に出す(戻ってきたときではもう遅い)
    walk.onSplash = () => { app.sfx.play('splash'); walkNote('🌊 海に落ちた!'); };
    // 足音。地面と動きで音が変わる(audio/footsteps.js)
    walk.onStep = (terrain, motion, vary, gait) => {
      // ゆっくり歩けば小さくなる。その匙加減も footsteps.js が持つ
      // (層が3つあるので、呼ぶ側で1層だけ弄ると音の釣り合いが崩れる)
      const tone = stepSound(terrain ?? '', motion, vary, gait);
      app.sfx.play('step', { sound: tone });
      stepLog?.push({ terrain, motion, gait: +(gait ?? 1).toFixed(2), at: performance.now() });
    };
    walk.onSink = setDiveVeil;
    // 丸太乗り。海へ落ちて岸へ戻されたら、その回は終わり
    // 丸太乗りの脱落は**着水した時点**で申告する(walk-mode の onDrumFall)。
    // onRespawn は沈みきってからなので、そこまで待つと水中で漕いで戻れてしまう。
    walk.onDrumFall = app.islandMeet.noteLogFall;
    walk.onRespawn = app.islandMeet.noteLogFall;
    walk.onSpot = app.fishing.onSpot;
    walk.onShop = app.islandPanels.onShopNear;
    walk.onBoard = app.islandPanels.onBoardNear;
    walk.onDecor = app.decor.onNear;
    walk.onAim = app.decor.updateAim;     // 下見の見本を毎コマ動かす
    walk.onPost = app.archery.onPost;
    walk.onRaidEvent = app.archery.onRaidEvent;
    walk.onRaidHurt = app.archery.onRaidHurt;
    walk.onLoose = () => app.sfx.play('cast');
    walk.onFishStep = app.fishing.onStep;
    walk.onFishEvent = app.fishing.onEvent;
    app.fishing.reset();
    document.getElementById('walk-hud')?.classList.remove('moved');
    app.setScreen('walk');
    app.syncMusic();
    app.applyViewMode();
    updateWalkHud();
    app.walkMap.sync();   // **画面を切り替えたあとで**。切り替え前は「島にいない」扱い
  }

  // 島の後始末だけ(画面は動かさない)。
  //
  // **後始末と画面遷移を分ける。** デモから島を閉じるときは、行き先が
  // 島えらびではなく「あそびかたの一覧」なので、exitWalk をそのまま
  // 呼べない ── 分けるまでは endDemo が後始末を呼んでおらず、
  // **島が生きたまま盤の短編が始まっていた**(画面には島が残り、
  // 字幕だけが進む。「再生されているようで画面に映らない」の正体)。
  function disposeWalk() {
    app.islandMeet.stopLocal();
    app.decor.endAim();
    // 島の灯籠ぶんはここで落とす。**盤の灯り(卓の灯り)を入れ直すのは
    // setScreen のほう** ── ここではまだ screen が 'walk' のままなので、
    // applyNightGlow を呼んでも島の勘定になる
    if (app.renderer3d) app.renderer3d.nightGlow = 0;
    if (walk?.isAiming) app.archery.stop();
    app.islandPanels.closeAll();
    app.islandMeet.reset();
    app.archery.reset();
    app.dfg.reset();
    app.islandMeet.render();
    walk?.dispose();
    walk = null;
    setDiveVeil(0);
    app.fishing.reset();
  }

  function exitWalk() {
    disposeWalk();
    // 散策部屋から入った島なら部屋へ、ひとりなら島えらびへ戻る
    // (タイトルまで戻すと、島を変えてもう一度歩くのに2手かかる)
    app.setScreen(app.online.kind === 'walk' && app.online.lobby ? 'online' : 'walkset');
    if (app.online.kind === 'walk' && app.online.lobby) app.onlinePanel.render();
  }

  // 上のボタンは、釣っている間は「釣りをやめる」になる。
  // 押すと竿をしまうだけで島には残るので、「もどる」のままだと
  // 島から出てしまうように見えて押せない。
  // **短く。** 上の帯はボタン6つで幅いっぱいなので、ここが長いと
  // 画面の外へはみ出す(実機の iPhone で「× 釣りをや…」と切れていた)。
  /** @param {boolean} busy */
  function setWalkExitLabel(busy) {
    const el = document.querySelector('[data-act="walk-exit"]');
    if (el) el.textContent = busy ? '✕ やめる' : '✕ もどる';
  }

  // 円卓に着いている間は「席を立つ」。押すと卓から抜ける(島には残る)
  /** @param {boolean} seated */
  function setTableExitLabel(seated) {
    const el = document.querySelector('[data-act="walk-exit"]');
    if (el && seated) el.textContent = '✕ 席を立つ';   // これも短いまま保つこと
  }

  // 買ったものを島の遊びへ反映する。買った直後と、島に入るたびに呼ぶ
  // (別の端末で買った、あるいは前回の続きで持っている場合があるため)
  function applyOwned() {
    walk?.setOwned({ deepRod: owns(app.progress, 'deepRod'), lantern: owns(app.progress, 'lantern') });
    app.skin.applySkyTime();
    app.skin.applyNightGlow();
    app.fishing.updateCastButton();
    app.islandPanels.syncBagButton();
    app.walkMap.sync();
  }


  // 沈みきる手前で画面を水の色で覆い、岸へ戻ったらゆっくり明ける。
  // 沈んでいる間は演出に合わせて毎フレーム値を入れるので transition は切る。
  /** @param {number} v */
  function setDiveVeil(v) {
    const el = document.getElementById('walk-dive');
    if (!el) return;
    el.classList.toggle('sinking', v > 0);
    el.style.opacity = String(v);
  }

  // 足音の記録(E2E 用)。ふだんは null で、何も溜めない
  /** @type {{ terrain: string | null, motion: string, gait: number, at: number }[] | null} */
  let stepLog = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let walkNoteTimer;
  // 操作の説明を出す帯。**場所名とは別の枠**(#walk-note)。
  //
  // もとは場所名(#walk-where)に上書きしていたが、あそこは
  //   - 狭い画面ではボタンに押されて幅が 0 になる(「…」しか見えない)
  //   - 400ms ごとに updateWalkHud が場所名で上書きする
  // ので、書いた説明はほとんど誰にも読まれていなかった。
  // 読む時間(2.8秒)は、ひと呼吸おいて目を上げても間に合う長さ。
  const NOTE_MS = 2800;
  /** @param {string} text */
  function walkNote(text) {
    const el = document.getElementById('walk-note');
    if (!el) return;
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(walkNoteTimer);
    walkNoteTimer = setTimeout(() => el.classList.remove('on'), NOTE_MS);
  }

  /** @type {Record<string, string>} */
  const TERRAIN_JP = {
    forest: '🌲 森', pasture: '🐑 牧草地', field: '🌾 畑', hill: '🧱 丘',
    mountain: '⛰ 山', desert: '🏜 砂漠', gold: '💰 金鉱', lake: '💧 湖', sea: '🌊 海',
  };

  function updateWalkHud() {
    const el = document.getElementById('walk-where');
    if (!el || !walk || !app.state) return;
    const at = walk.standingOn(app.state);
    el.textContent = at
      ? `${TERRAIN_JP[at.terrain] ?? at.terrain}${at.token ? ` の ${at.token}` : ''}`
      : '';
  }

  /** @param {boolean} on */
  function recordSteps(on) {
    stepLog = on ? [] : null;
  }

  // 部屋を出た。次の名簿と見比べる島はもう無い
  function forgetIsland() {
    walkIsland = null;
  }

  // 知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
      case 'walk-enter':   // 散策部屋から島へ
        enterWalk();
        return true;
      case 'walkset-go':     // 選んだ島へ入る
        enterWalk();
        return true;
      case 'walkset-look':   // 島えらびですがたを選んだ
        setMyLook(arg);
        app.refresh();
        return true;
      case 'net-look':     // すがたを選んだ
        setMyLook(arg);
        app.net?.setLook(myLook, wornHat(app.progress));
        app.onlinePanel.render();
        return true;
      case 'walk-look-do':   // 歩きながらすがたを替えた
        setMyLook(arg);
        walk?.setLook(myLook);
        app.net?.setLook(myLook, wornHat(app.progress));  // 散策部屋なら、他の人の画面も替わる
        app.islandPanels.setLooks(false);
        app.sfx.play('ui');
        return true;
      case 'walk-exit':
        // 飾りの下見をしていたら、まずそれをやめる(押し間違いで島から出さない)
        if (app.decor.isAiming) { app.decor.endAim(); return true; }
        // 図鑑・あそびかた・エモート・すがた選びを開いていたら、まずそれを閉じる
        if (app.islandPanels.closeTop()) return true;
        // 円卓に着いていたら、まず席を立つ(その回からは抜ける)
        if (walk?.isSeated) { app.islandMeet.send('retire'); walk.standUp(); return true; }
        // 弓を構えていたら、まず弓をおろす(押し間違いで島から出さない)
        if (walk?.isAiming) { app.archery.stop(); return true; }
        // 釣っている途中なら、まず竿をしまう(押し間違いで島から出さない)
        if (!app.fishing.quit()) exitWalk();
        return true;
      default: return false;
    }
  }

  return {
    get walk() { return walk; },
    get walkIsland() { return walkIsland; },
    get myLook() { return myLook; },
    get steps() { return stepLog ?? []; },
    enter: enterWalk,
    dispose: disposeWalk,
    exit: exitWalk,
    forget: forgetIsland,
    setLook: setMyLook,
    applyOwned,
    note: walkNote,
    updateHud: updateWalkHud,
    setExitLabel: setWalkExitLabel,
    setTableExitLabel,
    recordSteps,
    onAct,
  };
}
