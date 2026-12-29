// 盤・手・通信の形。**ここが唯一の定義。**
//
// 実行されるコードは1行も無い(ブラウザもサーバーも読まない)。
// 先頭に `// @ts-check` のあるファイルを `npm run typecheck` が、この形と突き合わせる。
// ビルド工程は増やさない ── 注釈は JSDoc で書き、.js のまま動かす。

// ---- 基本 ----

export type Resource = 'wood' | 'brick' | 'sheep' | 'wheat' | 'ore';
export type Commodity = 'cloth' | 'coin' | 'paper';
export type CardKey = Resource | Commodity;
export type Track = 'trade' | 'politics' | 'science';
export type Mode = 'base' | 'cak' | 'dragon' | 'fish' | 'sea';
export type Difficulty = 'easy' | 'normal' | 'hard';
export type DiceMode = 'random' | 'balanced';
export type Terrain =
  | 'forest' | 'pasture' | 'field' | 'hill' | 'mountain' | 'desert' | 'lake' | 'sea' | 'gold';
export type PortType = '3:1' | Resource;
export type Piece = 'road' | 'ship';
export type DevCardType = 'knight' | 'vp' | 'roadBuilding' | 'yearOfPlenty' | 'monopoly';

/** 席の番号(0 から)。画面側の「自分の席」だけは、観戦中に -1 になる */
export type Pid = number;
/** 'q,r' */
export type HexId = string;
/** 接する3ヘックスを '|' でつないだもの */
export type VertexId = string;
/** 両端の頂点を '&' でつないだもの */
export type EdgeId = string;

/** 何を何枚。書いていない種類は0枚 */
export type Cards = Partial<Record<CardKey, number>>;
export type Cost = Partial<Record<Resource, number>>;
/** 席ごとの数 */
export type PerPlayer = Record<Pid, number>;
/** 断る理由。null なら合法 */
export type Verdict = string | null;

// ---- 盤 ----

export interface Hex { q: number; r: number; terrain: Terrain; token: number | null }
export interface Port { edgeId: EdgeId; type: PortType }

export interface Board {
  hexIds: HexId[];
  hexes: Record<HexId, Hex>;
  robber: HexId;
  ports: Port[];
  /** 数字を入れ替えた回数(描画の作り直しの目印) */
  version?: number;
  /** 漁師たち */
  fisheries?: { edgeId: EdgeId; number: number }[];
  lake?: HexId;
  /** 航海者たち。islandOf は陸ヘックス → 島番号(0 が本島) */
  islandOf?: Record<HexId, number>;
  pirate?: HexId;
}

export interface EdgeInfo { v: [VertexId, VertexId]; hexes: HexId[]; x: number; y: number }

// ---- 人と銀行 ----

export interface DevCard { type: DevCardType; boughtTurn: number }
export interface ProgressCard { id: string; deck: Track; boughtTurn: number }
export type FishToken = number | 'shoe';

export interface Player {
  id: Pid;
  name: string;
  isCPU: boolean;
  resources: Record<Resource, number>;
  devCards: DevCard[];
  knightsPlayed: number;
  offerCooldown: number;
  commodities: Record<Commodity, number>;
  improvements: Record<Track, number>;
  progressCards: ProgressCard[];
  progressVP: number;
  defenderPoints: number;
  treasures: number;
  fish: FishToken[];
  islands: number[];
  /** オンラインで他人を見ているとき。内訳は0に伏せられ、枚数だけが hiddenCards に入る */
  hidden?: boolean;
  hiddenCards?: number;
}

export interface Bank {
  resources: Record<Resource, number>;
  devDeck: DevCardType[];
  commodities: Record<Commodity, number>;
  /** 都市と騎士だけ */
  progressDecks: Record<Track, string[]> | null;
  /** 漁師たちだけ */
  fishPool: FishToken[] | null;
}

export interface Building { player: Pid; type: 'settlement' | 'city' }
export interface Road { player: Pid }
export interface Ship { player: Pid; builtTurn: number }
export interface Knight { player: Pid; level: number; active: boolean; activatedTurn: number }

/** 追い出された騎士(行き先は持ち主が選ぶ) */
export interface Displaced { owner: Pid; level: number; spots: VertexId[] }

/** 手番のあいだだけの印。手番が替わると作り直す */
export interface TurnFlags {
  rolled: boolean;
  playedDev: boolean;
  movedShip?: boolean;
  offers?: number;
  /** 進歩カード: 決めた出目 / 2:1 で出せる札 / 改良1枚引き / 追い出した騎士 */
  alchemist?: [number, number];
  fleet?: CardKey;
  crane?: boolean;
  displaced?: Displaced | null;
}

