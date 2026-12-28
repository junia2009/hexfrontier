// デバッグ・テスト用フック(window.hexDebug)。シード制御と合わせて再現検証に使う
//
// app は main.js の窓口(中身は main.js の `const app`)。

import { gearOf } from './gear.js';
import { DESK_REACH, POST_RADIUS, TABLE_REACH } from './minigame/ground.js';
import { questBoard, useGear, wornHat } from './progress.js';

export function createDebugHooks(app) {
  return {
    getState: () => app.state,
    setState: (s) => { app.setState(s); app.refresh(); app.scheduleCpu(); },
    doAction: (action) => app.doAction(action),
    newGameWith: (patch) => { Object.assign(app.settings, patch); app.setScreen('game'); app.newGame(); },
    getUi: () => app.ui,
    screenPos: (kind, id) => (app.renderer3d ? app.renderer3d.screenPos(kind, id) : null),
    getRenderer: () => app.renderer3d,
    // 島を歩く(E2E 用)
    getWalk: () => (app.walk ? {
      x: app.walk.walker.pos.x, z: app.walk.walker.pos.z,
      speed: Math.hypot(app.walk.walker.vel.x, app.walk.walker.vel.z),
      facing: app.walk.walker.facing, camYaw: app.walk.camYaw,
      falling: app.walk.walker.falling,
      y: app.walk.walker.motion.y,
      grounded: app.walk.walker.motion.grounded,
      at: app.state ? app.walk.standingOn(app.state) : null,
      obstacles: app.walk.obstacles,
      spot: app.walk.spot,
    } : null),
    walkStick: (x, y) => app.walk?.setStick(x, y),
    // 蛮族を射る(E2E 用)。進行のまとめと、弓の実物
    getRaid: () => app.walk?.raid?.view() ?? null,
    getWalkMode: () => app.walk,
    atPost: () => !!app.walk?.atPost,
    // 櫓の居場所。deskAt と同じで、どれだけ寄れば立てるかも返す
    postAt: () => (app.walk?.postAt ? { ...app.walk.postAt, radius: POST_RADIUS } : null),
    raidRecord: () => app.progress.raid ?? null,
    // 大富豪(E2E 用)。卓の中身と、選ぶ/打つの入口
    getTable: () => app.dfg.table(),
    dfgSelect: (ids) => app.dfg.select(ids),
    dfgSeated: () => !!app.walk?.isSeated,
    // 向きを直接決める(E2E 用)。スティックを倒して向き直らせると、
    // 木や岩に阻まれて狙ったほうを向けないことがある ── 見た目の確認で
    // 「竜のほうを向いた絵」が欲しいだけのときはこちらを使う
    walkFace: (yaw) => { if (app.walk) { app.walk.camYaw = yaw; app.walk.walker.motion.facing = yaw; } },
    walkJump: () => app.walk?.jump(),
    walkEmote: (id) => app.walk?.playEmote(id) ?? false,
    // すがた(E2E 用)。選び直すと次に島へ入ったときに反映される
    setLook: (id) => { app.island.setLook(id); app.net?.setLook(app.myLook, wornHat(app.progress)); return app.myLook; },
    // かぶりもの(E2E 用)。いま着けているもの
    getHat: () => wornHat(app.progress),
    getLook: () => app.myLook,
    // 釣り大会(E2E 用)
    getContest: () => app.islandMeet.contest,
    atDesk: () => app.islandMeet.atDesk,
    // reach も返す。E2E が「どれだけ寄れば届くか」を決め打ちすると、
    // 縮尺(minigame/scale.js)を変えたときにそこだけ落ちる。
    deskAt: () => (app.walk?.deskAt
      ? { ...app.walk.deskAt, reach: app.walk.roundTable ? TABLE_REACH : DESK_REACH }
      : null),
    // 竜の巣(E2E 用)。居場所と、いま自分がその山の上に立っているか
    nestAt: () => (app.walk?.nestAt ? { ...app.walk.nestAt, hex: app.walk.nestHex } : null),
    atNest: () => !!app.walk?.atNest,
    nestWake: () => app.walk?.nestWake ?? 0,
    meet: (action, extra) => app.islandMeet.send(action, extra),
    getWalkEmote: () => (app.walk?.emote ? { ...app.walk.emote } : null),
    // 島を歩く・釣り(E2E用)。港まで歩かせずに試せるようにする
    walkTo: (x, z) => app.walk?.walker.setPosition(x, z),
    fishSpots: () => app.walk?.spots ?? [],
    getFishing: () => (app.walk?.fishing ? app.walk.fishing.view() : null),
    fishReel: (on) => app.walk?.setReeling(on),
    fishBook: () => app.progress.fish ?? {},
    // 島の掲示板(E2E 用)。今日の依頼と進み具合、手持ちの銀貨
    getQuests: () => questBoard(app.progress),
    getCoins: () => ({ coins: app.progress.coins ?? 0, earned: app.progress.coinsEarned ?? 0 }),
    // 盤まわり(E2E 用)。**対戦中は選ぶ画面が出ていない**ので、盤を見ながら
    // 柄を切り替えるにはここが要る(柄ごとの見えかたを撮って比べるのに使う)
    setGear: (slot, id) => {
      app.setProgress(useGear(app.progress, slot, id));
      app.skin.applyGear();
      if (app.ui) app.refresh();
      return gearOf(app.progress, slot)?.id ?? null;
    },
    hexCenter: (hid) => app.walk?.hexCenter(hid) ?? null,
    // 散策部屋(E2E 用): いま見えている他の人
    getWalkPeers: () => app.walk?.remote.sample() ?? [],
    // 足音(E2E 用)。音は聞けないので、鳴らした記録を見られるようにする
    recordSteps: (on = true) => app.island.recordSteps(on),
    getSteps: () => app.island.steps,
    getBgm: () => app.sound.bgm,
    getViewState: () => ({
      viewMode: app.viewMode, has3d: !!app.renderer3d, failed: app.renderer3dFailed, screen: app.screen,
    }),
    // オンライン対戦(E2E用)
    getNet: () => ({
      connected: app.isOnline(),
      seat: app.net?.seat ?? null,
      status: app.online.status,
      code: app.online.code,
      lobby: app.online.lobby,
      isHost: app.isHost(),
      error: app.online.error ?? null,
    }),
    // あそびかたデモ(E2E用)
    startDemo: (id) => app.demo.start(id),
    getDemo: () => ({
      running: app.demoRunning,
      chapter: app.demo.chapter?.id ?? null,
      beat: app.demo.driver?.beatIndex ?? -1,
      total: app.demo.chapter?.beats.length ?? 0,
      caption: document.querySelector('#demo .demo-cap span')?.textContent ?? '',
    }),
    demoSkip: () => app.demo.driver?.skip(),
    demoStop: () => app.demo.end('back'),
    netJoin: (code, name) => app.session.start(code, name),
    netWatch: (code, name) => app.session.start(code, name, 'game', true),
    netStart: () => app.net?.start(),
    netLeave: () => app.session.leave(true),
  };
}
