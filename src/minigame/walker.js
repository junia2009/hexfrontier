// @ts-check
// 島を歩く人(ミニゲーム)
//
// 動きは素直な歩行アニメーションだけ。手足を交互に振り、わずかに上下する。
// 一度「ばねで行き過ぎさせてぐらつかせる」実装にしたが、画面が揺れて
// 見づらいだけだったのでやめた ── 揺らすなら、まず滑らかに歩けること。
//
// 見た目(メッシュの組み立てと寸法)は body.js。
//
// ここはゲームの state を一切知らない。地面の高さと歩ける範囲だけを
// 外から関数で受け取る(walk-mode.js が盤面から作って渡す)。
//
// 動きの計算そのものは motion.js に置いてある(THREE 抜きでテストするため)。
// このファイルは「その結果をメッシュに反映する」だけ。

/** @import { BlockAt, FishPoseInput, GroundAt, Pose, Species, Stick, WalkStep, WalkerParts } from '../island.d.ts' */

import * as THREE from 'three';
import { disposeTree } from './dispose.js';
import { WalkerMotion, WALK_SPEED, RUN_GAIT, MAX_DT } from './motion.js';
import {
  walkPose, airPose, tumblePose, sinkPose, aimPose, sitPose, emotePose,
  fishPoseBlender, rodOutro, restBlend, poseFade, SINK_RIGHT, phasePerUnit,
} from './pose.js';
import { makeWalker, setHat } from './body.js';

export { WALK_SPEED };

export { makeWalker };

// 姿勢をメッシュへ流し込む。pose.js が返す項目を「毎回全部」書くので、
// 前の姿勢の値が残らない(海から上がって足が交差したまま、が起きない)。
//
// 自分の体(Walker)と、散策部屋で描く他の人(remote-view.js)の両方が通る。
// 2か所に書くと、片方だけ項目を足したときに静かにずれる。
/**
 * @param {WalkerParts} parts
 * @param {Pose} pose
 * @param {number} x
 * @param {number} y
 * @param {number} z
 */
export function applyPose(parts, pose, x, y, z) {
  // lift は歩きの上下動(腰の沈み)。足を地面に着けるために要る。
  // **カメラは motion の座標を追っている**ので、ここで体を上下させても
  // 画面は揺れない(walk-mode.js の「カメラは足元の座標を追う」)。
  parts.group.position.set(x, y + (pose.lift ?? 0), z);
  for (const part of /** @type {const} */ (['group', 'hips', 'chest', 'head'])) {
    const a = pose[part];
    parts[part].rotation.set(a.x, a.y, a.z);
  }
  parts.mouth.smile.visible = pose.mouth.open < 0.5;
  parts.mouth.open.visible = pose.mouth.open >= 0.5;
  for (const part of /** @type {const} */ (['legs', 'arms'])) {
    pose[part].forEach((limb, i) => {
      parts[part][i].root.rotation.x = limb.rootX;
      parts[part][i].root.rotation.z = limb.rootZ;
      parts[part][i].knee.rotation.x = limb.knee;
    });
  }
}

// **足の裏を地面(y)にそろえる。** applyPose のすぐあとに呼ぶ。
//
// pose.js は腰から靴までを「点」で辿って沈み(lift)を出しているが、
// 実物とはずれる ── 靴は寝かせたカプセルで、脚を振ると爪先と踵が足首より
// 下がる。腰(hips)の前傾も点の計算に入っていない。合わせて**歩くと足が
// 最大 1.7cm 地面に埋まっていた**(実測。「歩く時に足が若干地面に
// めり込んでる」と報告された)。
//
// 計算を継ぎ足して合わせにいくと、すがたごとの寸法(species.js が腰の
// 高さや脚の長さを上書きする)まで抱え込むことになる。**実物の靴を測って、
// 低いほうを地面に置く。**
//
// 自分の体(Walker)と、散策部屋の他の人(remote-view.js)の両方が通る。
//
// **先に行列を作り直すこと。** Box3.setFromObject は渡した物の行列しか
// 更新せず親はそのままなので、描画前に呼ぶと**1コマ前の体**を測る
// ── 実際それで、測った値が体の高さに関わらず動かなくなっていた。
/**
 * @param {WalkerParts} parts
 * @param {number} y
 * @param {THREE.Box3} box
 */
