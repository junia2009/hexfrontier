// @ts-check
// 対戦の外の画面(ゲーム設定・盤まわり・島えらび・あそびかた・戦績)
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App, Progress, Screen } from '../app.d.ts' */
/** @import { Mode } from '../types.d.ts' */

import { gearOf, SLOT_IDS } from '../gear.js';
import { SPECIES } from '../minigame/species.js';
import { setTitle } from '../progress.js';
import { setHTML } from '../render/dom.js';
import { islandNoteHtml } from '../render/meet-guide.js';
import { modeListHtml, modeSegHtml } from '../render/mode-list.js';
import { gearPanelHtml, recordsHtml } from '../render/records.js';
import { rulesHtml } from '../render/rules-content.js';
import { dialogOf } from '../ui-sync.js';

/** @param {App} app */
export function createMenuPanels(app) {
  // ルール選択画面の描画(settings と連動)
  // 主役は「どの島で遊ぶか」。相手や出目は前に決めたままのことが多いので、
  // いまの中身を1行で見せて、変えたい人だけが開く。
  let setupOpen = false;
  function renderSelectPanel() {
    const panel = document.getElementById('select-panel');
    if (!panel || app.screen !== 'select') return;
    const s = app.settings;
    const diffs = [['easy', '弱い'], ['normal', '普通'], ['hard', '強い']];
    const dices = [['random', '純ランダム'], ['balanced', 'バランス']];
    /** @type {(act: string, options: string[][], current: string) => string} */
    const seg = (act, options, current) =>
      `<div class="seg">${options
        .map(([v, label]) => `<button class="${current === v ? 'sel' : ''}" data-act="${act}:${v}">${label}</button>`)
        .join('')}</div>`;
    /** @type {(options: string[][], v: string) => string} */
    const nameOf = (options, v) => options.find((o) => o[0] === v)?.[1] ?? '';
    const more = !setupOpen ? '' : `<div class="setup-body">
        <div class="srow"><span>相手</span>${seg('set-cpu', [['2', '2人'], ['3', '3人']], String(s.cpuCount))}</div>
        <div class="srow"><span>強さ</span>${seg('set-diff', diffs, s.difficulty)}</div>
        <div class="srow"><span>出目</span>${seg('set-dice', dices, s.diceMode)}</div>
        <div class="srow"><span>BGM</span>${seg('set-bgm', [['on', 'オン'], ['off', 'オフ']], s.bgm ? 'on' : 'off')}</div>
        <div class="srow"><span>効果音</span>${seg('set-sfx', [['on', 'オン'], ['off', 'オフ']], s.sfx ? 'on' : 'off')}</div>
        <div class="srow"><span>シード</span><input id="seed-input" inputmode="numeric" placeholder="空欄でランダム" value="${s.seed}"></div>
        <div class="srow"><span>見た目</span>
          <button class="gear-open" data-act="goto-gear">${gearLine(app.progress)}</button></div>
        <div class="row end"><button data-act="goto-rules:setup">選択肢の説明</button></div>
      </div>`;
    // シードを入れたまま閉じると、同じ島ばかり出る理由が分からなくなる
    const seed = String(s.seed ?? '').trim() ? '・シード指定' : '';
    panel.innerHTML = `
      <h3>どの島で遊ぶ?</h3>
      ${modeListHtml('set-mode', s.mode)}
      <div class="setup-more ${setupOpen ? 'open' : ''}">
        <button class="setup-line" data-act="setup-more" aria-expanded="${setupOpen}">
          <span>相手${s.cpuCount}人・${nameOf(diffs, s.difficulty)}・出目は${nameOf(dices, s.diceMode)}${seed}</span>
          <small>${setupOpen ? '閉じる' : '変える'}</small></button>${more}
      </div>
      <div class="setup-go">
        <button data-act="goto-title">戻る</button>
        <button class="primary" data-act="start-game">この島ではじめる</button>
      </div>`;
  }

  // 支度の画面に出す1行。**いま何を使っているかを、開かずに見せる。**
  // 「盤まわり ›」だけだと、中に何があるのか・いま何なのかが分からない
  /** @param {Progress} p */
  function gearLine(p) {
    return `${SLOT_IDS.map((s) => gearOf(p, s)?.icon ?? '').join(' ')} 盤まわりを選ぶ`;
  }

  // あそびかたの一覧。**台本は動的に読む** ── demo/script.js はルール
  // エンジンも一緒に引き連れてくるので、一覧のために最初の読み込みを
  // 重くしたくない。一度組み立てたら並びは変わらないので覚えておく。
  /** @type {{ sections: any, chapters: any } | null} */
  let demoIndexData = null;
  // **名前のまま持つ。** ここを `d.html(...)` のような呼び方にすると、
  // 「この画面は何で組み立てているか」を名前でたどっているテスト
  // (test/panel-scroll.test.js)が追えなくなる ── 実際そうして落とした
  /** @type {((sections: any, chapters: any, opts: { open: string | null }) => string) | null} */
  let demoIndexHtml = null;
  // 節を全部開いているか。**既定はどれも開かない**(まず目次を見せる)
  let demosOpenAll = false;
  async function renderDemosPanel() {
    const panel = document.getElementById('demos-panel');
    if (!panel || app.screen !== 'demos') return;
    if (!demoIndexData || !demoIndexHtml) {
      const [mod, script, scenario] = await Promise.all([
        import('../render/demo-index.js'),
        import('../demo/script.js'),
        import('../demo/scenario.js'),
      ]);
      demoIndexHtml = mod.demoIndexHtml;
      demoIndexData = {
        sections: script.DEMO_SECTIONS,
        chapters: script.DEMO_CHAPTERS.map((c) => ({
          id: c.id, section: c.section, title: c.title, lead: c.lead,
          seconds: scenario.chapterSeconds(c),
        })),
      };
      if (app.screen !== 'demos') return;   // 読んでいる間に画面が変わっていた
    }
    setHTML(panel, demoIndexHtml(demoIndexData.sections, demoIndexData.chapters,
      { open: demosOpenAll ? 'all' : null }));
  }

  // 盤まわりの画面。中身は持ち物の棚と同じ組み立てを使う
  // (買う場所と使う場所で見え方が違うと、さっき買ったものを見失う)。
  //
  // **流すのは .panel-scroll の中だけ。** `.rules-panel` は `overflow: hidden`
  // なので、中身を直に置くと画面に入りきらないぶんへ届かなくなる ── 実機で
  // **戻るボタンごと画面の外に出て、詰んだ**(手元の 390×844 では最後まで
  // 見えていて気づけなかった)。見出しと戻る口はパネルに直接置いて、
  // いつでも見えるようにする(戦績の画面と同じ形)。
  function renderGearPanel() {
    const panel = document.getElementById('gear-panel');
    if (!panel || app.screen !== 'gear') return;

    // 品を選ぶたびに丸ごと作り直すので、そのままだと巻き位置が先頭に戻る。
    // 盤の柄はいちばん下にあるので、**選ぶたびにサイコロまで飛ばされる**
    const keep = panel.querySelector('.panel-scroll')?.scrollTop ?? 0;

    setHTML(panel, `
      <h3>盤まわり</h3>
      <div class="panel-scroll">
        <div class="net-note">対戦の盤で使う見た目です。勝ち負けは変わりません。
          品は島の店で買えます。</div>
        ${gearPanelHtml(app.progress)}
      </div>
      <div class="row end rules-close">
        <button class="primary" data-act="goto-select">← ゲーム設定へ</button>
      </div>`);

    const after = panel.querySelector('.panel-scroll');
    if (after) after.scrollTop = keep;   // 行き過ぎはブラウザが丸めてくれる
  }

  // ひとりで島を歩くときの島えらび。
  //
  // **対戦の設定(settings)とは分ける。** 歩くのに CPU の数も難易度も要らないし、
  // 「歩くために選んだ島」で次の対戦が始まってしまうのも困る。
  // ここを設けるまでは、タイトルから歩くと**必ず都市と騎士の島**だった ──
  // タイトルの飾りの盤(showTitleBoard)をそのまま歩いていたため。
  /** @type {{ mode: Mode, seed: string }} */
  const walkSetup = { mode: 'base', seed: '' };

  // 島えらびの画面(タイトルの 🚶 から)
  function renderWalkSetupPanel() {
    const panel = document.getElementById('walkset-panel');
    if (!panel || app.screen !== 'walkset') return;
    /** @type {(act: string, options: string[][], current: string) => string} */
    const seg = (act, options, current) =>
      `<div class="seg ${options.length >= 4 ? 'seg-grid' : ''}">${options
        .map(([v, label]) => `<button class="${current === v ? 'sel' : ''}" data-act="${act}:${v}">${label}</button>`)
        .join('')}</div>`;
    // すがたはここでも選べるようにする(歩き始めてからでも 🧍 で変えられるが、
    // ひとりで歩くときは「自分の見た目を決めてから出る」ほうが自然)
    setHTML(panel, `
      <h3>島を歩く</h3>
      <div class="srow"><span>島</span>${modeSegHtml('walkset-mode', walkSetup.mode)}</div>
      ${islandNoteHtml(walkSetup.mode)}
      <div class="srow"><span>すがた</span>${seg('walkset-look',
        SPECIES.map((sp) => [String(sp.id), `${sp.icon} ${sp.label}`]), String(app.myLook))}</div>
      <div class="srow"><span>シード</span><input id="walk-seed-input" inputmode="numeric" placeholder="空欄でランダム" value="${walkSetup.seed}"></div>
      <div class="net-note">同じシードなら同じ島が出ます。気に入った島は控えておけます。</div>
      <div class="row end">
        <button data-act="goto-rules:meets">あそびかた</button>
        <button data-act="goto-title">← タイトル</button>
        <button class="primary" data-act="walkset-go">島に入る</button>
      </div>`);
  }

  // 説明書画面(タイトル・設定画面・ロビーから遷移)
  let rulesTab = 'basic';
  // 章を全部開いているか。**既定は先頭の1章だけ**(まず目次を見せる)。
  // タブを変えても引き継ぐ ── 全部読みたい人が毎回押し直さずに済む
  let rulesOpenAll = false;
  // 開く前の画面。閉じたらここへ戻す(ロビーから開いても部屋に戻れるように)
  /** @type {Screen} */
  let rulesFrom = 'title';
  function renderRulesPanel() {
    const panel = document.getElementById('rules-panel');
    if (!panel || app.screen !== 'rules') return;
    const backLabel = rulesFrom === 'select' ? '← 設定へ'
      : rulesFrom === 'online' ? '← 部屋へ' : '← タイトルへ';
    panel.innerHTML = `<h3>あそびかた</h3>${rulesHtml(rulesTab, { openAll: rulesOpenAll })}
      <div class="row end rules-close"><button class="primary" data-act="rules-back">${backLabel}</button></div>`;
  }

  // 戦績と実績の画面。保存されているのは端末のローカルだけ。
  // 戦績画面の見た目の状態(state ではないので ui とは別に持つ)
  /** @type {{ tab: string, selected: string | null, confirmingClear: boolean }} */
  let recordsView = { tab: 'stats', selected: null, confirmingClear: false };

  // 前回どのタブを描いたか。タブが変わったときだけ巻き位置を頭に戻す。
  /** @type {string | null} */
  let recordsDrawnTab = null;

  function renderRecordsPanel() {
    const panel = document.getElementById('records-panel');
    if (!panel || app.screen !== 'records') return;

    // innerHTML で丸ごと作り直すので、そのままだと中の巻き位置が失われる。
    // 下のほうのバッジを押すたびに先頭へ戻ってしまい、押した本人が
    // どこを見ていたか分からなくなる。同じタブに留まる間は持ち越す。
    const before = panel.querySelector('.panel-scroll');
    const keep = before && recordsDrawnTab === recordsView.tab ? before.scrollTop : 0;

    panel.innerHTML = recordsHtml(app.progress, recordsView);
    recordsDrawnTab = recordsView.tab;

    const after = panel.querySelector('.panel-scroll');
    if (!after) return;
    after.scrollTop = keep; // 行き過ぎはブラウザが丸めてくれる

    // 巻き位置を戻すだけでは足りない。バッジを選ぶと詳細のぶんだけ
    // 一覧の枠が縮むので、それまで下端に見えていたバッジが隠れる。
    // **押したバッジが隠れたときだけ**、必要な分そっと動かす。
    const sel = after.querySelector('.badge-a.sel');
    if (!sel) return;
    const box = after.getBoundingClientRect();
    const b = sel.getBoundingClientRect();
    const MARGIN = 6;
    if (b.bottom > box.bottom) after.scrollTop += b.bottom - box.bottom + MARGIN;
    else if (b.top < box.top) after.scrollTop -= box.top - b.top + MARGIN;
  }

  function renderAll() {
    renderSelectPanel();
    renderWalkSetupPanel();
    renderRulesPanel();
    renderRecordsPanel();
    renderGearPanel();
    renderDemosPanel();
  }

  function attach() {
    // シード入力(再描画されても値を保持する)。対戦の設定シートと、島えらび
    document.addEventListener('input', (e) => {
      const { id, value } = /** @type {HTMLInputElement} */ (e.target);
      if (id === 'seed-input') app.settings.seed = value;
      if (id === 'walk-seed-input') walkSetup.seed = value;
    });
  }

  // 知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
      case 'setup-more':
        setupOpen = !setupOpen;
        app.refresh();
        // 小さい画面では中身が「はじめる」の下に隠れるので、開いたところまで送る
        if (setupOpen) document.querySelector('.setup-more')?.scrollIntoView({ block: 'start' });
        return true;
      case 'goto-select': app.setScreen('select'); return true;
      case 'goto-gear': app.setScreen('gear'); return true;
      case 'goto-demos': app.setScreen('demos'); return true;
      case 'goto-rules':
        if (app.screen !== 'rules') rulesFrom = app.screen;
        if (arg) rulesTab = arg;
        app.setScreen('rules');
        return true;
      case 'goto-walk':      // タイトルの 🚶 → まず島を選ぶ
        app.setScreen('walkset');
        return true;
      // 島えらびの操作。walk- で始めると HUD のボタン(walk-look など)と
      // ぶつかるので、walkset- で分ける
      case 'walkset-mode':   // 歩く島を選んだ
        walkSetup.mode = arg;
        app.refresh();
        return true;
      case 'goto-records':
        app.ui.dialog = null; // 勝敗ダイアログから来ることがある
        // 実績を解除した直後なら、その実績を開いた状態で見せる
        recordsView = {
          tab: arg === 'ach' || app.ui.unlocked?.length ? 'ach' : 'stats',
          selected: app.ui.unlocked?.[0] ?? null,
          confirmingClear: false,
        };
        app.setScreen('records');
        return true;
      case 'rec-tab':
        recordsView = { ...recordsView, tab: arg, confirmingClear: false };
        app.refresh();
        return true;
      case 'ach-pick':
        // もう一度押したら閉じる
        recordsView = {
          ...recordsView,
          selected: recordsView.selected === arg ? null : arg,
        };
        app.refresh();
        return true;
      case 'title-set':
        app.setProgress(setTitle(app.progress, arg === 'none' ? null : arg));
        app.refresh();
        return true;
      // 消したら戻せないので、2段階にする(ダイアログは対戦画面でしか出せない)
      case 'records-clear':
        recordsView = { ...recordsView, confirmingClear: true };
        app.refresh();
        return true;
      case 'records-clear-cancel':
        recordsView = { ...recordsView, confirmingClear: false };
        app.refresh();
        return true;
      case 'records-clear-do':
        app.resetProgress();
        app.skin.applyGear();   // 買った柄も消えるので、既定の見た目に戻す
        recordsView = { tab: 'stats', selected: null, confirmingClear: false };
        app.refresh();
        return true;
      case 'rules-back': app.setScreen(rulesFrom === 'rules' ? 'title' : rulesFrom); return true;
      case 'rules-tab': {
        const d = dialogOf(app.ui, 'rules');
        if (d) d.tab = arg;
        else rulesTab = arg;
        app.refresh();
        return true;
      }
      case 'demos-openall':
        demosOpenAll = !demosOpenAll;
        app.refresh();
        return true;
      case 'rules-openall': {
        // **開き具合はここでしか持たない。** 章ごとの開け閉ては <details> が
        // 自分で覚えているので、こちらが数えると二重管理になる
        const d = dialogOf(app.ui, 'rules');
        if (d) d.openAll = !d.openAll;
        else rulesOpenAll = !rulesOpenAll;
        app.refresh();
        return true;
      }
      case 'rules-open':
        app.ui.dialog = { type: 'rules', tab: 'basic' };
        app.refresh();
        return true;
      case 'set-mode': app.settings.mode = arg; app.refresh(); return true;
      case 'set-cpu': app.settings.cpuCount = Number(arg); app.refresh(); return true;
      case 'set-diff': app.settings.difficulty = arg; app.refresh(); return true;
      case 'set-dice': app.settings.diceMode = arg; app.refresh(); return true;
      case 'reload-app': location.reload(); return true;
      default: return false;
    }
  }

  return {
    walkSetup,
    renderAll,
    renderGear: renderGearPanel,
    attach,
    onAct,
  };
}
