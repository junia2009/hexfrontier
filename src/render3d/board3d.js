// @ts-check
// Three.js による 3D 盤面描画層(設計書 §8 の描画層を差し替えるもの)
// ルールエンジンには一切依存されない。GameState と UI 状態を受け取って描くだけ。
//
// - 静的レイヤー(海・島・地形・トークン・港)は setGame() で一度だけ構築
// - 動的レイヤー(道・建物・騎士・盗賊・城壁・メトロポリス)は update() で再構築
// - クリック判定は不可視のピッキングメッシュへのレイキャスト

/** @import { Board, GameState, Knight, Pid, PortType, Terrain, UiState } from '../types.d.ts' */
/**
 * @import {
 *   BoardGear, ColorShift, DiceGear, GearFinish, PieceGear, Rng, RoofShape,
 * } from '../render.d.ts'
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  LAYOUT, PIPS, LAKE_NUMBERS, boardVertexIds, boardEdgeIds,
} from '../rules/board.js';
import { SIGN_H, SIGN_W, signCanvas } from '../render/honor-sign.js';
import { RES_JP_SHORT } from '../state.js';
import { nightAt, skyPhase } from '../minigame/daynight.js';
import { BARBARIAN_TRACK_LENGTH as BARB_TRACK } from '../rules/cak/barbarians.js';
// 地面の高さは terrain.js に集めてある。**描くほうも歩くほうも同じ1本を使う**
// ── 別々に持つと、描いてある地表と足の高さが食い違って足が埋まる。
import {
  TILE_TOP, SEA_Y, CAP_PARAMS, CAP_N, capCorners, capVertexHeight, capHeight, coordHash, boardScale,
} from '../terrain.js';
import { boardTopNum, tintColor } from '../gear.js';
// 構図を取り直すかどうかの判断は、描画から切り離して試せるようにしてある
import { isPortrait, needsRefit } from '../view-fit.js';
// 描画ループで例外が出たときの共通の出口
import { materialsOf } from '../minigame/dispose.js';
import { reportCrash } from '../crash.js';
// 影の箱の置き方(大きさと、升目への吸着)も同じく切り離してある
import {
  snapFocus, SUN_DIST, SHADOW_BOX_BOARD, SHADOW_BOX_WALK,
} from '../shadow-fit.js';

export const PLAYER_COLORS_3D = [0xf04343, 0x3f8ef7, 0xffa02e, 0xb06ef0];
const PLAYER_COLORS_DARK_3D = [0xa32020, 0x2358a8, 0xc06f14, 0x7a42b8];

/** @type {Record<Terrain, number>} */
const TERRAIN_COLORS = {
  forest: 0x3a7a4c,
  pasture: 0x8fbf52,
  field: 0xe3bc45,
  hill: 0xb96a3e,
  mountain: 0x8d99ab,
  desert: 0xe2d2a0,
  lake: 0x3fa8cf, // 漁師たちの湖
  // 航海者たち
  sea: 0x1f6f9e,
  gold: 0xe8c34a,
};

// 盤の広がり(基本の盤=半径2を1とする倍率)は terrain.js の boardScale。
// カメラの構図にも、トークンの大きさ(= その上に立てる範囲)にも使う。

// TILE_TOP(タイル上面)も SEA_Y(水面)も terrain.js から取り込んでいる

// ---- 決定的乱数(2D版と同じ思想。装飾の配置用)----

/** @param {string} s */
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * @param {number} seed
 * @returns {Rng}
 */
function localRng(seed) {
  let s = seed || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * @param {Rng} rng
 * @param {number} count
 * @param {number} [rMin]
 * @param {number} [rMax]
 */
function ringPositions(rng, count, rMin = 0.42, rMax = 0.62) {
  const out = [];
  const step = (Math.PI * 2) / count;
  for (let i = 0; i < count; i++) {
    const a = i * step + rng() * step * 0.6;
    const r = rMin + rng() * (rMax - rMin);
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}

// ---- 座標: 論理XY(axial→2D)を XZ 平面に置く。Y が上。----

/** @type {Record<string, { x: number, y: number }>} */
const hexCenters = {};
/** @param {string} hid */
function hexCenterOf(hid) {
  if (!hexCenters[hid]) {
    let x = 0, y = 0;
    for (const vid of LAYOUT.hexVertices[hid]) {
      x += LAYOUT.vertices[vid].x;
      y += LAYOUT.vertices[vid].y;
    }
    hexCenters[hid] = { x: x / 6, y: y / 6 };
  }
  return hexCenters[hid];
}

/** @param {string} vid */
function vpos(vid) {
  const v = LAYOUT.vertices[vid];
  return new THREE.Vector3(v.x, TILE_TOP, v.y);
}

// ---- 共有ジオメトリ ----

// 全ヘックスは同一形状なので、コーナーオフセットから1つだけ作る
function hexShape(scale = 1) {
  const hid = LAYOUT.hexIds[0];
  const c = hexCenterOf(hid);
  const shape = new THREE.Shape();
  LAYOUT.hexVertices[hid].forEach((vid, i) => {
    const v = LAYOUT.vertices[vid];
    // ExtrudeGeometry は XY 平面 → rotateX(-90°) で XZ に倒すため y は -z
    const x = (v.x - c.x) * scale;
    const y = -(v.y - c.y) * scale;
    i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y);
  });
  shape.closePath();
  return shape;
}

/**
 * @param {number} scale
 * @param {number} height
 * @param {number} [bevel]
 */
function extrudedHex(scale, height, bevel = 0.025) {
  const geo = new THREE.ExtrudeGeometry(hexShape(scale), {
    depth: height,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

const GEO = {
  glow: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), // 最長交易路の光
  tile: extrudedHex(0.965, TILE_TOP - 0.06),
  beach: extrudedHex(1.08, 0.09),
  hexFlat: (() => {
    const g = new THREE.ShapeGeometry(hexShape(0.94));
    g.rotateX(-Math.PI / 2);
    return g;
  })(),
  token: new THREE.CylinderGeometry(0.33, 0.33, 0.05, 24),
  trunk: new THREE.CylinderGeometry(0.02, 0.035, 0.1, 6),
  cone: new THREE.ConeGeometry(1, 1, 7),
  rock: new THREE.ConeGeometry(1, 1, 5),
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(1, 10, 8),
  // 苔の粒。数千個ぶん並ぶので、球(160面)ではなく正二十面体(20面)で。
  // どうせ小さくて面の数は見えないし、面が粗いほうが粒だって見える
  pawnBody: new THREE.ConeGeometry(0.095, 0.2, 10),
  pawnHead: new THREE.SphereGeometry(0.06, 10, 8),
  ring: new THREE.TorusGeometry(0.08, 0.014, 6, 16),
  wall: new THREE.TorusGeometry(0.17, 0.035, 8, 20, Math.PI * 1.7),
  crown: new THREE.CylinderGeometry(0.075, 0.09, 0.07, 8),
  pickVertex: new THREE.SphereGeometry(0.24, 8, 6),
  hlVertex: new THREE.SphereGeometry(0.13, 12, 10),
  pole: new THREE.CylinderGeometry(0.02, 0.02, 0.5, 6),
  // 見張り塔・商人・炎・火の粒。盤は手のたびに組み直すので、形はここで1つだけ作る
  towerBody: new THREE.CylinderGeometry(0.075, 0.095, 0.34, 8),
  towerTop: new THREE.CylinderGeometry(0.1, 0.1, 0.06, 8),
  towerPole: new THREE.CylinderGeometry(0.01, 0.01, 0.16, 5),
  flag: new THREE.PlaneGeometry(0.12, 0.07),
  tent: new THREE.ConeGeometry(0.2, 0.3, 6),
  tentPole: new THREE.CylinderGeometry(0.012, 0.012, 0.2, 6),
  flameCore: new THREE.ConeGeometry(0.11, 0.34, 6),
  flameInner: new THREE.ConeGeometry(0.055, 0.2, 6),
  spark: new THREE.SphereGeometry(0.07, 6, 5),
};

// 使い回しているもの。盤を作り直しても捨てない(_sweep)
/** @type {Set<THREE.BufferGeometry>} */
const SHARED_GEO = new Set(Object.values(GEO));
/** @type {Set<THREE.Material>} */
const SHARED_MATS = new Set();

/** @type {Map<string, THREE.MeshStandardMaterial>} */
const MAT_CACHE = new Map();
/**
 * @param {number} color
 * @param {THREE.MeshStandardMaterialParameters} [opts]
 * @returns {THREE.MeshStandardMaterial}
 */
function mat(color, opts = {}) {
  const key = `${color}:${JSON.stringify(opts)}`;
  let m = MAT_CACHE.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color, roughness: 0.85, metalness: 0.05, flatShading: true, ...opts,
    });
    MAT_CACHE.set(key, m);
    SHARED_MATS.add(m);
  }
  return m;
}

// mat() に乗らない材質(光を受けない旗や炎・半透明の仮置き)の使い回し
/** @type {Map<string, THREE.Material>} */
const SPECIAL_MATS = new Map();
/**
 * @template {THREE.Material} M
 * @param {string} key
 * @param {() => M} make
 * @returns {M}
 */
function shared(key, make) {
  let m = SPECIAL_MATS.get(key);
  if (!m) {
    m = make();
    SPECIAL_MATS.set(key, m);
  }
  return /** @type {M} */ (m);
}
/** @param {number} color */
const flagMat = (color) => shared(`flag:${color}`,
  () => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
/**
 * 置く前の道・船(半透明)
 * @param {number} color
 * @param {number} opacity
 */
const ghostMat = (color, opacity) => shared(`ghost:${color}:${opacity}`,
  () => new THREE.MeshStandardMaterial({ color, transparent: true, opacity, flatShading: true }));

// 台座は大きさが数種類だけ。半径ごとに1つ作って使い回す
/** @type {Map<number, THREE.CylinderGeometry>} */
const PLATE_GEO = new Map();
/** @param {number} r */
function plateGeo(r) {
  let g = PLATE_GEO.get(r);
  if (!g) {
    g = new THREE.CylinderGeometry(r, r * 1.1, 0.035, 16);
    PLATE_GEO.set(r, g);
  }
  return g;
}

// コマ用: 少し発色を強く(視認性優先)
/**
 * @param {number} color
 * @param {GearFinish | null} [finish]
 */
function pieceMat(color, finish = null) {
  return mat(color, {
    roughness: finish?.roughness ?? 0.55,
    metalness: finish?.metalness ?? 0,
    emissive: color,
    emissiveIntensity: 0.12,
  });
}

// ---- コマの柄(gear.js の piece)----
//
// 柄が持っているのは**屋根の形の名前**だけ(gear.js の ROOF_SHAPES)。
// 寸法をここで読み替える ── 柄ごとの寸法を表に持たせると、
// 「都市に見えない都市」が作れてしまう(gear.js の3つめ)。
//
// 数は**既定の屋根に掛ける倍率**。[横, 高さ, 奥行き] と、上下のずらし。
// 胴と塔には掛けない ── 開拓地と都市の見分けは胴の組み立てで付いている。
/** @type {Record<RoofShape, { geo: 'cone' | 'box', scale: number[], dy: number }>} */
const ROOF_FORM = {
  cone: { geo: 'cone', scale: [1, 1, 1], dy: 0 },
  tall: { geo: 'cone', scale: [0.82, 1.75, 0.82], dy: 0.04 },
  box: { geo: 'box', scale: [1.2, 0.42, 1.2], dy: -0.045 },
};

// 屋根1枚。既定の寸法(w, h, d)と載せる高さ y を受け取って、柄ぶん変える
/**
 * @param {number} color
 * @param {PieceGear | null} skin
 * @param {number} w
 * @param {number} h
 * @param {number} d
 * @param {number} y
 */
function makeRoof(color, skin, w, h, d, y) {
  const form = ROOF_FORM[skin?.roof ?? 'cone'] ?? ROOF_FORM.cone;
  const m = new THREE.Mesh(
    form.geo === 'box' ? GEO.box : GEO.cone,
    mat(color, {
      roughness: skin?.finish?.roughness ?? 0.55,
      metalness: skin?.finish?.metalness ?? 0,
    }),
  );
  m.scale.set(w * form.scale[0], h * form.scale[1], d * form.scale[2]);
  // 三角屋根は角を前に出す。陸屋根は辺をそろえる(回すと段差が目立つ)
  m.rotation.y = form.geo === 'box' ? 0 : Math.PI / 4;
  m.position.y = y + form.dy * (h / 0.16);
  return m;
}

const PICK_MAT = new THREE.MeshBasicMaterial({
  transparent: true, opacity: 0, depthWrite: false,
});

// ---- テクスチャ(数字トークン・港の看板)----

/** @type {Map<string, THREE.CanvasTexture>} */
const texCache = new Map();

/** @param {number} token */
function tokenTexture(token) {
  const key = `t${token}`;
  if (texCache.has(key)) return texCache.get(key);
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  g.fillStyle = '#f8f1dd';
  g.fillRect(0, 0, 256, 256);
  const hot = token === 6 || token === 8;
  g.fillStyle = hot ? '#c1121f' : '#3a3226';
  g.font = '800 130px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(token), 128, 108);
  const pips = PIPS[token];
  for (let i = 0; i < pips; i++) {
    g.beginPath();
    g.arc(128 + (i - (pips - 1) / 2) * 30, 196, 10, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  texCache.set(key, tex);
  return tex;
}

/** @param {PortType} type */
function portSprite(type) {
  const key = `p${type}`;
  if (!texCache.has(key)) {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 96;
    const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
    g.fillStyle = '#b98b4f';
    g.strokeStyle = '#6f4e26';
    g.lineWidth = 6;
    g.beginPath();
    g.roundRect(4, 4, 120, 88, 14);
    g.fill();
    g.stroke();
    g.fillStyle = '#fff6e0';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (type === '3:1') {
      g.font = '800 44px system-ui, sans-serif';
      g.fillText('3:1', 64, 50);
    } else {
      g.font = '800 34px system-ui, sans-serif';
      g.fillText(RES_JP_SHORT[type], 64, 30);
      g.fillText('2:1', 64, 68);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, tex);
  }
  const m = new THREE.SpriteMaterial({ map: texCache.get(key), depthTest: true });
  const sp = new THREE.Sprite(m);
  sp.scale.set(0.6, 0.45, 1);
  return sp;
}

// 魚影(看板のテクスチャ用。絵文字はフォントに左右されるので形で描く)
/**
 * @param {CanvasRenderingContext2D} g
 * @param {number} x
 * @param {number} y
 * @param {number} s
 */
function drawFish2d(g, x, y, s) {
  g.beginPath();
  g.moveTo(x - s, y);
  g.quadraticCurveTo(x, y - s * 0.6, x + s * 0.7, y);
  g.quadraticCurveTo(x, y + s * 0.6, x - s, y);
  g.fill();
  g.beginPath();
  g.moveTo(x + s * 0.65, y);
  g.lineTo(x + s * 1.15, y - s * 0.45);
  g.lineTo(x + s * 1.15, y + s * 0.45);
  g.closePath();
  g.fill();
}

// 漁師たち: 湖の出目(2/3/11/12)を1枚にまとめた札
/** @param {number[]} numbers */
function lakeSignSprite(numbers) {
  const key = `lake${numbers.join('-')}`;
  if (!texCache.has(key)) {
    const cv = document.createElement('canvas');
    cv.width = 320; cv.height = 96;
    const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
    g.fillStyle = '#fdf3d8';
    g.strokeStyle = '#b08b4a';
    g.lineWidth = 8;
    g.beginPath();
    g.roundRect(6, 6, 308, 84, 42);
    g.fill();
    g.stroke();
    g.fillStyle = '#1d4a63';
    g.font = '800 46px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(numbers.join(' '), 160, 50);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, tex);
  }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: texCache.get(key), depthTest: true }));
  sp.scale.set(1.2, 0.36, 1);
  return sp;
}

// 漁師たち: 漁場の看板(魚と数字)
/** @param {number} number */
function fisherySprite(number) {
  const key = `fish${number}`;
  if (!texCache.has(key)) {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 96;
    const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
    g.fillStyle = '#7fd4ea';
    g.strokeStyle = '#1d4a63';
    g.lineWidth = 6;
    g.beginPath();
    g.roundRect(4, 4, 120, 88, 14);
    g.fill();
    g.stroke();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#ffffff';
    drawFish2d(g, 64, 30, 14);
    g.fillStyle = number === 6 || number === 8 ? '#b02020' : '#123c52';
    g.font = '800 40px system-ui, sans-serif';
    g.fillText(String(number), 64, 68);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, tex);
  }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: texCache.get(key), depthTest: true }));
  sp.scale.set(0.55, 0.41, 1);
  return sp;
}

// ---- 地形の装飾(ローポリ)----

/**
 * @param {Rng} rng
 * @param {number} [sizeMul]
 */
function makeTree(rng, sizeMul = 1) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(GEO.trunk, mat(0x5d4025));
  trunk.position.y = 0.05;
  g.add(trunk);
  // 色味とサイズに個体差をつける(2色の樹冠ペアからランダム)
  const palettes = [
    [0x2c6b3c, 0x1e5230],
    [0x37784a, 0x27603a],
    [0x24593a, 0x1a472e],
  ];
  const [top, bottom] = palettes[Math.floor(rng() * palettes.length)];
  const c1 = new THREE.Mesh(GEO.cone, mat(top));
  c1.scale.set(0.13, 0.2, 0.13);
  c1.position.y = 0.17;
  const c2 = new THREE.Mesh(GEO.cone, mat(bottom));
  c2.scale.set(0.1, 0.16, 0.1);
  c2.position.y = 0.28;
  g.add(c1, c2);
  g.rotation.y = rng() * Math.PI * 2;
  g.scale.setScalar((0.85 + rng() * 0.4) * sizeMul);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

