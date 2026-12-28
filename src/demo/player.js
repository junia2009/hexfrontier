// あそびかたデモの始めと終わり。台本を実物の盤・島に当てる口
//
// app は main.js の窓口(中身は main.js の `const app`)。

import { track } from '../analytics.js';

export function createDemoPlayer(app) {
  // 台本は実物のルールエンジンを動かすので、CPU の自動進行だけ止めて場を明け渡す。
  let demoDriver = null; // DemoDriver(使い回す。イベント登録が増えないように1つだけ作る)
  let demoScript = null; // 遅延読み込みした script.js
  let demoChapter = null;
  let demoRunning = false;
  let demoReturn = 'title'; // 終了後に戻る画面

  // 次の短編。**節をまたがない**(script.js の nextChapter) ── 「騎士」を
  // 見終えて基本の話に戻されると、見ている人は自分がどこにいるか分からなくなる。
  // 節の終わりまで来たら null を返し、一覧へ戻す
  function nextDemoChapter() {
    if (!demoScript || !demoChapter) return null;
    return demoScript.nextChapter(demoChapter.id);
  }

  const demoHost = {
    getState: () => app.state,
    getUi: () => app.ui,
    // 台本の下ごしらえ(資源配布・出目の仕込み)。複製してから書き換える。
    patchState: (fn) => {
      const s = structuredClone(app.state);
      fn(s);
      app.setState(s);
      app.refresh();
    },
    setUi: (patch) => {
      if (patch) Object.assign(app.ui, patch);
      app.refresh();
    },
    act: (action) => app.doAction(action),
    boardPos: (kind, id) => app.boardPos(kind, id),
    resetView: () => app.renderer3d?.resetView(),
    nextChapterTitle: () => nextDemoChapter()?.title ?? null,
    exit: (where) => endDemo(where),

    // ---- 島の短編(chapter.island)----
    //
    // 島は盤ではないので、state を差し替えて見せることができない。
    // **台本は操作をデータで書き、当てるのはここ** ── 台本に関数を書くと
    // node のテストから確かめられず、`data-act` の綴り間違いが
    // 「押しても何も起きない動画」になって気づけない。
    island: (op) => app.islandAuto.run(op),
  };

  async function startDemo(chapterId, from = 'title') {
    if (app.isOnline()) app.session.leave(false);
    const [{ DemoDriver }, script, scenario] = await Promise.all([
      import('./driver.js'),
      import('./script.js'),
      import('./scenario.js'),
    ]);
    demoScript = script;
    demoChapter = script.findChapter(chapterId);
    track('demo', demoChapter.title);
    demoReturn = from;
    app.stopCpu();
    demoRunning = true;
    app.islandAuto.stop();      // 前の章の自動運転が残っていたら止める
    app.setSeat(0);
    // 前の章の島が残っていたら、ここでも畳む ── 一覧から直に別の章へ
    // 飛んだときなど、endDemo を通らない道があるため(二重に畳んでも無害)
    if (app.walk) app.island.dispose();
    if (demoChapter.island) {
      // 島の章は盤を作らない。**実物の島にそのまま入る**
      app.menu.walkSetup.mode = demoChapter.mode ?? 'base';
      await app.island.enter();
    } else {
      app.setGame(scenario.buildDemoState(demoChapter.mode, {
        finishSetup: !demoChapter.fromSetup, midTurn: demoChapter.midTurn,
      }));
      app.setScreen('game');
      if (app.viewMode === '3d' && !app.renderer3dFailed) await app.ensureRenderer3d();
      app.refresh();
    }
    demoDriver ??= new DemoDriver(demoHost);
    demoDriver.run(demoChapter);
  }

  // where: 'back'(戻る) | 'play'(そのルールで対戦を始める) | 'next'(次の章)
  function endDemo(where) {
    const next = where === 'next' ? nextDemoChapter() : null;
    demoDriver?.stop();
    demoRunning = false;
    // **自動運転を止める。** 止めないと、閉じたあとも裏の輪が回り続けて
    // 島を畳んだ walk を触りにいく(次の章の島を勝手に歩かせる)
    app.islandAuto.stop();
    // **島を畳む。** 島の章は実物の島に入るので、畳まないと walk が生きたまま
    // 残り、次に盤の短編を開いても画面には島が映り続ける(字幕だけが進む)
    // ── 「再生されているようで画面に映らない」と言われたのがこれ。
    // 次が島の章でも、いったん畳んでから入り直す(島は章ごとに違う)。
    if (app.walk) app.island.dispose();
    if (next) {
      startDemo(next.id, demoReturn);
      return;
    }
    if (where === 'play') {
      app.settings.mode = demoChapter.mode;
      app.setScreen('game');
      app.newGame();
      return;
    }
    app.showTitleBoard();
    // 一覧から入ったら一覧へ戻す ── 続けて別の短編を選べるように
    app.setScreen({ rules: 'rules', demos: 'demos' }[demoReturn] ?? 'title');
  }

  // 知らない名前なら false
  function onAct(act, arg) {
    switch (act) {
      case 'demo': startDemo(arg, { rules: 'rules', demos: 'demos' }[app.screen] ?? 'title'); return true;
      default: return false;
    }
  }

  return {
    get running() { return demoRunning; },
    get chapter() { return demoChapter; },
    get driver() { return demoDriver; },
    start: startDemo,
    end: endDemo,
    onAct,
  };
}
