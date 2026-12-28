// @ts-check
// 島を歩く「すがた」の一覧。
//
// THREE を使わない。実際のメッシュは body.js がこの表を読んで組み立てる。
//
// 骨格(頭・胴・腰・腕2本・脚2本)は変えない。pose.js の姿勢が全部そのまま
// 使えるのが大事で、耳やしっぽを足すだけなら歩き・ジャンプ・釣り・エモートを
// 作り直さずに済む。脚の無い生きもの(スライムなど)を入れたくなったら、
// そのときは姿勢から作り直すことになる。
//
// **番号(id)は通信に乗る。既存の番号を入れ替えない** ── 相手が古い版を
// 開いていると、ねこのつもりがドラゴンに見える。足すときは後ろへ。

// 寸法は body.js の CUTE を基準に、必要なところだけ上書きする。
// 脚の長さを変えるときは hipY も同じだけ動かすこと(靴が宙に浮く)。
//
// **CUTE の値を動かしたら、ここの上書きも同じ率で動かすこと。**
// 上書きは「基準からどれだけずらすか」のつもりで書いてあるのに、実際には
// 絶対値なので、基準だけ大きくすると上書きしたすがただけ取り残される。
// 実際、頭を 0.105 → 0.112 にしたときに、頭を上書きしている
// ひつじ・かえる・ドラゴン・きつねだけ頭が 9% 小さいままになった。

/**
 * すがた。parts は付ける部品、props は体つきの差し替え(body.js が読む)
 * @typedef {{
 *   id: number, key: string, label: string, icon: string, fur: boolean,
 *   accent?: number, face?: number, props?: Record<string, any>, parts: Record<string, any>,
 *   top?: number,
 * }} Species
 * @type {Species[]}
 */
export const SPECIES = [
  {
    id: 1,
    key: 'human',
    label: 'ひと',
    icon: '🧍',
    // 服に色が付く(今までの棒人間)
    fur: false,
    parts: {},
  },
  {
    id: 2,
    key: 'cat',
    label: 'ねこ',
    icon: '🐱',
    fur: true,
    accent: 0xffd9e2,          // 耳の内側・鼻先
    // ぎつねと見分けるための形: 丸く広い顔・小さい耳・丸い鼻先・ひげ
    props: { headW: 1.07 },
    parts: { ears: 'cat', tail: 'cat', snout: true, whiskers: true },
  },
  {
    id: 3,
    key: 'bear',
    label: 'くま',
    icon: '🐻',
    fur: true,
    accent: 0xf3dcc0,
    // ずんぐり。胴を太く、脚を短く(hipY も一緒に下げる)
    props: { bodyR: 0.089, hipY: 0.104, thigh: 0.032, shin: 0.030, armR: 0.034 },
    parts: { ears: 'round', snout: true, tail: 'bob' },
  },
  {
    id: 4,
    key: 'sheep',
    label: 'ひつじ',
    icon: '🐑',
    fur: true,
    accent: 0x2f2f3a,
    face: 0x3a3a44,            // 顔だけ暗くする(もこもこはその人の色)
    props: { headR: 0.105, hipY: 0.106, thigh: 0.032, shin: 0.032 },
    parts: { fluff: true, wool: true, ears: 'droop', tail: 'bob' },
    top: 0.01,                 // もこもこのぶん背が高くなる(実測 +0.006)
  },
  {
    id: 5,
    key: 'penguin',
    label: 'ペンギン',
    icon: '🐧',
    fur: true,
    accent: 0xfff4dd,          // お腹
    // 腕はヒレなので短く太く。脚も短い
    props: {
      hipY: 0.100, thigh: 0.030, shin: 0.028,
      upperArm: 0.036, foreArm: 0.032, armR: 0.030, handR: 0.033,
      bodyR: 0.082,
      // 目・ほっぺ・口は白い顔の**上に載せる**。既定の位置のままだと
      // 白い顔の中に沈む ── 目は既定 z=0.80R で前端が 0.955R、白い顔の面は
      // その高さで 0.964R なので、わずかに埋まって黒目が削れていた
      // (帽子と目がつながって、目がほとんど見えなかった原因)。
      eye: { r: 0.235, x: 0.415, y: 0.02, z: 0.92 },
      blush: { r: 0.18, x: 0.56, y: -0.26, z: 0.92 },
      // 口は嘴の上に線として置く。嘴の下に別に口を描くと、山羊ひげのような
      // 黒い塊が付いて見えた。嘴の合わせ目に重ねれば、驚いたときは嘴が開く。
      mouth: { r: 0.10, tube: 0.018, y: -0.16, z: 1.16 },
    },
    // 手足も鳥のものに替える(ミトンの腕と靴のままだと、色を塗っても
    // ペンギンに見えない)。白い顔 + 黒い帽子で顔の輪郭を作る。
    parts: {
      beak: true, mask: true, belly: true, flipper: true, webbed: true, tail: 'wedge',
    },
  },
  {
    id: 6,
    key: 'frog',
    label: 'かえる',
    icon: '🐸',
    fur: true,
    accent: 0xe9f5c8,          // お腹
    props: { headR: 0.107, hipX: 0.058, legR: 0.038 },
    parts: { eyesOnTop: true, belly: true },
  },
  {
    id: 7,
    key: 'dragon',
    label: 'ドラゴン',
    icon: '🐉',
    fur: true,
    accent: 0xffe08a,          // 角・背びれ・翼の膜
    // 少しだけ大きく構える(小さいと「かっこいい」から遠ざかる)
    props: { bodyR: 0.082, headR: 0.109 },
    parts: { horns: true, wings: true, tail: 'dragon', spikes: true, snout: true },
    top: 0.06,                 // 反った角のぶん
  },
  {
    id: 8,
    key: 'fox',
    label: 'きつね',
    icon: '🦊',
    fur: true,
    accent: 0xfff4e2,          // 耳の内側・しっぽの先・ほお毛・あご
    // ねこと見分けるための形: 細い顔・前へ突き出た鼻面・顔幅ほどの大きな耳・
    // ほお毛。さらに耳先と膝から下を濃く染める(きつねらしい色の置き方)。
    props: { headR: 0.107, headW: 0.90 },
    parts: {
      ears: 'fox', earTip: true, tail: 'fox', muzzle: true, ruff: true, socks: true,
    },
    top: 0.06,                 // 大きな耳のぶん
  },
];

export const SPECIES_MAX = SPECIES.length;
export const DEFAULT_SPECIES = 1;

const BY_ID = new Map(SPECIES.map((s) => [s.id, s]));
const BY_KEY = new Map(SPECIES.map((s) => [s.key, s]));

// 知らない番号は「ひと」に落とす。古い版の相手が新しい番号を送ってきても、
// 姿が消えるより、とりあえず立っているほうがよい。
/** @param {number | null | undefined} id @returns {Species} */
export function speciesById(id) {
  return BY_ID.get(id ?? DEFAULT_SPECIES) ?? SPECIES[0];
}

/** @param {string} key */
export function speciesByKey(key) {
  return BY_KEY.get(key) ?? null;
}

// 通信に乗せる前に丸める。範囲外・でたらめは既定のすがたに。
/** @param {unknown} id */
export function cleanSpecies(id) {
  const n = Math.round(Number(id));
  return Number.isFinite(n) && BY_ID.has(n) ? n : DEFAULT_SPECIES;
}

// 一覧が壊れていないか(番号の穴・重複・欠けた項目)
export function speciesOk() {
  return SPECIES.every((s, i) => s.id === i + 1 && s.key && s.icon && s.label
    && typeof s.fur === 'boolean' && s.parts && typeof s.parts === 'object');
}
