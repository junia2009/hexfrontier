// 型の検査(npm run typecheck)から、うっかり外れないようにする。
//
// 検査の対象は「先頭に // @ts-check があるファイル」なので、この1行が消えると
// **エラー0件のまま、何も見ていない**状態になる。型そのものの検査は
// typescript が要るのでここでは回さない(テストは node_modules 無しで動かす)。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const url = (f) => new URL(`../${f}`, import.meta.url);
const dir = (d) => readdirSync(url(`${d}/`)).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`);

const TYPED = [
  'src/actions.js', 'src/state.js', 'src/rng.js', 'src/storage.js', 'src/typed.js', 'src/lesson.js',
  ...dir('src/rules'), ...dir('src/rules/cak'), ...dir('src/net'), ...dir('server'),
  ...dir('src/ai'),
  'src/ui-sync.js', 'src/ui-highlights.js', 'src/ui-confirm.js', 'src/board-click.js',
  'src/input.js', 'src/view-fit.js',
  ...dir('src/ui'), 'src/main.js',
  ...dir('src/minigame'), ...dir('src/minigame/meet'),
  ...dir('src/render'), ...dir('src/render3d'),
  'src/terrain.js', 'src/shadow-fit.js', 'src/gear.js',
];

test('型: ルール・通信・CPU・ボタン処理・島・盤の描画のファイルは、全部検査の対象になっている', () => {
  const missing = TYPED.filter((f) => !readFileSync(url(f), 'utf8').startsWith('// @ts-check\n'));
  assert.deepEqual(missing, []);
  assert.ok(TYPED.length >= 119, `拾えたファイルが少なすぎる(${TYPED.length}件)`);
});
