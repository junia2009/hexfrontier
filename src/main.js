// 起動・ゲームループ・入力モード管理(設計書 §2, §8)
// 人間の入力も CPU も、同じ dispatch(action) を通る。

import { createGame, RESOURCES, modeOptions } from './state.js';
import { dispatch, validateAction } from './actions.js';
import { chooseAction } from './ai/cpu-player.js';
import { stealableTargets } from './rules/robber.js';
import { totalCards } from './rules/build.js';
import {
  pieceForEdge, roadBuildingCount, roadBuildingSpots,
} from './rules/road-building.js';
import {
  addCatch, addContestResult, addRaidRun, addResult, clearProgress, currentTitle, loadProgress,
  noteSeen, placeDecor, placedDecor, questBoard, resultOf, saveProgress, setTitle,
  takeDecor, useGear, wearHat, wornHat,
} from './progress.js';
import { SLOT_IDS, gearOf, slotOf } from './gear.js';
import {
  GRANT, addCoins as adminCoins, dropAll as adminDropAll, emptyGate,
  grantAll as adminGrantAll, tapGate, tapsLeft,
} from './admin.js';
import { achievementById } from './achievements.js';
import { COIN_ICON } from './rewards.js';
import { bandOf, marketBoard } from './market.js';
import {
  buyItem, cleanBagShelf, cleanShelf, ITEMS, ITEM_BY_ID, owns, stockOf,
} from './shop.js';
import {
  DECOR_BY_ID, lampGlow, lookCount, lookName, placeSpot, whyCannotPlace,
} from './minigame/decor.js';
import {
  aimLook, aimNudge, aimSide, aimSpot, aimTurn, canLook, canNudge, canSide, newAim,
} from './minigame/place.js';
import {
  bagHtml, fishbookHtml, gearPanelHtml, questsHtml, storeHtml, recordsHtml,
} from './render/records.js';
import { drawMinimap } from './render/minimap.js';
import { contestCm } from './minigame/fish.js';
import { skyTimeOf } from './minigame/daynight.js';
import {
  legalCityVertices,
  legalRoadEdges,
  legalRobberHexes,
  legalSettlementVertices,
  legalSetupEdges,
  legalSetupVertices,
  legalShipEdges,
} from './ai/legal-moves.js';
import { LAYOUT, boardVertexIds } from './rules/board.js';
import { isSeaHex, movableShips, pirateTargets } from './rules/sea.js';
import { lsGet, lsSet, lsRemove } from './storage.js';
import { razableCities } from './rules/cak/barbarians.js';
import {
  PROGRESS_CARDS, diplomatMovable, diplomatDestinations,
  deserterKnights, deserterSpots,
} from './rules/cak/progress-cards.js';
import { drawBoard, hexCenterOf, setBoardSkin, setPieceRoof, toPixel, PLAYER_COLORS } from './render/board-render.js';
import { avatarSvg } from './render/avatars.js';
import { renderHUD, RES_ICON, COM_ICON, setHumanSeat, setPlayerTitle } from './render/hud-render.js';
import { rulesHtml } from './render/rules-content.js';
import { islandNoteHtml, meetGuideHtml } from './render/meet-guide.js';
import { LocalMeet, SOLO_SEAT, LOCAL_TICK_MS } from './minigame/meet/local.js';
import { setHTML } from './render/dom.js';
import { Bgm } from './audio/bgm.js';
import { raceIntensity, raceScene } from './audio/score.js';
import { computePoints as vpOf, pointsToWin } from './rules/victory.js';
import { Sfx, sfxForAction, sfxForEnd, suspendAudio } from './audio/sfx.js';
import { stepSound } from './audio/footsteps.js';
import { contestOutcome, fleePick } from './minigame/contest.js';
import { rollStick } from './minigame/logroll.js';
import { DESK_REACH, POST_RADIUS, TABLE_REACH, shopPoint } from './minigame/ground.js';
import { BOW_Y, reach as arrowReach } from './minigame/archery.js';
import { meetFor } from './minigame/meets.js';
import {
  RULES as DFG_RULES, SUITS as DFG_SUITS, RANKS as DFG_RANKS, TITLE_JP,
  beatsField, classify, defaultRules, fitsShibari, forbiddenFinish,
  isJoker, playsFor, rankOf, suitOf,
} from './minigame/daifugo.js';
import { AUTO_MS as DFG_AUTO_MS } from './minigame/meet/daifugo-table.js';
import { actsFrom, newLogEntries } from './minigame/table-cue.js';
import { EMOTES } from './minigame/emote.js';
import { WALK_SEATS } from './minigame/remote-st.js';
import { SPECIES, speciesById, cleanSpecies, DEFAULT_SPECIES } from './minigame/species.js';
import { pickEdge, pickHex, pickVertex } from './input.js';
import {
  NetClient, createRoom, savedName, saveName, serverBase,
} from './net/client.js';
import { installCrashHandler } from './crash.js';
import { initAnalytics, track } from './analytics.js';
import { syncUi as syncUiCore } from './ui-sync.js';
import { actionForPending, cancelPending } from './ui-confirm.js';
import { applyBoardClick } from './board-click.js';

// 自分の席番号。ローカル戦は常に 0、オンライン対戦ではサーバーが割り当てた席になる。
let HUMAN = 0;
const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const board3dWrap = document.getElementById('board3d');

let state = null;
let ui = null;
let view = null;
// 戦績と実績(端末のローカルに保存。読み込みは1回だけ)
let progress = loadProgress();
let cpuTimer = null;
let viewMode = '3d'; // '2d' | '3d'
let renderer3d = null;
let renderer3dFailed = false;

// 大域のエラー捕捉。**このファイルの起動処理(末尾)より前**に差す ──
// 初期化のどこかで落ちると以降が一切動かないので、末尾で差しても何も出せない。
// (import したモジュール自身の評価で落ちる場合はここまで来ないので拾えない。
//  それは真っ白になるので、読み込み失敗として error イベントで見える。)
// シードとモードを添えるのは、その2つがあれば同じ島を手元で作り直せるから。
// 値ではなく関数で渡すのは、落ちた時点の state を読みたいため。
installCrashHandler(() => ({ seed: state?.seed ?? null, mode: state?.mode ?? '' }));

// 匿名のアクセス集計(src/analytics.js)。開発・E2E・?seed= 付きでは何もしない。
// ホーム画面から起動した(PWA として使われている)かも数える。
if (initAnalytics() && window.matchMedia?.('(display-mode: standalone)').matches) {
  track('pwa-launch');
}

// 端末が古い版を掴んだまま(特にPWA)にならないよう、配信中の版と照合する。
// タイトル画面でしか出さないので、対戦中に邪魔をすることはない。
async function checkForUpdate() {
  const tagEl = document.getElementById('build-tag');
  if (!tagEl) return;
  const current = tagEl.textContent.trim();
  if (current.includes('BUILD_ID')) return; // ローカル開発時は版が埋まっていない
  try {
    const res = await fetch(`./index.html?_=${Date.now()}`, { cache: 'no-store' });
    const latest = (await res.text()).match(/id="build-tag">([^<]*)</)?.[1]?.trim();
    if (latest && latest !== current) {
      tagEl.textContent = '🔄 新しい版があります — タップで更新';
      tagEl.dataset.act = 'reload-app';
      tagEl.classList.add('update');
    }
  } catch {
    // オフライン等は黙って諦める(次回起動で再確認される)
  }
}

// タイトル画面の背景に飾る盤面(全員CPUで、進行はしない)。
// state は常に非 null に保つ ── null にすると入力処理が丸ごと止まる。
// 散策部屋の島。合言葉の部屋から届いた「種 + 島の種類」で作る。
// 盤面そのものは配らない ── 同じ種なら誰の端末でも同じ島になる。
let walkIsland = null;   // { seed, mode }

function makeWalkIsland(seed, mode) {
  clearTimeout(cpuTimer);
  state = createGame({ seed, playerCount: 4, humanIndex: -1, mode });
  ui = freshUi();
  walkIsland = { seed, mode };
}

function showTitleBoard() {
  clearTimeout(cpuTimer);
  state = createGame({
    seed: (Date.now() % 0x7fffffff) || 1,
    playerCount: 4,
    humanIndex: -1,
    mode: 'cak',
  });
  ui = freshUi();
}

// 自分の席が変わったら描画側にも伝える(オンラインで席が 0 以外になる)
function setSeat(seat) {
  HUMAN = seat;
  setHumanSeat(seat);
}

// 設定(⚙️シートから編集。新しいゲーム開始時に反映)
const settings = {
  view: '3d', mode: 'base', cpuCount: 3, seed: '', difficulty: 'normal', bgm: true, sfx: true,
  diceMode: 'random', // 'random'(毎回独立。既定) | 'balanced'(36通りの山札)
};

// 画面フロー: title(タイトル) → select(ルール選択) / online(合言葉・ロビー) → game(ゲーム)
//             title → walkset(島えらび) → 島を歩く(ひとり)
let screen = 'title';

// オンライン対戦の状態(null ならローカル戦)
let net = null;
const online = {
  code: null,
  kind: 'game', // 'game'(対戦)/ 'walk'(みんなで島を歩く)
  lobby: null, // サーバーから届く席・ホスト・設定
  status: 'idle', // 'connecting' | 'online' | 'reconnecting' | 'closed'
  error: null,
  busy: false,
};

function isOnline() {
  return net != null;
}

// 自分がこの部屋のホストか
function isHost() {
  const seat = online.lobby?.hostSeat ?? -1;
  return seat >= 0 && seat === net?.seat;
}

function setScreen(s) {
  screen = s;
  document.body.dataset.screen = s;
  // 夜の明るさは画面ごとに出どころが違う(島は石灯籠、盤は卓の灯り)。
  // **画面が変わった後に決め直す** ── 変わる前に決めると、島を出た瞬間は
  // まだ screen === 'walk' なので、盤に島の勘定が残る
  applyNightGlow();
  if (ui) refresh();
}

// ルール選択画面の描画(settings と連動)
function renderSelectPanel() {
  const panel = document.getElementById('select-panel');
  if (!panel || screen !== 'select') return;
  // 選択肢が4つ以上ならタイル状(2列)に畳む
  const seg = (act, options, current) =>
    `<div class="seg ${options.length >= 4 ? 'seg-grid' : ''}">${options
      .map(([v, label]) => `<button class="${current === v ? 'sel' : ''}" data-act="${act}:${v}">${label}</button>`)
      .join('')}</div>`;
  panel.innerHTML = `
    <h3>⬡ ゲーム設定</h3>
    <div class="srow"><span>ルール</span>${seg('set-mode', modeOptions(), settings.mode)}</div>
    <div class="srow"><span>CPU</span>${seg('set-cpu', [['2', '2体'], ['3', '3体']], String(settings.cpuCount))}</div>
    <div class="srow"><span>強さ</span>${seg('set-diff', [['easy', '弱い'], ['normal', '普通'], ['hard', '強い']], settings.difficulty)}</div>
    <div class="srow"><span>出目</span>${seg('set-dice', [['random', '純ランダム'], ['balanced', 'バランス']], settings.diceMode)}</div>
    <div class="srow"><span>BGM</span>${seg('set-bgm', [['on', '🔊 オン'], ['off', '🔇 オフ']], settings.bgm ? 'on' : 'off')}</div>
    <div class="srow"><span>効果音</span>${seg('set-sfx', [['on', '🔔 オン'], ['off', '🔕 オフ']], settings.sfx ? 'on' : 'off')}</div>
    <div class="srow"><span>シード</span><input id="seed-input" inputmode="numeric" placeholder="空欄でランダム" value="${settings.seed}"></div>
    <div class="srow"><span>見た目</span>
      <button class="gear-open" data-act="goto-gear">${gearLine(progress)}</button></div>
    <div class="row end">
      <button data-act="goto-rules:setup">❔ 選択肢の説明</button>
      <button data-act="goto-title">← タイトル</button>
      <button class="primary" data-act="start-game">ゲーム開始</button>
    </div>`;
}

// 支度の画面に出す1行。**いま何を使っているかを、開かずに見せる。**
// 「盤まわり ›」だけだと、中に何があるのか・いま何なのかが分からない
function gearLine(p) {
  return `${SLOT_IDS.map((s) => gearOf(p, s)?.icon ?? '').join(' ')} 盤まわり ›`;
}

// あそびかたの一覧。**台本は動的に読む** ── demo/script.js はルール
// エンジンも一緒に引き連れてくるので、一覧のために最初の読み込みを
// 重くしたくない。一度組み立てたら並びは変わらないので覚えておく。
let demoIndexData = null;
// **名前のまま持つ。** ここを `d.html(...)` のような呼び方にすると、
// 「この画面は何で組み立てているか」を名前でたどっているテスト
// (test/panel-scroll.test.js)が追えなくなる ── 実際そうして落とした
let demoIndexHtml = null;
// 節を全部開いているか。**既定はどれも開かない**(まず目次を見せる)
let demosOpenAll = false;
async function renderDemosPanel() {
  const panel = document.getElementById('demos-panel');
  if (!panel || screen !== 'demos') return;
  if (!demoIndexData) {
    const [mod, script, scenario] = await Promise.all([
      import('./render/demo-index.js'),
      import('./demo/script.js'),
      import('./demo/scenario.js'),
    ]);
    demoIndexHtml = mod.demoIndexHtml;
    demoIndexData = {
      sections: script.DEMO_SECTIONS,
      chapters: script.DEMO_CHAPTERS.map((c) => ({
        id: c.id, section: c.section, title: c.title, lead: c.lead,
        seconds: scenario.chapterSeconds(c),
      })),
    };
    if (screen !== 'demos') return;   // 読んでいる間に画面が変わっていた
  }
  setHTML(panel, demoIndexHtml(demoIndexData.sections, demoIndexData.chapters,
    { open: demosOpenAll ? 'all' : null }));
}

// 盤まわりの画面。中身は持ち物の棚と同じ組み立てを使う
// (買う場所と使う場所で見え方が違うと、さっき買ったものを見失う)。
//
// **流すのは .panel-scroll の中だけ。** `.rules-panel` は `overflow: hidden`
// なので、中身を直に置くと画面に入りきらないぶんへ届かなくなる ── 実機で
// **戻るボタンごと画面の外に出て、詰んだ**(手元の 390×844 では最後まで
// 見えていて気づけなかった)。見出しと戻る口はパネルに直接置いて、
// いつでも見えるようにする(戦績の画面と同じ形)。
function renderGearPanel() {
  const panel = document.getElementById('gear-panel');
  if (!panel || screen !== 'gear') return;

  // 品を選ぶたびに丸ごと作り直すので、そのままだと巻き位置が先頭に戻る。
  // 盤の柄はいちばん下にあるので、**選ぶたびにサイコロまで飛ばされる**
  const keep = panel.querySelector('.panel-scroll')?.scrollTop ?? 0;

  setHTML(panel, `
    <h3>🎲 盤まわり</h3>
    <div class="panel-scroll">
      <div class="net-note">対戦の盤で使う見た目です。勝ち負けは変わりません。
        品は島の店で買えます。</div>
      ${gearPanelHtml(progress)}
    </div>
    <div class="row end rules-close">
      <button class="primary" data-act="goto-select">← ゲーム設定へ</button>
    </div>`);

  const after = panel.querySelector('.panel-scroll');
  if (after) after.scrollTop = keep;   // 行き過ぎはブラウザが丸めてくれる
}

// ひとりで島を歩くときの島えらび。
//
// **対戦の設定(settings)とは分ける。** 歩くのに CPU の数も難易度も要らないし、
// 「歩くために選んだ島」で次の対戦が始まってしまうのも困る。
// ここを設けるまでは、タイトルから歩くと**必ず都市と騎士の島**だった ──
// タイトルの飾りの盤(showTitleBoard)をそのまま歩いていたため。
const walkSetup = { mode: 'base', seed: '' };

// 島えらびの画面(タイトルの 🚶 から)
function renderWalkSetupPanel() {
  const panel = document.getElementById('walkset-panel');
  if (!panel || screen !== 'walkset') return;
  const seg = (act, options, current) =>
    `<div class="seg ${options.length >= 4 ? 'seg-grid' : ''}">${options
      .map(([v, label]) => `<button class="${current === v ? 'sel' : ''}" data-act="${act}:${v}">${label}</button>`)
      .join('')}</div>`;
  // すがたはここでも選べるようにする(歩き始めてからでも 🧍 で変えられるが、
  // ひとりで歩くときは「自分の見た目を決めてから出る」ほうが自然)
  setHTML(panel, `
    <h3>🚶 島を歩く</h3>
    <div class="srow"><span>島</span>${seg('walkset-mode', modeOptions(), walkSetup.mode)}</div>
    ${islandNoteHtml(walkSetup.mode)}
    <div class="srow"><span>すがた</span>${seg('walkset-look',
      SPECIES.map((sp) => [String(sp.id), `${sp.icon} ${sp.label}`]), String(myLook))}</div>
    <div class="srow"><span>シード</span><input id="walk-seed-input" inputmode="numeric" placeholder="空欄でランダム" value="${walkSetup.seed}"></div>
    <div class="net-note">同じシードなら同じ島が出ます。気に入った島は控えておけます。</div>
    <div class="row end">
      <button data-act="goto-rules:meets">❓ あそびかた</button>
      <button data-act="goto-title">← タイトル</button>
      <button class="primary" data-act="walkset-go">🏝 島に入る</button>
    </div>`);
}

// ---- オンライン対戦の画面 ----

const STATUS_JP = {
  idle: '未接続',
  connecting: '接続中…',
  online: '接続済み',
  reconnecting: '再接続中…',
  closed: '切断されました',
};

function renderOnlinePanel() {
  const panel = document.getElementById('online-panel');
  if (!panel || screen !== 'online') return;
  const err = online.error ? `<div class="net-err">⚠️ ${online.error}</div>` : '';
  // 再描画で入力中の文字が消えないように退避する
  const typed = {
    name: document.getElementById('net-name')?.value,
    code: document.getElementById('net-code')?.value,
    focus: document.activeElement?.id,
  };
  const restore = () => {
    const n = document.getElementById('net-name');
    const c = document.getElementById('net-code');
    if (n && typed.name != null) n.value = typed.name;
    if (c && typed.code != null) c.value = typed.code;
    if (typed.focus) document.getElementById(typed.focus)?.focus();
  };

  // まだ部屋に入っていない: 作る/合言葉で入る
  if (!online.lobby) {
    panel.innerHTML = `
      <h3>🌐 オンライン</h3>
      <div class="net-note">部屋を作ると合言葉が出ます。それを友達に伝えて集まります。</div>
      <div class="srow"><span>名前</span>
        <input id="net-name" maxlength="12" placeholder="あなたの名前" value="${savedName()}"></div>
      <div class="net-note">🎲 <b>対戦</b> ── 最大4人。空いた席はCPUが埋めます。</div>
      <div class="row end">
        <button class="primary" data-act="net-create" ${online.busy ? 'disabled' : ''}>対戦の部屋を作る</button>
      </div>
      <div class="net-note">🚶 <b>散策</b> ── 最大${WALK_SEATS}人で同じ島を歩きます(対戦なし)。</div>
      <div class="row end">
        <button class="primary" data-act="net-create-walk" ${online.busy ? 'disabled' : ''}>散策の部屋を作る</button>
      </div>
      <div class="net-note">友達が作った部屋には、教わった合言葉で入れます。</div>
      <div class="srow"><span>合言葉</span>
        <input id="net-code" maxlength="4" placeholder="ABCD" style="text-transform:uppercase"></div>
      <div class="row end">
        <button data-act="net-join" ${online.busy ? 'disabled' : ''}>この部屋に入る</button>
      </div>
      ${err}
      ${online.error ? `
        <div class="net-note">サーバーの場所が違う場合はここで変更できます</div>
        <div class="srow"><span>サーバー</span>
          <input id="net-server" placeholder="https://....workers.dev" value="${serverBase()}"></div>
        <div class="row end"><button data-act="net-server-save">接続先を保存</button></div>` : ''}
      <div class="row end"><button data-act="goto-title">← タイトル</button></div>`;
    restore();
    return;
  }

  const lb = online.lobby;
  if (online.kind === 'walk') { renderWalkLobby(panel, lb, err); return; }

  // ロビー: 参加者を待ってホストが開始する
  const seg = (act, options, current, disabled) =>
    `<div class="seg ${options.length >= 4 ? 'seg-grid' : ''}">${options
      .map(([v, label]) => `<button class="${current === v ? 'sel' : ''}" data-act="${act}:${v}" ${disabled ? 'disabled' : ''}>${label}</button>`)
      .join('')}</div>`;
  const seats = lb.seats.map((s) => {
    if (!s.occupied) {
      return `<div class="seat-row empty"><span>席${s.seat + 1}</span>
        <span class="tag">${lb.settings.cpuFill ? 'CPUが入ります' : '空席'}</span></div>`;
    }
    const isMe = s.seat === net?.seat;
    return `<div class="seat-row" style="--pc:${PLAYER_COLORS[s.seat]}">
      <span>${s.name}${isMe ? '(あなた)' : ''}</span>
      ${lb.hostSeat === s.seat ? '<span class="tag host">ホスト</span>' : ''}
      ${s.online ? '' : '<span class="tag off">切断中</span>'}
    </div>`;
  }).join('');

  const host = isHost();
  panel.innerHTML = `
    <h3>🌐 待機中</h3>
    <div class="code-box">
      <div class="code">${lb.code}</div>
      <small>この合言葉を友達に伝えてください</small>
    </div>
    <div class="seat-list">${seats}</div>
    <div class="srow"><span>ルール</span>${seg('net-mode', modeOptions(), lb.settings.mode, !host)}</div>
    <div class="srow"><span>空席</span>${seg('net-fill', [['on', 'CPUで埋める'], ['off', '人だけ']], lb.settings.cpuFill ? 'on' : 'off', !host)}</div>
    ${lb.settings.cpuFill ? `<div class="srow"><span>強さ</span>${seg('net-diff', [['easy', '弱い'], ['normal', '普通'], ['hard', '強い']], lb.settings.difficulty, !host)}</div>` : ''}
    <div class="srow"><span>出目</span>${seg('net-dice', [['random', '純ランダム'], ['balanced', 'バランス']], lb.settings.diceMode ?? 'random', !host)}</div>
    <div class="net-status ${online.status}"><span class="dot"></span>${STATUS_JP[online.status] ?? ''}</div>
    ${err}
    <div class="net-note">${host ? '全員そろったら開始してください' : 'ホストが開始するのを待っています…'}</div>
    <div class="row end">
      <button data-act="goto-rules:setup">❔ 選択肢の説明</button>
      <button data-act="net-leave">← 退出</button>
      ${host ? '<button class="primary" data-act="net-start">対戦開始</button>' : ''}
    </div>`;
}

// 散策部屋のロビー。対戦と違って「開始」は無く、各自が好きなときに島へ入る。
// 島は「種 + 島の種類」だけ配られていて、盤面はそれぞれの端末で作る。
function renderWalkLobby(panel, lb, err) {
  const host = isHost();
  const here = lb.seats.filter((s) => s.occupied);
  const seats = here.map((s) => {
    const isMe = s.seat === net?.seat;
    return `<div class="seat-row" style="--pc:${walkColor(s.seat)}">
      <span>${speciesById(s.look).icon} ${s.name}${isMe ? '(あなた)' : ''}</span>
      ${lb.hostSeat === s.seat ? '<span class="tag host">ホスト</span>' : ''}
      ${s.online ? '' : '<span class="tag off">切断中</span>'}
    </div>`;
  }).join('');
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
      SPECIES.map((sp) => [String(sp.id), `${sp.icon} ${sp.label}`]), String(myLook), false)}</div>
    <div class="srow"><span>島</span>${seg('net-mode', modeOptions(), lb.settings.mode, !host)}</div>
    <div class="net-note meet-note">${meetFor(lb.settings.mode)
      ? `🎪 この島では <b>${meetFor(lb.settings.mode).name}</b> が開けます(中心の受付から)`
      : 'この島に受付はありません。ただ歩いて、港で釣りができます。'}</div>
    <div class="row center"><button data-act="goto-rules:meets">❓ 集まりのあそびかた</button></div>
    <div class="net-status ${online.status}"><span class="dot"></span>${STATUS_JP[online.status] ?? ''}</div>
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

// 自分のすがた(species.js の番号)。選んだら次からも同じ姿で入る
let myLook = cleanSpecies(lsGet('look') ?? DEFAULT_SPECIES);
function setMyLook(id) {
  myLook = cleanSpecies(id);
  lsSet('look', myLook);
  syncLookButton();
}