/** @param {Rng} rng */
function makeSheep(rng) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(GEO.sphere, mat(0xf5f2e8, { roughness: 1 }));
  body.scale.set(0.075, 0.055, 0.055);
  body.position.y = 0.06;
  const head = new THREE.Mesh(GEO.sphere, mat(0x4a4038));
  head.scale.set(0.03, 0.03, 0.03);
  head.position.set(0.07, 0.075, 0);
  g.add(body, head);
  g.rotation.y = rng() * Math.PI * 2;
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

/** @param {Rng} rng */
function makeWheatBundle(rng) {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const stalk = new THREE.Mesh(GEO.cone, mat(0xc79a2a));
    stalk.scale.set(0.03, 0.16, 0.03);
    stalk.position.set((i - 1) * 0.045, 0.08, (rng() - 0.5) * 0.04);
    stalk.rotation.z = (rng() - 0.5) * 0.3;
    stalk.castShadow = true;
    g.add(stalk);
  }
  return g;
}

/** @param {Rng} rng */
function makeBricks(rng) {
  const g = new THREE.Group();
  const colors = [0x8f4526, 0x9c4f2c];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const b = new THREE.Mesh(GEO.box, mat(colors[(row + col) % 2]));
      b.scale.set(0.13, 0.05, 0.08);
      b.position.set(
        (col - 0.5) * 0.14 + (row % 2 ? 0.035 : 0),
        0.03 + row * 0.055,
        0,
      );
      b.castShadow = true;
      g.add(b);
    }
  }
  g.rotation.y = rng() * Math.PI;
  return g;
}

/**
 * @param {Rng} rng
 * @param {number} [big]
 */
function makePeak(rng, big = 1) {
  const g = new THREE.Group();
  const h = (0.3 + rng() * 0.14) * big;
  const r = (0.17 + rng() * 0.05) * big;
  const rock = new THREE.Mesh(GEO.rock, mat(0x7d8798));
  rock.scale.set(r, h, r);
  rock.position.y = h / 2;
  rock.rotation.y = rng() * Math.PI;
  rock.castShadow = true;
  const snow = new THREE.Mesh(GEO.rock, mat(0xeef2f6, { roughness: 0.6 }));
  snow.scale.set(r * 0.4, h * 0.32, r * 0.4);
  snow.position.y = h * 0.84;
  snow.rotation.y = rock.rotation.y;
  g.add(rock, snow);
  return g;
}

/** @param {Rng} rng */
function makeCactus(rng) {
  const g = new THREE.Group();
  const m = mat(0x4f7a3a);
  const body = new THREE.Mesh(GEO.box, m);
  body.scale.set(0.045, 0.18, 0.045);
  body.position.y = 0.09;
  const arm = new THREE.Mesh(GEO.box, m);
  arm.scale.set(0.04, 0.09, 0.04);
  arm.position.set(0.055, 0.12, 0);
  g.add(body, arm);
  g.rotation.y = rng() * Math.PI * 2;
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

function makeDune() {
  const d = new THREE.Mesh(GEO.sphere, mat(0xd2bd85));
  d.scale.set(0.18, 0.04, 0.12);
  return d;
}

// ---- 地形の起伏(タイル上面に重ねる低ポリ地表)----
// 中心(数字トークン)と縁(建物・道)は平らなまま、中間リングだけ盛り上げる。
// セクター境界の頂点は座標ハッシュで同じ高さ・同じ色になるため継ぎ目は出ない。
//
// 起伏の表(CAP_PARAMS)と高さの式は terrain.js にある。
// **歩く側(minigame/ground.js)が同じものを読んで、その上に立つ。**
/**
 * @param {string} hid
 * @param {Terrain} terrain
 * @param {ColorShift | null} [shift]
 */
function makeTerrainCap(hid, terrain, shift = null) {
  const prm = CAP_PARAMS[terrain];
  if (!prm) return null;
  const c = hexCenterOf(hid);
  // 角オフセットと分割数、高さの式は terrain.js から借りる
  const corners = capCorners();
  const N = CAP_N;
  /** @type {number[]} */
  const positions = [];
  /** @type {number[]} */
  const colors = [];
  // 地表の色も盤の柄でずらす(gear.js)。タイルの側面だけ変えると、
  // 上から見たときに柄が効いていないように見える
  const base = new THREE.Color(tintColor(prm.tint, shift));
  /**
   * @param {number} x
   * @param {number} z
   * @param {number} t
   */
  const heightAt = (x, z, t) => capVertexHeight(hid, terrain, x, z, t);
  /**
   * @param {number} x
   * @param {number} z
   * @param {number} t
   */
  const pushVert = (x, z, t) => {
    positions.push(x, heightAt(x, z, t), z);
    const shade = 1 + (coordHash(x + c.x + 9.7, z + c.y - 3.1) - 0.5) * 2 * prm.jitter;
    colors.push(base.r * shade, base.g * shade, base.b * shade);
  };
  // 各セクター(中心・角A・角B の三角形)をバリセントリック分割し、非インデックスで積む
  for (let s = 0; s < 6; s++) {
    const A = corners[s];
    const B = corners[(s + 1) % 6];
    /**
     * @param {number} i
     * @param {number} j
     */
    const P = (i, j) => [(A[0] * i + B[0] * j) / N, (A[1] * i + B[1] * j) / N, (i + j) / N];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N - i; j++) {
        const p0 = P(i, j);
        const p1 = P(i + 1, j);
        const p2 = P(i, j + 1);
        // **面は上向きに積む。** 逆に積むと法線が下を向き、表面だけを描く
        // 材質(FrontSide)では裏面として捨てられて、**1枚も出ない**。
        // 起伏はずっとそうなっていた(法線 288 本が全部下向きだった)。
        pushVert(p0[0], p0[1], p0[2]);
        pushVert(p1[0], p1[1], p1[2]);
        pushVert(p2[0], p2[1], p2[2]);
        if (i + j < N - 1) {
          const p3 = P(i + 1, j + 1);
          pushVert(p1[0], p1[1], p1[2]);
          pushVert(p3[0], p3[1], p3[2]);
          pushVert(p2[0], p2[1], p2[2]);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }),
  );
  mesh.position.set(c.x, TILE_TOP, c.y);
  mesh.receiveShadow = true;
  // 地表メッシュの目印。出ているかどうかを外から確かめるのに使う
  // (これを真っ赤に塗って撮っても盤の色が変わらない ── 上の説明を参照)。
  mesh.userData.terrainCap = hid;
  return mesh;
}

/**
 * @param {THREE.Group} group
 * @param {string} hid
 * @param {Terrain} terrain
 */
function decorateHex(group, hid, terrain) {
  const rng = localRng(hashStr(hid + terrain));
  const c = hexCenterOf(hid);
  /**
   * @param {THREE.Object3D} obj
   * @param {number} dx
   * @param {number} dz
   */
  const add = (obj, dx, dz) => {
    obj.position.x += c.x + dx;
    obj.position.z += c.y + dz;
    obj.position.y += TILE_TOP;
    group.add(obj);
  };

  if (terrain === 'forest') {
    // 大小・色違いの木を2重リングで(森の密度)
    for (const [dx, dz] of ringPositions(rng, 6, 0.42, 0.68)) add(makeTree(rng), dx, dz);
    for (const [dx, dz] of ringPositions(rng, 3, 0.24, 0.36)) add(makeTree(rng, 0.75), dx, dz);
  } else if (terrain === 'pasture') {
    for (const [dx, dz] of ringPositions(rng, 2, 0.42, 0.58)) add(makeSheep(rng), dx, dz);
    for (const [dx, dz] of ringPositions(rng, 7, 0.3, 0.68)) {
      const tuft = new THREE.Mesh(GEO.cone, mat(rng() < 0.5 ? 0x6f9d3d : 0x7fae49));
      const s = 0.03 + rng() * 0.015;
      tuft.scale.set(s, s * 2.1, s);
      tuft.position.y = s;
      add(tuft, dx, dz);
    }
    // 白い花
    for (const [dx, dz] of ringPositions(rng, 3, 0.3, 0.6)) {
      const flower = new THREE.Mesh(GEO.sphere, mat(0xf3f0e2, { roughness: 1 }));
      flower.scale.setScalar(0.018);
      flower.position.y = 0.03;
      add(flower, dx, dz);
    }
  } else if (terrain === 'field') {
    // 畝(平行な畑の列)+ 麦束
    const rowRot = rng() * Math.PI;
    for (let i = -1; i <= 1; i++) {
      const furrow = new THREE.Mesh(GEO.box, mat(0xcda437, { roughness: 1 }));
      furrow.scale.set(1.05 - Math.abs(i) * 0.22, 0.02, 0.1);
      furrow.rotation.y = rowRot;
      furrow.position.set(
        Math.sin(rowRot) * i * 0.28, 0.012, Math.cos(rowRot) * i * 0.28,
      );
      add(furrow, 0, 0);
    }
    for (const [dx, dz] of ringPositions(rng, 6, 0.38, 0.64)) add(makeWheatBundle(rng), dx, dz);
  } else if (terrain === 'hill') {
    for (const [dx, dz] of ringPositions(rng, 3, 0.42, 0.6)) add(makeBricks(rng), dx, dz);
    // 粘土の塚
    for (const [dx, dz] of ringPositions(rng, 3, 0.28, 0.55)) {
      const mound = new THREE.Mesh(GEO.sphere, mat(0xa3562e, { roughness: 1 }));
      mound.scale.set(0.12 + rng() * 0.05, 0.05 + rng() * 0.03, 0.1 + rng() * 0.05);
      mound.position.y = 0.02;
      add(mound, dx, dz);
    }
  } else if (terrain === 'mountain') {
    add(makePeak(rng, 1.15), -0.3, 0.38);
    add(makePeak(rng), 0.36, 0.32);
    add(makePeak(rng, 0.85), 0.05, 0.55);
    add(makePeak(rng, 0.9), -0.15, -0.5);
    // 麓の岩くず
    for (const [dx, dz] of ringPositions(rng, 4, 0.5, 0.72)) {
      const rock = new THREE.Mesh(GEO.rock, mat(0x6e7887, { roughness: 1 }));
      const s = 0.04 + rng() * 0.05;
      rock.scale.set(s, s * 1.2, s);
      rock.position.y = s * 0.5;
      rock.rotation.y = rng() * 3;
      add(rock, dx, dz);
    }
  } else if (terrain === 'desert') {
    for (const [dx, dz] of ringPositions(rng, 3, 0.35, 0.6)) add(makeDune(), dx, dz);
    add(makeCactus(rng), 0.42, -0.38);
    add(makeCactus(rng), -0.5, 0.2);
    // 風化した岩
    for (const [dx, dz] of ringPositions(rng, 2, 0.5, 0.7)) {
      const rock = new THREE.Mesh(GEO.rock, mat(0xcbb98a, { roughness: 1 }));
      const s = 0.05 + rng() * 0.04;
      rock.scale.set(s, s * 0.8, s);
      rock.position.y = s * 0.4;
      rock.rotation.y = rng() * 3;
      add(rock, dx, dz);
    }
  }
}

// ---- ピース ----

// 建物の足元に敷くプレイヤー色の台座(視認性のため色面積を増やす)
/**
 * @param {Pid} pid
 * @param {number} [r]
 */
function basePlate(pid, r = 0.2) {
  const m = new THREE.Mesh(
    plateGeo(r),
    pieceMat(PLAYER_COLORS_DARK_3D[pid]),
  );
  m.position.y = 0.018;
  return m;
}

// 光のにじみ。まん中が濃く、ふちへ消える
/** @type {THREE.CanvasTexture | null} */
let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 64;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  // 線を重ねて描き、ふちへ向けて薄くする(filter の blur は iOS で効かない)
  g.lineCap = 'round';
  g.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  for (let w = 54; w > 14; w -= 3) {
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(30, 32);
    g.lineTo(98, 32);
    g.stroke();
  }
  glowTex = new THREE.CanvasTexture(cv);
  return glowTex;
}

/**
 * @param {string} eid
 * @param {Pid} pid
 * @param {number} [opacity]
 */
function makeRoad(eid, pid, opacity = 1) {
  const [v1, v2] = LAYOUT.edges[eid].v.map(vpos);
  const dir = v2.clone().sub(v1);
  const len = dir.length();
  const m = new THREE.Mesh(
    GEO.box,
    opacity < 1
      ? ghostMat(PLAYER_COLORS_3D[pid], opacity)
      : pieceMat(PLAYER_COLORS_3D[pid]),
  );
  m.scale.set(len * 0.62, 0.11, 0.11);
  m.position.copy(v1).add(v2).multiplyScalar(0.5);
  m.position.y = TILE_TOP + 0.055;
  m.rotation.y = -Math.atan2(dir.z, dir.x);
  m.castShadow = true;
  return m;
}

// 航海者たち: 船(辺の上に浮かぶ小舟)
/**
 * @param {Pid} pid
 * @param {number} [opacity]
 */
