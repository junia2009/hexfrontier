// @ts-check
// 島を歩く操作(なぞり・ジャンプ・弓と釣りのボタン・鍵盤)
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */


/** @param {App} app */
export function createIslandInput(app) {
  // ---- 島を歩く: 操作 ----
  //
  // 左半分をなぞると移動スティック、右半分をなぞると視点。
  // 盤面のタップ判定とはぶつからない(歩行中は data-screen が 'walk' なので
  // 対戦用のハンドラは state を見て何もしない)。

  /** @typedef {{ id: number, x: number, y: number }} Touch */
  /** @type {{ move: Touch | null, look: Touch | null }} */
  const walkTouch = { move: null, look: null };
  const stickEl = () => document.getElementById('walk-stick');
  // つまみ(枠の中の丸)を動かす
  /** @type {(el: HTMLElement, x: number, y: number) => void} */
  const moveKnob = (el, x, y) => {
    const knob = /** @type {HTMLElement} */ (el.firstElementChild);
    knob.style.transform = `translate(${x}px, ${y}px)`;
  };

  /**
   * @param {number} x
   * @param {number} y
   */
  function walkStickShow(x, y) {
    const el = stickEl();
    if (!el) return;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.classList.add('on');
    moveKnob(el, 0, 0);
  }

  /**
   * @param {number} dx
   * @param {number} dy
   */
  function walkStickMove(dx, dy) {
    document.getElementById('walk-hud')?.classList.add('moved');
    const el = stickEl();
    const max = 44;
    const d = Math.hypot(dx, dy);
    const k = d > max ? max / d : 1;
    if (el) moveKnob(el, dx * k, dy * k);
    // 画面の下方向が -y(前に進む)
    app.walk?.setStick((dx * k) / max, (-dy * k) / max);
  }

  function walkStickHide() {
    stickEl()?.classList.remove('on');
    app.walk?.setStick(0, 0);
  }

  // 島の入力を受けてよいか。
  //
  // **デモの再生中は受けない。** 遮蔽の板(.demo-shield)は画面を覆うが、
  // 島のなぞりは window に繋がっていて板を素通りする ── 実測で、再生中に
  // 画面をなぞると人が 1.84 動いた。「見せてほしいのに操作する感じになる」
  // と言われたのがこれ。板はボタンを覆うので、押すほうは元々止まっている。
  //
  // **台本の操作は素通しでよい。** demoHost は要素へ直に dispatch するか
  // walk の API を呼ぶので、ここを通らない。
  const islandInputOff = () => app.demoRunning;

  /** @param {PointerEvent} e */
  function walkPointerDown(e) {
    if (!app.walk || app.islandPanels.bookOpen || islandInputOff()) return;
    // ボタンの上で始まったなぞりは、移動にも視点にも使わない
    // (ジャンプや「もどる」を押しただけで視点が回ってしまう)
    if (/** @type {Element} */ (e.target).closest('button')) return;
    app.islandPanels.closeLists();
    const left = e.clientX < window.innerWidth / 2;
    // **弓を構えている間は、左半分で狙う。** 撃つボタンは右下にあるので、
    // 狙いも右半分だと、狙っている指と撃つ指が同じ側で取り合いになる
    // (親指1本で「向けて、引いて、離す」ができない)。
    // 構えている間は歩けないので、移動に使っていた左半分がそのまま空く。
    if (app.walk.isAiming) {
      if (left && walkTouch.look == null) {
        walkTouch.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
      return;
    }
    // 釣っている間は動けない。視点だけは回せる
    if (left && app.walk.isFishing) return;
    if (left && walkTouch.move == null) {
      walkTouch.move = { id: e.pointerId, x: e.clientX, y: e.clientY };
      walkStickShow(e.clientX, e.clientY);
    } else if (!left && walkTouch.look == null) {
      walkTouch.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
  }

  /** @param {PointerEvent} e */
  function walkPointerMove(e) {
    if (islandInputOff()) return;
    if (!app.walk) return;
    const m = walkTouch.move;
    if (m && m.id === e.pointerId) {
      walkStickMove(e.clientX - m.x, e.clientY - m.y);
      return;
    }
    const l = walkTouch.look;
    if (l && l.id === e.pointerId) {
      app.walk.orbit(e.clientX - l.x, e.clientY - l.y);
      l.x = e.clientX;
      l.y = e.clientY;
    }
  }

  /** @param {PointerEvent} e */
  function walkPointerUp(e) {
    if (walkTouch.move?.id === e.pointerId) {
      walkTouch.move = null;
      walkStickHide();
    }
    if (walkTouch.look?.id === e.pointerId) walkTouch.look = null;
  }

  // ジャンプは押した瞬間に跳ぶ(click を待つと一拍遅れて跳んだ感じが出ない)
  const jumpEl = () => document.getElementById('walk-jump');

  function attach() {
    window.addEventListener('pointerdown', walkPointerDown);
    window.addEventListener('pointermove', walkPointerMove);
    window.addEventListener('pointerup', walkPointerUp);
    window.addEventListener('pointercancel', walkPointerUp);

    jumpEl()?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!app.walk || app.islandPanels.bookOpen) return;
      app.walk.jump();
      jumpEl()?.classList.add('on');
    });
    // 指を離す場所はボタンの外かもしれないので、押した見た目は window で戻す
    for (const ev of ['pointerup', 'pointercancel']) {
      window.addEventListener(ev, () => jumpEl()?.classList.remove('on'));
    }

    // 釣りのボタン。押している間だけ巻くので、押し始めと離しの両方を拾う
    // 弓のボタン。**押している間だけ引き絞る**ので、click ではなく
    // pointerdown / pointerup で受ける(釣りと同じ)。
    const bowBtn = () => document.getElementById('walk-bow');
    bowBtn()?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      bowBtn()?.classList.add('press');
      app.archery.press();
    });
    for (const ev of ['pointerup', 'pointercancel']) {
      window.addEventListener(ev, () => app.archery.release());
    }

    const fishBtn = () => document.getElementById('walk-fish');
    fishBtn()?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      fishBtn()?.classList.add('press');
      app.fishing.press();
    });
    for (const ev of ['pointerup', 'pointercancel']) {
      window.addEventListener(ev, () => {
        fishBtn()?.classList.remove('press');
        app.fishing.release();
      });
    }

    window.addEventListener('keydown', (e) => {
      if (!app.walk || islandInputOff()) return;
      // Escape は手前のものから閉じる: 図鑑 → 竿 → 島
      if (e.code === 'Escape') {
        if (app.islandPanels.bookOpen) app.islandPanels.setBook(false);
        else if (app.walk.isAiming) app.archery.stop();
        else if (!app.fishing.quit()) app.island.exit();
        return;
      }
      if (app.islandPanels.bookOpen) return;
      // スペースでページが送られないように(歩いている間だけ)
      if (e.code === 'Space') e.preventDefault();
      // 釣り場ではスペース/F が釣りの操作になる(押しっぱなしで巻く)
      if ((e.code === 'Space' || e.code === 'KeyF') && (app.walk.isFishing || app.walk.spot)) {
        if (!e.repeat) app.fishing.press();
        return;
      }
      app.walk.setKey(e.code, true);
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space' || e.code === 'KeyF') app.fishing.release();
      app.walk?.setKey(e.code, false);
    });
    // 立っている場所の表示は毎フレームだと重いので、間引いて更新する
    setInterval(() => { if (app.walk) app.island.updateHud(); }, 400);
    // 引き絞りだけは細かく出す(離す頃合いが読めないと駆け引きにならない)
    setInterval(() => app.archery.renderDraw(), 40);
  }

  return {
    attach,
    jumpEl,
    stickHide: walkStickHide,
  };
}