// 歩く画面のボタンは「いまのすがた」を出す。固定の絵にすると、
// 押すまで自分が何になっているか分からない
function syncLookButton() {
  const b = document.querySelector('[data-act="walk-look"]');
  if (b) b.textContent = speciesById(myLook).icon;
}

// 散策部屋の席の色。3D 側(remote-view.js)と揃える
const WALK_SEAT_COLORS = [
  '#f04343', '#3f8ef7', '#ffa02e', '#b06ef0',
  '#36c98d', '#f25fa8', '#7ad0e8', '#d9c34a',
];
function walkColor(seat) {
  return WALK_SEAT_COLORS[seat % WALK_SEAT_COLORS.length];
}

function updateNetBadge() {
  const el = document.getElementById('netbadge');
  if (!el) return;
  el.className = isOnline() ? `show ${online.status}` : '';
  if (isOnline()) {
    const who = state?.players?.[HUMAN]?.name ?? '';
    el.querySelector('.txt').textContent =
      `${online.code} · ${who} · ${STATUS_JP[online.status] ?? ''}`;
  }
}

// サーバーからの状態を反映する。ローカル戦と違い dispatch は一切しない。
// 集計で「オンライン対戦を始めた」を数えた部屋(合言葉)
let countedRoom = null;

function onNetState(msg) {
  const prev = state;
  setSeat(msg.seat);
  const first = !state;
  state = msg.state;
  // 1つの部屋につき1回。再接続や、CPU 戦のあとに入った場合も取りこぼさない
  if (online.code && countedRoom !== online.code) {
    countedRoom = online.code;
    track('online-start', state.mode);
  }
  if (!ui || first) ui = freshUi();
  ui.sentAwaiting = null; // 新しい state が来たので「返信待ち」は解消
  if (screen !== 'game') {
    setScreen('game');
    if (viewMode === '3d' && !renderer3d) ensureRenderer3d().then(() => refresh());
  }
  // 演出はローカル戦と同じフックを、サーバーが適用したアクションから再生する
  if (msg.action && prev) playFx(msg.action, prev, state);
  syncUi();
  refresh();
  updateNetBadge();
}

function onNetLobby(msg) {
  online.lobby = msg;
  online.code = msg.code;
  online.kind = msg.kind ?? 'game';
  if (online.kind === 'walk') {
    onWalkLobby(msg);
    renderOnlinePanel();
    updateNetBadge();
    return;
  }
  if (msg.phase === 'lobby' && screen === 'game') setScreen('online');
  renderOnlinePanel();
  updateNetBadge();
}

// 散策部屋の名簿が届いた。
// ホストが島を変えると種も変わるので、歩いている最中なら一度戻して作り直す
// (放っておくと、めいめい違う島の上で相手の位置だけが動くことになる)。
function onWalkLobby(msg) {
  walk?.setWalkerNames(msg.seats);
  renderContest();   // 名簿が変わると、順位表の名前とすがたも変わる
  // 誰かが飾りを置いた/しまった。名簿に乗ってくるので島へ流し込み直す
  syncDecor();
  if (!walk || !walkIsland) return;
  const mode = msg.settings?.mode ?? 'base';
  if (msg.seed === walkIsland.seed && mode === walkIsland.mode) return;
  exitWalk();
  online.error = '島が変わりました。入り直してください';
  setScreen('online');
}

function startNet(code, name, kind = 'game') {
  // 散策部屋なら、自分のすがたも一緒に名乗る
  saveName(name);
  online.code = code;
  online.kind = kind;
  online.error = null;
  net = new NetClient({
    onStatus: (s) => {
      online.status = s;
      renderOnlinePanel();
      updateNetBadge();
    },
    onLobby: onNetLobby,
    onState: onNetState,
    // 散策部屋: 全員ぶんの位置が 10 回/秒で届く
    onWalkers: (people) => walk?.putWalkers(people),
    // 釣り大会。進行はサーバー持ちなので、届いた表をそのまま描く
    onContest: (c) => applyContest(c),
    onError: (msg, fatal) => {
      online.error = msg;
      if (fatal) {
        // 復帰できない切断(放置による切断など)。理由を見せたまま
        // 合言葉の画面に戻し、すぐ入り直せるようにする。
        leaveNet(false);
        showTitleBoard();
        setScreen('online');
      } else if (screen === 'game') {
        ui.toast = msg;
        ui.sentAwaiting = null; // 手が通らなかったので、割り込みのダイアログを出し直す
        refresh();
      }
      renderOnlinePanel();
    },
  });
  // すがたは種類によらず必ず名乗る。合言葉で入るときは、繋いでみるまで
  // 散策部屋かどうか分からない ── ここで出し惜しむと、入った人だけ
  // 既定の姿になる(実際そうなった)。対戦部屋では使われないだけ。
  net.connect(code, name, kind, myLook, wornHat(progress));
  setScreen('online');
  renderOnlinePanel();
}

function leaveNet(toTitle = true) {
  if (walk) exitWalk();
  net?.close();
  net = null;
  online.lobby = null;
  online.code = null;
  online.kind = 'game';
  walkIsland = null;
  online.status = 'idle';
  setSeat(0);
  updateNetBadge();
  if (toTitle) {
    online.error = null;
    // state を null にすると入力処理が全て止まるので、飾り用の盤面に戻す
    showTitleBoard();
    setScreen('title');
  }
  renderOnlinePanel();
}

// BGM(Web Audio 生成)。iOSの自動再生制限のため初回タップで開始する
const bgm = new Bgm();
settings.bgm = bgm.enabled;
function syncBgmButtons() {
  for (const b of document.querySelectorAll('[data-act="bgm-toggle"]')) {
    // アイコン+ラベルの形(タイトルのドック)と、文字だけの形がある。
    // 文字だけの方を textContent で書き換えると中の要素が消えるので分ける。
    const icon = b.querySelector('.di');
    if (icon) icon.textContent = bgm.enabled ? '🔊' : '🔇';
    else b.textContent = bgm.enabled ? '🔊 BGM オン' : '🔇 BGM オフ';
    b.classList.toggle('off', !bgm.enabled);
    b.setAttribute('aria-label', bgm.enabled ? 'BGM オン' : 'BGM オフ');
  }
}
// 効果音。BGM と AudioContext を共有する(audio/ctx.js)
const sfx = new Sfx();
settings.sfx = sfx.enabled;

document.addEventListener(
  'pointerdown',
  () => bgm.start(),
  { once: true, capture: true },
);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspendAudio();
  else if (bgm.enabled && bgm.running) bgm.ctx?.resume();
});

// アクション1つぶんの演出(音と画面)。
//
// 手を出す経路は「自分の操作」「CPU の自動進行」「オンラインでサーバーから届いた手」
// の3つある。どれも同じ演出を出すので、必ずここを通す ──
// 経路ごとに書き写していたせいで、CPU の手番だけ音が鳴らない状態になっていた。
function playFx(action, prev, next, { skipBoardFx = false } = {}) {
  if (!action || !prev || !next) return;
  if (!skipBoardFx) {
    maybeTradeFx(action, prev.awaiting);
    if (action.type === 'ROLL_DICE') {
      showGainFx(prev.players.map((p) => ({ ...p.resources })));
      rollFx();
    }
  }
  const me = HUMAN; // オンラインでも setSeat() で自席になっている
  for (const { name, delay } of sfxForAction(action, prev, next, me)) {
    if (delay) setTimeout(() => sfx.play(name), delay * 1000);
    else sfx.play(name);
  }
  if (prev.phase !== 'ended' && next.phase === 'ended') {
    setTimeout(() => sfx.play(sfxForEnd(next, me)), 600);
  }
}

// ---- あそびかたデモ(自動再生。実装は src/demo/)----
// 台本は実物のルールエンジンを動かすので、CPU の自動進行だけ止めて場を明け渡す。
let demoDriver = null; // DemoDriver(使い回す。イベント登録が増えないように1つだけ作る)
let demoScript = null; // 遅延読み込みした script.js
let demoChapter = null;
let demoRunning = false;
let demoReturn = 'title'; // 終了後に戻る画面

// 次の短編。**節をまたがない**(script.js の nextChapter) ── 「騎士」を
// 見終えて基本の話に戻されると、見ている人は自分がどこにいるか分からなくなる。
// 節の終わりまで来たら null を返し、一覧へ戻す
function nextDemoChapter() {
  if (!demoScript || !demoChapter) return null;
  return demoScript.nextChapter(demoChapter.id);
}

// 盤面要素の画面座標(3D はレイキャスト用の射影、2D は view から逆算)
function boardPos(kind, id) {
  if (viewMode === '3d' && renderer3d) return renderer3d.screenPos(kind, id);
  if (!view) return null;
  const rect = canvas.getBoundingClientRect();
  let xy;
  if (kind === 'vertex') xy = toPixel(view, LAYOUT.vertices[id].x, LAYOUT.vertices[id].y);
  else if (kind === 'edge') xy = toPixel(view, LAYOUT.edges[id].x, LAYOUT.edges[id].y);
  else {
    const c = hexCenterOf(id);
    xy = toPixel(view, c.x, c.y);
  }
  return [rect.left + xy[0], rect.top + xy[1]];
}