// ---- 割り込み(誰かの返事を待っている)----

interface Wait<T extends string, C> { type: T; players: Pid[]; context: C }
/** 蛮族襲来で後回しにした出目 */
interface PendingRoll { pendingTotal: number; roller: Pid }
interface TradeTerms { from: Pid; give: Cards; receive: Cards }

export type Awaiting =
  | Wait<'setupPlacement', { round: number }>
  | Wait<'discard', { required: PerPlayer; cause: 'seven' | 'saboteur' }>
  | Wait<'moveRobber', { cause: 'seven' | 'knight' }>
  | Wait<'barbarianDefense', PendingRoll>
  | Wait<'defenderDeck', PendingRoll>
  | Wait<'progressLimit', { thenEndTurn?: boolean }>
  | Wait<'weddingGift', { to: Pid }>
  | Wait<'harborGive', { to: Pid; resource: Resource }>
  | Wait<'deserterPick', { to: Pid }>
  | Wait<'deserterPlace', { level: number }>
  | Wait<'knightDisplace', { level: number; spots: VertexId[] }>
  | Wait<'tradeOffer', TradeTerms & { replies: Record<Pid, boolean> }>
  | Wait<'tradeChoose', TradeTerms & { accepted: Pid[] }>
  | Wait<'aqueduct', Record<string, never>>
  | Wait<'goldChoice', { left: PerPlayer }>
  | Wait<'merchantPick', { target: Pid; count: number }>
  | Wait<'spyPick', { target: Pid }>;

export type AwaitingType = Awaiting['type'];
export type AwaitingOf<T extends AwaitingType> = Extract<Awaiting, { type: T }>;

// ---- ゲームの状態 ----

export interface GameState {
  seed: number;
  mode: Mode;
  difficulty: Difficulty;
  /** 乱数の状態。使うたびに書き換える */
  rng: number;
  phase: 'setup' | 'main' | 'ended';
  turn: number;
  currentPlayer: Pid;
  awaiting: Awaiting | null;
  setup: { queue: { player: Pid; round: number }[]; index: number };
  board: Board;
  buildings: Record<VertexId, Building>;
  roads: Record<EdgeId, Road>;
  ships: Record<EdgeId, Ship>;
  players: Player[];
  bank: Bank;
  dice: [number, number] | null;
  diceCounts: number[];
  diceMode: DiceMode;
  diceDeck: [number, number][];
  eventDie: 'ship' | Track | null;
  turnFlags: TurnFlags;
  longestRoad: { player: Pid | null; length: number };
  largestArmy: { player: Pid | null; count: number };
  knights: Record<VertexId, Knight>;
  merchant: { hexId: HexId; player: Pid } | null;
  dragon: { nestHex: HexId } | null;
  towers: Record<VertexId, Pid>;
  burned: Record<HexId, number>;
  walls: Record<VertexId, Pid>;
  barbarians: { position: number };
  metropolis: Record<Track, VertexId | null>;
  winner: Pid | null;
  /** 勝利点を既定から変えた対戦(はじめての対戦)だけにある */
  goal?: number;
  log: string[];
}

// ---- 手 ----

export interface RoadBuildingParams { edges: EdgeId[]; pieces?: (Piece | null)[] }

/** 進歩カードに添える中身。どれを使うかはカードごとに違う(needsParams) */
export interface ProgressParams extends RoadBuildingParams {
  hexId: HexId;
  key: CardKey;
  resource: Resource;
  commodity: Commodity;
  target: Pid;
  edgeId: EdgeId;
  to: EdgeId | null;
  vertexId: VertexId;
  vertices: VertexId[];
  red: number;
  yellow: number;
  /** 発明家: 入れ替える2ヘックス */
  a: HexId;
  b: HexId;
}

export interface DevCardParams extends RoadBuildingParams {
  resources: Resource[];
  resource: Resource;
}

export type FishUse = 'robber' | 'steal' | 'resource' | 'road' | 'dev';
export interface FishParams { target: Pid; resource: Resource; edgeId: EdgeId }

interface Act<T extends string> { type: T; player: Pid }

