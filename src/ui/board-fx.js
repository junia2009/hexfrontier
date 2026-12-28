// @ts-check
// 対戦の盤に重ねる演出(手番の合図・獲得・2D のサイコロ・交易のバナー)
//
// state を読んで #fx に短い絵を足すだけで、ゲームは進めない。
// app は main.js の窓口(読むだけ。中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */
/** @import { Action, Awaiting, Cards, GameState, Pid, Player } from '../types.d.ts' */

import { RESOURCES, isResource } from '../state.js';
import { entriesOf } from '../typed.js';
import { currentTitle } from '../progress.js';
import { PLAYER_COLORS } from '../render/board-render.js';
import { avatarSvg } from '../render/avatars.js';
import { RES_ICON, COM_ICON } from '../render/hud-render.js';

/** @param {App} app */
export function createBoardFx(app) {
  // ---- 手番の合図 ----
  //
  // 「気づいたら自分の番だった」を無くすための演出。
  // 手番が移るたびに、誰の番かを画面の真ん中に大きく出す。

  // いま手を打つ人。初期配置は awaiting が順番を持っているのでそちらを見る。
  /** @param {GameState} s */
  function onTheClock(s) {
    if (!s || (s.phase !== 'main' && s.phase !== 'setup')) return null;
    if (s.phase === 'setup') return s.awaiting?.players[0] ?? null;
    return s.currentPlayer;
  }

  // 「同じ手番」を表す鍵。割り込み(捨て札・盗賊)では変わらないので連打しない。
  /** @param {GameState} s */
  function turnKey(s) {
    const pid = onTheClock(s);
    if (pid == null) return null;
    return s.phase === 'setup' ? `setup:${s.setup.index}` : `main:${s.turn}:${pid}`;
  }

  /** @type {string | null} */
  let lastTurnKey = null;

  function maybeTurnFx() {
    // あそびかた画面などへ寄り道しているあいだは光らせない。
    // 鍵は覚えたままにして、戻ってきただけで同じ手番を告げ直さないようにする。
    if (app.screen !== 'game') {
      document.body.classList.remove('myturn');
      return;
    }
    const key = turnKey(app.state);
    if (key == null) { // 決着後・対戦前
      lastTurnKey = null;
      document.body.classList.remove('myturn');
      return;
    }
    const pid = onTheClock(app.state);
    document.body.classList.toggle('myturn', pid === app.HUMAN);
    if (key === lastTurnKey) return;
    lastTurnKey = key;
    // デモ再生中は出さない(台本の字幕が進行を説明しているので、被ると読みにくい)
    if (app.demoRunning) return;
    showTurnFx(pid);
  }

  /** @param {Pid | null} pid */
  function showTurnFx(pid) {
    const p = pid == null ? null : app.state.players[pid];
    if (!p || pid == null) return;
    const fxEl = /** @type {HTMLElement} */ (document.getElementById('fx'));
    fxEl.querySelector('.turnfx')?.remove(); // 早送り気味に進んだときは前の合図を捨てる
    const mine = pid === app.HUMAN;
    const myTitle = currentTitle(app.progress);
    const div = document.createElement('div');
    div.className = `turnfx ${mine ? 'me' : ''}`;
    div.style.setProperty('--pc', PLAYER_COLORS[pid]);
    div.innerHTML = `
      <span class="turnfx-band"></span>
      <span class="turnfx-card">
        <span class="chip">${avatarSvg(pid)}</span>
        <span class="turnfx-text">
          <b>${mine ? 'あなたの番' : `${p.name}の番`}</b>
          <small>${
            // 自分の手番では称号を出す。モバイルはプレイヤー行が畳まれていて
            // 名前の横の称号が見えないので、毎手番ここで返す。
            mine && myTitle ? `〈${myTitle}〉 ` : ''
          }${app.state.phase === 'setup' ? '初期配置' : `${app.state.turn + 1}ターン目`}</small>
        </span>
      </span>`;
    fxEl.appendChild(div);
    const life = mine ? 2000 : 1100;
    setTimeout(() => div.classList.add('out'), life);
    setTimeout(() => div.remove(), life + 420);
  }

  // 資源獲得のフローティング表示(ロール後)
  /** @param {Player['resources'][]} before */
  function showGainFx(before) {
    const fxEl = /** @type {HTMLElement} */ (document.getElementById('fx'));
    const topBase = app.isMobile() ? Math.round(window.innerHeight * 0.24) : 34;
    let row = 0;
    for (const p of app.state.players) {
      const gains = RESOURCES.filter((r) => p.resources[r] > before[p.id][r]).map(
        (r) => `${RES_ICON[r]}+${p.resources[r] - before[p.id][r]}`,
      );
      if (!gains.length) continue;
      const div = document.createElement('div');
      div.className = 'gain';
      div.textContent = `${p.name} ${gains.join(' ')}`;
      div.style.left = 'calc(50% - 80px)';
      div.style.top = `${topBase + row * 34}px`;
      fxEl.appendChild(div);
      setTimeout(() => div.remove(), 1700);
      row++;
    }
  }

  // 2D表示時のダイスロール演出(3Dは物理ダイスがあるのでDOM版は2D専用)
  /** @type {Record<number, number[]>} */
  const PIP_FX = {
    1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8],
  };
  const EV_FX = { ship: '⛵', trade: '🧵', politics: '🪙', science: '📜' };

  /**
   * @param {[number, number]} dice
   * @param {GameState['eventDie']} eventDie
   */
  function showDiceRollFx(dice, eventDie) {
    const fxEl = /** @type {HTMLElement} */ (document.getElementById('fx'));
    fxEl.querySelector('.rollfx')?.remove(); // 連続ロールは前の演出を破棄
    const wrap = document.createElement('div');
    wrap.className = 'rollfx';
    /** @param {number} n */
    const pips = (n) =>
      Array.from({ length: 9 }, (_, i) => `<i class="${PIP_FX[n].includes(i) ? 'on' : ''}"></i>`).join('');
    const cak = app.state.mode === 'cak';
    wrap.innerHTML = `
      <span class="rdie ${cak ? 'rdie-red' : ''}">${pips(dice[0])}</span>
      <span class="rdie ${cak ? 'rdie-yellow' : ''}">${pips(dice[1])}</span>
      ${eventDie ? `<span class="rdie rdie-ev">${EV_FX[eventDie]}</span>` : ''}`;
    fxEl.appendChild(wrap);

    // 転がっている間はランダムな目をパラパラ切り替え、着地で本当の目を見せる
    const dies = wrap.querySelectorAll('.rdie:not(.rdie-ev)');
    const evEl = wrap.querySelector('.rdie-ev');
    const shuffle = setInterval(() => {
      for (const d of dies) d.innerHTML = pips(1 + Math.floor(Math.random() * 6));
      if (evEl) evEl.textContent = Object.values(EV_FX)[Math.floor(Math.random() * 4)];
    }, 90);
    setTimeout(() => {
      clearInterval(shuffle);
      dies[0].innerHTML = pips(dice[0]);
      dies[1].innerHTML = pips(dice[1]);
      if (evEl && eventDie) evEl.textContent = EV_FX[eventDie];
      wrap.classList.add('land');
    }, 620);
    setTimeout(() => wrap.classList.add('out'), 1750);
    setTimeout(() => wrap.remove(), 2100);
  }

  // ロール後の演出: 3Dは物理ダイス、2DはDOMダイス
  function rollFx() {
    if (!app.state.dice) return;
    if (app.viewMode === '3d' && app.renderer3d) {
      app.renderer3d.rollDice(app.state.dice, app.state.mode === 'cak' ? app.state.eventDie : null);
    } else {
      showDiceRollFx(app.state.dice, app.state.mode === 'cak' ? app.state.eventDie : null);
    }
  }

  /** @param {Cards} obj */
  const tradeItems = (obj) =>
    entriesOf(obj)
      .map(([r, n]) => `${isResource(r) ? RES_ICON[r] : COM_ICON[r]}×${n}`)
      .join(' ');

  /**
   * @param {string} cls
   * @param {string} html
   * @param {number} [life]
   */
  function tradeBanner(cls, html, life = 2100) {
    const fxEl = /** @type {HTMLElement} */ (document.getElementById('fx'));
    const div = document.createElement('div');
    div.className = cls;
    div.innerHTML = html;
    fxEl.appendChild(div);
    setTimeout(() => div.classList.add('out'), life);
    setTimeout(() => div.remove(), life + 500);
  }

  // 交易成立の目立つバナー(誰が何を渡し何を得たか)
  /**
   * @param {string} aName
   * @param {string} bName
   * @param {Cards} give
   * @param {Cards} receive
   */
  function showTradeFx(aName, bName, give, receive) {
    tradeBanner('tradefx', `
      <div class="tf-title">🤝 交易成立!</div>
      <div class="tf-line"><b>${aName}</b><span class="tf-items">${tradeItems(give)}</span><span class="tf-arrow">➜</span><b>${bName}</b></div>
      <div class="tf-line"><b>${aName}</b><span class="tf-arrow">⬅</span><span class="tf-items">${tradeItems(receive)}</span><b>${bName}</b></div>`);
  }

  // 不成立のバナー。提案しっぱなしで結果が分からないままにしない。
  /**
   * @param {string} line
   * @param {Cards} give
   * @param {Cards} receive
   */
  function showTradeDenyFx(line, give, receive) {
    tradeBanner('tradefx deny', `
      <div class="tf-title">🚫 交易は不成立</div>
      <div class="tf-line">${line}</div>
      <div class="tf-line"><span class="tf-items">${tradeItems(give)}</span><span class="tf-arrow">⇄</span><span class="tf-items">${tradeItems(receive)}</span></div>`);
  }

  // 一斉提案の決着でバナーを出す(人間・CPU どちらの取引でも、成立・不成立とも)。
  // 返事が全員ぶん揃った最後の RESPOND_TRADE か、複数応諾後の CHOOSE_TRADE が決着点。
  /**
   * @param {Action} action
   * @param {Awaiting | null} prevAwaiting
   */
  function maybeTradeFx(action, prevAwaiting) {
    if (action.type === 'RESPOND_TRADE' && prevAwaiting?.type === 'tradeOffer') {
      if (prevAwaiting.players.length > 1) return; // まだ返事待ちの人が残っている
      const { from, give, receive, replies } = prevAwaiting.context;
      const accepted = Object.entries({ ...replies, [action.player]: !!action.accept })
        .filter(([, yes]) => yes)
        .map(([id]) => Number(id));
      if (accepted.length === 0) {
        showTradeDenyFx('誰も応じませんでした', give, receive);
      } else if (accepted.length === 1) {
        showTradeFx(app.state.players[from].name, app.state.players[accepted[0]].name, give, receive);
      }
      // 2人以上応じたときは相手を選ぶダイアログが開くので、まだバナーは出さない
      return;
    }
    if (action.type === 'CHOOSE_TRADE' && prevAwaiting?.type === 'tradeChoose') {
      const { from, give, receive } = prevAwaiting.context;
      if (action.partner == null) {
        showTradeDenyFx(`<b>${app.state.players[from].name}</b>が取りやめました`, give, receive);
      } else {
        showTradeFx(app.state.players[from].name, app.state.players[action.partner].name, give, receive);
      }
    }
  }

  // 新しい対戦を始めた。1手目の合図から出し直す
  function resetTurn() { lastTurnKey = null; }

  return { maybeTurnFx, showGainFx, rollFx, maybeTradeFx, resetTurn };
}
