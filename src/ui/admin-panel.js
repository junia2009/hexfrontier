// @ts-check
// 管理者の隠し口の画面。中身(配れるもの・叩く回数)は admin.js
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */

import {
  GRANT, addCoins as adminCoins, dropAll as adminDropAll, emptyGate,
  grantAll as adminGrantAll, tapGate, tapsLeft,
} from '../admin.js';
import { setHTML } from '../render/dom.js';
import { COIN_ICON } from '../rewards.js';
import { ITEMS, owns } from '../shop.js';

/** @param {App} app */
export function createAdminPanel(app) {
  // ---- 管理者の隠し口(admin.js)----
  //
  // **作る側が店を試すためのもの。** 版の表示を続けて7回叩くと開く。
  // 出荷物に入れてよい理由(配れる中身がもともと勝ち負けに効かない)は
  // admin.js のいちばん上にある。
  let adminGate = emptyGate();

  function adminTap() {
    const r = tapGate(adminGate, Date.now());
    adminGate = r.gate;
    const tag = document.getElementById('build-tag');
    // 近づいたら版の表示を光らせる。**無言だと壊れたのかと思う**
    tag?.classList.toggle('adm-near', !r.open && tapsLeft(adminGate) <= 3);
    if (!r.open) return;
    tag?.classList.remove('adm-near');
    app.sfx.play('win');
    setAdmin(true);
  }

  /** @param {boolean} on */
  function setAdmin(on) {
    const el = document.getElementById('admin');
    if (on) renderAdmin();
    el?.classList.toggle('on', !!on);
  }

  function renderAdmin() {
    const el = document.getElementById('admin-body');
    if (!el) return;
    const owned = ITEMS.filter((i) => owns(app.progress, i.id)).length;
    setHTML(el, `
      <div class="adm-row"><b>${COIN_ICON} 手持ち</b>
        <span>${app.progress.coins ?? 0} 枚(通算 ${app.progress.coinsEarned ?? 0})</span></div>
      <div class="adm-row"><b>🛍 持っている品</b><span>${owned} / ${ITEMS.length}</span></div>
      <div class="adm-row"><b>銀貨を足す</b>
        <button class="primary" data-act="admin-coins">+${GRANT}</button></div>
      <div class="adm-row"><b>店の品を全部持つ</b>
        <button class="primary" data-act="admin-all">そろえる</button></div>
      <div class="adm-row"><b class="adm-warn">買った品を手放す</b>
        <button data-act="admin-drop">${adminDropAsk ? '本当に手放す' : '手放す'}</button></div>
      <p class="adm-note">「手放す」は買い物まわりだけ消します(持ち物・飾りの手持ち・
        島に置いた飾り・着けているもの)。戦績も図鑑も実績も残ります。</p>
      <p class="adm-note">ここは検証用の口です。配れるのは見た目の品と、
        大会では閉じる道具だけ ── 勝ち負けにも実績にも効きません。</p>`);
  }

  let adminDropAsk = false;

  // 配ったあとの後始末。**買った品は島の遊びにも盤にも効く**ので、
  // 開いている画面をまとめて入れ直す ── ここを忘れると、店で買ったのに
  // 島の道具が増えない・柄が変わらない、が起きる。
  /** @param {string} note */
  function afterAdmin(note) {
    app.applyGear();
    app.applyOwned();
    app.syncDecor();
    renderAdmin();
    app.renderBag();
    app.sfx.play('ui');
    if (app.screen === 'walk') app.walkNote(note);
    if (app.ui) app.refresh();
  }

  // 隠し口のボタン(data-act="admin-…")。知らない名前なら false
  /**
   * @param {string} act
   * @returns {boolean}
   */
  function onAct(act) {
    switch (act) {
    case 'admin-tap': adminTap(); return true;
    case 'admin-close': setAdmin(false); adminDropAsk = false; return true;
    case 'admin-coins':
      app.setProgress(adminCoins(app.progress));
      afterAdmin(`${COIN_ICON} 銀貨を ${GRANT} 足した`);
      return true;
    case 'admin-all':
      app.setProgress(adminGrantAll(app.progress));
      afterAdmin('🛍 店の品を全部持った');
      return true;
    // 手放すのは戻せないので、**2回押させる**(記録を消すと同じ作法)
    case 'admin-drop':
      if (!adminDropAsk) { adminDropAsk = true; renderAdmin(); return true; }
      adminDropAsk = false;
      app.setProgress(adminDropAll(app.progress));
      afterAdmin('↩️ 買った品を手放した');
      return true;
      default: return false;
    }
  }

  return {
    onAct,
  };
}
