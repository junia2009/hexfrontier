// @ts-check
// 盤のどこを光らせるか(= いま選べる場所)。設計書 §8.3
//
// ここが返す候補から board-click.js が選び、ui-confirm.js がアクションにする。
// **DOM に触らない**ので、そのまま検証できる(test/ui-highlights.test.js)。

/** @import { Action, EdgeId, GameState, Highlights, HonorSign, VertexId, Pid, ProgressParams, UiState } from './types.d.ts' */

import { validateAction } from './actions.js';
import {
  legalCityVertices, legalRoadEdges, legalRobberHexes, legalSettlementVertices,
  legalSetupEdges, legalSetupVertices, legalShipEdges,
} from './ai/legal-moves.js';
import { LAYOUT, boardVertexIds } from './rules/board.js';
import { razableCities } from './rules/cak/barbarians.js';
import {
  diplomatMovable, diplomatDestinations, deserterKnights, deserterSpots,
} from './rules/cak/progress-cards.js';
import { longestRoadPath } from './rules/victory.js';
import { pieceForEdge, roadBuildingSpots } from './rules/road-building.js';
import { movableShips } from './rules/sea.js';

// 最長交易路になっている道と船(たどった順)。持ち主がいなければ空。
// 選べる場所ではないので highlights とは分けて持つ
/** @param {GameState} state */
export function longestRoute(state) {
  const holder = state.longestRoad.player;
  return holder == null ? [] : longestRoadPath(state, holder);
}

// 上がタイルのまん中ではなく辺になっている角か。ここに立てた札は、
// 左右のタイルのあいだに収まって数字チップを隠さない
/** @param {VertexId} vid */
function openAbove(vid) {
  const at = LAYOUT.vertices[vid];
  return LAYOUT.vertexEdges[vid].some((e) => LAYOUT.edges[e].v.some((o) => {
    const v = LAYOUT.vertices[o];
    return Math.abs(v.x - at.x) < 0.01 && v.y < at.y - 0.01;
  }));
}

// 盤に立てる札。最長交易路は道のまん中あたり、最大騎士力は持ち主の町の上。
// 札どうしが重なって読めなくならないよう、騎士の札は道の札からいちばん遠い町を選ぶ
/**
 * @param {GameState} state
 * @param {EdgeId[]} route
 * @returns {HonorSign[]}
 */
export function honorSigns(state, route) {
  /** @type {HonorSign[]} */
  const signs = [];
  const { longestRoad, largestArmy } = state;
  if (longestRoad.player != null && route.length > 1) {
    // となり合う辺が分け合う角。1つおきに「上が空いた角」になる
    const joints = route.slice(1).map((e, i) =>
      /** @type {VertexId} */ (LAYOUT.edges[e].v.find((v) => LAYOUT.edges[route[i]].v.includes(v))));
    const mid = Math.floor(joints.length / 2);
    const vertexId = [joints[mid], joints[mid - 1], joints[mid + 1]].find((v) => v && openAbove(v))
      ?? joints[mid];
    if (vertexId) signs.push({ kind: 'road', player: longestRoad.player, count: longestRoad.length, vertexId });
  }
  if (state.mode !== 'cak' && largestArmy.player != null) {
    const from = signs.length ? LAYOUT.vertices[signs[0].vertexId] : { x: 0, y: 0 };
    /** @param {string} v */
    const far = (v) => Math.hypot(LAYOUT.vertices[v].x - from.x, LAYOUT.vertices[v].y - from.y);
    const own = Object.keys(state.buildings).filter((v) => state.buildings[v].player === largestArmy.player);
    const vertexId = own.sort((a, b) => Number(openAbove(b)) - Number(openAbove(a))
      || far(b) - far(a) || (a < b ? -1 : 1))[0];
    if (vertexId) signs.push({ kind: 'army', player: largestArmy.player, count: largestArmy.count, vertexId });
  }
  return signs;
}

// 光らせる場所を { vertices | edges | hexes } で返す。無ければ {}
/**
 * @param {GameState} state
 * @param {UiState} ui
 * @param {Pid} human
 * @returns {Highlights}
 */
