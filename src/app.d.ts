// 画面側の形。main.js の窓口 app と、そこから見えるもの。
//
// types.d.ts と同じく、実行されるコードは1行も無い(npm run typecheck だけが読む)。
// 切り出した画面(src/ui/ など)が持つ口は、ここに書き写さない ──
// 作る関数の戻り値をそのまま型にしているので、口を増やせば自動で付いてくる。

import type {
  Action, ContestView, Decor, DiceMode, Difficulty, GameState, Mode, Pid, ServerMessageOf, UiState,
} from './types.d.ts';

// ---- 設定と戦績 ----

/** ⚙️シートで選ぶもの。新しいゲームを始めるときに効く */
export interface Settings {
  view: '2d' | '3d';
  mode: Mode;
  cpuCount: number;
  seed: string;
  difficulty: Difficulty;
  bgm: boolean;
  sfx: boolean;
  diceMode: DiceMode;
}

export type Screen = 'title' | 'select' | 'online' | 'game' | 'walkset' | 'walk' | 'demos' | 'rules' | 'records' | 'gear';

type Blank = ReturnType<typeof import('./progress.js').emptyProgress>;
/** 端末に残す戦績・銀貨・持ち物。空の形は progress.js の emptyProgress、中身はここ */
export interface Progress extends Omit<Blank,
  'achievements' | 'title' | 'fish' | 'meets' | 'seen' | 'owned' | 'worn' | 'stock' | 'decor'> {
  /** 取った実績。対戦の外で取ったものは mode が null */
  achievements: Record<string, { at: number; mode: Mode | null }>;
  /** 名乗っている称号(実績の id) */
  title: string | null;
  fish: Record<string, { n: number; best: number; at: number }>;
  meets: Record<string, ReturnType<typeof import('./progress.js').emptyMeet>>;
  /** 見つけたもの → 見つけた時刻 */
  seen: Record<string, number>;
  owned: Record<string, boolean>;
  worn: Record<string, string | null>;
  stock: Record<string, number>;
  /** 島の種類 → 置いた飾り */
  decor: Partial<Record<Mode, Decor[]>>;
}

/** 戦績の1行ぶん。勝っていなければ bestTurns は null */
export interface ScoreLine { played: number; won: number; bestPoints: number; bestTurns: number | null }

// ---- 島 ----

export type Walk = import('./minigame/walk-mode.js').WalkMode;
export type Board3D = import('./render3d/board3d.js').Board3D;

/** 弓の射ち合い1回ぶん(最中の出来事は island.d.ts の RaidEvent) */
export type Raid = import('./minigame/archery.js').Raid;

/** 席の中身。人は部屋の名簿、CPU は集まりが配る名簿から引く */
export type SeatRow = import('./island.d.ts').RosterRow;

/** 島を作った種と種類。同じ組なら誰の端末でも同じ島になる */
export interface WalkIsland { seed: number; mode: Mode }

// ---- 窓口 ----

type Made<F extends (...args: any) => any> = ReturnType<F>;

export type Sound = Made<typeof import('./ui/sound.js').createSound>;
export type Menu = Made<typeof import('./ui/menu-panels.js').createMenuPanels>;
export type Session = Made<typeof import('./ui/net-session.js').createNetSession>;
export type Demo = Made<typeof import('./demo/player.js').createDemoPlayer>;
export type Island = Made<typeof import('./ui/island-walk.js').createIslandWalk>;
export type IslandInput = Made<typeof import('./ui/island-input.js').createIslandInput>;
export type BoardFx = Made<typeof import('./ui/board-fx.js').createBoardFx>;
export type MeetPanel = Made<typeof import('./ui/meet-panel.js').createMeetPanel>;
export type DaifugoPanel = Made<typeof import('./ui/daifugo-panel.js').createDaifugoPanel>;
export type IslandAuto = Made<typeof import('./demo/island-auto.js').createIslandAuto>;
export type OnlinePanel = Made<typeof import('./ui/online-panel.js').createOnlinePanel>;
export type FishingPanel = Made<typeof import('./ui/fishing-panel.js').createFishingPanel>;
export type ArcheryPanel = Made<typeof import('./ui/archery-panel.js').createArcheryPanel>;
export type WalkMap = Made<typeof import('./ui/walk-map.js').createWalkMap>;
export type DecorPanel = Made<typeof import('./ui/decor-panel.js').createDecorPanel>;
export type IslandMeet = Made<typeof import('./ui/island-meet.js').createIslandMeet>;
export type IslandPanels = Made<typeof import('./ui/island-panels.js').createIslandPanels>;
export type Skin = Made<typeof import('./ui/skin.js').createSkin>;
export type Cards = Made<typeof import('./ui/card-play.js').createCardPlay>;