// 島の見どころの場所。**名前で指す** ── 座標を台本に焼き込むと、
// 島は歩くたびに作り直されるので毎回ずれる
function islandSpot(kind) {
  if (!walk) return null;
  if (kind === 'fish') return walk.spots?.[0] ?? null;
  if (kind === 'desk') return walk.deskAt ?? null;      // 集まりの受付(島ごとに1つ)
  if (kind === 'post') return walk.postAt ?? null;      // 浜の櫓(蛮族を射る)
  if (kind === 'notice') return walk.boardAt ?? null;   // 依頼の掲示板
  if (kind === 'shop') {
    const p = shopPoint(state);
    return p ? { x: p.x, z: p.z } : null;
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 釣りを1匹ぶん、自動で回す。**必ず終わる** ── アタリは乱数なので、
// 待ち続けると動画がそこで固まる。上限を決めて、駄目なら黙って先へ進む
async function islandAutoFish() {
  const el = document.getElementById('walk-fish');
  if (!el || !walk) return;
  const press = () => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  const release = () => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  for (let cast = 0; cast < 3; cast += 1) {
    press(); release();
    let hooked = false;
    for (let i = 0; i < 420; i += 1) {         // 1回の投げは最長7秒ほど
      const v = walk.fishing ? walk.fishing.view() : null;
      if (!v) break;
      if (v.phase === 'bite' && !hooked) { hooked = true; press(); release(); }
      if (v.phase === 'fight') walk.setReeling((v.tension ?? 0) < 0.68);
      if (v.phase === 'landed') { walk.setReeling(false); return; }
      if (v.phase === 'lost') break;
      await sleep(16);
    }
    walk.setReeling(false);
    await sleep(300);
  }
}

// 集まりにエントリーして始める。**人数が足りないと始まらない**ので
// CPU を足す。受付のパネルは近づくと開いている前提(walk: 'desk' のあと)
async function islandStartMeet({ cpu = 3 } = {}) {
  const hit = (act) => document.querySelector(`[data-act="${act}"]`)?.click();
  hit('meet-enter');
  await sleep(500);
  hit(`meet-cpu:${cpu}`);
  await sleep(500);
  hit('meet-start');
  await sleep(1400);
}

// スティックを倒して歩かせる。**必ず戻す** ── 倒したままにすると、
// 次のビートの字幕を読んでいる間ずっと歩き続けてしまう
async function islandStick({ x = 0, y = -1, ms = 1500 }) {
  if (!walk) return;
  walk.setStick(x, y);
  await sleep(ms);
  walk.setStick(0, 0);
}

// 弓を n 回、船を狙って放つ。
//
// **狙わずに射っても当たらない。** はじめはただ引いて離すだけで、
// 実測すると櫓に登っても点は 0 のままだった ── 船は左右にばらけて
// 湧くので、まっすぐ沖へ放っても当たらない。的のほうを向いてから引く。
//
// 引き具合は距離から決める(満引きで届く距離に対する割合)。
// **当たらなくても止まらない** ── 動画が固まるより、外して先へ進む。
async function islandShoot(n = 3) {
  for (let i = 0; i < n; i += 1) {
    bowPress();                       // 1回目は「構える」で消える
    await sleep(260);
    const d = faceNearestShip();
    if (!walk?.isAiming) { await sleep(600); continue; }
    if (d != null) {
      // 水面は 0 を基準にする(櫓の y からの落差で飛距離が決まる)
      const far = arrowReach(1, (walk.postAt?.y ?? 0) + BOW_Y, 0);
      // 近くても強く引く ── 弱いと山なりになって手前に落ちる
      const power = Math.max(0.55, Math.min(1, far > 0 ? d / far : 0.8));
      bowPress();                     // 引き始める
      await sleep(Math.round(power * DRAW_FULL_MS));
      bowRelease();
    } else {
      bowPress(); await sleep(600); bowRelease();
    }
    await sleep(1100);
  }
}

// 引き切るまでの時間(walk-mode の DRAW_FULL と同じ 0.9 秒)
const DRAW_FULL_MS = 900;

// いちばん近い船(いなければ浜に降りた蛮族)のほうを向く。
// 前方は (sin(camYaw), cos(camYaw)) ── walk-mode と同じ決まりに合わせる。
// 戻り値はその的までの距離(いなければ null)。
function faceNearestShip() {
  const r = walk?.raid;
  if (!walk || !r) return null;
  const w = walk.walker.motion.pos;
  const all = [...(r.ships ?? []), ...(r.foes ?? [])];
  let best = null;
  let bd = Infinity;
  for (const s of all) {
    const d = Math.hypot(s.x - w.x, s.z - w.z);
    if (d < bd) { bd = d; best = s; }
  }
  if (!best) return null;
  const yaw = Math.atan2(best.x - w.x, best.z - w.z);
  walk.camYaw = yaw;
  walk.walker.motion.facing = yaw;
  // **上下も合わせる。** 左右だけ合わせても当たらなかった(実測: ずれ 2〜17度
  // まで詰めても命中 0)── 櫓は水面より高く、船は目の前(1〜5)まで寄る
  // ので、見下ろす角度が要る。camPitch は大きいほど下向き(0.05〜0.9)。
  const h = Math.max(0.2, (walk.postAt?.y ?? 0) + BOW_Y - (best.y ?? 0));
  walk.camPitch = Math.max(0.05, Math.min(0.9, Math.atan2(h, Math.max(0.5, bd))));
  return bd;
}

// 大富豪を n 手ぶん進める。**出せる手は playsFor に数えさせる** ──
// 自前で「弱い1枚」を選ぶと、場の縛りに合わずに弾かれて画面が動かない
// (実物の手札の表示も同じ関数で沈める札を決めている)。
async function islandPlayCards(n = 4) {
  for (let i = 0; i < n * 3; i += 1) {          // 相手の番も回るので多めに見る
    const t = dfgTable();
    const seat = mySeat();
    if (!t || seat == null) { await sleep(800); continue; }
    if (t.turn !== seat || t.awaiting) { await sleep(700); continue; }
    const plays = playsFor(t, t.hand);
    if (plays.length) {
      const cards = plays[0];
      dfgSel = [...cards];
      renderDaifugo();
      await sleep(800);                          // 選んだ札を見せてから打つ
      meetSend('play', { cards });
      dfgSel = [];
    } else {
      meetSend('pass');
    }
    await sleep(1400);
    n -= 1;
    if (n <= 0) return;
  }
}

// ---- 集まりの自動運転 ----
//
// **字幕を読んでいる間も遊び続ける。** ビートごとに1手だけ出す作りだと、
// 説明のあいだ画面が止まる ── 大会はこちらが止まっても進むので、
// 「凍った画面に字幕だけが流れる動画」になっていた(実測: 大富豪は
// 手番が自分のまま 12 秒 + 21 秒固まり、丸太乗りは 4.1 秒で落ちたあと
// 岸に立ったまま残り 4 ビートを喋り、竜からは 9.9 秒で捕まって最下位)。
//
// だから**大会が始まったらここを回しっぱなしにする**。台本は喋るだけ。
// 遊び方(逃げる向き・踏ん張る向き)は実物と同じ関数を通す
// (contest.js の fleePick、logroll.js の rollStick)── デモ専用の下手な
// 遊び方を書くと、「説明どおりにやって最下位になる動画」に逆戻りする。
let demoAuto = false;

function stopIslandAuto() {
  demoAuto = false;
  walk?.setStick(0, 0);
}

// 竜から逃げるとき、木や岩に突き当たったら向きを振る側。
// 一方向に決め打つと、詰まった角から出られない
let autoSide = 1;

// 竜から逃げる向き。島の形は walk が持っているので、ここで渡す。
//
// **まっすぐ逃げるだけでは海に落ちる。** 実測で、竜から逃げる短編は
// 順位も生き残り時間も1位のまま ── なのに絵は水の中で、「🌊 海に落ちた!」
// を出しては岸へ戻される、を繰り返していた。**数字だけ見ていたら通った。**
// 選びかたは contest.js の fleePick(node のテストで測れる)。
function autoFleeDir(dragon) {
  if (!walk?.islandGround) return null;
  const w = walk.walker.motion.pos;
  return fleePick(w.x, w.z, dragon, (x, z) => walk.islandGround(x, z).ok, { side: autoSide });
}

// いま自分の大会が走っているか(見学中や結果の表示中は動かさない)
const autoRunning = () => demoAuto && !!walk
  && contest?.phase === 'running' && (contest.entries ?? []).includes(mySeat());

// 向き(+Z を 0 とした角)を、カメラ基準のスティックへ。
// motion.js は dir = atan2(-x, y) + camYaw で読むので、その逆を解く
function stickToward(dir, mag = 1) {
  const d = dir - (walk?.camYaw ?? 0);
  return { x: -Math.sin(d) * mag, y: Math.cos(d) * mag };
}

async function islandAutoLoop() {
  let stuck = 0;
  while (demoAuto) {
    const kind = contest?.kind;
    if (!autoRunning()) {
      // まだ始まっていない/もう終わった。止まって待つ
      walk?.setStick(0, 0);
      await sleep(200);
      continue;
    }
    // **会場に居なければ、まず会場へ。** 台本のビートにも「港へ」「櫓へ」を
    // 置いてあるが、そこを頼りにすると、ビートを差し替えたときに
    // 「受付の前で竿を振る動画」に戻る(蛮族を射るが実際そうなっていた)
    const venue = kind === 'fishing' ? 'fish' : kind === 'raid' ? 'post' : null;
    if (venue) {
      const to = islandSpot(venue);
      const w = walk.walker.motion.pos;
      if (to && Math.hypot(to.x - w.x, to.z - w.z) > 1.2) {
        walk.walker.setPosition(to.x, to.z);
        await sleep(300);
        continue;
      }
    }
    if (kind === 'dragonhunt') {
      // **木や岩は fleePick には見えない。** あれが見ているのは島の形
      // (海と崖)で、木の当たりは walker の側にある ── だから「向きは
      // 出ているのに進んでいない」が起きる(実測で、40 秒のうち 15 秒が
      // 木に押し当たったまま足踏みだった)。動けていないぶんだけ横へ
      // ずらして回り込み、それでも駄目なら回り込む側を入れ替える。
      const slow = Math.hypot(walk.walker.vel.x, walk.walker.vel.z) < 0.15;
      stuck = slow ? stuck + 1 : 0;
      if (stuck > 12) { autoSide = -autoSide; stuck = 4; }
      const go = autoFleeDir(contest.dragon);
      // 四方が水なら止まる。**海へ走り込むより、捕まるほうがまし** ──
      // 落ちると「🌊 海に落ちた!」が出て、説明の動画としては台無しになる
      const s = go == null
        ? { x: 0, y: 0 }
        : stickToward(go + autoSide * Math.min(stuck, 8) * 0.18);
      walk.setStick(s.x, s.y);
      await sleep(120);
    } else if (kind === 'logroll') {
      if (!walk.roll || walk.drumOut) { walk.setStick(0, 0); await sleep(200); continue; }
      const w = walk.walker.motion.pos;
      const want = rollStick(walk.roll.course, walk.roll.anchor, walk.rollT, w.x, w.z);
      if (want) {
        const s = stickToward(want.dir, want.mag);
        walk.setStick(s.x, s.y);
      }
      await sleep(80);        // 丸太は目を離すと転がされる。細かく舵を当てる
    } else if (kind === 'daifugo') {
      await islandPlayCards(1);
    } else if (kind === 'fishing') {
      await islandAutoFish();
      await sleep(400);       // 釣った魚を見せてから次を投げる
    } else if (kind === 'raid') {
      await islandShoot(1);
    } else {
      await sleep(300);
    }
  }
}

const demoHost = {
  getState: () => state,
  getUi: () => ui,
  // 台本の下ごしらえ(資源配布・出目の仕込み)。複製してから書き換える。
  patchState: (fn) => {
    const s = structuredClone(state);
    fn(s);
    state = s;
    refresh();
  },
  setUi: (patch) => {
    if (patch) Object.assign(ui, patch);
    refresh();
  },
  act: (action) => doAction(action),
  boardPos,
  resetView: () => renderer3d?.resetView(),
  nextChapterTitle: () => nextDemoChapter()?.title ?? null,
  exit: (where) => endDemo(where),

  // ---- 島の短編(chapter.island)----
  //
  // 島は盤ではないので、state を差し替えて見せることができない。
  // **台本は操作をデータで書き、当てるのはここ** ── 台本に関数を書くと
  // node のテストから確かめられず、`data-act` の綴り間違いが
  // 「押しても何も起きない動画」になって気づけない。
  island: async (op) => {
    // **自動運転は待たない。** 章が終わるまで裏で回り続けるので、
    // ここで await すると台本がこのビートから先へ進まなくなる。
    // ほかの op と同じビートに書けるように、return もしない
    if (op.auto) { demoAuto = true; autoSide = 1; islandAutoLoop(); }
    if (op.wait) { await sleep(op.wait); return; }
    if (op.click) {
      document.querySelector(`[data-act="${op.click}"]`)?.click();
      return;
    }
    if (op.walk) {
      const to = islandSpot(op.walk);
      if (to) walk?.walker.setPosition(to.x, to.z);
      await sleep(500);
      return;
    }
    if (op.fish) { await islandAutoFish(); return; }
    if (op.meet) { await islandStartMeet(op.meet); return; }
    if (op.stick) { await islandStick(op.stick); return; }
    if (op.bow) { await islandShoot(op.bow); return; }
    if (op.cards) await islandPlayCards(op.cards);
  },
};

async function startDemo(chapterId, from = 'title') {
  if (isOnline()) leaveNet(false);
  const [{ DemoDriver }, script, scenario] = await Promise.all([
    import('./demo/driver.js'),
    import('./demo/script.js'),
    import('./demo/scenario.js'),
  ]);
  demoScript = script;
  demoChapter = script.findChapter(chapterId);
  track('demo', demoChapter.title);
  demoReturn = from;
  clearTimeout(cpuTimer);
  demoRunning = true;
  stopIslandAuto();      // 前の章の自動運転が残っていたら止める
  setSeat(0);
  // 前の章の島が残っていたら、ここでも畳む ── 一覧から直に別の章へ
  // 飛んだときなど、endDemo を通らない道があるため(二重に畳んでも無害)
  if (walk) disposeWalk();
  if (demoChapter.island) {
    // 島の章は盤を作らない。**実物の島にそのまま入る**
    walkSetup.mode = demoChapter.mode ?? 'base';
    await enterWalk();
  } else {
    state = scenario.buildDemoState(demoChapter.mode, {
      finishSetup: !demoChapter.fromSetup, midTurn: demoChapter.midTurn,
    });
    ui = freshUi();
    setScreen('game');
    if (viewMode === '3d' && !renderer3dFailed) await ensureRenderer3d();
    refresh();
  }
  demoDriver ??= new DemoDriver(demoHost);
  demoDriver.run(demoChapter);
}

// where: 'back'(戻る) | 'play'(そのルールで対戦を始める) | 'next'(次の章)
function endDemo(where) {
  const next = where === 'next' ? nextDemoChapter() : null;
  demoDriver?.stop();
  demoRunning = false;
  // **自動運転を止める。** 止めないと、閉じたあとも裏の輪が回り続けて
  // 島を畳んだ walk を触りにいく(次の章の島を勝手に歩かせる)
  stopIslandAuto();
  // **島を畳む。** 島の章は実物の島に入るので、畳まないと walk が生きたまま
  // 残り、次に盤の短編を開いても画面には島が映り続ける(字幕だけが進む)
  // ── 「再生されているようで画面に映らない」と言われたのがこれ。
  // 次が島の章でも、いったん畳んでから入り直す(島は章ごとに違う)。
  if (walk) disposeWalk();
  if (next) {
    startDemo(next.id, demoReturn);
    return;
  }
  if (where === 'play') {
    settings.mode = demoChapter.mode;
    setScreen('game');
    newGame();
    return;
  }
  showTitleBoard();
  // 一覧から入ったら一覧へ戻す ── 続けて別の短編を選べるように
  setScreen({ rules: 'rules', demos: 'demos' }[demoReturn] ?? 'title');
}

// 説明書画面(タイトル・設定画面・ロビーから遷移)
let rulesTab = 'basic';
// 章を全部開いているか。**既定は先頭の1章だけ**(まず目次を見せる)。
// タブを変えても引き継ぐ ── 全部読みたい人が毎回押し直さずに済む
let rulesOpenAll = false;
// 開く前の画面。閉じたらここへ戻す(ロビーから開いても部屋に戻れるように)
let rulesFrom = 'title';
function renderRulesPanel() {
  const panel = document.getElementById('rules-panel');
  if (!panel || screen !== 'rules') return;
  const backLabel = { select: '← 設定へ', online: '← 部屋へ' }[rulesFrom] ?? '← タイトルへ';
  panel.innerHTML = `<h3>📖 あそびかた</h3>${rulesHtml(rulesTab, { openAll: rulesOpenAll })}
    <div class="row end rules-close"><button class="primary" data-act="rules-back">${backLabel}</button></div>`;
}

// ---- ミニゲーム: 島を歩く ----

let walk = null; // WalkMode | null

// 盤がないと歩けないので、対戦中でなければ今の設定で島を1つ作る。
// 二重起動よけ。この関数は 3D の準備とモジュールの読み込みで2回待つので、
// そのあいだにもう一度押されると WalkMode が2つできる。先に作ったほうは
// 描画の呼び出し先(onFrame)を後から来たほうに奪われ、一度も位置を
// 書かれないまま原点 ── 島の真ん中 ── に埋まって残る(頭だけ地面から出る)。
let walkStarting = false;

async function enterWalk() {
  if (walkStarting || walk) return;
  walkStarting = true;
  if (!demoRunning) track('walk', online.kind === 'walk' ? online.lobby?.settings?.mode : walkSetup.mode);
  try {
    await startWalk();
  } finally {
    walkStarting = false;
  }
}

async function startWalk() {
  const r = await ensureRenderer3d();
  if (!r) {
    ui.toast = '3D が使えないため歩けません';
    refresh();
    return;
  }
  // 散策部屋にいるなら、みんなと同じ島を「種 + 島の種類」から作る。
  // ひとりなら、島えらびで選んだものを作る ── **飾りの盤を流用しない**。
  // 流用していたころは、タイトルから歩くと必ず都市と騎士の島だった
  // (showTitleBoard が mode:'cak' で盤を作っているため)。
  const lobby = online.kind === 'walk' ? online.lobby : null;
  const seat = lobby ? net?.seat ?? null : null;
  if (lobby) {
    makeWalkIsland(lobby.seed, lobby.settings?.mode ?? 'base');
  } else {
    const typed = String(walkSetup.seed ?? '').trim();
    const seed = typed ? Number(typed) >>> 0 : (Date.now() % 0x7fffffff) || 1;
    // 出た島の種を書き戻す。「さっきの島をもう一度」ができるように
    walkSetup.seed = String(seed);
    makeWalkIsland(seed, walkSetup.mode);
  }
  clearTimeout(cpuTimer); // 歩いている間に CPU が指し進めないように止める
  r.setGame(state);
  r.update(state, freshUi());
  // ひとりで歩くときは、サーバーの代わりに手元で集まりを回す。
  // **席は0**(SOLO_SEAT)。受付のパネルも順位表も、席番号さえあれば
  // オンラインとまったく同じ道が通る。
  localMeet = null;
  if (!lobby) {
    const m = new LocalMeet(state, { name: savedName() || 'あなた', look: myLook });
    if (m.ok) localMeet = m;
  }
  const mySeatNo = lobby ? seat : (localMeet ? SOLO_SEAT : null);
  const mod = await import('./minigame/walk-mode.js');
  walk = new mod.WalkMode(r, state, undefined, mySeatNo, myLook, wornHat(progress));
  if (mySeatNo != null) {
    if (lobby) walk.onPos = (p) => net?.pos(p);
    walk.setWalkerNames(lobby ? lobby.seats : localMeet.roster());
    // 受付に寄ったらパネルを出す
    walk.onDesk = (near) => { atDesk = near; renderContest(); };
  }
  startLocalMeet();
  atDesk = false;
  applyOwned();   // 買ったものをこの島にも効かせる(投げ先・ランタン・時刻)
  syncDecor();    // 置いてある飾りを島に出す(自分のぶん + 相手のぶん)
  // 散策部屋なら、自分の置いたものを名簿に乗せる(島の種類ごとに違うので
  // 繋いだときではなく、島に入ってから送る)
  if (lobby) net?.setDecor(placedDecor(progress, state.mode));
  // **店は島の上にある。** 画面にボタンが無いので、最初の1回だけ場所を言う
  // (見取り図にも 🏪 の行が出る)。
  if (!shopHintShown && walk?.shopAt) {
    shopHintShown = true;
    setTimeout(() => { if (screen === 'walk') walkNote('🏪 受付の隣に「島の店」があります'); }, 1800);
  }
  syncLookButton();
  renderContest();
  // 竜の巣まで登った。ひとりで歩いていても付く ── 大会と違って
  // 勝ち負けではなく「そこへ行った」ことなので、部屋に居るかは関係ない。
  walk.onNest = (near) => { if (near) noteNestVisit(); };
  // 落ちた合図は着水の瞬間に出す(戻ってきたときではもう遅い)
  walk.onSplash = () => { sfx.play('splash'); walkNote('🌊 海に落ちた!'); };
  // 足音。地面と動きで音が変わる(audio/footsteps.js)
  walk.onStep = (terrain, motion, vary, gait) => {
    // ゆっくり歩けば小さくなる。その匙加減も footsteps.js が持つ
    // (層が3つあるので、呼ぶ側で1層だけ弄ると音の釣り合いが崩れる)
    const sound = stepSound(terrain, motion, vary, gait);
    sfx.play('step', { sound });
    stepLog?.push({ terrain, motion, gait: +(gait ?? 1).toFixed(2), at: performance.now() });
  };
  walk.onSink = setDiveVeil;
  // 丸太乗り。海へ落ちて岸へ戻されたら、その回は終わり
  // 丸太乗りの脱落は**着水した時点**で申告する(walk-mode の onDrumFall)。
  // onRespawn は沈みきってからなので、そこまで待つと水中で漕いで戻れてしまう。
  walk.onDrumFall = noteLogFall;
  walk.onRespawn = noteLogFall;
  walk.onSpot = onFishSpot;
  walk.onShop = onShopNear;
  walk.onBoard = onBoardNear;
  walk.onDecor = onDecorNear;
  walk.onAim = updateAim;     // 下見の見本を毎コマ動かす
  walk.onPost = onWatchPost;
  walk.onRaidEvent = (e) => {
    if (e.type === 'sink' || e.type === 'down') sfx.play('ui');
    if (e.type === 'over') {
      showRaidResult(walk.raid);
      setBowButton('done');
      noteRaidRun(walk.raid);
      // 大会では、力尽きたらその回は終わり。構え直せると同じ波をもう一度
      // 撃ててしまう(サーバーは点を凍結するが、櫓に立ち続ける意味がない)
      if (raidNet) raidOver = true;
    }
    reportRaid(walk.raid, e.type === 'over');
    if (e.type === 'cleared') {
      showRaidFx(`${e.wave}波 を凌いだ`, `撃退 ${e.score} ・ まもなく次の波`);
      sfx.play('ui');
    }
    if (e.type === 'wave') showRaidFx(`${e.wave}波 が来る`, `船が ${e.wave === 1 ? '' : 'さらに'}増える`);
    renderAimBar();
  };
  walk.onRaidHurt = () => { renderAimBar(); walkNote('🛡 浜を破られた!'); };
  walk.onLoose = () => sfx.play('cast');
  walk.onFishStep = renderFishHud;
  walk.onFishEvent = onFishEvent;
  resetFishHud();
  document.getElementById('walk-hud')?.classList.remove('moved');
  setScreen('walk');
  syncMusic();
  applyViewMode();
  updateWalkHud();
  syncWalkMap();   // **画面を切り替えたあとで**。切り替え前は「島にいない」扱い
}

// 島の後始末だけ(画面は動かさない)。
//
// **後始末と画面遷移を分ける。** デモから島を閉じるときは、行き先が
// 島えらびではなく「あそびかたの一覧」なので、exitWalk をそのまま
// 呼べない ── 分けるまでは endDemo が後始末を呼んでおらず、
// **島が生きたまま盤の短編が始まっていた**(画面には島が残り、
// 字幕だけが進む。「再生されているようで画面に映らない」の正体)。
function disposeWalk() {
  stopLocalMeet();
  endAim();
  // 島の灯籠ぶんはここで落とす。**盤の灯り(卓の灯り)を入れ直すのは
  // setScreen のほう** ── ここではまだ screen が 'walk' のままなので、
  // applyNightGlow を呼んでも島の勘定になる
  if (renderer3d) renderer3d.nightGlow = 0;
  if (walk?.isAiming) stopArchery();
  setWalkBook(false);
  setWalkGuide(false);
  setWalkEmotes(false);
  setWalkLooks(false);
  atDesk = false;
  contest = null;
  raidNet = false;
  raidOver = false;
  dfgSeated = false;
  dfgSel = [];
  dfgHandKey = '';
  dfgPrev = null;
  dfgFieldKey = '';
  setDfgRules(false);
  // 次に入った部屋は回数が 1 から始まる。持ち越すと初回を数え損ねる
  meetRound = null;
  meetUnlocked = [];
  renderContest();
  walk?.dispose();
  walk = null;
  setDiveVeil(0);
  resetFishHud();
}

function exitWalk() {
  disposeWalk();
  // 散策部屋から入った島なら部屋へ、ひとりなら島えらびへ戻る
  // (タイトルまで戻すと、島を変えてもう一度歩くのに2手かかる)
  setScreen(online.kind === 'walk' && online.lobby ? 'online' : 'walkset');
  if (online.kind === 'walk' && online.lobby) renderOnlinePanel();
}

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
const FISH_LOST = {
  early: ['💨', '早すぎた', 'まだ食いついていません'],
  late: ['💨', '逃げられた', '赤く光ったら すぐ引く'],
  snap: ['✂️', '糸が切れた', '張りすぎ。赤くなる前に手を離す'],
};

let fishResultTimer = null;

let fishBtnKind = null;   // 釣るボタンの段階。投げ先の切り替えを出す判定に使う

function resetFishHud() {
  fishBtnKind = null;
  updateCastButton();
  document.getElementById('walk-hud')?.classList.remove('fishing');
  setWalkExitLabel(false);
  const j = jumpEl();
  if (j) j.style.display = '';
  fishEl()?.classList.remove('on', 'hit', 'press');
  document.getElementById('fish-bars')?.classList.remove('on');
  document.getElementById('fish-note')?.classList.remove('on');
  const r = document.getElementById('fish-result');
  if (r) { r.classList.remove('on', 'miss'); r.innerHTML = ''; }
  clearTimeout(fishResultTimer);
}

// ---- 蛮族を射る ----

const bowEl = () => document.getElementById('walk-bow');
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
function noteRaidRun(r) {
  if (!r || raidCounted) return;
  raidCounted = true;
  // 1本も射たずにおろした回は数えない(記録にならないのに回数だけ増える)
  if (!r.shots) return;
  const res = addRaidRun(progress, {
    score: r.score, wave: r.wave, shots: r.shots, hits: r.hits,
  });
  progress = res.progress;
  saveProgress(progress);
  // 実績が付かない回でも稼ぎは伝える。**ここで早く return すると、
  // 銀貨が黙って増えるだけになって、何で稼げたのか分からない**
  if (res.unlocked.length) {
    sfx.play('win');
    const a = achievementById(res.unlocked[0]);
    walkNote(`🎉 実績を解除: ${a?.icon ?? ''} ${a?.name ?? ''}`);
    return;
  }
  if (res.coins) walkNote(`${COIN_ICON} +${res.coins} 島の銀貨`);
  noteQuestsDone(res.quests, res.questCoins, res.coins ? 1400 : 0);
}

// 大会中の点をサーバーへ。合計を送るので、1通落ちても次で追いつく。
// 変わっていないときは送らない(矢が外れるたびに送っても意味がない)。
function reportRaid(r, over = false) {
  if (!raidNet || !r) return;
  if (contest?.kind !== 'raid' || contest.phase !== 'running') return;
  if (!over && r.score === raidSent) return;
  raidSent = r.score;
  meetSend('report', { score: r.score, wave: r.wave, over });
}

// 大会の様子が届いたとき、こちらの弓を合わせる。
//
// 始まったら大会の波へ切り替え、終わったら弓をおろす ── 時間切れのあとも
// 撃てるままだと、順位が出たあとに点が伸びているように見える。
function syncRaidContest(c) {
  if (!walk || c?.kind !== 'raid') return;
  const seat = mySeat();
  const running = c.phase === 'running' && seat != null && c.entries.includes(seat);
  if (running === raidNet) return;
  // ひとりで撃っていた回はここで締める(種が変わるので続けられない)
  if (walk.isAiming) stopArchery();
  raidNet = running;
  raidOver = false;
  if (!running) return;
  if (walk.atPost) startArchery();
  else walkNote('🏹 浜の櫓へ! そこで弓を構える');
}

// 櫓のそばに来た/離れた
function onWatchPost(near) {
  if (walk?.isAiming) return;   // 射っている最中は触らない
  if (near) { setBowButton('ready'); walkNote('🏹 ここで弓を構えられる'); }
  else bowEl()?.classList.remove('on');
}

function startArchery() {
  endAim();
  if (!walk || walk.isAiming) return;
  if (raidNet && raidOver) { walkNote('🏹 この回はここまで'); return; }
  // 乱数は**この遊び専用**。対戦の state.rng は回さない。
  // 大会中はサーバーが配った種で撃つ ── 全員が同じ波を迎え撃たないと、
  // 「そっちは楽な波だった」で腕前の比べようがなくなる。
  const seed = raidNet && contest?.seed ? contest.seed : (Date.now() ^ 0x9e3779b9) >>> 0;
  if (!walk.startArchery(seed)) return;
  raidCounted = false;
  raidSent = -1;
  // ボタンはそのまま残して「ひく」に変える ── 構えたとたんに消すと、
  // 弓を引く手だてが画面から無くなる(実際そうなっていた)。
  setBowButton('draw');
  on('aim-mark', true);
  on('aim-draw', true);
  on('aim-bar', true);
  on('aim-result', false);
  jumpEl()?.style.setProperty('display', 'none');
  setWalkExitLabel(false);
  const el = document.querySelector('[data-act="walk-exit"]');
  if (el) el.textContent = '✕ おろす';   // 帯に収める(長い札は切れる)
  document.getElementById('walk-hud')?.classList.add('fishing');
  renderAimBar();
  showRaidFx('1波 が来る', '沖から蛮族船が寄せてくる');
  sfx.play('ui');
}

// 🏹 のボタン。'ready' = 構える / 'draw' = 引く / 'done' = やめる
const BOW_BTN = {
  ready: ['🏹', 'かまえる'],
  draw: ['🏹', 'ひく'],
  done: ['✓', 'おわり'],
};
function setBowButton(kind) {
  const el = bowEl();
  if (!el) return;
  const [icon, label] = BOW_BTN[kind] ?? BOW_BTN.ready;
  el.innerHTML = `${icon}<span>${label}</span>`;
  el.classList.add('on');
}

function stopArchery() {
  if (!walk?.isAiming) return;
  // 弓をおろした回も記録に残す(力尽きた回は 'over' で数え済み)
  noteRaidRun(walk.raid);
  walk.stopArchery();
  setBowButton('ready');
  // 射終わりの札も一緒に片付ける。残しておくと、弓をおろして歩き出しても
  // 「撃退 9」の札が島の上に浮かんだままになる
  for (const id of ['aim-mark', 'aim-draw', 'aim-bar', 'aim-result']) on(id, false);
  document.getElementById('aim-marks')?.replaceChildren();
  document.getElementById('aim-fx')?.replaceChildren();
  jumpEl()?.style.removeProperty('display');
  setWalkExitLabel(false);
  document.getElementById('walk-hud')?.classList.remove('fishing');
  bowEl()?.classList.toggle('on', !!walk.atPost);
}

// 波・撃退数・残り。1フレームごとに書き直すと重いので、変わったときだけ
let aimShown = '';
function renderAimBar() {
  const r = walk?.raid;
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
  if (!walk) return;
  if (!walk.isAiming) { startArchery(); return; }
  if (walk.raid?.over) { stopArchery(); return; }
  walk.setDrawing(true);
}

function bowRelease() {
  bowEl()?.classList.remove('press');
  if (walk?.isAiming) walk.setDrawing(false);
}

// 波の合図。**本筋のターン開始(showTurnFx)と同じ見せ方を借りる。**
// 帯が走って札が出る、あの形をそのまま使うと「区切りがついた」が一目で伝わる
// ── 見せ方を2つに分けても覚えることが増えるだけ。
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
  const w = walk;
  if (!host || !w?.raid) return;
  const marks = w.offScreenTargets();
  // 数が変わったときだけ作り直す(毎回 innerHTML を書くと押せなくなる ── dom.js)
  while (host.childElementCount > marks.length) host.lastElementChild.remove();
  while (host.childElementCount < marks.length) host.appendChild(document.createElement('i'));
  marks.forEach((m, i) => {
    const el = host.children[i];
    el.className = m.kind === 'foe' ? 'foe' : '';
    el.style.left = `${m.x}px`;
    el.style.top = `${m.y}px`;
    el.style.transform = `rotate(${m.deg}deg)`;
  });
}

// 射終わり。結果を出して、少し置いてから弓をおろす
function showRaidResult(r) {
  const el = document.getElementById('aim-result');
  if (!el) return;
  const acc = r.shots ? Math.round((r.hits / r.shots) * 100) : 0;
  el.innerHTML = `🏹 撃退 <b>${r.score}</b><br>`
    + `<small>${r.wave}波までしのいだ ・ 命中 ${acc}%</small>`;
  el.classList.add('on');
  sfx.play('ui');
}

// 釣り場に入った/出た
// 屋台のそばに来た/離れた。**店は島の上にある**ので、入口はここだけ
// (画面の上に店のボタンは無い)。
function onShopNear(near) {
  updateStoreButton();
  if (near) walkNote('🏪 島の店 ── 🏪 を押すと店主と話せる');
  else if (walkShopOpen) setWalkShop(false);   // 離れたら閉じる
}

// 依頼を達成したことを伝える。**帯で出す** ── 掲示板まで戻らないと
// 気づけないのでは、依頼を出した意味がない。
// delay は、釣果の札など先に出ているものと重ねないための待ち。
function noteQuestsDone(list, coins, delay = 0) {
  if (!list?.length) return;
  const text = list.length === 1
    ? `📌 依頼を達成: ${list[0].icon} ${list[0].text} ${COIN_ICON} +${coins}`
    : `📌 依頼を ${list.length} 件達成 ${COIN_ICON} +${coins}`;
  if (delay) setTimeout(() => walkNote(text), delay);
  else walkNote(text);
  sfx.play('win');
  if (walkQuestsOpen) renderQuests();
}

// 掲示板の前に立った/離れた。店とまったく同じ作法
function onBoardNear(near) {
  updateBoardButton();
  if (near) walkNote('📌 島の掲示板 ── 📌 を押すと今日の依頼が読める');
  else if (walkQuestsOpen) setWalkQuests(false);
}

function onFishSpot(spot) {
  if (!spot) { resetFishHud(); return; }
  setFishButton('ready');
  // 夜にランタンを持っていれば言ってあげる(夜だけの魚が来るのが分かる)
  const lantern = owns(progress, 'lantern') && walk?.night && !walk?.contestFishing;
  walkNote(`🎣 ここで釣れる${lantern ? ' ・ 🪔 夜の海' : ''}`);
}

// 上のボタンは、釣っている間は「釣りをやめる」になる。
// 押すと竿をしまうだけで島には残るので、「もどる」のままだと
// 島から出てしまうように見えて押せない。
// **短く。** 上の帯はボタン6つで幅いっぱいなので、ここが長いと
// 画面の外へはみ出す(実機の iPhone で「× 釣りをや…」と切れていた)。
function setWalkExitLabel(fishing) {
  const el = document.querySelector('[data-act="walk-exit"]');
  if (el) el.textContent = fishing ? '✕ やめる' : '✕ もどる';
}

// 円卓に着いている間は「席を立つ」。押すと卓から抜ける(島には残る)
function setTableExitLabel(seated) {
  const el = document.querySelector('[data-act="walk-exit"]');
  if (el && seated) el.textContent = '✕ 席を立つ';   // これも短いまま保つこと
}

function setFishButton(kind) {
  const el = fishEl();
  if (!el) return;
  fishBtnKind = kind;
  // 釣っている間は移動の案内を引っ込める(バーと重なる)
  document.getElementById('walk-hud')?.classList.toggle('fishing', kind !== 'ready');
  setWalkExitLabel(kind !== 'ready');
  const [icon, label, hit] = FISH_BTN[kind] ?? FISH_BTN.ready;
  el.innerHTML = `${icon}<span>${label}</span>`;
  el.classList.add('on');
  el.classList.toggle('hit', hit);
  // 釣っている間はジャンプを引っ込める(同じ場所に重なるので)
  const j = jumpEl();
  if (j) j.style.display = kind === 'ready' ? '' : 'none';
  updateCastButton();
  updateStoreButton();
}

// 毎フレーム呼ばれる。バーだけを書き換える(innerHTML は段階が変わったときだけ)
let fishPhase = null;
function renderFishHud(v) {
  const bars = document.getElementById('fish-bars');
  const fighting = v.phase === 'fight';
  bars?.classList.toggle('on', fighting);
  if (fighting) {
    const t = bars.querySelector('.fbar.tension');
    t.querySelector('i').style.transform = `scaleX(${v.tension})`;
    t.classList.toggle('danger', v.tension > 0.78);
    bars.querySelector('.fbar.reel i').style.transform = `scaleX(${v.progress})`;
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

function onFishEvent(name) {
  if (name === 'bite') { sfx.play('bite'); return; }
  if (name === 'burst') { sfx.play('thrash'); return; }
  if (name === 'landed') { showCatch(); return; }
  if (name === 'lost') showMiss();
}

// 釣れた。図鑑に足して、初めて/自己最高なら言ってあげる
function showCatch() {
  const f = walk?.fishing;
  if (!f?.fish) return;
  sfx.play('catchFish');
  // 大会中なら記録を申告する。ガラクタは 0cm(釣っても得点にならない)
  // 釣り大会のときだけ申告する。竜の島では釣っても得点にならない
  if (contest?.kind === 'fishing' && contest.phase === 'running'
      && contest.entries.includes(mySeat())) {
    // ガラクタと、店の品で開く魚(沖・夜)は 0cm(得点にならない)
    meetSend('land', { cm: contestCm(f.fish, f.cm) });
  }
  const r = addCatch(progress, f.fish.id, f.cm);
  progress = r.progress;
  saveProgress(progress);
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
    sfx.play('win');
    const a = achievementById(r.unlocked[0]);
    setTimeout(() => walkNote(`🎉 実績を解除: ${a?.icon ?? ''} ${a?.name ?? ''}`), 1400);
  }
  // 実績より後ろに置く(同じ帯を取り合うので、重い知らせを先に出す)
  noteQuestsDone(r.quests, r.questCoins, r.unlocked.length ? 2800 : 1400);
}

function showMiss() {
  const f = walk?.fishing;
  sfx.play('escape');
  const [icon, name, hint] = FISH_LOST[f?.lost] ?? FISH_LOST.late;
  showFishResult(`
    <div class="fr-icon">${icon}</div>
    <div class="fr-name">${name}</div>
    <div class="fr-size">${hint}</div>`, true);
}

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
  if (!walk || walkBookOpen) return;
  const f = walk.fishing;
  if (!f) {
    setWalkEmotes(false);
    setWalkLooks(false);
    if (walk.startFishing()) sfx.play('cast');
    return;
  }
  if (f.phase === 'fight') { walk.setReeling(true); return; }
  if (f.phase === 'bite' || f.phase === 'wait' || f.phase === 'cast') {
    // アタリなら合わせ成功、早ければ逃げられる(どちらも hookFish が判定する)
    if (walk.hookFish()) sfx.play('ui');
    return;
  }
  // 釣果を見たあと: その場でもう一度投げる
  if (walk.recast()) { sfx.play('cast'); showFishResultClear(); }
}

function showFishResultClear() {
  document.getElementById('fish-result')?.classList.remove('on');
  clearTimeout(fishResultTimer);
}

function fishRelease() {
  walk?.setReeling(false);
}

// 釣り図鑑。島を出ずに見られるようにする。
// 開いている間は時間を止める ── 止めないと、パネルの裏でアタリが来て
// 見えないまま逃げられるし、歩いている途中なら海へ落ちる。
let walkBookOpen = false;
// 買ったものを島の遊びへ反映する。買った直後と、島に入るたびに呼ぶ
// (別の端末で買った、あるいは前回の続きで持っている場合があるため)
function applyOwned() {
  walk?.setOwned({ deepRod: owns(progress, 'deepRod'), lantern: owns(progress, 'lantern') });
  applySkyTime();
  applyNightGlow();
  updateCastButton();
  syncBagButton();
  syncWalkMap();
}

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
  sfx.play('win');
  setAdmin(true);
}

