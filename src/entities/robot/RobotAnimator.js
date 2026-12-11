import * as THREE from 'three';
import { DIM } from './RobotModel.js';
import { poseTwoBone, setWorldQuaternion } from './ik.js';

// Procedural animation for the robot rig.
//
// Feet are planted in world space and only move while stepping, so they never slide,
// whether the robot walks, strafes, turns in place or is knocked back. A foot steps when
// the body has moved far enough from it; the legs are posed every frame with two-bone IK
// from the hip to the planted (or swinging) foot. The upper body turns toward the player
// on top of the body's own heading, the left arm holds the shield up with IK, and the
// shield and shoulder badges are placed so they always face where the chest faces.

const UP = new THREE.Vector3(0, 1, 0);
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const pole = new THREE.Vector3();
const chestPos = new THREE.Vector3();
const chestQ = new THREE.Quaternion();
const rootQInv = new THREE.Quaternion();
const fwd = new THREE.Vector3();
const right = new THREE.Vector3();
const up = new THREE.Vector3();

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (t) => t * t * (3 - 2 * t);

/** Faster cadence at higher speed, so a planted foot never ends up out of the leg's reach. */
export function stepDuration(speed) {
  return clamp(0.9 / Math.max(speed, 0.01), 0.22, 0.5);
}

/** Lower stance when running: a lower hip lets the leg reach further forward and back. */
export function crouchFor(speed) {
  return 0.15 * Math.min(speed / 4, 1);
}

const LEG = DIM.thigh + DIM.shin;

export class RobotAnimator {
  /** @param {ReturnType<import('./RobotModel.js').createRobotModel>} model */
  constructor(model) {
    this.model = model;
    this.feet = ['L', 'R'].map((side) => ({
      side,
      s: side === 'L' ? -1 : 1,
      pos: new THREE.Vector3(),
      yaw: 0,
      step: null, // { from, to, fromYaw, toYaw, t, dur }
    }));
    this.idleTime = 0;
    this.carrierScale = 1;
    this.lastStepEnd = 0;
    this.time = 0;
    this.stepsTaken = 0;
  }

  /** Home position of a foot under the body, optionally led by the velocity. */
  home(foot, root, velocity, lead, out) {
    const yaw = root.rotation.y;
    out.set(Math.cos(yaw) * foot.s * DIM.footSpacing, 0, -Math.sin(yaw) * foot.s * DIM.footSpacing);
    out.x += root.position.x + velocity.x * lead;
    out.z += root.position.z + velocity.z * lead;
    return out;
  }

  /** Puts both feet under the body (spawn / teleport). */
  plant(root) {
    const still = new THREE.Vector3();
    for (const f of this.feet) {
      this.home(f, root, still, 0, f.pos);
      f.pos.y = 0;
      f.yaw = root.rotation.y;
      f.step = null;
    }
  }

