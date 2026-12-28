// @ts-check
// 部屋のロジック(トランスポート非依存)
// WebSocket にも Durable Object にも依存しないので node --test で直接検証できる。
// Durable Object(room-do.js)とローカル開発サーバーはこのクラスを包むだけ。
//
// 権威はサーバー側にある: クライアントは「自分の席のアクション」を送るだけで、
// 合法性の判定と乱数は全てここで行い、席ごとに伏せた状態を配る。

/**
 * @import {
 *   Action, Decor, DiceMode, Difficulty, GameState, LobbyInfo, Pid, Player, RoomData,
 *   RoomKind, RoomPhase, RoomSettings, Seat,
 * } from '../src/types.d.ts'
 */

import { createGame, isMode } from '../src/state.js';
import { keysOf } from '../src/typed.js';
import { dispatch, validateAction } from '../src/actions.js';
import { chooseAction } from '../src/ai/cpu-player.js';
import { totalCards } from '../src/rules/build.js';
import { WALK_SEATS } from '../src/minigame/remote-st.js';
import { cleanSpecies, DEFAULT_SPECIES } from '../src/minigame/species.js';
import { cleanHat } from '../src/minigame/hats.js';
import { DECOR_MAX, cleanDecorId, cleanLook } from '../src/minigame/decor.js';
import { secretU32, secretShuffle } from './secret-rng.js';

/** 手や設定を受けた結果。error があれば断った理由 */
/** @typedef {{ error?: string, ok?: true, action?: Action }} Result */
/** 参加の頼み。通信から来た値のまま(中身は join が掃除する) */
/** @typedef {{ clientId?: string, name?: unknown, look?: unknown, hat?: unknown, decor?: unknown }} JoinRequest */

export const MAX_SEATS = 4;
// 散策部屋(同じ島をみんなで歩く)は対戦の席数に縛られないので多めに取る。
// 増やすほど毎 tick に配る中身が大きくなるので、際限なくは広げないこと。
// 実際の数は画面(案内文・名簿・色)と揃える必要があるので、共有の
// remote-st.js に置いてある。
export const WALK_MAX_SEATS = WALK_SEATS;
export const MIN_PLAYERS = 2;
// 観戦できる人数。手が進むたびに盤まるごとを人数ぶん配るので、際限なくは増やさない
export const MAX_WATCHERS = 8;
// 観戦者の「席」。どの席でもないので、誰の手札も開かない
export const WATCH_SEAT = -1;
// 部屋の種類。対戦は権威をサーバーが持つが、散策は「島の種と名簿」だけを配る
/** @type {RoomKind[]} */
export const KINDS = ['game', 'walk'];
// 無操作が続いた部屋を切断するまで。開いたままの部屋は
// サーバーが常駐し続けて無料枠を食うため、放置を自動で畳む。
export const IDLE_DISCONNECT_MS = 60 * 60 * 1000;
// 紛らわしい文字(I/O/0/1)を除いた合言葉用の英字
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 4;

/** @type {Difficulty[]} */
const DIFFICULTIES = ['easy', 'normal', 'hard'];
/** @type {DiceMode[]} */
const DICE_MODES = ['balanced', 'random'];

/**
 * @template T
 * @param {T[]} list
 * @param {unknown} v
 * @returns {v is T}
 */
const isOneOf = (list, v) => list.includes(/** @type {any} */ (v));

// 山札の中身を伏せて、枚数だけ残す
/** @type {<T>(pile: T[]) => T[]} */
const facedown = (pile) => /** @type {any} */ (pile.map(() => null));

// 他人のプレイヤー情報から隠し情報を落とす。
// 資源と商品は「枚数だけ公開・内訳は非公開」なので、中身を 0 にして
// 実際の枚数を hiddenCards として渡す(totalCards がこれを見る)。
// hidden: true は「この手札は伏せられている」目印で、クライアント側の
// 先読み判定(相手が出せるか)を通すために使う。最終判定はサーバーが持つ。
/**
 * @param {Player} p
 * @param {{ hand?: boolean, progress?: boolean }} [opts]
 * @returns {Player}
 */
