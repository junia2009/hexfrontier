// 対戦の画面のボタン(手を出す・ダイアログを開く・選びかけを変える)
//
// app は main.js の窓口(中身は main.js の `const app`)。

export function createGameActions(app) {
  // 知らない名前なら false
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
        app.ui.mode = arg === 'moveship' ? 'move-ship' : `build-${arg}`;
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
      case 'trade-tab': app.ui.dialog.tab = arg; app.refresh(); return true;
      case 'ptg-add':
        app.ui.dialog.pgive[arg] = (app.ui.dialog.pgive[arg] ?? 0) + 1;
        app.refresh();
        return true;
      case 'ptg-sub':
        if (--app.ui.dialog.pgive[arg] <= 0) delete app.ui.dialog.pgive[arg];
        app.refresh();
        return true;
      case 'ptr-add':
        app.ui.dialog.precv[arg] = (app.ui.dialog.precv[arg] ?? 0) + 1;
        app.refresh();
        return true;
      case 'ptr-sub':
        if (--app.ui.dialog.precv[arg] <= 0) delete app.ui.dialog.precv[arg];
        app.refresh();
        return true;
      // 全員に一斉提案する。CPU も人間も同じ「提案 → 応答 → 相手決定」の流れなので、
      // オンライン対戦でも相手のプレイヤーに交易を持ちかけられる。
      case 'pt-offer': {
        const { pgive, precv } = app.ui.dialog;
        app.doAction({
          type: 'OFFER_TRADE', player: app.HUMAN,
          give: { ...pgive }, receive: { ...precv },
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
        const index = app.ui.dialog?.index;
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
      case 'fish-back':
        app.ui.dialog.pick = null;
        app.refresh();
        return true;
      case 'fish-use':
        if (arg === 'steal' || arg === 'resource') {
          app.ui.dialog.pick = arg;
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
      case 'trade-give': app.ui.dialog.give = arg; if (app.ui.dialog.receive === arg) app.ui.dialog.receive = null; app.refresh(); return true;
      case 'trade-receive': app.ui.dialog.receive = arg; app.refresh(); return true;
      case 'trade-confirm':
        app.doAction({ type: 'TRADE_BANK', player: app.HUMAN, give: app.ui.dialog.give, receive: app.ui.dialog.receive });
        return true;
      case 'discard-plus': app.ui.dialog.counts[arg]++; app.refresh(); return true;
      case 'discard-minus': app.ui.dialog.counts[arg]--; app.refresh(); return true;
      case 'discard-confirm':
        app.doAction({ type: 'DISCARD', player: app.HUMAN, resources: { ...app.ui.dialog.counts } });
        return true;
      case 'harbor':
        app.doAction({ type: 'GIVE_HARBOR', player: app.HUMAN, commodity: arg });
        return true;
      case 'wed-plus': app.ui.dialog.counts[arg]++; app.refresh(); return true;
      case 'wed-minus': app.ui.dialog.counts[arg]--; app.refresh(); return true;
      case 'wed-confirm':
        app.doAction({ type: 'GIVE_WEDDING', player: app.HUMAN, cards: { ...app.ui.dialog.counts } });
        return true;
      case 'mer-plus': app.ui.dialog.counts[arg]++; app.refresh(); return true;
      case 'mer-minus': app.ui.dialog.counts[arg]--; app.refresh(); return true;
      case 'mer-confirm':
        app.doAction({ type: 'PICK_MERCHANT', player: app.HUMAN, cards: { ...app.ui.dialog.counts } });
        return true;
      case 'spy-take':
        app.doAction({ type: 'PICK_SPY', player: app.HUMAN, index: Number(arg) });
        return true;
      case 'steal':
        app.doAction({
          type: 'MOVE_ROBBER', player: app.HUMAN,
          hexId: app.ui.dialog.hexId, targetPlayer: Number(arg),
        });
        return true;
      case 'mono':
        app.doAction({ type: 'PLAY_DEV_CARD', player: app.HUMAN, card: 'monopoly', params: { resource: arg } });
        return true;
      case 'yop':
        app.ui.dialog.picks.push(arg);
        app.refresh();
        return true;
      case 'yop-confirm':
        app.doAction({
          type: 'PLAY_DEV_CARD', player: app.HUMAN, card: 'yearOfPlenty',
          params: { resources: [...app.ui.dialog.picks] },
        });
        return true;
      case 'dicelog-open': app.ui.dialog = { type: 'dicelog' }; app.refresh(); return true;
      case 'dialog-cancel': app.ui.dialog = null; app.refresh(); return true;
      // ---- 都市と騎士 ----

      case 'improve-open': app.ui.dialog = { type: 'improve' }; app.refresh(); return true;
      case 'improve-buy': {
        const before = { ...app.ui.dialog };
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
      case 'pc':
        app.doAction({
          type: 'PLAY_PROGRESS_CARD', player: app.HUMAN,
          index: app.ui.dialog.index, params: { commodity: arg },
        });
        return true;
      case 'pres':
        app.doAction({
          type: 'PLAY_PROGRESS_CARD', player: app.HUMAN,
          index: app.ui.dialog.index, params: { resource: arg },
        });
        return true;
      case 'pkey':
        app.doAction({
          type: 'PLAY_PROGRESS_CARD', player: app.HUMAN,
          index: app.ui.dialog.index, params: { key: arg },
        });
        return true;
      case 'pplayer':
        app.doAction({
          type: 'PLAY_PROGRESS_CARD', player: app.HUMAN,
          index: app.ui.dialog.index, params: { target: Number(arg) },
        });
        return true;
      case 'pdice-r': app.ui.dialog.red = Number(arg); app.refresh(); return true;
      case 'pdice-y': app.ui.dialog.yellow = Number(arg); app.refresh(); return true;
      case 'pdice-confirm':
        app.doAction({
          type: 'PLAY_PROGRESS_CARD', player: app.HUMAN,
          index: app.ui.dialog.index, params: { red: app.ui.dialog.red, yellow: app.ui.dialog.yellow },
        });
        return true;
      default: return false;
    }
  }

  return {
    onAct,
  };
}
