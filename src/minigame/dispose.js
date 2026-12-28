// @ts-check
// 使い終わった立体の後始末。
//
// three.js は、画面から外しただけでは GPU 側の形と材質を手放さない。
// 島は出入りのたびに体・飾り・店を組み直すので、捨て忘れるとそのぶん積もる。
// 同じ手順を9か所に書いていたのを、ここ1つにまとめてある。

import * as THREE from 'three';

/**
 * その物に付いている材質(無ければ空)。箱の面ごとの材質は配列で入っている
 * @param {THREE.Object3D} o
 * @returns {THREE.Material[]}
 */
export function materialsOf(o) {
  const m = /** @type {Partial<THREE.Mesh>} */ (o).material;
  if (!m) return [];
  return Array.isArray(m) ? m : [m];
}

/**
 * root より下の形と材質を捨てる(画面から外すのは呼ぶ側)。
 *
 * **Sprite の geometry は捨てない。** three が全 Sprite で1つを使い回して
 * いるので、1つ捨てると他の光の輪や名札まで道連れになる。
 * @param {THREE.Object3D} root
 */
export function disposeTree(root) {
  root.traverse((o) => {
    if (!(o instanceof THREE.Sprite)) /** @type {Partial<THREE.Mesh>} */ (o).geometry?.dispose();
    for (const m of materialsOf(o)) m.dispose();
  });
}