function maskPlayer(p, { hand = false, progress = false } = {}) {
  /** @type {<K extends string>(obj: Record<K, number>) => Record<K, number>} */
  const zero = (obj) => /** @type {any} */ (
    Object.fromEntries(Object.keys(obj).map((k) => [k, 0]))
  );
  const masked = { ...p };
  if (!hand) {
    masked.hidden = true;
    masked.hiddenCards = totalCards(p);
    masked.resources = zero(p.resources);
    if (p.commodities) masked.commodities = zero(p.commodities);
  }
  // 伏せた札は種類が 'hidden' になる。枚数だけが本物
  masked.devCards = /** @type {any[]} */ (p.devCards.map(() => ({ type: 'hidden' })));
  if (!progress) {
    masked.progressCards = /** @type {any[]} */ (
      p.progressCards.map(() => ({ id: 'hidden', deck: 'hidden' }))
    );
  }
  return masked;
}

// 「相手の手札を見て選ぶ」カードで、選ぶ本人にだけ開く範囲。
// 覗ける中身を awaiting.context に入れると全員に配信されてしまうので、
// 誰の何を開くかだけを見て、この席の配信でだけ伏せを外す。
/**
 * @param {GameState} state
 * @param {Pid} seat
 */
function revealFor(state, seat) {
  const aw = state.awaiting;
  if (!aw || !aw.players.includes(seat)) return null;
  if (aw.type === 'merchantPick') return { target: aw.context.target, hand: true };
  if (aw.type === 'spyPick') return { target: aw.context.target, progress: true };
  return null;
}

export function makeRoomCode(rand = Math.random) {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    s += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  }
  return s;
}

/** @param {unknown} code */
export function normalizeRoomCode(code) {
  return String(code ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LENGTH);
}

/**
 * @param {unknown} name
 * @param {string} fallback
 */