/**
 * 切り出した画面に main.js が見せる窓口(中身は main.js の `const app`)。
 * readonly のものは**読むだけ**。書き換えたいときは関数を通す
 */
export interface App {
  // ---- main.js が持っているもの ----
  readonly state: GameState;
  readonly ui: UiState;
  /** 自分の席 */
  readonly HUMAN: Pid;
  readonly screen: Screen;
  readonly settings: Settings;
  readonly progress: Progress;
  readonly viewMode: '2d' | '3d';
  readonly renderer3d: Board3D | null;
  readonly renderer3dFailed: boolean;
  isMobile(): boolean;
  setScreen(s: Screen): void;
  setSeat(seat: Pid): void;
  refresh(): void;
  freshUi(): UiState;
  /** 盤の上の場所の、画面での座標 */
  boardPos(kind: 'vertex' | 'edge' | 'hex', id: string): [number, number] | null;
  newGame(): void;
  showTitleBoard(): void;
  /** 手を出す。通らなければ理由を ui.toast に入れて false */
  doAction(action: Action): boolean;
  confirmPending(): void;
  cancelMode(): void;
  onNetState(msg: ServerMessageOf<'state'>): void;
  scheduleCpu(): void;
  stopCpu(): void;
  ensureRenderer3d(): Promise<Board3D | null>;
  applyViewMode(): void;
  setState(s: GameState): void;
  /** 盤を差し替えて、入力の状態も新しくする */
  setGame(s: GameState): void;
  setProgress(p: Progress): void;
  resetProgress(): void;

  // ---- 切り出し先どうしが呼ぶ口 ----
  readonly sound: Sound;
  readonly menu: Menu;
  readonly session: Session;
  readonly demo: Demo;
  readonly island: Island;
  readonly boardFx: BoardFx;
  readonly meetPanel: MeetPanel;
  readonly dfg: DaifugoPanel;
  readonly islandAuto: IslandAuto;
  readonly onlinePanel: OnlinePanel;
  readonly fishing: FishingPanel;
  readonly archery: ArcheryPanel;
  readonly walkMap: WalkMap;
  readonly decor: DecorPanel;
  readonly islandMeet: IslandMeet;
  readonly islandPanels: IslandPanels;
  readonly skin: Skin;
  readonly cards: Cards;

  // ---- よく使うものの短い名前 ----
  readonly sfx: Sound['sfx'];
  syncMusic: Sound['syncMusic'];
  readonly demoRunning: boolean;
  readonly net: Session['net'];
  readonly online: Session['online'];
  isOnline(): boolean;
  isHost(): boolean;
  readonly walk: Island['walk'];
  readonly walkIsland: Island['walkIsland'];
  readonly myLook: number;
  walkNote(text: string): void;
  setWalkExitLabel(fishingNow: boolean): void;
  setTableExitLabel(seated: boolean): void;
  applyOwned(): void;
  walkStickHide(): void;
  readonly jumpEl: IslandInput['jumpEl'];
  readonly contest: ContestView | null;
  readonly localMeet: IslandMeet['local'];
  readonly atDesk: boolean;
  readonly meetUnlocked: string[];
  readonly meetCoins: number;
  readonly contestLive: boolean;
  mySeat(): number | null;
  seatName: IslandMeet['seatName'];
  seatIcon: IslandMeet['seatIcon'];
  seatTag: IslandMeet['seatTag'];
  meetSend: IslandMeet['send'];
  renderMeetPanel(): void;
  syncRaidContest: ArcheryPanel['syncContest'];
  readonly walkBookOpen: boolean;
  setWalkEmotes(on: boolean): void;
  setWalkLooks(on: boolean): void;
  setWalkBag(on: boolean): void;
  renderBag(): void;
  updateStoreButton(): void;
  noteQuestsDone: IslandPanels['noteQuestsDone'];
  updateCastButton(): void;
  bowPress(): void;
  bowRelease(): void;
  endAim(): void;
  syncDecor(): void;
  readonly mapOn: boolean;
  readonly skyTime: Skin['skyTime'];
  applyGear(): void;
  applySkyTime(): void;
  applyNightGlow(): void;
}