export type Action =
  | (Act<'PLACE_INITIAL'> & { vertexId: VertexId; edgeId: EdgeId; piece?: Piece })
  | Act<'ROLL_DICE'>
  | Act<'END_TURN'>
  | (Act<'BUILD_ROAD' | 'BUILD_SHIP'> & { edgeId: EdgeId })
  | (Act<'MOVE_SHIP'> & { from: EdgeId; to: EdgeId })
  | (Act<'BUILD_SETTLEMENT' | 'BUILD_CITY' | 'BUILD_TOWER' | 'BUILD_WALL'> & { vertexId: VertexId })
  | Act<'BUY_DEV_CARD'>
  | (Act<'PLAY_DEV_CARD'> & { card: DevCardType; params?: Partial<DevCardParams> })
  | (Act<'TRADE_BANK'> & { give: CardKey; receive: CardKey })
  | (Act<'OFFER_TRADE'> & { give: Cards; receive: Cards })
  | (Act<'RESPOND_TRADE'> & { accept: boolean })
  | (Act<'CHOOSE_TRADE'> & { partner: Pid | null })
  | (Act<'DISCARD'> & { resources: Cards })
  | (Act<'MOVE_ROBBER'> & { hexId: HexId; targetPlayer?: Pid | null })
  // 都市と騎士
  | (Act<'BUILD_KNIGHT' | 'ACTIVATE_KNIGHT' | 'PROMOTE_KNIGHT' | 'CHASE_ROBBER'> & { vertexId: VertexId })
  | (Act<'MOVE_KNIGHT'> & { fromVertexId: VertexId; toVertexId: VertexId })
  | (Act<'BUY_IMPROVEMENT' | 'PICK_DEFENDER_DECK'> & { track: Track })
  | (Act<'PLAY_PROGRESS_CARD'> & { index: number; params?: Partial<ProgressParams> | null })
  | (Act<'DISCARD_PROGRESS' | 'PICK_SPY'> & { index: number })
  | (Act<'RAZE_CITY' | 'PLACE_DISPLACED_KNIGHT' | 'PICK_DESERTER' | 'PLACE_DESERTER'> & { vertexId: VertexId })
  | (Act<'GIVE_HARBOR'> & { commodity: Commodity })
  | (Act<'GIVE_WEDDING' | 'PICK_MERCHANT'> & { cards: Cards })
  | (Act<'PICK_AQUEDUCT' | 'PICK_GOLD'> & { resource: Resource })
  // 漁師たち
  | (Act<'SPEND_FISH'> & { use: FishUse; params?: Partial<FishParams> })
  | (Act<'PASS_SHOE'> & { target: Pid });

export type ActionType = Action['type'];
export type ActionOf<T extends ActionType> = Extract<Action, { type: T }>;

// ---- CPU ----

/** 次に建てたいもの。交易や捨て札は、これに足りるかどうかで決める */
export interface Goal {
  kind: 'city' | 'settlement' | 'ship' | 'road' | 'knight' | 'devCard';
  cost: Cost;
}
/** 進歩カードをいま使う価値と、そのときに添える中身 */
export interface CardScore { score: number; params: Partial<ProgressParams> | null }

// ---- 画面の入力 ----

/** 盤をタップしたときに何を選ぶ場面か */
export type UiMode =
  | 'idle'
  // 割り込みで強いられて入るもの
  | 'setup-settlement' | 'setup-road' | 'move-robber' | 'raze-city'
  | 'desert-pick' | 'desert-place' | 'knight-displace'
  // 自分から入るもの
  | 'build-road' | 'build-ship' | 'build-settlement' | 'build-city'
  | 'build-knight' | 'build-wall' | 'build-tower'
  | 'move-ship' | 'move-ship-to' | 'move-knight' | 'fish-road' | 'play-road-building'
  | 'prog-hex' | 'prog-vertex' | 'prog-edge' | 'prog-hex2' | 'prog-roads'
  | 'prog-knights' | 'prog-moveroad';

export type CountingDialogType = 'discard' | 'weddingGift' | 'merchantPick';

/** 開くときに添えるものが無い、返事のダイアログ */
type PlainReplyType = 'tradeOffer' | 'tradeChoose' | 'aqueduct' | 'gold' | 'defenderDeck'
  | 'progressLimit' | 'harborGive' | 'spyPick';
export type ReplyDialogType = CountingDialogType | PlainReplyType | 'steal';

