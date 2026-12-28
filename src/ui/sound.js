// @ts-check
// 音(BGM・効果音)と、アクション1つぶんの演出
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */
/** @import { Action, GameState } from '../types.d.ts' */

import { Bgm } from '../audio/bgm.js';
import { icon } from '../render/icons.js';
import { raceIntensity, raceScene } from '../audio/score.js';
import { Sfx, sfxForAction, sfxForEnd, suspendAudio } from '../audio/sfx.js';
import { computePoints as vpOf, pointsToWin } from '../rules/victory.js';

/** @param {App} app */
export function createSound(app) {
  // BGM(Web Audio 生成)。iOSの自動再生制限のため初回タップで開始する
  const bgm = new Bgm();
  app.settings.bgm = bgm.enabled;
  function syncBgmButtons() {
    for (const b of document.querySelectorAll('[data-act="bgm-toggle"]')) {
      // アイコン+ラベルの形(タイトルのドック)と、文字だけの形がある。
      // 文字だけの方を textContent で書き換えると中の要素が消えるので分ける。
      const di = b.querySelector('.di');
      if (di) di.innerHTML = icon(bgm.enabled ? 'sound' : 'mute');
      else b.textContent = bgm.enabled ? '🔊 BGM オン' : '🔇 BGM オフ';
      b.classList.toggle('off', !bgm.enabled);
      b.setAttribute('aria-label', bgm.enabled ? 'BGM オン' : 'BGM オフ');
    }
  }

  // 効果音。BGM と AudioContext を共有する(audio/ctx.js)
  const sfx = new Sfx();
  app.settings.sfx = sfx.enabled;

  function attach() {
    document.addEventListener(
      'pointerdown',
      () => bgm.start(),
      { once: true, capture: true },
    );
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) suspendAudio();
      else if (bgm.enabled && bgm.running) bgm.ctx?.resume();
    });
  }

  // アクション1つぶんの演出(音と画面)。
  //
  // 手を出す経路は「自分の操作」「CPU の自動進行」「オンラインでサーバーから届いた手」
  // の3つある。どれも同じ演出を出すので、必ずここを通す ──
  // 経路ごとに書き写していたせいで、CPU の手番だけ音が鳴らない状態になっていた。
  /**
   * @param {Action | null} action
   * @param {GameState | null} prev
   * @param {GameState | null} next
   * @param {{ skipBoardFx?: boolean }} [opts]
   */
  function playFx(action, prev, next, { skipBoardFx = false } = {}) {
    if (!action || !prev || !next) return;
    if (!skipBoardFx) {
      app.boardFx.maybeTradeFx(action, prev.awaiting);
      if (action.type === 'ROLL_DICE') {
        app.boardFx.showGainFx(prev.players.map((p) => ({ ...p.resources })));
        app.boardFx.rollFx();
      }
    }
    // オンラインでも setSeat() で自席になっている。観戦中は「自分」がいない
    const me = app.HUMAN < 0 ? null : app.HUMAN;
    for (const { name, delay } of sfxForAction(action, prev, next, me)) {
      if (delay) setTimeout(() => sfx.play(name), delay * 1000);
      else sfx.play(name);
    }
    if (prev.phase !== 'ended' && next.phase === 'ended') {
      setTimeout(() => sfx.play(sfxForEnd(next, me)), 600);
    }
  }

  // ---- インタラクティブミュージック ----
  //
  // **いま何を鳴らすかの判断は、この2つに閉じる。** 場面の切り替えを
  // あちこちに書くと、増やしたときに必ずどこかが古くなる。

  // 上がりへの近さ。**公開されている点だけで作る** ── 隠し勝利点まで見ると、
  // 手札を見ていない人にも音で漏れてしまう(computePoints の既定は公開分のみ)。
  // 「自分が近い」ではなく「いちばん進んでいる人が近い」で見る。
  function racePoints() {
    if (app.walk || app.screen !== 'game' || !app.state?.players) return null;
    try {
      return {
        goal: pointsToWin(app.state),
        best: Math.max(...app.state.players.map((_, i) => vpOf(app.state, i))),
      };
    } catch {
      return null;
    }
  }

  // いまの状況に合う場面。名前は score.js の SCENES と meets.js の id に揃える
  function musicScene() {
    if (app.walk) {
      // ミニゲームが走っている間だけ、その遊びの曲になる
      if (app.islandMeet.contest?.phase === 'running' && app.islandMeet.contest.kind) return app.islandMeet.contest.kind;
      return 'walk';
    }
    if (app.screen !== 'game') return 'title';
    // 対戦は「平常 / 接近 / 王手」で曲想ごと入れ替わる
    const race = racePoints();
    return race ? raceScene(race.best, race.goal) : 'game';
  }

  // 段のなかでの細かい濃さ(主役は上の段の切り替え)
  function musicIntensity() {
    const race = racePoints();
    return race ? raceIntensity(race.best, race.goal) : 0;
  }

  function syncMusic() {
    bgm.setScene(musicScene());
    bgm.setIntensity(musicIntensity());
  }

  // 知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
      case 'bgm-toggle':
        bgm.setEnabled(!bgm.enabled);
        app.settings.bgm = bgm.enabled;
        syncBgmButtons();
        app.refresh();
        return true;
      case 'set-bgm':
        bgm.setEnabled(arg === 'on');
        app.settings.bgm = bgm.enabled;
        syncBgmButtons();
        app.refresh();
        return true;
      case 'set-sfx':
        sfx.setEnabled(arg === 'on'); // オンにしたときは確認用に1音鳴る
        app.settings.sfx = sfx.enabled;
        app.refresh();
        return true;
      default: return false;
    }
  }

  return {
    bgm,
    sfx,
    attach,
    playFx,
    syncMusic,
    syncButtons: syncBgmButtons,
    onAct,
  };
}
