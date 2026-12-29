// @ts-check
// 起動・ゲームループ・入力モード管理(設計書 §2, §8)
// 人間の入力も CPU も、同じ dispatch(action) を通る。

/** @import { App, Board3D, Progress, Screen, Settings } from './app.d.ts' */
/** @import { Action, GameState, Pick, Pid, ServerMessageOf, UiState } from './types.d.ts' */

import { createGame } from './state.js';
import { dispatch, validateAction } from './actions.js';
import { chooseAction } from './ai/cpu-player.js';
import {
  addResult, clearProgress, currentTitle, loadProgress, resultOf, saveProgress,
} from './progress.js';
import { LAYOUT } from './rules/board.js';
import { drawBoard, hexCenterOf, toPixel } from './render/board-render.js';
import { renderHUD, setHumanSeat, setPlayerTitle } from './render/hud-render.js';
import { pickEdge, pickHex, pickVertex } from './input.js';
import { fillIcons } from './render/icons.js';
import { installCrashHandler } from './crash.js';
import { initAnalytics, track } from './analytics.js';
import { freshUi, syncUi as syncUiCore } from './ui-sync.js';
import { actionForPending, cancelPending } from './ui-confirm.js';
import { applyBoardClick } from './board-click.js';
import { computeHighlights, honorSigns, longestRoute } from './ui-highlights.js';
import { createAdminPanel } from './ui/admin-panel.js';
import { createLessonPanel } from './ui/lesson-panel.js';
import { cpuRests, isLesson } from './lesson.js';
import { createArcheryPanel } from './ui/archery-panel.js';
import { createBoardFx } from './ui/board-fx.js';
import { createCardPlay } from './ui/card-play.js';
import { createDaifugoPanel } from './ui/daifugo-panel.js';
import { createDecorPanel } from './ui/decor-panel.js';
import { createFishingPanel } from './ui/fishing-panel.js';
import { createGameActions } from './ui/game-actions.js';
import { createIslandInput } from './ui/island-input.js';
import { createIslandMeet } from './ui/island-meet.js';
import { createIslandPanels } from './ui/island-panels.js';
import { createIslandWalk } from './ui/island-walk.js';
import { createMeetPanel } from './ui/meet-panel.js';
import { createMenuPanels } from './ui/menu-panels.js';
import { createNetSession } from './ui/net-session.js';
import { createOnlinePanel } from './ui/online-panel.js';
import { createSkin } from './ui/skin.js';
import { createSound } from './ui/sound.js';
import { createWalkMap } from './ui/walk-map.js';
import { createDemoPlayer } from './demo/player.js';
import { createIslandAuto } from './demo/island-auto.js';
import { createDebugHooks } from './debug-hooks.js';
import {
  guardPageZoom, registerServiceWorker, scrollOpenedSections, watchForUpdate,
} from './shell.js';

// 自分の席番号。ローカル戦は常に 0、オンライン対戦ではサーバーが割り当てた席になる。
let HUMAN = 0;
const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('board'));
const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
const board3dWrap = /** @type {HTMLElement} */ (document.getElementById('board3d'));

// 盤と入力の状態。起動の最後(showTitleBoard)で必ず入り、以後は空に戻さない
let state = /** @type {GameState} */ (/** @type {unknown} */ (null));
let ui = /** @type {UiState} */ (/** @type {unknown} */ (null));
/** @type {{ ox: number, oy: number, scale: number } | null} */
let view = null;
// 戦績と実績(端末のローカルに保存。読み込みは1回だけ)
/** @type {Progress} */
let progress = loadProgress();
/** @type {ReturnType<typeof setTimeout> | undefined} */
let cpuTimer;
/** @type {'2d' | '3d'} */
let viewMode = '3d';
/** @type {Board3D | null} */
let renderer3d = null;
let renderer3dFailed = false;

// 設定(⚙️シートから編集。新しいゲーム開始時に反映)
/** @type {Settings} */
const settings = {
  view: '3d', mode: 'base', cpuCount: 3, seed: '', difficulty: 'normal', bgm: true, sfx: true,
  diceMode: 'random', // 'random'(毎回独立。既定) | 'balanced'(36通りの山札)
};

// 画面フロー: title(タイトル) → select(ルール選択) / online(合言葉・ロビー) → game(ゲーム)
//             title → walkset(島えらび) → 島を歩く(ひとり)
/** @type {Screen} */
let screen = 'title';

