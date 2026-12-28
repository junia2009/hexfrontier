// 島の短編(chapter.island)の自動操作
//
// 台本は操作をデータで書き、当てるのはここ。実物のボタンと操作の口を通す。
// app は main.js の窓口(読むだけ。中身は main.js の `const app`)。

import { playsFor } from '../minigame/daifugo.js';
import { fleePick } from '../minigame/contest.js';
import { rollStick } from '../minigame/logroll.js';
import { shopPoint } from '../minigame/ground.js';
import { BOW_Y, reach as arrowReach } from '../minigame/archery.js';

export function createIslandAuto(app) {
  // 島の見どころの場所。**名前で指す** ── 座標を台本に焼き込むと、
  // 島は歩くたびに作り直されるので毎回ずれる
  function islandSpot(kind) {
    if (!app.walk) return null;
    if (kind === 'fish') return app.walk.spots?.[0] ?? null;
    if (kind === 'desk') return app.walk.deskAt ?? null;      // 集まりの受付(島ごとに1つ)
    if (kind === 'post') return app.walk.postAt ?? null;      // 浜の櫓(蛮族を射る)
    if (kind === 'notice') return app.walk.boardAt ?? null;   // 依頼の掲示板
    if (kind === 'shop') {
      const p = shopPoint(app.state);
      return p ? { x: p.x, z: p.z } : null;
    }
    return null;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 釣りを1匹ぶん、自動で回す。**必ず終わる** ── アタリは乱数なので、
  // 待ち続けると動画がそこで固まる。上限を決めて、駄目なら黙って先へ進む
  async function islandAutoFish() {
    const el = document.getElementById('walk-fish');
    if (!el || !app.walk) return;
    const press = () => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    const release = () => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    for (let cast = 0; cast < 3; cast += 1) {
      press(); release();
      let hooked = false;
      for (let i = 0; i < 420; i += 1) {         // 1回の投げは最長7秒ほど
        const v = app.walk.fishing ? app.walk.fishing.view() : null;
        if (!v) break;
        if (v.phase === 'bite' && !hooked) { hooked = true; press(); release(); }
        if (v.phase === 'fight') app.walk.setReeling((v.tension ?? 0) < 0.68);
        if (v.phase === 'landed') { app.walk.setReeling(false); return; }
        if (v.phase === 'lost') break;
        await sleep(16);
      }
      app.walk.setReeling(false);
      await sleep(300);
    }
  }

  // 集まりにエントリーして始める。**人数が足りないと始まらない**ので
  // CPU を足す。受付のパネルは近づくと開いている前提(walk: 'desk' のあと)
  async function islandStartMeet({ cpu = 3 } = {}) {
    const hit = (act) => document.querySelector(`[data-act="${act}"]`)?.click();
    hit('meet-enter');
    await sleep(500);
    hit(`meet-cpu:${cpu}`);
    await sleep(500);
    hit('meet-start');
    await sleep(1400);
  }

  // スティックを倒して歩かせる。**必ず戻す** ── 倒したままにすると、
  // 次のビートの字幕を読んでいる間ずっと歩き続けてしまう
  async function islandStick({ x = 0, y = -1, ms = 1500 }) {
    if (!app.walk) return;
    app.walk.setStick(x, y);
    await sleep(ms);
    app.walk.setStick(0, 0);
  }

  // 弓を n 回、船を狙って放つ。
  //
  // **狙わずに射っても当たらない。** はじめはただ引いて離すだけで、
  // 実測すると櫓に登っても点は 0 のままだった ── 船は左右にばらけて
  // 湧くので、まっすぐ沖へ放っても当たらない。的のほうを向いてから引く。
  //
  // 引き具合は距離から決める(満引きで届く距離に対する割合)。
  // **当たらなくても止まらない** ── 動画が固まるより、外して先へ進む。
  async function islandShoot(n = 3) {
    for (let i = 0; i < n; i += 1) {
      app.bowPress();                       // 1回目は「構える」で消える
      await sleep(260);
      const d = faceNearestShip();
      if (!app.walk?.isAiming) { await sleep(600); continue; }
      if (d != null) {
        // 水面は 0 を基準にする(櫓の y からの落差で飛距離が決まる)
        const far = arrowReach(1, (app.walk.postAt?.y ?? 0) + BOW_Y, 0);
        // 近くても強く引く ── 弱いと山なりになって手前に落ちる
        const power = Math.max(0.55, Math.min(1, far > 0 ? d / far : 0.8));
        app.bowPress();                     // 引き始める
        await sleep(Math.round(power * DRAW_FULL_MS));
        app.bowRelease();
      } else {
        app.bowPress(); await sleep(600); app.bowRelease();
      }
      await sleep(1100);
    }
  }

  // 引き切るまでの時間(walk-mode の DRAW_FULL と同じ 0.9 秒)
  const DRAW_FULL_MS = 900;

  // いちばん近い船(いなければ浜に降りた蛮族)のほうを向く。
  // 前方は (sin(camYaw), cos(camYaw)) ── walk-mode と同じ決まりに合わせる。
  // 戻り値はその的までの距離(いなければ null)。
  function faceNearestShip() {
    const r = app.walk?.raid;
    if (!app.walk || !r) return null;
    const w = app.walk.walker.motion.pos;
    const all = [...(r.ships ?? []), ...(r.foes ?? [])];
    let best = null;
    let bd = Infinity;
    for (const s of all) {
      const d = Math.hypot(s.x - w.x, s.z - w.z);
      if (d < bd) { bd = d; best = s; }
    }
    if (!best) return null;
    const yaw = Math.atan2(best.x - w.x, best.z - w.z);
    app.walk.camYaw = yaw;
    app.walk.walker.motion.facing = yaw;
    // **上下も合わせる。** 左右だけ合わせても当たらなかった(実測: ずれ 2〜17度
    // まで詰めても命中 0)── 櫓は水面より高く、船は目の前(1〜5)まで寄る
    // ので、見下ろす角度が要る。camPitch は大きいほど下向き(0.05〜0.9)。
    const h = Math.max(0.2, (app.walk.postAt?.y ?? 0) + BOW_Y - (best.y ?? 0));
    app.walk.camPitch = Math.max(0.05, Math.min(0.9, Math.atan2(h, Math.max(0.5, bd))));
    return bd;
  }

  // 大富豪を n 手ぶん進める。**出せる手は playsFor に数えさせる** ──
  // 自前で「弱い1枚」を選ぶと、場の縛りに合わずに弾かれて画面が動かない
  // (実物の手札の表示も同じ関数で沈める札を決めている)。
  async function islandPlayCards(n = 4) {
    for (let i = 0; i < n * 3; i += 1) {          // 相手の番も回るので多めに見る
      const t = app.dfg.table();
      const seat = app.mySeat();
      if (!t || seat == null) { await sleep(800); continue; }
      if (t.turn !== seat || t.awaiting) { await sleep(700); continue; }
      const plays = playsFor(t, t.hand);
      if (plays.length) {
        const cards = plays[0];
        app.dfg.select(cards);
        await sleep(800);                          // 選んだ札を見せてから打つ
        app.meetSend('play', { cards });
        app.dfg.clearSelection();
      } else {
        app.meetSend('pass');
      }
      await sleep(1400);
      n -= 1;
      if (n <= 0) return;
    }
  }

  // ---- 集まりの自動運転 ----
  //
  // **字幕を読んでいる間も遊び続ける。** ビートごとに1手だけ出す作りだと、
  // 説明のあいだ画面が止まる ── 大会はこちらが止まっても進むので、
  // 「凍った画面に字幕だけが流れる動画」になっていた(実測: 大富豪は
  // 手番が自分のまま 12 秒 + 21 秒固まり、丸太乗りは 4.1 秒で落ちたあと
  // 岸に立ったまま残り 4 ビートを喋り、竜からは 9.9 秒で捕まって最下位)。
  //
  // だから**大会が始まったらここを回しっぱなしにする**。台本は喋るだけ。
  // 遊び方(逃げる向き・踏ん張る向き)は実物と同じ関数を通す
  // (contest.js の fleePick、logroll.js の rollStick)── デモ専用の下手な
  // 遊び方を書くと、「説明どおりにやって最下位になる動画」に逆戻りする。
  let demoAuto = false;

  function stopIslandAuto() {
    demoAuto = false;
    app.walk?.setStick(0, 0);
  }

  // 竜から逃げるとき、木や岩に突き当たったら向きを振る側。
  // 一方向に決め打つと、詰まった角から出られない
  let autoSide = 1;

  // 竜から逃げる向き。島の形は walk が持っているので、ここで渡す。
  //
  // **まっすぐ逃げるだけでは海に落ちる。** 実測で、竜から逃げる短編は
  // 順位も生き残り時間も1位のまま ── なのに絵は水の中で、「🌊 海に落ちた!」
  // を出しては岸へ戻される、を繰り返していた。**数字だけ見ていたら通った。**
  // 選びかたは contest.js の fleePick(node のテストで測れる)。
  function autoFleeDir(dragon) {
    if (!app.walk?.islandGround) return null;
    const w = app.walk.walker.motion.pos;
    return fleePick(w.x, w.z, dragon, (x, z) => app.walk.islandGround(x, z).ok, { side: autoSide });
  }

  // いま自分の大会が走っているか(見学中や結果の表示中は動かさない)
  const autoRunning = () => demoAuto && !!app.walk
    && app.contest?.phase === 'running' && (app.contest.entries ?? []).includes(app.mySeat());

  // 向き(+Z を 0 とした角)を、カメラ基準のスティックへ。
  // motion.js は dir = atan2(-x, y) + camYaw で読むので、その逆を解く
  function stickToward(dir, mag = 1) {
    const d = dir - (app.walk?.camYaw ?? 0);
    return { x: -Math.sin(d) * mag, y: Math.cos(d) * mag };
  }

  async function islandAutoLoop() {
    let stuck = 0;
    while (demoAuto) {
      const kind = app.contest?.kind;
      if (!autoRunning()) {
        // まだ始まっていない/もう終わった。止まって待つ
        app.walk?.setStick(0, 0);
        await sleep(200);
        continue;
      }
      // **会場に居なければ、まず会場へ。** 台本のビートにも「港へ」「櫓へ」を
      // 置いてあるが、そこを頼りにすると、ビートを差し替えたときに
      // 「受付の前で竿を振る動画」に戻る(蛮族を射るが実際そうなっていた)
      const venue = kind === 'fishing' ? 'fish' : kind === 'raid' ? 'post' : null;
      if (venue) {
        const to = islandSpot(venue);
        const w = app.walk.walker.motion.pos;
        if (to && Math.hypot(to.x - w.x, to.z - w.z) > 1.2) {
          app.walk.walker.setPosition(to.x, to.z);
          await sleep(300);
          continue;
        }
      }
      if (kind === 'dragonhunt') {
        // **木や岩は fleePick には見えない。** あれが見ているのは島の形
        // (海と崖)で、木の当たりは walker の側にある ── だから「向きは
        // 出ているのに進んでいない」が起きる(実測で、40 秒のうち 15 秒が
        // 木に押し当たったまま足踏みだった)。動けていないぶんだけ横へ
        // ずらして回り込み、それでも駄目なら回り込む側を入れ替える。
        const slow = Math.hypot(app.walk.walker.vel.x, app.walk.walker.vel.z) < 0.15;
        stuck = slow ? stuck + 1 : 0;
        if (stuck > 12) { autoSide = -autoSide; stuck = 4; }
        const go = autoFleeDir(app.contest.dragon);
        // 四方が水なら止まる。**海へ走り込むより、捕まるほうがまし** ──
        // 落ちると「🌊 海に落ちた!」が出て、説明の動画としては台無しになる
        const s = go == null
          ? { x: 0, y: 0 }
          : stickToward(go + autoSide * Math.min(stuck, 8) * 0.18);
        app.walk.setStick(s.x, s.y);
        await sleep(120);
      } else if (kind === 'logroll') {
        if (!app.walk.roll || app.walk.drumOut) { app.walk.setStick(0, 0); await sleep(200); continue; }
        const w = app.walk.walker.motion.pos;
        const want = rollStick(app.walk.roll.course, app.walk.roll.anchor, app.walk.rollT, w.x, w.z);
        if (want) {
          const s = stickToward(want.dir, want.mag);
          app.walk.setStick(s.x, s.y);
        }
        await sleep(80);        // 丸太は目を離すと転がされる。細かく舵を当てる
      } else if (kind === 'daifugo') {
        await islandPlayCards(1);
      } else if (kind === 'fishing') {
        await islandAutoFish();
        await sleep(400);       // 釣った魚を見せてから次を投げる
      } else if (kind === 'raid') {
        await islandShoot(1);
      } else {
        await sleep(300);
      }
    }
  }

  // 台本の1手を当てる
  async function run(op) {
    // **自動運転は待たない。** 章が終わるまで裏で回り続けるので、
    // ここで await すると台本がこのビートから先へ進まなくなる。
    // ほかの op と同じビートに書けるように、return もしない
    if (op.auto) { demoAuto = true; autoSide = 1; islandAutoLoop(); }
    if (op.wait) { await sleep(op.wait); return; }
    if (op.click) {
      document.querySelector(`[data-act="${op.click}"]`)?.click();
      return;
    }
    if (op.walk) {
      const to = islandSpot(op.walk);
      if (to) app.walk?.walker.setPosition(to.x, to.z);
      await sleep(500);
      return;
    }
    if (op.fish) { await islandAutoFish(); return; }
    if (op.meet) { await islandStartMeet(op.meet); return; }
    if (op.stick) { await islandStick(op.stick); return; }
    if (op.bow) { await islandShoot(op.bow); return; }
    if (op.cards) await islandPlayCards(op.cards);
  }

  return { run, stop: stopIslandAuto };
}
