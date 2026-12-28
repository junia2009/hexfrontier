// @ts-check
// 島の釣りの画面(1つのボタン・張りと巻きのバー・釣果の札・投げ先の切り替え)
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */

import { achievementById } from '../achievements.js';
import { bandOf } from '../market.js';
import { contestCm } from '../minigame/fish.js';
import { addCatch } from '../progress.js';
import { COIN_ICON } from '../rewards.js';
import { owns } from '../shop.js';

/** @param {App} app */
export function createFishingPanel(app) {
  // ---- ミニゲーム: 釣り ----
  //
  // 進行は minigame/fishing.js。ここは「押しかた」と「表示」だけを持つ。
  // ボタンは1つで、段階によって役目が変わる:
  //   釣り場に立った → つる(投げる)
  //   投げてから     → 引く。アタリの前に押すと早あわせで逃げられる
  //   アタリ         → 同じ「引く」が赤く光る。ここで押す
  //   勝負           → 押している間だけ巻く
  //   釣果/おしまい  → もう一度
  //
  // 投げてからアタリまでを「まつ」と書いていたが、ボタンは
  // 「押すと何が起きるか」を書く場所なのに"押すな"と言っていて、
  // しかも押すと逃げられる ── 押して損しかしないボタンになっていた。
  // ずっと「引く」にして、早いか遅いかだけの勝負にする。
  // (「あわせる」は釣りの言葉なので使わない)

  const fishEl = () => document.getElementById('walk-fish');
  // ボタンの見た目。段階ごとに [絵, 文字, 目立たせるか]
  /** @type {Record<string, [string, string, boolean]>} */
  const FISH_BTN = {
    ready: ['🎣', 'つる', false],
    cast: ['🎣', '引く', false],
    wait: ['🎣', '引く', false],
    bite: ['❗', '引く!', true],
    fight: ['🎣', 'まく', false],
    landed: ['🎣', 'もう一度', false],
    lost: ['🎣', 'もう一度', false],
  };
  // 逃した理由。何が悪かったのか分からないと、次に活かせない
  /** @type {Record<string, [string, string, string]>} */
  const FISH_LOST = {
    early: ['💨', '早すぎた', 'まだ食いついていません'],
    late: ['💨', '逃げられた', '赤く光ったら すぐ引く'],
    snap: ['✂️', '糸が切れた', '張りすぎ。赤くなる前に手を離す'],
  };

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let fishResultTimer;

  /** @type {string | null} */
  let fishBtnKind = null;   // 釣るボタンの段階。投げ先の切り替えを出す判定に使う

  function resetFishHud() {
    fishBtnKind = null;
    updateCastButton();
    document.getElementById('walk-hud')?.classList.remove('fishing');
    app.setWalkExitLabel(false);
    const j = app.jumpEl();
    if (j) j.style.display = '';
    fishEl()?.classList.remove('on', 'hit', 'press');
    document.getElementById('fish-bars')?.classList.remove('on');
    document.getElementById('fish-note')?.classList.remove('on');
    const r = document.getElementById('fish-result');
    if (r) { r.classList.remove('on', 'miss'); r.innerHTML = ''; }
    clearTimeout(fishResultTimer);
  }

  /** @param {object | null} spot */
  function onFishSpot(spot) {
    if (!spot) { resetFishHud(); return; }
    setFishButton('ready');
    // 夜にランタンを持っていれば言ってあげる(夜だけの魚が来るのが分かる)
    const lantern = owns(app.progress, 'lantern') && app.walk?.night && !app.walk?.contestFishing;
    app.walkNote(`🎣 ここで釣れる${lantern ? ' ・ 🪔 夜の海' : ''}`);
  }

  /** @param {string} kind */
  function setFishButton(kind) {
    const el = fishEl();
    if (!el) return;
    fishBtnKind = kind;
    // 釣っている間は移動の案内を引っ込める(バーと重なる)
    document.getElementById('walk-hud')?.classList.toggle('fishing', kind !== 'ready');
    app.setWalkExitLabel(kind !== 'ready');
    const [icon, label, hit] = FISH_BTN[kind] ?? FISH_BTN.ready;
    el.innerHTML = `${icon}<span>${label}</span>`;
    el.classList.add('on');
    el.classList.toggle('hit', hit);
    // 釣っている間はジャンプを引っ込める(同じ場所に重なるので)
    const j = app.jumpEl();
    if (j) j.style.display = kind === 'ready' ? '' : 'none';
    updateCastButton();
    app.updateStoreButton();
  }

  // 毎フレーム呼ばれる。バーだけを書き換える(innerHTML は段階が変わったときだけ)
  /** @type {string | null} */
  let fishPhase = null;
  /** @param {{ phase: string, tension: number, progress: number }} v */
  function renderFishHud(v) {
    const bars = document.getElementById('fish-bars');
    const fighting = v.phase === 'fight';
    bars?.classList.toggle('on', fighting);
    if (fighting && bars) {
      const fill = (/** @type {string} */ sel) => /** @type {HTMLElement} */ (bars.querySelector(sel));
      fill('.fbar.tension i').style.transform = `scaleX(${v.tension})`;
      fill('.fbar.tension').classList.toggle('danger', v.tension > 0.78);
      fill('.fbar.reel i').style.transform = `scaleX(${v.progress})`;
    }
    if (v.phase !== fishPhase) {
      fishPhase = v.phase;
      setFishButton(v.phase);
      const note = document.getElementById('fish-note');
      if (note) {
        note.textContent = v.phase === 'bite' ? '❗ 引く!' : '';
        note.classList.toggle('on', v.phase === 'bite');
      }
    }
  }

  /** @param {string} name */
  function onFishEvent(name) {
    if (name === 'bite') { app.sfx.play('bite'); return; }
    if (name === 'burst') { app.sfx.play('thrash'); return; }
    if (name === 'landed') { showCatch(); return; }
    if (name === 'lost') showMiss();
  }

  // 釣れた。図鑑に足して、初めて/自己最高なら言ってあげる
  function showCatch() {
    const f = app.walk?.fishing;
    if (!f?.fish) return;
    app.sfx.play('catchFish');
    // 大会中なら記録を申告する。ガラクタは 0cm(釣っても得点にならない)
    // 釣り大会のときだけ申告する。竜の島では釣っても得点にならない
    if (app.contest?.kind === 'fishing' && app.contest.phase === 'running'
        && app.contest.entries.includes(app.mySeat())) {
      // ガラクタと、店の品で開く魚(沖・夜)は 0cm(得点にならない)
      app.meetSend('land', { cm: contestCm(f.fish, f.cm) });
    }
    const r = addCatch(app.progress, f.fish.id, f.cm);
    app.setProgress(r.progress);
    const tag = r.isNew ? '<span class="fr-tag new">はじめて!</span>'
      : r.isRecord ? '<span class="fr-tag best">自己最高!</span>' : '';
    // 売った値は釣果の札に一緒に出す。あとから帯で出すと、
    // 何に対して付いたのか分からなくなる
    // 相場が動いている日は、値のうしろに呼びかたを添える(market.js の帯)。
    // **平年なみの帯は出さない**(帯の flat)── 毎回出ると読み飛ばすように
    // なって、高値の日に気づけなくなる。「×1.0 のときだけ」で消したつもりが
    // 0.9 でも「〜 平年なみ」が出ていた(実機)。
    const b = bandOf(r.rate);
    const band = b.flat ? null : b;
    const sold = r.coins
      ? `<div class="fr-coin">${COIN_ICON} +${r.coins}${
        band ? ` <span class="fr-band ${band.up ? 'up' : ''}">${band.icon} ${band.label}</span>` : ''
      }</div>`
      : '';
    // どこで釣れたものかを添える。沖と夜は買って開いた場所なので、
    // 「いつもと違うものが来た」が札の上でも分かるようにする
    const place = f.fish.deep && f.fish.night ? '🌙 夜の沖'
      : f.fish.deep ? '🌊 沖' : f.fish.night ? '🌙 夜の海' : '';
    const where = place ? `<div class="fr-where">${place}</div>` : '';
    showFishResult(`
      <div class="fr-icon">${f.fish.icon}</div>
      <div class="fr-name">${f.fish.name}</div>
      <div class="fr-size">${f.cm} cm</div>${where}${sold}${tag}`, false);
    // 図鑑がのびて実績が付いたら伝える。**釣果の表示に重ねない** ──
    // 1匹ぶんの札が出ている最中なので、少し待ってから帯で出す。
    if (r.unlocked.length) {
      app.sfx.play('win');
      const a = achievementById(r.unlocked[0]);
      setTimeout(() => app.walkNote(`🎉 実績を解除: ${a?.icon ?? ''} ${a?.name ?? ''}`), 1400);
    }
    // 実績より後ろに置く(同じ帯を取り合うので、重い知らせを先に出す)
    app.noteQuestsDone(r.quests, r.questCoins, r.unlocked.length ? 2800 : 1400);
  }

  function showMiss() {
    const f = app.walk?.fishing;
    app.sfx.play('escape');
    const [icon, name, hint] = FISH_LOST[f?.lost ?? ''] ?? FISH_LOST.late;
    showFishResult(`
      <div class="fr-icon">${icon}</div>
      <div class="fr-name">${name}</div>
      <div class="fr-size">${hint}</div>`, true);
  }

  /**
   * @param {string} html
   * @param {boolean} miss
   */
  function showFishResult(html, miss) {
    const el = document.getElementById('fish-result');
    if (!el) return;
    el.innerHTML = html;
    el.classList.toggle('miss', miss);
    el.classList.add('on');
    document.getElementById('fish-bars')?.classList.remove('on');
    document.getElementById('fish-note')?.classList.remove('on');
    clearTimeout(fishResultTimer);
    fishResultTimer = setTimeout(() => el.classList.remove('on'), 2600);
  }

  // ボタンの押し始め/離し。段階によって意味が変わる
  function fishPress() {
    if (!app.walk || app.walkBookOpen) return;
    const f = app.walk.fishing;
    if (!f) {
      app.setWalkEmotes(false);
      app.setWalkLooks(false);
      if (app.walk.startFishing()) app.sfx.play('cast');
      return;
    }
    if (f.phase === 'fight') { app.walk.setReeling(true); return; }
    if (f.phase === 'bite' || f.phase === 'wait' || f.phase === 'cast') {
      // アタリなら合わせ成功、早ければ逃げられる(どちらも hookFish が判定する)
      if (app.walk.hookFish()) app.sfx.play('ui');
      return;
    }
    // 釣果を見たあと: その場でもう一度投げる
    if (app.walk.recast()) { app.sfx.play('cast'); showFishResultClear(); }
  }

  function showFishResultClear() {
    document.getElementById('fish-result')?.classList.remove('on');
    clearTimeout(fishResultTimer);
  }

  function fishRelease() {
    app.walk?.setReeling(false);
  }

  // 釣りをやめて歩きに戻る(「もどる」ではなく、竿だけしまう)
  function fishQuit() {
    if (!app.walk?.isFishing) return false;
    app.walk.stopFishing();
    fishPhase = null;
    resetFishHud();
    if (app.walk.spot) setFishButton('ready');
    return true;
  }

  // 投げ先の切り替えボタン。竿を持っていて、港のそばにいて、
  // まだ投げていないときだけ出す(投げている最中に切り替えても効かない)。
  function updateCastButton() {
    const el = document.getElementById('walk-cast');
    if (!el) return;
    const on = fishBtnKind === 'ready' && !!app.walk?.canCastDeep;
    el.classList.toggle('on', on);
    const deep = !!app.walk?.castDeep;
    el.classList.toggle('deep', deep);
    // 「いまどちらへ投げるか」を文字で出す。押すと入れ替わる、が分かるように
    // 小さく「タップで切替」を添える(アイコンだけだと何のボタンか読めない)
    el.innerHTML = deep
      ? '<b>🌊 沖へ投げる</b><span>タップで港ぎわ</span>'
      : '<b>⚓ 港ぎわへ</b><span>タップで沖へ</span>';
  }

  // 投げ先を切り替える
  function toggleCast() {
    if (!app.walk?.canCastDeep) return;
    const deep = app.walk.toggleCastDeep();
    app.sfx.play('ui');
    updateCastButton();
    // **何が変わるのかを毎回言う。** 「沖」とだけ出しても、何が釣れる
    // ようになるのかが分からない(実際そう言われた)。
    app.walkNote(deep
      ? '🌊 沖へ遠投する ── 深場の魚だけが来る(港の魚は来ない)'
      : '⚓ 港ぎわへ投げる ── いつもの魚と、その港のぬしが来る');
  }

  // 知らない名前なら false
  /**
   * @param {string} act
   * @returns {boolean}
   */
  function onAct(act) {
    if (act !== 'walk-cast') return false;
    toggleCast();
    return true;
  }

  return {
    reset: resetFishHud,
    onSpot: onFishSpot,
    onStep: renderFishHud,
    onEvent: onFishEvent,
    press: fishPress,
    release: fishRelease,
    quit: fishQuit,
    updateCastButton,
    onAct,
  };
}
