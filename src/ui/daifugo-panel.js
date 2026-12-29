// @ts-check
// 大富豪の卓の画面(手札・場・席・ルール決め)と、円卓への着席
//
// app は main.js の窓口(読むだけ。中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */
/** @import { DfgLog, DfgRules, DfgView } from '../island.d.ts' */
/** @import { ContestView } from '../types.d.ts' */

import {
  RULES as DFG_RULES, RULE_GROUPS, SUITS as DFG_SUITS, RANKS as DFG_RANKS, titleJp,
  beatsField, classify, cleanRules, defaultRules, finishFoul, fitsShibari,
  isJoker, playsFor, rankOf, suitOf,
} from '../minigame/daifugo.js';
import { actsFrom, newLogEntries } from '../minigame/table-cue.js';
import { setHTML } from '../render/dom.js';

/** @param {App} app */
export function createDaifugoPanel(app) {
  // ---- 大富豪 ----
  //
  // 進行はサーバーが持つ(src/minigame/meet/daifugo-table.js)。ここは配られた中身を
  // 描いて、選んだ札を送るだけ。**「出せるか」は手元でも見る** ── 配られた
  // 中身に判定の材料が全部入っているので(daifugo.js の viewFor)、出せない
  // 札を沈めて見せられる。通るかどうかを決めるのは、あくまでサーバー。
  /** @type {number[]} */
  let dfgSel = [];          // いま選んでいる札
  /** @type {number[]} */
  let dfgRanks = [];        // 12ボンバーで指名する数字
  let dfgRulesSent = false; // 前に決めたルールを、この島の卓へ送ったか
  let dfgHandKey = '';      // 手札が変わったときだけ組み直すための目印
  let dfgRulesOpen = false;
  let dfgSeated = false;    // 円卓に座らせたか

  /** @returns {DfgView | null} */
  const dfgTable = () => (app.contest?.kind === 'daifugo' ? app.contest.table : null);

  // 卓の音。**届いた中身の差分から鳴らす。** 自分の操作だけで鳴らすと、
  // 相手が出したときに何も起きず、画面が黙って書き換わるだけになる。
  /** @type {ContestView | null} */
  let dfgPrev = null;
  let dfgFieldKey = '';
  /** @type {any} */
  let dfgLog = null;        // 前に見た記録の窓(しぐさの差分に使う)
  let dfgLogGame = 0;
  /**
   * @param {DfgView | null} t
   * @param {number | null} seat
   */
  function dfgSounds(t, seat) {
    const before = dfgPrev;
    const now = t
      ? {
        turn: t.turn, out: t.out.length, field: t.field?.cards.join(',') ?? '',
        game: t.game, rev: !!t.revolution, iOut: seat != null && t.out.includes(seat),
      }
      : null;
    dfgPrev = now;
    if (!now || !before || before.game !== now.game) return;   // 配り直しは鳴らさない
    if (before.field !== now.field) app.sfx.play(now.field ? 'card' : 'ui');
    // 上がり。**自分が上がったときだけ別の音**にする ── 同じ音だと、
    // 相手が上がったのか自分が上がったのか、画面を見るまで分からない
    if (now.out > before.out) app.sfx.play(now.iOut ? 'win' : 'gain');
    // 革命はひっくり返る合図。ほかの音と混ざらない、重い音を当てる
    if (now.rev !== before.rev) app.sfx.play('barbarian');
    if (now.turn === seat && before.turn !== seat) app.sfx.play('turn');
  }

  // 1枚の札。赤いマークは赤で、ジョーカーだけ別の顔にする
  /**
   * @param {number} c
   * @param {string} [cls]
   */
  function dfgCard(c, cls = '') {
    if (isJoker(c)) {
      return `<div class="dfg-card joker ${cls}" data-act="dfg-card:${c}"><span class="r">🃏</span></div>`;
    }
    const suit = DFG_SUITS[suitOf(c)];
    const red = suitOf(c) === 1 || suitOf(c) === 2 ? 'red' : '';
    return `<div class="dfg-card ${red} ${cls}" data-act="dfg-card:${c}">`
      + `<span class="r">${DFG_RANKS[rankOf(c)]}</span><span class="s">${suit}</span></div>`;
  }

  // 選んでいる札が、いま出せるか。出せない理由も返す(ボタンの下に出す)
  /** @param {DfgView} t */
  function dfgCheck(t) {
    if (!t || !dfgSel.length) return { ok: false, why: '' };
    const play = classify(dfgSel, t.rules);
    if (!play) return { ok: false, why: 'その組み合わせでは出せません' };
    if (!beatsField(t, play, dfgSel)) return { ok: false, why: '場より強くありません' };
    if (t.shibari && !fitsShibari(t, play)) {
      return { ok: false, why: `しばり中(${t.shibari.map((/** @type {number} */ x) => DFG_SUITS[x]).join('')})` };
    }
    // 反則負けになる手は止めない(公式どおり出せる)。代わりに必ず警告を出す
    const foul = finishFoul(t, t.hand, dfgSel);
    return { ok: true, why: foul ? `⚠ ${foul}` : '' };
  }

  // 卓の 3D の見た目を、届いた表に合わせる。
  //
  // **通信には何も足していない。** 誰の番か(turn)も、考える時間の残り
  // (turnRemain)も、もともと全員に配られている ── 各自の画面が同じ表を
  // 見て同じ演出を出すので、席ごとにずれない。
  /**
   * @param {DfgView} t
   * @param {number | null} seat
   */
  function dfgScene(t, seat) {
    if (!app.walk) return;
    const who = t.awaiting ? t.awaiting.player : t.turn;
    const idx = who == null ? null : t.players.indexOf(who);
    const remain = (app.contest?.turnRemain ?? 0) / (Number(t.rules.limit) * 1000);
    app.walk.setTableTurn(idx == null || idx < 0 ? null : idx, who === seat, remain, who);
    app.walk.setTableHands(t.counts);
    // 出す/パス/上がり のしぐさ。**届いた記録の差分から出す** ──
    // 自分の操作だけで出すと、相手が打ったときに誰も動かない。
    // 配り直し(game が変わる)をまたいで差分を取らない。
    if (dfgLogGame !== t.game) { dfgLogGame = t.game; dfgLog = null; }
    const fresh = newLogEntries(dfgLog, t.log);
    if (dfgLog) dfgPop(fresh);   // 席に着いた直後は、前のぶんを出さない
    const acts = actsFrom(fresh);
    dfgLog = t.log;
    if (acts.length) app.walk.setTableActs(acts);
  }

  function renderDaifugo() {
    const el = document.getElementById('dfg');
    if (!el) return;
    const t = dfgTable();
    const seat = app.mySeat();
    const on = !!t && app.contest?.phase === 'running' && seat != null && t.players.includes(seat);
    el.classList.toggle('on', on);
    document.getElementById('walk-hud')?.classList.toggle('sitting', on);
    if (!on) {
      dfgSel = []; dfgHandKey = ''; dfgPrev = null; dfgFieldKey = '';
      dfgLog = null; dfgLogGame = 0;
      setHTML(document.getElementById('dfg-pop'), '');
      return;
    }

    dfgSounds(t, seat);
    // 卓の上にも同じ札を並べる。**変わったときだけ**組み直す
    // (毎フレーム作り直すと、板と絵を毎回作っては捨てることになる)
    const fieldKey = t.field?.cards.join(',') ?? '';
    if (fieldKey !== dfgFieldKey) {
      dfgFieldKey = fieldKey;
      app.walk?.setTableField(t.field?.cards ?? []);
    }
    dfgScene(t, seat);
    const mine = t.turn === seat && !t.awaiting;
    const waiting = t.awaiting?.player === seat;
    renderDfgTop(t, seat, mine || waiting);
    renderDfgField(t);
    renderDfgSeats(t, seat);
    renderDfgHand(t, seat);
    renderDfgAct(t, seat, mine, waiting);
  }

  /**
   * @param {DfgView} t
   * @param {number | null} seat
   * @param {boolean} mine
   */
  function renderDfgTop(t, seat, mine) {
    const flags = [];
    if (t.revolution) flags.push('<span class="flag">革命</span>');
    if (t.jback) flags.push('<span class="flag">11バック</span>');
    if (t.dir < 0) flags.push('<span class="flag">逆回り</span>');
    if (t.shibari) flags.push(`<span class="flag">しばり ${t.shibari.map((/** @type {number} */ x) => DFG_SUITS[x]).join('')}</span>`);
    const who = t.awaiting ? t.awaiting.player : t.turn;
    const turn = who === seat
      ? '<span class="me">あなたの番</span>'
      : `<span class="turn">${app.seatName(who)} の番</span>`;
    const left = Math.ceil((app.contest?.turnRemain ?? 0) / 1000);
    const clock = mine && left > 0 && left <= 20
      ? `<span class="clock hurry">${left}</span>`
      : '';
    setHTML(document.getElementById('dfg-top'),
      `<span>${t.game}回戦</span>${turn}${clock}${flags.join('')}`);
  }

  /** @param {DfgView} t */
  function renderDfgField(t) {
    const el = document.getElementById('dfg-field');
    const html = t.field
      ? t.field.cards.map((/** @type {number} */ c) => dfgCard(c)).join('')
      : '<span class="empty">場が流れています ── 好きな札から</span>';
    setHTML(el, html);
  }

  /**
   * @param {DfgView} t
   * @param {number | null} seat
   */
  function renderDfgSeats(t, seat) {
    const html = t.players.map((/** @type {number} */ p) => {
      const down = t.demoted.find((/** @type {{ player: number }} */ d) => d.player === p);
      const done = t.out.includes(p);
      const cls = down ? 'gone' : done ? 'done' : (p === t.turn ? 'now' : '');
      const title = t.titles?.[p] ? `<small>${titleJp(t.titles[p])}</small>` : '';
      const tail = down ? '✖' : done ? `${t.out.indexOf(p) + 1}位` : `${t.counts[p]}枚`;
      const mark = t.passed[p] && !done && !down ? ' パス' : '';
      return `<span class="${cls}">${app.seatIcon(p)}${p === seat ? 'あなた' : app.seatName(p)}`
        + `${title} ${tail}${mark}</span>`;
    }).join('');
    setHTML(document.getElementById('dfg-seats'), html);
  }

  // 手札。**中身が変わったときだけ組み直す。** 選ぶたびに作り直すと、
  // 指が離れる前に節点が入れ替わってタップが消える(src/render/dom.js)。
  /**
   * @param {DfgView} t
   * @param {number | null} seat
   */
  function renderDfgHand(t, seat) {
    const el = document.getElementById('dfg-hand');
    if (!el) return;
    const mine = t.turn === seat && !t.awaiting;
    // 出せる札(自分の番のときだけ沈める。待ちのときは全部選べる)
    const live = mine
      ? new Set(playsFor(t, t.hand).flat())
      : null;
    const key = `${t.hand.join(',')}|${mine}|${!!t.awaiting}|${t.field?.cards.join(',') ?? ''}`;
    if (key !== dfgHandKey) {
      dfgHandKey = key;
      // 手札が変わったら選び直し(渡した札を選んだままにしない)
      dfgSel = dfgSel.filter((c) => t.hand.includes(c));
      el.innerHTML = t.hand
        .map((/** @type {number} */ c) => dfgCard(c, live && !live.has(c) ? 'dead' : ''))
        .join('');
    }
    // 選んでいる印だけは、作り直さずに付け替える
    for (const node of el.children) {
      const id = Number(node.getAttribute('data-act')?.split(':')[1]);
      node.classList.toggle('sel', dfgSel.includes(id));
    }
  }

  // 誰かが札を選んでいる間の説明。**選んでいない人にも出す** ──
  // カード交換は自分の手が勝手に減る場面なので、黙って止まっていると
  // 「固まった」ようにしか見えない。
  /**
   * @param {DfgView} t
   * @param {number | null} seat
   */
  function dfgWaitNote(t, seat) {
    const a = t.awaiting;
    if (!a) return '';
    const who = app.seatName(a.player);
    if (a.type === 'exchange') {
      if (a.player === seat) {
        return `${app.seatName(a.to)} から強い札 ${a.count}枚 が届きました。返す ${a.count}枚 を選んでください`;
      }
      if (a.to === seat) return `あなたの強い札 ${a.count}枚 が ${who} へ渡りました`;
      return `${who} が返す札を選んでいます`;
    }
    if (a.type === 'give') {
      if (a.player === seat) return `${app.seatName(a.to)} へ渡す ${a.count}枚 を選んでください`;
      if (a.to === seat) return `${who} から ${a.count}枚 届きます`;
      return `${who} が渡す札を選んでいます`;
    }
    if (a.type === 'bomb') {
      if (a.player === seat) return `12ボンバー! 全員が捨てる数字を ${a.count}つ 選んでください`;
      return `${who} が12ボンバーの数字を選んでいます`;
    }
    if (a.player === seat) return `捨てる ${a.count}枚 を選んでください`;
    return `${who} が捨てる札を選んでいます`;
  }

  // 起きたことを円卓の上に大きく出す。**場の札だけ見ても分からない**もの
  // (なぜ流れたか・何の数字が消えたか)があるので、CPU がすぐ次を打っても
  // 読めるように、手番とは別に2秒ほど残す
  /** @param {DfgLog[]} entries */
  function dfgPop(entries) {
    const CUT = {
      kiri8: '8切り', spade3: 'スペ3返し', rokuro: 'ろくろ首', kyukyu: '救急車', agari: 'あがり流し',
    };
    /** @type {string[][]} */
    const lines = [];
    for (const e of entries) {
      const who = e.by == null ? '' : app.seatName(e.by);
      if (e.t === 'bomb') {
        const names = (e.ranks ?? []).map((r) => DFG_RANKS[r]).join('・');
        lines.push(['12ボンバー', `${who}: ${names} が消えた(${e.n}枚)`]);
      } else if (e.t === 'clear' && e.cut) lines.push([CUT[e.cut], '場が流れた']);
      else if (e.t === 'kakumei') lines.push(['革命', `${who}: 強さが逆さに`]);
      else if (e.t === 'jback') lines.push(['11バック', '流れるまで逆さ']);
      else if (e.t === 'reverse') lines.push(['9リバース', '逆回り']);
      else if (e.t === 'down') lines.push(['ダウンナンバー', who]);
      else if (e.t === 'foul') lines.push(['反則負け', `${who}: ${e.reason ?? ''}`]);
      else if (e.t === 'miyakoochi') lines.push(['都落ち', who]);
    }
    const el = document.getElementById('dfg-pop');
    if (!el || !lines.length) return;
    // 出し直すたびに要素を作り替えて、消えるまでの動きを頭から始める
    el.innerHTML = `<div>${lines.map(([a, b]) => `<b>${a}</b><small>${b}</small>`).join('')}</div>`;
  }

  /**
   * @param {DfgView} t
   * @param {number | null} seat
   * @param {boolean} mine
   * @param {boolean} waiting
   */
  function renderDfgAct(t, seat, mine, waiting) {
    const el = document.getElementById('dfg-act');
    const note = document.getElementById('dfg-note');
    if (t.awaiting?.type !== 'bomb' || !waiting) dfgRanks = [];
    if (waiting && t.awaiting?.type === 'bomb') {
      const { count } = t.awaiting;
      // 自分が何枚持っているかも出す(自分も捨てるので)
      const keys = DFG_RANKS.map((name, r) => {
        const own = t.hand.filter((/** @type {number} */ c) => rankOf(c) === r).length;
        return `<button class="${dfgRanks.includes(r) ? 'sel' : ''}" data-act="dfg-rank:${r}">${name}<small>${own ? `手札${own}` : '&nbsp;'}</small></button>`;
      }).join('');
      setHTML(note, `${dfgWaitNote(t, seat)}(${dfgRanks.length}/${count})`);
      setHTML(el, `<div class="dfg-ranks">${keys}</div>
        <button class="primary" data-act="dfg-pick" ${dfgRanks.length === count ? '' : 'disabled'}>この数字を捨てさせる</button>`);
      return;
    }
    if (waiting && t.awaiting) {
      const a = t.awaiting;
      setHTML(note, `${dfgWaitNote(t, seat)}(${dfgSel.length}/${a.count})`);
      setHTML(el, `<button class="primary" data-act="dfg-pick" ${dfgSel.length === a.count ? '' : 'disabled'}>きめる</button>`);
      return;
    }
    if (!mine) {
      setHTML(note, dfgWaitNote(t, seat));
      setHTML(el, '');
      return;
    }
    const check = dfgCheck(t);
    setHTML(note, check.why);
    setHTML(el,
      `<button class="primary" data-act="dfg-play" ${check.ok ? '' : 'disabled'}>出す</button>`
      + `<button data-act="dfg-pass" ${t.field ? '' : 'disabled'}>パス</button>`);
  }

  // 入れるルールを決める画面(ゲームマスターだけ)
  /** @param {boolean} on */
  function setDfgRules(on) {
    dfgRulesOpen = !!on;
    const el = document.getElementById('dfg-rules');
    if (!el) return;
    el.classList.toggle('on', dfgRulesOpen);
    if (dfgRulesOpen) renderDfgRules();
    else setHTML(el, '');
  }

  function renderDfgRules() {
    const el = document.getElementById('dfg-rules');
    if (!el || !dfgRulesOpen) return;
    const now = nowRules();
    const rows = RULE_GROUPS.map(([group, title]) => `<h5>${title}</h5>${
      DFG_RULES.filter((r) => r.group === group).map((r) => {
        if (r.opts) {
          return `<div class="dfg-rule choose"><span><b>${r.name}</b><small>${r.desc}</small>
            <span class="opts">${r.opts.map(([v, label], i) =>
              `<button class="${now[r.id] === v ? 'on' : ''}" data-act="dfg-rule:${r.id}=${i}">${label}</button>`).join('')}</span></span></div>`;
        }
        // 相手のルールが入っていないと働かないもの(7渡しあがり禁止など)は沈める
        const idle = r.needs && !now[r.needs];
        const need = idle ? `(${DFG_RULES.find((x) => x.id === r.needs)?.name}を入れたとき)` : '';
        return `<button class="dfg-rule ${now[r.id] ? 'on' : ''} ${idle ? 'idle' : ''}" data-act="dfg-rule:${r.id}">
          <span class="box">${now[r.id] ? '✓' : ''}</span>
          <span><b>${r.name}</b><small>${r.desc}${need}</small></span>
        </button>`;
      }).join('')}`).join('');
    setHTML(el, `<h4>🃏 入れるルールを決める</h4>${rows}
      <div class="row end"><button data-act="dfg-rules-reset">初期化</button>
        <button class="primary" data-act="dfg-rules-close">とじる</button></div>`);
  }

  const nowRules = () => cleanRules(app.contest?.rules);

  // 決めたルールは端末に覚えておく。項目が多いので、島に入るたびに
  // 選び直させない
  const RULES_KEY = 'hexfrontier.dfgRules';
  /** @param {DfgRules} rules */
  function sendRules(rules) {
    dfgRulesSent = true;
    app.meetSend('rules', { rules });
    try { localStorage.setItem(RULES_KEY, JSON.stringify(rules)); } catch { /* 保存できなくても遊べる */ }
  }

  // 前に決めたルールを、自分がホストの卓へ1度だけ送る。誰かがもう
  // 変えたあと(既定と違う)なら、そちらを残す
  /**
   * @param {ContestView} c
   * @param {number | null} seat
   */
  function restoreRules(c, seat) {
    if (dfgRulesSent || c.phase === 'running' || seat == null || seat !== c.hostSeat) return;
    dfgRulesSent = true;
    try {
      const raw = localStorage.getItem(RULES_KEY);
      if (!raw) return;
      const mine = cleanRules(JSON.parse(raw));
      const base = JSON.stringify(defaultRules());
      if (JSON.stringify(cleanRules(c.rules)) === base && JSON.stringify(mine) !== base) {
        app.meetSend('rules', { rules: mine });
      }
    } catch { /* 壊れた保存は使わない */ }
  }

  // 卓が立った/畳まれたのに合わせて、円卓の席へ座らせる。
  // 席の並びは全員が同じ式で決めるので、各自が自分を座らせれば
  // 相手の画面にも同じ場所に座って見える(minigame/ground.js の tableSeats)。
  /** @param {ContestView | null} c */
  function syncTable(c) {
    if (!app.walk || c?.kind !== 'daifugo') return;
    const seat = app.mySeat();
    restoreRules(c, seat);
    const t = c.table;
    const sit = c.phase === 'running' && !!t && seat != null && t.players.includes(seat);
    if (sit === dfgSeated) return;
    dfgSeated = sit;
    if (!sit) {
      app.walk.standUp();
      setDfgRules(false);
      app.setWalkExitLabel(false);
      return;
    }
    app.walk.sitAtTable(t.players.indexOf(seat), t.players.length);
    app.setTableExitLabel(true);
    app.sfx.play('ui');
  }

  // 選んでいる札を差し替える(デモの自動運転と E2E も使う)
  /** @param {number[]} cards */
  function select(cards) {
    dfgSel = [...cards];
    renderDaifugo();
    return dfgSel;
  }

  // 島を出た。次の卓へ何も持ち越さない
  function reset() {
    dfgSeated = false;
    dfgRulesSent = false;
    dfgSel = [];
    dfgRanks = [];
    dfgHandKey = '';
    dfgPrev = null;
    dfgFieldKey = '';
    setDfgRules(false);
  }

  // 卓のボタン(data-act="dfg-…")。知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
      case 'dfg-card': {          // 手札を選ぶ/選び直す
        const id = Number(arg);
        select(dfgSel.includes(id) ? dfgSel.filter((c) => c !== id) : [...dfgSel, id]);
        return true;
      }
      case 'dfg-play':
        app.meetSend('play', { cards: [...dfgSel] });
        dfgSel = [];
        app.sfx.play('ui');
        return true;
      case 'dfg-pass':
        app.meetSend('pass');
        dfgSel = [];
        return true;
      case 'dfg-pick':
        app.meetSend('pick', { cards: [...dfgSel], ranks: [...dfgRanks] });
        dfgSel = [];
        dfgRanks = [];
        return true;
      case 'dfg-rules': setDfgRules(true); return true;
      case 'dfg-rules-close': setDfgRules(false); return true;
      case 'dfg-rank': {          // 12ボンバーの数字
        const r = Number(arg);
        const max = dfgTable()?.awaiting?.count ?? 1;
        dfgRanks = dfgRanks.includes(r) ? dfgRanks.filter((x) => x !== r) : [...dfgRanks, r].slice(-max);
        renderDaifugo();
        return true;
      }
      case 'dfg-rule': {         // ホストだけが押せる(サーバーも弾く)
        const [id, pick] = String(arg).split('=');
        const def = DFG_RULES.find((r) => r.id === id);
        if (!def) return true;
        const now = { ...nowRules() };
        // 選ぶものは「何番目か」で届く。入/切は裏返す
        now[id] = def.opts ? def.opts[Number(pick)]?.[0] ?? def.on : !now[id];
        sendRules(now);
        return true;
      }
      case 'dfg-rules-reset': sendRules(defaultRules()); return true;
      default: return false;
    }
  }

  return {
    table: dfgTable,
    render: renderDaifugo,
    renderRules: renderDfgRules,
    syncTable,
    select,
    clearSelection: () => { dfgSel = []; },
    reset,
    onAct,
  };
}
