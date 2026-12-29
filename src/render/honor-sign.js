// @ts-check
// 盤に立てる「最長交易路」「最大騎士力」の札。2Dの盤と3Dの盤で同じ絵を使う。
// 数字チップを隠さない幅に収めるため、字は2文字まで(正式な名前は点数の札を開くと出る)

/** @import { HonorSign } from '../types.d.ts' */

import { PLAYER_COLORS } from './board-render.js';

export const SIGN_W = 212;
export const SIGN_H = 92;

const TEXT = { road: '最長', army: '騎士' };

/** @type {Map<string, HTMLCanvasElement>} */
const cache = new Map();

const FONT = '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif';

/** はじめての対戦のおすすめ。番号は丸、行き先は「次はここ」 @param {CanvasRenderingContext2D} g @param {number} count */
function drawTip(g, count) {
  g.fillStyle = '#ffd23f';
  g.strokeStyle = '#17384d';
  g.lineWidth = 6;
  g.beginPath();
  if (count) g.arc(SIGN_W / 2, SIGN_H / 2, SIGN_H / 2 - 4, 0, Math.PI * 2);
  else g.roundRect(4, 8, SIGN_W - 8, SIGN_H - 16, 16);
  g.fill();
  g.stroke();
  g.fillStyle = '#17384d';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `800 ${count ? 62 : 44}px ${FONT}`;
  g.fillText(count ? String(count) : '次はここ', SIGN_W / 2, SIGN_H / 2 + 4, SIGN_W - 24);
}

/** 札の絵。左の帯が持ち主の色 @param {HonorSign} sign */
export function signCanvas({ kind, player, count }) {
  const key = `${kind}:${player}:${count}`;
  let cv = cache.get(key);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = SIGN_W;
  cv.height = SIGN_H;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  if (kind === 'tip') {
    drawTip(g, count);
    cache.set(key, cv);
    return cv;
  }
  g.fillStyle = PLAYER_COLORS[player];
  g.beginPath();
  g.roundRect(3, 3, SIGN_W - 6, SIGN_H - 6, 12);
  g.fill();
  g.fillStyle = '#fffdf3';
  g.fillRect(132, 9, SIGN_W - 141, SIGN_H - 18);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  g.font = `800 54px ${FONT}`;
  g.fillText(TEXT[kind], 69, SIGN_H / 2 + 3, 112);
  g.fillStyle = '#17384d';
  g.font = '800 62px system-ui, sans-serif';
  g.fillText(String(count), 167, SIGN_H / 2 + 4, 62);
  cache.set(key, cv);
  return cv;
}
