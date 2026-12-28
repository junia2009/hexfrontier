// @ts-check
// オンラインの部屋への出入りと、つながっている間の状態
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App } from '../app.d.ts' */
/** @import { LobbyInfo, NetStatus, RoomKind, ServerMessageOf } from '../types.d.ts' */

import { track } from '../analytics.js';
import { createRoom, NetClient, saveName, serverBase } from '../net/client.js';
import { wornHat } from '../progress.js';
import { inputEl } from '../render/dom.js';
import { lsRemove, lsSet } from '../storage.js';

/** @param {App} app */
export function createNetSession(app) {
  // オンライン対戦の状態(null ならローカル戦)
  /** @type {NetClient | null} */
  let net = null;
  /**
   * @type {{
   *   code: string | null, kind: RoomKind, lobby: LobbyInfo | null,
   *   status: 'idle' | NetStatus, error: string | null, busy: boolean,
   * }}
   */
  const online = {
    code: null,
    kind: 'game', // 'game'(対戦)/ 'walk'(みんなで島を歩く)
    lobby: null, // サーバーから届く席・ホスト・設定
    status: 'idle', // 'connecting' | 'online' | 'reconnecting' | 'closed'
    error: null,
    busy: false,
  };

  function isOnline() {
    return net != null;
  }

  // 自分がこの部屋のホストか
  function isHost() {
    const seat = online.lobby?.hostSeat ?? -1;
    return seat >= 0 && seat === net?.seat;
  }

  // 観戦しているか(席を持たずに見ている)
  function isWatching() {
    return net != null && net.watch && (net.seat ?? -1) < 0;
  }

  /** @param {ServerMessageOf<'lobby'>} msg */
  function onNetLobby(msg) {
    online.lobby = msg;
    online.code = msg.code;
    online.kind = msg.kind ?? 'game';
    if (online.kind === 'walk') {
      onWalkLobby(msg);
      app.onlinePanel.render();
      app.onlinePanel.updateBadge();
      return;
    }
    if (msg.phase === 'lobby' && app.screen === 'game') app.setScreen('online');
    app.onlinePanel.render();
    app.onlinePanel.updateBadge();
  }

  // 散策部屋の名簿が届いた。
  // ホストが島を変えると種も変わるので、歩いている最中なら一度戻して作り直す
  // (放っておくと、めいめい違う島の上で相手の位置だけが動くことになる)。
  /** @param {ServerMessageOf<'lobby'>} msg */
  function onWalkLobby(msg) {
    app.walk?.setWalkerNames(msg.seats);
    app.islandMeet.render();   // 名簿が変わると、順位表の名前とすがたも変わる
    // 誰かが飾りを置いた/しまった。名簿に乗ってくるので島へ流し込み直す
    app.decor.sync();
    if (!app.walk || !app.walkIsland) return;
    const mode = msg.settings?.mode ?? 'base';
    if (msg.seed === app.walkIsland.seed && mode === app.walkIsland.mode) return;
    app.island.exit();
    online.error = '島が変わりました。入り直してください';
    app.setScreen('online');
  }

  /**
   * @param {string} code
   * @param {string} name
   * @param {RoomKind} [kind]
   * @param {boolean} [watch] 席に着かず、見るだけ
   */
  function startNet(code, name, kind = 'game', watch = false) {
    // 散策部屋なら、自分のすがたも一緒に名乗る
    saveName(name);
    online.code = code;
    online.kind = kind;
    online.error = null;
    net = new NetClient({
      onStatus: (s) => {
        online.status = s;
        app.onlinePanel.render();
        app.onlinePanel.updateBadge();
      },
      onLobby: onNetLobby,
      onState: app.onNetState,
      // 散策部屋: 全員ぶんの位置が 10 回/秒で届く
      onWalkers: (people) => app.walk?.putWalkers(people),
      // 釣り大会。進行はサーバー持ちなので、届いた表をそのまま描く
      onContest: (c) => app.islandMeet.apply(c),
      onError: (msg, fatal) => {
        online.error = msg;
        if (fatal) {
          // 復帰できない切断(放置による切断など)。理由を見せたまま
          // 合言葉の画面に戻し、すぐ入り直せるようにする。
          leaveNet(false);
          app.showTitleBoard();
          app.setScreen('online');
        } else if (app.screen === 'game') {
          app.ui.toast = msg;
          app.ui.sentAwaiting = null; // 手が通らなかったので、割り込みのダイアログを出し直す
          app.refresh();
        }
        app.onlinePanel.render();
      },
    });
    // すがたは種類によらず必ず名乗る。合言葉で入るときは、繋いでみるまで
    // 散策部屋かどうか分からない ── ここで出し惜しむと、入った人だけ
    // 既定の姿になる(実際そうなった)。対戦部屋では使われないだけ。
    net.connect(code, name, kind, app.myLook, wornHat(app.progress), null, watch);
    app.setScreen('online');
    app.onlinePanel.render();
  }

  /** @param {boolean} [toTitle] */
  function leaveNet(toTitle = true) {
    if (app.walk) app.island.exit();
    net?.close();
    net = null;
    online.lobby = null;
    online.code = null;
    online.kind = 'game';
    app.island.forget();
    online.status = 'idle';
    app.setSeat(0);
    app.onlinePanel.updateBadge();
    if (toTitle) {
      online.error = null;
      // state を null にすると入力処理が全て止まるので、飾り用の盤面に戻す
      app.showTitleBoard();
      app.setScreen('title');
    }
    app.onlinePanel.render();
  }

  // 知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
      case 'goto-online':
        online.error = null;
        app.setScreen('online');
        app.onlinePanel.render();
        return true;
      case 'net-create':
      case 'net-create-walk': {
        const kind = act === 'net-create-walk' ? 'walk' : 'game';
        const name = inputEl('net-name')?.value.trim() || 'プレイヤー';
        online.busy = true;
        online.error = null;
        app.onlinePanel.render();
        createRoom(kind)
          .then((code) => {
            online.busy = false;
            track(kind === 'walk' ? 'room-create-walk' : 'room-create-game');
            startNet(code, name, kind);
          })
          .catch((e) => {
            online.busy = false;
            // fetch の失敗はブラウザ既定の英語メッセージなので言い換える
            const why = /fetch|network|load failed/i.test(e.message)
              ? 'サーバーに接続できませんでした'
              : e.message;
            online.error = `${why}(接続先: ${serverBase()})`;
            app.onlinePanel.render();
          });
        return true;
      }
      case 'net-join':
      case 'net-watch': {
        const watch = act === 'net-watch';
        const name = inputEl('net-name')?.value.trim() || 'プレイヤー';
        const code = (inputEl('net-code')?.value ?? '')
          .toUpperCase().replace(/[^A-Z]/g, '');
        if (code.length !== 4) {
          online.error = '合言葉は英字4文字です';
          app.onlinePanel.render();
          return true;
        }
        online.busy = false;
        track(watch ? 'room-watch' : 'room-join');
        startNet(code, name, 'game', watch);
        return true;
      }
      case 'net-server-save': {
        const url = inputEl('net-server')?.value.trim() ?? '';
        if (url) lsSet('server', url.replace(/\/$/, ''));
        else lsRemove('server');
        // ?server= の一時指定より保存を優先させる(明示的な操作なので上書きしてよい)
        const u = new URL(location.href);
        if (u.searchParams.has('server')) {
          u.searchParams.delete('server');
          history.replaceState(null, '', u);
        }
        online.error = null;
        app.ui.toast = `接続先を ${serverBase()} にしました`;
        app.onlinePanel.render();
        app.refresh();
        return true;
      }
      case 'net-mode': net?.setSettings({ mode: arg }); return true;
      case 'net-diff': net?.setSettings({ difficulty: arg }); return true;
      case 'net-dice': net?.setSettings({ diceMode: arg }); return true;
      case 'net-fill': net?.setSettings({ cpuFill: arg === 'on' }); return true;
      case 'net-start': net?.start(); return true;
      case 'net-leave': leaveNet(true); return true;
      default: return false;
    }
  }

  return {
    get net() { return net; },
    online,
    isOnline,
    isHost,
    isWatching,
    start: startNet,
    leave: leaveNet,
    onAct,
  };
}
