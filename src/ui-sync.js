// @ts-check
// UI 状態と GameState の同期(設計書 §8)
//
// 「いま state がこうなっているのだから、画面はこのダイアログ・この入力モードで
// なければならない」を決めるところ。**DOM には触らない**ので、node から
// そのまま検証できる(test/ui-sync.test.js)。
//
// ここが狂うと操作不能になる。たとえば捨て札のダイアログを開いたまま盗賊移動へ
// 移ると、ダイアログの描画が読めない state を読んで例外で落ち、画面が固まる。
// main.js の中にあったときは1行もテストが触っていなかった。

/**
 * @import {
 *   AwaitingType, CountingDialogType, DialogOf, DialogType, GameState, Pid, ReplyDialogType,
 *   UiMode, UiState,
 * } from './types.d.ts'
 */

// 割り込み(awaiting)に紐づくダイアログ。割り込みが変わったら必ず閉じる。
/** @type {DialogType[]} */
export const INTERRUPT_DIALOGS = [
  'discard', 'steal', 'tradeOffer', 'tradeChoose', 'aqueduct', 'gold', 'defenderDeck', 'progressLimit', 'weddingGift', 'harborGive',
  'merchantPick', 'spyPick',
];
// awaiting の種類ごとに、開いたままでよいダイアログ
/** @type {Partial<Record<AwaitingType, ReplyDialogType>>} */
export const DIALOG_FOR_AWAITING = {
  discard: 'discard',
  tradeOffer: 'tradeOffer',
  tradeChoose: 'tradeChoose',
  aqueduct: 'aqueduct',
  goldChoice: 'gold',
  defenderDeck: 'defenderDeck',
  progressLimit: 'progressLimit',
  weddingGift: 'weddingGift',
  harborGive: 'harborGive',
  merchantPick: 'merchantPick',
  spyPick: 'spyPick',
  moveRobber: 'steal', // 略奪相手の選択(自分で開くのでここでは自動で開かない)
};
// awaiting の種類ごとの盤面入力モード
/** @type {Partial<Record<AwaitingType, UiMode>>} */
export const MODE_FOR_AWAITING = {
  setupPlacement: 'setup-settlement',
  moveRobber: 'move-robber',
  barbarianDefense: 'raze-city',
  deserterPick: 'desert-pick',
  deserterPlace: 'desert-place',
  knightDisplace: 'knight-displace',
};
// 割り込みに強いられて入るモード。割り込みが消えたら必ず抜ける
// ── 抜けそこねると、誰の番でもないのに盤面が光ったままになる。
/** @type {UiMode[]} */
export const FORCED_MODES = [
  'setup-settlement', 'setup-road', 'move-robber', 'raze-city',
  'desert-pick', 'desert-place', 'knight-displace',
];
// 捨てる枚数を数える形のダイアログ(器を添えて開く)
/** @type {CountingDialogType[]} */
const COUNTING_DIALOGS = ['discard', 'weddingGift', 'merchantPick'];

/** @param {DialogType} t @returns {t is CountingDialogType} */
const isCounting = (t) => COUNTING_DIALOGS.includes(/** @type {CountingDialogType} */ (t));

const zeroCounts = () => ({
  wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0,
  // 都市と騎士では商品も捨て札の対象(手札上限に数えるため)
  cloth: 0, coin: 0, paper: 0,
});

// 開いているダイアログがその種類なら返す。違うもの・閉じているときは null。
// ボタンを出したダイアログと、押したときに開いているダイアログがずれても落ちない
/**
 * @template {DialogType} T
 * @param {UiState} ui
 * @param {T} type
 * @returns {DialogOf<T> | null}
 */
export function dialogOf(ui, type) {
  return ui.dialog?.type === type ? /** @type {DialogOf<T>} */ (ui.dialog) : null;
}

// 対戦を始めるときの、まっさらな入力の状態
/** @returns {UiState} */
export function freshUi() {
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
    shipFrom: null, // 船の移動元
    progIndex: null, // 使用中の進歩カード
    dialog: null,
    toast: null,
    highlights: {},
    selected: null,
    route: [], // 最長交易路の光
    signs: [], // 最長交易路・最大騎士力の札
    expandedPlayer: null, // モバイルのプレイヤーチップ展開
    unlocked: [], // 直前の対戦で新しく解除した実績(勝敗ダイアログで出す)
  };
}

// ui を state に合わせて書き換える(その場で直す)。
// onEnded は決着したときに1度だけ呼ぶ ── 戦績を残すのは main.js の仕事。
/**
 * @param {GameState} state
 * @param {UiState} ui
 * @param {Pid} human
 * @param {() => void} [onEnded]
 */
export function syncUi(state, ui, human, onEnded = () => {}) {
  const aw = state.awaiting;
  const forced = FORCED_MODES.includes(ui.mode);

  if (state.phase === 'ended') {
    ui.mode = 'idle';
    ui.pending = null;
    onEnded();
    if (ui.dialog?.type !== 'winner') ui.dialog = { type: 'winner' };
    return;
  }

  const mine = aw?.players.includes(human) ? aw : null;
  const keep = mine ? DIALOG_FOR_AWAITING[mine.type] : null;
  // 自分の割り込みかどうかに関わらず、今の割り込みに合わないものは閉じる
  if (ui.dialog && INTERRUPT_DIALOGS.includes(ui.dialog.type) && ui.dialog.type !== keep) ui.dialog = null;

  // オンラインでは応答を送ってからサーバーの state が届くまで間がある。
  // その間は同じ割り込みを見ているので、ダイアログや入力モードを開き直さない
  // (開き直すと二重に手を出せてしまい、捨て札が 0 枚に戻って見える)。
  const replied = mine != null && ui.sentAwaiting === mine;

  if (mine && !replied) {
    const wantMode = MODE_FOR_AWAITING[mine.type];
    if (wantMode === 'setup-settlement' && !['setup-settlement', 'setup-road'].includes(ui.mode)) {
      ui.mode = 'setup-settlement';
      ui.pending = null;
      ui.pendingVertex = null;
      ui.setupPiece = 'road';
    } else if (wantMode && wantMode !== 'setup-settlement' && ui.mode !== wantMode) {
      ui.mode = wantMode;
      ui.pending = null;
    }
    if (keep && keep !== 'steal' && ui.dialog?.type !== keep) {
      ui.dialog = isCounting(keep)
        ? { type: keep, counts: zeroCounts() }
        : { type: keep };
    }
  } else if (!mine && forced) {
    ui.mode = 'idle';
    ui.pending = null;
    ui.pendingVertex = null;
    ui.setupPiece = 'road';
  }
}
