// @ts-check
// 蛮族を射る遊びの画面(弓のボタン・波と残りのバー・外の敵の印・結果)と、
// 大会の点の申告
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App, Raid } from '../app.d.ts' */
/** @import { RaidEvent } from '../island.d.ts' */
/** @import { ContestView } from '../types.d.ts' */

import { achievementById } from '../achievements.js';
import { addRaidRun } from '../progress.js';
import { COIN_ICON } from '../rewards.js';
import { setHTML } from '../render/dom.js';

/** @param {App} app */
export function createArcheryPanel(app) {
  // ---- 蛮族を射る ----

  const bowEl = () => document.getElementById('walk-bow');
  /** @type {(id: string, v: boolean) => void} */
  const on = (id, v) => document.getElementById(id)?.classList.toggle('on', !!v);

  // 大会として構えているか。立っているのは同じ櫓でも、種と点の行き先が変わる
  let raidNet = false;
  let raidCounted = false;  // この回をもう記録に足したか
  let raidSent = -1;        // サーバーへ最後に送った点
  let raidOver = false;     // 大会中に力尽きたか(その回はもう構えられない)

  // 1回ぶんを端末の記録に足す。実績はここで解除される。
  //
  // **数えるのは1回につき1度だけ。** 力尽きた時点('over')で数え、そのあと
  // 弓をおろしても二重には数えない ── 自己最高は伸びないが、遊んだ回数が
  // 2回増える。
  /** @param {Raid | null} r */
  function noteRaidRun(r) {
    if (!r || raidCounted) return;
    raidCounted = true;
    // 1本も射たずにおろした回は数えない(記録にならないのに回数だけ増える)
    if (!r.shots) return;
    const res = addRaidRun(app.progress, {
      score: r.score, wave: r.wave, shots: r.shots, hits: r.hits,
    });
    app.setProgress(res.progress);
    // 実績が付かない回でも稼ぎは伝える。**ここで早く return すると、
    // 銀貨が黙って増えるだけになって、何で稼げたのか分からない**
    if (res.unlocked.length) {
      app.sfx.play('win');
      const a = achievementById(res.unlocked[0]);
      app.walkNote(`🎉 実績を解除: ${a?.icon ?? ''} ${a?.name ?? ''}`);
      return;
    }
    if (res.coins) app.walkNote(`${COIN_ICON} +${res.coins} 島の銀貨`);
    app.noteQuestsDone(res.quests, res.questCoins, res.coins ? 1400 : 0);
  }

  // 大会中の点をサーバーへ。合計を送るので、1通落ちても次で追いつく。
  // 変わっていないときは送らない(矢が外れるたびに送っても意味がない)。
  /**
   * @param {Raid | null} r
   * @param {boolean} [over]
   */
  function reportRaid(r, over = false) {
    if (!raidNet || !r) return;
    if (app.contest?.kind !== 'raid' || app.contest.phase !== 'running') return;
    if (!over && r.score === raidSent) return;
    raidSent = r.score;
    app.meetSend('report', { score: r.score, wave: r.wave, over });
  }

  // 大会の様子が届いたとき、こちらの弓を合わせる。
  //
  // 始まったら大会の波へ切り替え、終わったら弓をおろす ── 時間切れのあとも
  // 撃てるままだと、順位が出たあとに点が伸びているように見える。
  /** @param {ContestView | null} c */
  function syncRaidContest(c) {
    if (!app.walk || c?.kind !== 'raid') return;
    const seat = app.mySeat();
    const running = c.phase === 'running' && seat != null && c.entries.includes(seat);
    if (running === raidNet) return;
    // ひとりで撃っていた回はここで締める(種が変わるので続けられない)
    if (app.walk.isAiming) stopArchery();
    raidNet = running;
    raidOver = false;
    if (!running) return;
    if (app.walk.atPost) startArchery();
    else app.walkNote('🏹 浜の櫓へ! そこで弓を構える');
  }

  // 櫓のそばに来た/離れた
  /** @param {boolean} near */
  function onWatchPost(near) {
    if (app.walk?.isAiming) return;   // 射っている最中は触らない
    if (near) { setBowButton('ready'); app.walkNote('🏹 ここで弓を構えられる'); }
    else bowEl()?.classList.remove('on');
  }

  function startArchery() {
    app.endAim();
    if (!app.walk || app.walk.isAiming) return;
    if (raidNet && raidOver) { app.walkNote('🏹 この回はここまで'); return; }
    // 乱数は**この遊び専用**。対戦の state.rng は回さない。
    // 大会中はサーバーが配った種で撃つ ── 全員が同じ波を迎え撃たないと、
    // 「そっちは楽な波だった」で腕前の比べようがなくなる。
    const seed = raidNet && app.contest?.seed ? app.contest.seed : (Date.now() ^ 0x9e3779b9) >>> 0;
    if (!app.walk.startArchery(seed)) return;
    raidCounted = false;
    raidSent = -1;
    // ボタンはそのまま残して「ひく」に変える ── 構えたとたんに消すと、
    // 弓を引く手だてが画面から無くなる(実際そうなっていた)。
    setBowButton('draw');
    on('aim-mark', true);
    on('aim-draw', true);
    on('aim-bar', true);
    on('aim-result', false);
    app.jumpEl()?.style.setProperty('display', 'none');
    app.setWalkExitLabel(false);
    const el = document.querySelector('[data-act="walk-exit"]');
    if (el) el.textContent = '✕ おろす';   // 帯に収める(長い札は切れる)
    document.getElementById('walk-hud')?.classList.add('fishing');
    renderAimBar();
    showRaidFx('1波 が来る', '沖から蛮族船が寄せてくる');
    app.sfx.play('ui');
  }

  // 🏹 のボタン。'ready' = 構える / 'draw' = 引く / 'done' = やめる
  const BOW_BTN = {
    ready: ['🏹', 'かまえる'],
    draw: ['🏹', 'ひく'],
    done: ['✓', 'おわり'],
  };
  /** @param {'ready' | 'draw' | 'done'} kind */
  function setBowButton(kind) {
    const el = bowEl();
    if (!el) return;
    const [icon, label] = BOW_BTN[kind] ?? BOW_BTN.ready;
    el.innerHTML = `${icon}<span>${label}</span>`;
    el.classList.add('on');
  }

  function stopArchery() {
    if (!app.walk?.isAiming) return;
    // 弓をおろした回も記録に残す(力尽きた回は 'over' で数え済み)
    noteRaidRun(app.walk.raid);
    app.walk.stopArchery();
    setBowButton('ready');
    // 射終わりの札も一緒に片付ける。残しておくと、弓をおろして歩き出しても
    // 「撃退 9」の札が島の上に浮かんだままになる
    for (const id of ['aim-mark', 'aim-draw', 'aim-bar', 'aim-result']) on(id, false);
    document.getElementById('aim-marks')?.replaceChildren();
    document.getElementById('aim-fx')?.replaceChildren();
    app.jumpEl()?.style.removeProperty('display');
    app.setWalkExitLabel(false);
    document.getElementById('walk-hud')?.classList.remove('fishing');
    bowEl()?.classList.toggle('on', !!app.walk.atPost);
  }

  // 波・撃退数・残り。1フレームごとに書き直すと重いので、変わったときだけ
  let aimShown = '';
  function renderAimBar() {
    const r = app.walk?.raid;
    const el = document.getElementById('aim-bar');
    if (!r || !el) return;
    // 大会中は上に大会のバーが出ているので1段ずらす(同じ位置に置いてある)
    el.classList.toggle('stacked', !!raidNet);
    const html = `<span>🌊 ${r.wave}波</span><span class="t">🏹 ${r.score}</span>`
      + `<span class="life">${'🛡'.repeat(r.lives)}${'·'.repeat(Math.max(0, 3 - r.lives))}</span>`;
    if (setHTML(el, html)) aimShown = html;
  }

  // 弓を引き始めた/離した。ボタンでも鍵盤でも同じ道を通す
  function bowPress() {
    if (!app.walk) return;
    if (!app.walk.isAiming) { startArchery(); return; }
    if (app.walk.raid?.over) { stopArchery(); return; }
    app.walk.setDrawing(true);
  }

  function bowRelease() {
    bowEl()?.classList.remove('press');
    if (app.walk?.isAiming) app.walk.setDrawing(false);
  }

  // 波の合図。**本筋のターン開始(showTurnFx)と同じ見せ方を借りる。**
  // 帯が走って札が出る、あの形をそのまま使うと「区切りがついた」が一目で伝わる
  // ── 見せ方を2つに分けても覚えることが増えるだけ。
  /**
   * @param {string} title
   * @param {string} sub
   * @param {string} [tone]
   */
  function showRaidFx(title, sub, tone = 'me') {
    const host = document.getElementById('aim-fx');
    if (!host) return;
    host.querySelector('.turnfx')?.remove();   // 続けて出たら前のは捨てる
    const div = document.createElement('div');
    div.className = `turnfx ${tone}`;
    div.style.setProperty('--pc', '#ffd97d');
    div.innerHTML = `
      <span class="turnfx-band"></span>
      <span class="turnfx-card">
        <span class="chip">🏹</span>
        <span class="turnfx-text"><b>${title}</b><small>${sub}</small></span>
      </span>`;
    host.appendChild(div);
    setTimeout(() => div.classList.add('out'), 1700);
    setTimeout(() => div.remove(), 2120);
  }

  // 画面の外にいる敵を、端の三角で知らせる。
  // 構えているカメラは狭いので、視界の外から寄せてきた船に気づけない。
  const aimMark = { at: 0 };
  function renderAimMarks() {
    const host = document.getElementById('aim-marks');
    const w = app.walk;
    if (!host || !w?.raid) return;
    const marks = w.offScreenTargets();
    // 数が変わったときだけ作り直す(毎回 innerHTML を書くと押せなくなる ── dom.js)
    while (host.childElementCount > marks.length) host.lastElementChild?.remove();
    while (host.childElementCount < marks.length) host.appendChild(document.createElement('i'));
    marks.forEach((m, i) => {
      const el = /** @type {HTMLElement} */ (host.children[i]);
      el.className = m.kind === 'foe' ? 'foe' : '';
      el.style.left = `${m.x}px`;
      el.style.top = `${m.y}px`;
      el.style.transform = `rotate(${m.deg}deg)`;
    });
  }

  // 射終わり。結果を出して、少し置いてから弓をおろす
  /** @param {Raid} r */
  function showRaidResult(r) {
    const el = document.getElementById('aim-result');
    if (!el) return;
    const acc = r.shots ? Math.round((r.hits / r.shots) * 100) : 0;
    el.innerHTML = `🏹 撃退 <b>${r.score}</b><br>`
      + `<small>${r.wave}波までしのいだ ・ 命中 ${acc}%</small>`;
    el.classList.add('on');
    app.sfx.play('ui');
  }

  // 射っている最中の出来事(walk-mode の onRaidEvent)
  /** @param {RaidEvent} e */
  function onRaidEvent(e) {
    const raid = app.walk?.raid;
    if (!raid) return;
    if (e.type === 'sink' || e.type === 'down') app.sfx.play('ui');
    if (e.type === 'over') {
      showRaidResult(raid);
      setBowButton('done');
      noteRaidRun(raid);
      // 大会では、力尽きたらその回は終わり。構え直せると同じ波をもう一度
      // 撃ててしまう(サーバーは点を凍結するが、櫓に立ち続ける意味がない)
      if (raidNet) raidOver = true;
    }
    reportRaid(raid, e.type === 'over');
    if (e.type === 'cleared') {
      showRaidFx(`${e.wave}波 を凌いだ`, `撃退 ${e.score} ・ まもなく次の波`);
      app.sfx.play('ui');
    }
    if (e.type === 'wave') showRaidFx(`${e.wave}波 が来る`, `船が ${e.wave === 1 ? '' : 'さらに'}増える`);
    renderAimBar();
  }

  function onRaidHurt() {
    renderAimBar();
    app.walkNote('🛡 浜を破られた!');
  }

  // 引き絞りの帯。細かく呼ぶ(離す頃合いが読めないと駆け引きにならない)
  function renderDraw() {
    if (!app.walk?.isAiming) return;
    const k = app.walk.draw;
    const bar = document.getElementById('aim-draw');
    const fill = /** @type {HTMLElement | null | undefined} */ (bar?.firstElementChild);
    if (fill) fill.style.width = `${Math.round(k * 100)}%`;
    bar?.classList.toggle('full', k >= 1);
    renderAimMarks();
  }

  // 島を出た。大会の回を次の島へ持ち越さない
  function reset() {
    raidNet = false;
    raidOver = false;
  }

  return {
    onPost: onWatchPost,
    onRaidEvent,
    onRaidHurt,
    syncContest: syncRaidContest,
    press: bowPress,
    release: bowRelease,
    stop: stopArchery,
    renderDraw,
    reset,
  };
}