// 切り出した画面(src/ui/ など)に見せる窓口。
//
// 盤と対戦の状態の持ち主は main.js。切り出した側は**読むだけ**で、書き換えたい
// ときはここに置いた関数を通す(盤は setGame / setState、戦績と銀貨は setProgress)。
// 切り出した側が main.js を import すると輪になるので、作るときにこれを渡す。
// 値ではなく getter なのは、使う時点の state や walk を読ませるため。
/** @type {App} */
const app = {
  // ---- main.js が持っているもの ----
  get state() { return state; },
  get ui() { return ui; },
  get HUMAN() { return HUMAN; },
  get screen() { return screen; },
  get settings() { return settings; },
  get progress() { return progress; },
  get viewMode() { return viewMode; },
  get renderer3d() { return renderer3d; },
  get renderer3dFailed() { return renderer3dFailed; },
  isMobile, setScreen, setSeat, refresh, freshUi, boardPos,
  newGame, showTitleBoard, doAction, confirmPending, cancelMode, onNetState,
  scheduleCpu, stopCpu, ensureRenderer3d, applyViewMode,
  // 盤を差し替える。setGame は入力の状態も新しくする(別の対戦・別の島へ)
  setState: (s) => { state = s; },
  setGame,
  // 戦績・銀貨・持ち物を差し替えて保存する
  setProgress: (p) => { progress = p; saveProgress(progress); },
  resetProgress: () => { clearProgress(); progress = loadProgress(); },

  // ---- 切り出し先どうしが呼ぶ口(互いに import させない)----
  get sound() { return sound; },
  get menu() { return menu; },
  get session() { return session; },
  get demo() { return demo; },
  get island() { return island; },
  get boardFx() { return boardFx; },
  get meetPanel() { return meetPanel; },
  get dfg() { return dfg; },
  get islandAuto() { return islandAuto; },
  get onlinePanel() { return onlinePanel; },
  get fishing() { return fishing; },
  get archery() { return archery; },
  get walkMap() { return walkMap; },
  get decor() { return decor; },
  get islandMeet() { return islandMeet; },
  get islandPanels() { return islandPanels; },
  get skin() { return skin; },
  get cards() { return cards; },

  // よく使うものは短い名前でも出す
  get sfx() { return sound.sfx; },
  syncMusic: () => sound.syncMusic(),
  get demoRunning() { return demo.running; },
  get net() { return session.net; },
  get online() { return session.online; },
  isOnline: () => session.isOnline(),
  isHost: () => session.isHost(),
  // 島の上
  get walk() { return island.walk; },
  get walkIsland() { return island.walkIsland; },
  get myLook() { return island.myLook; },
  walkNote: (text) => island.note(text),
  setWalkExitLabel: (fishingNow) => island.setExitLabel(fishingNow),
  setTableExitLabel: (seated) => island.setTableExitLabel(seated),
  applyOwned: () => island.applyOwned(),
  walkStickHide: () => islandInput.stickHide(),
  get jumpEl() { return islandInput.jumpEl; },
  // 集まり
  get contest() { return islandMeet.contest; },
  get localMeet() { return islandMeet.local; },
  get atDesk() { return islandMeet.atDesk; },
  get meetUnlocked() { return islandMeet.unlocked; },
  get meetCoins() { return islandMeet.coins; },
  get contestLive() { return islandMeet.live; },
  mySeat: () => islandMeet.mySeat(),
  seatName: (seat) => islandMeet.seatName(seat),
  seatIcon: (seat) => islandMeet.seatIcon(seat),
  seatTag: (seat) => islandMeet.seatTag(seat),
  meetSend: (what, extra) => islandMeet.send(what, extra),
  renderMeetPanel: () => meetPanel.render(),
  syncRaidContest: (c) => archery.syncContest(c),
  // 島のパネル・道具・見た目
  get walkBookOpen() { return islandPanels.bookOpen; },
  setWalkEmotes: (on) => islandPanels.setEmotes(on),
  setWalkLooks: (on) => islandPanels.setLooks(on),
  setWalkBag: (on) => islandPanels.setBag(on),
  renderBag: () => islandPanels.renderBag(),
  updateStoreButton: () => islandPanels.updateStoreButton(),
  noteQuestsDone: (list, coins, delay) => islandPanels.noteQuestsDone(list, coins, delay),
  updateCastButton: () => fishing.updateCastButton(),
  bowPress: () => archery.press(),
  bowRelease: () => archery.release(),
  endAim: () => decor.endAim(),
  syncDecor: () => decor.sync(),
  get mapOn() { return walkMap.isOn; },
  get skyTime() { return skin.skyTime; },
  applyGear: () => skin.applyGear(),
  applySkyTime: () => skin.applySkyTime(),
  applyNightGlow: () => skin.applyNightGlow(),
};
const sound = createSound(app);
const menu = createMenuPanels(app);
const session = createNetSession(app);
const demo = createDemoPlayer(app);
const boardFx = createBoardFx(app);
const cards = createCardPlay(app);
const gameActions = createGameActions(app);
const onlinePanel = createOnlinePanel(app);
const admin = createAdminPanel(app);
const lesson = createLessonPanel(app);
const skin = createSkin(app);
// 島
const island = createIslandWalk(app);
const islandInput = createIslandInput(app);
const islandAuto = createIslandAuto(app);
const islandMeet = createIslandMeet(app);
const islandPanels = createIslandPanels(app);
const meetPanel = createMeetPanel(app);
const dfg = createDaifugoPanel(app);
const fishing = createFishingPanel(app);
const archery = createArcheryPanel(app);
const walkMap = createWalkMap(app);
const decor = createDecorPanel(app);