export type Dialog =
  // 割り込みへの返事
  | { type: CountingDialogType; counts: Record<CardKey, number> }
  | { type: 'steal'; hexId: HexId; targets: Pid[]; pirate: boolean }
  | { type: PlainReplyType }
  // 自分で開くもの
  | { type: 'winner' | 'log' | 'dicelog' | 'improve' | 'monopoly' }
  | { type: 'knight'; vertexId: VertexId }
  | { type: 'yop'; picks: Resource[] }
  | { type: 'fish'; pick: FishUse | null }
  | { type: 'trade'; tab: string; give: CardKey | null; receive: CardKey | null; pgive: Cards; precv: Cards }
  | { type: 'dev-info' | 'prog-info'; index: number }
  | { type: 'prog-commodity' | 'prog-resource' | 'prog-cardkey' | 'prog-player' | 'diplomat'; index: number }
  | { type: 'prog-dice'; index: number; red: number | null; yellow: number | null }
  | { type: 'rules'; tab: string; openAll?: boolean }
  | { type: 'settings'; settings: Record<string, any> };

export type DialogType = Dialog['type'];
type OneDialog<D, T> = D extends { type: infer U } ? T extends U ? Omit<D, 'type'> & { type: T } : never : never;
export type DialogOf<T extends DialogType> = OneDialog<Dialog, T>;

/** 選びかけの場所。どれか1つだけが入る */
export interface Pending { vertexId?: VertexId; edgeId?: EdgeId; hexId?: HexId }

/** 光らせる場所(= いま選べる場所) */
/** 最長交易路・最大騎士力の札。vertexId の上に立てる */
/** tip は、はじめての対戦のおすすめ(count は 1〜3 の番号。0 なら「次はここ」) */
export interface HonorSign { kind: 'road' | 'army' | 'tip'; player: Pid; count: number; vertexId: VertexId }

// ---- はじめての対戦(lesson.js) ----
export interface LessonSpot { vertexId: VertexId; label: string; why: string }
/** 案内の札。act は光らせるボタンの data-act('' なら無し) */
export interface LessonAdvice { head: string; text: string; act?: string; spots?: LessonSpot[] }

export interface Highlights { vertices?: VertexId[]; edges?: EdgeId[]; hexes?: HexId[] }

/** 画面側の状態。対戦の state とは別で、保存も送信もしない(main.js の freshUi が作る) */
export interface UiState {
  mode: UiMode;
  pending: Pending | null;
  /** 初期配置で選んだ開拓地と、一緒に置く駒 */
  pendingVertex: VertexId | null;
  setupPiece: Piece;
  /** 街道建設・外交官の移設 */
  pendingEdges: EdgeId[];
  pendingPieces: Piece[];
  roadPiece: Piece;
  /** 発明家 */
  pendingHexes: HexId[];
  /** 鍛冶屋 */
  pendingVertices: VertexId[];
  /** オンラインで返事を送った割り込み(返信待ち) */
  sentAwaiting: Awaiting | null;
  knightFrom: VertexId | null;
  shipFrom: EdgeId | null;
  /** 使っている進歩カードの、手札での位置 */
  progIndex: number | null;
  dialog: Dialog | null;
  toast: string | null;
  highlights: Highlights;
  /** 盤で光らせる最長交易路(たどった順)。選べる場所ではない */
  route: EdgeId[];
  /** 盤に立てる札 */
  signs: HonorSign[];
  selected: Pending | null;
  expandedPlayer: Pid | null;
  unlocked: string[];
}

/** 候補の中からタップした場所を拾う(2D と 3D で実装が違う) */
export type Pick = (kind: 'vertex' | 'edge' | 'hex', candidates: string[]) => string | null;

// ---- 進歩カードの定義 ----

export interface ProgressCardDef {
  deck: Track;
  count: number;
  name: string;
  icon: string;
  desc: string;
  needsParams: string | null;
  /** 引いた瞬間に公開されて得点になる */
  vp?: boolean;
  /** ダイスを振る前にだけ使える */
  preRoll?: boolean;
  /**
   * 使えるか。**params は通信から来た値のまま**なので、型は当てにせず
   * 必ず `params?.x` で読んで確かめる
   */
  validate(state: GameState, pid: Pid, params: ProgressParams): Verdict;
  play(state: GameState, pid: Pid, params: ProgressParams): void;
  /** 相手に選択を返すカードが立てる割り込み */
  awaitAfterPlay?(state: GameState, pid: Pid, params: ProgressParams): Awaiting | null;
}

// ---- オンライン対戦 ----

export type RoomKind = 'game' | 'walk';
export type RoomPhase = 'lobby' | 'playing';

export interface RoomSettings {
  mode: Mode;
  difficulty: Difficulty;
  cpuFill: boolean;
  diceMode: DiceMode;
}

