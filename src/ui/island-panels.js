// @ts-check
// 島の上で開くパネル(店・持ち物・掲示板・釣り図鑑・あそびかた)と、
// 上のバーから出す一覧(エモート・すがた)
//
// 開いている間は時間を止める ── 止めないと、パネルの裏でアタリが来て
// 見えないまま逃げられるし、歩いている途中なら海へ落ちる。
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */

import { marketBoard } from '../market.js';
import { EMOTES } from '../minigame/emote.js';
import { SPECIES } from '../minigame/species.js';
import { questBoard, wornHat } from '../progress.js';
import { setHTML } from '../render/dom.js';
import { meetGuideHtml } from '../render/meet-guide.js';
import { bagHtml, fishbookHtml, questsHtml, storeHtml } from '../render/records.js';
import { COIN_ICON } from '../rewards.js';
import { keysOf } from '../typed.js';
import {
  buyItem, cleanBagShelf, cleanShelf, ITEMS, ITEM_BY_ID, owns,
} from '../shop.js';

/** @param {App} app */
export function createIslandPanels(app) {
  // ---- 中身 ----

  // 店の中。屋台の前でだけ開く(店番のひとこと + 売り物)
  //
  // **どの棚を見ているか・どの品を開いているかは、ここが覚える。**
  // 描き直すのは買うたびなので、描く側が覚えると棚が毎回先頭に戻る。
  /** @type {{ shelf: string, open: string | null }} */
  let shopView = { shelf: 'tool', open: null };
  function renderShop() {
    const el = document.getElementById('walk-shop-body');
    if (el) el.innerHTML = storeHtml(app.progress, shopView);
  }

  // 持ち物。島のどこでも開ける ── 見取り図も砂時計も、店の前まで戻らないと
  // 使えないのでは意味がない。何も持っていない人にはボタンごと出さない。
  // **どの棚を見ているか・どの品を開いているかは、ここが覚える**(店と同じ)。
  // 描き直すのは品を使うたびなので、描く側が覚えると毎回先頭に戻る。
  /** @type {{ shelf: string, open: string | null }} */
  let bagView = { shelf: 'tool', open: null };
  function renderBag() {
    const el = document.getElementById('walk-bag-body');
    if (!el) return;
    el.innerHTML = bagHtml(app.progress, {
      mapOn: app.mapOn, skyTime: app.skyTime, hat: wornHat(app.progress),
      shelf: bagView.shelf, open: bagView.open,
    });
  }

  // 今日の依頼。掲示板の前でだけ開く(quests.js が中身、progress が進み具合)
  function renderQuests() {
    const el = document.getElementById('walk-quests-body');
    if (!el) return;
    // 相場は**持っている道具で釣れる魚だけ**出す(market.js)。深場の竿を
    // 持っていない人に「シーラカンスが高値」と言っても行きようがない。
    // 「いま沖へ投げているか」ではなく「開けるか」で見る ── 掲示板は
    // これから何を狙うかを決める場所なので、今この瞬間の投げ先ではない。
    const gates = { deep: owns(app.progress, 'deepRod'), night: owns(app.progress, 'lantern') };
    // ぬしは港の種類が決まっているので、**いまの島にある港だけ**渡す
    // (島は歩くたびに作り直される。無い港のぬしを勧めても行きようがない)
    const ports = app.walk?.spots?.map((/** @type {{ type: string }} */ s) => s.type) ?? null;
    el.innerHTML = questsHtml(questBoard(app.progress), {
      here: app.walk?.mode ?? app.settings.mode,
      market: marketBoard(Date.now(), gates, ports),
    });
  }

  // 釣り図鑑。島を出ずに見られるようにする
  function renderBook() {
    const el = document.getElementById('walk-book-body');
    if (el) el.innerHTML = fishbookHtml(app.progress, { walk: true });
  }

  // あそびかた。
  //
  // **この島の集まりのぶんだけを出す。** 歩いている最中に読むものなので、
  // 4つ全部を並べると目当てのところまでスクロールすることになる
  // (全部並べたものは、タイトルの説明書の「🎪集まり」タブにある)。
  // 大富豪だけは、いま入っているルールに印をつけて出す ── ゲームマスターが
  // 何を入れたのかは、卓に着く前に読めないと意味がない。
  function renderGuide() {
    setHTML(document.getElementById('walk-guide-body'),
      meetGuideHtml(app.walk?.meet?.id, { rules: app.contest?.rules ?? null }));
  }

  // ---- 開け閉め ----

  // id は要素の `walk-<名前>`。closes は、開くときに代わりに閉じるパネル
  // (エモートとすがたの一覧は、どれを開いても閉じる)
  /** @typedef {'shop' | 'bag' | 'quests' | 'book' | 'guide'} PanelName */
  /** @type {Record<PanelName, { render: () => void, closes: PanelName[] }>} */
  const PANELS = {
    shop: { render: renderShop, closes: ['guide', 'book'] },
    bag: { render: renderBag, closes: ['guide', 'book'] },
    quests: { render: renderQuests, closes: ['guide', 'book'] },
    book: { render: renderBook, closes: ['guide', 'shop'] },
    guide: { render: renderGuide, closes: ['book'] },
  };
  /** @type {Set<PanelName>} */
  const open = new Set();

  /**
   * @param {PanelName} name
   * @param {boolean} on
   */
  function setPanel(name, on) {
    if (!app.walk) return;
    const { render, closes } = PANELS[name];
    if (on) {
      app.endAim();   // パネルを開くと島が止まる。下見は続けられない
      open.add(name);
      render();
    } else {
      open.delete(name);
    }
    document.getElementById(`walk-${name}`)?.classList.toggle('on', !!on);
    if (on) {
      setEmotes(false);
      setLooks(false);
      for (const other of closes) setPanel(other, false);
    }
    app.walk.setPaused(!!on);
    // 移動スティックが出たままにならないように
    if (on) app.walkStickHide();
  }

  // エモート。上のバーのボタンで開いて、選ぶと1つ出して閉じる。
  let emotesOpen = false;
  /** @param {boolean} on */
  function setEmotes(on) {
    const el = document.getElementById('walk-emotes');
    if (!el) return;
    emotesOpen = !!on && !!app.walk && !app.walk.isFishing;
    if (emotesOpen && !el.childElementCount) {
      // 中身は一覧から作る。ここに文言を書くと emote.js とずれる
      el.innerHTML = EMOTES.map((e) =>
        `<button type="button" data-act="walk-emote-do:${e.id}">`
        + `<b>${e.icon}</b>${e.label}</button>`).join('');
    }
    if (emotesOpen) setLooks(false);
    el.classList.toggle('on', emotesOpen);
    document.querySelector('[data-act="walk-emote"]')?.classList.toggle('on', emotesOpen);
  }

  // すがた選び。**ひとりで歩くときにも選べるようにする**ため、部屋のロビーだけで
  // なく歩いている画面から開けるようにした(ロビーは散策部屋にしか無い)。
  // 中身は SPECIES から作る ── ここに名前を書くと species.js とずれる。
  let looksOpen = false;
  /** @param {boolean} on */
  function setLooks(on) {
    const el = document.getElementById('walk-looks');
    if (!el) return;
    looksOpen = !!on && !!app.walk && !app.walk.isFishing;
    if (looksOpen) {
      setEmotes(false);
      // 選んだものに印が付くので、開くたびに作り直す
      el.innerHTML = SPECIES.map((sp) =>
        `<button type="button" class="${sp.id === app.myLook ? 'sel' : ''}" `
        + `data-act="walk-look-do:${sp.id}"><b>${sp.icon}</b>${sp.label}</button>`).join('');
    }
    el.classList.toggle('on', looksOpen);
    document.querySelector('[data-act="walk-look"]')?.classList.toggle('on', looksOpen);
  }

  // 「もどる」を押した。手前に開いているものを1つだけ閉じて true。
  // 何も開いていなければ false
  function closeTop() {
    if (open.has('book')) { setPanel('book', false); return true; }
    if (open.has('guide')) { setPanel('guide', false); return true; }
    if (emotesOpen) { setEmotes(false); return true; }
    if (looksOpen) { setLooks(false); return true; }
    return false;
  }

  // 画面に触れた。一覧は引っ込める(選ばずに動き出したとき、出しっぱなしにしない)
  function closeLists() {
    if (emotesOpen) setEmotes(false);
    if (looksOpen) setLooks(false);
  }

  // 島を出る。**walk を捨てる前に呼ぶ**(捨てたあとの setPanel は何もしない)。
  // 1つでも残すと、次に入った島でパネルが開いたまま裏で時間が進む
  function closeAll() {
    for (const name of keysOf(PANELS)) setPanel(name, false);
    setEmotes(false);
    setLooks(false);
  }

  // ---- 入口のボタン ----

  function syncBagButton() {
    const el = document.getElementById('walk-bag-btn');
    if (el) el.style.display = ITEMS.some((i) => owns(app.progress, i.id)) ? '' : 'none';
  }

  // 店のボタン。屋台のそばに立っている間だけ出す(釣る・射ると同じ場所)
  function updateStoreButton() {
    document.getElementById('walk-store')?.classList.toggle('on', !!app.walk?.atShop && !app.walk?.isFishing);
  }

  // 掲示板のボタン。板の前に立っている間だけ出す
  function updateBoardButton() {
    document.getElementById('walk-board')?.classList.toggle('on', !!app.walk?.atBoard && !app.walk?.isFishing);
  }

  // 屋台のそばに来た/離れた。**店は島の上にある**ので、入口はここだけ
  // (画面の上に店のボタンは無い)。
  /** @param {boolean} near */
  function onShopNear(near) {
    updateStoreButton();
    if (near) app.walkNote('🏪 島の店 ── 🏪 を押すと店主と話せる');
    else if (open.has('shop')) setPanel('shop', false);   // 離れたら閉じる
  }

  // 掲示板の前に立った/離れた。店とまったく同じ作法
  /** @param {boolean} near */
  function onBoardNear(near) {
    updateBoardButton();
    if (near) app.walkNote('📌 島の掲示板 ── 📌 を押すと今日の依頼が読める');
    else if (open.has('quests')) setPanel('quests', false);
  }

  // 依頼を達成したことを伝える。**帯で出す** ── 掲示板まで戻らないと
  // 気づけないのでは、依頼を出した意味がない。
  // delay は、釣果の札など先に出ているものと重ねないための待ち。
  /**
   * @param {{ icon: string, text: string }[] | undefined} list
   * @param {number} coins
   * @param {number} [delay]
   */
  function noteQuestsDone(list, coins, delay = 0) {
    if (!list?.length) return;
    const text = list.length === 1
      ? `📌 依頼を達成: ${list[0].icon} ${list[0].text} ${COIN_ICON} +${coins}`
      : `📌 依頼を ${list.length} 件達成 ${COIN_ICON} +${coins}`;
    if (delay) setTimeout(() => app.walkNote(text), delay);
    else app.walkNote(text);
    app.sfx.play('win');
    if (open.has('quests')) renderQuests();
  }

  // ---- ボタン ----

  /** @param {string} id */
  function buy(id) {
    const r = buyItem(app.progress, id);
    if (!r.ok) { app.walkNote(r.reason ?? '買えません'); return; }
    app.setProgress(r.progress);
    app.sfx.play('win');
    // 買ったものを即座に効かせる(次に投げるぶんから沖へ届く)
    app.applyOwned();
    // 買い切った品は1行に畳んで下へ送られる。開いたままにすると
    // 「開いている品」が畳んだ行と食い違う
    shopView = { ...shopView, open: null };
    renderShop();
    app.walkNote(`🏪 ${ITEM_BY_ID[id]?.name ?? 'それ'}を手に入れた`);
  }

  // 知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
      case 'walk-shop': setPanel('shop', true); return true;
      case 'walk-shop-close': setPanel('shop', false); return true;
      case 'walk-quests': setPanel('quests', true); return true;
      case 'walk-quests-close': setPanel('quests', false); return true;
      case 'walk-bag': setPanel('bag', true); return true;
      case 'walk-bag-close': setPanel('bag', false); return true;
      case 'walk-book': setPanel('book', true); return true;
      case 'walk-book-close': setPanel('book', false); return true;
      case 'walk-guide': setPanel('guide', true); return true;
      case 'walk-guide-close': setPanel('guide', false); return true;
      case 'walk-emote': setEmotes(!emotesOpen); return true;
      case 'walk-look': setLooks(!looksOpen); return true;
      case 'walk-emote-do':
        app.walk?.playEmote(Number(arg));
        setEmotes(false);
        return true;
      // 棚を選ぶ。開いていた説明は閉じる(別の棚の品を開いたままにしない)
      case 'shop-shelf':
        shopView = { shelf: cleanShelf(arg), open: null };
        renderShop();
        app.sfx.play('ui');
        return true;
      // くわしい説明の開け閉め。**開くのは1つだけ** ── 全部開けられると、
      // 棚で短くした意味が無くなる(もう一度押すと閉じる)
      case 'shop-more':
        shopView = { ...shopView, open: shopView.open === arg ? null : arg };
        renderShop();
        app.sfx.play('ui');
        return true;
      case 'shop-buy': buy(arg); return true;
      // 持ち物の棚と、くわしい説明の開け閉め(店の shop-shelf / shop-more と同じ)
      case 'bag-shelf':
        bagView = { shelf: cleanBagShelf(app.progress, arg), open: null };
        renderBag();
        app.sfx.play('ui');
        return true;
      case 'bag-more':
        bagView = { ...bagView, open: bagView.open === arg ? null : arg };
        renderBag();
        app.sfx.play('ui');
        return true;
      default: return false;
    }
  }

  return {
    get bookOpen() { return open.has('book'); },
    setBag: (/** @type {boolean} */ on) => setPanel('bag', on),
    setBook: (/** @type {boolean} */ on) => setPanel('book', on),
    setEmotes,
    setLooks,
    closeTop,
    closeLists,
    closeAll,
    renderBag,
    syncBagButton,
    updateStoreButton,
    onShopNear,
    onBoardNear,
    noteQuestsDone,
    onAct,
  };
}