function setAdmin(on) {
  const el = document.getElementById('admin');
  if (on) renderAdmin();
  el?.classList.toggle('on', !!on);
}

function renderAdmin() {
  const el = document.getElementById('admin-body');
  if (!el) return;
  const owned = ITEMS.filter((i) => owns(progress, i.id)).length;
  setHTML(el, `
    <div class="adm-row"><b>${COIN_ICON} 手持ち</b>
      <span>${progress.coins ?? 0} 枚(通算 ${progress.coinsEarned ?? 0})</span></div>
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
function afterAdmin(note) {
  applyGear();
  applyOwned();
  syncDecor();
  renderAdmin();
  renderBag();
  sfx.play('ui');
  if (screen === 'walk') walkNote(note);
  if (ui) refresh();
}

// ---- 盤まわり(gear.js)----
//
// **自分の画面だけを塗り替える。** state にも部屋の名簿にも乗せない
// ── 乗せた瞬間に「相手の盤を見にくくする品」が作れてしまう(gear.js の1つめ)。
//
// 2D盤と3D盤の**両方**に効かせる。片方だけだと、見る向きを変えただけで
// 買った柄が消える。2D は CSS の変数に流し込み(サイコロは CSS の点)、
// 3D は renderer に渡してテクスチャを焼き直させる。
function applyGear() {
  const dice = gearOf(progress, 'dice');
  if (dice) {
    const css = document.documentElement.style;
    css.setProperty('--die-face', dice.face);
    css.setProperty('--die-edge', dice.edge);
    css.setProperty('--die-pip', dice.pip);
  }
  if (renderer3d) renderer3d.setDiceSkin(dice);
  // コマの柄。2D盤は輪郭、3D盤はメッシュ ── どちらも次に盤を描いた
  // ときから効く(下の refresh がその1回)
  const piece = gearOf(progress, 'piece');
  setPieceRoof(piece?.roof);
  renderer3d?.setPieceSkin(piece);
  // 盤の柄。2D も 3D も静的レイヤーを焼いて使い回しているので、
  // **柄を鍵に入れて**組み直させる(入れないと古い色のまま残る)
  const board = gearOf(progress, 'board');
  setBoardSkin(board);
  renderer3d?.setBoardSkin(board);
  applyNightGlow();   // 卓の灯りも「盤まわり」のひとつ
}

// ---- 島の砂時計(空の時刻を選ぶ)----
//
// 選んだ時刻はこの端末に覚えておく。**持っていない人と大会の最中は島の時刻**
// ── 夜の見えにくさで払った人だけが得をする形にしない(shop.js の禁じ手2)。
let skyTime = skyTimeOf(lsGet('skyTime')).id;

function applySkyTime() {
  if (!renderer3d) return;
  const allowed = owns(progress, 'skyGlass') && !walk?.contestFishing && !contestLive();
  renderer3d.skyPhaseOverride = allowed ? skyTimeOf(skyTime).phase : null;
}

// ---- 石灯籠で夜が明るくなる ----
//
// **島を育てると夜が明ける。** はじめの夜は暗い。石灯籠を買って島へ
// 置いていくと、置いたぶんだけ島全体が少しずつ明るくなる
// (「石灯籠を購入して島に置いていくにつれて、少しずつ明るくなる過程を
//   ゲームとして再現したい」)。
//
// 数えるのは**島に出ている灯籠**(自分のぶん + 散策部屋の相手のぶん)。
// みんなで灯した島がみんなのぶん明るい ── 同じ島に立っている人は
// 同じ明るさを見る。
//
// **大会のあいだは足さない。** 砂時計とまったく同じ理由で、夜の
// 見えにくさで差が付く形にしない(灯籠そのものは光ったままで、
// 島ぜんぶの底上げだけを止める)。
// **対戦の盤には「卓の灯り」が効く**(gear.js の lamp)。島の灯籠とは
// 別勘定 ── 島に何本立てても対戦の卓は明るくならないし、その逆もない。
// 効かせる口が nightGlow の1本なので、ここで振り分ける。
function applyNightGlow() {
  if (!renderer3d) return;
  if (screen === 'walk') {
    const live = !walk?.contestFishing && !contestLive();
    renderer3d.nightGlow = live ? lampGlow(walk?.decorSpecs() ?? []) : 0;
    return;
  }
  renderer3d.nightGlow = gearOf(progress, 'light')?.glow ?? 0;
}

function setSkyTime(id) {
  if (!owns(progress, 'skyGlass')) return;
  skyTime = skyTimeOf(id).id;
  lsSet('skyTime', skyTime);
  applySkyTime();
  sfx.play('ui');
  renderBag();
}

// 集まりが走っているか(どの遊びでも)。空を止めるのを止める判定に使う
function contestLive() {
  return contest?.phase === 'running' && (contest.entries ?? []).includes(mySeat());
}

// 投げ先の切り替えボタン。竿を持っていて、港のそばにいて、
// まだ投げていないときだけ出す(投げている最中に切り替えても効かない)。
function updateCastButton() {
  const el = document.getElementById('walk-cast');
  if (!el) return;
  const on = fishBtnKind === 'ready' && !!walk?.canCastDeep;
  el.classList.toggle('on', on);
  const deep = !!walk?.castDeep;
  el.classList.toggle('deep', deep);
  // 「いまどちらへ投げるか」を文字で出す。押すと入れ替わる、が分かるように
  // 小さく「タップで切替」を添える(アイコンだけだと何のボタンか読めない)
  el.innerHTML = deep
    ? '<b>🌊 沖へ投げる</b><span>タップで港ぎわ</span>'
    : '<b>⚓ 港ぎわへ</b><span>タップで沖へ</span>';
}

// ---- 島の地図(店の「島の見取り図」)----
//
// **歩きながら見える絵**にしてある。文字で「右前・歩いて約5秒」と並べて
// いたころは、読んでも頭の中で方角に直す必要があり、しかもパネルを開くと
// 時間が止まっていた ── それでは使い道がない、というのが作り直した理由。
//
// 出すかどうかはこの端末に覚える(邪魔なときはしまえる)。
let mapOn = lsGet('walkMap') !== 'off';
let mapRaf = null;
const MAP_SIZE = 92;

function mapVisible() {
  return screen === 'walk' && !!walk && mapOn && owns(progress, 'islandMap');
}

function syncWalkMap() {
  const el = document.getElementById('walk-map');
  if (!el) return;
  const on = mapVisible();
  el.classList.toggle('on', on);
  if (on) {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (el.width !== MAP_SIZE * dpr) {
      el.width = MAP_SIZE * dpr;
      el.height = MAP_SIZE * dpr;
    }
    if (!mapRaf) mapRaf = requestAnimationFrame(drawWalkMap);
  } else if (mapRaf) {
    cancelAnimationFrame(mapRaf);
    mapRaf = null;
  }
}

// 地図を描き直す。**動くのは自分の印だけ**なので 15コマ/秒で足りる
// (島の形も目印も変わらない)。
let mapLast = 0;
function drawWalkMap(now = 0) {
  mapRaf = mapVisible() ? requestAnimationFrame(drawWalkMap) : null;
  if (!mapRaf || now - mapLast < 66) return;
  mapLast = now;
  const el = document.getElementById('walk-map');
  const ctx = el?.getContext('2d');
  const w = walk?.walker;
  if (!ctx || !w) return;
  drawMinimap(ctx, state, {
    size: MAP_SIZE,
    dpr: Math.min(3, window.devicePixelRatio || 1),
    at: { x: w.pos.x, z: w.pos.z, facing: w.facing },
  });
}

function toggleWalkMap() {
  mapOn = !mapOn;
  lsSet('walkMap', mapOn ? 'on' : 'off');
  syncWalkMap();
  renderBag();
  sfx.play('ui');
  walkNote(mapOn ? '🗺 地図を出した' : '🗺 地図をしまった');
}

// 店の中。屋台の前でだけ開く(店番のひとこと + 売り物)
//
// **どの棚を見ているか・どの品を開いているかは、ここが覚える。**
// 描き直すのは買うたびなので、描く側が覚えると棚が毎回先頭に戻る。
let shopView = { shelf: 'tool', open: null };
function renderShop() {
  const el = document.getElementById('walk-shop-body');
  if (el) el.innerHTML = storeHtml(progress, shopView);
}

// 持ち物。島のどこでも開ける ── 見取り図も砂時計も、店の前まで戻らないと
// 使えないのでは意味がない。何も持っていない人にはボタンごと出さない。
// **どの棚を見ているか・どの品を開いているかは、ここが覚える**(店と同じ)。
// 描き直すのは品を使うたびなので、描く側が覚えると毎回先頭に戻る。
let bagView = { shelf: 'tool', open: null };
function renderBag() {
  const el = document.getElementById('walk-bag-body');
  if (!el) return;
  el.innerHTML = bagHtml(progress, {
    mapOn, skyTime, hat: wornHat(progress),
    shelf: bagView.shelf, open: bagView.open,
  });
}

// ---- 島の飾り ----
//
// **置けるかどうかは、いま立っている場所で決まる。** 持ち物を開いた時点で
// 判定して、置けないなら理由をボタンの上に出す(押してから断られるより、
// 押す前に分かるほうがいい)。
//
// 持ち物から押すと、すぐ置かずに**下見**に入る(aim)。半透明の見本が
// 目の前に出て、歩けばついてくる。遠さ・横・向きをボタンで刻んでから置く
// ── 一点しか選べなかったのを直したもの(minigame/place.js)。
let aim = null;          // { id, away, side, turn } 下見の途中。置く/やめるで消える

function walkerAt() {
  if (!walk) return null;
  const w = walk.walker;
  return { x: w.pos.x, z: w.pos.z, facing: w.facing };
}

// いま見本が出ている場所。下見をしていなければ、今までと同じ「少し前」
function decorSpot() {
  const at = walkerAt();
  if (!at) return null;
  return aim ? aimSpot(aim, at) : placeSpot(at);
}

function whyCannotPlaceHere() {
  if (!walk || !state) return '島を歩いている間だけ置けます';
  const at = decorSpot();
  return whyCannotPlace(state, at, placedDecor(progress, state.mode));
}

// 下見のあいだ、毎コマ見本を動かす(歩くとついてくる)。
// **置ける/置けないを色で出す** ── 文字だけだと、どこを直せばいいのか
// 分からない。
function updateAim() {
  const bar = document.getElementById('walk-aim');
  bar?.classList.toggle('on', !!aim && !!walk);
  if (!aim || !walk) return;
  const spot = decorSpot();
  const why = whyCannotPlaceHere();
  walk.moveGhost(spot, !why);
  const note = document.getElementById('walk-aim-why');
  if (note) note.textContent = why ?? '';
  bar?.classList.toggle('bad', !!why);
  const put = bar?.querySelector('[data-act="decor-put"]');
  if (put) put.disabled = !!why;
  // **柄も見本に当てる。** ここで作り直さないと、柄を送っても色が変わらない
  walk.setGhost(aim.id, aim.look ?? 0);
  // 柄の名前(柄が1つしかない品では、行ごと隠す)
  const row = bar?.querySelector('.aim-look');
  const many = canLook(aim);
  row?.classList.toggle('off', !many);
  const tag = document.getElementById('walk-aim-look');
  if (tag) {
    tag.textContent = many
      ? `${lookName(aim.id, aim.look)}(${(aim.look ?? 0) + 1}/${lookCount(aim.id)})`
      : '';
  }
  // 帯の端まで来たボタンは押せなくする。**前後も横も同じ扱い** ──
  // 押しても何も動かないボタンが残っていると、効かないのか端なのか分からない
  for (const [act, on] of [
    ['decor-near:-1', canNudge(aim, -1)], ['decor-near:1', canNudge(aim, 1)],
    ['decor-side:-1', canSide(aim, -1)], ['decor-side:1', canSide(aim, 1)],
  ]) {
    const b = bar?.querySelector(`[data-act="${act}"]`);
    if (b) b.disabled = !on;
  }
}

// 下見をやめる(置いても、やめても通る)
function endAim() {
  aim = null;
  walk?.clearGhost();
  updateAim();
}

// 置いてあるもの一式(自分のぶん + 散策部屋の相手のぶん)を島へ流し込む
function syncDecor() {
  if (!walk || !state) return;
  const mine = placedDecor(progress, state.mode);
  walk.setDecor([...mine, ...peerDecor()], state);
  applyNightGlow();   // 灯籠が増減したら夜の明るさも変わる
}

// 相手の置いたもの。名簿(seats)に乗ってくる
function peerDecor() {
  const seats = online.kind === 'walk' ? (online.lobby?.seats ?? []) : [];
  const me = net?.seat ?? null;
  const out = [];
  for (const s of seats) {
    if (!s || s.seat === me) continue;
    for (const d of s.decor ?? []) out.push(d);
  }
  return out;
}

// 飾りのそばに来た/離れた
function onDecorNear(hit) {
  updateDecorButton();
  if (hit) {
    const item = DECOR_BY_ID[hit.id];
    walkNote(`${item?.icon ?? ''} ${item?.name ?? '飾り'} ── 🪄 を押すとしまえる`);
  }
}

function updateDecorButton() {
  const el = document.getElementById('walk-take');
  el?.classList.toggle('on', !!walk?.atDecor && !walk?.isFishing);
}

function syncBagButton() {
  const el = document.getElementById('walk-bag-btn');
  if (el) el.style.display = ITEMS.some((i) => owns(progress, i.id)) ? '' : 'none';
}

// 店のボタン。屋台のそばに立っている間だけ出す(釣る・射ると同じ場所)
function updateStoreButton() {
  document.getElementById('walk-store')?.classList.toggle('on', !!walk?.atShop && !walk?.isFishing);
}

// 掲示板のボタン。板の前に立っている間だけ出す
function updateBoardButton() {
  document.getElementById('walk-board')?.classList.toggle('on', !!walk?.atBoard && !walk?.isFishing);
}

// 今日の依頼。掲示板の前でだけ開く(quests.js が中身、progress が進み具合)
function renderQuests() {
  const el = document.getElementById('walk-quests-body');
  if (!el) return;
  // 相場は**持っている道具で釣れる魚だけ**出す(market.js)。深場の竿を
  // 持っていない人に「シーラカンスが高値」と言っても行きようがない。
  // 「いま沖へ投げているか」ではなく「開けるか」で見る ── 掲示板は
  // これから何を狙うかを決める場所なので、今この瞬間の投げ先ではない。
  const gates = { deep: owns(progress, 'deepRod'), night: owns(progress, 'lantern') };
  // ぬしは港の種類が決まっているので、**いまの島にある港だけ**渡す
  // (島は歩くたびに作り直される。無い港のぬしを勧めても行きようがない)
  const ports = walk?.spots?.map((s) => s.type) ?? null;
  el.innerHTML = questsHtml(questBoard(progress), {
    here: walk?.mode ?? settings.mode,
    market: marketBoard(Date.now(), gates, ports),
  });
}

let walkQuestsOpen = false;
function setWalkQuests(on) {
  if (!walk) return;
  if (on) endAim();   // パネルを開くと島が止まる。下見は続けられない
  walkQuestsOpen = !!on;
  const el = document.getElementById('walk-quests');
  if (walkQuestsOpen) renderQuests();
  el?.classList.toggle('on', walkQuestsOpen);
  if (walkQuestsOpen) { setWalkEmotes(false); setWalkLooks(false); setWalkGuide(false); setWalkBook(false); }
  walk.setPaused(walkQuestsOpen);
  if (walkQuestsOpen) walkStickHide();
}

let shopHintShown = false;   // 店の場所を教えるのは、ひと遊びにつき1回だけ
let walkShopOpen = false;
function setWalkShop(on) {
  if (!walk) return;
  if (on) endAim();   // パネルを開くと島が止まる。下見は続けられない
  walkShopOpen = !!on;
  const el = document.getElementById('walk-shop');
  if (walkShopOpen) renderShop();
  el?.classList.toggle('on', walkShopOpen);
  if (walkShopOpen) { setWalkEmotes(false); setWalkLooks(false); setWalkGuide(false); setWalkBook(false); }
  walk.setPaused(walkShopOpen);
  if (walkShopOpen) walkStickHide();
}

let walkBagOpen = false;
function setWalkBag(on) {
  if (!walk) return;
  if (on) endAim();   // パネルを開くと島が止まる。下見は続けられない
  walkBagOpen = !!on;
  const el = document.getElementById('walk-bag');
  if (walkBagOpen) renderBag();
  el?.classList.toggle('on', walkBagOpen);
  if (walkBagOpen) { setWalkEmotes(false); setWalkLooks(false); setWalkGuide(false); setWalkBook(false); }
  walk.setPaused(walkBagOpen);
  if (walkBagOpen) walkStickHide();
}

function setWalkBook(on) {
  if (!walk) return;
  if (on) endAim();   // パネルを開くと島が止まる。下見は続けられない
  walkBookOpen = !!on;
  const el = document.getElementById('walk-book');
  if (walkBookOpen) {
    document.getElementById('walk-book-body').innerHTML = fishbookHtml(progress, { walk: true });
  }
  el?.classList.toggle('on', walkBookOpen);
  if (walkBookOpen) { setWalkEmotes(false); setWalkLooks(false); setWalkGuide(false); setWalkShop(false); }
  walk.setPaused(walkBookOpen);
  // 移動スティックが出たままにならないように
  if (walkBookOpen) walkStickHide();
}

// あそびかた。図鑑と同じ扱い(開いている間は時間を止める)。
//
// **この島の集まりのぶんだけを出す。** 歩いている最中に読むものなので、
// 4つ全部を並べると目当てのところまでスクロールすることになる
// (全部並べたものは、タイトルの説明書の「🎪集まり」タブにある)。
// 大富豪だけは、いま入っているルールに印をつけて出す ── ゲームマスターが
// 何を入れたのかは、卓に着く前に読めないと意味がない。
let walkGuideOpen = false;
function setWalkGuide(on) {
  if (!walk) return;
  if (on) endAim();   // パネルを開くと島が止まる。下見は続けられない
  walkGuideOpen = !!on;
  const el = document.getElementById('walk-guide');
  if (walkGuideOpen) {
    setHTML(document.getElementById('walk-guide-body'),
      meetGuideHtml(walk.meet?.id, { rules: contest?.rules ?? null }));
  }
  el?.classList.toggle('on', walkGuideOpen);
  if (walkGuideOpen) { setWalkEmotes(false); setWalkLooks(false); setWalkBook(false); }
  walk.setPaused(walkGuideOpen);
  if (walkGuideOpen) walkStickHide();
}

// 集まりの表が届いた。**オンラインでも手元でも、ここ1本を通す。**
// 分けて書いていたころ、ひとりのときだけ「円卓に座る」「竜を出す」が
// 抜けていた ── 表(contest)は届いているので、順位も手札も出るのに、
// 島の上では誰も座っていない、という気づきにくい壊れかたをする。
function applyContest(c) {
  contest = c;
  // 釣り大会に出ているあいだは、店で買ったものを閉じる(fish.js の fishGates)。
  // 大会は港の昼に固定 ── 払った人だけが大きい魚を申告できる形にしない。
  walk?.setContestFishing(
    c?.kind === 'fishing' && c.phase === 'running' && (c.entries ?? []).includes(mySeat()),
  );
  applySkyTime();
  applyNightGlow();
  updateCastButton();
  // 竜の居場所は進行が決めている。走っている間だけ出す
  walk?.setDragon(c?.phase === 'running' && c.dragon ? c.dragon : null);
  noteContestResult(c);
  syncRaidContest(c);
  syncTable(c);
  syncLogRoll(c);
  renderContest();
  renderDfgRules();
  // 集まりが始まる/終わるとその遊びの曲へ切り替わる(次の和音から)
  syncMusic();
}

// ---- 丸太乗り ----
//
// 丸太は**種から作る**(logroll.js)ので、届くのは種と浮かべた場所だけ。
// 回っている秒数は「制限時間 − 残り」から出す ── 端末の時計を突き合わせ
// なくてよいし、途中から見に来た人も同じところから丸太が回る。
let rollRound = null;   // 丸太に乗せた回(同じ回で二度乗せない)
let rollOut = false;    // この回はもう落ちた

function syncLogRoll(c) {
  if (!walk || c?.kind !== 'logroll') {
    if (walk?.onLogs) walk.clearLogRoll();
    rollRound = null;
    return;
  }
  const running = c.phase === 'running' && !!c.seed && !!c.anchor;
  if (!running) {
    if (walk.onLogs) walk.clearLogRoll();
    rollRound = null;
    return;
  }
  walk.setLogRoll({ seed: c.seed, anchor: c.anchor, elapsed: c.total - c.remain });
  // その回に乗るのは1度だけ。**乗り直させない** ── 表は毎秒届くので、
  // 毎回乗せると丸太の上でずっと瞬間移動することになる。
  if (rollRound === c.round) return;
  rollRound = c.round;
  rollOut = false;
  const seat = mySeat();
  const players = (c.entries ?? []).slice().sort((a, b) => a - b);
  const i = players.indexOf(seat);
  if (i < 0) return;                 // 見ているだけの人は乗せない
  walk.standOnLogs(i, players.length, c.shore);
  walkNote('🪵 丸太が回りだす!');
}

// 海に落ちた。**落ちたことは自分で申告する**(釣り・蛮族と同じ)。
// 時刻はサーバーが打つので、生き残った時間を水増しすることはできない。
function noteLogFall() {
  if (contest?.kind !== 'logroll' || contest.phase !== 'running') return;
  if (rollOut || rollRound !== contest.round) return;
  if (!(contest.entries ?? []).includes(mySeat())) return;
  rollOut = true;
  meetSend('fell');
  walkNote('🌊 落ちた!');
}

// ひとりで歩くときの集まりを回す。
//
// サーバーの walk tick(room-do.js)と同じ間隔で進めて、同じものを配る。
// **自分の位置も毎回渡す** ── 竜はそれを見て追いかけてくる。
function startLocalMeet() {
  stopLocalTimer();
  if (!localMeet) return;
  syncLocalMeet();
  localTimer = setInterval(() => {
    if (!localMeet || !walk) return;
    localMeet.setMyPos(walk.walker.pos.x, walk.walker.pos.z);
    localMeet.tick();
    syncLocalMeet();
  }, LOCAL_TICK_MS);
}

// 時計だけ止める(器はそのまま)
function stopLocalTimer() {
  clearInterval(localTimer);
  localTimer = null;
}

// 島を出た。器ごと片付ける
function stopLocalMeet() {
  stopLocalTimer();
  localMeet = null;
  localRosterKey = '';
}

// 手元の器が配る中身を、サーバーから届いたときと同じところへ流し込む
let localRosterKey = '';
function syncLocalMeet() {
  if (!localMeet) return;
  // CPU の体。散策部屋から届く walkers と同じ形なので、そのまま渡せる
  walk?.putWalkers(localMeet.walkers());
  // 名簿は**変わったときだけ**渡す。中身は CPU の人数を変えたときしか
  // 変わらないので、毎 tick 作り直しても意味がない
  const roster = localMeet.roster();
  const key = roster.map((r) => `${r.seat}:${r.name}:${r.look}`).join(',');
  if (key !== localRosterKey) {
    localRosterKey = key;
    walk?.setWalkerNames(roster);
  }
  applyContest(localMeet.view());
}

// ---- 釣り大会 ----
//
// 進行(締め切り・順位)はサーバーが持つ(src/minigame/meet/fishing-contest.js)。
// ここは「配られた表を描く」と「受付を押す」だけ。自分で残り時間を
// 数え始めると、端末ごとに違う残り時間が出て揉める。
let contest = null;     // サーバーから届いた view(ひとりなら手元の器の view)
// ひとりで歩くときの集まり。サーバーの代わりに手元で同じエンジンを回す
// (src/minigame/meet/local.js)。オンラインの部屋にいる間は null。
let localMeet = null;
let localTimer = null;
let atDesk = false;     // 受付のそばに立っているか
let meetRound = null;   // 実績を数え終わった回(結果は毎秒届くので1回だけ見る)
let meetUnlocked = [];  // その回で解除した実績(結果のパネルに出す)
let meetCoins = 0;      // その回で稼いだ銀貨(同上)

// 自分の席。オンラインはサーバーが割り当てたもの、ひとりで歩くときは席0
// (local.js の SOLO_SEAT)。**片方だけの道を作らない** ── 順位表も円卓の
// 席決めも「自分の席番号」で書いてあるので、ここが揃えばあとは同じ。
function mySeat() { return localMeet ? SOLO_SEAT : (net?.seat ?? null); }

// 集まりへの操作。**送り先は1か所にまとめる** ── オンラインならサーバーへ、
// ひとりなら手元の器へ。呼ぶ側が「いまどっちか」を気にすると、片方だけ
// 直したときに静かに効かなくなる。
function meetSend(what, extra) {
  if (localMeet) {
    const res = localMeet.command(what, extra ?? {});
    if (res?.error) walkNote(`⚠ ${res.error}`);
    else syncLocalMeet();
    return res;
  }
  return net?.contest(what, extra);
}

// 席の中身。人は部屋の名簿から、CPU は集まりが配る名簿から引く
// ── CPU は部屋の席ではないので、部屋の名簿には載らない。
function seatRow(seat) {
  if (localMeet) {
    const mine = localMeet.roster().find((x) => x.seat === seat);
    if (mine) return mine;
  }
  return contest?.cpus?.find((x) => x.seat === seat)
    ?? online.lobby?.seats?.find((x) => x.seat === seat)
    ?? null;
}
function seatName(seat) {
  return seatRow(seat)?.name ?? `席${seat + 1}`;
}
function seatIcon(seat) {
  return speciesById(seatRow(seat)?.look).icon;
}
// CPU の席には印を付ける。誰が人で誰が CPU かは、見て分からないと困る
function seatTag(seat) {
  return seatRow(seat)?.cpu ? '<span class="cpu-tag">CPU</span>' : '';
}
const mmss = (ms) => {
  const t = Math.ceil(ms / 1000);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

// 結果が出たら通算に足して、優勝なら実績を解除する。
//
// 「結果」は25秒のあいだ毎秒配られるので、回(round)ごとに1度だけ見る。
// 数えるのは自分が出ていた回だけ ── 途中から入って結果だけ見た人は数えない。
function noteContestResult(c) {
  if (!c || c.phase !== 'result') return;
  if (c.round === meetRound) return;
  meetRound = c.round;
  meetUnlocked = [];
  meetCoins = 0;
  const { entered, won, score, place } = contestOutcome(c, mySeat());
  if (!entered) return; // 見ていただけ
  const r = addContestResult(progress, {
    // 同じ回を二重に数えないための鍵。オンラインは合言葉、ひとりは卓の目印
    kind: c.kind, won, score, key: `${net?.code ?? `solo${localMeet?.id ?? ''}`}#${c.round}`,
    // 大富豪は順位で払う(score は実績用で、1位以外は 0 のため)
    place, players: c.rank?.length ?? 0,
  });
  progress = r.progress;
  saveProgress(progress);
  meetUnlocked = r.unlocked;
  meetCoins = r.coins;
  if (r.unlocked.length) sfx.play('win');
  // 大会の結果の札は別に出るので、そこに重ねず少し待ってから帯で出す
  noteQuestsDone(r.quests, r.questCoins, 1600);
}

