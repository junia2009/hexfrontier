// @ts-check
// 対戦の画面のボタン(手を出す・ダイアログを開く・選びかけを変える)
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */
/** @import { CardKey, Cards, CountingDialogType, ProgressParams, UiMode } from '../types.d.ts' */

import { dialogOf } from '../ui-sync.js';

/** @typedef {'prog-commodity' | 'prog-resource' | 'prog-cardkey' | 'prog-player' | 'prog-dice'} ProgDialogType */

/** @param {App} app */
export function createGameActions(app) {
  // 札の枚数を1枚ずつ足し引きする。0枚になった種類は消す
  /** @type {(cards: Cards, key: CardKey, by: 1 | -1) => void} */
  function step(cards, key, by) {
    const n = (cards[key] ?? 0) + by;
    if (n > 0) cards[key] = n;
    else delete cards[key];
  }

  // 枚数を数えるダイアログ(捨て札・贈り物・豪商)の + と −
  /** @type {(type: CountingDialogType, key: CardKey, by: 1 | -1) => void} */
  function count(type, key, by) {
    const d = dialogOf(app.ui, type);
    if (!d) return;
    d.counts[key] += by;
    app.refresh();
  }

  // 対象をダイアログで選んだ進歩カードを使う
  /** @type {(type: ProgDialogType, params: Partial<ProgressParams>) => void} */
  function playProg(type, params) {
    const d = dialogOf(app.ui, type);
    if (!d) return;
    app.doAction({ type: 'PLAY_PROGRESS_CARD', player: app.HUMAN, index: d.index, params });
  }

  // 知らない名前なら false。arg はボタンに書いた値(正しいかは validateAction が見る)
  /** @type {(act: string, arg?: any) => boolean} */
  function onAct(act, arg) {
    switch (act) {
      case 'settings-open':
        app.ui.dialog = { type: 'settings', settings: app.settings };
        app.refresh();
        return true;
      case 'log-open':
        app.ui.dialog = { type: 'log' };
        app.refresh();
        return true;
      case 'pexpand':
        app.ui.expandedPlayer = app.ui.expandedPlayer === Number(arg) ? null : Number(arg);
        app.refresh();
        return true;
      case 'roll': app.doAction({ type: 'ROLL_DICE', player: app.HUMAN }); return true;
      case 'end-turn': app.doAction({ type: 'END_TURN', player: app.HUMAN }); return true;
      case 'buy-dev': app.doAction({ type: 'BUY_DEV_CARD', player: app.HUMAN }); return true;
      case 'confirm': app.confirmPending(); return true;
      case 'cancel': app.cancelMode(); return true;
      case 'mode': {
        // 船の移動だけは build- を付けない専用モード
        app.ui.mode = arg === 'moveship' ? 'move-ship' : /** @type {UiMode} */ (`build-${arg}`);
        app.ui.pending = null;
        app.ui.shipFrom = null;
        app.refresh();
        return true;
      }
      // 初期配置: 開拓地と一緒に置く駒(道 or 船)の切り替え
      case 'setup-piece': {
        app.ui.setupPiece = arg === 'ship' ? 'ship' : 'road';
        app.ui.pending = null; // 選び直しになるので候補もいったん外す
        app.refresh();
        return true;
      }
      // 街道建設で次に置く駒(航海者たち)。すでに選んだぶんはそのまま残す。
      case 'rb-piece':
        app.ui.roadPiece = arg === 'ship' ? 'ship' : 'road';
        app.refresh();
        return true;
      // 手札の発展カードをタップ → まず説明ダイアログ(そこから「使う」)。
      // 使えないカードもタップできるようにして、理由が伝わるようにする。
      case 'dev-info': {
        const index = Number(arg);
        if (!app.state.players[app.HUMAN].devCards[index]) return true;
        app.ui.dialog = { type: 'dev-info', index };
        app.refresh();
        return true;
      }
      case 'dev-use': {
        const card = app.state.players[app.HUMAN].devCards[Number(arg)];
        if (!card) return true;
        app.ui.dialog = null;
        app.cards.startDev(card.type);
        return true;
      }
      case 'trade-open':
        app.ui.dialog = { type: 'trade', tab: 'bank', give: null, receive: null, pgive: {}, precv: {} };
        app.refresh();
        return true;
      case 'trade-tab':
      case 'ptg-add':
      case 'ptg-sub':
      case 'ptr-add':
      case 'ptr-sub':
      case 'trade-give':
      case 'trade-receive': {
        const d = dialogOf(app.ui, 'trade');
        if (!d) return true;
        if (act === 'trade-tab') d.tab = arg;
        else if (act === 'ptg-add') step(d.pgive, arg, 1);
        else if (act === 'ptg-sub') step(d.pgive, arg, -1);
        else if (act === 'ptr-add') step(d.precv, arg, 1);
        else if (act === 'ptr-sub') step(d.precv, arg, -1);
        else if (act === 'trade-receive') d.receive = arg;
        else {
          d.give = arg;
          if (d.receive === arg) d.receive = null; // 同じ札どうしは替えられない
        }
        app.refresh();
        return true;
      }
      // 全員に一斉提案する。CPU も人間も同じ「提案 → 応答 → 相手決定」の流れなので、
      // オンライン対戦でも相手のプレイヤーに交易を持ちかけられる。
      case 'pt-offer': {
        const d = dialogOf(app.ui, 'trade');
        if (!d) return true;
        app.doAction({
          type: 'OFFER_TRADE', player: app.HUMAN,
          give: { ...d.pgive }, receive: { ...d.precv },
        });
        return true;
      }
      // 応じた相手の中から成立させる1人を選ぶ('none' で全部やめる)
      case 'trade-pick':
        app.doAction({
          type: 'CHOOSE_TRADE', player: app.HUMAN,
          partner: arg === 'none' ? null : Number(arg),
        });
        return true;
      case 'aq':
        app.doAction({ type: 'PICK_AQUEDUCT', player: app.HUMAN, resource: arg });
        return true;
      case 'gold':
        app.doAction({ type: 'PICK_GOLD', player: app.HUMAN, resource: arg });
        return true;
      case 'ddeck':
        app.doAction({ type: 'PICK_DEFENDER_DECK', player: app.HUMAN, track: arg });
        return true;
      case 'diplo': {
        const index = dialogOf(app.ui, 'diplomat')?.index ?? null;
        app.ui.dialog = null;
        app.ui.progIndex = index;
        app.ui.pending = null;
        app.ui.pendingEdges = [];
        app.ui.pendingPieces = [];
        app.ui.roadPiece = 'road';
        app.ui.mode = arg === 'move' ? 'prog-moveroad' : 'prog-edge';
        app.refresh();
        return true;
      }
      case 'pdisc':
        app.doAction({ type: 'DISCARD_PROGRESS', player: app.HUMAN, index: Number(arg) });
        return true;
      // ---- 漁師たち ----
      case 'fish-open':
        app.ui.dialog = { type: 'fish', pick: null };
        app.refresh();
        return true;
      case 'fish-back': {
        const d = dialogOf(app.ui, 'fish');
        if (!d) return true;
        d.pick = null;
        app.refresh();
        return true;
      }
      case 'fish-use':
        if (arg === 'steal' || arg === 'resource') {
          const d = dialogOf(app.ui, 'fish');
          if (d) d.pick = arg;
          app.refresh();
        } else if (arg === 'road') {
          // 道は盤面から辺を選ぶのでダイアログを閉じる
          app.ui.dialog = null;
          app.ui.mode = 'fish-road';
          app.ui.pending = null;
          app.refresh();
        } else {
          app.doAction({ type: 'SPEND_FISH', player: app.HUMAN, use: arg });
        }
        return true;
      case 'fish-steal':
        app.doAction({ type: 'SPEND_FISH', player: app.HUMAN, use: 'steal', params: { target: Number(arg) } });
        return true;
      case 'fish-res':
        app.doAction({ type: 'SPEND_FISH', player: app.HUMAN, use: 'resource', params: { resource: arg } });
        return true;
      case 'pass-shoe':
        app.doAction({ type: 'PASS_SHOE', player: app.HUMAN, target: Number(arg) });
        return true;
      case 'offer-accept':
        app.doAction({ type: 'RESPOND_TRADE', player: app.HUMAN, accept: true });
        return true;
      case 'offer-decline':
        app.doAction({ type: 'RESPOND_TRADE', player: app.HUMAN, accept: false });
        return true;
      case 'trade-confirm': {
        const d = dialogOf(app.ui, 'trade');
        if (!d?.give || !d.receive) return true;
        app.doAction({ type: 'TRADE_BANK', player: app.HUMAN, give: d.give, receive: d.receive });
        return true;
      }
      case 'discard-plus': count('discard', arg, 1); return true;
      case 'discard-minus': count('discard', arg, -1); return true;
      case 'discard-confirm': {
        const d = dialogOf(app.ui, 'discard');
        if (d) app.doAction({ type: 'DISCARD', player: app.HUMAN, resources: { ...d.counts } });
        return true;
      }
      case 'harbor':
        app.doAction({ type: 'GIVE_HARBOR', player: app.HUMAN, commodity: arg });
        return true;
      case 'wed-plus': count('weddingGift', arg, 1); return true;
      case 'wed-minus': count('weddingGift', arg, -1); return true;
      case 'wed-confirm': {
        const d = dialogOf(app.ui, 'weddingGift');
        if (d) app.doAction({ type: 'GIVE_WEDDING', player: app.HUMAN, cards: { ...d.counts } });
        return true;
      }
      case 'mer-plus': count('merchantPick', arg, 1); return true;
      case 'mer-minus': count('merchantPick', arg, -1); return true;
      case 'mer-confirm': {
        const d = dialogOf(app.ui, 'merchantPick');
        if (d) app.doAction({ type: 'PICK_MERCHANT', player: app.HUMAN, cards: { ...d.counts } });
        return true;
      }
      case 'spy-take':
        app.doAction({ type: 'PICK_SPY', player: app.HUMAN, index: Number(arg) });
        return true;
      case 'steal': {
        const d = dialogOf(app.ui, 'steal');
        if (!d) return true;
        app.doAction({
          type: 'MOVE_ROBBER', player: app.HUMAN,
          hexId: d.hexId, targetPlayer: Number(arg),
        });
        return true;
      }
      case 'mono':
        app.doAction({ type: 'PLAY_DEV_CARD', player: app.HUMAN, card: 'monopoly', params: { resource: arg } });
        return true;
      case 'yop': {
        const d = dialogOf(app.ui, 'yop');
        if (!d) return true;
        d.picks.push(arg);
        app.refresh();
        return true;
      }
      case 'yop-confirm': {
        const d = dialogOf(app.ui, 'yop');
        if (!d) return true;
        app.doAction({
          type: 'PLAY_DEV_CARD', player: app.HUMAN, card: 'yearOfPlenty',
          params: { resources: [...d.picks] },
        });
        return true;
      }
      case 'dicelog-open': app.ui.dialog = { type: 'dicelog' }; app.refresh(); return true;
      case 'dialog-cancel': app.ui.dialog = null; app.refresh(); return true;
      // ---- 都市と騎士 ----

      case 'improve-open': app.ui.dialog = { type: 'improve' }; app.refresh(); return true;
      case 'improve-buy': {
        const before = app.ui.dialog;
        if (app.doAction({ type: 'BUY_IMPROVEMENT', player: app.HUMAN, track: arg })) {
          app.ui.dialog = before; // 続けて改良できるようダイアログを保持
          app.refresh();
        }
        return true;
      }
      case 'knight-activate':
        app.doAction({ type: 'ACTIVATE_KNIGHT', player: app.HUMAN, vertexId: arg });
        return true;
      case 'knight-promote':
        app.doAction({ type: 'PROMOTE_KNIGHT', player: app.HUMAN, vertexId: arg });
        return true;
      case 'knight-move':
        app.ui.dialog = null;
        app.ui.mode = 'move-knight';
        app.ui.knightFrom = arg;
        app.ui.pending = null;
        app.refresh();
        return true;
      case 'knight-chase':
        app.doAction({ type: 'CHASE_ROBBER', player: app.HUMAN, vertexId: arg });
        return true;
      // 手札の進歩カードをタップ → まず説明ダイアログ(そこから「使う」)
      case 'play-prog': {
        const index = Number(arg);
        if (!app.state.players[app.HUMAN].progressCards[index]) return true;
        app.ui.dialog = { type: 'prog-info', index };
        app.refresh();
        return true;
      }
      case 'prog-use':
        app.cards.startProgress(Number(arg));
        return true;
      case 'pc': playProg('prog-commodity', { commodity: arg }); return true;
      case 'pres': playProg('prog-resource', { resource: arg }); return true;
      case 'pkey': playProg('prog-cardkey', { key: arg }); return true;
      case 'pplayer': playProg('prog-player', { target: Number(arg) }); return true;
      case 'pdice-r': {
        const d = dialogOf(app.ui, 'prog-dice');
        if (!d) return true;
        d.red = Number(arg);
        app.refresh();
        return true;
      }
      case 'pdice-y': {
        const d = dialogOf(app.ui, 'prog-dice');
        if (!d) return true;
        d.yellow = Number(arg);
        app.refresh();
        return true;
      }
      case 'pdice-confirm': {
        const d = dialogOf(app.ui, 'prog-dice');
        if (d?.red && d.yellow) playProg('prog-dice', { red: d.red, yellow: d.yellow });
        return true;
      }
      default: return false;
    }
  }

  return {
    onAct,
  };
}