function makeShip(pid, opacity = 1) {
  const g = new THREE.Group();
  /** @param {number} color */
  const matOf = (color) => (opacity < 1
    ? ghostMat(color, opacity)
    : pieceMat(color));
  const hull = new THREE.Mesh(GEO.box, matOf(PLAYER_COLORS_DARK_3D[pid]));
  hull.scale.set(0.34, 0.09, 0.16);
  hull.position.y = 0.05;
  const mast = new THREE.Mesh(GEO.box, matOf(0x6b4d2c));
  mast.scale.set(0.03, 0.26, 0.03);
  mast.position.y = 0.2;
  const sail = new THREE.Mesh(GEO.box, matOf(PLAYER_COLORS_3D[pid]));
  sail.scale.set(0.02, 0.19, 0.16);
  sail.position.set(0.02, 0.22, 0);
  g.add(hull, mast, sail);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

// 海岸線の辺(陸と海の境)では、辺の中点は岸そのもの。
// 船は海面の高さに置くので、そのままだと陸タイル(上面 0.26)と
// 砂浜(ヘックスの外へ 8% はみ出す)に埋まってしまう。海側へずらして浮かべる。
const SHIP_SHORE_OFFSET = 0.22;

/**
 * @param {THREE.Group} g
 * @param {string} eid
 * @param {Board} board
 */
function placeShip(g, eid, board) {
  const e = LAYOUT.edges[eid];
  const [v1, v2] = e.v.map(vpos);
  const dir = v2.clone().sub(v1);
  const pos = v1.clone().add(v2).multiplyScalar(0.5);

  /** @param {string} h */
  const isSea = (h) => board?.hexes[h]?.terrain === 'sea';
  const seaHex = e.hexes.find(isSea);
  const landHex = e.hexes.find((h) => board?.hexes[h] && !isSea(h));
  if (seaHex && landHex) {
    const c = hexCenterOf(seaHex);
    const toSea = new THREE.Vector3(c.x - pos.x, 0, c.y - pos.z).normalize();
    pos.addScaledVector(toSea, SHIP_SHORE_OFFSET);
  }

  g.position.copy(pos);
  g.position.y = SEA_Y + 0.03;
  g.rotation.y = -Math.atan2(dir.z, dir.x);
  return g;
}

// 航海者たち: 海賊船(黒い帆)
function makePirate() {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(GEO.box, mat(0x3a2b20));
  hull.scale.set(0.44, 0.12, 0.2);
  hull.position.y = 0.06;
  const mast = new THREE.Mesh(GEO.box, mat(0x2a2018));
  mast.scale.set(0.035, 0.4, 0.035);
  mast.position.y = 0.3;
  const sail = new THREE.Mesh(GEO.box, mat(0x22202a));
  sail.scale.set(0.025, 0.3, 0.22);
  sail.position.set(0.03, 0.33, 0);
  g.add(hull, mast, sail);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

// **胴の寸法は柄で変えない。** 変わるのは屋根の形と質感だけ ──
// 開拓地(胴 + 屋根1つ)と都市(胴 + 塔 + 屋根2つ)の見分けは情報なので、
// 柄で崩さない(gear.js の3つめ)。
/**
 * @param {Pid} pid
 * @param {PieceGear | null} [skin]
 */
function makeSettlement(pid, skin = null) {
  const g = new THREE.Group();
  g.add(basePlate(pid, 0.2));
  const body = new THREE.Mesh(GEO.box, pieceMat(PLAYER_COLORS_3D[pid], skin?.finish));
  body.scale.set(0.28, 0.19, 0.23);
  body.position.y = 0.125;
  const roof = makeRoof(PLAYER_COLORS_DARK_3D[pid], skin, 0.22, 0.16, 0.19, 0.3);
  g.add(body, roof);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

/**
 * @param {Pid} pid
 * @param {PieceGear | null} [skin]
 */
function makeCity(pid, skin = null) {
  const g = new THREE.Group();
  g.add(basePlate(pid, 0.25));
  const base = new THREE.Mesh(GEO.box, pieceMat(PLAYER_COLORS_3D[pid], skin?.finish));
  base.scale.set(0.42, 0.19, 0.26);
  base.position.y = 0.125;
  const tower = new THREE.Mesh(GEO.box, pieceMat(PLAYER_COLORS_3D[pid], skin?.finish));
  tower.scale.set(0.19, 0.44, 0.23);
  tower.position.set(-0.12, 0.22, 0);
  const roof = makeRoof(PLAYER_COLORS_DARK_3D[pid], skin, 0.16, 0.15, 0.17, 0.51);
  roof.position.x = -0.12;
  const roof2 = makeRoof(PLAYER_COLORS_DARK_3D[pid], skin, 0.15, 0.11, 0.16, 0.27);
  roof2.position.x = 0.1;
  g.add(base, tower, roof, roof2);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

/** @param {Knight} k */
function makeKnight(k) {
  const g = new THREE.Group();
  g.add(basePlate(k.player, 0.17));
  const color = k.active ? PLAYER_COLORS_3D[k.player] : 0x9aa0a8;
  const bodyMat = k.active ? pieceMat(color) : mat(color);
  const body = new THREE.Mesh(GEO.pawnBody, bodyMat);
  body.scale.setScalar(1.45);
  body.position.y = 0.17;
  const head = new THREE.Mesh(GEO.pawnHead, bodyMat);
  head.scale.setScalar(1.45);
  head.position.y = 0.36;
  g.add(body, head);
  for (let i = 0; i < k.level; i++) {
    const ring = new THREE.Mesh(GEO.ring, mat(0xffffff, { roughness: 0.4 }));
    ring.rotation.x = Math.PI / 2;
    ring.scale.setScalar(1.5 - i * 0.25);
    ring.position.y = 0.09 + i * 0.065;
    g.add(ring);
  }
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

// ---- 環境演出(帆船・飛行機・雲) ----

/** @param {number} sailColor */
function makeSailboat(sailColor) {
  const g = new THREE.Group();
  const hullMat = mat(0x8a6238, { roughness: 0.9 });
  const hull = new THREE.Mesh(GEO.box, hullMat);
  hull.scale.set(0.55, 0.13, 0.2);
  hull.position.y = 0.08;
  const prow = new THREE.Mesh(GEO.cone, hullMat);
  prow.scale.set(0.1, 0.2, 0.1);
  prow.rotation.z = -Math.PI / 2;
  prow.position.set(0.37, 0.08, 0);
  const mast = new THREE.Mesh(GEO.pole, mat(0x5a4328));
  mast.position.y = 0.38;
  const sailShape = new THREE.Shape();
  sailShape.moveTo(0, 0);
  sailShape.lineTo(0, 0.46);
  sailShape.quadraticCurveTo(0.3, 0.24, 0.26, 0);
  sailShape.closePath();
  const sail = new THREE.Mesh(
    new THREE.ShapeGeometry(sailShape),
    new THREE.MeshStandardMaterial({
      color: sailColor, roughness: 0.85, side: THREE.DoubleSide, flatShading: true,
    }),
  );
  sail.position.set(0.02, 0.16, 0);
  g.add(hull, prow, mast, sail);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

function makePlane() {
  const g = new THREE.Group();
  const bodyMat = mat(0xe8e2d2, { roughness: 0.6 });
  const accentMat = mat(0xd9534f, { roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.055, 0.62, 8), bodyMat);
  body.rotation.z = -Math.PI / 2;
  const nose = new THREE.Mesh(GEO.cone, accentMat);
  nose.scale.set(0.09, 0.12, 0.09);
  nose.rotation.z = -Math.PI / 2;
  nose.position.x = 0.36;
  const wing = new THREE.Mesh(GEO.box, accentMat);
  wing.scale.set(0.16, 0.03, 0.95);
  wing.position.set(0.05, 0.03, 0);
  const tail = new THREE.Mesh(GEO.box, accentMat);
  tail.scale.set(0.1, 0.03, 0.3);
  tail.position.set(-0.28, 0.04, 0);
  const fin = new THREE.Mesh(GEO.box, accentMat);
  fin.scale.set(0.1, 0.16, 0.03);
  fin.position.set(-0.28, 0.12, 0);
  const prop = new THREE.Mesh(GEO.box, mat(0x4a4038));
  prop.scale.set(0.02, 0.3, 0.05);
  prop.position.x = 0.43;
  g.add(body, nose, wing, tail, fin, prop);
  g.userData.prop = prop;
  // 高高度の影は太陽の角度で機体から大きく離れて落ちるため、影は出さない
  return g;
}

/** @param {Rng} rng */
function makeCloud(rng) {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({
    color: 0xf2f5f8, roughness: 1, flatShading: true,
    transparent: true, opacity: 0.92,
  });
  const n = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const puff = new THREE.Mesh(GEO.sphere, m);
    const s = 0.5 + rng() * 0.7;
    puff.scale.set(s * 1.6, s * 0.55, s);
    puff.position.set((i - (n - 1) / 2) * s * 1.2, (rng() - 0.5) * 0.2, (rng() - 0.5) * 0.6);
    g.add(puff);
  }
  return g;
}

function makeRobber() {
  const g = new THREE.Group();
  // 足元の赤リングで目立たせる
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.24, 0.03, 8, 24),
    new THREE.MeshBasicMaterial({ color: 0xd93030, transparent: true, opacity: 0.85 }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.03;
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.16, 0.36, 10),
    mat(0x24212b, { roughness: 0.5 }),
  );
  body.position.y = 0.18;
  const head = new THREE.Mesh(GEO.pawnHead, mat(0x24212b, { roughness: 0.5 }));
  head.scale.setScalar(1.5);
  head.position.y = 0.42;
  g.add(ring, body, head);
  body.castShadow = true;
  head.castShadow = true;
  return g;
}

// 商人(進歩カード): 持ち主の色のテント
/** @param {number} colorHex */
function makeMerchant(colorHex) {
  const g = new THREE.Group();
  const tent = new THREE.Mesh(
    GEO.tent,
    mat(colorHex, { roughness: 0.6 }),
  );
  tent.position.y = 0.15;
  tent.castShadow = true;
  const poleM = new THREE.Mesh(
    GEO.tentPole,
    mat(0x8a6f4d),
  );
  poleM.position.y = 0.38;
  const flag = new THREE.Mesh(GEO.flag, flagMat(0xffd97d));
  flag.position.set(0.06, 0.44, 0);
  g.add(tent, poleM, flag);
  return g;
}

// ---- 空(スカイドーム + 時間サイクル)----
// 昼 → 夕暮れ → 星夜 → 昼 をゆっくり巡る。太陽の光暈と夜の星は
// シェーダーで手続き生成。ライト・霧・海の縁の色も同じパレットに連動する。
// 周期と「夜の濃さ」は minigame/daynight.js が持つ ── 夜は遊びの判定
// (夜釣り)にも使うので、THREE を読まないところに置いてある。
// ここは色のパレットだけを持ち、t はあちらの NIGHT_KEYS と揃えること。
// ---- 石灯籠がともす夜の明るさ ----
//
// **光る苔のかわり。** 苔は「勝手に光っている地面」で、夜の足もとを
// 見せるためだけに島じゅうへ撒いてあった。それをやめて、**島に置いた
// 石灯籠の数で夜が明るくなる**形にした ── 島を育てるほど夜が明ける。
// 何個で満ちるかは minigame/decor.js の lampGlow が決める。
//
// 下の値は灯籠が満ちた真夜中の足しぶん(実測で「暗い夜とはっきり違うが、
// 昼には見えない」ところ)。
const LAMP_SUN = 1.1;     // 月あかり(sunI 0.6)への足しぶん
const LAMP_HEMI = 0.8;    // 半球光(hemi 1.1)への足しぶん
const LAMP_TINT = new THREE.Color(0xffd9a0);   // 灯火の色
const LAMP_MIX = 0.55;    // 半球光をどれだけ灯火の色へ寄せるか
const LAMP_FOG = 0.16;    // 霧をどれだけ薄めるか

const SKY_PHASES = [
  // t: サイクル内の位置, zenith: 天頂, horizon: 地平線,
  // sun: 太陽光の色, sunI: 強さ, hemi: 半球光の強さ
  // (星の濃さ = 夜の濃さは daynight.js の NIGHT_KEYS。t はそちらと揃える)
  // hemiC: 半球光の空側の色, hemiG: 地面側の色
  //
  // **hemiG は「下からの照り返し」**。空を向いていない面 ── 崖の側面、
  // 木の下、物のかげ ── はここでしか照らされない。ずっと 0x46617a 固定で、
  // 夜になると真っ先に潰れていたのがここ。
  { hemiG: 0x46617a, t: 0.0, zenith: 0x2a5d94, horizon: 0x9cc4d8, sun: 0xfff2dd, sunI: 2.4, hemi: 1.05, hemiC: 0xcfe3ff },
  { hemiG: 0x5a5f78, t: 0.35, zenith: 0x1c4173, horizon: 0xe8a35e, sun: 0xffc27a, sunI: 1.9, hemi: 0.85, hemiC: 0xe8d2b8 },
  // **夜。** 遊べる明るさまで月明かりを上げてある ──「暗すぎてほぼ見えない
  // ところがある」と報告された。足元の地面の明るさ(中央値)は真昼の 18% で、
  // いまは 45%。青い月明かりの色は残るので、明るくしても夜には見える。
  //
  // **効くのは強さより色のほう。** 夜は太陽が弱いので、地面の色はほぼ
  // 半球光で決まる。とくに hemiG(下からの照り返し)── 空を向いていない面は
  // ここでしか照らされないので、ここが暗いと崖の側面や木の下が真っ黒に潰れる。
  //
  // **上げすぎない。** 一度 65% まで上げたら夕方にしか見えなくなった。
  // 夜は夜に見えること(実際の絵を並べて 45% に決めた)。
  { hemiG: 0x94b0c8, t: 0.5, zenith: 0x0a1d3a, horizon: 0x35507a, sun: 0x9fb8ff, sunI: 0.6, hemi: 1.1, hemiC: 0xa6c4ea },
  { hemiG: 0x566079, t: 0.65, zenith: 0x14355f, horizon: 0xd88a6a, sun: 0xffcf95, sunI: 1.7, hemi: 0.8, hemiC: 0xe0cdb8 },
  { hemiG: 0x46617a, t: 1.0, zenith: 0x2a5d94, horizon: 0x9cc4d8, sun: 0xfff2dd, sunI: 2.4, hemi: 1.05, hemiC: 0xcfe3ff },
];

/** @param {number} phase */
function skyAt(phase) {
  let a = SKY_PHASES[0];
  let b = SKY_PHASES[SKY_PHASES.length - 1];
  for (let i = 0; i < SKY_PHASES.length - 1; i++) {
    if (phase >= SKY_PHASES[i].t && phase <= SKY_PHASES[i + 1].t) {
      a = SKY_PHASES[i];
      b = SKY_PHASES[i + 1];
      break;
    }
  }
  const k = (phase - a.t) / Math.max(b.t - a.t, 1e-6);
  const e = k * k * (3 - 2 * k);
  /**
   * @param {number} x
   * @param {number} y
   */
  const lerpC = (x, y) => new THREE.Color(x).lerp(new THREE.Color(y), e);
  return {
    zenith: lerpC(a.zenith, b.zenith),
    horizon: lerpC(a.horizon, b.horizon),
    sun: lerpC(a.sun, b.sun),
    hemiC: lerpC(a.hemiC, b.hemiC),
    hemiG: lerpC(a.hemiG, b.hemiG),
    sunI: a.sunI + (b.sunI - a.sunI) * e,
    hemi: a.hemi + (b.hemi - a.hemi) * e,
    // 夜の濃さは daynight.js から。空の絵と遊びの判定で同じ値を使う
    night: nightAt(phase),
  };
}

function makeSky() {
  const uniforms = {
    uZenith: { value: new THREE.Color(0x2a5d94) },
    uHorizon: { value: new THREE.Color(0x9cc4d8) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.4).normalize() },
    uSunColor: { value: new THREE.Color(0xfff2dd) },
    uNight: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uNight;
      varying vec3 vDir;

      float hash3(vec3 p) {
        return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
      }

      void main() {
        vec3 dir = normalize(vDir);
        // 地平線 → 天頂のグラデーション
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uZenith, pow(h, 0.62));
        // 太陽の光暈(コア + 大きなハロー)
        float s = max(dot(dir, uSunDir), 0.0);
        col += uSunColor * (pow(s, 220.0) * 1.2 + pow(s, 18.0) * 0.35 + pow(s, 4.0) * 0.12);
        // 夜: 上空に星(セルごとの点)
        if (uNight > 0.01 && dir.y > 0.05) {
          vec3 cell = floor(dir * 90.0);
          float star = step(0.992, hash3(cell));
          float tw = 0.6 + 0.4 * hash3(cell + 7.0);
          col += vec3(0.9, 0.95, 1.0) * star * tw * uNight * smoothstep(0.05, 0.3, dir.y);
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(58, 32, 16), material);
  return { mesh, uniforms };
}

// ---- 海(カスタムシェーダー)----
// 浅瀬→深海のグラデーション、流れる波ノイズ、波頭のきらめき、
// 島の海岸線に寄せて返す泡。頂点もわずかにうねらせる。
/** @param {THREE.Vector2[]} centersXZ */
function makeSea(centersXZ) {
  const uniforms = {
    uTime: { value: 0 },
    uCenters: { value: centersXZ },
    uBg: { value: new THREE.Color(0x0d2740) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    fog: false,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorld;
      void main() {
        vec3 p = position;
        // ゆったりした大きなうねり(ローカルXY = ワールドXZ)
        p.z += sin(p.x * 0.9 + uTime * 0.9) * 0.028
             + sin(p.y * 1.3 - uTime * 0.7) * 0.022
             + sin((p.x + p.y) * 0.5 + uTime * 0.45) * 0.02;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec2 uCenters[19];
      uniform vec3 uBg;
      varying vec3 vWorld;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y);
      }

      void main() {
        vec2 xz = vWorld.xz;
        float r = length(xz);
        if (r > 33.5) discard;

        // 島(最寄りのヘックス中心)までの距離 = 岸からの遠さの近似
        float d = 1e5;
        for (int i = 0; i < 19; i++) {
          d = min(d, distance(xz, uCenters[i]));
        }

        // 流れる2層の波ノイズ
        float n1 = vnoise(xz * 0.85 + vec2(uTime * 0.16, uTime * 0.11));
        float n2 = vnoise(xz * 2.3 + vec2(-uTime * 0.22, uTime * 0.15));
        float n = n1 * 0.62 + n2 * 0.38;

        // 深さの色: 浅瀬ターコイズ → 中間 → 深い紺
        vec3 shallow = vec3(0.15, 0.55, 0.60);
        vec3 midsea  = vec3(0.07, 0.36, 0.53);
        vec3 deep    = vec3(0.02, 0.16, 0.33);
        vec3 col = mix(shallow, midsea, smoothstep(1.05, 2.4, d));
        col = mix(col, deep, smoothstep(2.4, 8.0, d));

        // 波の明暗と、波頭のきらめき(深場ほど静かに)
        float calm = 1.0 - 0.62 * smoothstep(2.2, 7.5, d);
        col += (n - 0.5) * 0.075 * calm;
        float glint = smoothstep(0.8, 0.93, n2) * (0.4 - 0.32 * smoothstep(1.2, 5.0, d));
        col += glint * vec3(0.55, 0.6, 0.6);

        // 岸辺: 浅瀬の透け(砂色を混ぜる)+ 寄せて返す泡
        col = mix(col, vec3(0.55, 0.72, 0.66), smoothstep(1.35, 0.95, d) * 0.35);
        float band = smoothstep(1.42, 1.06, d) * smoothstep(0.9, 1.02, d);
        float lap = 0.5 + 0.5 * sin(uTime * 1.5 - d * 7.0);
        float foamN = vnoise(xz * 6.5 + vec2(uTime * 0.45, -uTime * 0.35));
        float foam = band * smoothstep(0.42, 0.8, foamN * 0.62 + lap * 0.38);
        col = mix(col, vec3(0.93, 0.97, 1.0), foam * 0.85);

        // 雲の影がゆっくり流れる
        float cloud = smoothstep(0.58, 0.8, vnoise(xz * 0.09 + vec2(uTime * 0.021, uTime * 0.013)));
        col *= 1.0 - cloud * 0.14;

        // 外縁は背景色へ溶かす(水平線の空気感)
        col = mix(col, uBg, smoothstep(20.0, 33.0, r));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const geo = new THREE.PlaneGeometry(68, 68, 100, 100);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = SEA_Y;
  return { mesh, uniforms };
}

// 蛮族トラックのブイ(航路マーカー)。旗の色で進行度を示す
function makeBuoy() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.13, 0.11, 8),
    mat(0xe8e2d4, { roughness: 0.7 }),
  );
  base.position.y = 0.05;
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, 0.3, 6),
    mat(0x4a4a4a),
  );
  pole.position.y = 0.24;
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(0.16, 0.1),
    new THREE.MeshBasicMaterial({ color: 0x9aa4ad, side: THREE.DoubleSide }),
  );
  flag.position.set(0.08, 0.34, 0);
  g.add(base, pole, flag);
  g.userData.flagMat = flag.material;
  g.userData.baseMat = base.material;
  return g;
}