// 竜の巣まで登った。2度目からは何も起きない(noteSeen が見ている)。
function noteNestVisit() {
  const r = noteSeen(progress, 'nest');
  if (!r.unlocked.length && r.progress === progress) {
    // もう行っている。それでも寄ったことは伝える(何も起きないと不安になる)
    walkNote('🐉 竜は眠っている');
    return;
  }
  progress = r.progress;
  saveProgress(progress);
  if (r.unlocked.length) {
    sfx.play('win');
    const a = achievementById(r.unlocked[0]);
    walkNote(`🎉 実績を解除: ${a?.icon ?? ''} ${a?.name ?? ''}`);
  } else if (r.coins) {
    walkNote(`🐉 竜は眠っている ${COIN_ICON} +${r.coins}`);
  } else {
    walkNote('🐉 竜は眠っている');
  }
}

// 竜がどっちから来ているか。
//
// 歩きのカメラは見下ろしが強くて手前しか映らない ── 実測で、竜が3タイル
// 離れると画面の外(または上の HUD の裏)に出てしまう。**追われているのに
// 見えない**のは鬼ごっことして成立しないので、向きと距離を文字で知らせる。
//
// 矢印は「画面の上が前」。カメラの向きから引くので、振り向けば矢印も回る。
const ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
function dragonArrow(d) {
  if (!walk || !d) return '';
  const me = walk.walker.pos;
  const dist = Math.hypot(d.x - me.x, d.z - me.z);
  // カメラの向きを 0 とした角度。画面の上が前になる
  const rel = Math.atan2(d.x - me.x, d.z - me.z) - walk.camYaw;
  const i = ((Math.round(rel / (Math.PI / 4)) % 8) + 8) % 8;
  return `${ARROWS[i]} ${dist.toFixed(1)}`;
}

// いま入っているルールの名前を並べる(受付に出す1行)
function dfgRuleNames(rules) {
  const now = rules ?? defaultRules();
  const on = DFG_RULES.filter((r) => now[r.id]).map((r) => r.name);
  return on.length ? `入れるルール: ${on.join(' ・ ')}` : '入れるルール: なし(いちばん素の大富豪)';
}

// 誰も記録を残さずに終わった回の言い方。遊びごとに違う
const MEET_EMPTY = {
  fishing: 'だれも釣れませんでした',
  dragonhunt: 'だれも出ませんでした',
  raid: 'だれも撃てませんでした',
  daifugo: 'だれも打ちませんでした',
};