  /**
   * @param {number} dt
   * @param {{velocity: THREE.Vector3, aimAt: THREE.Vector3, mode: 'spawn'|'move'|'down'|'celebrate',
   *          modeT: number, kick: number}} ctx
   *        modeT: 0→1 progress of spawn/down/celebrate; kick: 1→0 hit-reaction strength
   */
  update(dt, ctx) {
    this.time += dt;
    const { root, joints } = this.model;
    const { velocity, mode } = ctx;
    const speed = Math.hypot(velocity.x, velocity.z);
    const yaw = root.rotation.y;

    // ---------------- feet ----------------
    if (mode === 'spawn') {
      for (const f of this.feet) {
        this.home(f, root, velocity, 0, f.pos);
        f.pos.y = root.position.y;
        f.yaw = yaw;
      }
    } else {
      this.updateSteps(dt, root, velocity, speed, mode);
    }

    // ---------------- pelvis ----------------
    const stepping = this.feet.find((f) => f.step);
    const bob = stepping ? 0.035 * Math.sin(Math.PI * stepping.step.t) : 0;
    let crouch = crouchFor(speed);
    let hop = 0;
    if (mode === 'down') crouch += 0.48 * smooth(Math.min(ctx.modeT * 2, 1));
    if (mode === 'celebrate') hop = 0.16 * Math.abs(Math.sin(ctx.modeT * Math.PI * 3));
    const hips = joints.hips;
    hips.position.y = DIM.pelvisHeight - crouch + bob + hop;

    const [fl, fr] = this.feet;
    fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
    const legDiff = tmpV.subVectors(fl.pos, fr.pos).dot(fwd); // >0: left foot ahead
    hips.rotation.set(
      mode === 'down' ? 0.25 * smooth(Math.min(ctx.modeT * 2, 1)) : 0,
      clamp(-legDiff * 0.35, -0.25, 0.25),
      stepping ? -stepping.s * 0.05 * Math.sin(Math.PI * stepping.step.t) : 0,
    );

    // ---------------- spine aim ----------------
    root.updateWorldMatrix(true, false);
    const aimYaw = wrapAngle(Math.atan2(ctx.aimAt.x - root.position.x, ctx.aimAt.z - root.position.z) - yaw - hips.rotation.y);
    const part = (k) => clamp(aimYaw * k, -0.6, 0.6);
    const kick = ctx.kick;
    joints.spine.rotation.set(mode === 'down' ? 0.3 * ctx.modeT : 0.05, part(0.3), 0);
    joints.chest.rotation.set(-0.45 * kick, part(0.4), 0);
    hips.updateWorldMatrix(false, true);
    joints.head.getWorldPosition(tmpV);
    const flat = Math.hypot(ctx.aimAt.x - tmpV.x, ctx.aimAt.z - tmpV.z);
    const pitch = clamp(-Math.atan2(ctx.aimAt.y - tmpV.y, flat), -0.45, 0.45);
    joints.neck.rotation.set(mode === 'down' ? 0.6 * ctx.modeT : pitch, part(0.3), 0);
    joints.neck.updateWorldMatrix(false, true);

    // ---------------- legs (IK) ----------------
    for (const f of this.feet) {
      const L = f.s < 0 ? joints.L : joints.R;
      tmpV2.set(f.pos.x, f.pos.y + DIM.ankleHeight, f.pos.z);
      pole.set(Math.sin(f.yaw) + 0.15 * f.s * Math.cos(f.yaw), 0, Math.cos(f.yaw) - 0.15 * f.s * Math.sin(f.yaw));
      poseTwoBone(L.thigh, L.shin, DIM.thigh, DIM.shin, tmpV2, pole);
      tmpQ.setFromAxisAngle(UP, f.yaw);
      setWorldQuaternion(L.foot, tmpQ);
    }

    // ---------------- arms ----------------
    joints.chest.getWorldPosition(chestPos);
    joints.chest.getWorldQuaternion(chestQ);
    fwd.set(0, 0, 1).applyQuaternion(chestQ);
    right.set(1, 0, 0).applyQuaternion(chestQ);
    up.set(0, 1, 0).applyQuaternion(chestQ);

    const R = joints.R;
    if (mode === 'celebrate') {
      R.upperArm.rotation.set(-2.7 + 0.25 * Math.sin(ctx.modeT * 20), 0, 0.35);
      R.forearm.rotation.set(-0.5, 0, 0);
    } else if (mode === 'down') {
      R.upperArm.rotation.set(0.15, 0, 0.1);
      R.forearm.rotation.set(-0.15, 0, 0);
    } else {
      const swing = clamp(-legDiff * 1.6, -0.65, 0.65) * Math.min(speed / 1.5, 1);
      R.upperArm.rotation.set(swing - 0.5 * kick, 0, 0.12);
      R.forearm.rotation.set(-0.35 - Math.max(0, -swing) * 0.6, 0, 0);
    }

    // Shield arm: hand target and elbow direction in chest space
    const S = joints.L;
    let hand;
    let elbow;
    if (mode === 'celebrate') {
      hand = tmpV.set(-0.28, 0.75, 0.12);
      elbow = tmpV2.set(-1, 0, -0.2);
    } else if (mode === 'down') {
      hand = tmpV.set(-0.32, -0.55, 0.12);
      elbow = tmpV2.set(-1, 0, -0.3);
    } else {
      hand = tmpV.set(-0.02, -0.05 + 0.05 * kick, 0.42 - 0.12 * kick);
      elbow = tmpV2.set(-1, -0.7, -0.35);
    }
    hand.applyQuaternion(chestQ).add(chestPos);
    elbow.applyQuaternion(chestQ).normalize();
    poseTwoBone(S.upperArm, S.forearm, DIM.upperArm, DIM.forearm, hand, elbow);

    // ---------------- answer carriers ----------------
    this.placeCarriers(dt, ctx);
  }

