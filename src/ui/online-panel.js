// @ts-check
// オンラインの画面(部屋を作る/入る・対戦のロビー・散策部屋のロビー)と、
// 接続の状態を出す小さな札
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */
/** @import { LobbyInfo } from '../types.d.ts' */

import { modeOptions } from '../state.js';
import { PLAYER_COLORS } from '../render/board-render.js';
import { meetFor } from '../minigame/meets.js';
import { WALK_SEATS } from '../minigame/remote-st.js';
import { SPECIES, speciesById } from '../minigame/species.js';
import { savedName, serverBase } from '../net/client.js';
import { inputEl } from '../render/dom.js';

/** @param {App} app */
export function createOnlinePanel(app) {
  const STATUS_JP = {
    idle: '未接続',
    connecting: '接続中…',
    online: '接続済み',
    reconnecting: '再接続中…',
    closed: '切断されました',
  };

  function renderOnlinePanel() {
    const panel = document.getElementById('online-panel');
    if (!panel || app.screen !== 'online') return;
    const err = app.online.error ? `<div class="net-err">⚠️ ${app.online.error}</div>` : '';
    // 再描画で入力中の文字が消えないように退避する
    const typed = {
      name: inputEl('net-name')?.value,
      code: inputEl('net-code')?.value,
      focus: document.activeElement?.id,
    };
    const restore = () => {
      const n = inputEl('net-name');
      const c = inputEl('net-code');
      if (n && typed.name != null) n.value = typed.name;
      if (c && typed.code != null) c.value = typed.code;
      if (typed.focus) document.getElementById(typed.focus)?.focus();
    };

    // まだ部屋に入っていない: 作る/合言葉で入る
    if (!app.online.lobby) {
      panel.innerHTML = `
        <h3>🌐 オンライン</h3>
        <div class="net-note">部屋を作ると合言葉が出ます。それを友達に伝えて集まります。</div>
        <div class="srow"><span>名前</span>
          <input id="net-name" maxlength="12" placeholder="あなたの名前" value="${savedName()}"></div>
        <div class="net-note">🎲 <b>対戦</b> ── 最大4人。空いた席はCPUが埋めます。</div>
        <div class="row end">
          <button class="primary" data-act="net-create" ${app.online.busy ? 'disabled' : ''}>対戦の部屋を作る</button>
        </div>
        <div class="net-note">🚶 <b>散策</b> ── 最大${WALK_SEATS}人で同じ島を歩きます(対戦なし)。</div>
        <div class="row end">
          <button class="primary" data-act="net-create-walk" ${app.online.busy ? 'disabled' : ''}>散策の部屋を作る</button>
        </div>
        <div class="net-note">友達が作った部屋には、教わった合言葉で入れます。
          対戦は、席に着かず<b>観戦</b>だけもできます(始まったあとでも入れます)。</div>
        <div class="srow"><span>合言葉</span>
          <input id="net-code" maxlength="4" placeholder="ABCD" style="text-transform:uppercase"></div>
        <div class="row end">
          <button data-act="net-watch" ${app.online.busy ? 'disabled' : ''}>👀 観戦する</button>
          <button data-act="net-join" ${app.online.busy ? 'disabled' : ''}>この部屋に入る</button>
        </div>
        ${err}
        ${app.online.error ? `
          <div class="net-note">サーバーの場所が違う場合はここで変更できます</div>
          <div class="srow"><span>サーバー</span>
            <input id="net-server" placeholder="https://....workers.dev" value="${serverBase()}"></div>
          <div class="row end"><button data-act="net-server-save">接続先を保存</button></div>` : ''}
        <div class="row end"><button data-act="goto-title">← タイトル</button></div>`;
      restore();
      return;
    }

    const lb = app.online.lobby;
    if (app.online.kind === 'walk') { renderWalkLobby(panel, lb, err); return; }

    // ロビー: 参加者を待ってホストが開始する
    /** @type {(act: string, options: string[][], current: string, disabled: boolean) => string} */
    const seg = (act, options, current, disabled) =>
      `<div class="seg ${options.length >= 4 ? 'seg-grid' : ''}">${options
        .map(([v, label]) => `<button class="${current === v ? 'sel' : ''}" data-act="${act}:${v}" ${disabled ? 'disabled' : ''}>${label}</button>`)
        .join('')}</div>`;
    const seats = lb.seats.map((s) => {
      if (!s.occupied) {
        return `<div class="seat-row empty"><span>席${s.seat + 1}</span>
          <span class="tag">${lb.settings.cpuFill ? 'CPUが入ります' : '空席'}</span></div>`;
      }
      const isMe = s.seat === app.net?.seat;
      return `<div class="seat-row" style="--pc:${PLAYER_COLORS[s.seat]}">
        <span>${s.name}${isMe ? '(あなた)' : ''}</span>
        ${lb.hostSeat === s.seat ? '<span class="tag host">ホスト</span>' : ''}
        ${s.online ? '' : '<span class="tag off">切断中</span>'}
      </div>`;
    }).join('');

    const host = app.isHost();
    const watching = app.session.isWatching();
    const watchers = lb.watchers ?? [];   // 古い版のサーバーは送ってこない
    panel.innerHTML = `
      <h3>${watching ? '👀 観戦の待機中' : '🌐 待機中'}</h3>
      <div class="code-box">
        <div class="code">${lb.code}</div>
        <small>この合言葉を友達に伝えてください</small>
      </div>
      <div class="seat-list">${seats}</div>
      ${watchers.length ? `<div class="net-note">👀 観戦 ${watchers.length}人: ${watchers.join('・')}</div>` : ''}
      <div class="srow"><span>ルール</span>${seg('net-mode', modeOptions(), lb.settings.mode, !host)}</div>
      <div class="srow"><span>空席</span>${seg('net-fill', [['on', 'CPUで埋める'], ['off', '人だけ']], lb.settings.cpuFill ? 'on' : 'off', !host)}</div>
      ${lb.settings.cpuFill ? `<div class="srow"><span>強さ</span>${seg('net-diff', [['easy', '弱い'], ['normal', '普通'], ['hard', '強い']], lb.settings.difficulty, !host)}</div>` : ''}
      <div class="srow"><span>出目</span>${seg('net-dice', [['random', '純ランダム'], ['balanced', 'バランス']], lb.settings.diceMode ?? 'random', !host)}</div>
      <div class="net-status ${app.online.status}"><span class="dot"></span>${STATUS_JP[app.online.status] ?? ''}</div>
      ${err}
      <div class="net-note">${watching ? '対戦が始まると、そのまま盤が映ります。手札は全員ぶん伏せられます'
        : host ? '全員そろったら開始してください' : 'ホストが開始するのを待っています…'}</div>
      <div class="row end">
        <button data-act="goto-rules:setup">❔ 選択肢の説明</button>
        <button data-act="net-leave">← 退出</button>
        ${host ? '<button class="primary" data-act="net-start">対戦開始</button>' : ''}
      </div>`;
  }

  // 散策部屋のロビー。対戦と違って「開始」は無く、各自が好きなときに島へ入る。
  // 島は「種 + 島の種類」だけ配られていて、盤面はそれぞれの端末で作る。
  /**
   * @param {HTMLElement} panel
   * @param {LobbyInfo} lb
   * @param {string} err
   */
  function renderWalkLobby(panel, lb, err) {
    const host = app.isHost();
    const here = lb.seats.filter((s) => s.occupied);
    const seats = here.map((s) => {
      const isMe = s.seat === app.net?.seat;
      return `<div class="seat-row" style="--pc:${walkColor(s.seat)}">
        <span>${speciesById(s.look).icon} ${s.name}${isMe ? '(あなた)' : ''}</span>
        ${lb.hostSeat === s.seat ? '<span class="tag host">ホスト</span>' : ''}
        ${s.online ? '' : '<span class="tag off">切断中</span>'}
      </div>`;
    }).join('');
    /** @type {(act: string, options: string[][], current: string, disabled: boolean) => string} */
    const seg = (act, options, current, disabled) =>
      `<div class="seg seg-grid">${options
        .map(([v, label]) => `<button class="${current === v ? 'sel' : ''}" data-act="${act}:${v}" ${disabled ? 'disabled' : ''}>${label}</button>`)
        .join('')}</div>`;

    panel.innerHTML = `
      <h3>🚶 みんなで島を歩く</h3>
      <div class="code-box">
        <div class="code">${lb.code}</div>
        <small>この合言葉を友達に伝えてください</small>
      </div>
      <div class="seat-list">${seats}</div>
      <div class="srow"><span>すがた</span>${seg('net-look',
        SPECIES.map((sp) => [String(sp.id), `${sp.icon} ${sp.label}`]), String(app.myLook), false)}</div>
      <div class="srow"><span>島</span>${seg('net-mode', modeOptions(), lb.settings.mode, !host)}</div>
      <div class="net-note meet-note">${meetFor(lb.settings.mode)
        ? `🎪 この島では <b>${meetFor(lb.settings.mode).name}</b> が開けます(中心の受付から)`
        : 'この島に受付はありません。ただ歩いて、港で釣りができます。'}</div>
      <div class="row center"><button data-act="goto-rules:meets">❓ 集まりのあそびかた</button></div>
      <div class="net-status ${app.online.status}"><span class="dot"></span>${STATUS_JP[app.online.status] ?? ''}</div>
      ${err}
      <div class="net-note">${host
        ? '島を選んだら入ってください。あとから来た人も同じ島に出ます。'
        : 'いつでも島に入れます。島の種類はホストが決めます。'}
        ${here.length < 2 ? '<br>まだあなただけです。合言葉を伝えて待ちましょう。' : ''}</div>
      <div class="row end">
        <button data-act="net-leave">← 退出</button>
        <button class="primary" data-act="walk-enter">🏝 島に入る</button>
      </div>`;
  }

  // 散策部屋の席の色。3D 側(remote-view.js)と揃える
  const WALK_SEAT_COLORS = [
    '#f04343', '#3f8ef7', '#ffa02e', '#b06ef0',
    '#36c98d', '#f25fa8', '#7ad0e8', '#d9c34a',
  ];
  /** @param {number} seat */
  function walkColor(seat) {
    return WALK_SEAT_COLORS[seat % WALK_SEAT_COLORS.length];
  }

  function updateNetBadge() {
    const el = document.getElementById('netbadge');
    if (!el) return;
    el.className = app.isOnline() ? `show ${app.online.status}` : '';
    if (app.isOnline()) {
      const lb = app.online.lobby;
      const watchers = lb?.watchers?.length ?? 0;
      // 札は題字と右のボタンの間に1行で収める。つながっていることは緑の点で分かるので、
      // 観戦の人数を出すときは「接続済み」を省く
      const status = watchers && app.online.status === 'online'
        ? `👀${watchers}` : STATUS_JP[app.online.status] ?? '';
      // 観戦だけが残ると進行が止まる。止まった理由が分かるようにする
      const paused = lb?.phase === 'playing' && !lb.seats.some((s) => s.online);
      const who = app.session.isWatching()
        ? (paused ? '観戦中・対戦者待ち' : '観戦中')
        : app.state?.players?.[app.HUMAN]?.name ?? '';
      const txt = /** @type {HTMLElement} */ (el.querySelector('.txt'));
      txt.textContent =
        `${app.online.code} · ${who} · ${status}`;
    }
  }

  return {
    render: renderOnlinePanel,
    updateBadge: updateNetBadge,
  };
}