/** 島に置いた飾り。v は柄 */
export interface Decor { id: string; x: number; z: number; f: number; v?: number }

/** サーバーが持つ席。**clientId は再接続の合鍵なので、外へ配らない** */
export interface Seat {
  clientId: string;
  name: string;
  look?: number;
  hat?: string | null;
  decor?: Decor[];
  online: boolean;
}

/** 名簿として配る席 */
export interface LobbySeat {
  seat: number;
  name: string | null;
  look: number;
  hat: string | null;
  decor: Decor[];
  online: boolean;
  occupied: boolean;
}

export interface LobbyInfo {
  code: string;
  kind: RoomKind;
  /** 散策部屋だけ。各自がこの種から同じ島を作る */
  seed?: number;
  phase: RoomPhase;
  hostSeat: number;
  settings: RoomSettings;
  seats: LobbySeat[];
  /** 観戦している人の名前 */
  watchers: string[];
}

/** 保存する部屋の中身(Durable Object の再起動をまたぐ) */
export interface RoomData {
  code: string;
  kind: RoomKind;
  seed: number;
  phase: RoomPhase;
  seats: (Seat | null)[];
  hostId: string | null;
  settings: RoomSettings;
  state: GameState | null;
  version?: number;
  lastActivityAt?: number;
}

/** 位置1人ぶん: [x, z, y, 向き, 状態, エモート] */
export type WalkPos = [number, number, number, number, number, number];
/** 配る形: 先頭が席番号 */
export type Walker = [number, ...WalkPos];

/** 集まりの中身は種類ごとに違う(src/minigame/meet/)。ここでは決めない */
export type ContestView = Record<string, any>;

export type ServerMessage =
  // seat が -1 なら観戦
  | { t: 'joined'; seat: number; code: string; you: string }
  | ({ t: 'lobby' } & LobbyInfo)
  | { t: 'state'; v: number; seat: number; action: Action | null; state: GameState | null }
  | { t: 'walkers'; people: Walker[] }
  | { t: 'contest'; contest: ContestView | null }
  | { t: 'error'; msg: string; fatal?: boolean }
  | { t: 'pong' };

export type ServerMessageOf<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;

export type ClientMessage =
  | { t: 'hello'; clientId: string; name: string; look?: number; hat?: string | null; decor?: Decor[]; watch?: boolean }
  | { t: 'ping' }
  | { t: 'settings'; settings: Partial<RoomSettings> }
  | { t: 'start' }
  | { t: 'action'; action: Action }
  | { t: 'look'; look: number; hat: string | null }
  | { t: 'decor'; decor: Decor[] }
  | { t: 'pos'; p: number[] }
  | ({ t: 'contest'; do: string } & Record<string, any>);

export type NetStatus = 'connecting' | 'online' | 'reconnecting' | 'closed';

export interface NetHandlers {
  onStatus?(s: NetStatus): void;
  onLobby?(msg: ServerMessageOf<'lobby'>): void;
  onState?(msg: ServerMessageOf<'state'>): void;
  onWalkers?(people: Walker[]): void;
  onContest?(contest: ContestView | null): void;
  onError?(msg: string, fatal: boolean): void;
}

// ---- サーバーの中だけ ----

/** 島の集まりの進行(src/minigame/meet/)。room-do.js が触る口だけを書く */
export interface Meet {
  kind: string;
  phase: string;
  /** 席ごとに伏せ方が違う(大富豪) */
  perSeat?: boolean;
  setSeed?(seed: number): void;
  setShuffle?(fn: <T>(arr: T[]) => T[]): void;
  setHost?(seat: number): void;
  setTaken?(seats: number[]): void;
  setHome?(x: number, y: number): void;
  setPositions?(people: number[][]): void;
  /** 並びは Walker と同じ */
  cpuPositions?(): number[][];
  setIsland(state: GameState): void;
  command(seat: number, what: string, msg: ContestView): { error?: string; quiet?: boolean };
  /** 表が変わったら true */
  tick(): boolean;
  dropSeat(seat: number): boolean;
  view(): ContestView;
  viewFor(seat: number): ContestView;
  toJSON(): ContestView;
}

/** Durable Object の口のうち、使うぶんだけ */
export interface RoomCtx {
  blockConcurrencyWhile(fn: () => Promise<void>): Promise<void>;
  storage: {
    get(key: string): Promise<any>;
    put(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<boolean>;
    deleteAll(): Promise<void>;
    setAlarm(at: number): Promise<void>;
  };
}