export function plantFeet(parts, y, box) {
  parts.group.updateWorldMatrix(false, true);
  let low = null;
  for (const leg of parts.legs) {
    if (!leg.end) continue;
    box.setFromObject(leg.end);
    if (low == null || box.min.y < low) low = box.min.y;
  }
  if (low == null) return;
  parts.group.position.y += y - low;
}

// これ以下の速さは「止まっている」扱い(歩く速さに対する割合)。
// 指を離すと速度は指数で落ちるので、ぴたりと 0 にはならない。
const STAND_SPEED = 0.06;

export class Walker {
  // groundAt(x, z) → { y, ok }。ok が false なら「そこは地面でない」
  // blockAt: 盤の上の物にめり込ませないための関数(obstacles.js)
  // species: species.js の1つ(省略すると「ひと」)
  /**
   * @param {THREE.Scene} scene
   * @param {GroundAt} groundAt
   * @param {number} color
   * @param {BlockAt | null} [blockAt]
   * @param {Species | null} [species]
   * @param {string | null} [hat]
   */
  constructor(scene, groundAt, color, blockAt = null, species = null, hat = null) {
    this.scene = scene;
    this.color = color;
    this.parts = makeWalker(color, species);
    this.species = species;
    this.hat = hat;
    if (hat) setHat(this.parts, hat, species);
    scene.add(this.parts.group);
    this.motion = new WalkerMotion(groundAt, blockAt);
    this.phase = 0;       // 歩行サイクル
    this.fishPose = fishPoseBlender();   // 釣りの段をつなぐ(pose.js)
    /** @type {Pose | null} */
    this.lastPose = null;         // 直前に当てた姿勢(戻しの始点に使う)
    this.outro = rodOutro();      // 竿をしまう途中のつなぎ(pose.js)
    this.rest = restBlend();      // 止まったら足をそろえる(pose.js)
    this.sink = poseFade(SINK_RIGHT);   // 着水したら水が体を起こす(pose.js)
    this.wasInWater = false;
    this.outroDt = 0;             // その時計。update だけが進める
    this._box = new THREE.Box3(); // 靴の下端を測る入れ物(_plant。毎コマ使い回す)
  }

  // 実際に足を置いている高さ(段差をならしたもの)。持ち主は motion。
  get footY() { return this.motion.footY; }

  // すがたを取り替える。**島を歩いている最中でも選び直せる**ようにするため。
  // 居場所も動きも motion が持っているので、作り直すのはメッシュだけ ──
  // 次のフレームの _apply が今の姿勢をそのまま流し込むので、
  // 歩いている途中で替えても足が揃わなくなることはない。
  /** @param {Species} species */
  setSpecies(species) {
    if (species === this.species) return;
    // 竿や弓を出したまま替えても消えない
    const rod = this.parts.rod.group.visible;
    const bow = this.parts.bow.group.visible;
    this.dispose();
    this.species = species;
    this.parts = makeWalker(this.color, species);
    // かぶりものは作り直し(頭の大きさがすがたで違うので、載せ直す)
    if (this.hat) setHat(this.parts, this.hat, species);
    this.parts.rod.group.visible = rod;
    this.parts.bow.group.visible = bow;
    this.scene.add(this.parts.group);
    // 位置を書くのは毎フレームの _apply だけ。書いておかないと、
    // 次の1フレームだけ原点(島の中心)に現れる
    const { x, z } = this.pos;
    this.parts.group.position.set(x, this.motion.groundAt(x, z).y, z);
  }

  // かぶりものを替える。**体は作り直さない** ── 歩いている最中に替えても
  // 姿勢が飛ばないように、帽子だけ載せ替える(body.js の setHat)。
  /** @param {string | null | undefined} hat */
  setHat(hat) {
    const id = hat ?? null;
    if (id === this.hat) return;
    this.hat = id;
    setHat(this.parts, id, this.species);
  }

  // 位置・速度・向きは motion が持つ(walk-mode.js のカメラ追従が読む)
  get pos() { return this.motion.pos; }
  get vel() { return this.motion.vel; }
  get facing() { return this.motion.facing; }
  get falling() { return this.motion.falling; }

