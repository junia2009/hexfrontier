// @ts-check
// 歩いている島の見取り図(店の品)
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */

import { drawMinimap } from '../render/minimap.js';
import { owns } from '../shop.js';
import { lsGet, lsSet } from '../storage.js';

/** @param {App} app */
export function createWalkMap(app) {
  // ---- 島の地図(店の「島の見取り図」)----
  //
  // **歩きながら見える絵**にしてある。文字で「右前・歩いて約5秒」と並べて
  // いたころは、読んでも頭の中で方角に直す必要があり、しかもパネルを開くと
  // 時間が止まっていた ── それでは使い道がない、というのが作り直した理由。
  //
  // 出すかどうかはこの端末に覚える(邪魔なときはしまえる)。
  let mapOn = lsGet('walkMap') !== 'off';
  /** @type {number | null} */
  let mapRaf = null;
  const MAP_SIZE = 92;

  function mapVisible() {
    return app.screen === 'walk' && !!app.walk && mapOn && owns(app.progress, 'islandMap');
  }

  const mapEl = () => /** @type {HTMLCanvasElement | null} */ (document.getElementById('walk-map'));

  function syncWalkMap() {
    const el = mapEl();
    if (!el) return;
    const on = mapVisible();
    el.classList.toggle('on', on);
    if (on) {
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (el.width !== MAP_SIZE * dpr) {
        el.width = MAP_SIZE * dpr;
        el.height = MAP_SIZE * dpr;
      }
      if (!mapRaf) mapRaf = requestAnimationFrame(drawWalkMap);
    } else if (mapRaf) {
      cancelAnimationFrame(mapRaf);
      mapRaf = null;
    }
  }

  // 地図を描き直す。**動くのは自分の印だけ**なので 15コマ/秒で足りる
  // (島の形も目印も変わらない)。
  let mapLast = 0;
  function drawWalkMap(now = 0) {
    mapRaf = mapVisible() ? requestAnimationFrame(drawWalkMap) : null;
    if (!mapRaf || now - mapLast < 66) return;
    mapLast = now;
    const el = mapEl();
    const ctx = el?.getContext('2d');
    const w = app.walk?.walker;
    if (!ctx || !w) return;
    drawMinimap(ctx, app.state, {
      size: MAP_SIZE,
      dpr: Math.min(3, window.devicePixelRatio || 1),
      at: { x: w.pos.x, z: w.pos.z, facing: w.facing },
    });
  }

  function toggleWalkMap() {
    mapOn = !mapOn;
    lsSet('walkMap', mapOn ? 'on' : 'off');
    syncWalkMap();
    app.renderBag();
    app.sfx.play('ui');
    app.walkNote(mapOn ? '🗺 地図を出した' : '🗺 地図をしまった');
  }

  // 知らない名前なら false
  /**
   * @param {string} act
   * @returns {boolean}
   */
  function onAct(act) {
    if (act !== 'walk-map-toggle') return false;
    toggleWalkMap();
    return true;
  }

  return {
    sync: syncWalkMap,
    onAct,
    get isOn() { return mapOn; },
  };
}
