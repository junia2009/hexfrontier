// @ts-check
// はじめての対戦の画面。案内の札と、タイトルの入口。
// 何を言うかは lesson.js が決める。ここは出して、押されたら盤へ渡すだけ。
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */
/** @import { HonorSign, LessonAdvice } from '../types.d.ts' */

import { track } from '../analytics.js';
import {
  LESSON, advise, firstNote, isLesson, lessonSigns, yieldNote,
} from '../lesson.js';
import { setHTML } from '../render/dom.js';
import { createGame } from '../state.js';
import { lsGet, lsSet } from '../storage.js';

/** @param {App} app */
export function createLessonPanel(app) {
  let off = false;          // 案内を消しているか(札を押せば戻る)
  /** @type {Record<string, string>} */
  let seen = {};            // もう出した一言
  let roomAt = '';          // 盤を寄せた場面
  let rolledAt = '';        // どの手番の出目か
  let rolled = '';          // その出目で何が入ったか
  /** @type {LessonAdvice | null} */
  let now = null;

  const running = () => app.screen === 'game' && isLesson(app.state)
    && !app.isOnline() && !app.demoRunning;

  function start() {
    off = false;
    seen = {};
    rolledAt = '';
    rolled = '';
    app.setSeat(0);
    app.setScreen('game');
    app.setGame(createGame({
      ...LESSON,
      seed: (Date.now() % 0x7fffffff) || 1,
      mode: 'base',
      difficulty: 'easy',
      diceMode: 'balanced',
      humanIndex: app.HUMAN,
    }));
    app.boardFx.resetTurn();
    track('lesson-start');
    app.refresh();
    app.scheduleCpu();
  }

  // 終わりまで遊んだ。次からタイトルは、ふつうの対戦をいちばん上に出す
  function finished() {
    lsSet('lesson', 'done');
    track('lesson-end');
  }

  // 盤を描く前に1度だけ呼ぶ。いまの場面の案内を決めて、盤の札を返す
  // (案内が無いときは null で、いつもの札のまま)
  /** @returns {HonorSign[] | null} */
  function sync() {
    now = null;
    if (!running()) return null;
    const { state, ui, HUMAN } = app;
    // 出目の説明は振った直後の盤で作る。refresh は1手ごとに来るので取りこぼさない
    const key = state.turnFlags.rolled ? `${state.turn}:${state.currentPlayer}` : '';
    if (key !== rolledAt) {
      rolledAt = key;
      rolled = key ? yieldNote(state, HUMAN) : '';
    }
    if (off) return null;
    now = advise(state, ui, HUMAN, rolled);
    const signs = lessonSigns(state, ui, HUMAN, now);
    return signs.length ? signs : null;
  }

  // 盤で選ぶあいだは、案内の札に隠れない所へ盤を寄せる。
  // 場面が変わったときだけ動かす(毎回やると、見ている間に盤が揺れる)
  /** @param {HTMLElement | null} card */
  function makeRoom(card) {
    const r3 = app.renderer3d;
    const h = app.ui?.highlights;
    const picking = !!(card && now && !app.ui.dialog && (h?.vertices?.length || h?.edges?.length || h?.hexes?.length));
    const key = picking ? `${app.ui.mode}:${window.innerWidth}:${window.innerHeight}` : '';
    if (!r3 || key === roomAt) return;
    roomAt = key;
    if (!picking || !card) return r3.setClear(null);
    const view = r3.renderer.domElement.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const phone = document.body.classList.contains('mobile');
    r3.setClear(phone
      ? { left: 18, right: view.width - 18, top: 112, bottom: box.top - view.top - 14 }
      : { left: box.right - view.left + 30, right: view.width - 60, top: 70, bottom: view.height - 50 }, app.state.board);
  }

  // 案内を出す。HUD を描いたあとに呼ぶ(押すボタンに印を付けるため)
  function render() {
    renderTitle();
    const el = document.getElementById('coach');
    if (!el) return;
    const on = running();
    el.classList.toggle('on', on && (off || !!now));
    el.classList.toggle('off', off);
    // 下から出るダイアログの上でも読めるように、そのときだけ上へ移す
    el.classList.toggle('up', !!app.ui?.dialog);
    if (!on || off) makeRoom(null);
    if (!on) return;
    if (off) {
      setHTML(el, '<button data-act="lesson-toggle">案内を出す</button>');
      return;
    }
    if (!now) return makeRoom(null);
    const note = firstNote(app.state, app.HUMAN, seen);
    const spots = (now.spots ?? []).map((s, i) => `<button class="coach-spot" data-act="lesson-spot:${i}">
      <i>${i + 1}</i><span><b>${s.label}</b><small>${s.why}</small></span></button>`).join('');
    el.classList.toggle('pick', !!spots);
    setHTML(el, `<div class="coach-head"><b>${now.head}</b>
        <button data-act="lesson-toggle" aria-label="案内を消す">消す</button></div>
      ${now.text ? `<p>${now.text}</p>` : ''}${spots ? `<div class="coach-spots">${spots}</div>` : ''}
      ${note ? `<p class="coach-note">${note}</p>` : ''}`);
    if (now.act) document.querySelector(`#bottom [data-act="${now.act}"]:not(:disabled)`)?.classList.add('coach-glow');
    makeRoom(el);
  }

  // まだ1戦も終えていない人には、これをいちばん上に出す
  function renderTitle() {
    if (app.screen !== 'title') return;
    document.body.classList.toggle('newcomer', !app.progress.games.length && !lsGet('lesson'));
  }

  // 知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
      case 'lesson-start': start(); return true;
      case 'lesson-toggle': off = !off; app.refresh(); return true;
      case 'lesson-spot': {   // 札のかわりに、案内の行を押して選ぶ
        const spot = now?.spots?.[Number(arg)];
        if (!spot) return true;
        if (app.ui.mode === 'setup-settlement') {
          app.ui.pendingVertex = spot.vertexId;
          app.ui.mode = 'setup-road';
        } else {
          app.ui.pending = { vertexId: spot.vertexId };
        }
        app.refresh();
        return true;
      }
      default: return false;
    }
  }

  return { onAct, start, sync, render, finished };
}