  /**
   * @param {number} x
   * @param {number} z
   */
  setPosition(x, z) {
    this.motion.setPosition(x, z);
    this.phase = 0;
    // 岸へ戻したら白紙に。次に落ちたとき、前回の姿勢から混ざらないように
    this.sink.start(null);
    this.wasInWater = false;
    // メッシュもその場へ移す。位置を書くのは毎フレームの _apply だけなので、
    // 一度も更新されないまま残ると原点(島の中心)に埋まったままになる。
    this.parts.group.position.set(x, this.motion.groundAt(x, z).y, z);
  }

  // 竿を出す/しまう。出している間は歩かせない(walk-mode.js が入力を止める)
  //
  // **しまうときは、すぐには消さない。** 釣りの構えから立ち姿へ戻る
  // ROD_OUT 秒のあいだ竿を持たせたまま腕を下ろし、下ろしきる手前でたたむ。
  /** @param {boolean} on */
  setRod(on) {
    const rod = this.parts.rod.group;
    if (on) {
      rod.visible = true;
      rod.scale.setScalar(1);
      // 前回の釣りの終わり(掲げた姿勢)から混ざらないように白紙に戻す
      this.fishPose.reset();
      this.outro.start(null);
      return;
    }
    if (!rod.visible) return;
    // 戻す先(歩きの姿勢)は update が毎コマ出すので、始点だけ控える
    if (!this.outro.start(this.lastPose)) rod.visible = false;
  }

  // 釣りの姿勢だけを当てる。歩きの update とは排他(釣り中は動かない)。
  // t は経過秒、k は fishing.js の view() から作った { phase, tension, ... }。
  /**
   * @param {number} t
   * @param {FishPoseInput} k
   */
  fish(t, k) {
    this.phase = 0;
    const g = this.motion.groundAt(this.pos.x, this.pos.z);
    this.motion.snapFoot();
    // 段(投げ → 待ち → アタリ → 取り込み → 釣果)の切り替えは
    // fishPoseBlender がつなぐ(pose.js の FISH_BLEND)
    this._apply(this.fishPose.pose(t, this.motion.facing, k), g.y);
  }

  // 弓を出す/しまう
  /** @param {boolean} on */
  setBow(on) {
    this.parts.bow.group.visible = !!on;
    if (!on) this.parts.bow.draw(0);
  }

  // 弓を構えた姿勢。釣りと同じで、構えている間は歩かせない。
  // draw は引き絞り(0〜1)。弦と番えた矢もここで引く。
  /**
   * @param {number} t
   * @param {number} draw
   */
  aim(t, draw) {
    this.phase = 0;
    this.parts.bow.draw(draw);
    const g = this.motion.groundAt(this.pos.x, this.pos.z);
    this.motion.snapFoot();
    this._apply(aimPose(t, this.motion.facing, draw), g.y);
  }

  // 自分の体を出す/隠す。一人称のカメラ(円卓)で使う ──
  // 目の位置から見ると自分の頭が視界を埋めるので、そのときだけ消す。
  // 相手の画面には位置が中継されて別に描かれるので、消えるのは自分だけ。
  /** @param {boolean} on */
  setVisible(on) {
    this.parts.group.visible = !!on;
  }

  // 円卓に着いて座る。歩きと同じで、座っている間は動かさない
  /** @param {number} t */
  sit(t) {
    this.phase = 0;
    const g = this.motion.groundAt(this.pos.x, this.pos.z);
    this.motion.snapFoot();
    this._apply(sitPose(t, this.motion.facing), g.y);
  }

  // 弓を持つ手の世界座標(矢はここから出す)
  /** @param {THREE.Vector3} out */
  bowHand(out) {
    return this.parts.bow.group.getWorldPosition(out);
  }

  // エモートの姿勢を当てる。歩きの update を回したあとに上書きして使う
  // ── 重力や地面の追従は update に任せ、見た目だけ差し替える。
  /**
   * @param {string} key
   * @param {number} t
   * @param {number} k
   */
  emote(key, t, k) {
    this.phase = 0;
    const g = this.motion.groundAt(this.pos.x, this.pos.z);
    this.motion.snapFoot();
    this._apply(emotePose(key, t, this.motion.facing, k), g.y + this.motion.y);
  }

  // 竿先の世界座標(糸をここから垂らす)
  /** @param {THREE.Vector3} out */
  rodTip(out) {
    return this.parts.rod.tip.getWorldPosition(out);
  }