// 盤を差し替えて、入力の状態も新しくする
/** @param {GameState} next */
function setGame(next) {
  stopCpu();
  state = next;
  ui = freshUi();
}

// CPU の次の一手を取りやめる
function stopCpu() {
  clearTimeout(cpuTimer);
}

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

// タイトル画面の背景に飾る盤面(全員CPUで、進行はしない)。
// state は常に非 null に保つ ── null にすると入力処理が丸ごと止まる。
function showTitleBoard() {
  setGame(createGame({
    seed: (Date.now() % 0x7fffffff) || 1,
    playerCount: 4,
    humanIndex: -1,
    mode: 'cak',
  }));
}

// 自分の席が変わったら描画側にも伝える(オンラインで席が 0 以外になる)
/** @param {Pid} seat */
function setSeat(seat) {
  HUMAN = seat;
  setHumanSeat(seat);
}

/** @param {Screen} s */
function setScreen(s) {
  screen = s;
  document.body.dataset.screen = s;
  // 夜の明るさは画面ごとに出どころが違う(島は石灯籠、盤は卓の灯り)。
  // **画面が変わった後に決め直す** ── 変わる前に決めると、島を出た瞬間は
  // まだ screen === 'walk' なので、盤に島の勘定が残る
  skin.applyNightGlow();
  if (ui) refresh();
}

// サーバーからの状態を反映する。ローカル戦と違い dispatch は一切しない。
// 集計で「オンライン対戦を始めた」を数えた部屋(合言葉)
/** @type {string | null} */
let countedRoom = null;

