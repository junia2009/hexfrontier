// ボタン(data-act)と受け手の突き合わせ。
//
// 受け手は画面ごとの onAct に分かれている(src/main.js の actionHandlers)。
// 分けたぶん、次の2つが目で見ても気づけない:
//   - ボタンはあるのに、どこも受けていない(押しても何も起きない)
//   - 2か所が同じ名前を受けている(先のほうだけが効く)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const dir = (d) => readdirSync(new URL(`../${d}/`, import.meta.url))
  .filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`);

const HANDLER_FILES = ['src/main.js', 'src/demo/player.js', ...dir('src/ui')];

// 名前 → 受けているファイル
const handled = new Map();
for (const f of HANDLER_FILES) {
  const src = read(f);
  const at = src.search(/function onAct\(/);
  if (at < 0) continue;
  const body = src.slice(at);
  for (const m of body.matchAll(/case '([a-z][a-z0-9-]*)':|act !== '([a-z-]+)'/g)) {
    const name = m[1] ?? m[2];
    handled.set(name, [...(handled.get(name) ?? []), f]);
  }
}

test('ボタン: 同じ名前を2か所で受けていない', () => {
  const twice = [...handled].filter(([, files]) => files.length > 1);
  assert.deepEqual(twice, []);
});

test('ボタン: 画面に出しているものは、必ずどこかが受けている', () => {
  const missing = [];
  let seen = 0;
  for (const f of ['index.html', ...HANDLER_FILES, ...dir('src/render')]) {
    const src = read(f).replace(/^\s*\/\/.*$/gm, ''); // 説明文の data-act は数えない
    // 直書きと、並びの部品(seg)への引数
    for (const m of src.matchAll(/data-act="([a-z][a-z0-9-]*)|\bseg\('([a-z][a-z0-9-]*)'/g)) {
      const name = m[1] ?? m[2];
      seen += 1;
      // `meet-${…}` のように組み立てる名前は、接頭辞までしか見られない
      const ok = name.endsWith('-')
        ? [...handled.keys()].some((k) => k.startsWith(name))
        : handled.has(name);
      if (!ok) missing.push(`${f}: ${name}`);
    }
  }
  assert.ok(seen > 100, `ボタンを拾えていない(${seen}件)`);
  assert.deepEqual(missing, []);
});

test('ボタン: onAct を持つ画面は、全部 main.js の振り分けに入っている', () => {
  const main = read('src/main.js');
  const list = main.match(/const actionHandlers = \[([\s\S]*?)\];/)[1];
  for (const f of HANDLER_FILES) {
    if (f === 'src/main.js' || !/function onAct\(/.test(read(f))) continue;
    const make = read(f).match(/export function (create\w+)\(app\)/)[1];
    const name = main.match(new RegExp(`const (\\w+) = ${make}\\(app\\)`))?.[1];
    assert.ok(name && new RegExp(`\\b${name}\\b`).test(list), `${f} が actionHandlers に無い`);
  }
});

// 部品の関数に名前を渡して作るボタン(actionBtn('buy-dev', …) など)は、
// 上の拾いかたでは見えない。受け手の側から逆にたどれば、綴りがずれたときに気づける
test('ボタン: 受けている名前は、必ずどこかの画面に出てくる', () => {
  const screens = ['index.html', 'src/shell.js', ...HANDLER_FILES, ...dir('src/render')]
    .map((f) => read(f).replace(/^\s*\/\/.*$/gm, '').replace(/case '[^']+':/g, '').replace(/act !== '[^']+'/g, ''))
    .join('\n');
  const orphans = [...handled.keys()].filter((name) => {
    if (new RegExp(`['"\`]${name}['":]`).test(screens)) return false;
    // `meet-${…}` のように組み立てるもの
    const [head] = name.split(/(?<=-)/);
    return !screens.includes(`data-act="${head}\${`);
  });
  assert.deepEqual(orphans, []);
});