  updateSteps(dt, root, velocity, speed, mode) {
    const dur = stepDuration(speed);
    const moving = speed > 0.15 && mode === 'move';
    this.idleTime = moving ? 0 : this.idleTime + dt;
    const threshold = moving ? 0.1 + 0.03 * speed : this.idleTime > 0.35 ? 0.06 : Infinity;

    // advance the swinging foot
    for (const f of this.feet) {
      if (!f.step) continue;
      f.step.t = Math.min(1, f.step.t + dt / f.step.dur);
      const e = smooth(f.step.t);
      f.pos.lerpVectors(f.step.from, f.step.to, e);
      f.pos.y = (0.1 + 0.03 * Math.min(speed, 4)) * Math.sin(Math.PI * f.step.t);
      f.yaw = f.step.fromYaw + wrapAngle(f.step.toYaw - f.step.fromYaw) * e;
      if (f.step.t >= 1) {
        f.pos.y = 0;
        f.step = null;
        this.lastStepEnd = this.time;
        this.stepsTaken++;
      }
    }
    if (mode !== 'move') return;

    // Horizontal reach of a leg at the current hip height (with some margin).
    const hipY = DIM.pelvisHeight - crouchFor(speed) - 0.05;
    const reach = 0.9 * Math.sqrt(Math.max(0, (LEG * 0.97) ** 2 - (hipY - DIM.ankleHeight) ** 2));
    const anyStepping = this.feet.some((f) => f.step);

    // pick the foot that is furthest from where it should be
    let best = null;
    let bestErr = 0;
    let urgent = false;
    for (const f of this.feet) {
      if (f.step) continue;
      const hipDist = this.home(f, root, velocity, 0, tmpV).distanceTo(f.pos);
      if (hipDist > reach) {
        // about to be out of reach: step now, even mid-stride (a short flight phase)
        best = f;
        urgent = true;
        break;
      }
      const err = this.home(f, root, velocity, dur * 0.5, tmpV).distanceTo(f.pos);
      const turn = Math.abs(wrapAngle(f.yaw - root.rotation.y));
      const score = err + turn * 0.25;
      if ((err > threshold || turn > 0.5) && score > bestErr) {
        best = f;
        bestErr = score;
      }
    }
    if (!best) return;
    if (!urgent && (anyStepping || this.time - this.lastStepEnd < 0.02)) return;
    // Land half a stride ahead of where the hip will be when the foot comes down.
    best.step = {
      from: best.pos.clone(),
      to: this.home(best, root, velocity, dur * 1.5, new THREE.Vector3()),
      fromYaw: best.yaw,
      toYaw: root.rotation.y,
      t: 0,
      dur,
    };
  }

  placeCarriers(dt, ctx) {
    const { root, joints, carriers } = this.model;
    root.getWorldQuaternion(rootQInv).invert();

    const dist = Math.hypot(ctx.aimAt.x - root.position.x, ctx.aimAt.z - root.position.z);
    const targetScale = dist > 18 ? 1.3 : 1;
    this.carrierScale += (targetScale - this.carrierScale) * Math.min(1, dt * 4);
    let fade = 1;
    if (ctx.mode === 'spawn') fade = smooth(Math.min(1, ctx.modeT * 1.5));
    if (ctx.mode === 'down' || ctx.mode === 'celebrate') fade = Math.max(0, 1 - ctx.modeT * 3);

    for (const c of carriers) {
      const p = tmpV;
      if (c.kind === 'shield') {
        joints.L.forearm.getWorldPosition(p);
        joints.L.hand.getWorldPosition(tmpV2);
        p.add(tmpV2).multiplyScalar(0.5).addScaledVector(fwd, 0.14);
        tmpQ2.setFromEuler(tmpE.set(-0.08, 0, 0));
      } else {
        const sh = c.kind === 'badgeL' ? joints.L.shoulder : joints.R.shoulder;
        const s = c.kind === 'badgeL' ? -1 : 1;
        sh.getWorldPosition(p);
        p.addScaledVector(fwd, 0.26).addScaledVector(up, 0.2).addScaledVector(right, s * 0.1);
        tmpQ2.setFromEuler(tmpE.set(-0.15, s * 0.12, 0));
      }
      c.pulse = Math.max(0, c.pulse - dt * 3);
      c.group.position.copy(root.worldToLocal(p));
      c.group.quaternion.copy(rootQInv).multiply(chestQ).multiply(tmpQ2);
      const k = this.carrierScale * fade * (1 + 0.3 * Math.sin(c.pulse * Math.PI));
      c.group.scale.setScalar(Math.max(k, 1e-3));
      c.group.visible = k > 0.01;
    }
    // The equation sign fades with the answer panels.
    const eq = this.model.equation;
    if (eq) {
      eq.material.opacity = fade;
      eq.visible = fade > 0.01;
    }
  }
}