/** @param {ServerMessageOf<'state'>} msg */
function onNetState(msg) {
  if (!msg.state) return;
  const prev = state;
  setSeat(msg.seat);
  const first = !state;
  state = msg.state;
  // 1つの部屋につき1回。再接続や、CPU 戦のあとに入った場合も取りこぼさない
  if (session.online.code && countedRoom !== session.online.code) {
    countedRoom = session.online.code;
    if (!session.isWatching()) track('online-start', state.mode);
  }
  if (!ui || first) ui = freshUi();
  ui.sentAwaiting = null; // 新しい state が来たので「返信待ち」は解消
  if (screen !== 'game') {
    setScreen('game');
    if (viewMode === '3d' && !renderer3d) ensureRenderer3d().then(() => refresh());
  }
  // 演出はローカル戦と同じフックを、サーバーが適用したアクションから再生する
  if (msg.action && prev) sound.playFx(msg.action, prev, state);
  syncUi();
  refresh();
  onlinePanel.updateBadge();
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

function newGame() {
  const seedInput = String(settings.seed ?? '').trim();
  const seed = seedInput ? Number(seedInput) >>> 0 : (Date.now() % 0x7fffffff) || 1;
  settings.seed = String(seed);
  setGame(createGame({
    seed,
    playerCount: Number(settings.cpuCount) + 1,
    humanIndex: HUMAN,
    mode: settings.mode,
    difficulty: settings.difficulty,
    diceMode: settings.diceMode,
  }));
  boardFx.resetTurn(); // 新しい対戦なので、1手目の合図から出し直す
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
/** @type {GameState | null} */
let recordedState = null;

function recordFinishedGame() {
  if (recordedState === state) return;
  recordedState = state;
  if (session.isWatching()) return;
  // はじめての対戦は5点で終わる。最短勝利や実績に混ぜると、ふつうの記録が壊れる
  if (isLesson(state)) return lesson.finished();
  if (!demo.running) track(session.isOnline() ? 'game-end-online' : 'game-end-cpu', state.mode);
  // オンライン対戦は席の入れ替わりや観戦があるので、まずは CPU 戦だけ数える
  if (session.isOnline()) return;
  const result = resultOf(state, HUMAN);
  const { progress: next, unlocked } = addResult(progress, result, { marks: result.marks });
  progress = next;
  saveProgress(progress);
  ui.unlocked = unlocked; // 勝敗ダイアログで「新しく解除した実績」を出す
}

// ハイライト表示中はパルスアニメーションのため毎フレーム再描画する
/** @type {number | null} */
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

/** @param {number} time */
function animLoop(time) {
  renderBoard(time);
  animId = hasPulse() ? requestAnimationFrame(animLoop) : null;
}

// 3D レンダラーは必要になったときに読み込む。
// 読み込み失敗・ハング(8秒)時は 2D にフォールバックして操作不能を防ぐ。
/** @type {Promise<Board3D | null> | null} */
let renderer3dLoading = null;

async function ensureRenderer3d() {
  if (renderer3d || renderer3dFailed) return renderer3d;
  if (renderer3dLoading) return renderer3dLoading;
  renderer3dLoading = (async () => {
    try {
      const mod = await Promise.race([
        import('./render3d/board3d.js'),
        /** @type {Promise<never>} */ (new Promise((_, reject) =>
          setTimeout(() => reject(new Error('3D読み込みタイムアウト')), 8000),
        )),
      ]);
      renderer3d = new mod.Board3D(board3dWrap);
      attach3dInput();
      skin.applySkyTime();   // 砂時計で時刻を選んでいれば、盤の空にも効かせる
      skin.applyNightGlow();
      skin.applyGear();      // 3D は作り直されるので、柄も入れ直す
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
  const is3d = want3d && renderer3d != null;
  // 3D読み込み待ちの間も2D盤面は出さない(2D→3Dのちらつき防止)
  canvas.style.display = want3d ? 'none' : 'block';
  board3dWrap.style.display = is3d ? 'block' : 'none';
  if (is3d) {
    requestAnimationFrame(() => board3dWrap.classList.add('on')); // フェードイン
    renderer3d?.onResize();
  } else {
    board3dWrap.classList.remove('on');
  }
  const reset = document.getElementById('view-reset');
  if (reset) reset.style.display = is3d ? 'block' : 'none';
}

function refresh() {
  sound.syncMusic();
  syncUi();
  setPlayerTitle(currentTitle(progress));
  if (screen !== 'game') {
    // タイトル/選択画面中はダイアログ・入力モードを持ち込まない
    ui.dialog = null;
    ui.mode = 'idle';
    ui.pending = null;
    ui.highlights = {};
  }
  menu.renderAll();
  onlinePanel.render();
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
  ui.highlights = screen === 'game' ? computeHighlights(state, ui, HUMAN) : {};
  ui.route = screen === 'game' ? longestRoute(state) : [];
  ui.signs = lesson.sync() ?? (screen === 'game' ? honorSigns(state, ui.route) : []);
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
  lesson.render();
  boardFx.maybeTurnFx();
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

// ---- アクション実行 ----

/** @param {Action} action */
function doAction(action) {
  ui.toast = null;

  // オンライン対戦ではサーバーが権威。手を送り、返ってきた状態で描画する。
  if (session.isOnline()) {
    if (session.isWatching()) return false; // 見るだけ(サーバーも断る)
    const err = validateAction(state, action); // 手元でも弾いて無駄な往復を減らす
    if (err) {
      ui.toast = err;
      refresh();
      return false;
    }
    if (!session.net?.action(action)) {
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
    ui.toast = /** @type {Error} */ (e).message;
    refresh();
    return false;
  }
  sound.playFx(action, prevState, state);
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
  stopCpu();
  if (session.isOnline()) return; // オンラインでは CPU もサーバーが動かす
  if (screen !== 'game') return; // タイトル背景の盤面ではCPUを動かさない
  if (demo.running) return; // あそびかたデモ中は台本だけが盤面を動かす
  const pid = actingCpu();
  if (pid == null) return;
  // はじめての対戦では、相手が何をしたか目で追えるようにゆっくり打つ
  const delay = isLesson(state) ? 950 : state.awaiting ? 300 : state.phase === 'setup' ? 450 : 550;
  cpuTimer = setTimeout(() => {
    /** @type {Action | null} */
    const action = cpuRests(state, pid) ? { type: 'END_TURN', player: pid } : chooseAction(state, pid);
    if (!action) return;
    const prevState = state;
    try {
      state = dispatch(state, action);
      sound.playFx(action, prevState, state);
    } catch (e) {
      // CPU の手が通らない場合は安全側でターン終了を試みる
      console.error('CPU action failed:', /** @type {Error} */ (e).message, action);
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

// 盤面要素の画面座標(3D はレイキャスト用の射影、2D は view から逆算)
/** @type {App['boardPos']} */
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

// 盤面クリックの共通処理。pick(kind, candidates) → id | null
// (2D は最近傍探索、3D はレイキャストで実装が差し替わる)
//
// 何を選びかけるかの判断は src/board-click.js に置いてある
// (DOM を触らないので試験できる)。ここは state と ui を渡して描き直すだけ。
/** @param {Pick} pick */
function boardClick(pick) {
  if (!state) return;
  if (session.isWatching()) return; // 見るだけ
  applyBoardClick(state, ui, HUMAN, pick);
  refresh();
}

canvas.addEventListener('click', (e) => {
  const v = view;
  if (!v) return;
  const rect = canvas.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  boardClick((kind, cands) => {
    if (kind === 'vertex') return pickVertex(v, px, py, cands);
    if (kind === 'edge') return pickEdge(v, px, py, cands);
    return pickHex(v, px, py, cands);
  });
});

// 3D: OrbitControls のドラッグとクリックを区別する
function attach3dInput() {
  const r = renderer3d;
  if (!r) return;
  /** @type {HTMLCanvasElement} */
  const el = r.renderer.domElement;
  let downX = 0, downY = 0;
  el.addEventListener('pointerdown', (e) => {
    downX = e.clientX;
    downY = e.clientY;
  });
  el.addEventListener('click', (e) => {
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return; // ドラッグは無視
    boardClick((kind, cands) => r.pick(kind, e.clientX, e.clientY, cands));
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
  // スマホでは盤を下の欄の手前で終える。欄の高さは手札とルールで変わる
  const bottom = /** @type {HTMLElement} */ (document.getElementById('bottom'));
  new ResizeObserver(() => {
    document.body.style.setProperty('--bottom-h', `${bottom.offsetHeight}px`);
  }).observe(bottom);
}

// ---- ボタン(data-act 委譲) ----

// 画面の行き来と盤の見かた。どの画面の持ちものでもないぶん。知らない名前なら false
/** @type {(act: string, arg?: any) => boolean} */
function onAct(act, arg) {
  switch (act) {
    case 'new-game':
      // オンラインでは勝手に盤面を作り直せない(サーバーが権威)
      if (session.isOnline()) session.leave(true);
      else newGame();
      return true;
    case 'goto-title':
      if (session.isOnline()) session.leave(true);
      else setScreen('title');
      return true;
    case 'start-game':
      setScreen('game');
      newGame();
      return true;
    case 'set-view': {
      settings.view = arg;
      viewMode = arg;
      if (arg === '3d') {
        renderer3dFailed = false; // 手動で選び直したら再挑戦できる
        ensureRenderer3d().then(() => refresh());
      }
      refresh();
      return true;
    }
    case 'view-reset':
      renderer3d?.resetView();
      return true;
    default: return false;
  }
}

// 押されたボタンを、それを出している画面へ渡す。どれも「知らない名前なら
// false」を返すので、最初に受けたところで止まる。
// **同じ名前を2か所で受けない**(先のほうだけが効く)。
// test/actions.test.js が、受け手の無いボタンと二重の受け手を見張っている
const actionHandlers = [
  { onAct }, menu, session, demo, sound, island, islandPanels, islandMeet, dfg,
  decor, skin, walkMap, fishing, admin, lesson, gameActions,
];

document.addEventListener('click', (e) => {
  const target = /** @type {HTMLButtonElement | null} */ (
    /** @type {Element} */ (e.target).closest('[data-act]')
  );
  if (!target?.dataset.act || target.disabled || !state) return;
  const [act, arg] = target.dataset.act.split(':');
  ui.toast = null;
  actionHandlers.some((h) => h.onAct(act, arg));
});

sound.attach();
menu.attach();
islandInput.attach();
guardPageZoom();
scrollOpenedSections();
registerServiceWorker();
/** @type {any} */ (window).hexDebug = createDebugHooks(app);

// 起動: タイトル画面。背景用にCPUなしの盤面を1つ生成して飾る
document.body.dataset.screen = screen;
showTitleBoard();
fillIcons();
sound.syncButtons();
skin.applyGear();   // 買ってある柄を最初から使う(2D盤の CSS 変数もここで入る)
refresh();
if (viewMode === '3d') ensureRenderer3d().then(() => state && refresh());
watchForUpdate(() => screen === 'title');
