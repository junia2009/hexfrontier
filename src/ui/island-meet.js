// @ts-check
// 島の集まり(釣り大会・竜・蛮族・大富豪・丸太乗り)の、手元の側
//
// 届いた表を持って各画面へ配る・操作を送る・席の名前を引く・結果を通算に足す。
// ひとりで歩くときは、サーバーの代わりに手元の器(LocalMeet)を回す。
//
// app は main.js の窓口(中身は main.js の `const app`)。

/** @import { App, SeatRow } from '../app.d.ts' */
/** @import { ContestView } from '../types.d.ts' */

import { achievementById } from '../achievements.js';
import { contestOutcome } from '../minigame/contest.js';
import { LocalMeet, SOLO_SEAT, LOCAL_TICK_MS } from '../minigame/meet/local.js';
import { speciesById } from '../minigame/species.js';
import { addContestResult, noteSeen } from '../progress.js';
import { COIN_ICON } from '../rewards.js';

/** @param {App} app */
export function createIslandMeet(app) {
  // ---- 釣り大会 ----
  //
  // 進行(締め切り・順位)はサーバーが持つ(src/minigame/meet/fishing-contest.js)。
  // ここは「配られた表を描く」と「受付を押す」だけ。自分で残り時間を
  // 数え始めると、端末ごとに違う残り時間が出て揉める。
  /** @type {ContestView | null} */
  let contest = null;     // サーバーから届いた view(ひとりなら手元の器の view)
  // ひとりで歩くときの集まり。サーバーの代わりに手元で同じエンジンを回す
  // (src/minigame/meet/local.js)。オンラインの部屋にいる間は null。
  /** @type {LocalMeet | null} */
  let localMeet = null;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let localTimer;
  let atDesk = false;     // 受付のそばに立っているか
  /** @type {number | null} */
  let meetRound = null;   // 実績を数え終わった回(結果は毎秒届くので1回だけ見る)
  /** @type {string[]} */
  let meetUnlocked = [];  // その回で解除した実績(結果のパネルに出す)
  let meetCoins = 0;      // その回で稼いだ銀貨(同上)

  // 自分の席。オンラインはサーバーが割り当てたもの、ひとりで歩くときは席0
  // (local.js の SOLO_SEAT)。**片方だけの道を作らない** ── 順位表も円卓の
  // 席決めも「自分の席番号」で書いてあるので、ここが揃えばあとは同じ。
  /** @returns {number | null} */
  function mySeat() { return localMeet ? SOLO_SEAT : (app.net?.seat ?? null); }

  // 集まりへの操作。**送り先は1か所にまとめる** ── オンラインならサーバーへ、
  // ひとりなら手元の器へ。呼ぶ側が「いまどっちか」を気にすると、片方だけ
  // 直したときに静かに効かなくなる。
  /**
   * @param {string} what
   * @param {Record<string, any>} [extra]
   */
  function meetSend(what, extra) {
    if (localMeet) {
      const res = localMeet.command(what, extra ?? {});
      if (res?.error) app.walkNote(`⚠ ${res.error}`);
      else syncLocalMeet();
      return res;
    }
    return app.net?.contest(what, extra);
  }

  // 席の中身。人は部屋の名簿から、CPU は集まりが配る名簿から引く
  // ── CPU は部屋の席ではないので、部屋の名簿には載らない。
  /**
   * @param {number} seat
   * @returns {SeatRow | null}
   */
  function seatRow(seat) {
    if (localMeet) {
      const mine = localMeet.roster().find((x) => x.seat === seat);
      if (mine) return mine;
    }
    return contest?.cpus?.find((/** @type {SeatRow} */ x) => x.seat === seat)
      ?? app.online.lobby?.seats?.find((x) => x.seat === seat)
      ?? null;
  }
  /** @param {number} seat */
  function seatName(seat) {
    return seatRow(seat)?.name ?? `席${seat + 1}`;
  }
  /** @param {number} seat */
  function seatIcon(seat) {
    return speciesById(seatRow(seat)?.look).icon;
  }
  // CPU の席には印を付ける。誰が人で誰が CPU かは、見て分からないと困る
  /** @param {number} seat */
  function seatTag(seat) {
    return seatRow(seat)?.cpu ? '<span class="cpu-tag">CPU</span>' : '';
  }
  // 結果が出たら通算に足して、優勝なら実績を解除する。
  //
  // 「結果」は25秒のあいだ毎秒配られるので、回(round)ごとに1度だけ見る。
  // 数えるのは自分が出ていた回だけ ── 途中から入って結果だけ見た人は数えない。
  /** @param {ContestView | null} c */
  function noteContestResult(c) {
    if (!c || c.phase !== 'result') return;
    if (c.round === meetRound) return;
    meetRound = c.round;
    meetUnlocked = [];
    meetCoins = 0;
    const { entered, won, score, place } = contestOutcome(c, mySeat());
    if (!entered) return; // 見ていただけ
    const r = addContestResult(app.progress, {
      // 同じ回を二重に数えないための鍵。オンラインは合言葉、ひとりは卓の目印
      kind: c.kind, won, score, key: `${app.net?.code ?? `solo${localMeet?.id ?? ''}`}#${c.round}`,
      // 大富豪は順位で払う(score は実績用で、1位以外は 0 のため)
      place, players: c.rank?.length ?? 0,
    });
    app.setProgress(r.progress);
    meetUnlocked = r.unlocked;
    meetCoins = r.coins ?? 0;
    if (r.unlocked.length) app.sfx.play('win');
    // 大会の結果の札は別に出るので、そこに重ねず少し待ってから帯で出す
    app.noteQuestsDone(r.quests, r.questCoins ?? 0, 1600);
  }

  // 竜の巣まで登った。2度目からは何も起きない(noteSeen が見ている)。
  function noteNestVisit() {
    const r = noteSeen(app.progress, 'nest');
    if (!r.unlocked.length && r.progress === app.progress) {
      // もう行っている。それでも寄ったことは伝える(何も起きないと不安になる)
      app.walkNote('🐉 竜は眠っている');
      return;
    }
    app.setProgress(r.progress);
    if (r.unlocked.length) {
      app.sfx.play('win');
      const a = achievementById(r.unlocked[0]);
      app.walkNote(`🎉 実績を解除: ${a?.icon ?? ''} ${a?.name ?? ''}`);
    } else if (r.coins) {
      app.walkNote(`🐉 竜は眠っている ${COIN_ICON} +${r.coins}`);
    } else {
      app.walkNote('🐉 竜は眠っている');
    }
  }

  function renderContest() {
    app.renderMeetPanel();
    app.dfg.render();
  }

  // 集まりが走っているか(どの遊びでも)。空を止めるのを止める判定に使う
  function contestLive() {
    return contest?.phase === 'running' && (contest.entries ?? []).includes(mySeat());
  }

  // 集まりの表が届いた。**オンラインでも手元でも、ここ1本を通す。**
  // 分けて書いていたころ、ひとりのときだけ「円卓に座る」「竜を出す」が
  // 抜けていた ── 表(contest)は届いているので、順位も手札も出るのに、
  // 島の上では誰も座っていない、という気づきにくい壊れかたをする。
  /** @param {ContestView | null} c */
  function applyContest(c) {
    contest = c;
    // 釣り大会に出ているあいだは、店で買ったものを閉じる(fish.js の fishGates)。
    // 大会は港の昼に固定 ── 払った人だけが大きい魚を申告できる形にしない。
    app.walk?.setContestFishing(
      c?.kind === 'fishing' && c.phase === 'running' && (c.entries ?? []).includes(mySeat()),
    );
    app.applySkyTime();
    app.applyNightGlow();
    app.updateCastButton();
    // 竜の居場所は進行が決めている。走っている間だけ出す
    app.walk?.setDragon(c?.phase === 'running' && c.dragon ? c.dragon : null);
    noteContestResult(c);
    app.syncRaidContest(c);
    app.dfg.syncTable(c);
    syncLogRoll(c);
    renderContest();
    app.dfg.renderRules();
    // 集まりが始まる/終わるとその遊びの曲へ切り替わる(次の和音から)
    app.syncMusic();
  }

  // ---- 丸太乗り ----
  //
  // 丸太は**種から作る**(logroll.js)ので、届くのは種と浮かべた場所だけ。
  // 回っている秒数は「制限時間 − 残り」から出す ── 端末の時計を突き合わせ
  // なくてよいし、途中から見に来た人も同じところから丸太が回る。
  /** @type {number | null} */
  let rollRound = null;   // 丸太に乗せた回(同じ回で二度乗せない)
  let rollOut = false;    // この回はもう落ちた

  /** @param {ContestView | null} c */
  function syncLogRoll(c) {
    if (!app.walk || c?.kind !== 'logroll') {
      if (app.walk?.onLogs) app.walk.clearLogRoll();
      rollRound = null;
      return;
    }
    const running = c.phase === 'running' && !!c.seed && !!c.anchor;
    if (!running) {
      if (app.walk.onLogs) app.walk.clearLogRoll();
      rollRound = null;
      return;
    }
    app.walk.setLogRoll({ seed: c.seed, anchor: c.anchor, elapsed: c.total - c.remain });
    // その回に乗るのは1度だけ。**乗り直させない** ── 表は毎秒届くので、
    // 毎回乗せると丸太の上でずっと瞬間移動することになる。
    if (rollRound === c.round) return;
    rollRound = c.round;
    rollOut = false;
    const seat = mySeat();
    const players = (c.entries ?? []).slice().sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
    const i = players.indexOf(seat);
    if (i < 0) return;                 // 見ているだけの人は乗せない
    app.walk.standOnLogs(i, players.length, c.shore);
    app.walkNote('🪵 丸太が回りだす!');
  }

  // 海に落ちた。**落ちたことは自分で申告する**(釣り・蛮族と同じ)。
  // 時刻はサーバーが打つので、生き残った時間を水増しすることはできない。
  function noteLogFall() {
    if (contest?.kind !== 'logroll' || contest.phase !== 'running') return;
    if (rollOut || rollRound !== contest.round) return;
    if (!(contest.entries ?? []).includes(mySeat())) return;
    rollOut = true;
    meetSend('fell');
    app.walkNote('🌊 落ちた!');
  }

  // ひとりで歩くときの集まりを回す。
  //
  // サーバーの walk tick(room-do.js)と同じ間隔で進めて、同じものを配る。
  // **自分の位置も毎回渡す** ── 竜はそれを見て追いかけてくる。
  function startLocalMeet() {
    stopLocalTimer();
    if (!localMeet) return;
    syncLocalMeet();
    localTimer = setInterval(() => {
      if (!localMeet || !app.walk) return;
      localMeet.setMyPos(app.walk.walker.pos.x, app.walk.walker.pos.z);
      localMeet.tick();
      syncLocalMeet();
    }, LOCAL_TICK_MS);
  }

  // 時計だけ止める(器はそのまま)
  function stopLocalTimer() {
    clearInterval(localTimer);
    localTimer = undefined;
  }

  // 島を出た。器ごと片付ける
  function stopLocalMeet() {
    stopLocalTimer();
    localMeet = null;
    localRosterKey = '';
  }

  // 手元の器が配る中身を、サーバーから届いたときと同じところへ流し込む
  let localRosterKey = '';
  function syncLocalMeet() {
    if (!localMeet) return;
    // CPU の体。散策部屋から届く walkers と同じ形なので、そのまま渡せる
    app.walk?.putWalkers(localMeet.walkers());
    // 名簿は**変わったときだけ**渡す。中身は CPU の人数を変えたときしか
    // 変わらないので、毎 tick 作り直しても意味がない
    const roster = localMeet.roster();
    const key = roster.map((r) => `${r.seat}:${r.name}:${r.look}`).join(',');
    if (key !== localRosterKey) {
      localRosterKey = key;
      app.walk?.setWalkerNames(roster);
    }
    applyContest(localMeet.view());
  }

  // ひとりで島へ入るときの器を用意する(まだ回さない)。me は { name, look }。
  // オンラインの部屋で歩くときは null を渡す
  /** @param {{ name: string, look: number } | null} me */
  function openLocal(me) {
    localMeet = null;
    if (!me) return;
    const m = new LocalMeet(app.state, me);
    if (m.ok) localMeet = m;
  }

  // 島へ入った。手元の器があれば回し始める
  function start() {
    startLocalMeet();
    atDesk = false;
  }

  // 受付に寄った/離れた
  /** @param {boolean} near */
  function onDesk(near) {
    atDesk = near;
    renderContest();
  }

  // 島を出た。次に入った部屋は回数が 1 から始まる。持ち越すと初回を数え損ねる
  function reset() {
    atDesk = false;
    contest = null;
    meetRound = null;
    meetUnlocked = [];
  }

  // 受付のボタン(data-act="meet-…")。知らない名前なら false
  /**
   * @param {string} act
   * @param {any} [arg]
   * @returns {boolean}
   */
  function onAct(act, arg) {
    switch (act) {
      case 'meet-cpu': meetSend('cpu', { n: Number(arg) }); return true;
      case 'meet-enter': meetSend('enter'); return true;
      case 'meet-leave': meetSend('leave'); return true;
      case 'meet-start':
        meetSend('start');
        app.sfx.play('ui');
        return true;
      default: return false;
    }
  }

  return {
    get contest() { return contest; },
    get local() { return localMeet; },
    get atDesk() { return atDesk; },
    get unlocked() { return meetUnlocked; },
    get coins() { return meetCoins; },
    get live() { return contestLive(); },
    mySeat,
    seatName,
    seatIcon,
    seatTag,
    send: meetSend,
    apply: applyContest,
    render: renderContest,
    openLocal,
    start,
    stopLocal: stopLocalMeet,
    reset,
    onDesk,
    noteLogFall,
    noteNestVisit,
    onAct,
  };
}
