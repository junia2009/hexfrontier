// @ts-check
// 描き起こしたアイコン。
//
// 絵文字は端末ごとに絵柄も色も違い、紙と線の画面に置くと浮く。
// 1色の図形にして、色は周りの文字(currentColor)に合わせる。

/** 24×24 の枠の中身 */
const SHAPES = {
  // 資源
  wood: '<path d="M12 2 5 11h3l-4 6h7v5h2v-5h7l-4-6h3z"/>',
  brick: '<path d="M2 5h9v5H2zM13 5h9v5h-9zM2 12h5v5H2zM9 12h9v5H9zM20 12h2v5h-2z"/>',
  sheep: '<path d="M7 7a4 4 0 0 1 6-2 4 4 0 0 1 6 2 4 4 0 0 1 1 7l-1 1v5h-2.5v-4h-6v4H8v-5a4 4 0 0 1-2-3l-4-1V8l3-1z"/>',
  wheat: '<path d="M11 22V10h2v12zM12 1l3 4-3 4-3-4zM6 6l5 3v4L6 11zM18 6l-5 3v4l5-2zM6 12l5 3v4l-5-2zM18 12l-5 3v4l5-2z"/>',
  ore: '<path d="M2 20 9 6l4 6 3-4 6 12z"/>',
  // 商品
  cloth: '<path d="M4 3h16v4H4zM6 8h12v2H6zM6 11h12v2H6zM6 14h12v2H6zM4 17h16v4H4z"/>',
  coin: '<path fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4 5 6-5 6-5-6z"/>',
  paper: '<path fill-rule="evenodd" d="M5 2h10l4 4v16H5zm3 7v2h8V9zm0 4v2h8v-2zm0 4v2h5v-2z"/>',
  // 建てるもの
  road: '<path d="M3 17 17 3l4 4L7 21z"/>',
  house: '<path d="M12 3 2 11h3v10h14V11h3z"/>',
  city: '<path d="M2 21V11l5-4 5 4v2h10v8zM12 11V7h10v4z"/>',
  card: '<path fill-rule="evenodd" d="M5 2h14v20H5zm7 5-3.5 5 3.5 5 3.5-5z"/>',
  knight: '<path d="M12 2 3 5v7c0 5 4 8 9 10 5-2 9-5 9-10V5z"/>',
  wall: '<path d="M2 5h4v3h3V5h6v3h3V5h4v16H2z"/>',
  improve: '<path d="M12 2l8 9h-5v4H9v-4H4zM4 18h16v3H4z"/>',
  tower: '<path d="M6 2h3v2h2V2h2v2h2V2h3v6l-2 2v12H8V10L6 8z"/>',
  ship: '<path d="M11 2v12H4zM13 5l6 9h-6zM2 16h20l-4 6H6z"/>',
  move: '<path d="M12 1l4 5h-3v5h5V8l5 4-5 4v-3h-5v5h3l-4 5-4-5h3v-5H6v3l-5-4 5-4v3h5V6H8z"/>',
  fish: '<path d="M2 12c4-7 11-7 15-1l5-4v10l-5-4c-4 6-11 6-15-1z"/>',
  trade: '<path d="M3 8h13V4l6 6-6 6v-4H3zM21 20H8v2l-5-3 5-3v2h13z"/>',
  // 手番・道具
  dice: '<path fill-rule="evenodd" d="M4 2h16l2 2v16l-2 2H4l-2-2V4zm3.5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm4.5 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/>',
  next: '<path d="M3 3l11 9-11 9zM16 3h4v18h-4z"/>',
  chart: '<path d="M3 12h4v9H3zM10 3h4v18h-4zM17 8h4v13h-4z"/>',
  log: '<path d="M3 4h3v3H3zM8 4h13v3H8zM3 10.5h3v3H3zM8 10.5h13v3H8zM3 17h3v3H3zM8 17h13v3H8z"/>',
  menu: '<path d="M3 5h18v3H3zM3 11h18v3H3zM3 17h18v3H3z"/>',
  compass: '<path fill-rule="evenodd" d="M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22zm0 2.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17zM12 5l3 7-3 7-3-7z"/>',
  cup: '<path d="M6 2h12v2h4v4c0 3-2 5-5 5-1 2-2 3-4 3v3h4v3H7v-3h4v-3c-2 0-3-1-4-3-3 0-5-2-5-5V4h4z"/>',
  // ルール
  hex: '<path d="M12 1 22 7v10l-10 6L2 17V7z"/>',
  flame: '<path d="M12 1c1 5 7 7 7 14a7 7 0 0 1-14 0c0-4 3-5 3-8 2 1 3 3 3 5 2-3 2-7 1-11z"/>',
  // 入口
  play: '<path d="M5 2l15 10L5 22z"/>',
  book: '<path d="M2 4c4-1 7 0 9 2v15c-2-2-5-3-9-2zM22 4c-4-1-7 0-9 2v15c2-2 5-3 9-2z"/>',
  walk: '<circle cx="13" cy="3.5" r="2.5"/><path d="M10 7h4l2 4 3 1v2l-4-1-1.5-2-.5 4 3 3v5h-2.5v-4L10 16l-1 3-4 4-1.5-2L7 17l1-7-2 1v3H4V9.5z"/>',
  people: '<circle cx="8" cy="6" r="3.5"/><path d="M1 21v-5c0-3 3-5 7-5s7 2 7 5v5z"/><circle cx="17.5" cy="7" r="2.8"/><path d="M17 21v-5c0-2-1-3.5-2.5-4.700C19 10.5 23 12 23 15.5V21z"/>',
  sound: '<path d="M2 8h5l6-5v18l-6-5H2zM16 7c3 2 3 8 0 10zM19 3c6 4 6 14 0 18v-3c3-3 3-9 0-12z"/>',
  mute: '<path d="M2 8h5l6-5v18l-6-5H2zM16 8l2-2 6 10-2 2zM22 6l2 2-6 10-2-2z"/>',
};

/** @typedef {keyof typeof SHAPES} IconName */

/**
 * @param {IconName} name
 * @returns {string}
 */
export const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[name]}</svg>`;

// index.html に直に書いてあるボタンへ流し込む(<i data-ic="名前"></i>)
export function fillIcons() {
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-ic]'))) {
    el.innerHTML = icon(/** @type {IconName} */ (el.dataset.ic));
  }
}
