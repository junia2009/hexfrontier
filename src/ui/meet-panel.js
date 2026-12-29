// @ts-check
// 島の集まり(釣り大会・竜・蛮族・丸太・大富豪)の受付と、上に出る細いバー
//
// 配られた表を描くだけで、進行は持たない。
// app は main.js の窓口(読むだけ。中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */
/** @import { ContestView } from '../types.d.ts' */

import { achievementById } from '../achievements.js';
import { COIN_ICON } from '../rewards.js';
import { RULES as DFG_RULES, titleJp, defaultRules } from '../minigame/daifugo.js';
import { WALK_SEATS } from '../minigame/remote-st.js';
import { setHTML } from '../render/dom.js';

/** @param {App} app */
export function createMeetPanel(app) {
  /** @param {number} ms */
const mmss = (ms) => {
    const t = Math.ceil(ms / 1000);
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };

  // 竜がどっちから来ているか。
  //
  // 歩きのカメラは見下ろしが強くて手前しか映らない ── 実測で、竜が3タイル
  // 離れると画面の外(または上の HUD の裏)に出てしまう。**追われているのに
  // 見えない**のは鬼ごっことして成立しないので、向きと距離を文字で知らせる。
  //
  // 矢印は「画面の上が前」。カメラの向きから引くので、振り向けば矢印も回る。
  const ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
  /** @param {{ x: number, z: number } | null} d */
  function dragonArrow(d) {
    if (!app.walk || !d) return '';
    const me = app.walk.walker.pos;
    const dist = Math.hypot(d.x - me.x, d.z - me.z);
    // カメラの向きを 0 とした角度。画面の上が前になる
    const rel = Math.atan2(d.x - me.x, d.z - me.z) - app.walk.camYaw;
    const i = ((Math.round(rel / (Math.PI / 4)) % 8) + 8) % 8;
    return `${ARROWS[i]} ${dist.toFixed(1)}`;
  }

  // いま入っているルールの名前を並べる(受付に出す1行)
  /** @param {Record<string, boolean>} rules */
  function dfgRuleNames(rules) {
    const now = rules ?? defaultRules();
    const on = DFG_RULES.filter((r) => !r.opts && now[r.id] && (!r.needs || now[r.needs])).map((r) => r.name);
    return on.length ? `入れるルール: ${on.join(' ・ ')}` : '入れるルール: なし(いちばん素の大富豪)';
  }

  // 誰も記録を残さずに終わった回の言い方。遊びごとに違う
  /** @type {Record<string, string>} */
  const MEET_EMPTY = {
    fishing: 'だれも釣れませんでした',
    dragonhunt: 'だれも出ませんでした',
    raid: 'だれも撃てませんでした',
    daifugo: 'だれも打ちませんでした',
    logroll: 'だれも乗りませんでした',
  };

  // 順位表に出す記録。遊びごとに単位が違う(釣りは cm、竜は生き残った時間)
  /**
   * @param {ContestView} c
   * @param {ContestView} r
   */
  function meetScore(c, r) {
    if (c.kind === 'daifugo') {
      const why = r.why === 'foul' ? '<small>(反則)</small>'
        : r.why === 'miyakoochi' ? '<small>(都落ち)</small>'
        : r.why === 'left' ? '<small>(退席)</small>' : '';
      return `<b>${titleJp(r.title)}${why}</b>`;
    }
    if (c.kind === 'dragonhunt') {
      return r.alive
        ? '<b>逃げきり</b>'
        : `<b>${(r.ms / 1000).toFixed(1)}秒</b>`;
    }
    if (c.kind === 'logroll') {
      return r.alive
        ? '<b>乗りきり</b>'
        : `<b>${(r.ms / 1000).toFixed(1)}秒</b>`;
    }
    if (c.kind === 'raid') {
      return `<b>撃退 ${r.score} <small>(${r.wave}波)</small></b>`;
    }
    return `<b>${r.cm}cm <small>(${r.count}匹)</small></b>`;
  }

  // 大会中ずっと出る細いバー(残り時間と自分の記録)
  function renderMeetBar() {
    const el = document.getElementById('walk-meet');
    if (!el) return;
    const c = app.contest;
    // 円卓に着いている間は #dfg-top が同じことを出しているので、細いバーは出さない
    const on = !!c && (c.phase === 'running' || c.phase === 'result') && !app.walk?.isSeated;
    el.classList.toggle('on', on);
    if (!on) { el.classList.remove('hurry'); return; }
    const me = c.rank.find((/** @type {ContestView} */ r) => r.seat === app.mySeat());
    if (c.phase === 'result') {
      // 同率優勝がありうる。並び順の1行目だけを出すと、片方が消える
      const tops = c.rank.filter((/** @type {ContestView} */ r) => r.place === 1);
      setHTML(el, tops.length === 0
        ? '🏆 記録なし'
        : tops.length === 1
        ? `🏆 ${app.seatIcon(tops[0].seat)} ${app.seatName(tops[0].seat)} ${meetScore(c, tops[0])}`
        : `🏆 ${tops.map((/** @type {ContestView} */ r) => app.seatIcon(r.seat)).join('')} 同率1位 ${meetScore(c, tops[0])}`);
      el.classList.remove('hurry');
      return;
    }
    el.classList.toggle('hurry', c.kind !== 'daifugo' && c.remain <= 30000);
    const alive = c.rank.filter((/** @type {ContestView} */ r) => r.alive).length;
    const mine = c.kind === 'dragonhunt'
      ? (me?.alive
        ? ` 🐉 <b>${dragonArrow(c.dragon)}</b> のこり${alive}人`
        : ' 💀 つかまった')
      : c.kind === 'daifugo'
        ? (me ? ` 🃏 のこり ${c.table?.counts?.[me.seat] ?? '-'}枚` : ' 観戦中')
        : c.kind === 'logroll'
        ? (me?.alive ? ` 🪵 のこり${alive}人` : ' 💧 落ちた')
        : c.kind === 'raid'
        ? (me ? ` 🏹 ${me.place}位/${c.rank.length}人` : ' 観戦中')
        : (me ? ` 🎣 ${me.cm}cm(${me.place}位/${c.rank.length}人)` : ' 観戦中');
    const clock = c.kind === 'daifugo' ? `<span class="t">${c.game}回戦</span>` : `<span class="t">⏱ ${mmss(c.remain)}</span>`;
    setHTML(el, clock + (me ? mine : ' 観戦中'));
  }

  // CPU の人数を選ぶ帯。**入れられるのは空いている席のぶんまで** ──
  // 上限はサーバーが決めた数(cpuMax)から、いま座っている人のぶんを引く。
  /** @param {ContestView} c */
  function cpuSeg(c) {
    // 島に居る人の数。ひとりで歩いているときは名簿が無いので自分の1人
    const people = app.localMeet
      ? 1
      : (app.online.lobby?.seats ?? []).filter((x) => x.occupied).length || 1;
    const max = Math.max(0, Math.min(c.cpuMax ?? 0, WALK_SEATS - people));
    const now = c.cpuCount ?? 0;
    const opts = [];
    for (let n = 0; n <= max; n++) {
      opts.push(`<button class="${n === now ? 'sel' : ''}" data-act="meet-cpu:${n}">${n ? `${n}人` : 'なし'}</button>`);
    }
    return `<div class="seg">${opts.join('')}</div>`;
  }

  // 受付の「あそびかた」。**受付にも置く** ── 上の帯の ❓ は島に着いてすぐ
  // 目に入るが、受付まで来て初めて「何をする集まりなのか」を知りたくなる。
  const GUIDE_BTN = '<button data-act="walk-guide">❓ あそびかた</button>';
  const GUIDE_ROW = `<div class="row">${GUIDE_BTN}</div>`;

  // 受付のそばで開くパネル
  function renderContestPanel() {
    const el = document.getElementById('walk-contest');
    if (!el) return;
    // まだ何も届いていないなら「誰もエントリーしていない受付」として扱う
    const c = app.contest ?? { phase: 'idle', entries: [], rank: [], total: 180000, minPlayers: 2 };
    const seat = app.mySeat();
    // 受付の無い島(meets.js に無いもの)ではそもそも何も出さない
    const meet = app.walk?.meet ?? null;
    // 受付から離れたら閉じる。ただし結果だけは、その場に居なくても見せたい。
    // 円卓に着いている間は、卓の UI(#dfg)が同じ場所を使うので出さない
    // ── 出すと「開催中です」の札が手札の上に重なる。
    const show = !!meet && seat != null && !app.walk?.isSeated
      && (app.atDesk || c.phase === 'result');
    el.classList.toggle('on', show);
    if (!show) { setHTML(el, ''); return; }

    if (c.phase === 'result') {
      const rows = c.rank.length
        // メダルは並び順ではなく順位で出す。同率なら 🥇 が2つ並ぶ
        ? c.rank.map((/** @type {ContestView} */ r) => `<div class="${r.seat === seat ? 'me' : ''}">
            <span>${['🥇', '🥈', '🥉'][r.place - 1] ?? `${r.place}.`} ${app.seatIcon(r.seat)} ${app.seatName(r.seat)}${app.seatTag(r.seat)}</span>
            ${meetScore(c, r)}</div>`).join('')
        : `<div>${MEET_EMPTY[c.kind] ?? MEET_EMPTY.fishing}</div>`;
      // 新しく取った実績。ここで出さないと、戦績画面を開くまで気づけない
      const got = app.meetUnlocked.map(achievementById).filter((a) => a != null)
        .map((a) => `<div class="meet-ach">🎉 実績を解除しました
          <b>${a.icon} ${a.name}</b><small>称号「${a.title}」</small></div>`).join('');
      // 稼ぎ。実績と違って毎回出るので、控えめな1行にする
      const paid = app.meetCoins
        ? `<div class="meet-coin">${COIN_ICON} <b>+${app.meetCoins}</b> 島の銀貨</div>` : '';
      // **その場でもう一度エントリーできるようにする。** 結果を見せている
      // 25秒を待たないと次が始められないと、続けて遊ぶのが妙に重い
      // (器の enter は結果の最中でも次の回の受付を開いてくれる)。
      const again = app.atDesk
        ? '<div class="row"><button class="primary" data-act="meet-enter">もう一度エントリーする</button></div>'
        : '<div class="note">受付でもう一度エントリーできます</div>';
      setHTML(el, `<h4>🏆 結果</h4><div class="meet-rank">${rows}</div>${paid}${got}${again}`);
      return;
    }
    if (c.phase === 'running') {
      setHTML(el, `<h4>${meet.title}(開催中)</h4>
        <div class="note">${meet.hint}<br>残り ${mmss(c.remain)}</div>
        ${GUIDE_ROW}`);
      return;
    }

    const joined = c.entries.includes(seat);
    const who = c.entries.length
      ? c.entries.map((/** @type {number} */ x) => `<span>${app.seatIcon(x)} ${app.seatName(x)}${app.seatTag(x)}</span>`).join('')
      : '<span class="note">まだ誰もいません</span>';
    const canStart = joined && c.entries.length >= c.minPlayers;
    // ここは押せるボタンが入る唯一の場面。setHTML で「変わったときだけ」書く
    // ことに意味がある ── 受付の間もサーバーは表を配り続けているので、
    // 毎回作り直すとボタンの節点が入れ替わって、指のタップが消える。
    // 大富豪だけは時間ではなく決着で終わるので、秒数を出さない。
    // 代わりに「いま入っているルール」と、ホストならその選び直しを出す。
    const host = c.hostSeat != null && c.hostSeat === seat;
    const isDfg = c.kind === 'daifugo';
    // CPU を何人入れるか。**オーナー(部屋のホスト。ひとりなら自分)だけ**が
    // 決める。人が少なくても遊べるようにするための口なので、受付の顔ぶれの
    // すぐ下に置く ── 「あと1人ではじめられます」を読んだところで目に入る。
    const cpuRow = host ? `<div class="srow cpu-row"><span>🤖 CPU</span>${cpuSeg(c)}</div>` : '';
    const head = isDfg
      ? `<div class="note">${meet.hint}</div>
         <div class="note">${dfgRuleNames(c.rules)}</div>
         ${cpuRow}
         <div class="row">${GUIDE_BTN}
           ${host ? '<button data-act="dfg-rules">🃏 ルールを決める</button>' : ''}</div>`
      : `<div class="note">${Math.round(c.total / 1000)}秒。${meet.hint}</div>${cpuRow}${GUIDE_ROW}`;
    setHTML(el, `<h4>${meet.title} 受付</h4>
      <div class="who">${who}</div>
      ${head}
      <div class="row">
        <button data-act="meet-${joined ? 'leave' : 'enter'}">${joined ? 'エントリーを取り消す' : 'エントリーする'}</button>
        ${canStart ? '<button class="primary" data-act="meet-start">はじめる</button>' : ''}
      </div>
      ${joined && !canStart ? `<div class="note">あと${c.minPlayers - c.entries.length}人ではじめられます</div>` : ''}`);
  }

  function render() {
    renderMeetBar();
    renderContestPanel();
  }

  return { render };
}