export function computeHighlights(state, ui, human) {
  const m = ui.mode;
  if (m === 'setup-settlement') {
    return { vertices: legalSetupVertices(state, human) };
  }
  if (m === 'setup-road' && ui.pendingVertex) {
    return { edges: legalSetupEdges(state, ui.pendingVertex, ui.setupPiece) };
  }
  if (m === 'build-road' || m === 'fish-road') return { edges: legalRoadEdges(state, human) };
  if (m === 'build-ship') return { edges: legalShipEdges(state, human) };
  if (m === 'move-ship') return { edges: movableShips(state, human) };
  if (m === 'move-ship-to' && ui.shipFrom) {
    // 動かす船をいったん外した状態で置ける辺
    const without = { ...state, ships: { ...state.ships } };
    delete without.ships[ui.shipFrom];
    return { edges: legalShipEdges(without, human).filter((e) => e !== ui.shipFrom) };
  }
  if (m === 'build-settlement') return { vertices: legalSettlementVertices(state, human) };
  if (m === 'build-city') return { vertices: legalCityVertices(state, human) };
  if (m === 'move-robber') return { hexes: legalRobberHexes(state) };
  if (m === 'play-road-building') return { edges: roadBuildingHighlights(state, ui, human) };
  // ---- 都市と騎士 ----
  if (m === 'build-knight') {
    return {
      vertices: boardVertexIds(state.board).filter(
        (v) => validateAction(state, { type: 'BUILD_KNIGHT', player: human, vertexId: v }) === null,
      ),
    };
  }
  if (m === 'build-wall') {
    return {
      vertices: Object.keys(state.buildings).filter(
        (v) => validateAction(state, { type: 'BUILD_WALL', player: human, vertexId: v }) === null,
      ),
    };
  }
  if (m === 'move-knight' && ui.knightFrom) {
    const from = ui.knightFrom;
    return {
      vertices: boardVertexIds(state.board).filter(
        (v) =>
          validateAction(state, {
            type: 'MOVE_KNIGHT', player: human,
            fromVertexId: from, toVertexId: v,
          }) === null,
      ),
    };
  }
  if (m === 'raze-city') return { vertices: razableCities(state, human) };
  if (m === 'build-tower') {
    return {
      vertices: Object.keys(state.buildings).filter(
        (v) => validateAction(state, { type: 'BUILD_TOWER', player: human, vertexId: v }) === null,
      ),
    };
  }

  // ---- 進歩カード(対象を validate 総当たりでハイライト)----
  // prog-* に入るときは、必ずどの札かを progIndex に入れてある
  const index = /** @type {number} */ (ui.progIndex);
  /** @type {(params: Partial<ProgressParams>) => Action} */
  const progAct = (params) =>
    ({ type: 'PLAY_PROGRESS_CARD', player: human, index, params });
  if (m === 'prog-hex') {
    return {
      hexes: state.board.hexIds.filter((h) => validateAction(state, progAct({ hexId: h })) === null),
    };
  }
  if (m === 'prog-vertex') {
    return {
      vertices: boardVertexIds(state.board).filter(
        (v) => validateAction(state, progAct({ vertexId: v })) === null,
      ),
    };
  }
  if (m === 'prog-edge') {
    return {
      edges: Object.keys(state.roads).filter(
        (e) => validateAction(state, progAct({ edgeId: e })) === null,
      ),
    };
  }
  if (m === 'prog-hex2') {
    if (ui.pendingHexes.length === 0) {
      return {
        hexes: state.board.hexIds.filter((h) => {
          const t = state.board.hexes[h].token;
          return t && ![2, 6, 8, 12].includes(t);
        }),
      };
    }
    return {
      hexes: state.board.hexIds.filter(
        (h) => validateAction(state, progAct({ a: ui.pendingHexes[0], b: h })) === null,
      ),
    };
  }
  if (m === 'knight-displace') {
    const aw = state.awaiting;
    return { vertices: aw?.type === 'knightDisplace' ? aw.context.spots : [] };
  }
  if (m === 'desert-pick') return { vertices: deserterKnights(state, human) };
  if (m === 'desert-place') return { vertices: deserterSpots(state, human) };
  if (m === 'prog-moveroad') {
    // 1本目は自分の開いた道、2本目はその道を外した状態で置ける辺
    return {
      edges: ui.pendingEdges.length === 0
        ? diplomatMovable(state, human)
        : diplomatDestinations(state, human, ui.pendingEdges[0]),
    };
  }
  if (m === 'prog-knights') {
    // 選択済みのぶんを当てはめてから、まだ昇格できる騎士を出す
    return {
      vertices: Object.keys(state.knights).filter(
        (v) => !ui.pendingVertices.includes(v)
          && validateAction(state, progAct({ vertices: [...ui.pendingVertices, v] })) === null,
      ),
    };
  }
  if (m === 'prog-roads') return { edges: roadBuildingHighlights(state, ui, human) };
  return {};
}

// 街道建設で今タップできる辺。すでに選んだぶんを置いた前提で、
// いま選んでいる駒('road' か 'ship')の候補だけを光らせる。
/**
 * @param {GameState} state
 * @param {UiState} ui
 * @param {Pid} human
 */
function roadBuildingHighlights(state, ui, human) {
  const placed = roadBuildingPicks(state, ui);
  const piece = state.mode === 'sea' ? ui.roadPiece : 'road';
  return roadBuildingSpots(state, human, placed)
    .filter((s) => s.piece === piece)
    .map((s) => s.edgeId);
}

// 選択中の駒を [{ edgeId, piece }] で返す
/**
 * @param {GameState} state
 * @param {UiState} ui
 */
function roadBuildingPicks(state, ui) {
  return ui.pendingEdges.map((edgeId, i) => ({
    edgeId,
    piece: ui.pendingPieces[i] ?? pieceForEdge(state, edgeId),
  }));
}