// 船の上に出す「n/7」バッジ(スプライト)
function makeShipBadge() {
  const cv = document.createElement('canvas');
  cv.width = 160;
  cv.height = 80;
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }),
  );
  sp.scale.set(0.85, 0.42, 1);
  sp.position.y = 1.65;
  sp.userData = { cv, tex };
  return sp;
}

/**
 * @param {THREE.Sprite} sp
 * @param {string} text
 */
function drawShipBadge(sp, text) {
  const { cv, tex } = sp.userData;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  g.clearRect(0, 0, cv.width, cv.height);
  g.fillStyle = 'rgba(150, 30, 25, 0.92)';
  g.beginPath();
  if (g.roundRect) g.roundRect(8, 8, cv.width - 16, cv.height - 16, 18);
  else g.rect(8, 8, cv.width - 16, cv.height - 16);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.7)';
  g.lineWidth = 4;
  g.stroke();
  g.fillStyle = '#fff';
  g.font = '800 40px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, cv.width / 2, cv.height / 2 + 2);
  tex.needsUpdate = true;
}

// ドラゴン(ドラゴンの島): 羽ばたく赤竜
// 散策の「ドラゴンから逃げろ」でも同じ竜を飛ばす(minigame/walk-mode.js)
export function makeDragon() {
  const g = new THREE.Group();
  const bodyMat = mat(0x9c2b22, { roughness: 0.45 });
  const darkMat = mat(0x5e1512, { roughness: 0.55 });
  const boneMat = mat(0xe8d3a4, { roughness: 0.6 });

  // S字の背骨に沿って体節を密に重ねる(尾の先→胸→首)。
  // 間隔 < 半径×係数 になるようにして、数珠ではなく1本の胴に見せる
  /** @type {[number, number, number, number][]} */
  const spine = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16; // 0=尾の先, 1=首の付け根
    const z = -0.76 + t * 1.05;
    const y = 0.30 + 0.06 * Math.max(0, t - 0.35) / 0.65 + 0.18 * Math.max(0, t - 0.82) / 0.18;
    const x = 0.05 * Math.sin((1 - t) * 2.2) * (1 - t); // 尾を軽くくねらせる
    const r = 0.028 + 0.115 * Math.sin(Math.min(t * 1.25, 1) * Math.PI * 0.62);
    spine.push([x, y, z, r]);
  }
  for (const [x, y, z, r] of spine) {
    const seg = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), bodyMat);
    seg.position.set(x, y, z);
    seg.scale.set(1, 0.95, 1.5);
    seg.castShadow = true;
    g.add(seg);
  }
  // 胸当て(明るい腹側)
  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.115, 9, 7), mat(0xd9a05e, { roughness: 0.55 }));
  chest.position.set(0, 0.36, 0.17);
  chest.scale.set(0.85, 0.9, 0.9);
  g.add(chest);

  // 背びれ(胸から尾へ小さくなる棘。1つおきに立てる)
  for (let i = 2; i < spine.length - 1; i += 2) {
    const [x, y, z, r] = spine[i];
    const spike = new THREE.Mesh(new THREE.ConeGeometry(r * 0.3, r * 1.05, 4), darkMat);
    spike.position.set(x, y + r * 0.92, z);
    spike.rotation.x = -0.5; // 後ろへ流す
    g.add(spike);
  }
  // 尾の先の刃(菱形)
  const spade = new THREE.Mesh(new THREE.OctahedronGeometry(0.075), darkMat);
  spade.position.set(spine[0][0], spine[0][1], -0.83);
  spade.scale.set(0.45, 1.1, 1.5);
  g.add(spade);

  // ---- 頭部 ----
  const head = new THREE.Group();
  head.position.set(0, 0.72, 0.42);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.085, 9, 7), bodyMat);
  skull.scale.set(1, 0.82, 1.05);
  skull.castShadow = true;
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.05, 0.17), bodyMat);
  snout.position.set(0, -0.015, 0.11);
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.028, 0.14), darkMat);
  jaw.position.set(0, -0.055, 0.09);
  jaw.rotation.x = 0.18; // わずかに開いた口
  // 角(後方へ反る2本)
  const eyes = [];
  for (const sx of [-1, 1]) {
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.16, 5), boneMat);
    horn.position.set(sx * 0.05, 0.07, -0.05);
    horn.rotation.x = -2.35;
    horn.rotation.z = sx * 0.25;
    head.add(horn);
    // 目(発光)。左右で別の材質にしておく ── 眠っている竜は目を閉じるので、
    // 片方だけ書き換えたいことがある(材質を共有すると両目が道連れになる)
    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(0.018, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xffcc33 }),
    );
    eye.position.set(sx * 0.055, 0.015, 0.055);
    head.add(eye);
    eyes.push(eye);
  }
  // 口元の熾火(かすかな光)
  const ember = new THREE.Mesh(
    new THREE.SphereGeometry(0.016, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff6a22, transparent: true, opacity: 0.9 }),
  );
  ember.position.set(0, -0.04, 0.17);
  head.add(skull, snout, jaw, ember);
  head.rotation.x = 0.15; // わずかに下を睨む
  g.add(head);

  // ---- 翼(コウモリ型の膜 + 指骨)----
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.quadraticCurveTo(0.10, 0.24, 0.32, 0.30); // 上腕→手首
  wingShape.quadraticCurveTo(0.55, 0.40, 0.82, 0.36); // 第1指の先
  wingShape.quadraticCurveTo(0.60, 0.16, 0.84, 0.04); // 膜の谷 → 第2指の先
  wingShape.quadraticCurveTo(0.55, -0.04, 0.68, -0.20); // 谷 → 第3指の先
  wingShape.quadraticCurveTo(0.38, -0.16, 0.16, -0.10); // 後縁の膜
  wingShape.quadraticCurveTo(0.05, -0.05, 0, 0);
  wingShape.closePath();
  const wingGeo = new THREE.ShapeGeometry(wingShape, 6);
  const wingMat = new THREE.MeshStandardMaterial({
    color: 0x7a1c16, roughness: 0.55, side: THREE.DoubleSide, flatShading: true,
    emissive: 0x1a0300,
  });
  /**
   * @param {number[]} from
   * @param {number[]} to
   */
  const boneBar = (from, to) => {
    const dir = new THREE.Vector3(to[0] - from[0], to[1] - from[1], 0);
    const len = dir.length();
    const bone = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.008, len, 5), darkMat);
    bone.position.set((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 0.004);
    bone.rotation.z = Math.atan2(dir.y, dir.x) - Math.PI / 2;
    return bone;
  };
  // 翼は**肩と手首の2関節**で作る。膜と指の骨は手首から先(hand)に載せて、
  // 手首を畳めば膜ごと折り返せるようにしてある ── 1枚の板のままだと、
  // どう回しても「広げた翼を傾けた」ようにしか見えず、畳んだことが伝わらない。
  // 膜は全部 hand 側に置く(肩側にも膜を残すと、折るたびに継ぎ目が裂ける)。
  // hand の角度が 0 のときは、1枚板だったころと寸分たがわぬ形になる。
  const WRIST = [0.32, 0.30];
  /** @param {number} side */
  const makeWing = (side) => {
    const w = new THREE.Group();          // 肩の関節(上腕)
    w.add(boneBar([0, 0], WRIST));        // 上腕
    const hand = new THREE.Group();       // 手首の関節
    hand.position.set(WRIST[0], WRIST[1], 0);
    const membrane = new THREE.Mesh(wingGeo, wingMat);
    membrane.position.set(-WRIST[0], -WRIST[1], 0); // 形は肩基準のまま、手首基準へ寄せる
    hand.add(membrane);
    for (const tip of [[0.82, 0.36], [0.84, 0.04]]) { // 第1指・第2指
      const bone = boneBar(WRIST, tip);
      bone.position.x -= WRIST[0];
      bone.position.y -= WRIST[1];
      hand.add(bone);
    }
    w.add(hand);
    w.userData.hand = hand;
    if (side < 0) w.scale.x = -1;
    w.position.set(side * 0.07, 0.52, 0.16);
    // 膜面をほぼ水平に広げ、少し後退角をつける
    w.rotation.order = 'ZXY';
    w.rotation.x = -Math.PI * 0.42;
    w.rotation.y = side * 0.35;
    return w;
  };
  const wingL = makeWing(1);
  const wingR = makeWing(-1);
  g.add(wingL, wingR);
  g.userData.wings = [wingL, wingR];
  g.userData.wingHands = [wingL.userData.hand, wingR.userData.hand];
  // 首から上も外から動かせるようにしておく。島を歩いていると竜を**下から**
  // 見ることになり、そのときは翼より頭の向きのほうが「生きている」を作る
  // (眠る・目を覚ます・こちらを見る)。基準の姿勢も一緒に覚えておく。
  g.userData.head = head;
  g.userData.headRest = { x: head.rotation.x, y: head.rotation.y, z: head.position.z };
  // 目と口元の熾火。眠っている竜は「灯が消えている」ので、翼だけでなく
  // ここも一緒に落とす ── 遠くからだと、翼の形より灯のほうがよく見える
  g.userData.eyes = eyes;
  g.userData.ember = ember;
  g.scale.setScalar(1.7);
  return g;
}

// 見張り塔(ドラゴンの島)
/** @param {number} colorHex */
export function makeTower(colorHex) {
  const g = new THREE.Group();
  const stone = mat(0xb8bec7, { roughness: 0.85 });
  const body = new THREE.Mesh(GEO.towerBody, stone);
  body.position.y = 0.17;
  body.castShadow = true;
  const top = new THREE.Mesh(GEO.towerTop, stone);
  top.position.y = 0.37;
  const flag = new THREE.Mesh(GEO.flag, flagMat(colorHex));
  flag.position.set(0.06, 0.5, 0);
  const pole = new THREE.Mesh(GEO.towerPole, mat(0x5a4632));
  pole.position.y = 0.46;
  g.add(body, top, pole, flag);
  return g;
}

// 炎(炎上ヘックス用)。tick でゆらめかせる
function makeFlame() {
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    GEO.flameCore,
    shared('flame:core', () => new THREE.MeshBasicMaterial({ color: 0xff8c28, transparent: true, opacity: 0.92 })),
  );
  core.position.y = 0.17;
  const inner = new THREE.Mesh(
    GEO.flameInner,
    shared('flame:inner', () => new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.95 })),
  );
  inner.position.y = 0.12;
  g.add(core, inner);
  return g;
}

// ---- 3D ダイス ----

/**
 * @param {number} n
 * @param {string} [bg]
 * @param {string} [fg]
 */
function diePipTexture(n, bg = '#f5f2e8', fg = '#22242a') {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  g.fillStyle = bg;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = fg;
  /** @type {Record<number, number[][]>} */
  const P = { 1: [[64, 64]], 2: [[36, 36], [92, 92]], 3: [[32, 32], [64, 64], [96, 96]],
    4: [[38, 38], [90, 38], [38, 90], [90, 90]],
    5: [[36, 36], [92, 36], [64, 64], [36, 92], [92, 92]],
    6: [[38, 32], [90, 32], [38, 64], [90, 64], [38, 96], [90, 96]] };
  for (const [x, y] of P[n]) {
    g.beginPath();
    g.arc(x, y, 11, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** @param {EventFace} face */
function eventFaceTexture(face) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  if (face === 'ship') {
    g.fillStyle = '#3a3540';
    g.fillRect(0, 0, 128, 128);
    // 船体と帆
    g.fillStyle = '#e8e2d2';
    g.beginPath();
    g.moveTo(64, 22); g.lineTo(64, 78); g.lineTo(30, 78); g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(70, 34); g.lineTo(70, 78); g.lineTo(98, 78); g.closePath();
    g.fill();
    g.fillStyle = '#b6543a';
    g.beginPath();
    g.moveTo(22, 86); g.lineTo(106, 86); g.lineTo(88, 106); g.lineTo(40, 106);
    g.closePath();
    g.fill();
  } else {
    const conf = {
      trade: ['#d8b12c', '交'],
      politics: ['#3f8f5f', '政'],
      science: ['#3f6fd8', '科'],
    }[face];
    g.fillStyle = conf[0];
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#fff';
    g.font = '800 72px "Hiragino Sans", "Noto Sans JP", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(conf[1], 64, 68);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * @param {THREE.Texture[]} faceTextures
 * @param {Partial<GearFinish>} [finish]
 */
function dieMaterials(faceTextures, finish = {}) {
  const { roughness = 0.35, metalness = 0 } = finish;
  return faceTextures.map(
    (tex) => new THREE.MeshStandardMaterial({ map: tex, roughness, metalness }),
  );
}

// 各面を上(+Y)に向けるための基準クォータニオン
/** @type {Record<DieAxis, THREE.Quaternion>} */
const AXIS_UP_QUAT = {
  px: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)),
  nx: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2)),
  py: new THREE.Quaternion(),
  ny: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)),
  pz: new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
  nz: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)),
};
// BoxGeometry の面順 [+x, -x, +y, -y, +z, -z] への値の割り当て(1-6標準ダイス)
/** @type {Record<number, DieAxis>} */
const VALUE_AXIS = { 3: 'px', 4: 'nx', 1: 'py', 6: 'ny', 2: 'pz', 5: 'nz' };
/** @type {Record<EventFace, DieAxis>} */
const EVENT_AXES = { ship: 'py', trade: 'ny', politics: 'pz', science: 'nz' };

const DIE_SIZE = 0.52;
const DIE_GEO = new THREE.BoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE);
/** @type {Record<string, Record<'plain' | 'red' | 'yellow' | 'event', THREE.MeshStandardMaterial[]>>} */
const DIE_MATS = {};
// 柄ごとに焼いて覚えておく(振るたびに作り直すと、ロールのたびに canvas を
// 6枚描くことになる)。**柄の id で引く** ── 既定は null。
//
// **都市と騎士の赤・黄・イベントダイスは、どの柄でも色を変えない。**
// あの3つは色そのものが規則(どちらが赤か・イベントは何か)なので、
// 塗り替えると盤から読み取れることが変わる(gear.js の3つめ)。
// **変わるのはつやだけ** ── 金の柄なら赤いダイスも金属のつやになるが、
// 赤は赤のまま。
/** @param {DiceGear | null} [skin] */
function getDieMats(skin = null) {
  const key = skin?.id ?? 'default';
  if (!DIE_MATS[key]) {
    const order = [3, 4, 1, 6, 2, 5];
    const face = skin?.face ?? '#f5f2e8';
    const pip = skin?.pip ?? '#22242a';
    const finish = skin?.finish;
    DIE_MATS[key] = {
      plain: dieMaterials(order.map((n) => diePipTexture(n, face, pip)), finish),
      red: dieMaterials(order.map((n) => diePipTexture(n, '#c8403c', '#ffffff')), finish),
      yellow: dieMaterials(order.map((n) => diePipTexture(n, '#e8c34a', '#2a2416')), finish),
      event: dieMaterials([
        eventFaceTexture('ship'), eventFaceTexture('ship'), eventFaceTexture('ship'),
        eventFaceTexture('trade'), eventFaceTexture('politics'), eventFaceTexture('science'),
      ], finish),
    };
  }
  return DIE_MATS[key];
}

/** @param {number} k */
function easeOutBack(k) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
}

// ---- 蛮族船(+X 方向を進行方向として組む)----

