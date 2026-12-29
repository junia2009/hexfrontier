// 島(src/minigame/)の中身の形。
//
// 実行されるコードは無い(型の検査だけが読む)。盤・手・通信の形は types.d.ts。
// 島の座標は x / z(z が画面の手前)。盤の座標 y は、島では z にあたる。

import type * as THREE from 'three';

export interface XY { x: number; y: number }
export interface XZ { x: number; z: number }
export interface XYZ { x: number; y: number; z: number }
/** 場所と、そこでの向き */
export interface Place extends XZ { facing: number }

// ---- 足場とぶつかるもの ----

export interface Ground {
  y: number;
  /** 立てるか(海なら false) */
  ok: boolean;
  hexId?: string | null;
  /** 足場に運ばれる速さ(回る丸太) */
  drift?: XZ;
}
export type GroundAt = (x: number, z: number) => Ground;

/** 柱とみなしてぶつかるもの。h より上は通れる */
export interface Obstacle extends XZ { r: number; h?: number }
export type BlockAt = (
  fromX: number, fromZ: number, toX: number, toZ: number, selfR?: number, feetY?: number,
) => { hit: false; x?: number; z?: number } | { hit: boolean; x: number; z: number };

/** 釣り場。outX / outZ は沖の向き */
export interface FishingSpot extends XZ {
  edgeId: string; type: string; side: number; outX: number; outZ: number;
}
/** 櫓。y は床の高さ(弓を構えるときだけ要る) */
export interface WatchPost extends XZ {
  outX: number; outZ: number; edgeId?: string; far?: number; y?: number;
}
export interface TableSeat extends XZ { face: number; angle: number }

// ---- 歩く ----

/** スティックの倒し具合(-1〜1。y が前) */
export type Stick = XY;

/** 1コマ歩いた結果 */
export interface Step {
  falling: boolean; respawned: boolean; grounded: boolean; landed: boolean; jumped: boolean;
  splashed: boolean; inWater: boolean; sinkT: number; depth: number;
  y: number; groundY: number; footY: number; speed: number;
}

// ---- 姿勢 ----

export interface Limb { rootX: number; rootZ: number; knee: number }
export interface Pose {
  group: XYZ; lift: number; mouth: { open: number };
  hips: XYZ; chest: XYZ; head: XYZ;
  /** 左・右 */
  legs: Limb[]; arms: Limb[];
}
export interface FishPoseInput {
  phase?: string; tension?: number; cast?: number; burst?: boolean; reeling?: boolean;
}

// ---- 釣り ----

export interface FishKind {
  id: string; name: string; icon: string;
  tier: string; w: number;
  /** 大きさの幅 */
  cm: number[];
  pull: number; stamina: number; burst: number[]; burstK: number;
  /** この港でだけ釣れる */
  at?: string;
  deep?: boolean; night?: boolean;
}
export interface FishGates { deep?: boolean; night?: boolean }
export type FishPhase = 'idle' | 'cast' | 'wait' | 'bite' | 'fight' | 'landed' | 'lost';
export type FishEvent = 'bite' | 'burst' | 'lost' | 'landed';

// ---- 弓 ----

export interface RaidShip extends XYZ { id: number; side: number; carry: number; speed: number }
export interface RaidFoe extends XYZ { id: number; speed: number }
export interface RaidArrow extends XYZ { id: number; vx: number; vy: number; vz: number; life: number }
export type RaidEvent =
  | { type: 'cleared'; wave: number; score: number }
  | { type: 'wave'; wave: number }
  | { type: 'ship'; id: number }
  | { type: 'land'; id: number; count: number }
  | { type: 'breach'; id: number; lives: number }
  | { type: 'over'; score: number }
  | { type: 'sink'; id: number; x: number; z: number; carry: number }
  | { type: 'down'; id: number; x: number; z: number };

// ---- 丸太乗り ----

export interface Course { dir: number; holes: { a: number; z0: number; z1: number }[] }
/** 丸太を浮かべた場所 */
export interface Anchor extends XZ { angle: number }

// ---- 大富豪 ----

export type DfgTitle = 'daifugo' | 'fugo' | 'heimin' | 'hinmin' | 'daihinmin';
/** 入/切は真偽、選ぶものは値 */
export type DfgRules = Record<string, boolean | number | string>;
export interface DfgRuleDef {
  id: string; group: string; name: string; desc: string; on: boolean | number | string;
  opts?: [number | string, string][]; needs?: string;
}
/** 場が流れたわけ */
export type DfgCut = 'spade3' | 'kiri8' | 'rokuro' | 'kyukyu' | 'agari';
/** 席 → 称号 */
export type DfgTitles = Record<number, DfgTitle>;

/** いちばん下へ落ちたわけ: 反則・都落ち・退席 */
export type DfgWhy = 'foul' | 'miyakoochi' | 'left';

/** 出した札の組。rank は強さ(seq なら上の端) */
export interface DfgPlay { kind: 'set' | 'seq'; n: number; rank: number; suits: number[] }
export interface DfgField extends DfgPlay { cards: number[]; by: number }
export type DfgAwaiting =
  | { type: 'exchange' | 'give'; player: number; count: number; to: number }
  | { type: 'discard' | 'bomb'; player: number; count: number; to?: undefined };
export interface DfgAction { type: string; player: number; cards?: number[]; ranks?: number[] }

/** 卓の記録1つ。中身は t ごとに違う */
export interface DfgLog {
  t: 'swap' | 'give' | 'discard' | 'pass' | 'play' | 'kakumei' | 'jback' | 'shibari' | 'reverse'
    | 'clear' | 'out' | 'end' | 'down' | 'bomb' | DfgWhy;
  by?: number; from?: number; to?: number; n?: number; place?: number;
  on?: boolean; forced?: boolean; reason?: string | null;
  cards?: number[]; suits?: number[]; order?: number[]; ranks?: number[]; cut?: DfgCut;
}
export interface DfgDemoted { player: number; why: DfgWhy; reason: string | null }