function sanitizeName(name, fallback) {
  // 名前は相手の画面にそのまま差し込まれるので、HTML の記号は落とす
  const s = String(name ?? '').replace(/[<>&"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
  return s || fallback;
}

// 名簿に乗せる飾り。知らない品・数でない座標・多すぎるぶんは落とす。
// **配る前にここを通す**(クライアントの sanitizeDecor と同じ役どころ)。
/**
 * @param {unknown} list
 * @returns {Decor[]}
 */
function cleanDecor(list) {
  if (!Array.isArray(list)) return [];
  const num = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  /** @type {Decor[]} */
  const out = [];
  for (const d of list) {
    if (out.length >= DECOR_MAX) break;
    const id = cleanDecorId(d?.id);
    const x = num(d?.x);
    const z = num(d?.z);
    if (!id || x == null || z == null) continue;
    const v = cleanLook(id, d?.v);
    out.push({ id, x, z, f: num(d?.f) ?? 0, ...(v ? { v } : {}) });
  }
  return out;
}

export class RoomCore {
  // kind: 'game'(対戦)/ 'walk'(散策)。
  // 散策部屋は対戦を始めないので phase はずっと 'lobby' のまま。島は
  // 「種(seed)+ 島の種類(settings.mode)」から各自が同じものを生成するので、
  // サーバーは盤面も状態も一切持たない(配るのは名簿と位置だけ)。
  // secret: 出目と山札に使う乱数(secret-rng.js)。テストだけが差し替える。
  /**
   * @param {{
   *   code?: string, kind?: RoomKind, seed?: number | null,
   *   rand?: () => number, secret?: () => number,
   * }} [opts]
   */
  constructor({
    code = 'ROOM', kind = 'game', seed = null, rand = Math.random, secret = secretU32,
  } = {}) {
    this.code = code;
    this.kind = KINDS.includes(kind) ? kind : 'game';
    this.rand = rand;
    this.secret = secret;
    this.seed = seed ?? Math.floor(rand() * 1e9);
    this.maxSeats = this.kind === 'walk' ? WALK_MAX_SEATS : MAX_SEATS;
    /** @type {RoomPhase} */
    this.phase = 'lobby'; // 'lobby' | 'playing'
    /** @type {(Seat | null)[]} */
    this.seats = Array(this.maxSeats).fill(null); // { clientId, name, online } | null(=CPU席)
    /**
     * 観戦者(合鍵 → 名前)。席を持たないので、進行・放置の判定・保存のどれにも数えない
     * @type {Map<string, string>}
     */
    this.watchers = new Map();
    /** @type {string | null} */
    this.hostId = null;
    /** @type {RoomSettings} */
    this.settings = { mode: 'base', difficulty: 'normal', cpuFill: true, diceMode: 'random' };
    /** @type {GameState | null} */
    this.state = null;
    this.version = 0; // 状態を配るたびに増える(クライアントの取りこぼし検出用)
    /** @type {Action | null} */
    this.lastAction = null; // 直前に適用されたアクション(演出の再生用)
    // 最後に「人が操作した」時刻。接続維持の ping や CPU の自動進行は含めない
    // ── 放置された部屋を見分けるのが目的なので、人の意思がある操作だけを数える。
    this.lastActivityAt = Date.now();
  }

  // 人の操作があったことを記録する
  touch(now = Date.now()) {
    this.lastActivityAt = now;
  }

  idleMs(now = Date.now()) {
    return now - this.lastActivityAt;
  }

  isIdle(now = Date.now(), limit = IDLE_DISCONNECT_MS) {
    return this.idleMs(now) >= limit;
  }

  // ---- 席 ----

  /**
   * @param {string | undefined} clientId
   */
  seatOf(clientId) {
    return this.seats.findIndex((s) => s && s.clientId === clientId);
  }

  occupiedSeats() {
    return this.seats.filter(Boolean).length;
  }

  // 参加(再接続なら元の席に戻る)
  // look: 散策部屋での「すがた」(species.js の番号)。名前と同じく
  // 変わらない値なので、位置とは別に名簿へ乗せる(毎フレーム送らない)。
  /**
   * @param {JoinRequest} who
   * @returns {{ error: string, seat?: undefined } | { error?: undefined, seat: number, rejoined: boolean }}
   */
  join({ clientId, name, look, hat, decor }) {
    if (!clientId) return { error: '不正な参加者です' };
    this.touch();
    const existing = this.seatOf(clientId);
    const mine = this.seats[existing];
    if (mine) {
      mine.online = true;
      if (name) mine.name = sanitizeName(name, mine.name);
      if (look != null) mine.look = cleanSpecies(look);
      if (hat !== undefined) mine.hat = cleanHat(hat);
      if (decor !== undefined) mine.decor = cleanDecor(decor);
      if (this.hostId == null) this.hostId = clientId;
      return { seat: existing, rejoined: true };
    }
    if (this.phase === 'playing') {
      return { error: '対戦がすでに始まっています。同じ合言葉で「観戦する」から見られます' };
    }
    const seat = this.seats.findIndex((s) => s === null);
    if (seat < 0) {
      return { error: this.kind === 'walk' ? '部屋が満席です' : '部屋が満席です。同じ合言葉で「観戦する」から見られます' };
    }
    this.watchers.delete(clientId);   // 観戦から席へ移った
    this.seats[seat] = {
      clientId,
      name: sanitizeName(name, `プレイヤー${seat + 1}`),
      look: look == null ? DEFAULT_SPECIES : cleanSpecies(look),
      // かぶりもの(店で買う見た目の品。hats.js)。すがたと同じ扱いで
      // 名簿に乗せる ── 毎フレーム送る値ではない
      hat: cleanHat(hat),
      // 島に置いた飾り。**数も中身も必ず掃除する** ── そのまま名簿に乗せて
      // 全員へ配るので、ここを通さないと1人が部屋じゅうを埋められる
      decor: cleanDecor(decor),
      online: true,
    };
    if (this.hostId == null) this.hostId = clientId;
    return { seat, rejoined: false };
  }

  // 観戦する。席には着かないので、対戦が始まっていても満席でも入れる。
  // 席を持っている人(切れて戻ってきた人)は、観戦ではなく元の席へ戻す。
  /**
   * @param {JoinRequest} who
   * @returns {{ error: string, seat?: undefined } | { error?: undefined, seat: number, rejoined: boolean }}
   */
  watch({ clientId, name }) {
    if (!clientId) return { error: '不正な参加者です' };
    if (this.seatOf(clientId) >= 0) return this.join({ clientId, name });
    if (this.kind === 'walk') return { error: '散策の部屋は観戦できません。「この部屋に入る」で入ってください' };
    // 合言葉を間違えると空の部屋に着く。黙って待たせず、間違いだと伝える
    if (!this.occupiedSeats()) return { error: 'この合言葉の対戦は見つかりません' };
    const rejoined = this.watchers.has(clientId);
    if (!rejoined && this.watchers.size >= MAX_WATCHERS) {
      return { error: `観戦は${MAX_WATCHERS}人までです` };
    }
    this.watchers.set(clientId, sanitizeName(name, '観戦者'));
    return { seat: WATCH_SEAT, rejoined };
  }

  /** @param {string | undefined} clientId */
  isWatcher(clientId) {
    return clientId != null && this.watchers.has(clientId);
  }

  // すがたを変える。島に入ったあとでも変えてよい(相手の画面で作り直される)
  // 置いた飾りを配る。位置と違って変わらない値なので、名簿のほうに乗せる
  /**
   * @param {string | undefined} clientId
   * @param {unknown} decor
   */
  setDecor(clientId, decor) {
    const seat = this.seatOf(clientId);
    const mine = this.seats[seat];
    if (!mine) return { error: '席がありません' };
    mine.decor = cleanDecor(decor);
    this.touch();
    return { seat, decor: mine.decor };
  }

  /**
   * @param {string | undefined} clientId
   * @param {unknown} look
   * @param {unknown} hat
   */
  setLook(clientId, look, hat) {
    const seat = this.seatOf(clientId);
    const mine = this.seats[seat];
    if (!mine) return { error: '席がありません' };
    mine.look = cleanSpecies(look);
    // hat を送ってこない古い版の相手もいる。**undefined は「変えない」**
    // (null は「ぬいだ」なので、ここを ?? でまとめると脱げなくなる)
    if (hat !== undefined) mine.hat = cleanHat(hat);
    this.touch();
    return { seat, look: mine.look, hat: mine.hat ?? null };
  }

  // 切断。対戦中は席を残し(再接続で復帰)、ロビーなら席を空ける。
  /**
   * @param {string | undefined} clientId
   */
  disconnect(clientId) {
    if (clientId && this.watchers.delete(clientId)) return;
    const seat = this.seatOf(clientId);
    const mine = this.seats[seat];
    if (!mine) return;
    if (this.phase === 'playing') {
      mine.online = false;
    } else {
      this.seats[seat] = null;
    }
    if (this.hostId === clientId) this.hostId = this._nextHost();
  }

  _nextHost() {
    const s = this.seats.find((x) => x && x.online);
    return s ? s.clientId : null;
  }

  /**
   * @param {string | undefined} clientId
   */
  isHost(clientId) {
    return this.hostId != null && this.hostId === clientId;
  }

  // 誰も繋がっていない(部屋を畳んでよい)
  isDeserted() {
    return !this.seats.some((s) => s && s.online);
  }

  // ---- 設定と開始(ホストのみ)----

  /**
   * @param {string | undefined} clientId
   * @param {Partial<RoomSettings> | undefined} patch
   * @returns {Result}
   */
  setSettings(clientId, patch) {
    if (!this.isHost(clientId)) return { error: 'ホストのみ変更できます' };
    this.touch();
    if (this.phase !== 'lobby') return { error: '対戦中は変更できません' };
    const next = { ...this.settings };
    // 散策部屋で変えられるのは島の種類だけ。難度も CPU も関係がない
    if (this.kind === 'walk') {
      if (isMode(patch?.mode)) {
        next.mode = patch.mode;
        // 島の種類を変えたら島も別物にする(同じ種のまま形だけ変わると紛らわしい)
        this.seed = Math.floor(this.rand() * 1e9);
      }
      this.settings = next;
      return { ok: true };
    }
    if (isMode(patch?.mode)) next.mode = patch.mode;
    const { difficulty, diceMode } = patch ?? {};
    if (isOneOf(DIFFICULTIES, difficulty)) next.difficulty = difficulty;
    if (typeof patch?.cpuFill === 'boolean') next.cpuFill = patch.cpuFill;
    if (isOneOf(DICE_MODES, diceMode)) next.diceMode = diceMode;
    this.settings = next;
    return { ok: true };
  }

  /**
   * @param {string | undefined} clientId
   * @returns {Result}
   */
  start(clientId) {
    if (this.kind === 'walk') return { error: '散策部屋に開始はありません' };
    if (!this.isHost(clientId)) return { error: 'ホストのみ開始できます' };
    this.touch();
    if (this.phase !== 'lobby') return { error: 'すでに始まっています' };
    const humans = this.occupiedSeats();
    if (humans < 1) return { error: '参加者がいません' };
    // CPU で埋めない場合は席を詰めて人数を決める
    const playerCount = this.settings.cpuFill ? MAX_SEATS : humans;
    if (playerCount < MIN_PLAYERS) {
      return { error: `${MIN_PLAYERS}人以上で開始できます(CPUを入れると1人でも可)` };
    }
    if (!this.settings.cpuFill) this._compactSeats();

    const names = [];
    for (let i = 0; i < playerCount; i++) {
      names.push(this.seats[i]?.name ?? `CPU ${i}`);
    }
    // humanIndex: -1 で全員CPUとして作り、着席している席だけ人間に変える
    const state = createGame({
      seed: this.seed,
      playerCount,
      humanIndex: -1,
      names,
      mode: this.settings.mode,
      difficulty: this.settings.difficulty,
      diceMode: this.settings.diceMode,
    });
    this.state = state;
    this._reshuffleSecrets(state);
    for (let i = 0; i < playerCount; i++) {
      state.players[i].isCPU = !this.seats[i];
    }
    // 使わない席は空ける
    for (let i = playerCount; i < MAX_SEATS; i++) this.seats[i] = null;
    this.phase = 'playing';
    this.version++;
    this.lastAction = null;
    return { ok: true };
  }

  // 山札を部屋の種と無関係に切り直す。createGame は盤面も山札も同じ種から
  // 作るので、そのままだと盤面(公開)から山札の並びまで分かってしまう。
  /** @param {GameState} state */
  _reshuffleSecrets({ bank }) {
    bank.devDeck = secretShuffle(bank.devDeck, this.secret);
    if (bank.fishPool) bank.fishPool = secretShuffle(bank.fishPool, this.secret);
    const decks = bank.progressDecks;
    if (decks) for (const k of keysOf(decks)) decks[k] = secretShuffle(decks[k], this.secret);
  }

  _compactSeats() {
    const filled = this.seats.filter(Boolean);
    for (let i = 0; i < this.maxSeats; i++) this.seats[i] = filled[i] ?? null;
  }

  // ---- アクション ----

  // クライアントからの手。自分の席の手しか出せない。
  /**
   * @param {string | undefined} clientId
   * @param {Action} action
   * @returns {Result}
   */
  submitAction(clientId, action) {
    if (this.kind === 'walk') return { error: '散策部屋では手を出せません' };
    if (this.phase !== 'playing') return { error: '対戦が始まっていません' };
    const seat = this.seatOf(clientId);
    if (seat < 0) return { error: '観戦者は操作できません' };
    if (!action || typeof action !== 'object') return { error: '不正なアクションです' };
    if (action.player !== seat) return { error: '他のプレイヤーの手は出せません' };
    this.touch();
    return this._apply(action);
  }

  /**
   * @param {Action} action
   * @returns {Result}
   */
  _apply(action) {
    const { state } = this;
    if (!state) return { error: '対戦が始まっていません' };
    const err = validateAction(state, action);
    if (err) return { error: err };
    try {
      // 乱数の状態は1手ごとに入れ替える。使い回すと、公開された出目の並びから
      // 状態を割り出して先の出目を読める
      this.state = dispatch({ ...state, rng: this.secret() }, action);
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
    this.version++;
    this.lastAction = action;
    return { ok: true, action };
  }

  // ---- 自動進行(CPU席 + 切断中の席)----

  // サーバーが代わりに打つべきプレイヤー(いなければ null)
  autoPlayer() {
    const { state } = this;
    if (this.phase !== 'playing' || !state || state.phase === 'ended') return null;
    const isAuto = (/** @type {Pid} */ pid) => !this.seats[pid]?.online;
    if (state.awaiting) {
      return state.awaiting.players.find(isAuto) ?? null;
    }
    const cur = state.currentPlayer;
    return isAuto(cur) ? cur : null;
  }

  // 自動プレイを1手進める。進めたら { ok, action }、対象がいなければ null。
  /**
   * @returns {Result | null}
   */
  stepAuto() {
    const { state } = this;
    const pid = this.autoPlayer();
    if (pid == null || !state) return null;
    const action = chooseAction(state, pid);
    if (!action) return null;
    const res = this._apply(action);
    if (res.error) {
      // 打てない手が返った場合は手番終了で復帰を試みる(ローカル戦と同じ安全弁)
      const fallback = this._apply({ type: 'END_TURN', player: pid });
      return fallback.error ? null : fallback;
    }
    return res;
  }

  // ---- 配信用の見え方 ----

  // **clientId はここに載せない。** 再接続で席に戻るための合鍵なので、
  // 配ると誰でもその人になりすませる。誰がホストかは席番号で伝える。
  /**
   * @returns {LobbyInfo}
   */
  lobbyInfo() {
    return {
      code: this.code,
      kind: this.kind,
      // 散策部屋は、この種と島の種類から各自が同じ島を作る。
      // 盤面そのものを配るより、はるかに軽い。
      seed: this.kind === 'walk' ? this.seed : undefined,
      phase: this.phase,
      hostSeat: this.seats.findIndex((s) => s && s.clientId === this.hostId),
      settings: { ...this.settings },
      seats: this.seats.map((s, i) => ({
        seat: i,
        name: s ? s.name : null,
        look: s ? (s.look ?? DEFAULT_SPECIES) : DEFAULT_SPECIES,
        hat: s ? (s.hat ?? null) : null,
        decor: s ? (s.decor ?? []) : [],
        online: s ? s.online : false,
        occupied: !!s,
      })),
      // 誰が見ているかは、対戦している人にも伝える(黙って覗かれない)
      watchers: [...this.watchers.values()],
    };
  }

  // seat から見た状態。他人の手札と山札・乱数種は伏せる。
  // 観戦者(WATCH_SEAT)はどの席でもないので、全員の手札が伏せられる。
  // 決着後は全公開(隠し勝利点を含む最終得点を正しく出すため)。
  /**
   * @param {Pid} seat
   * @returns {GameState | null}
   */
  viewFor(seat) {
    if (!this.state) return null;
    const full = this.state;
    if (full.phase === 'ended') return full;
    const reveal = revealFor(full, seat);
    const decks = full.bank.progressDecks;
    return {
      ...full,
      rng: 0, // 未来の出目を予測させない
      // バランスダイスの山札も中身は伏せる(残り枚数は公開情報なので長さは保つ)
      diceDeck: Array.isArray(full.diceDeck) ? facedown(full.diceDeck) : [],
      bank: {
        ...full.bank,
        devDeck: facedown(full.bank.devDeck),
        // 魚トークンの山も中身は伏せる(残り枚数は公開。手元の魚は公開情報なので伏せない)
        fishPool: full.bank.fishPool ? facedown(full.bank.fishPool) : null,
        progressDecks: decks && {
          trade: facedown(decks.trade),
          politics: facedown(decks.politics),
          science: facedown(decks.science),
        },
      },
      players: full.players.map((p) => {
        if (p.id === seat) return p;
        if (reveal && reveal.target === p.id) return maskPlayer(p, reveal);
        return maskPlayer(p);
      }),
    };
  }

  // 保存・復元(Durable Object の再起動をまたぐ)
  /**
   * @returns {RoomData}
   */
  toJSON() {
    return {
      code: this.code,
      kind: this.kind,
      seed: this.seed,
      phase: this.phase,
      seats: this.seats,
      hostId: this.hostId,
      settings: this.settings,
      state: this.state,
      version: this.version,
      lastActivityAt: this.lastActivityAt,
    };
  }

  /**
   * @param {RoomData} data
   */
  static fromJSON(data) {
    const room = new RoomCore({ code: data.code, kind: data.kind, seed: data.seed });
    room.phase = data.phase;
    room.seats = data.seats;
    room.hostId = data.hostId;
    room.settings = data.settings;
    room.state = data.state;
    room.version = data.version ?? 0;
    room.lastActivityAt = data.lastActivityAt ?? Date.now();
    // 復元直後は全員切断扱い(再接続を待つ)
    for (const s of room.seats) if (s) s.online = false;
    return room;
  }
}