export function makeBarbarianShip() {
  const g = new THREE.Group();
  const hullMat = mat(0x4a3423, { roughness: 0.9 });

  const hull = new THREE.Mesh(GEO.box, hullMat);
  hull.scale.set(0.85, 0.2, 0.34);
  hull.position.y = 0.12;
  const prow = new THREE.Mesh(GEO.cone, hullMat);
  prow.scale.set(0.17, 0.3, 0.17);
  prow.rotation.z = -Math.PI / 2;
  prow.position.set(0.56, 0.12, 0);
  const stern = new THREE.Mesh(GEO.cone, hullMat);
  stern.scale.set(0.17, 0.22, 0.17);
  stern.rotation.z = Math.PI / 2;
  stern.position.set(-0.52, 0.12, 0);

  const mast = new THREE.Mesh(GEO.pole, mat(0x3a2a1a));
  mast.scale.set(1.2, 1.7, 1.2);
  mast.position.y = 0.6;

  const sailShape = new THREE.Shape();
  sailShape.moveTo(0, 0);
  sailShape.lineTo(0, 0.62);
  sailShape.quadraticCurveTo(0.42, 0.34, 0.34, 0);
  sailShape.closePath();
  const sail = new THREE.Mesh(
    new THREE.ShapeGeometry(sailShape),
    new THREE.MeshStandardMaterial({
      color: 0xa03030, roughness: 0.8, side: THREE.DoubleSide, flatShading: true,
    }),
  );
  sail.position.set(0.02, 0.32, 0);
  const flag = new THREE.Mesh(
    new THREE.ShapeGeometry(sailShape),
    new THREE.MeshStandardMaterial({
      color: 0x24212b, roughness: 0.8, side: THREE.DoubleSide, flatShading: true,
    }),
  );
  flag.scale.setScalar(0.25);
  flag.position.set(0.02, 1.0, 0);

  g.add(hull, prow, stern, mast, sail, flag);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

// ---- 本体 ----

/** @typedef {'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz'} DieAxis */
/** @typedef {NonNullable<GameState['eventDie']>} EventFace */
/** @typedef {'vertex' | 'edge' | 'hex'} PickKind */
/** @typedef {THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>} FxMesh */
/**
 * 転がっているサイコロ1個
 * @typedef {{
 *   mesh: THREE.Mesh, start: THREE.Vector3, land: THREE.Vector3, target: THREE.Quaternion,
 *   t0: number, dur: number, h0: number, spin: THREE.Vector3,
 * }} DieAnim
 */
/** @typedef {{ mesh: FxMesh, from: THREE.Vector3, to: THREE.Vector3, start: number, dur: number }} BreathParticle */
/**
 * 火炎ブレス。飛び終わるのを待って(wait)、吹く(breath)
 * @typedef {{ hexId: string, phase: 'wait' }
 *   | { hexId: string, phase: 'breath', t0: number, ground: THREE.Vector3, particles: BreathParticle[], scorched: boolean }} Breath
 */
/** @typedef {{ mesh: FxMesh, t0: number, grow: number, dur: number, opacity: number }} AttackFx */

export class Board3D {
  /** @param {HTMLElement} container */
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    // PCFSoftShadowMap は非推奨で、内部で PCFShadowMap に落ちる(警告が出る)。
    // 落ちた先を明示しておく ── 実際に動いているものと書いてあるものを揃える。
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d2740);
    this.scene.fog = new THREE.Fog(0x0d2740, 26, 52);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    this.camera.position.set(0, 8.6, 8.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0, 0); // 回転軸は島の中心
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 24;
    // 誤操作で真俯瞰や水平近くまで倒れると盤面が分からなくなるため範囲を絞る
    this.controls.minPolarAngle = Math.PI * 0.17;
    this.controls.maxPolarAngle = Math.PI * 0.36;
    this.controls.minAzimuthAngle = -Math.PI / 3;
    this.controls.maxAzimuthAngle = Math.PI / 3;
    this.controls.rotateSpeed = 0.65;
    this.controls.enablePan = false;

    // 空(スカイドーム + 時間サイクル)
    const sky = makeSky();
    this.skyUniforms = sky.uniforms;
    this.scene.add(sky.mesh);
    // 0..1 で時刻を固定する。デバッグ用と、店の「島の砂時計」用
    // (大会のあいだは main.js が null に戻す ── 夜の見えにくさで
    //  払った人だけが得をする形にしない)
    /** @type {number | null} */
    this.skyPhaseOverride = null;
    // 石灯籠でどれだけ夜が明るいか。0 で灯籠なし、1 で満ちた状態。
    // **夜にだけ効く**(_tickSky が night を掛ける)── 昼に足しても
    // 画面が白むだけ。何個置いてあるか・大会中かどうかの判定は main.js が
    // 持つ(砂時計と同じ。夜の見えにくさで差が付く形にしない)。
    this.nightGlow = 0;
    // 盤の上に札が重なるあいだの、映す範囲のずらし(setClear)
    /** @type {{ k: number, x: number, y: number }} */
    this._clear = { k: 1, x: 0, y: 0 };
    this._clearTo = { k: 1, x: 0, y: 0 };
    // サイコロの柄(gear.js)。null で既定。**盤の state には入れない** ──
    // 自分の画面だけの話で、相手には届かない(gear.js の1つめ)
    /** @type {DiceGear | null} */
    this.diceSkin = null;
    // コマの柄(gear.js)。屋根の形と質感だけ ── 席の色も胴の寸法も変えない
    /** @type {PieceGear | null} */
    this.pieceSkin = null;
    // 盤の柄(gear.js)。地形の色をまとめてずらす変換を持つ
    /** @type {BoardGear | null} */
    this.boardSkin = null;

    // ライティング
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x46617a, 1.05);
    this.scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
    this.sun = sun;
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    // 影の切り取り範囲。太陽は SUN_DIST の距離に置くので、そのぶんの
    // 手前と奥だけ見ればいい。
    // **既定の 0.5〜500 は「薄い影」の主犯だった。** bias は深さを 0〜1 で
    // 見た値なので、奥行き 499.5 のときの -0.0004 は**ワールドで 0.2 単位**
    // ぶん影を奥へ押しやる。身長 0.9 単位のキャラの足元の影はそれで削れて
    // しまい、残りかすだけがチラチラしていた。奥行きを 38.6 に詰めたので、
    // 同じ効き目が 1/13 の値で足りる。
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = SUN_DIST * 2.2;
    sun.shadow.bias = -0.00008;
    // normalBias(面の向きに沿って浮かせる量)は箱の大きさで変わるので
    // _placeSun が毎フレーム入れ直す。
    this.scene.add(sun);
    // 平行光源は target を見る。target を動かすので**シーンに入れておく**
    // (入れないと matrixWorld が更新されず、影の箱が原点に取り残される)
    this.scene.add(sun.target);
    /** @type {(() => { x: number, z: number } | null | undefined) | null} */
    this._shadowFocus = null;            // 影を寄せる先(歩きモードが渡す)
    this._shadowBox = SHADOW_BOX_BOARD;

    this.staticGroup = new THREE.Group();
    this.dynamicGroup = new THREE.Group();
    this.highlightGroup = new THREE.Group();
    this.pickGroup = new THREE.Group();
    this.diceGroup = new THREE.Group();
    this.scene.add(
      this.staticGroup, this.dynamicGroup, this.highlightGroup,
      this.pickGroup, this.diceGroup,
    );

    // 盗賊は永続メッシュ(移動をアニメーションさせるため)。ドラゴンの島では竜に差し替え
    this.robber = makeRobber();
    this.scene.add(this.robber);
    this.dragonMesh = makeDragon();
    this.dragonMesh.visible = false;
    this.scene.add(this.dragonMesh);
    /** @type {string | null} */
    this.robberHex = null;
    /** @type {{ from: THREE.Vector3, to: THREE.Vector3, t0: number } | null} */
    this.robberAnim = null;
    this.flameGroup = new THREE.Group();
    this.scene.add(this.flameGroup);
    /** @type {THREE.Group[]} */
    this.flames = [];
    this.flameKey = '';
    // 火炎ブレス(暴走の到着後に吹く)
    /** @type {Breath | null} */
    this.pendingBreath = null;
    /** @type {string[]} */
    this.currentBurning = [];
    this.breathLight = new THREE.PointLight(0xff7a20, 0, 7);
    this.scene.add(this.breathLight);

    // 蛮族船(cak): トラックの前進とともに島へ近づく
    this.ship = makeBarbarianShip();
    this.ship.scale.setScalar(1.75);
    this.ship.visible = false;
    this.shipBadge = makeShipBadge();
    this.ship.add(this.shipBadge);
    this.scene.add(this.ship);
    this.shipBase = new THREE.Vector3();
    /** @type {{ fromPos: number, toPos: number, t0: number, dur: number } | null} */
    this.shipAnim = null;
    /** @type {number | null} */
    this.barbPos = null;
    /** @type {AttackFx[]} */
    this.attackFxList = [];

    // 蛮族の航路(ブイのトラック)。旗が赤くなった分だけ進んでいる
    this.barbTrack = new THREE.Group();
    this.barbBuoys = [];
    for (let i = 0; i <= BARB_TRACK; i++) {
      const b = makeBuoy();
      const p = this._shipSpot(i);
      b.position.set(p.x, SEA_Y, p.z);
      if (i === BARB_TRACK) b.scale.setScalar(1.4); // 終点(襲来地点)は大きく
      this.barbTrack.add(b);
      this.barbBuoys.push(b);
    }
    this.barbTrack.visible = false;
    this.scene.add(this.barbTrack);

    // 環境演出: 島の周りを巡る帆船・漂う雲・時々横切る飛行機
    this.ambient = new THREE.Group();
    this.scene.add(this.ambient);
    /** @type {{ mesh: THREE.Group, radius: number, speed: number, dir: number, phase: number }[]} */
    this.boats = [];
    /** @type {{ mesh: THREE.Group, radius: number, y: number, phase: number, speed: number }[]} */
    this.clouds = [];
    this.plane = makePlane();
    /** @type {{ from: THREE.Vector3, to: THREE.Vector3, y: number, t0: number, dur: number } | null} */
    this.planeFlight = null;
    this.planeNextAt = 0;
    this._initAmbient();

    /** @type {DieAnim[]} */
    this.diceAnims = [];
    /** @type {Set<string> | null} */
    this.prevPieceKeys = null;
    this.boardYaw = 0; // 盤面構図の方位角(縦持ちでは 90°)
    this.tokenRot = 0; // トークンの数字が構図から正立して見える回転角(実測値)
    /** @type {THREE.Mesh[]} */
    this.tokens = []; // 数字トークン(構図に合わせて向きを変える)
    /** @type {THREE.Vector3[]} */
    this.portSpots = []; // 港の看板位置(ダイスの着地回避に使う)

    this.raycaster = new THREE.Raycaster();
    /** @type {THREE.MeshBasicMaterial[]} */
    this.pulseMats = [];
    /** @type {Map<string, THREE.MeshBasicMaterial>} */
    this._markMats = new Map();
    // 最長交易路の光。たどった順に1辺1つ(流れる光の濃さを別々に変える)
    /** @type {THREE.MeshBasicMaterial[]} */
    this._routeMats = [];
    this._routeLen = 0;
    /** @type {Map<string, THREE.SpriteMaterial>} */
    this._signMats = new Map();
    this._calm = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    // 外した静的レイヤー。次に1枚描き終えてから捨てる(_sweep)
    /** @type {THREE.Object3D[]} */
    this._stale = [];
    /** @type {string | null} */
    this.gameKey = null;
    this.disposed = false;

    /** @type {((t: number) => void) | null} */
    this.onFrame = null; // ミニゲームの割り込み(walk-mode.js が差す)

    // いまの枠の大きさと、構図を合わせたときの縦横比(まだ合わせていなければ 0)
    this._w = 0;
    this._h = 0;
    this._fitAspect = 0;
    // 盤の広がり(基本の盤が 1)。setGame が入れる
    /** @type {number | undefined} */
    this.boardK = undefined;
    /** @type {THREE.Group | null} */
    this.merchantMesh = null;
    /** @type {string | null} */
    this.merchantKey = null;

    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(container);
    this.onResize();

    // 次フレームの予約は必ず finally で行う。requestAnimationFrame が
    // 本体の末尾にあると、**例外1回で画面が永久に止まる**(rAF に辿り着けず、
    // 誰も次のフレームを頼まない)。黙って continue もしない ──
    // reportCrash が同じ文面につき1回だけ、シードと版を添えて表に出す。
    /** @param {number} t */
    const loop = (t) => {
      if (this.disposed) return;
      try {
        // カメラを誰が持つか。onFrame(ミニゲーム)がいる間は向こうが持つ。
        // controls.enabled = false は「入力を受けない」だけで、update() は
        // damping でカメラを動かし続ける ── そのまま呼ぶと、ミニゲーム側の
        // カメラ操作と毎フレーム取り合って画面がガタつく。
        if (!this.onFrame) this.controls.update();
        this._tickClear();
        // 選べる場所は屋外のスマホでも見える濃さで点滅させる(下限を上げる)
        const a = 0.62 + 0.18 * Math.sin(t / 260);
        for (const m of this.pulseMats) m.opacity = a;
        this._tickRoute(t);
        this._tickDice(t);
        if (this.seaUniforms) this.seaUniforms.uTime.value = t / 1000;
        this._tickSky(t);
        this._tickRobber(t);
        this._tickBreath(t);
        this._tickSpawns(t);
        this._tickShip(t);
        this._tickAmbient(t);
        // ミニゲーム(島を歩く)が1フレームごとに割り込む口。
        // WebGL コンテキストを2つ持つとモバイルで重すぎるので、
        // レンダラーも rAF もここのものを共有する。
        //
        // 割り込みだけ別に囲む。ここで落ちたのを外側で受けると render まで
        // 巻き込んで盤面も描かれなくなるので、割り込みを外して
        // 盤面だけでも動かし続ける。
        try {
          this.onFrame?.(t);
        } catch (e) {
          reportCrash(e, 'ミニゲームの描画');
          this.onFrame = null;
        }
        this.renderer.render(this.scene, this.camera);
        this._sweep();
      } catch (e) {
        reportCrash(e, '描画');
      } finally {
        if (!this.disposed) requestAnimationFrame(loop);
      }
    };
    requestAnimationFrame(loop);
  }

  /** @param {string} hid */
  _robberPos(hid) {
    const c = hexCenterOf(hid);
    return new THREE.Vector3(c.x, TILE_TOP, c.y - 0.42);
  }

  // ---- アニメーション ----

  // ロール演出: カメラ手前の海にダイスが転がり落ちる
  /**
   * @param {[number, number]} values
   * @param {EventFace | null} [eventFace]
   */
  rollDice(values, eventFace = null) {
    const mats = getDieMats(this.diceSkin);
    this.diceGroup.clear();
    this.diceAnims = [];

    const dir = this.camera.position.clone().sub(this.controls.target);
    dir.y = 0;
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    dir.normalize();
    const side = new THREE.Vector3(-dir.z, 0, dir.x);

    /** @type {{ value: number | EventFace, mats: THREE.Material[], axis: DieAxis }[]} */
    const dice = values.map((v, i) => ({
      value: v,
      mats: eventFace ? (i === 0 ? mats.red : mats.yellow) : mats.plain,
      axis: VALUE_AXIS[v],
    }));
    if (eventFace) dice.push({ value: eventFace, mats: mats.event, axis: EVENT_AXES[eventFace] });

    // 三角形のコンパクトな配置(横一列だと画面端で切れる)。[side, dir] のオフセット
    const offs = dice.length >= 3
      ? [[-0.5, 0], [0.5, 0], [0, 0.85]]
      : [[-0.5, 0], [0.5, 0]];
    /**
     * @param {THREE.Vector3} c
     * @param {number} i
     */
    const landAt = (c, i) => c.clone()
      .addScaledVector(side, offs[i][0])
      .addScaledVector(dir, offs[i][1]);

    // 手前の海上に着地させる。候補位置の中から港の看板に最も被らない場所を選ぶ
    const candidates = [
      [4.2, 2.2], [4.2, -2.2], [4.7, 1.3], [4.7, -1.3],
      [4.5, 2.8], [4.5, -2.8], [5.0, 0],
    ];
    let center = new THREE.Vector3();
    let bestScore = -Infinity;
    for (const [f, s] of candidates) {
      const c = this.controls.target.clone()
        .addScaledVector(dir, f)
        .addScaledVector(side, s);
      let minD = Infinity;
      for (let i = 0; i < dice.length; i++) {
        const p = landAt(c, i);
        for (const spot of this.portSpots) {
          minD = Math.min(minD, p.distanceTo(spot));
        }
      }
      const score = Math.min(minD, 1.5); // 1.5以上離れていれば十分(先頭候補を優先)
      if (score > bestScore + 0.01) {
        bestScore = score;
        center = c;
      }
    }
    center.y = SEA_Y;

    const now = performance.now();
    dice.forEach((d, i) => {
      const mesh = new THREE.Mesh(DIE_GEO, d.mats);
      mesh.castShadow = true;
      const land = landAt(center, i);
      const start = land.clone()
        .addScaledVector(dir, -2.2)
        .addScaledVector(side, (Math.random() - 0.5) * 0.6);
      start.y = SEA_Y + 2.4;
      mesh.position.copy(start);
      const target = new THREE.Quaternion()
        .setFromEuler(new THREE.Euler(0, Math.random() * Math.PI * 2, 0))
        .multiply(AXIS_UP_QUAT[d.axis]);
      this.diceGroup.add(mesh);
      this.diceAnims.push({
        mesh, start, land, target,
        t0: now + i * 90,
        dur: 1150,
        h0: 1.5 + Math.random() * 0.6,
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 22, (Math.random() - 0.5) * 16, (Math.random() - 0.5) * 22,
        ),
      });
    });
  }

  /** @param {number} now */
  _tickDice(now) {
    if (!this.diceAnims.length) return;
    let allDone = true;
    for (const d of this.diceAnims) {
      const k = Math.max(0, Math.min((now - d.t0) / d.dur, 1));
      if (k < 1) allDone = false;
      const he = 1 - Math.pow(1 - k, 2);
      d.mesh.position.lerpVectors(d.start, d.land, he);
      const bounce = Math.abs(Math.cos(k * Math.PI * 2.4)) * Math.pow(1 - k, 2) * d.h0;
      d.mesh.position.y = d.land.y + DIE_SIZE / 2 + 0.01 + bounce;
      if (k < 0.7) {
        const damp = (1 - k) * 0.016;
        d.mesh.rotation.x += d.spin.x * damp;
        d.mesh.rotation.y += d.spin.y * damp;
        d.mesh.rotation.z += d.spin.z * damp;
      } else {
        d.mesh.quaternion.slerp(d.target, 0.22);
      }
    }
    if (allDone) {
      for (const d of this.diceAnims) d.mesh.quaternion.copy(d.target);
      this.diceAnims = [];
    }
  }

  // 盤を作り直したときに外した、前の盤の地面・海・看板を手放す。
  //
  // **新しい盤を1枚描いてから捨てる。** three は、同じ種類の材質が1つも
  // 残らないとシェーダーまで捨てるので、先に捨てると海などを組み立て直して
  // 一瞬止まる。使い回しているもの(GEO・mat())は捨てない。
  _sweep() {
    if (!this._stale.length) return;
    for (const root of this._stale) {
      root.traverse((o) => {
        const { geometry } = /** @type {Partial<THREE.Mesh>} */ (o);
        // Sprite の geometry は three が全 Sprite で1つを共有している
        if (geometry && !(o instanceof THREE.Sprite) && !SHARED_GEO.has(geometry)) geometry.dispose();
        for (const m of materialsOf(o)) if (!SHARED_MATS.has(m)) m.dispose();
      });
    }
    this._stale = [];
  }

  // 炎を組み直す(ブレス待ちのヘックスはまだ燃やさない)
  /** @param {string[]} burning */
  _rebuildFlames(burning) {
    this.flameGroup.clear();
    this.flames = [];
    for (const hid of burning) {
      if (hid === this.pendingBreath?.hexId) continue;
      const c = hexCenterOf(hid);
      for (const [ox, oz] of [[-0.32, 0.15], [0.3, 0.22], [0.02, -0.3]]) {
        const f = makeFlame();
        f.position.set(c.x + ox, TILE_TOP, c.y + oz);
        this.flameGroup.add(f);
        this.flames.push(f);
      }
    }
  }

  _disposeBreath() {
    if (!this.pendingBreath) return;
    const particles = this.pendingBreath.phase === 'breath' ? this.pendingBreath.particles : [];
    for (const pt of particles) {
      this.scene.remove(pt.mesh);
      pt.mesh.material.dispose();
    }
    this.breathLight.intensity = 0;
    if (this.dragonMesh) this.dragonMesh.rotation.x = 0;
    this.pendingBreath = null;
  }

  // 火炎ブレス: 到着後、口から火の粒を吹き付けて着弾 → 焦げ波紋 → 着火
  /** @param {number} now */
  _tickBreath(now) {
    const pb = this.pendingBreath;
    if (!pb) return;

    if (pb.phase === 'wait') {
      if (this.robberAnim) return; // まだ飛んでいる
      const mouth = this.dragonMesh.localToWorld(new THREE.Vector3(0, 0.7, 0.62));
      const c = hexCenterOf(pb.hexId);
      const ground = new THREE.Vector3(c.x, TILE_TOP + 0.04, c.y);
      this.breathLight.position.set(c.x, TILE_TOP + 0.8, c.y);
      /** @type {BreathParticle[]} */
      const particles = [];
      const colors = [0xffd24a, 0xff8c28, 0xff5a1e];
      for (let i = 0; i < 30; i++) {
        const m = new THREE.Mesh(
          GEO.spark,
          new THREE.MeshBasicMaterial({
            color: colors[i % 3], transparent: true, opacity: 1, depthWrite: false,
          }),
        );
        m.visible = false;
        this.scene.add(m);
        const to = ground.clone();
        to.x += (Math.random() - 0.5) * 0.95;
        to.z += (Math.random() - 0.5) * 0.85;
        particles.push({
          mesh: m, from: mouth.clone(), to,
          start: now + i * 24, dur: 340 + Math.random() * 140,
        });
      }
      this.pendingBreath = {
        hexId: pb.hexId, phase: 'breath', t0: now, ground, particles, scorched: false,
      };
      return;
    }

    const elapsed = now - pb.t0;
    const total = 30 * 24 + 520;
    // 首をもたげて吹き下ろすポーズ
    this.dragonMesh.rotation.x = 0.32 * Math.sin(Math.min(elapsed / total, 1) * Math.PI);
    // 炎の照り返し
    this.breathLight.intensity = Math.max(0, Math.sin(Math.min(elapsed / total, 1) * Math.PI)) * 2.8;

    for (const pt of pb.particles) {
      const k = (now - pt.start) / pt.dur;
      if (k < 0 || k >= 1) {
        pt.mesh.visible = false;
        continue;
      }
      pt.mesh.visible = true;
      pt.mesh.position.lerpVectors(pt.from, pt.to, k);
      pt.mesh.scale.setScalar(0.6 + k * 2.6); // 口元で小さく、着弾で膨らむ
      pt.mesh.material.opacity = 1 - k * 0.8;
    }
    // 着弾の焦げ波紋
    if (!pb.scorched && elapsed > 380) {
      pb.scorched = true;
      this._spawnAttackFx(pb.ground, { color: 0xff7a20, grow: 3.6, dur: 750, opacity: 0.85 });
    }
    if (elapsed > total) {
      const burning = this.currentBurning;
      this._disposeBreath(); // pendingBreath を消してから組み直す(着火)
      this._rebuildFlames(burning);
    }
  }

  // 影を寄せる先を教える。歩きモードが「主役はここ」と渡してくる。
  // **毎フレーム読み直したいので関数で受け取る**(_tickSky は onFrame より
  // 先に走るので、値で渡すと常に1フレーム古い位置を使うことになる)。
  // null で島の中心に戻る(盤面表示)。
  /** @param {(() => { x: number, z: number } | null | undefined) | null} fn */
  setShadowFocus(fn) {
    this._shadowFocus = fn || null;
    this._shadowBox = fn ? SHADOW_BOX_WALK : SHADOW_BOX_BOARD;
  }

  // 太陽と、影を焼き付ける箱を置く(置き方の理屈は src/shadow-fit.js)。
  /** @param {THREE.Vector3} sunDir */
  _placeSun(sunDir) {
    const box = this._shadowBox;
    const cam = this.sun.shadow.camera;
    if (cam.right !== box) {
      cam.left = -box; cam.right = box; cam.top = box; cam.bottom = -box;
      cam.updateProjectionMatrix();
    }
    const f = this._shadowFocus?.();
    const c = snapFocus(
      [f ? f.x : 0, 0, f ? f.z : 0], sunDir.toArray(), box, this.sun.shadow.mapSize.x,
    );
    // 面の向きに沿って浮かせる量。にじみ幅は**テクセル何個ぶん**で決まるので
    // 箱の大きさに比例させる ── 固定値だと、細かいほうで縞が出るか、
    // 粗いほうで影が本体から離れて浮くかのどちらかになる。
    // 上限は盤面の駒(道の太さ 0.06 単位)が影を失わない範囲で止める。
    this.sun.shadow.normalBias = Math.min((box * 2) / this.sun.shadow.mapSize.x * 4, 0.022);
    this.sun.target.position.set(c[0], c[1], c[2]);
    this.sun.target.updateMatrixWorld();
    this.sun.position.set(c[0], c[1], c[2]).addScaledVector(sunDir, SUN_DIST);
  }

  // いまの夜の濃さ(0=昼、1=真夜中)。**時刻を止めているならその時刻で**。
  // 夜釣りの判定(walk-mode.js)がここを見る ── 空の絵と判定が同じ値を
  // 通るので、「星が出ているのに夜の魚が来ない」が起きない。
  // サイコロの柄を差し替える。**すでに転がっているダイスは塗り直さない**
  // ── 振っている最中に色が変わると、出目が変わったように見える。
  // 次に振ったぶんから effect する。
  /** @param {DiceGear | null} skin */
  setDiceSkin(skin) {
    this.diceSkin = skin?.id ? skin : null;
  }

  // コマの柄。**次に盤を組み直したときから効く** ── 駒は毎回まるごと
  // 作り直している(dynamicGroup)ので、呼んだあとに refresh すればよい。
  /** @param {PieceGear | null} skin */
  setPieceSkin(skin) {
    this.pieceSkin = skin?.id ? skin : null;
  }

  // 盤の柄。**静的レイヤー(海・地形)を組み直さないと変わらない** ──
  // 変わったときだけ作り直す(毎回だと盤を描くたびに地表を張り直す)。
  /** @param {BoardGear | null} skin */
  setBoardSkin(skin) {
    const next = skin?.shift ? skin : null;
    if ((this.boardSkin?.id ?? null) === (next?.id ?? null)) return false;
    this.boardSkin = next;
    this.gameKey = null;   // 次の setGame で静的レイヤーを組み直させる
    return true;
  }

  nightNow(now = Date.now()) {
    return nightAt(this.skyPhaseOverride ?? skyPhase(now));
  }

  // 空の時間サイクル: 空・太陽・ライト・霧・海の縁を同じパレットで動かす
  /** @param {number} now */
  _tickSky(now) {
    if (!this.skyUniforms) return;
    const phase = this.skyPhaseOverride ?? skyPhase(now);
    const s = skyAt(phase);
    this.skyUniforms.uZenith.value.copy(s.zenith);
    this.skyUniforms.uHorizon.value.copy(s.horizon);
    this.skyUniforms.uSunColor.value.copy(s.sun);
    this.skyUniforms.uNight.value = s.night;

    // 太陽は空を大きく巡る(夜は低く沈む)
    const ang = phase * Math.PI * 2 - Math.PI * 0.25;
    const elev = 0.35 + 0.65 * Math.max(0.12, Math.cos(phase * Math.PI * 2) * 0.5 + 0.5);
    const sunDir = new THREE.Vector3(
      Math.cos(ang) * 0.8, elev, Math.sin(ang) * 0.8,
    ).normalize();
    this.skyUniforms.uSunDir.value.copy(sunDir);
    this._placeSun(sunDir);
    this.sun.color.copy(s.sun);
    this.sun.intensity = s.sunI;
    this.hemi.intensity = s.hemi;
    this.hemi.color.copy(s.hemiC);
    this.hemi.groundColor.copy(s.hemiG);

    // **石灯籠を置くほど夜が明るくなる。** 光る苔をやめたので、夜の足もとは
    // これで見る ── 苔は勝手に光っている地面だったが、灯籠は自分で置いた
    // ものなので、島を育てたぶんだけ夜が明ける。
    // night を掛けるので昼には効かない(夕暮れに向けて自然に消える)。
    const lamp = this.nightGlow * s.night;
    if (lamp > 0) {
      this.sun.intensity = s.sunI + LAMP_SUN * lamp;
      this.hemi.intensity = s.hemi + LAMP_HEMI * lamp;
      // 灯火の色へ寄せる。**白く上げない** ── 明るさだけ足すと
      // 「夜なのに昼の色」になって、時間が飛んだように見える
      this.hemi.color.lerp(LAMP_TINT, LAMP_MIX * lamp);
      this.hemi.groundColor.lerp(LAMP_TINT, LAMP_MIX * lamp);
    }

    // 霧・背景・海の縁も地平線の色へ寄せる(空との継ぎ目を消す)
    const fogCol = s.horizon.clone().lerp(s.zenith, 0.55);
    // 灯籠のぶんだけ霧も薄める(足もとだけ明るくて遠くが真っ黒だと、
    // 明るくなったというより穴を掘ったように見える)
    if (lamp > 0) fogCol.lerp(LAMP_TINT, LAMP_FOG * lamp);
    /** @type {THREE.Fog} */ (this.scene.fog).color.copy(fogCol);
    /** @type {THREE.Color} */ (this.scene.background).copy(fogCol);
    if (this.seaUniforms) this.seaUniforms.uBg.value.copy(fogCol);

    // 影の濃さも時刻に連動(日が沈めば影は消える)
    if (this.seaShadowMat) this.seaShadowMat.opacity = 0.03 + (1 - s.night) * 0.21;
    this.renderer.shadowMap.enabled = true;
  }

  /** @param {number} now */
  _tickRobber(now) {
    const isDragon = this.dragonMesh.visible;
    const piece = isDragon ? this.dragonMesh : this.robber;
    if (this.robberAnim) {
      const { from, to, t0 } = this.robberAnim;
      const dur = isDragon ? 1100 : 650;
      const k = Math.min((now - t0) / dur, 1);
      const e = k * k * (3 - 2 * k); // smoothstep
      piece.position.lerpVectors(from, to, e);
      piece.position.y = from.y + Math.sin(e * Math.PI) * (isDragon ? 2.4 : 1.3);
      if (isDragon) {
        // 飛ぶ方向を向く
        const dir = to.clone().sub(from);
        if (dir.lengthSq() > 0.01) piece.rotation.y = Math.atan2(dir.x, dir.z);
      }
      if (k >= 1) {
        piece.position.copy(to);
        this.robberAnim = null;
      }
    }
    if (isDragon) {
      // ホバリング + 羽ばたき
      const flying = !!this.robberAnim;
      const flap = Math.sin(now / (flying ? 90 : 260)) * (flying ? 0.9 : 0.35);
      for (const [i, w] of this.dragonMesh.userData.wings.entries()) {
        w.rotation.z = (i === 0 ? 1 : -1) * (0.35 + flap);
      }
      if (!flying) {
        this.dragonMesh.position.y = TILE_TOP + 0.06 + Math.sin(now / 700) * 0.04;
      }
    }
    // 炎のゆらめき
    for (const [i, f] of this.flames.entries()) {
      const k = 1 + 0.22 * Math.sin(now / 120 + i * 1.9);
      f.scale.set(k, 1 / k + 0.15, k);
    }
  }

  /** @param {number} now */
  _tickSpawns(now) {
    for (const child of this.dynamicGroup.children) {
      const t0 = child.userData.spawnAt;
      if (t0 == null) continue;
      const k = Math.min((now - t0) / 380, 1);
      const s = k >= 1 ? 1 : Math.max(0.05, easeOutBack(k));
      const base = child.userData.baseScale;
      child.scale.set(base.x * s, base.y * s, base.z * s);
      if (k >= 1) delete child.userData.spawnAt;
    }
  }

  _initAmbient() {
    const rng = localRng(20260715);

    // 帆船: 楕円軌道(画面に見える上下/左右の海側に長い)で島を周回
    this.boats = [
      { radius: 6.6, speed: 0.00009, dir: 1, phase: 0.5, sail: 0xf5f2e8 },
      { radius: 7.4, speed: 0.000085, dir: -1, phase: 1.4, sail: 0xe8f0d8 },
      { radius: 8.2, speed: 0.00007, dir: -1, phase: 2.9, sail: 0xdfe9f2 },
      { radius: 9.8, speed: 0.00008, dir: 1, phase: 3.8, sail: 0xf2e3c0 },
      { radius: 11.2, speed: 0.00006, dir: -1, phase: 5.3, sail: 0xf5f2e8 },
    ].map((cfg) => {
      const mesh = makeSailboat(cfg.sail);
      this.ambient.add(mesh);
      return { ...cfg, mesh };
    });

    // 雲: 島の周辺(真上は避ける)をゆっくり周回
    this.clouds = [];
    for (let i = 0; i < 5; i++) {
      const mesh = makeCloud(rng);
      const cfg = {
        mesh,
        radius: 8.5 + rng() * 5,
        y: 4.2 + rng() * 2.2,
        phase: (i / 5) * Math.PI * 2 + rng(),
        speed: 0.000006 + rng() * 0.000006,
      };
      this.ambient.add(mesh);
      this.clouds.push(cfg);
    }

    // 飛行機: 時々空を横切る
    this.plane.visible = false;
    this.ambient.add(this.plane);
    this.planeNextAt = performance.now() + 6000;
  }

  /** @param {number} now */
  _tickAmbient(now) {
    const EX = 1.35; // 楕円の長軸倍率(構図で見える側の海に長く滞在させる)
    const EZ = 0.78;
    // 盤が広いモードでは遠景も外側へ逃がす(島に重ならないように)
    const k = this.boardK ?? 1;
    for (const b of this.boats) {
      const a = b.phase + now * b.speed * b.dir;
      b.mesh.position.set(
        Math.cos(a) * b.radius * k * EX,
        SEA_Y + 0.02 + Math.sin(now / 700 + b.phase) * 0.03,
        Math.sin(a) * b.radius * k * EZ,
      );
      // 進行方向(楕円の接線)を向く
      const dx = -Math.sin(a) * EX * b.dir;
      const dz = Math.cos(a) * EZ * b.dir;
      b.mesh.rotation.y = -Math.atan2(dz, dx);
      b.mesh.rotation.z = Math.sin(now / 900 + b.phase) * 0.06;
    }

    for (const c of this.clouds) {
      const a = c.phase + now * c.speed;
      c.mesh.position.set(Math.cos(a) * c.radius * k * 1.3, c.y * k, Math.sin(a) * c.radius * k * 0.85);
    }

    if (this.planeFlight) {
      const f = this.planeFlight;
      const k = (now - f.t0) / f.dur;
      if (k >= 1) {
        this.plane.visible = false;
        this.planeFlight = null;
        this.planeNextAt = now + 14000 + Math.random() * 18000;
      } else {
        this.plane.position.lerpVectors(f.from, f.to, k);
        this.plane.position.y = f.y + Math.sin(k * Math.PI) * 0.5;
        this.plane.rotation.z = Math.sin(now / 500) * 0.05;
        this.plane.userData.prop.rotation.x = now / 18; // プロペラ回転
      }
    } else if (now >= this.planeNextAt) {
      const angle = Math.random() * Math.PI * 2;
      const offset = (Math.random() - 0.5) * 7; // 島の真上ばかり通らないように
      const dirV = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
      const side = new THREE.Vector3(-dirV.z, 0, dirV.x);
      const from = side.clone().multiplyScalar(offset).addScaledVector(dirV, -20);
      const to = side.clone().multiplyScalar(offset).addScaledVector(dirV, 20);
      this.planeFlight = { from, to, y: 5.2 + Math.random() * 1.6, t0: now, dur: 13000 };
      this.plane.rotation.y = -Math.atan2(dirV.z, dirV.x);
      this.plane.visible = true;
    }
  }

  // 襲来トラック position(0..7) → 海上の位置。進むほど島に近づく
  // トラック位置 → 海上の座標。構図(boardYaw)の「奥側」の見える海を
  // 横切って島へ近づく弧にする(縦持ちでも横持ちでも画面内に収まる)
  /** @param {number} pos */
  _shipSpot(pos) {
    const t = Math.min(pos / BARB_TRACK, 1);
    const farSide = Math.PI * 1.5 - this.boardYaw; // カメラの反対側(画面の奥)
    const angle = farSide + 0.58 - 0.78 * t;
    const r = 7.1 - 2.2 * t;
    return new THREE.Vector3(Math.cos(angle) * r, SEA_Y, Math.sin(angle) * r);
  }

  // 構図が変わったらブイと船をレイアウトし直す
  _layoutBarbTrack() {
    for (let i = 0; i < this.barbBuoys.length; i++) {
      const p = this._shipSpot(i);
      this.barbBuoys[i].position.set(p.x, SEA_Y, p.z);
    }
    if (this.barbPos != null && !this.shipAnim) {
      this.shipBase.copy(this._shipSpot(this.barbPos));
    }
  }

  /**
   * @param {THREE.Vector3} pos
   * @param {{ color?: number, grow?: number, dur?: number, opacity?: number }} [opts]
   */
  _spawnAttackFx(pos, { color = 0xff4030, grow = 5.5, dur = 950, opacity = 0.9 } = {}) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.7, 32),
      new THREE.MeshBasicMaterial({
        color, transparent: true, opacity,
        side: THREE.DoubleSide, depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, SEA_Y + 0.06, pos.z);
    this.scene.add(ring);
    this.attackFxList.push({ mesh: ring, t0: performance.now(), grow, dur, opacity });
  }

  // トラック進行度に合わせてブイの旗を塗り、船のバッジを更新する
  /** @param {number} pos */
  _updateBarbTrack(pos) {
    for (let i = 0; i < this.barbBuoys.length; i++) {
      const { flagMat, baseMat } = this.barbBuoys[i].userData;
      const passed = i <= pos && pos > 0;
      flagMat.color.setHex(passed ? 0xd93030 : i === this.barbBuoys.length - 1 ? 0x8a2020 : 0x9aa4ad);
      baseMat.color.setHex(passed ? 0xf0c8b8 : 0xe8e2d4);
    }
    drawShipBadge(this.shipBadge, `⚔ ${pos}/${BARB_TRACK}`);
  }

  /** @param {number} now */
  _tickShip(now) {
    if (this.ship.visible) {
      if (this.shipAnim) {
        const { fromPos, toPos, t0, dur } = this.shipAnim;
        const k = Math.max(0, Math.min((now - t0) / dur, 1));
        const e = k * k * (3 - 2 * k);
        // トラック上の弧に沿って進む(直線ワープではなく航行して見せる)
        this.shipBase.copy(this._shipSpot(fromPos + (toPos - fromPos) * e));
        if (k >= 1) {
          this.shipAnim = null;
          this._spawnAttackFx(this.shipBase, { color: 0xd7ecff, grow: 2.4, dur: 620, opacity: 0.7 });
        }
      }
      // 波の上下 + 島の方角を向く
      this.ship.position.copy(this.shipBase);
      this.ship.position.y = SEA_Y + 0.03 + Math.sin(now / 620) * 0.035;
      this.ship.rotation.z = Math.sin(now / 900) * 0.05;
      const dx = -this.shipBase.x;
      const dz = -this.shipBase.z;
      this.ship.rotation.y = -Math.atan2(dz, dx);
    }
    if (this.barbTrack.visible) {
      for (let i = 0; i < this.barbBuoys.length; i++) {
        this.barbBuoys[i].position.y = SEA_Y + Math.sin(now / 700 + i * 1.7) * 0.025;
      }
    }
    for (let i = this.attackFxList.length - 1; i >= 0; i--) {
      const fx = this.attackFxList[i];
      const k = (now - fx.t0) / (fx.dur ?? 950);
      if (k >= 1) {
        this.scene.remove(fx.mesh);
        fx.mesh.geometry.dispose();
        fx.mesh.material.dispose();
        this.attackFxList.splice(i, 1);
      } else {
        fx.mesh.scale.setScalar(1 + k * (fx.grow ?? 5.5));
        fx.mesh.material.opacity = (fx.opacity ?? 0.9) * (1 - k);
      }
    }
  }

  onResize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    if (w === this._w && h === this._h) return; // リサイズ時のみ(ズームを潰さない)
    this._w = w;
    this._h = h;
    this.renderer.setSize(w, h);
    // 画面の形に合わせるのは毎回。**これはカメラを動かさない**ので揺れない
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    // **構図の取り直しは、形が大きく変わったときだけ**(判断は view-fit.js)。
    // _fitCamera はカメラの距離を計算し直して置き直すので、呼ぶたびに
    // 寄り引きが起きる。高さが少し動いただけで呼ぶと画面が脈打つ。
    if (needsRefit(aspect, this._fitAspect, this.boardYaw !== 0)) this._fitCamera(w, h);
  }

  // 既定のカメラ方向(boardYaw = 盤面の見せ方の方位角)
  _defaultDir() {
    return new THREE.Vector3(
      Math.sin(this.boardYaw) * 0.69, 0.72, Math.cos(this.boardYaw) * 0.69,
    ).normalize();
  }

  // アスペクト比に合わせて構図を調整する。
  // 島は横長の六角形なので、縦持ちでは 90° 回した構図にして
  // 長軸を縦に向ける(横長のまま幅に収めると小さく「横向き」に見える)。
  // 盤の広がり。基本の盤(半径2)を 1.0 とした倍率で構図を合わせる。
  // 航海者たちは半径4なので、そのぶんカメラを引く。
  _boardScale() {
    return this.boardK ?? 1;
  }

  /**
   * @param {number} w
   * @param {number} h
   */
  _fitCamera(w, h) {
    const aspect = w / h;
    const portrait = isPortrait(aspect, this.boardYaw !== 0);
    // 次に呼ぶかどうかの判定はこの形を基準にする(onResize を参照)
    this._fitAspect = aspect;
    this.camera.aspect = aspect;
    this.camera.fov = portrait ? 55 : 45;

    const yaw = portrait ? Math.PI / 2 : 0;
    if (yaw !== this.boardYaw) {
      this.boardYaw = yaw;
      this.tokenRot = portrait ? Math.PI : 0;
      // 構図の切り替え: 既定方位へ移動し、数字トークンも読める向きに回す
      this.camera.position.copy(this.controls.target).addScaledVector(this._defaultDir(), 12);
      for (const t of this.tokens) t.rotation.y = this.tokenRot;
      // 方位角は構図中心 ±60° に制限(「横向き」への迷子を防ぐ)
      this.controls.minAzimuthAngle = yaw - Math.PI / 3;
      this.controls.maxAzimuthAngle = yaw + Math.PI / 3;
      this._layoutBarbTrack(); // 蛮族の航路も構図の奥側へ置き直す
    }

    // 画面横方向に収めるべき半径: 縦構図では島の短軸(≈4.5)、横構図では長軸(≈5.8)。
    // 盤が広いモード(航海者たち)ではその倍率ぶん引く。
    const k = this._boardScale();
    const Rh = (portrait ? 4.6 : 5.8) * k;
    const Rv = (portrait ? 5.6 : 5.0) * k;
    const halfV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const dist = Math.max(Rv / halfV, Rh / (halfV * aspect));
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.lengthSq() < 0.5) dir.copy(this._defaultDir());
    this.camera.position.copy(this.controls.target).addScaledVector(dir, dist);
    this.controls.maxDistance = Math.max(24, dist * 1.3);
    // 広い盤でも寄って数字を確かめられるように、近づける下限も緩める
    this.controls.minDistance = 5;
    const fog = /** @type {THREE.Fog} */ (this.scene.fog);
    fog.near = dist + 14;
    fog.far = dist + 36;
    this.camera.updateProjectionMatrix();
  }

  // ---- 静的レイヤー ----

  /** @param {GameState} state */
  setGame(state) {
    // board.version は発明家(数字トークン交換)で進む
    // 盤の柄も鍵に入れる ── 入れないと、柄を変えても静的レイヤー
    // (海・地形・地表)が古い色のまま使い回される
    const key = `${state.seed}:${state.mode}:${state.board.version ?? 0}:${this.boardSkin?.id ?? 'default'}`;
    if (this.gameKey === key) return;
    this.gameKey = key;
    // 盤の広がり(カメラの引き具合と、トークンの大きさに使う)。
    // **歩く側も同じ値を要る** ── トークンの上に立てる範囲が広がるので、
    // terrain.js の boardScale を通す。
    const prevK = this.boardK;
    this.boardK = boardScale(state.board);
    // 盤の広さが変わったらカメラを取り直す(モードを切り替えたとき)
    if (prevK !== this.boardK && this._w && this._h) this._fitCamera(this._w, this._h);
    this._stale.push(...this.staticGroup.children);
    this.staticGroup.clear();
    this.pickGroup.clear();
    this.diceGroup.clear();
    this.tokens = [];
    this.diceAnims = [];
    this.prevPieceKeys = null;
    this.robberHex = null;
    this.robberAnim = null;
    this.barbPos = null;
    this.shipAnim = null;
    if (this.merchantMesh) {
      this.scene.remove(this.merchantMesh);
      this.merchantMesh = null;
    }
    this.merchantKey = null;
    this.flameGroup.clear();
    this.flames = [];
    this.flameKey = '';
    this._disposeBreath();

    // 海(シェーダー): 深さのグラデーション・波・岸辺の泡
    const centersXZ = state.board.hexIds
      .filter((hid) => state.board.hexes[hid].terrain !== 'sea')
      .map((hid) => {
        const c = hexCenterOf(hid);
        return new THREE.Vector2(c.x, c.y);
      });
    const sea = makeSea(centersXZ);
    this.seaUniforms = sea.uniforms;
    this.seaMesh = sea.mesh; // 潜ったとき、水面を裏からも描くために持っておく
    this.staticGroup.add(sea.mesh);
    // ShaderMaterial は影を受けないため、透明な影受け面を重ねる
    this.seaShadowMat = new THREE.ShadowMaterial({ opacity: 0.24 });
    const shadowCatcher = new THREE.Mesh(
      new THREE.CircleGeometry(34, 48),
      this.seaShadowMat,
    );
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = SEA_Y + 0.005;
    shadowCatcher.receiveShadow = true;
    this.staticGroup.add(shadowCatcher);

    // 砂浜 + タイル + 装飾 + トークン
    // 苔だけは置き場所を溜めておいて、最後に1つのメッシュにまとめる
    for (const hid of state.board.hexIds) {
      const c = hexCenterOf(hid);
      const hex = state.board.hexes[hid];

      // 航海者たち: 海のヘックスは当たり判定だけ置いて、見た目は海のまま
      if (hex.terrain === 'sea') {
        const seaPicker = new THREE.Mesh(GEO.hexFlat, PICK_MAT);
        seaPicker.position.set(c.x, SEA_Y + 0.02, c.y);
        seaPicker.userData = { kind: 'hex', id: hid };
        this.pickGroup.add(seaPicker);
        continue;
      }

      const beach = new THREE.Mesh(GEO.beach, mat(0xd9bf82, { roughness: 1 }));
      beach.position.set(c.x, 0.02, c.y);
      beach.receiveShadow = true;
      this.staticGroup.add(beach);

      // 盤の柄(gear.js の board)。柄が色を持っていればその色、無ければ変換
      // ── 2D盤・見本と同じ1本の出どころを通す
      const shift = this.boardSkin?.shift ?? null;
      const tile = new THREE.Mesh(GEO.tile,
        mat(boardTopNum(hex.terrain, TERRAIN_COLORS[hex.terrain], this.boardSkin)));
      tile.position.set(c.x, 0.06, c.y);
      tile.receiveShadow = true;
      tile.castShadow = true;
      tile.userData = { kind: 'hex', id: hid };
      this.staticGroup.add(tile);
      // ヘックスの当たり判定はタイル全面(盗賊移動などでどこをタップしても反応する)
      const hexPicker = new THREE.Mesh(GEO.hexFlat, PICK_MAT);
      hexPicker.position.set(c.x, TILE_TOP + 0.02, c.y);
      hexPicker.userData = { kind: 'hex', id: hid };
      this.pickGroup.add(hexPicker);

      const cap = makeTerrainCap(hid, hex.terrain, shift);
      if (cap) this.staticGroup.add(cap);
      decorateHex(this.staticGroup, hid, hex.terrain);

      if (hex.token) {
        const token = new THREE.Mesh(GEO.token, [
          mat(0xe8ddbe),
          new THREE.MeshStandardMaterial({ map: tokenTexture(hex.token), roughness: 0.8 }),
          mat(0xe8ddbe),
        ]);
        // 盤が広いモードではカメラが引くぶんトークンが小さく見えるので、
        // ヘックスからはみ出さない範囲で大きくする(2D と同じ考え)
        if (this.boardK > 1) token.scale.setScalar(Math.min(1.35, this.boardK));
        token.position.set(c.x, TILE_TOP + 0.025, c.y);
        token.rotation.y = this.tokenRot; // 構図に合わせて数字を読める向きに
        token.castShadow = true;
        this.staticGroup.add(token);
        this.tokens.push(token);
      }
      // 漁師たち: 湖には数字トークンがないので、魚の出る出目を1枚にまとめて置く
      if (hex.terrain === 'lake') {
        const sign = lakeSignSprite(LAKE_NUMBERS);
        // 盗賊コマは湖の中央に立つので、札は手前側にずらして重ならないようにする
        sign.position.set(c.x, TILE_TOP + 0.16, c.y + 0.5);
        this.staticGroup.add(sign);
      }
    }

    // 漁師たち: 漁場(港のない海岸辺)
    for (const f of state.board.fisheries ?? []) {
      const e = LAYOUT.edges[f.edgeId];
      const len = Math.hypot(e.x, e.y) || 1;
      const sx = e.x + (e.x / len) * 0.5;
      const sz = e.y + (e.y / len) * 0.5;
      const buoy = new THREE.Mesh(GEO.pole, mat(0x1d4a63));
      buoy.position.set(sx, SEA_Y + 0.18, sz);
      buoy.castShadow = true;
      this.staticGroup.add(buoy);
      const sign = fisherySprite(f.number);
      sign.position.set(sx, SEA_Y + 0.5, sz);
      this.staticGroup.add(sign);
    }

    // 港
    this.portSpots = [];
    for (const port of state.board.ports) {
      const e = LAYOUT.edges[port.edgeId];
      const len = Math.hypot(e.x, e.y) || 1;
      const sx = e.x + (e.x / len) * 0.6;
      const sz = e.y + (e.y / len) * 0.6;
      this.portSpots.push(new THREE.Vector3(sx, 0, sz));
      const pierMat = mat(0x8a6238);
      for (const vid of e.v) {
        const v = LAYOUT.vertices[vid];
        const from = new THREE.Vector3(v.x, TILE_TOP - 0.05, v.y);
        const to = new THREE.Vector3(sx, SEA_Y + 0.06, sz);
        const dir = to.clone().sub(from);
        const pier = new THREE.Mesh(GEO.box, pierMat);
        pier.scale.set(dir.length(), 0.045, 0.07);
        pier.position.copy(from).add(to).multiplyScalar(0.5);
        pier.rotation.y = -Math.atan2(dir.z, dir.x);
        pier.rotation.z = Math.asin(dir.y / dir.length());
        pier.castShadow = true;
        this.staticGroup.add(pier);
      }
      const pole = new THREE.Mesh(GEO.pole, mat(0x6f4e26));
      pole.position.set(sx, SEA_Y + 0.25, sz);
      pole.castShadow = true;
      this.staticGroup.add(pole);
      const sign = portSprite(port.type);
      sign.position.set(sx, SEA_Y + 0.62, sz);
      // 盤面ゲームの表示物なので、島を歩く間は小さくする(walk-mode.js)。
      // 目印にするための大きさなので、棒人間の隣に立つと看板が画面を埋める。
      sign.userData.portSign = true;
      this.staticGroup.add(sign);
    }

    // ピッキング用: 頂点・辺
    for (const vid of boardVertexIds(state.board)) {
      this.pickGroup.add(this._pickerAt('vertex', vid, vpos(vid), 1));
    }
    for (const eid of boardEdgeIds(state.board)) {
      const e = LAYOUT.edges[eid];
      const p = this._pickerAt('edge', eid, new THREE.Vector3(e.x, TILE_TOP, e.y), 0.7);
      this.pickGroup.add(p);
    }
  }

  /**
   * @param {PickKind} kind
   * @param {string} id
   * @param {THREE.Vector3} pos
   * @param {number} scale
   */
  _pickerAt(kind, id, pos, scale) {
    const m = new THREE.Mesh(GEO.pickVertex, PICK_MAT);
    m.position.copy(pos);
    m.scale.setScalar(scale);
    m.userData = { kind, id };
    return m;
  }

  // ---- 動的レイヤー ----

  /**
   * @param {GameState} state
   * @param {UiState} ui
   */
  update(state, ui) {
    this.setGame(state);
    this.dynamicGroup.clear();

    // key を持たせて「新しく置かれたコマ」を検出し、出現ポップさせる
    /**
     * @param {string} key
     * @param {THREE.Object3D} obj
     */
    const addPiece = (key, obj) => {
      obj.userData.key = key;
      obj.userData.baseScale = obj.scale.clone();
      this.dynamicGroup.add(obj);
    };

    for (const [eid, road] of Object.entries(state.roads)) {
      addPiece(`road:${eid}:${road.player}`, makeRoad(eid, road.player));
    }
    for (const eid of ui.pendingEdges ?? []) {
      addPiece(`pending:${eid}`, makeRoad(eid, 0, 0.5));
    }
    for (const [eid, ship] of Object.entries(state.ships ?? {})) {
      addPiece(`ship:${eid}:${ship.player}`, placeShip(makeShip(ship.player), eid, state.board));
    }
    if (state.board.pirate != null) {
      const c = hexCenterOf(state.board.pirate);
      const p = makePirate();
      p.position.set(c.x, SEA_Y + 0.02, c.y);
      addPiece(`pirate:${state.board.pirate}`, p);
    }

    for (const vid of Object.keys(state.walls ?? {})) {
      const w = new THREE.Mesh(GEO.wall, mat(0xb7aa93));
      w.rotation.x = Math.PI / 2;
      w.rotation.z = Math.PI * 0.65;
      w.position.copy(vpos(vid));
      w.position.y += 0.03;
      w.scale.setScalar(1.4);
      w.castShadow = true;
      addPiece(`wall:${vid}`, w);
    }

    // 見張り塔(ドラゴンの島): 建物の脇に立てる
    for (const [vid, pid] of Object.entries(state.towers ?? {})) {
      const t = makeTower(PLAYER_COLORS_3D[pid]);
      t.position.copy(vpos(vid));
      t.position.x += 0.2;
      t.position.z -= 0.14;
      addPiece(`tower:${vid}:${pid}`, t);
    }

    for (const [vid, b] of Object.entries(state.buildings)) {
      const piece = b.type === 'city'
        ? makeCity(b.player, this.pieceSkin)
        : makeSettlement(b.player, this.pieceSkin);
      piece.position.copy(vpos(vid));
      piece.rotation.y = (hashStr(vid) % 628) / 100;
      addPiece(`bld:${vid}:${b.type}:${b.player}`, piece);
    }

    for (const vid of Object.values(state.metropolis ?? {})) {
      if (vid == null || !state.buildings[vid]) continue;
      const crown = new THREE.Mesh(
        GEO.crown,
        mat(0xffd24a, { metalness: 0.6, roughness: 0.35, emissive: 0x9c7a10, emissiveIntensity: 0.35 }),
      );
      crown.position.copy(vpos(vid));
      crown.position.y += 0.72;
      crown.scale.setScalar(1.3);
      addPiece(`metro:${vid}`, crown);
    }

    for (const [vid, k] of Object.entries(state.knights ?? {})) {
      const piece = makeKnight(k);
      piece.position.copy(vpos(vid));
      addPiece(`knight:${vid}:${k.level}:${k.active}`, piece);
    }

    // 出現ポップ(初回構築時は除く)
    const keys = new Set(this.dynamicGroup.children.map((c) => c.userData.key));
    if (this.prevPieceKeys) {
      const now = performance.now();
      for (const child of this.dynamicGroup.children) {
        if (!this.prevPieceKeys.has(child.userData.key)) {
          child.userData.spawnAt = now;
          child.scale.setScalar(0.05);
        }
      }
    }
    this.prevPieceKeys = keys;

    // 蛮族船: トラック前進で島へ接近、襲来(リセット)で衝撃波を出して引き返す
    if (state.mode === 'cak') {
      this.ship.visible = true;
      this.barbTrack.visible = true;
      const pos = state.barbarians.position;
      if (this.barbPos == null) {
        this.shipBase.copy(this._shipSpot(pos));
        this.barbPos = pos;
        this._updateBarbTrack(pos);
      } else if (pos !== this.barbPos) {
        if (pos < this.barbPos) {
          this._spawnAttackFx(this.shipBase); // 襲来!
          this.shipAnim = { fromPos: this.barbPos, toPos: pos, t0: performance.now() + 500, dur: 2200 };
        } else {
          this.shipAnim = { fromPos: this.barbPos, toPos: pos, t0: performance.now(), dur: 1300 };
        }
        this.barbPos = pos;
        this._updateBarbTrack(pos);
      }
    } else {
      this.ship.visible = false;
      this.barbTrack.visible = false;
    }

    // 商人(進歩カード): 保持者の色のテントをヘックス脇に置く
    const mKey = state.merchant ? `${state.merchant.hexId}:${state.merchant.player}` : null;
    if (this.merchantKey !== mKey) {
      if (this.merchantMesh) {
        this.scene.remove(this.merchantMesh);
        this.merchantMesh = null;
      }
      if (state.merchant) {
        this.merchantMesh = makeMerchant(PLAYER_COLORS_3D[state.merchant.player]);
        const c = hexCenterOf(state.merchant.hexId);
        this.merchantMesh.position.set(c.x + 0.45, TILE_TOP, c.y + 0.3);
        this.scene.add(this.merchantMesh);
      }
      this.merchantKey = mKey;
    }

    // 盗賊/ドラゴン: ヘックスが変わったらジャンプ/飛翔移動
    const isDragon = state.mode === 'dragon';
    this.dragonMesh.visible = isDragon;
    this.robber.visible = !isDragon;
    if (this.robberHex !== state.board.robber) {
      const to = this._robberPos(state.board.robber);
      if (this.robberHex == null) {
        this.robber.position.copy(to);
        this.dragonMesh.position.copy(to);
      } else {
        this.robberAnim = {
          from: this._robberPos(this.robberHex),
          to,
          t0: performance.now(),
        };
      }
      this.robberHex = state.board.robber;
    }

    // 炎上ヘックス(ドラゴンの島): 燃えている集合が変わったら組み直す。
    // ドラゴンの現在地で新たに火がついた場合は「到着 → 火炎ブレス → 着火」の順で見せる
    const burning = Object.keys(state.burned ?? {})
      .filter((h) => state.burned[h] > state.turn)
      .sort();
    this.currentBurning = burning;
    const fkey = burning.join(',');
    if (fkey !== this.flameKey) {
      const prev = new Set(this.flameKey.split(',').filter(Boolean));
      const added = burning.filter((h) => !prev.has(h));
      if (isDragon && added.includes(state.board.robber)) {
        this._disposeBreath();
        this.pendingBreath = { hexId: state.board.robber, phase: 'wait' };
      }
      this.flameKey = fkey;
      this._rebuildFlames(burning);
    }

    this._updateHighlights(state, ui);
  }

  /**
   * 選べる場所・選んだ場所の印の材質。盤は手のたびに組み直すので使い回す
   * @param {'pulse' | 'solid'} kind
   * @param {number} color
   * @param {number} opacity
   */
  _markMat(kind, color, opacity) {
    const key = `${kind}:${color}:${opacity}`;
    let m = this._markMats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
      this._markMats.set(key, m);
    }
    m.opacity = opacity;   // 点滅で変わっているので、組み直すたびに戻す
    return m;
  }

  /**
   * @param {GameState} state
   * @param {UiState} ui
   */
  _updateHighlights(state, ui) {
    this.highlightGroup.clear();
    this.pulseMats = [];
    const h = ui.highlights ?? {};

    /** @param {number} color */
    const pulseMat = (color) => {
      // 点滅は全部そろって明滅するので、色ごとに1つで足りる
      const m = this._markMat('pulse', color, 0.5);
      if (!this.pulseMats.includes(m)) this.pulseMats.push(m);
      return m;
    };
    /**
     * @param {number} color
     * @param {number} [opacity]
     */
    const solidMat = (color, opacity = 0.75) => this._markMat('solid', color, opacity);

    for (const vid of h.vertices ?? []) {
      const s = new THREE.Mesh(GEO.hlVertex, pulseMat(0xffe166));
      s.position.copy(vpos(vid));
      s.position.y += 0.08;
      this.highlightGroup.add(s);
    }
    // 辺は「置ける道の形」で光らせる。点で示すと小さすぎて選べる場所が分からない。
    // 辺はヘックス境界(薄い砂色)の上に乗るので、濃い縁取りを敷かないと埋もれる。
    /**
     * @param {string} eid
     * @param {THREE.Material} mat
     * @param {number} len
     * @param {number} thick
     * @param {number} width
     * @param {number} y
     */
    const edgeBar = (eid, mat, len, thick, width, y) => {
      const [v1, v2] = LAYOUT.edges[eid].v.map(vpos);
      const dir = v2.clone().sub(v1);
      const s = new THREE.Mesh(GEO.box, mat);
      s.scale.set(dir.length() * len, thick, width);
      s.position.copy(v1).add(v2).multiplyScalar(0.5);
      s.position.y = y;
      s.rotation.y = -Math.atan2(dir.z, dir.x);
      this.highlightGroup.add(s);
    };
    // 縁取りは点滅させない ── 一緒に薄くなると枠として働かず、色が濁るだけになる
    const edgeCasing = () =>
      this._markMat('solid', 0x14100a, 0.8);
    for (const eid of h.edges ?? []) {
      edgeBar(eid, edgeCasing(), 0.72, 0.06, 0.22, TILE_TOP + 0.045);
      edgeBar(eid, pulseMat(0xffd23f), 0.62, 0.12, 0.14, TILE_TOP + 0.07);
    }
    for (const hid of h.hexes ?? []) {
      const c = hexCenterOf(hid);
      const s = new THREE.Mesh(GEO.hexFlat, pulseMat(0xffe166));
      s.position.set(c.x, TILE_TOP + 0.04, c.y);
      this.highlightGroup.add(s);
    }

    this._addRoute(state, ui.route ?? []);
    this._addSigns(ui);

    const sel = ui.selected;
    if (sel) {
      if (sel.vertexId) {
        const s = new THREE.Mesh(GEO.hlVertex, solidMat(0x53e08a));
        s.scale.setScalar(1.15);
        s.position.copy(vpos(sel.vertexId));
        s.position.y += 0.08;
        this.highlightGroup.add(s);
      }
      if (sel.edgeId) {
        edgeBar(sel.edgeId, edgeCasing(), 0.76, 0.07, 0.24, TILE_TOP + 0.05);
        edgeBar(sel.edgeId, solidMat(0x53e08a), 0.66, 0.14, 0.16, TILE_TOP + 0.075);
      }
      if (sel.hexId) {
        const c = hexCenterOf(sel.hexId);
        const s = new THREE.Mesh(GEO.hexFlat, solidMat(0x53e08a, 0.3));
        s.position.set(c.x, TILE_TOP + 0.045, c.y);
        this.highlightGroup.add(s);
      }
    }
  }

  /**
   * 最長交易路を光らせる。道の下に明るい帯を敷き、端から端へ光を流す。
   * 道の色は変えない(誰の道かが分からなくなる)
   * @param {GameState} state
   * @param {string[]} route
   */
  _addRoute(state, route) {
    this._routeLen = route.length;
    route.forEach((eid, i) => {
      const m = (this._routeMats[i] ??= new THREE.MeshBasicMaterial({
        map: glowTexture(), color: 0xffe9a0, transparent: true, depthWrite: false, toneMapped: false,
      }));
      const [v1, v2] = LAYOUT.edges[eid].v.map(vpos);
      const dir = v2.clone().sub(v1);
      const g = new THREE.Group();
      // 下の帯は道からはみ出すにじみ、上の線は道の背の光
      const halo = new THREE.Mesh(GEO.glow, m);
      const line = new THREE.Mesh(GEO.box, m);
      if (state.ships?.[eid]) {
        placeShip(g, eid, state.board);   // 船は海の上、岸から離れた所にいる
        halo.scale.set(dir.length() * 1.1, 1, 0.9);
        halo.position.y = 0.02;
        g.add(halo);
      } else {
        g.position.copy(v1).add(v2).multiplyScalar(0.5);
        g.position.y = TILE_TOP;
        g.rotation.y = -Math.atan2(dir.z, dir.x);
        halo.scale.set(dir.length() * 1.12, 1, 0.62);
        halo.position.y = 0.035;
        line.scale.set(dir.length() * 0.6, 0.012, 0.04);
        line.position.y = 0.118;
        g.add(halo, line);
      }
      this.highlightGroup.add(g);
    });
  }

  /**
   * 最長交易路・最大騎士力の札を立てる。置く場所を選んでいる間は、
   * 選べる場所を隠さないように引っこめる
   * @param {UiState} ui
   */
  _addSigns(ui) {
    const h = ui.highlights ?? {};
    const busy = h.vertices?.length || h.edges?.length || h.hexes?.length || ui.selected;
    for (const sign of ui.signs ?? []) {
      if (busy && sign.kind !== 'tip') continue;   // おすすめの札は、選んでいる間にこそ要る
      const key = `honor:${sign.kind}:${sign.player}:${sign.count}`;
      let m = this._signMats.get(key);
      if (!m) {
        const tex = new THREE.CanvasTexture(signCanvas(sign));
        tex.colorSpace = THREE.SRGBColorSpace;
        m = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false });
        this._signMats.set(key, m);
      }
      const sp = new THREE.Sprite(m);
      const w = 0.98 * (this.boardK ?? 1);   // 広い盤では引いて写るので、そのぶん大きく
      sp.scale.set(w, (w * SIGN_H) / SIGN_W, 1);
      sp.center.set(0.5, 0);
      sp.position.copy(vpos(sign.vertexId));
      sp.position.y += 0.4;
      sp.renderOrder = 5;
      this.highlightGroup.add(sp);
    }
  }

  /** @param {number} t */
  _tickRoute(t) {
    const n = this._routeLen;
    if (!n) return;
    const head = (t / 170) % (n + 7);   // 流れきってから少し間を置く
    for (let i = 0; i < n; i += 1) {
      const wave = this._calm?.matches ? 0.4 : Math.exp(-((head - 1 - i) ** 2) / 1.6);
      this._routeMats[i].opacity = 0.72 + 0.28 * wave;
      this._routeMats[i].color.setRGB(1, 0.78 + 0.2 * wave, 0.3 + 0.6 * wave);
    }
  }

  // ---- ピッキング ----

  /**
   * @param {PickKind} kind
   * @param {number} clientX
   * @param {number} clientY
   * @param {string[]} candidates
   * @returns {string | null}
   */
  pick(kind, clientX, clientY, candidates) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const cands = new Set(candidates);
    const hits = this.raycaster.intersectObjects(this.pickGroup.children, false);
    for (const hit of hits) {
      const { kind: k, id } = hit.object.userData;
      if (k === kind && cands.has(id)) return id;
    }
    return null;
  }

  // 盤を、画面のこの範囲(キャンバスの中のピクセル)に収める。null で元どおり。
  // カメラは動かさず映す範囲だけをずらすので、向きも拡大も利用者のもののまま残る
  /**
   * @param {{ left: number, top: number, right: number, bottom: number } | null} box
   * @param {Board} [board]
   */
  setClear(box, board) {
    this._clearTo = { k: 1, x: 0, y: 0 };
    if (!box || !board) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.clearViewOffset();
    this.camera.updateMatrixWorld();
    const pts = boardVertexIds(board).map((v) => vpos(v).project(this.camera));
    const xs = pts.map((p) => ((p.x + 1) / 2) * w);
    const ys = pts.map((p) => ((1 - p.y) / 2) * h);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    // 縮めすぎると角を押せなくなるので、6割で止める
    const k = Math.max(0.6, Math.min(1, (box.right - box.left) / (x1 - x0), (box.bottom - box.top) / (y1 - y0)));
    this._clearTo = {
      k,
      x: (x0 + x1) / 2 - (box.left + box.right) / 2 / k,
      y: (y0 + y1) / 2 - (box.top + box.bottom) / 2 / k,
    };
    this._applyClear();
  }

  _tickClear() {
    const a = this._clear;
    const b = this._clearTo;
    if (a.k === b.k && a.x === b.x && a.y === b.y) return;
    const near = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 0.5 && Math.abs(a.k - b.k) < 0.002;
    this._clear = near ? { ...b } : {
      k: a.k + (b.k - a.k) * 0.18, x: a.x + (b.x - a.x) * 0.18, y: a.y + (b.y - a.y) * 0.18,
    };
    this._applyClear();
  }

  _applyClear() {
    const { k, x, y } = this._clear;
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    if (k === 1 && !x && !y) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, x, y, w / k, h / k);
  }

  // 視点を初期アングルに戻す
  resetView() {
    this.controls.target.set(0, 0, 0); // 回転軸は島の中心
    this.camera.position.copy(this.controls.target).addScaledVector(this._defaultDir(), 12);
    this._w = this._h = 0; // 距離の再フィットを強制
    this.onResize();
  }

  // 論理要素のスクリーン座標(テスト・チュートリアル表示用)
  /**
   * @param {PickKind} kind
   * @param {string} id
   * @returns {[number, number]}
   */
  screenPos(kind, id) {
    let p;
    if (kind === 'vertex') p = vpos(id);
    else if (kind === 'edge') {
      const e = LAYOUT.edges[id];
      p = new THREE.Vector3(e.x, TILE_TOP, e.y);
    } else {
      const c = hexCenterOf(id);
      p = new THREE.Vector3(c.x, TILE_TOP, c.y);
    }
    const v = p.clone().project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return [
      r.left + ((v.x + 1) / 2) * r.width,
      r.top + ((1 - (v.y + 1) / 2) / 1) * r.height,
    ];
  }

  dispose() {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
