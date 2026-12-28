// 盤を描く側の形。2D・3D・盤まわりの柄(gear.js)が共有する。
//
// types.d.ts と同じく、実行されるコードは1行も無い(npm run typecheck だけが読む)。

import type { DialogOf, DialogType, GameState, Player, Terrain, UiState } from './types.d.ts';

/** 0以上1未満。飾りの配置に使う決定的な乱数(state.rng とは別) */
export type Rng = () => number;

/** 盤の座標 → 画面の座標(2D) */
export interface BoardView { scale: number; ox: number; oy: number }

/** ダイアログ1種類ぶんの中身を作る関数。p は自分の席 */
export type DialogMaker<T extends DialogType> =
  (state: GameState, ui: UiState, d: DialogOf<T>, p: Player) => string;

// ---- 盤まわりの柄(gear.js)----

/** 色のずらし方。h は度、s と l は倍率 */
export interface ColorShift { h?: number; s?: number; l?: number }
export interface GearFinish { roughness: number; metalness: number }
export type RoofShape = 'cone' | 'tall' | 'box';

/** 値段が無いのは、はじめから持っている既定の品 */
interface GearBase { id: string; name: string; icon: string; desc: string; price?: number; slot?: GearSlot }
export interface DiceGear extends GearBase { face: string; edge: string; pip: string; finish: GearFinish }
export interface LightGear extends GearBase { glow: number }
export interface PieceGear extends GearBase { roof: RoofShape; finish: GearFinish }
export interface BoardGear extends GearBase {
  shift: ColorShift | null;
  /** 地形ごとの色。無ければ shift で既定の色をずらす */
  palette?: Record<Terrain, string>;
}

export interface GearMap { dice: DiceGear; light: LightGear; piece: PieceGear; board: BoardGear }
export type GearSlot = keyof GearMap;
export type GearItem = GearMap[GearSlot];
export interface SlotDef { id: GearSlot; icon: string; label: string; note: string; items: GearItem[] }

/** 地表のでこぼこ(terrain.js の CAP_PARAMS) */
export interface CapParams { amp: number; freq: number; jitter: number; tint: number }

/** 店の品のうち、画面に並べるのに使うところ */
export interface ShopItem { id: string; name: string; icon: string; desc: string; price: number; note?: string }