  // input: { x, y } — 画面基準の入力(-1〜1)。camYaw はカメラの向き(ラジアン)
  /**
   * @param {number} dt
   * @param {Stick} input
   * @param {number} camYaw
   * @returns {WalkStep}
   */
  update(dt, input, camYaw) {
    const m = this.motion;
    // 戻しの時計は update でだけ進める ── 戻している間は歩きの姿勢を
    // 出しているので、ここ以外で進むことがない
    this.outroDt = dt;
    const r = m.update(dt, input, camYaw);
    const y = r.footY + m.y;

    if (r.falling) {
      // 着水した瞬間に姿勢の出どころが変わる(転がり → 沈み)。
      // **そのまま切り替えると体の向きが1コマで 76° 飛ぶ**(実測。前後の
      // コマは 2.9°)ので、直前に描いた姿勢から SINK_RIGHT 秒かけて起こす。
      if (r.inWater !== this.wasInWater) {
        this.wasInWater = r.inWater;
        this.sink.start(r.inWater ? this.lastPose : null);
      }
      const falling = r.inWater
        ? sinkPose(r.sinkT, m.facing, m.spin)
        : tumblePose(m.spin, m.facing);
      this._apply(this.sink.step(falling, dt), y);
      return r;
    }

    const was = this.phase;
    // 位相は**進んだ距離**で進める(速さ × 刻み = 距離)。
    // 1歩で進む距離は脚の長さから引いてある(pose.js)ので、
    // 縮尺を変えても足と地面の関係が崩れない。
    // **駆け足では歩幅が伸びるので、同じ距離でも位相の進みは少ない。**
    const gait = Math.min(RUN_GAIT, r.speed / WALK_SPEED);
    this.phase += r.speed * Math.min(dt, MAX_DT) * phasePerUnit(gait);
    // 止まったら足をそろえる。**位相は止めるだけ**なので、そのままだと
    // 片足を前に出した形で固まる(pose.js の REST_IN)。
    const moving = r.speed > WALK_SPEED * STAND_SPEED;
    this._apply(
      r.grounded
        ? this.rest.pose(walkPose(this.phase, gait, m.facing), m.facing, moving, dt)
        : airPose(m.vy, m.facing),
      y,
      r.grounded,   // 立っているときだけ、足の裏を地面に合わせる
    );
    // 足が地面に着いた瞬間。歩行サイクルは半周(π)で片足ぶんなので、
    // π の倍数をまたいだら1歩。音を鳴らす側が動きと合わせられるように返す。
    const stepped = r.grounded && r.speed > 0.05
      && Math.floor(this.phase / Math.PI) !== Math.floor(was / Math.PI);
    return stepped ? { ...r, stepped: true, gait } : r;
  }

  /**
   * @param {Pose} pose
   * @param {number} y
   * @param {boolean} [plant]
   */
  _apply(pose, y, plant = false) {
    this.lastPose = this._unfish(pose);
    applyPose(this.parts, this.lastPose, this.pos.x, y, this.pos.z);
    if (plant) this._plant(y);
  }

  // 足の裏を地面にそろえる(plantFeet)。歩き・立ち止まりのときだけ。
  /** @param {number} y */
  _plant(y) { plantFeet(this.parts, y, this._box); }

  // 両足の靴の、いちばん低い点(世界座標)。E2E の確認に使う。
  _soleY() {
    this.parts.group.updateWorldMatrix(false, true);
    let low = null;
    for (const leg of this.parts.legs) {
      if (!leg.end) continue;
      this._box.setFromObject(leg.end);
      if (low == null || this._box.min.y < low) low = this._box.min.y;
    }
    return low;
  }

  // 竿をしまっている最中なら、釣りの姿勢から混ぜて返す。
  /** @param {Pose} pose */
  _unfish(pose) {
    if (!this.outro.active) return pose;
    const r = this.outro.step(pose, this.outroDt);
    const rod = this.parts.rod.group;
    if (r.done) { rod.visible = false; rod.scale.setScalar(1); }
    else rod.scale.setScalar(r.rod);
    return r.pose;
  }

  dispose() {
    this.parts.group.removeFromParent();
    disposeTree(this.parts.group);
  }
}