// 順位表に出す記録。遊びごとに単位が違う(釣りは cm、竜は生き残った時間)
function meetScore(c, r) {
  if (c.kind === 'daifugo') {
    const why = r.why === 'foul' ? '<small>(反則)</small>'
      : r.why === 'miyakoochi' ? '<small>(都落ち)</small>'
      : r.why === 'left' ? '<small>(退席)</small>' : '';
    return `<b>${TITLE_JP[r.title] ?? ''}${why}</b>`;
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
  const c = contest;
  // 円卓に着いている間は #dfg-top が同じことを出しているので、細いバーは出さない
  const on = !!c && (c.phase === 'running' || c.phase === 'result') && !walk?.isSeated;
  el.classList.toggle('on', on);
  if (!on) { el.classList.remove('hurry'); return; }
  const me = c.rank.find((r) => r.seat === mySeat());
  if (c.phase === 'result') {
    // 同率優勝がありうる。並び順の1行目だけを出すと、片方が消える
    const tops = c.rank.filter((r) => r.place === 1);
    setHTML(el, tops.length === 0
      ? '🏆 記録なし'
      : tops.length === 1
      ? `🏆 ${seatIcon(tops[0].seat)} ${seatName(tops[0].seat)} ${meetScore(c, tops[0])}`
      : `🏆 ${tops.map((r) => seatIcon(r.seat)).join('')} 同率1位 ${meetScore(c, tops[0])}`);
    el.classList.remove('hurry');
    return;
  }
  el.classList.toggle('hurry', c.kind !== 'daifugo' && c.remain <= 30000);
  const alive = c.rank.filter((r) => r.alive).length;
  const mine = c.kind === 'dragonhunt'
    ? (me?.alive
      ? ` 🐉 <b>${dragonArrow(c.dragon)}</b> のこり${alive}人`
      : ' 💀 つかまった')
    : c.kind === 'daifugo'
      ? (me ? ` 🃏 のこり ${c.table?.counts?.[mySeat()] ?? '-'}枚` : ' 観戦中')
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
function cpuSeg(c) {
  // 島に居る人の数。ひとりで歩いているときは名簿が無いので自分の1人
  const people = localMeet
    ? 1
    : (online.lobby?.seats ?? []).filter((x) => x.occupied).length || 1;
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
  const c = contest ?? { phase: 'idle', entries: [], rank: [], total: 180000, minPlayers: 2 };
  const seat = mySeat();
  // 受付の無い島(meets.js に無いもの)ではそもそも何も出さない
  const meet = walk?.meet ?? null;
  // 受付から離れたら閉じる。ただし結果だけは、その場に居なくても見せたい。
  // 円卓に着いている間は、卓の UI(#dfg)が同じ場所を使うので出さない
  // ── 出すと「開催中です」の札が手札の上に重なる。
  const show = !!meet && seat != null && !walk?.isSeated
    && (atDesk || c.phase === 'result');
  el.classList.toggle('on', show);
  if (!show) { setHTML(el, ''); return; }

  if (c.phase === 'result') {
    const rows = c.rank.length
      // メダルは並び順ではなく順位で出す。同率なら 🥇 が2つ並ぶ
      ? c.rank.map((r) => `<div class="${r.seat === seat ? 'me' : ''}">
          <span>${['🥇', '🥈', '🥉'][r.place - 1] ?? `${r.place}.`} ${seatIcon(r.seat)} ${seatName(r.seat)}${seatTag(r.seat)}</span>
          ${meetScore(c, r)}</div>`).join('')
      : `<div>${MEET_EMPTY[c.kind] ?? MEET_EMPTY.fishing}</div>`;
    // 新しく取った実績。ここで出さないと、戦績画面を開くまで気づけない
    const got = meetUnlocked.map(achievementById).filter(Boolean)
      .map((a) => `<div class="meet-ach">🎉 実績を解除しました
        <b>${a.icon} ${a.name}</b><small>称号「${a.title}」</small></div>`).join('');
    // 稼ぎ。実績と違って毎回出るので、控えめな1行にする
    const paid = meetCoins
      ? `<div class="meet-coin">${COIN_ICON} <b>+${meetCoins}</b> 島の銀貨</div>` : '';
    // **その場でもう一度エントリーできるようにする。** 結果を見せている
    // 25秒を待たないと次が始められないと、続けて遊ぶのが妙に重い
    // (器の enter は結果の最中でも次の回の受付を開いてくれる)。
    const again = atDesk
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
    ? c.entries.map((x) => `<span>${seatIcon(x)} ${seatName(x)}${seatTag(x)}</span>`).join('')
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

function renderContest() {
  renderMeetBar();
  renderContestPanel();
  renderDaifugo();
}

// ---- 大富豪 ----
//
// 進行はサーバーが持つ(src/minigame/meet/daifugo-table.js)。ここは配られた中身を
// 描いて、選んだ札を送るだけ。**「出せるか」は手元でも見る** ── 配られた
// 中身に判定の材料が全部入っているので(daifugo.js の viewFor)、出せない
// 札を沈めて見せられる。通るかどうかを決めるのは、あくまでサーバー。
let dfgSel = [];          // いま選んでいる札
let dfgHandKey = '';      // 手札が変わったときだけ組み直すための目印
let dfgRulesOpen = false;
let dfgSeated = false;    // 円卓に座らせたか

const dfgTable = () => (contest?.kind === 'daifugo' ? contest.table : null);

// 卓の音。**届いた中身の差分から鳴らす。** 自分の操作だけで鳴らすと、
// 相手が出したときに何も起きず、画面が黙って書き換わるだけになる。
let dfgPrev = null;
let dfgFieldKey = '';
let dfgLog = null;        // 前に見た記録の窓(しぐさの差分に使う)
let dfgLogGame = 0;
function dfgSounds(t, seat) {
  const before = dfgPrev;
  const now = t
    ? {
      turn: t.turn, out: t.out.length, field: t.field?.cards.join(',') ?? '',
      game: t.game, rev: !!t.revolution, iOut: t.out.includes(seat),
    }
    : null;
  dfgPrev = now;
  if (!now || !before || before.game !== now.game) return;   // 配り直しは鳴らさない
  if (before.field !== now.field) sfx.play(now.field ? 'card' : 'ui');
  // 上がり。**自分が上がったときだけ別の音**にする ── 同じ音だと、
  // 相手が上がったのか自分が上がったのか、画面を見るまで分からない
  if (now.out > before.out) sfx.play(now.iOut ? 'win' : 'gain');
  // 革命はひっくり返る合図。ほかの音と混ざらない、重い音を当てる
  if (now.rev !== before.rev) sfx.play('barbarian');
  if (now.turn === seat && before.turn !== seat) sfx.play('turn');
}

// 1枚の札。赤いマークは赤で、ジョーカーだけ別の顔にする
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
function dfgCheck(t) {
  if (!t || !dfgSel.length) return { ok: false, why: '' };
  const play = classify(dfgSel, t.rules);
  if (!play) return { ok: false, why: 'その組み合わせでは出せません' };
  if (!beatsField(t, play, dfgSel)) return { ok: false, why: '場より強くありません' };
  if (!fitsShibari(t, play)) {
    return { ok: false, why: `しばり中(${t.shibari.map((x) => DFG_SUITS[x]).join('')})` };
  }
  // 反則負けになる手は止めない(公式どおり出せる)。代わりに必ず警告を出す
  const foul = t.hand.length === dfgSel.length ? forbiddenFinish(t, play, dfgSel) : null;
  return { ok: true, why: foul ? `⚠ ${foul}` : '' };
}

// 卓の 3D の見た目を、届いた表に合わせる。
//
// **通信には何も足していない。** 誰の番か(turn)も、考える時間の残り
// (turnRemain)も、もともと全員に配られている ── 各自の画面が同じ表を
// 見て同じ演出を出すので、席ごとにずれない。
function dfgScene(t, seat) {
  if (!walk) return;
  const who = t.awaiting ? t.awaiting.player : t.turn;
  const idx = who == null ? null : t.players.indexOf(who);
  const remain = (contest.turnRemain ?? 0) / DFG_AUTO_MS;
  walk.setTableTurn(idx < 0 ? null : idx, who === seat, remain, who);
  walk.setTableHands(t.counts);
  // 出す/パス/上がり のしぐさ。**届いた記録の差分から出す** ──
  // 自分の操作だけで出すと、相手が打ったときに誰も動かない。
  // 配り直し(game が変わる)をまたいで差分を取らない。
  if (dfgLogGame !== t.game) { dfgLogGame = t.game; dfgLog = null; }
  const acts = actsFrom(newLogEntries(dfgLog, t.log));
  dfgLog = t.log;
  if (acts.length) walk.setTableActs(acts);
}

function renderDaifugo() {
  const el = document.getElementById('dfg');
  if (!el) return;
  const t = dfgTable();
  const seat = mySeat();
  const on = !!t && contest.phase === 'running' && seat != null && t.players.includes(seat);
  el.classList.toggle('on', on);
  document.getElementById('walk-hud')?.classList.toggle('sitting', on);
  if (!on) {
    dfgSel = []; dfgHandKey = ''; dfgPrev = null; dfgFieldKey = '';
    dfgLog = null; dfgLogGame = 0;
    return;
  }

  dfgSounds(t, seat);
  // 卓の上にも同じ札を並べる。**変わったときだけ**組み直す
  // (毎フレーム作り直すと、板と絵を毎回作っては捨てることになる)
  const fieldKey = t.field?.cards.join(',') ?? '';
  if (fieldKey !== dfgFieldKey) {
    dfgFieldKey = fieldKey;
    walk?.setTableField(t.field?.cards ?? []);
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

function renderDfgTop(t, seat, mine) {
  const flags = [];
  if (t.revolution) flags.push('<span class="flag">革命</span>');
  if (t.jback) flags.push('<span class="flag">Jバック</span>');
  if (t.shibari) flags.push(`<span class="flag">しばり ${t.shibari.map((x) => DFG_SUITS[x]).join('')}</span>`);
  const who = t.awaiting ? t.awaiting.player : t.turn;
  const turn = who === seat
    ? '<span class="me">あなたの番</span>'
    : `<span class="turn">${seatName(who)} の番</span>`;
  const left = Math.ceil((contest.turnRemain ?? 0) / 1000);
  const clock = mine && left > 0 && left <= 20
    ? `<span class="clock hurry">${left}</span>`
    : '';
  setHTML(document.getElementById('dfg-top'),
    `<span>${t.game}回戦</span>${turn}${clock}${flags.join('')}`);
}

function renderDfgField(t) {
  const el = document.getElementById('dfg-field');
  const html = t.field
    ? t.field.cards.map((c) => dfgCard(c)).join('')
    : '<span class="empty">場が流れています ── 好きな札から</span>';
  setHTML(el, html);
}

function renderDfgSeats(t, seat) {
  const html = t.players.map((p) => {
    const down = t.demoted.find((d) => d.player === p);
    const done = t.out.includes(p);
    const cls = down ? 'gone' : done ? 'done' : (p === t.turn ? 'now' : '');
    const title = t.titles?.[p] ? `<small>${TITLE_JP[t.titles[p]]}</small>` : '';
    const tail = down ? '✖' : done ? `${t.out.indexOf(p) + 1}位` : `${t.counts[p]}枚`;
    const mark = t.passed[p] && !done && !down ? ' パス' : '';
    return `<span class="${cls}">${seatIcon(p)}${p === seat ? 'あなた' : seatName(p)}`
      + `${title} ${tail}${mark}</span>`;
  }).join('');
  setHTML(document.getElementById('dfg-seats'), html);
}

// 手札。**中身が変わったときだけ組み直す。** 選ぶたびに作り直すと、
// 指が離れる前に節点が入れ替わってタップが消える(src/render/dom.js)。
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
      .map((c) => dfgCard(c, live && !live.has(c) ? 'dead' : ''))
      .join('');
  }
  // 選んでいる印だけは、作り直さずに付け替える
  for (const node of el.children) {
    const id = Number(node.dataset.act.split(':')[1]);
    node.classList.toggle('sel', dfgSel.includes(id));
  }
}

// 誰かが札を選んでいる間の説明。**選んでいない人にも出す** ──
// カード交換は自分の手が勝手に減る場面なので、黙って止まっていると
// 「固まった」ようにしか見えない。
function dfgWaitNote(t, seat) {
  const a = t.awaiting;
  if (!a) return '';
  const who = seatName(a.player);
  if (a.type === 'exchange') {
    if (a.player === seat) {
      return `${seatName(a.to)} から強い札 ${a.count}枚 が届きました。返す ${a.count}枚 を選んでください`;
    }
    if (a.to === seat) return `あなたの強い札 ${a.count}枚 が ${who} へ渡りました`;
    return `${who} が返す札を選んでいます`;
  }
  if (a.type === 'give') {
    if (a.player === seat) return `${seatName(a.to)} へ渡す ${a.count}枚 を選んでください`;
    if (a.to === seat) return `${who} から ${a.count}枚 届きます`;
    return `${who} が渡す札を選んでいます`;
  }
  if (a.player === seat) return `捨てる ${a.count}枚 を選んでください`;
  return `${who} が捨てる札を選んでいます`;
}

function renderDfgAct(t, seat, mine, waiting) {
  const el = document.getElementById('dfg-act');
  const note = document.getElementById('dfg-note');
  if (waiting) {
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
  const now = contest?.rules ?? defaultRules();
  const rows = DFG_RULES.map((r) => `<button class="dfg-rule ${now[r.id] ? 'on' : ''}" data-act="dfg-rule:${r.id}">
    <span class="box">${now[r.id] ? '✓' : ''}</span>
    <span><b>${r.name}</b><small>${r.desc}</small></span>
  </button>`).join('');
  setHTML(el, `<h4>🃏 入れるルールを決める</h4>${rows}
    <div class="row end"><button class="primary" data-act="dfg-rules-close">とじる</button></div>`);
}

// 卓が立った/畳まれたのに合わせて、円卓の席へ座らせる。
// 席の並びは全員が同じ式で決めるので、各自が自分を座らせれば
// 相手の画面にも同じ場所に座って見える(minigame/ground.js の tableSeats)。
function syncTable(c) {
  if (!walk || c?.kind !== 'daifugo') return;
  const seat = mySeat();
  const t = c.table;
  const sit = c.phase === 'running' && !!t && seat != null && t.players.includes(seat);
  if (sit === dfgSeated) return;
  dfgSeated = sit;
  if (!sit) {
    walk.standUp();
    setDfgRules(false);
    setWalkExitLabel(false);
    return;
  }
  walk.sitAtTable(t.players.indexOf(seat), t.players.length);
  setTableExitLabel(true);
  sfx.play('ui');
}

// エモート。上のバーのボタンで開いて、選ぶと1つ出して閉じる。
let walkEmoteOpen = false;
function setWalkEmotes(on) {
  const el = document.getElementById('walk-emotes');
  if (!el) return;
  walkEmoteOpen = !!on && !!walk && !walk.isFishing;
  if (walkEmoteOpen && !el.childElementCount) {
    // 中身は一覧から作る。ここに文言を書くと emote.js とずれる
    el.innerHTML = EMOTES.map((e) =>
      `<button type="button" data-act="walk-emote-do:${e.id}">`
      + `<b>${e.icon}</b>${e.label}</button>`).join('');
  }
  if (walkEmoteOpen) setWalkLooks(false);
  el.classList.toggle('on', walkEmoteOpen);
  document.querySelector('[data-act="walk-emote"]')?.classList.toggle('on', walkEmoteOpen);
}

// すがた選び。**ひとりで歩くときにも選べるようにする**ため、部屋のロビーだけで
// なく歩いている画面から開けるようにした(ロビーは散策部屋にしか無い)。
// 中身は SPECIES から作る ── ここに名前を書くと species.js とずれる。
let walkLookOpen = false;
function setWalkLooks(on) {
  const el = document.getElementById('walk-looks');
  if (!el) return;
  walkLookOpen = !!on && !!walk && !walk.isFishing;
  if (walkLookOpen) {
    setWalkEmotes(false);
    // 選んだものに印が付くので、開くたびに作り直す
    el.innerHTML = SPECIES.map((sp) =>
      `<button type="button" class="${sp.id === myLook ? 'sel' : ''}" `
      + `data-act="walk-look-do:${sp.id}"><b>${sp.icon}</b>${sp.label}</button>`).join('');
  }
  el.classList.toggle('on', walkLookOpen);
  document.querySelector('[data-act="walk-look"]')?.classList.toggle('on', walkLookOpen);
}

// 釣りをやめて歩きに戻る(「もどる」ではなく、竿だけしまう)
function fishQuit() {
  if (!walk?.isFishing) return false;
  walk.stopFishing();
  fishPhase = null;
  resetFishHud();
  if (walk.spot) setFishButton('ready');
  return true;
}

// 沈みきる手前で画面を水の色で覆い、岸へ戻ったらゆっくり明ける。
// 沈んでいる間は演出に合わせて毎フレーム値を入れるので transition は切る。
function setDiveVeil(v) {
  const el = document.getElementById('walk-dive');
  if (!el) return;
  el.classList.toggle('sinking', v > 0);
  el.style.opacity = String(v);
}

// 足音の記録(E2E 用)。ふだんは null で、何も溜めない
let stepLog = null;
let walkNoteTimer = null;
// 操作の説明を出す帯。**場所名とは別の枠**(#walk-note)。
//
// もとは場所名(#walk-where)に上書きしていたが、あそこは
//   - 狭い画面ではボタンに押されて幅が 0 になる(「…」しか見えない)
//   - 400ms ごとに updateWalkHud が場所名で上書きする
// ので、書いた説明はほとんど誰にも読まれていなかった。
// 読む時間(2.8秒)は、ひと呼吸おいて目を上げても間に合う長さ。
const NOTE_MS = 2800;
function walkNote(text) {
  const el = document.getElementById('walk-note');
  if (!el) return;
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(walkNoteTimer);
  walkNoteTimer = setTimeout(() => el.classList.remove('on'), NOTE_MS);
}

const TERRAIN_JP = {
  forest: '🌲 森', pasture: '🐑 牧草地', field: '🌾 畑', hill: '🧱 丘',
  mountain: '⛰ 山', desert: '🏜 砂漠', gold: '💰 金鉱', lake: '💧 湖', sea: '🌊 海',
};

function updateWalkHud() {
  const el = document.getElementById('walk-where');
  if (!el || !walk || !state) return;
  const at = walk.standingOn(state);
  el.textContent = at
    ? `${TERRAIN_JP[at.terrain] ?? at.terrain}${at.token ? ` の ${at.token}` : ''}`
    : '';
}

// 戦績と実績の画面。保存されているのは端末のローカルだけ。
// 戦績画面の見た目の状態(state ではないので ui とは別に持つ)
let recordsView = { tab: 'stats', selected: null, confirmingClear: false };

// 前回どのタブを描いたか。タブが変わったときだけ巻き位置を頭に戻す。
let recordsDrawnTab = null;

function renderRecordsPanel() {
  const panel = document.getElementById('records-panel');
  if (!panel || screen !== 'records') return;

  // innerHTML で丸ごと作り直すので、そのままだと中の巻き位置が失われる。
  // 下のほうのバッジを押すたびに先頭へ戻ってしまい、押した本人が
  // どこを見ていたか分からなくなる。同じタブに留まる間は持ち越す。
  const before = panel.querySelector('.panel-scroll');
  const keep = before && recordsDrawnTab === recordsView.tab ? before.scrollTop : 0;

  panel.innerHTML = recordsHtml(progress, recordsView);
  recordsDrawnTab = recordsView.tab;

  const after = panel.querySelector('.panel-scroll');
  if (!after) return;
  after.scrollTop = keep; // 行き過ぎはブラウザが丸めてくれる

  // 巻き位置を戻すだけでは足りない。バッジを選ぶと詳細のぶんだけ
  // 一覧の枠が縮むので、それまで下端に見えていたバッジが隠れる。
  // **押したバッジが隠れたときだけ**、必要な分そっと動かす。
  const sel = after.querySelector('.badge-a.sel');
  if (!sel) return;
  const box = after.getBoundingClientRect();
  const b = sel.getBoundingClientRect();
  const MARGIN = 6;
  if (b.bottom > box.bottom) after.scrollTop += b.bottom - box.bottom + MARGIN;
  else if (b.top < box.top) after.scrollTop -= box.top - b.top + MARGIN;
}

// モバイル判定: レイアウトを body.mobile で切り替える。
// **高さも見る。** 幅だけで見ていたので、端末を横にすると 844px 幅に
// なってこの条件から外れ、スマホなのに机上向けの配置に切り替わっていた
// (縦に詰まった画面に、縦長前提の配置が入って収まらなくなる)。
const mobileQuery = window.matchMedia('(max-width: 820px), (max-height: 560px)');
function updateMobileClass() {
  document.body.classList.toggle('mobile', mobileQuery.matches);
}
mobileQuery.addEventListener('change', () => {
  updateMobileClass();
  if (state) refresh();
});
updateMobileClass();

function isMobile() {
  return document.body.classList.contains('mobile');
}

function freshUi() {
  return {
    mode: 'idle',
    pending: null, // { vertexId } | { edgeId } | { hexId }
    pendingVertex: null, // 初期配置で選んだ開拓地
    setupPiece: 'road', // 初期配置で開拓地と一緒に置く駒(航海者たちは船も選べる)
    pendingEdges: [], // 街道建設カード・外交官の移設
    pendingPieces: [], // 街道建設で辺ごとに置く駒('road' | 'ship')
    roadPiece: 'road', // 街道建設で次に置く駒(航海者たちだけ切り替えられる)
    pendingHexes: [], // 発明家(数字トークン交換)
    pendingVertices: [], // 鍛冶屋(昇格させる騎士)
    sentAwaiting: null, // オンライン: サーバーへ応答を送った割り込み(返信待ち)
    knightFrom: null, // 騎士の移動元
    progIndex: null, // 使用中の進歩カード
    dialog: null,
    toast: null,
    highlights: {},
    selected: null,
    expandedPlayer: null, // モバイルのプレイヤーチップ展開
    unlocked: [], // 直前の対戦で新しく解除した実績(勝敗ダイアログで出す)
  };
}

function newGame() {
  const seedInput = String(settings.seed ?? '').trim();
  const seed = seedInput ? Number(seedInput) >>> 0 : (Date.now() % 0x7fffffff) || 1;
  settings.seed = String(seed);
  clearTimeout(cpuTimer);
  state = createGame({
    seed,
    playerCount: Number(settings.cpuCount) + 1,
    humanIndex: HUMAN,
    mode: settings.mode,
    difficulty: settings.difficulty,
    diceMode: settings.diceMode,
  });
  ui = freshUi();
  lastTurnKey = null; // 新しい対戦なので、1手目の合図から出し直す
  track('game-start', settings.mode);
  refresh();
  scheduleCpu();
}

// ---- UI 状態と GameState の同期 ----

// 判断そのものは src/ui-sync.js に置いてある(DOM を触らないので試験できる)。
// ここは、その判断にモジュールの状態を渡すだけ。
function syncUi() {
  syncUiCore(state, ui, HUMAN, recordFinishedGame);
}
// ---- 戦績と実績 ----

// 終局は syncUi から毎フレーム通るので、1対戦につき1回だけ記録する。
// 「どの対戦を記録したか」を state そのもので覚える(新しい対戦なら別物になる)。
let recordedState = null;

function recordFinishedGame() {
  if (recordedState === state) return;
  recordedState = state;
  if (!demoRunning) track(isOnline() ? 'game-end-online' : 'game-end-cpu', state.mode);
  // オンライン対戦は席の入れ替わりや観戦があるので、まずは CPU 戦だけ数える
  if (isOnline()) return;
  const result = resultOf(state, HUMAN);
  const { progress: next, unlocked } = addResult(progress, result, { marks: result.marks });
  progress = next;
  saveProgress(progress);
  ui.unlocked = unlocked; // 勝敗ダイアログで「新しく解除した実績」を出す
}

function computeHighlights() {
  const m = ui.mode;
  if (m === 'setup-settlement') {
    return { vertices: legalSetupVertices(state, HUMAN) };
  }
  if (m === 'setup-road' && ui.pendingVertex) {
    return { edges: legalSetupEdges(state, ui.pendingVertex, ui.setupPiece) };
  }
  if (m === 'build-road' || m === 'fish-road') return { edges: legalRoadEdges(state, HUMAN) };
  if (m === 'build-ship') return { edges: legalShipEdges(state, HUMAN) };
  if (m === 'move-ship') return { edges: movableShips(state, HUMAN) };
  if (m === 'move-ship-to' && ui.shipFrom) {
    // 動かす船をいったん外した状態で置ける辺
    const without = { ...state, ships: { ...state.ships } };
    delete without.ships[ui.shipFrom];
    return { edges: legalShipEdges(without, HUMAN).filter((e) => e !== ui.shipFrom) };
  }
  if (m === 'build-settlement') return { vertices: legalSettlementVertices(state, HUMAN) };
  if (m === 'build-city') return { vertices: legalCityVertices(state, HUMAN) };
  if (m === 'move-robber') return { hexes: legalRobberHexes(state) };
  if (m === 'play-road-building') return { edges: roadBuildingHighlights() };
  // ---- 都市と騎士 ----
  if (m === 'build-knight') {
    return {
      vertices: boardVertexIds(state.board).filter(
        (v) => validateAction(state, { type: 'BUILD_KNIGHT', player: HUMAN, vertexId: v }) === null,
      ),
    };
  }
  if (m === 'build-wall') {
    return {
      vertices: Object.keys(state.buildings).filter(
        (v) => validateAction(state, { type: 'BUILD_WALL', player: HUMAN, vertexId: v }) === null,
      ),
    };
  }
  if (m === 'move-knight' && ui.knightFrom) {
    return {
      vertices: boardVertexIds(state.board).filter(
        (v) =>
          validateAction(state, {
            type: 'MOVE_KNIGHT', player: HUMAN,
            fromVertexId: ui.knightFrom, toVertexId: v,
          }) === null,
      ),
    };
  }
  if (m === 'raze-city') return { vertices: razableCities(state, HUMAN) };
  if (m === 'build-tower') {
    return {
      vertices: Object.keys(state.buildings).filter(
        (v) => validateAction(state, { type: 'BUILD_TOWER', player: HUMAN, vertexId: v }) === null,
      ),
    };
  }

  // ---- 進歩カード(対象を validate 総当たりでハイライト)----
  const progAct = (params) =>
    ({ type: 'PLAY_PROGRESS_CARD', player: HUMAN, index: ui.progIndex, params });
  if (m === 'prog-hex') {
    return {
      hexes: state.board.hexIds.filter((h) => validateAction(state, progAct({ hexId: h })) === null),
    };
  }
  if (m === 'prog-vertex') {
    return {
      vertices: boardVertexIds(state.board).filter(
        (v) => validateAction(state, progAct({ vertexId: v })) === null,
      ),
    };
  }
  if (m === 'prog-edge') {
    return {
      edges: Object.keys(state.roads).filter(
        (e) => validateAction(state, progAct({ edgeId: e })) === null,
      ),
    };
  }
  if (m === 'prog-hex2') {
    if (ui.pendingHexes.length === 0) {
      return {
        hexes: state.board.hexIds.filter((h) => {
          const t = state.board.hexes[h].token;
          return t && ![2, 6, 8, 12].includes(t);
        }),
      };
    }
    return {
      hexes: state.board.hexIds.filter(
        (h) => validateAction(state, progAct({ a: ui.pendingHexes[0], b: h })) === null,
      ),
    };
  }
  if (m === 'knight-displace') return { vertices: state.awaiting?.context?.spots ?? [] };
  if (m === 'desert-pick') return { vertices: deserterKnights(state, HUMAN) };
  if (m === 'desert-place') return { vertices: deserterSpots(state, HUMAN) };
  if (m === 'prog-moveroad') {
    // 1本目は自分の開いた道、2本目はその道を外した状態で置ける辺
    return {
      edges: ui.pendingEdges.length === 0
        ? diplomatMovable(state, HUMAN)
        : diplomatDestinations(state, HUMAN, ui.pendingEdges[0]),
    };
  }
  if (m === 'prog-knights') {
    // 選択済みのぶんを当てはめてから、まだ昇格できる騎士を出す
    return {
      vertices: Object.keys(state.knights).filter(
        (v) => !ui.pendingVertices.includes(v)
          && validateAction(state, progAct({ vertices: [...ui.pendingVertices, v] })) === null,
      ),
    };
  }
  if (m === 'prog-roads') return { edges: roadBuildingHighlights() };
  return {};
}

// 街道建設で今タップできる辺。すでに選んだぶんを置いた前提で、
// いま選んでいる駒('road' か 'ship')の候補だけを光らせる。
function roadBuildingHighlights() {
  const placed = roadBuildingPicks();
  const piece = state.mode === 'sea' ? ui.roadPiece : 'road';
  return roadBuildingSpots(state, HUMAN, placed)
    .filter((s) => s.piece === piece)
    .map((s) => s.edgeId);
}

// 選択中の駒を [{ edgeId, piece }] で返す
function roadBuildingPicks() {
  return ui.pendingEdges.map((edgeId, i) => ({
    edgeId,
    piece: ui.pendingPieces[i] ?? pieceForEdge(state, edgeId),
  }));
}

// 街道建設で置かなければならない本数(公式は2。置ける場所がなければ減る)
function roadBuildingNeed() {
  return roadBuildingCount(state, HUMAN);
}

// ハイライト表示中はパルスアニメーションのため毎フレーム再描画する
let animId = null;

function hasPulse() {
  const h = ui.highlights;
  return (
    !!(h && (h.vertices?.length || h.edges?.length || h.hexes?.length)) || !!ui.selected
  );
}

function renderBoard(time = performance.now()) {
  if (canvas.clientWidth === 0 || canvas.clientHeight === 0) return; // 非表示中は描かない
  resizeCanvas();
  view = drawBoard(ctx, canvas.clientWidth, canvas.clientHeight, state, ui, time);
}

function animLoop(time) {
  renderBoard(time);
  animId = hasPulse() ? requestAnimationFrame(animLoop) : null;
}

// 3D レンダラーは必要になったときに読み込む。
// 読み込み失敗・ハング(8秒)時は 2D にフォールバックして操作不能を防ぐ。
let renderer3dLoading = null;

async function ensureRenderer3d() {
  if (renderer3d || renderer3dFailed) return renderer3d;
  if (renderer3dLoading) return renderer3dLoading;
  renderer3dLoading = (async () => {
    try {
      const mod = await Promise.race([
        import('./render3d/board3d.js'),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('3D読み込みタイムアウト')), 8000),
        ),
      ]);
      renderer3d = new mod.Board3D(board3dWrap);
      attach3dInput();
      applySkyTime();   // 砂時計で時刻を選んでいれば、盤の空にも効かせる
      applyNightGlow();
      applyGear();      // 3D は作り直されるので、柄も入れ直す
    } catch (e) {
      console.error('3D初期化に失敗:', e);
      renderer3dFailed = true;
      viewMode = '2d';
      settings.view = '2d';
    } finally {
      renderer3dLoading = null;
      if (ui) refresh();
    }
    return renderer3d;
  })();
  return renderer3dLoading;
}

function applyViewMode() {
  const want3d = viewMode === '3d' && !renderer3dFailed;
  const is3d = want3d && renderer3d;
  // 3D読み込み待ちの間も2D盤面は出さない(2D→3Dのちらつき防止)
  canvas.style.display = want3d ? 'none' : 'block';
  board3dWrap.style.display = is3d ? 'block' : 'none';
  if (is3d) {
    requestAnimationFrame(() => board3dWrap.classList.add('on')); // フェードイン
    renderer3d.onResize();
  } else {
    board3dWrap.classList.remove('on');
  }
  document.getElementById('view-reset').style.display = is3d ? 'block' : 'none';
}

// ---- インタラクティブミュージック ----
//
// **いま何を鳴らすかの判断は、この2つに閉じる。** 場面の切り替えを
// あちこちに書くと、増やしたときに必ずどこかが古くなる。

// 上がりへの近さ。**公開されている点だけで作る** ── 隠し勝利点まで見ると、
// 手札を見ていない人にも音で漏れてしまう(computePoints の既定は公開分のみ)。
// 「自分が近い」ではなく「いちばん進んでいる人が近い」で見る。
function racePoints() {
  if (walk || screen !== 'game' || !state?.players) return null;
  try {
    return {
      goal: pointsToWin(state),
      best: Math.max(...state.players.map((_, i) => vpOf(state, i))),
    };
  } catch {
    return null;
  }
}

// いまの状況に合う場面。名前は score.js の SCENES と meets.js の id に揃える
function musicScene() {
  if (walk) {
    // ミニゲームが走っている間だけ、その遊びの曲になる
    if (contest?.phase === 'running' && contest.kind) return contest.kind;
    return 'walk';
  }
  if (screen !== 'game') return 'title';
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

function refresh() {
  syncMusic();
  syncUi();
  setPlayerTitle(currentTitle(progress));
  if (screen !== 'game') {
    // タイトル/選択画面中はダイアログ・入力モードを持ち込まない
    ui.dialog = null;
    ui.mode = 'idle';
    ui.pending = null;
    ui.highlights = {};
  }
  renderSelectPanel();
  renderWalkSetupPanel();
  renderRulesPanel();
  renderOnlinePanel();
  renderRecordsPanel();
  renderGearPanel();
  renderDemosPanel();
  // タイトル画面の読み込み状態表示
  const note = document.getElementById('load-note');
  if (note) {
    if (viewMode === '3d' && !renderer3d && !renderer3dFailed) {
      note.textContent = '島を読み込んでいます…';
      note.classList.add('pulse');
    } else if (renderer3dFailed) {
      note.textContent = '3Dを読み込めなかったため2D表示で動作します(設定で再試行できます)';
      note.classList.remove('pulse');
    } else {
      note.textContent = '';
      note.classList.remove('pulse');
    }
  }
  ui.highlights = screen === 'game' ? computeHighlights() : {};
  ui.selected = ui.pending ?? (ui.pendingVertex ? { vertexId: ui.pendingVertex } : null);
  applyViewMode();
  if (viewMode === '3d' && renderer3d) {
    if (animId != null) {
      cancelAnimationFrame(animId);
      animId = null;
    }
    renderer3d.update(state, ui);
  } else {
    renderBoard();
    if (hasPulse()) {
      if (animId == null) animId = requestAnimationFrame(animLoop);
    } else if (animId != null) {
      cancelAnimationFrame(animId);
      animId = null;
    }
  }
  renderHUD(state, ui);
  maybeTurnFx();
}

// ---- 手番の合図 ----
//
// 「気づいたら自分の番だった」を無くすための演出。
// 手番が移るたびに、誰の番かを画面の真ん中に大きく出す。

// いま手を打つ人。初期配置は awaiting が順番を持っているのでそちらを見る。
function onTheClock(s) {
  if (!s || (s.phase !== 'main' && s.phase !== 'setup')) return null;
  if (s.phase === 'setup') return s.awaiting?.players[0] ?? null;
  return s.currentPlayer;
}

// 「同じ手番」を表す鍵。割り込み(捨て札・盗賊)では変わらないので連打しない。
function turnKey(s) {
  const pid = onTheClock(s);
  if (pid == null) return null;
  return s.phase === 'setup' ? `setup:${s.setup.index}` : `main:${s.turn}:${pid}`;
}

let lastTurnKey = null;

function maybeTurnFx() {
  // あそびかた画面などへ寄り道しているあいだは光らせない。
  // 鍵は覚えたままにして、戻ってきただけで同じ手番を告げ直さないようにする。
  if (screen !== 'game') {
    document.body.classList.remove('myturn');
    return;
  }
  const key = turnKey(state);
  if (key == null) { // 決着後・対戦前
    lastTurnKey = null;
    document.body.classList.remove('myturn');
    return;
  }
  const pid = onTheClock(state);
  document.body.classList.toggle('myturn', pid === HUMAN);
  if (key === lastTurnKey) return;
  lastTurnKey = key;
  // デモ再生中は出さない(台本の字幕が進行を説明しているので、被ると読みにくい)
  if (demoRunning) return;
  showTurnFx(pid);
}

function showTurnFx(pid) {
  const p = state.players[pid];
  if (!p) return;
  const fxEl = document.getElementById('fx');
  fxEl.querySelector('.turnfx')?.remove(); // 早送り気味に進んだときは前の合図を捨てる
  const mine = pid === HUMAN;
  const myTitle = currentTitle(progress);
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
        }${state.phase === 'setup' ? '初期配置' : `${state.turn + 1}ターン目`}</small>
      </span>
    </span>`;
  fxEl.appendChild(div);
  const life = mine ? 2000 : 1100;
  setTimeout(() => div.classList.add('out'), life);
  setTimeout(() => div.remove(), life + 420);
}

// 資源獲得のフローティング表示(ロール後)
function showGainFx(before) {
  const fxEl = document.getElementById('fx');
  const topBase = isMobile() ? Math.round(window.innerHeight * 0.24) : 34;
  let row = 0;
  for (const p of state.players) {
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
const PIP_FX = {
  1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8],
};
const EV_FX = { ship: '⛵', trade: '🧵', politics: '🪙', science: '📜' };

function showDiceRollFx(dice, eventDie) {
  const fxEl = document.getElementById('fx');
  fxEl.querySelector('.rollfx')?.remove(); // 連続ロールは前の演出を破棄
  const wrap = document.createElement('div');
  wrap.className = 'rollfx';
  const pips = (n) =>
    Array.from({ length: 9 }, (_, i) => `<i class="${PIP_FX[n].includes(i) ? 'on' : ''}"></i>`).join('');
  const cak = state.mode === 'cak';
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
    if (evEl) evEl.textContent = EV_FX[eventDie];
    wrap.classList.add('land');
  }, 620);
  setTimeout(() => wrap.classList.add('out'), 1750);
  setTimeout(() => wrap.remove(), 2100);
}

// ロール後の演出: 3Dは物理ダイス、2DはDOMダイス
function rollFx() {
  if (!state.dice) return;
  if (viewMode === '3d' && renderer3d) {
    renderer3d.rollDice(state.dice, state.mode === 'cak' ? state.eventDie : null);
  } else {
    showDiceRollFx(state.dice, state.mode === 'cak' ? state.eventDie : null);
  }
}

const tradeItems = (obj) =>
  Object.entries(obj)
    .map(([r, n]) => `${RES_ICON[r] ?? COM_ICON[r]}×${n}`)
    .join(' ');

function tradeBanner(cls, html, life = 2100) {
  const fxEl = document.getElementById('fx');
  const div = document.createElement('div');
  div.className = cls;
  div.innerHTML = html;
  fxEl.appendChild(div);
  setTimeout(() => div.classList.add('out'), life);
  setTimeout(() => div.remove(), life + 500);
}

// 交易成立の目立つバナー(誰が何を渡し何を得たか)
function showTradeFx(aName, bName, give, receive) {
  tradeBanner('tradefx', `
    <div class="tf-title">🤝 交易成立!</div>
    <div class="tf-line"><b>${aName}</b><span class="tf-items">${tradeItems(give)}</span><span class="tf-arrow">➜</span><b>${bName}</b></div>
    <div class="tf-line"><b>${aName}</b><span class="tf-arrow">⬅</span><span class="tf-items">${tradeItems(receive)}</span><b>${bName}</b></div>`);
}

// 不成立のバナー。提案しっぱなしで結果が分からないままにしない。
function showTradeDenyFx(line, give, receive) {
  tradeBanner('tradefx deny', `
    <div class="tf-title">🚫 交易は不成立</div>
    <div class="tf-line">${line}</div>
    <div class="tf-line"><span class="tf-items">${tradeItems(give)}</span><span class="tf-arrow">⇄</span><span class="tf-items">${tradeItems(receive)}</span></div>`);
}

// 一斉提案の決着でバナーを出す(人間・CPU どちらの取引でも、成立・不成立とも)。
// 返事が全員ぶん揃った最後の RESPOND_TRADE か、複数応諾後の CHOOSE_TRADE が決着点。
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
      showTradeFx(state.players[from].name, state.players[accepted[0]].name, give, receive);
    }
    // 2人以上応じたときは相手を選ぶダイアログが開くので、まだバナーは出さない
    return;
  }
  if (action.type === 'CHOOSE_TRADE' && prevAwaiting?.type === 'tradeChoose') {
    const { from, give, receive } = prevAwaiting.context;
    if (action.partner == null) {
      showTradeDenyFx(`<b>${state.players[from].name}</b>が取りやめました`, give, receive);
    } else {
      showTradeFx(state.players[from].name, state.players[action.partner].name, give, receive);
    }
  }
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// 発展カード(基本モード)の使用開始: 盤面から選ぶものは選択モードへ
function startDevPlay(type) {
  if (type === 'knight') {
    doAction({ type: 'PLAY_DEV_CARD', player: HUMAN, card: 'knight' });
    return;
  }
  if (type === 'roadBuilding') {
    // 置ける場所があるかだけ先に確かめる(なければ理由を出して札を減らさない)
    if (roadBuildingNeed() === 0) {
      ui.toast = state.mode === 'sea'
        ? '道も船も置ける場所がありません'
        : '道を置ける場所がありません';
      refresh();
      return;
    }
    ui.mode = 'play-road-building';
    ui.pendingEdges = [];
    ui.pendingPieces = [];
    ui.roadPiece = 'road';
    refresh();
    return;
  }
  if (type === 'yearOfPlenty') ui.dialog = { type: 'yop', picks: [] };
  else if (type === 'monopoly') ui.dialog = { type: 'monopoly' };
  refresh();
}

// 進歩カードの使用開始: パラメータ種別に応じて盤面選択モードかダイアログへ
function startProgressPlay(index) {
  const card = state.players[HUMAN].progressCards[index];
  if (!card) return;
  const def = PROGRESS_CARDS[card.id];
  const boardMode = {
    hex: 'prog-hex', vertex: 'prog-vertex', edge: 'prog-edge',
    hex2: 'prog-hex2', edges: 'prog-roads', knights: 'prog-knights',
  }[def.needsParams];
  if (boardMode) {
    ui.dialog = null;
    ui.mode = boardMode;
    ui.progIndex = index;
    ui.pending = null;
    ui.pendingHexes = [];
    ui.pendingEdges = [];
    ui.pendingPieces = [];
    ui.roadPiece = 'road';
    ui.pendingVertices = [];
    refresh();
  } else if (def.needsParams === 'commodity') {
    ui.dialog = { type: 'prog-commodity', index };
    refresh();
  } else if (def.needsParams === 'resource') {
    ui.dialog = { type: 'prog-resource', index };
    refresh();
  } else if (def.needsParams === 'cardKey') {
    ui.dialog = { type: 'prog-cardkey', index };
    refresh();
  } else if (def.needsParams === 'player') {
    ui.dialog = { type: 'prog-player', index };
    refresh();
  } else if (def.needsParams === 'diplomat') {
    ui.dialog = { type: 'diplomat', index };
    refresh();
  } else if (def.needsParams === 'dice') {
    ui.dialog = { type: 'prog-dice', index, red: null, yellow: null };
    refresh();
  } else {
    doAction({ type: 'PLAY_PROGRESS_CARD', player: HUMAN, index, params: null });
  }
}

// ---- アクション実行 ----

function doAction(action) {
  ui.toast = null;

  // オンライン対戦ではサーバーが権威。手を送り、返ってきた状態で描画する。
  if (isOnline()) {
    const err = validateAction(state, action); // 手元でも弾いて無駄な往復を減らす
    if (err) {
      ui.toast = err;
      refresh();
      return false;
    }
    if (!net.action(action)) {
      ui.toast = '接続が切れています。再接続を待っています…';
      refresh();
      return false;
    }
    // 割り込みへの応答を送ったことを覚えておく。返信が届くまで手元の state は
    // まだ同じ割り込みを指しているので、目印がないとダイアログを開き直してしまう。
    ui.sentAwaiting = state.awaiting;
    // 入力状態だけ畳んで、盤面の更新はサーバーからの state を待つ
    resetInputState();
    refresh();
    return true;
  }

  const prevState = state;
  try {
    state = dispatch(state, action);
  } catch (e) {
    ui.toast = e.message;
    refresh();
    return false;
  }
  playFx(action, prevState, state);
  resetInputState();
  refresh();
  scheduleCpu();
  return true;
}

// 手を出した後に入力途中の状態を畳む
function resetInputState() {
  ui.mode = 'idle';
  ui.pending = null;
  ui.pendingVertex = null;
  ui.pendingEdges = [];
  ui.pendingPieces = [];
  ui.roadPiece = 'road';
  ui.pendingHexes = [];
  ui.pendingVertices = [];
  ui.knightFrom = null;
  ui.progIndex = null;
  ui.dialog = null;
}

// ---- CPU 駆動(設計書 §7.5) ----

function actingCpu() {
  if (state.phase === 'ended') return null;
  if (state.awaiting) {
    return state.awaiting.players.find((p) => state.players[p].isCPU) ?? null;
  }
  const cur = state.currentPlayer;
  return state.players[cur].isCPU ? cur : null;
}

function scheduleCpu() {
  clearTimeout(cpuTimer);
  if (isOnline()) return; // オンラインでは CPU もサーバーが動かす
  if (screen !== 'game') return; // タイトル背景の盤面ではCPUを動かさない
  if (demoRunning) return; // あそびかたデモ中は台本だけが盤面を動かす
  const pid = actingCpu();
  if (pid == null) return;
  const delay = state.awaiting ? 300 : state.phase === 'setup' ? 450 : 550;
  cpuTimer = setTimeout(() => {
    const action = chooseAction(state, pid);
    if (!action) return;
    const prevState = state;
    try {
      state = dispatch(state, action);
      playFx(action, prevState, state);
    } catch (e) {
      // CPU の手が通らない場合は安全側でターン終了を試みる
      console.error('CPU action failed:', e.message, action);
      try {
        state = dispatch(state, { type: 'END_TURN', player: pid });
      } catch {
        return;
      }
    }
    refresh();
    scheduleCpu();
  }, delay);
}

// ---- 盤面クリック ----

// 盤面クリックの共通処理。pick(kind, candidates) → id | null
// (2D は最近傍探索、3D はレイキャストで実装が差し替わる)
//
// 何を選びかけるかの判断は src/board-click.js に置いてある
// (DOM を触らないので試験できる)。ここは state と ui を渡して描き直すだけ。
function boardClick(pick) {
  if (!state) return;
  applyBoardClick(state, ui, HUMAN, pick);
  refresh();
}

canvas.addEventListener('click', (e) => {
  if (!view) return;
  const rect = canvas.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  boardClick((kind, cands) => {
    if (kind === 'vertex') return pickVertex(view, px, py, cands);
    if (kind === 'edge') return pickEdge(view, px, py, cands);
    return pickHex(view, px, py, cands);
  });
});

// 3D: OrbitControls のドラッグとクリックを区別する
function attach3dInput() {
  const el = renderer3d.renderer.domElement;
  let downX = 0, downY = 0;
  el.addEventListener('pointerdown', (e) => {
    downX = e.clientX;
    downY = e.clientY;
  });
  el.addEventListener('click', (e) => {
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return; // ドラッグは無視
    boardClick((kind, cands) => renderer3d.pick(kind, e.clientX, e.clientY, cands));
  });
}

// ---- 確定/キャンセル ----

// どのアクションになるかの判断は src/ui-confirm.js に置いてある
// (DOM を触らないので試験できる)。ここは state と ui を渡すだけ。
function confirmPending() {
  const action = actionForPending(state, ui, HUMAN);
  if (action) doAction(action);
}

function cancelMode() {
  cancelPending(ui);
  refresh();
}

// ---- 島を歩く: 操作 ----
//
// 左半分をなぞると移動スティック、右半分をなぞると視点。
// 盤面のタップ判定とはぶつからない(歩行中は data-screen が 'walk' なので
// 対戦用のハンドラは state を見て何もしない)。

const walkTouch = { move: null, look: null };
const stickEl = () => document.getElementById('walk-stick');

function walkStickShow(x, y) {
  const el = stickEl();
  if (!el) return;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.classList.add('on');
  el.firstElementChild.style.transform = 'translate(0,0)';
}

function walkStickMove(dx, dy) {
  document.getElementById('walk-hud')?.classList.add('moved');
  const el = stickEl();
  const max = 44;
  const d = Math.hypot(dx, dy);
  const k = d > max ? max / d : 1;
  if (el) el.firstElementChild.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  // 画面の下方向が -y(前に進む)
  walk?.setStick((dx * k) / max, (-dy * k) / max);
}

function walkStickHide() {
  stickEl()?.classList.remove('on');
  walk?.setStick(0, 0);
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
const islandInputOff = () => demoRunning;

function walkPointerDown(e) {
  if (!walk || walkBookOpen || islandInputOff()) return;
  // ボタンの上で始まったなぞりは、移動にも視点にも使わない
  // (ジャンプや「もどる」を押しただけで視点が回ってしまう)
  if (e.target.closest('button')) return;
  // 画面に触れたら一覧は引っ込める(選ばずに動き出したとき、出しっぱなしにしない)
  if (walkEmoteOpen) setWalkEmotes(false);
  if (walkLookOpen) setWalkLooks(false);
  const left = e.clientX < window.innerWidth / 2;
  // **弓を構えている間は、左半分で狙う。** 撃つボタンは右下にあるので、
  // 狙いも右半分だと、狙っている指と撃つ指が同じ側で取り合いになる
  // (親指1本で「向けて、引いて、離す」ができない)。
  // 構えている間は歩けないので、移動に使っていた左半分がそのまま空く。
  if (walk.isAiming) {
    if (left && walkTouch.look == null) {
      walkTouch.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
    return;
  }
  // 釣っている間は動けない。視点だけは回せる
  if (left && walk.isFishing) return;
  if (left && walkTouch.move == null) {
    walkTouch.move = { id: e.pointerId, x: e.clientX, y: e.clientY };
    walkStickShow(e.clientX, e.clientY);
  } else if (!left && walkTouch.look == null) {
    walkTouch.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
}

function walkPointerMove(e) {
  if (islandInputOff()) return;
  if (!walk) return;
  const m = walkTouch.move;
  if (m && m.id === e.pointerId) {
    walkStickMove(e.clientX - m.x, e.clientY - m.y);
    return;
  }
  const l = walkTouch.look;
  if (l && l.id === e.pointerId) {
    walk.orbit(e.clientX - l.x, e.clientY - l.y);
    l.x = e.clientX;
    l.y = e.clientY;
  }
}

function walkPointerUp(e) {
  if (walkTouch.move?.id === e.pointerId) {
    walkTouch.move = null;
    walkStickHide();
  }
  if (walkTouch.look?.id === e.pointerId) walkTouch.look = null;
}

window.addEventListener('pointerdown', walkPointerDown);
window.addEventListener('pointermove', walkPointerMove);
window.addEventListener('pointerup', walkPointerUp);
window.addEventListener('pointercancel', walkPointerUp);

// ジャンプは押した瞬間に跳ぶ(click を待つと一拍遅れて跳んだ感じが出ない)
const jumpEl = () => document.getElementById('walk-jump');
jumpEl()?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (!walk || walkBookOpen) return;
  walk.jump();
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
  bowPress();
});
for (const ev of ['pointerup', 'pointercancel']) {
  window.addEventListener(ev, () => bowRelease());
}

const fishBtn = () => document.getElementById('walk-fish');
fishBtn()?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  fishBtn()?.classList.add('press');
  fishPress();
});
for (const ev of ['pointerup', 'pointercancel']) {
  window.addEventListener(ev, () => {
    fishBtn()?.classList.remove('press');
    fishRelease();
  });
}

window.addEventListener('keydown', (e) => {
  if (!walk || islandInputOff()) return;
  // Escape は手前のものから閉じる: 図鑑 → 竿 → 島
  if (e.code === 'Escape') {
    if (walkBookOpen) setWalkBook(false);
    else if (walk.isAiming) stopArchery();
    else if (!fishQuit()) exitWalk();
    return;
  }
  if (walkBookOpen) return;
  // スペースでページが送られないように(歩いている間だけ)
  if (e.code === 'Space') e.preventDefault();
  // 釣り場ではスペース/F が釣りの操作になる(押しっぱなしで巻く)
  if ((e.code === 'Space' || e.code === 'KeyF') && (walk.isFishing || walk.spot)) {
    if (!e.repeat) fishPress();
    return;
  }
  walk.setKey(e.code, true);
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' || e.code === 'KeyF') fishRelease();
  walk?.setKey(e.code, false);
});
// 立っている場所の表示は毎フレームだと重いので、間引いて更新する
setInterval(() => { if (walk) updateWalkHud(); }, 400);
// 引き絞りだけは細かく出す(離す頃合いが読めないと駆け引きにならない)
setInterval(() => {
  if (!walk?.isAiming) return;
  const k = walk.draw;
  const bar = document.getElementById('aim-draw');
  const fill = bar?.firstElementChild;
  if (fill) fill.style.width = `${Math.round(k * 100)}%`;
  bar?.classList.toggle('full', k >= 1);
  renderAimMarks();
}, 40);

// ---- HUD クリック(data-act 委譲) ----

document.addEventListener('click', (e) => {
  const target = e.target.closest('[data-act]');
  if (!target || target.disabled || !state) return;
  const [act, arg] = target.dataset.act.split(':');
  ui.toast = null;

  switch (act) {
    case 'new-game':
      // オンラインでは勝手に盤面を作り直せない(サーバーが権威)
      if (isOnline()) leaveNet(true);
      else newGame();
      return;

    // ---- 画面フロー ----
    case 'goto-select': setScreen('select'); return;
    case 'goto-gear': setScreen('gear'); return;
    case 'goto-demos': setScreen('demos'); return;
    case 'goto-title':
      if (isOnline()) leaveNet(true);
      else setScreen('title');
      return;
    case 'goto-rules':
      if (screen !== 'rules') rulesFrom = screen;
      if (arg) rulesTab = arg;
      setScreen('rules');
      return;
    case 'goto-walk':      // タイトルの 🚶 → まず島を選ぶ
      setScreen('walkset');
      return;
    // 島えらびの操作。walk- で始めると HUD のボタン(walk-look など)と
    // ぶつかるので、walkset- で分ける
    case 'walkset-mode':   // 歩く島を選んだ
      walkSetup.mode = arg;
      refresh();
      return;
    case 'walkset-look':   // 島えらびですがたを選んだ
      setMyLook(arg);
      refresh();
      return;
    case 'walkset-go':     // 選んだ島へ入る
      enterWalk();
      return;
    case 'dfg-card': {          // 手札を選ぶ/選び直す
      const id = Number(arg);
      dfgSel = dfgSel.includes(id) ? dfgSel.filter((c) => c !== id) : [...dfgSel, id];
      renderDaifugo();
      return;
    }
    case 'dfg-play':
      meetSend('play', { cards: [...dfgSel] });
      dfgSel = [];
      sfx.play('ui');
      return;
    case 'dfg-pass':
      meetSend('pass');
      dfgSel = [];
      return;
    case 'dfg-pick':
      meetSend('pick', { cards: [...dfgSel] });
      dfgSel = [];
      return;
    case 'dfg-rules': setDfgRules(true); return;
    case 'dfg-rules-close': setDfgRules(false); return;
    case 'dfg-rule': {         // ホストだけが押せる(サーバーも弾く)
      const now = { ...(contest?.rules ?? defaultRules()) };
      now[arg] = !now[arg];
      meetSend('rules', { rules: now });
      return;
    }
    case 'meet-cpu': meetSend('cpu', { n: Number(arg) }); return;
    case 'meet-enter': meetSend('enter'); return;
    case 'meet-leave': meetSend('leave'); return;
    case 'meet-start':
      meetSend('start');
      sfx.play('ui');
      return;
    case 'net-look':     // すがたを選んだ
      setMyLook(arg);
      net?.setLook(myLook, wornHat(progress));
      renderOnlinePanel();
      return;
    case 'walk-enter':   // 散策部屋から島へ
      enterWalk();
      return;
    case 'walk-emote': setWalkEmotes(!walkEmoteOpen); return;
    case 'walk-look': setWalkLooks(!walkLookOpen); return;
    case 'walk-look-do':   // 歩きながらすがたを替えた
      setMyLook(arg);
      walk?.setLook(myLook);
      net?.setLook(myLook, wornHat(progress));  // 散策部屋なら、他の人の画面も替わる
      setWalkLooks(false);
      sfx.play('ui');
      return;
    case 'walk-emote-do':
      walk?.playEmote(Number(arg));
      setWalkEmotes(false);
      return;
    case 'walk-exit':
      // 飾りの下見をしていたら、まずそれをやめる(押し間違いで島から出さない)
      if (aim) { endAim(); return; }
      // 図鑑やあそびかたを開いていたら、まずそれを閉じる
      if (walkBookOpen) { setWalkBook(false); return; }
      if (walkGuideOpen) { setWalkGuide(false); return; }
      // エモートやすがた選びを開いていたら、まずそれを閉じる
      if (walkEmoteOpen) { setWalkEmotes(false); return; }
      if (walkLookOpen) { setWalkLooks(false); return; }
      // 円卓に着いていたら、まず席を立つ(その回からは抜ける)
      if (walk?.isSeated) { meetSend('retire'); walk.standUp(); return; }
      // 弓を構えていたら、まず弓をおろす(押し間違いで島から出さない)
      if (walk?.isAiming) { stopArchery(); return; }
      // 釣っている途中なら、まず竿をしまう(押し間違いで島から出さない)
      if (!fishQuit()) exitWalk();
      return;
    case 'walk-shop': setWalkShop(true); return;
    case 'walk-shop-close': setWalkShop(false); return;
    // かぶりもの。**自分の島にも、散策部屋の相手の画面にも**すぐ反映する
    case 'wear-hat': {
      const id = arg === 'none' ? null : arg;
      progress = wearHat(progress, id);
      saveProgress(progress);
      const worn = wornHat(progress);
      walk?.setHat(worn);
      net?.setLook(myLook, worn);
      renderBag();
      sfx.play('ui');
      const item = ITEM_BY_ID[worn];
      walkNote(worn ? `${item?.icon ?? ''} ${item?.name ?? ''}をかぶった` : 'かぶりものをぬいだ');
      return;
    }
    // 盤まわり。**素直に選ぶだけ**にした。
    // 前は「使っているものをもう一度押すと既定に戻る」隠しトグルだったが、
    // 既定(いつもの盤など)をタイルとして並べたので戻り道が画面に出ている
    // ── 隠しトグルは残しておくと「選んだのに外れた」にしかならない。
    case 'use-gear': {
      const slot = slotOf(arg);
      if (!slot) return;
      progress = useGear(progress, slot, arg);
      saveProgress(progress);
      applyGear();
      renderBag();
      renderGearPanel();
      // コマの柄は盤を描き直さないと変わらない(2D は輪郭、3D はメッシュ)
      if (ui) refresh();
      sfx.play('ui');
      const g = gearOf(progress, slot);
      walkNote(`${g?.icon ?? ''} ${g?.name ?? ''}にした`);
      return;
    }
    // 持ち物から押したら、すぐ置かずに**下見**に入る。持ち物は閉じる
    // ── 開いたままだと島が止まって、歩いて位置を決められない。
    case 'decor-place': {
      if (stockOf(progress, arg) <= 0) { walkNote('もうありません'); return; }
      aim = newAim(arg);
      setWalkBag(false);
      walk?.setGhost(arg);
      updateAim();
      sfx.play('ui');
      walkNote(`${ITEM_BY_ID[arg]?.icon ?? ''} 置く場所を決めて「ここに置く」`);
      return;
    }
    // 下見のあいだの手。遠さ・横・向きを刻む
    case 'decor-near': aim = aimNudge(aim, Number(arg)); updateAim(); sfx.play('ui'); return;
    case 'decor-side': aim = aimSide(aim, Number(arg)); updateAim(); sfx.play('ui'); return;
    case 'decor-turn': aim = aimTurn(aim, Number(arg)); updateAim(); sfx.play('ui'); return;
    // 柄を送る。**買い直さなくてよい** ── 1つ買えば、その品の柄は全部置ける
    case 'decor-look': aim = aimLook(aim, Number(arg)); updateAim(); sfx.play('ui'); return;
    case 'decor-cancel': endAim(); sfx.play('ui'); return;
    // 決めた場所に置いて、島へ流し込む
    case 'decor-put': {
      if (!aim) return;
      const why = whyCannotPlaceHere();
      if (why) { walkNote(why); return; }
      const id = aim.id;
      // **柄は endAim の前に控える**(endAim が aim を捨てるので、
      // あとから読むと undefined になる)
      const kName = lookName(id, aim.look);
      const r = placeDecor(progress, state.mode, id, decorSpot());
      if (!r.ok) { walkNote(r.reason ?? '置けません'); return; }
      progress = r.progress;
      saveProgress(progress);
      endAim();
      syncDecor();
      net?.setDecor(placedDecor(progress, state.mode));
      renderBag();
      sfx.play('ui');
      walkNote(`${ITEM_BY_ID[id]?.icon ?? ''} ${ITEM_BY_ID[id]?.name ?? ''}`
        + `${kName ? `(${kName})` : ''}を置いた`);
      return;
    }
    // 目の前の飾りをしまう(手持ちへ戻す。捨てない)
    case 'decor-take': {
      const hit = walk?.atDecor;
      if (!hit) { walkNote('しまえるものがそばにありません'); return; }
      const mine = placedDecor(progress, state.mode);
      const i = mine.findIndex((d) => d.id === hit.id && d.x === hit.x && d.z === hit.z);
      if (i < 0) { walkNote('これは他の人が置いたものです'); return; }
      const r = takeDecor(progress, state.mode, i);
      if (!r.ok) { walkNote(r.reason ?? 'しまえません'); return; }
      progress = r.progress;
      saveProgress(progress);
      syncDecor();
      net?.setDecor(placedDecor(progress, state.mode));
      renderBag();
      sfx.play('ui');
      walkNote(`${ITEM_BY_ID[r.id]?.icon ?? ''} ${ITEM_BY_ID[r.id]?.name ?? ''}をしまった`);
      return;
    }
    case 'walk-quests': setWalkQuests(true); return;
    case 'walk-quests-close': setWalkQuests(false); return;
    case 'walk-bag': setWalkBag(true); return;
    // 持ち物の棚と、くわしい説明の開け閉め(店の shop-shelf / shop-more と同じ)
    case 'bag-shelf':
      bagView = { shelf: cleanBagShelf(progress, arg), open: null };
      renderBag();
      sfx.play('ui');
      return;
    case 'bag-more':
      bagView = { ...bagView, open: bagView.open === arg ? null : arg };
      renderBag();
      sfx.play('ui');
      return;
    case 'walk-bag-close': setWalkBag(false); return;
    // 棚を選ぶ。開いていた説明は閉じる(別の棚の品を開いたままにしない)
    case 'shop-shelf':
      shopView = { shelf: cleanShelf(arg), open: null };
      renderShop();
      sfx.play('ui');
      return;
    // くわしい説明の開け閉め。**開くのは1つだけ** ── 全部開けられると、
    // 棚で短くした意味が無くなる(もう一度押すと閉じる)
    case 'shop-more':
      shopView = { ...shopView, open: shopView.open === arg ? null : arg };
      renderShop();
      sfx.play('ui');
      return;
    case 'shop-buy': {
      const r = buyItem(progress, arg);
      if (!r.ok) { walkNote(r.reason ?? '買えません'); return; }
      progress = r.progress;
      saveProgress(progress);
      sfx.play('win');
      // 買ったものを即座に効かせる(次に投げるぶんから沖へ届く)
      applyOwned();
      // 買い切った品は1行に畳んで下へ送られる。開いたままにすると
      // 「開いている品」が畳んだ行と食い違う
      shopView = { ...shopView, open: null };
      renderShop();
      walkNote(`🏪 ${ITEM_BY_ID[arg]?.name ?? 'それ'}を手に入れた`);
      return;
    }
    case 'walk-sky-set': setSkyTime(arg); return;
    case 'walk-map-toggle': toggleWalkMap(); return;
    case 'walk-cast': {
      if (!walk?.canCastDeep) return;
      const deep = walk.toggleCastDeep();
      sfx.play('ui');
      updateCastButton();
      // **何が変わるのかを毎回言う。** 「沖」とだけ出しても、何が釣れる
      // ようになるのかが分からない(実際そう言われた)。
      walkNote(deep
        ? '🌊 沖へ遠投する ── 深場の魚だけが来る(港の魚は来ない)'
        : '⚓ 港ぎわへ投げる ── いつもの魚と、その港のぬしが来る');
      return;
    }
    case 'walk-book': setWalkBook(true); return;
    case 'walk-book-close': setWalkBook(false); return;
    case 'walk-guide': setWalkGuide(true); return;
    case 'walk-guide-close': setWalkGuide(false); return;
    case 'goto-records':
      ui.dialog = null; // 勝敗ダイアログから来ることがある
      // 実績を解除した直後なら、その実績を開いた状態で見せる
      recordsView = {
        tab: arg === 'ach' || ui.unlocked?.length ? 'ach' : 'stats',
        selected: ui.unlocked?.[0] ?? null,
        confirmingClear: false,
      };
      setScreen('records');
      return;
    case 'rec-tab':
      recordsView = { ...recordsView, tab: arg, confirmingClear: false };
      refresh();
      return;
    case 'ach-pick':
      // もう一度押したら閉じる
      recordsView = {
        ...recordsView,
        selected: recordsView.selected === arg ? null : arg,
      };
      refresh();
      return;
    case 'title-set':
      progress = setTitle(progress, arg === 'none' ? null : arg);
      saveProgress(progress);
      refresh();
      return;
    // 消したら戻せないので、2段階にする(ダイアログは対戦画面でしか出せない)
    case 'records-clear':
      recordsView = { ...recordsView, confirmingClear: true };
      refresh();
      return;
    case 'records-clear-cancel':
      recordsView = { ...recordsView, confirmingClear: false };
      refresh();
      return;
    case 'records-clear-do':
      clearProgress();
      progress = loadProgress();
      applyGear();   // 買った柄も消えるので、既定の見た目に戻す
      recordsView = { tab: 'stats', selected: null, confirmingClear: false };
      refresh();
      return;
    // ---- 管理者の隠し口(admin.js)----
    case 'admin-tap': adminTap(); return;
    case 'admin-close': setAdmin(false); adminDropAsk = false; return;
    case 'admin-coins':
      progress = adminCoins(progress);
      saveProgress(progress);
      afterAdmin(`${COIN_ICON} 銀貨を ${GRANT} 足した`);
      return;
    case 'admin-all':
      progress = adminGrantAll(progress);
      saveProgress(progress);
      afterAdmin('🛍 店の品を全部持った');
      return;
    // 手放すのは戻せないので、**2回押させる**(記録を消すと同じ作法)
    case 'admin-drop':
      if (!adminDropAsk) { adminDropAsk = true; renderAdmin(); return; }
      adminDropAsk = false;
      progress = adminDropAll(progress);
      saveProgress(progress);
      afterAdmin('↩️ 買った品を手放した');
      return;
    case 'demo': startDemo(arg, { rules: 'rules', demos: 'demos' }[screen] ?? 'title'); return;
    case 'reload-app': location.reload(); return;

    // ---- オンライン対戦 ----
    case 'goto-online':
      online.error = null;
      setScreen('online');
      renderOnlinePanel();
      return;
    case 'net-create':
    case 'net-create-walk': {
      const kind = act === 'net-create-walk' ? 'walk' : 'game';
      const name = document.getElementById('net-name')?.value.trim() || 'プレイヤー';
      online.busy = true;
      online.error = null;
      renderOnlinePanel();
      createRoom(kind)
        .then((code) => {
          online.busy = false;
          track(kind === 'walk' ? 'room-create-walk' : 'room-create-game');
          startNet(code, name, kind);
        })
        .catch((e) => {
          online.busy = false;
          // fetch の失敗はブラウザ既定の英語メッセージなので言い換える
          const why = /fetch|network|load failed/i.test(e.message)
            ? 'サーバーに接続できませんでした'
            : e.message;
          online.error = `${why}(接続先: ${serverBase()})`;
          renderOnlinePanel();
        });
      return;
    }
    case 'net-join': {
      const name = document.getElementById('net-name')?.value.trim() || 'プレイヤー';
      const code = (document.getElementById('net-code')?.value ?? '')
        .toUpperCase().replace(/[^A-Z]/g, '');
      if (code.length !== 4) {
        online.error = '合言葉は英字4文字です';
        renderOnlinePanel();
        return;
      }
      online.busy = false;
      track('room-join');
      startNet(code, name);
      return;
    }
    case 'net-server-save': {
      const url = document.getElementById('net-server')?.value.trim() ?? '';
      if (url) lsSet('server', url.replace(/\/$/, ''));
      else lsRemove('server');
      // ?server= の一時指定より保存を優先させる(明示的な操作なので上書きしてよい)
      const u = new URL(location.href);
      if (u.searchParams.has('server')) {
        u.searchParams.delete('server');
        history.replaceState(null, '', u);
      }
      online.error = null;
      ui.toast = `接続先を ${serverBase()} にしました`;
      renderOnlinePanel();
      refresh();
      return;
    }
    case 'net-mode': net?.setSettings({ mode: arg }); return;
    case 'net-diff': net?.setSettings({ difficulty: arg }); return;
    case 'net-dice': net?.setSettings({ diceMode: arg }); return;
    case 'net-fill': net?.setSettings({ cpuFill: arg === 'on' }); return;
    case 'net-start': net?.start(); return;
    case 'net-leave': leaveNet(true); return;
    case 'bgm-toggle':
      bgm.setEnabled(!bgm.enabled);
      settings.bgm = bgm.enabled;
      syncBgmButtons();
      refresh();
      return;
    case 'set-bgm':
      bgm.setEnabled(arg === 'on');
      settings.bgm = bgm.enabled;
      syncBgmButtons();
      refresh();
      return;
    case 'set-sfx':
      sfx.setEnabled(arg === 'on'); // オンにしたときは確認用に1音鳴る
      settings.sfx = sfx.enabled;
      refresh();
      return;
    case 'rules-back': setScreen(rulesFrom === 'rules' ? 'title' : rulesFrom); return;
    case 'rules-tab':
      if (ui?.dialog?.type === 'rules') ui.dialog.tab = arg;
      else rulesTab = arg;
      refresh();
      return;
    case 'demos-openall':
      demosOpenAll = !demosOpenAll;
      refresh();
      return;
    case 'rules-openall':
      // **開き具合はここでしか持たない。** 章ごとの開け閉ては <details> が
      // 自分で覚えているので、こちらが数えると二重管理になる
      if (ui?.dialog?.type === 'rules') ui.dialog.openAll = !ui.dialog.openAll;
      else rulesOpenAll = !rulesOpenAll;
      refresh();
      return;
    case 'rules-open':
      ui.dialog = { type: 'rules', tab: 'basic' };
      refresh();
      return;
    case 'start-game':
      setScreen('game');
      newGame();
      return;

    case 'settings-open':
      ui.dialog = { type: 'settings', settings };
      refresh();
      return;
    case 'log-open':
      ui.dialog = { type: 'log' };
      refresh();
      return;
    case 'set-view': {
      settings.view = arg;
      viewMode = arg;
      if (arg === '3d') {
        renderer3dFailed = false; // 手動で選び直したら再挑戦できる
        ensureRenderer3d().then(() => refresh());
      }
      refresh();
      return;
    }
    case 'set-mode': settings.mode = arg; refresh(); return;
    case 'set-cpu': settings.cpuCount = Number(arg); refresh(); return;
    case 'set-diff': settings.difficulty = arg; refresh(); return;
    case 'set-dice': settings.diceMode = arg; refresh(); return;

    case 'pexpand':
      ui.expandedPlayer = ui.expandedPlayer === Number(arg) ? null : Number(arg);
      refresh();
      return;
    case 'view-reset':
      renderer3d?.resetView();
      return;

    case 'roll': doAction({ type: 'ROLL_DICE', player: HUMAN }); return;
    case 'end-turn': doAction({ type: 'END_TURN', player: HUMAN }); return;
    case 'buy-dev': doAction({ type: 'BUY_DEV_CARD', player: HUMAN }); return;
    case 'confirm': confirmPending(); return;
    case 'cancel': cancelMode(); return;

    case 'mode': {
      // 船の移動だけは build- を付けない専用モード
      ui.mode = arg === 'moveship' ? 'move-ship' : `build-${arg}`;
      ui.pending = null;
      ui.shipFrom = null;
      refresh();
      return;
    }

    // 初期配置: 開拓地と一緒に置く駒(道 or 船)の切り替え
    case 'setup-piece': {
      ui.setupPiece = arg === 'ship' ? 'ship' : 'road';
      ui.pending = null; // 選び直しになるので候補もいったん外す
      refresh();
      return;
    }

    // 街道建設で次に置く駒(航海者たち)。すでに選んだぶんはそのまま残す。
    case 'rb-piece':
      ui.roadPiece = arg === 'ship' ? 'ship' : 'road';
      refresh();
      return;

    // 手札の発展カードをタップ → まず説明ダイアログ(そこから「使う」)。
    // 使えないカードもタップできるようにして、理由が伝わるようにする。
    case 'dev-info': {
      const index = Number(arg);
      if (!state.players[HUMAN].devCards[index]) return;
      ui.dialog = { type: 'dev-info', index };
      refresh();
      return;
    }

    case 'dev-use': {
      const card = state.players[HUMAN].devCards[Number(arg)];
      if (!card) return;
      ui.dialog = null;
      startDevPlay(card.type);
      return;
    }

    case 'play-dev': startDevPlay(arg); return;

    case 'trade-open':
      ui.dialog = { type: 'trade', tab: 'bank', give: null, receive: null, pgive: {}, precv: {} };
      refresh();
      return;
    case 'trade-tab': ui.dialog.tab = arg; refresh(); return;

    case 'ptg-add':
      ui.dialog.pgive[arg] = (ui.dialog.pgive[arg] ?? 0) + 1;
      refresh();
      return;
    case 'ptg-sub':
      if (--ui.dialog.pgive[arg] <= 0) delete ui.dialog.pgive[arg];
      refresh();
      return;
    case 'ptr-add':
      ui.dialog.precv[arg] = (ui.dialog.precv[arg] ?? 0) + 1;
      refresh();
      return;
    case 'ptr-sub':
      if (--ui.dialog.precv[arg] <= 0) delete ui.dialog.precv[arg];
      refresh();
      return;
    // 全員に一斉提案する。CPU も人間も同じ「提案 → 応答 → 相手決定」の流れなので、
    // オンライン対戦でも相手のプレイヤーに交易を持ちかけられる。
    case 'pt-offer': {
      const { pgive, precv } = ui.dialog;
      doAction({
        type: 'OFFER_TRADE', player: HUMAN,
        give: { ...pgive }, receive: { ...precv },
      });
      return;
    }
    // 応じた相手の中から成立させる1人を選ぶ('none' で全部やめる)
    case 'trade-pick':
      doAction({
        type: 'CHOOSE_TRADE', player: HUMAN,
        partner: arg === 'none' ? null : Number(arg),
      });
      return;
    case 'aq':
      doAction({ type: 'PICK_AQUEDUCT', player: HUMAN, resource: arg });
      return;
    case 'gold':
      doAction({ type: 'PICK_GOLD', player: HUMAN, resource: arg });
      return;
    case 'ddeck':
      doAction({ type: 'PICK_DEFENDER_DECK', player: HUMAN, track: arg });
      return;
    case 'diplo': {
      const index = ui.dialog?.index;
      ui.dialog = null;
      ui.progIndex = index;
      ui.pending = null;
      ui.pendingEdges = [];
      ui.pendingPieces = [];
      ui.roadPiece = 'road';
      ui.mode = arg === 'move' ? 'prog-moveroad' : 'prog-edge';
      refresh();
      return;
    }
    case 'pdisc':
      doAction({ type: 'DISCARD_PROGRESS', player: HUMAN, index: Number(arg) });
      return;

    // ---- 漁師たち ----
    case 'fish-open':
      ui.dialog = { type: 'fish', pick: null };
      refresh();
      return;
    case 'fish-back':
      ui.dialog.pick = null;
      refresh();
      return;
    case 'fish-use':
      if (arg === 'steal' || arg === 'resource') {
        ui.dialog.pick = arg;
        refresh();
      } else if (arg === 'road') {
        // 道は盤面から辺を選ぶのでダイアログを閉じる
        ui.dialog = null;
        ui.mode = 'fish-road';
        ui.pending = null;
        refresh();
      } else {
        doAction({ type: 'SPEND_FISH', player: HUMAN, use: arg });
      }
      return;
    case 'fish-steal':
      doAction({ type: 'SPEND_FISH', player: HUMAN, use: 'steal', params: { target: Number(arg) } });
      return;
    case 'fish-res':
      doAction({ type: 'SPEND_FISH', player: HUMAN, use: 'resource', params: { resource: arg } });
      return;
    case 'pass-shoe':
      doAction({ type: 'PASS_SHOE', player: HUMAN, target: Number(arg) });
      return;

    case 'offer-accept':
      doAction({ type: 'RESPOND_TRADE', player: HUMAN, accept: true });
      return;
    case 'offer-decline':
      doAction({ type: 'RESPOND_TRADE', player: HUMAN, accept: false });
      return;

    case 'trade-give': ui.dialog.give = arg; if (ui.dialog.receive === arg) ui.dialog.receive = null; refresh(); return;
    case 'trade-receive': ui.dialog.receive = arg; refresh(); return;
    case 'trade-confirm':
      doAction({ type: 'TRADE_BANK', player: HUMAN, give: ui.dialog.give, receive: ui.dialog.receive });
      return;

    case 'discard-plus': ui.dialog.counts[arg]++; refresh(); return;
    case 'discard-minus': ui.dialog.counts[arg]--; refresh(); return;
    case 'discard-confirm':
      doAction({ type: 'DISCARD', player: HUMAN, resources: { ...ui.dialog.counts } });
      return;

    case 'harbor':
      doAction({ type: 'GIVE_HARBOR', player: HUMAN, commodity: arg });
      return;

    case 'wed-plus': ui.dialog.counts[arg]++; refresh(); return;
    case 'wed-minus': ui.dialog.counts[arg]--; refresh(); return;
    case 'wed-confirm':
      doAction({ type: 'GIVE_WEDDING', player: HUMAN, cards: { ...ui.dialog.counts } });
      return;

    case 'mer-plus': ui.dialog.counts[arg]++; refresh(); return;
    case 'mer-minus': ui.dialog.counts[arg]--; refresh(); return;
    case 'mer-confirm':
      doAction({ type: 'PICK_MERCHANT', player: HUMAN, cards: { ...ui.dialog.counts } });
      return;

    case 'spy-take':
      doAction({ type: 'PICK_SPY', player: HUMAN, index: Number(arg) });
      return;

    case 'steal':
      doAction({
        type: 'MOVE_ROBBER', player: HUMAN,
        hexId: ui.dialog.hexId, targetPlayer: Number(arg),
      });
      return;

    case 'mono':
      doAction({ type: 'PLAY_DEV_CARD', player: HUMAN, card: 'monopoly', params: { resource: arg } });
      return;

    case 'yop':
      ui.dialog.picks.push(arg);
      refresh();
      return;
    case 'yop-confirm':
      doAction({
        type: 'PLAY_DEV_CARD', player: HUMAN, card: 'yearOfPlenty',
        params: { resources: [...ui.dialog.picks] },
      });
      return;

    case 'dicelog-open': ui.dialog = { type: 'dicelog' }; refresh(); return;

    case 'dialog-cancel': ui.dialog = null; refresh(); return;

    // ---- 都市と騎士 ----

    case 'improve-open': ui.dialog = { type: 'improve' }; refresh(); return;
    case 'improve-buy': {
      const before = { ...ui.dialog };
      if (doAction({ type: 'BUY_IMPROVEMENT', player: HUMAN, track: arg })) {
        ui.dialog = before; // 続けて改良できるようダイアログを保持
        refresh();
      }
      return;
    }

    case 'knight-activate':
      doAction({ type: 'ACTIVATE_KNIGHT', player: HUMAN, vertexId: arg });
      return;
    case 'knight-promote':
      doAction({ type: 'PROMOTE_KNIGHT', player: HUMAN, vertexId: arg });
      return;
    case 'knight-move':
      ui.dialog = null;
      ui.mode = 'move-knight';
      ui.knightFrom = arg;
      ui.pending = null;
      refresh();
      return;
    case 'knight-chase':
      doAction({ type: 'CHASE_ROBBER', player: HUMAN, vertexId: arg });
      return;

    // 手札の進歩カードをタップ → まず説明ダイアログ(そこから「使う」)
    case 'play-prog': {
      const index = Number(arg);
      if (!state.players[HUMAN].progressCards[index]) return;
      ui.dialog = { type: 'prog-info', index };
      refresh();
      return;
    }

    case 'prog-use':
      startProgressPlay(Number(arg));
      return;

    case 'pc':
      doAction({
        type: 'PLAY_PROGRESS_CARD', player: HUMAN,
        index: ui.dialog.index, params: { commodity: arg },
      });
      return;
    case 'pres':
      doAction({
        type: 'PLAY_PROGRESS_CARD', player: HUMAN,
        index: ui.dialog.index, params: { resource: arg },
      });
      return;
    case 'pkey':
      doAction({
        type: 'PLAY_PROGRESS_CARD', player: HUMAN,
        index: ui.dialog.index, params: { key: arg },
      });
      return;
    case 'pplayer':
      doAction({
        type: 'PLAY_PROGRESS_CARD', player: HUMAN,
        index: ui.dialog.index, params: { target: Number(arg) },
      });
      return;
    case 'pdice-r': ui.dialog.red = Number(arg); refresh(); return;
    case 'pdice-y': ui.dialog.yellow = Number(arg); refresh(); return;
    case 'pdice-confirm':
      doAction({
        type: 'PLAY_PROGRESS_CARD', player: HUMAN,
        index: ui.dialog.index, params: { red: ui.dialog.red, yellow: ui.dialog.yellow },
      });
      return;
  }
});

window.addEventListener('resize', () => state && refresh());

// **2D の盤は、入れ物そのものを見張る。**
// window の resize だけでは取りこぼす:
//   - 端末を回すと、最終的な配置が決まる**前に** resize が飛ぶことがある。
//     そのとき古い大きさで描いてしまい、2D の描画ループは光るものが無ければ
//     止まる(animLoop の hasPulse)ので、**もう誰も直しに来ない**。
//   - dvh(URL バーの出入り)で配置だけ変わるときは、resize すら飛ばない。
// どちらの場合も、キャンバスの画素数だけ古いまま残り、CSS に引き伸ばされて
// 盤がゆがむ。3D は同じ理由で最初から ResizeObserver を使っている。
// canvas の大きさは CSS(width/height: 100%)が決めていて、
// width/height 属性を書いても配置は変わらないので、見張っても堂々巡りにならない。
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => { if (state) renderBoard(); }).observe(canvas);
}

// iOS は user-scalable=no を無視してページのピンチズームを許可するため明示的に抑止する
// (盤面の2本指ピンチは OrbitControls のカメラズームとしてのみ機能させる)
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.scale !== undefined && e.scale !== 1) e.preventDefault();
  },
  { passive: false },
);

// シード入力(再描画されても値を保持する)。対戦の設定シートと、島えらび
document.addEventListener('input', (e) => {
  if (e.target.id === 'seed-input') settings.seed = e.target.value;
  if (e.target.id === 'walk-seed-input') walkSetup.seed = e.target.value;
});

// デバッグ・テスト用フック(シード制御と合わせて再現検証に使う)
// 畳んだ章を開いたとき、見出しを上へ寄せる。
//
// **開いた中身が画面の外へ伸びる。** 下のほうの章を叩くと本文は下へ伸びるので、
// そのままでは1行も見えない ── 自分で巻き直すことになる。
// 収まっているときは動かさない(勝手に飛ぶほうが気持ち悪い)。
//
// **toggle ではなく、見出しを叩いたことで拾う。** はじめ toggle を捕捉して
// いたら、**画面を組み立てた瞬間の `<details open>` でも飛んだ** ──
// 一覧を開くといきなり1つめの節まで巻かれて、上の説明と「ぜんぶ開く」が
// 画面の外にあった。叩いたときだけなら、そこと取り違えようがない。
document.addEventListener('click', (e) => {
  const sum = e.target instanceof Element ? e.target.closest('summary') : null;
  const el = sum?.parentElement;
  if (!(el instanceof HTMLDetailsElement) || !el.matches('.rsec, .demo-sec')) return;
  const box = el.closest('.panel-scroll');
  if (!box || el.open) return;                 // 閉じるときは動かさない
  // 開いたあとの高さで測る(この時点ではまだ閉じている)
  requestAnimationFrame(() => {
    const r = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (r.bottom <= b.bottom) return;          // 収まっているなら動かさない
    box.scrollTo({ top: box.scrollTop + (r.top - b.top), behavior: 'smooth' });
  });
});

window.hexDebug = {
  getState: () => state,
  setState: (s) => { state = s; refresh(); scheduleCpu(); },
  doAction,
  newGameWith: (patch) => { Object.assign(settings, patch); setScreen('game'); newGame(); },
  getUi: () => ui,
  screenPos: (kind, id) => (renderer3d ? renderer3d.screenPos(kind, id) : null),
  getRenderer: () => renderer3d,
  // 島を歩く(E2E 用)
  getWalk: () => (walk ? {
    x: walk.walker.pos.x, z: walk.walker.pos.z,
    speed: Math.hypot(walk.walker.vel.x, walk.walker.vel.z),
    facing: walk.walker.facing, camYaw: walk.camYaw,
    falling: walk.walker.falling,
    y: walk.walker.motion.y,
    grounded: walk.walker.motion.grounded,
    at: state ? walk.standingOn(state) : null,
    obstacles: walk.obstacles,
    spot: walk.spot,
  } : null),
  walkStick: (x, y) => walk?.setStick(x, y),
  // 蛮族を射る(E2E 用)。進行のまとめと、弓の実物
  getRaid: () => walk?.raid?.view() ?? null,
  getWalkMode: () => walk,
  atPost: () => !!walk?.atPost,
  // 櫓の居場所。deskAt と同じで、どれだけ寄れば立てるかも返す
  postAt: () => (walk?.postAt ? { ...walk.postAt, radius: POST_RADIUS } : null),
  raidRecord: () => progress.raid ?? null,
  // 大富豪(E2E 用)。卓の中身と、選ぶ/打つの入口
  getTable: () => dfgTable(),
  dfgSelect: (cards) => { dfgSel = [...cards]; renderDaifugo(); return dfgSel; },
  dfgSeated: () => !!walk?.isSeated,
  // 向きを直接決める(E2E 用)。スティックを倒して向き直らせると、
  // 木や岩に阻まれて狙ったほうを向けないことがある ── 見た目の確認で
  // 「竜のほうを向いた絵」が欲しいだけのときはこちらを使う
  walkFace: (yaw) => { if (walk) { walk.camYaw = yaw; walk.walker.motion.facing = yaw; } },
  walkJump: () => walk?.jump(),
  walkEmote: (id) => walk?.playEmote(id) ?? false,
  // すがた(E2E 用)。選び直すと次に島へ入ったときに反映される
  setLook: (id) => { setMyLook(id); net?.setLook(myLook, wornHat(progress)); return myLook; },
  // かぶりもの(E2E 用)。いま着けているもの
  getHat: () => wornHat(progress),
  getLook: () => myLook,
  // 釣り大会(E2E 用)
  getContest: () => contest,
  atDesk: () => atDesk,
  // reach も返す。E2E が「どれだけ寄れば届くか」を決め打ちすると、
  // 縮尺(minigame/scale.js)を変えたときにそこだけ落ちる。
  deskAt: () => (walk?.deskAt
    ? { ...walk.deskAt, reach: walk.roundTable ? TABLE_REACH : DESK_REACH }
    : null),
  // 竜の巣(E2E 用)。居場所と、いま自分がその山の上に立っているか
  nestAt: () => (walk?.nestAt ? { ...walk.nestAt, hex: walk.nestHex } : null),
  atNest: () => !!walk?.atNest,
  nestWake: () => walk?.nestWake ?? 0,
  meet: (action, extra) => meetSend(action, extra),
  getWalkEmote: () => (walk?.emote ? { ...walk.emote } : null),
  // 島を歩く・釣り(E2E用)。港まで歩かせずに試せるようにする
  walkTo: (x, z) => walk?.walker.setPosition(x, z),
  fishSpots: () => walk?.spots ?? [],
  getFishing: () => (walk?.fishing ? walk.fishing.view() : null),
  fishReel: (on) => walk?.setReeling(on),
  fishBook: () => progress.fish ?? {},
  // 島の掲示板(E2E 用)。今日の依頼と進み具合、手持ちの銀貨
  getQuests: () => questBoard(progress),
  getCoins: () => ({ coins: progress.coins ?? 0, earned: progress.coinsEarned ?? 0 }),
  // 盤まわり(E2E 用)。**対戦中は選ぶ画面が出ていない**ので、盤を見ながら
  // 柄を切り替えるにはここが要る(柄ごとの見えかたを撮って比べるのに使う)
  setGear: (slot, id) => {
    progress = useGear(progress, slot, id);
    saveProgress(progress);
    applyGear();
    if (ui) refresh();
    return gearOf(progress, slot)?.id ?? null;
  },
  hexCenter: (hid) => walk?.hexCenter(hid) ?? null,
  // 散策部屋(E2E 用): いま見えている他の人
  getWalkPeers: () => walk?.remote.sample() ?? [],
  // 足音(E2E 用)。音は聞けないので、鳴らした記録を見られるようにする
  recordSteps: (on = true) => { stepLog = on ? [] : null; },
  getSteps: () => stepLog ?? [],
  getBgm: () => bgm,
  getViewState: () => ({ viewMode, has3d: !!renderer3d, failed: renderer3dFailed, screen }),
  // オンライン対戦(E2E用)
  getNet: () => ({
    connected: isOnline(),
    seat: net?.seat ?? null,
    status: online.status,
    code: online.code,
    lobby: online.lobby,
    isHost: isHost(),
    error: online.error ?? null,
  }),
  // あそびかたデモ(E2E用)
  startDemo: (id) => startDemo(id),
  getDemo: () => ({
    running: demoRunning,
    chapter: demoChapter?.id ?? null,
    beat: demoDriver?.beatIndex ?? -1,
    total: demoChapter?.beats.length ?? 0,
    caption: document.querySelector('#demo .demo-cap span')?.textContent ?? '',
  }),
  demoSkip: () => demoDriver?.skip(),
  demoStop: () => endDemo('back'),
  netJoin: (code, name) => startNet(code, name),
  netStart: () => net?.start(),
  netLeave: () => leaveNet(true),
};

// PWA: Service Worker 登録。
// updateViaCache: 'none' で sw.js の更新確認は常にネットワークへ。
// SW はネットワーク優先なので、オンライン時は必ず最新バージョンが表示される。
if ('serviceWorker' in navigator) {
  // 初回インストールか、更新かを見分けるために先に控えておく
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 新しい SW が主導権を取った = コードが入れ替わった。
    // 読み込み済みの JS は古いままなので、一度だけ読み直す。
    if (!hadController || reloading) return; // 初回インストール時は不要
    reloading = true;
    location.reload();
  });

  navigator.serviceWorker
    .register('./sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      reg.update();
      setInterval(() => reg.update(), 30 * 60 * 1000); // 長時間開きっぱなし対策
      // ホーム画面アプリは前面に戻っただけで再読込されないので、そこでも確認する
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) reg.update();
      });
    })
    .catch((e) => console.warn('SW登録失敗:', e));
}

// 起動: タイトル画面。背景用にCPUなしの盤面を1つ生成して飾る
document.body.dataset.screen = screen;
showTitleBoard();
syncBgmButtons();
applyGear();   // 買ってある柄を最初から使う(2D盤の CSS 変数もここで入る)
refresh();
if (viewMode === '3d') ensureRenderer3d().then(() => state && refresh());

// 起動時と、アプリを前面に戻したときに版を確認する(PWAは再読込されにくいため)
checkForUpdate();
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && screen === 'title') checkForUpdate();
});