export interface DfgState {
  seed: number; rng: number; rules: DfgRules;
  players: number[]; game: number;
  hands: Record<number, number[]>;
  passed: Record<number, boolean>;
  field: DfgField | null;
  lastPlayed: number[];
  lead: number | null;
  /** players の添字 */
  turn: number;
  dir: number; revolution: boolean; jback: boolean;
  shibari: number[] | null;
  out: number[]; demoted: DfgDemoted[];
  titles: DfgTitles | null;
  swapped: Record<number, boolean>;
  result: { order: number[]; titles: DfgTitles } | null;
  awaiting: DfgAwaiting | null;
  pendingClear: DfgCut | null;
  steps: { type: 'give' | 'discard' | 'bomb'; count: number }[];
  phase: 'playing' | 'exchange' | 'ended';
  log: DfgLog[];
}
/** 出せるかを見るのに要るぶん。配られた中身(viewFor)からでも判定できる */
export type DfgBoard = Pick<DfgState, 'rules' | 'field' | 'revolution' | 'jback' | 'shibari'>;

/** 席ごとに伏せて配られた卓(daifugo.js の viewFor) */
export type DfgView = NonNullable<ReturnType<typeof import('./minigame/daifugo.js').viewFor>>;

/** 卓を見て分かるしぐさ */
export interface TableAct {
  kind: string; seat?: number; cards?: number[]; place?: number; on?: boolean;
}

// ---- 集まり ----

/** 操作の返事。quiet なら周りへ配り直さない */
export interface MeetReply {
  ok?: boolean; error?: string; quiet?: boolean; cm?: number; total?: number; score?: number;
}
/** 順位表の1行。記録の単位は遊びごとに違う */
export interface RankRow { seat: number; place: number; [k: string]: any }
export type MeetOpts = { ms?: number; resultMs?: number; minPlayers?: number };

/** CPU の体1つ */
export interface CpuBody extends Place {
  seat: number; st: number; skill: number;
  nextAt: number; spot: FishingSpot | null; drift: number; side: number;
  /** 丸太の上: 角・長さ方向・ふらつき */
  a: number; lz: number; wob: number; onDrum: boolean; out: boolean;
  rng?: number;
}
/** その回の様子。CPU が動くのに見るもの */
export interface CpuCtx {
  players?: number[]; dragon?: XZ | null; elapsed?: number; running?: boolean;
}
export interface CpuIsland {
  ground: GroundAt; home: XZ; spots: FishingSpot[]; post: WatchPost | null;
  spawn(seat: number): XZ;
}
export interface RosterRow {
  seat: number; name: string | null; look?: number; hat?: string | null; cpu?: boolean; online?: boolean;
}

// ---- 飾り ----

/** 島に置いた飾り(記録に残る形)。f は向き、v は柄の番号 */
export interface PlacedDecor extends XZ { id: string; f?: number; v?: number }
/** 置く場所の下見 */
export interface DecorAim { id: string; away: number; side: number; turn: number; look: number }

// ---- 描くもの(three.js)----

export type Species = import('./minigame/species.js').Species;
/** 色を1つだけ持つ、いつもの材質 */
export type Mat = THREE.MeshStandardMaterial;
/** 体の寸法。すがたの props が一部を差し替える */
export type BodyProps = typeof import('./minigame/body.js').CUTE & { headW?: number };
/** 組み上がった体(body.js の makeWalker) */
export type WalkerParts = ReturnType<typeof import('./minigame/body.js').makeWalker>;

/** 櫓の足場。y は島の地面、deckH はそこから板の上面まで */
export interface DeckPost extends WatchPost { y: number; deckH?: number }

/** 飾りの品1つの寸法(表は decor.js) */
export interface DecorSize { r: number; h: number }
/** 組み上がった飾り。動くところ・光るところだけ名前で持つ */
export interface DecorMade {
  group: THREE.Group;
  lamp: Mat | null;
  halo?: THREE.Sprite | null;
  flame?: THREE.Mesh<THREE.BufferGeometry, Mat>;
  fish?: THREE.Object3D[];
  hub?: THREE.Object3D;
  spin?: THREE.Object3D;
}

/** 相手1人ぶんの、いまの姿(remote.js の sample) */
export type RemotePerson = ReturnType<import('./minigame/remote.js').RemoteWalkers['sample']>[number];
/** 描いている相手1人(remote-view.js) */
export interface RemoteBody {
  parts: WalkerParts;
  tag: THREE.Sprite | null; tagW: number;
  name: string | null; sp: Species; look: number; hat: string | null;
  phase: number; spin: number; t: number; y: number;
  rest: ReturnType<typeof import('./minigame/pose.js').restBlend>;
  emote: number; emoteT: number; bubble: THREE.Sprite | null;
  /** 円卓の手番の矢印・手札の扇(要るときだけ作る) */
  mark: THREE.Group | null;
  fan: ReturnType<typeof import('./minigame/hand-fan.js').makeHandFan> | null;
  /** 円卓のしぐさ */
  act: string | null; actT: number; actMs: number;
}

/** 釣りのようす(fishing.js の view) */
export type FishView = ReturnType<import('./minigame/fishing.js').Fishing['view']>;
/** 歩いた結果に、足音のきっかけを足したもの */
export type WalkStep = Step & { stepped?: boolean; gait?: number };
/** 島の丸太乗り1回ぶん */
export interface RollRun { seed: number; course: Course; anchor: Anchor; elapsed: number }
