// @ts-check
// ルール(どの島で遊ぶか)の選びかた。
//
// 名前だけ並べても、初めての人には違いが分からない。対戦を始める画面では
// 「何をする島か」と勝利点まで見せ、ほかの画面では絵と名前だけにする。

/** @import { IconName } from './icons.js' */
/** @import { Mode } from '../types.d.ts' */

import { pointsToWin } from '../rules/victory.js';
import { MODES } from '../state.js';
import { icon } from './icons.js';

/** @type {Record<Mode, IconName>} */
const MODE_SHAPE = { base: 'hex', cak: 'knight', dragon: 'flame', fish: 'fish', sea: 'ship' };

// 色は index.html の .m-〇〇 にある
/** @param {Mode} mode */
export const modeIcon = (mode) => `<span class="micon m-${mode}">${icon(MODE_SHAPE[mode])}</span>`;

/** 勝つのに要る点数。ルールの正本(victory.js)から引く @param {Mode} mode */
export const modeGoal = (mode) => pointsToWin(/** @type {any} */ ({ mode, players: [] }));

/**
 * 説明付きの一覧(対戦を始める画面)
 * @param {string} act
 * @param {string} current
 */
export const modeListHtml = (act, current) => `<div class="mlist" role="radiogroup" aria-label="ルール">${
  MODES.map((m) => `<button class="mrow ${m.id === current ? 'sel' : ''}" role="radio"
    aria-checked="${m.id === current}" data-act="${act}:${m.id}">${modeIcon(m.id)}
    <span class="mtext"><b>${m.name}</b><small>${m.desc}</small></span>
    <span class="mgoal">${modeGoal(m.id)}点</span></button>`).join('')}</div>`;

/**
 * 絵と名前だけの並び(待機画面・設定・島えらび)
 * @param {string} act
 * @param {string} current
 * @param {boolean} [disabled]
 */
export const modeSegHtml = (act, current, disabled = false) => `<div class="seg seg-grid mseg">${
  MODES.map((m) => `<button class="${m.id === current ? 'sel' : ''}" data-act="${act}:${m.id}"
    ${disabled ? 'disabled' : ''}>${modeIcon(m.id)}${m.label}</button>`).join('')}</div>`;
