import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';

// The number atlas draws on a <canvas>; not needed for motion tests.
vi.mock('../src/entities/robot/numberAtlas.js', () => ({
  numberMaterial: () => new THREE.MeshBasicMaterial(),
}));

const { solveTwoBone, poseTwoBone } = await import('../src/entities/robot/ik.js');
const { createRobotModel, DIM } = await import('../src/entities/robot/RobotModel.js');
const { RobotAnimator } = await import('../src/entities/robot/RobotAnimator.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z);

describe('two-bone IK', () => {
  it('keeps bone lengths, reaches the target and bends toward the pole', () => {
    const root = V(0, 1, 0);
    const target = V(0.2, 0.2, 0.3);
    const mid = V();
    const end = V();
    solveTwoBone(root, target, 0.5, 0.5, V(0, 0, 1), mid, end);
    expect(mid.distanceTo(root)).toBeCloseTo(0.5, 5);
    expect(end.distanceTo(mid)).toBeCloseTo(0.5, 5);
    expect(end.distanceTo(target)).toBeLessThan(1e-4);
    // knee is in front of the straight line from hip to ankle
    const line = target.clone().sub(root).normalize();
    const off = mid.clone().sub(root);
    off.addScaledVector(line, -off.dot(line));
    expect(off.z).toBeGreaterThan(0);
  });

  it('clamps unreachable targets to a straight limb', () => {
    const mid = V();
    const end = V();
    solveTwoBone(V(0, 0, 0), V(0, -5, 0), 0.5, 0.5, V(0, 0, 1), mid, end);
    expect(end.length()).toBeCloseTo(1, 3);
  });

  it('poses a joint chain so its end lands on the target', () => {
    const parent = new THREE.Group();
    parent.rotation.y = 0.7;
    parent.position.set(1, 2, 3);
    const upper = new THREE.Object3D();
    parent.add(upper);
    const lower = new THREE.Object3D();
    lower.position.y = -0.5;
    upper.add(lower);
    const tip = new THREE.Object3D();
    tip.position.y = -0.45;
    lower.add(tip);
    const target = V(1.3, 1.4, 3.2);
    poseTwoBone(upper, lower, 0.5, 0.45, target, V(0, 0, 1));
    tip.updateWorldMatrix(true, false);
    expect(tip.getWorldPosition(V()).distanceTo(target)).toBeLessThan(1e-4);
  });
});

function makeRobot() {
  const model = createRobotModel({ equationTexture: new THREE.Texture(), options: [1, 2, 3], variant: 'cyan' });
  const scene = new THREE.Scene();
  scene.add(model.root);
  const anim = new RobotAnimator(model);
  anim.plant(model.root);
  return { model, anim };
}

/** Runs a motion and checks that planted feet never move and ankles sit on their feet. */
function runAndCheckFeet({ model, anim }, seconds, drive) {
  const dt = 1 / 60;
  const aimAt = V(0, 1.75, 30);
  let maxSlide = 0;
  let maxAnkleErr = 0;
  let maxFootDrift = 0;
  for (let i = 0; i < seconds * 60; i++) {
    const before = anim.feet.map((f) => ({ planted: !f.step, pos: f.pos.clone() }));
    const velocity = drive(i * dt, model.root, dt);
    anim.update(dt, { velocity, aimAt, mode: 'move', modeT: 0, kick: 0 });
    anim.feet.forEach((f, j) => {
      if (before[j].planted && !f.step) maxSlide = Math.max(maxSlide, f.pos.distanceTo(before[j].pos));
      const footJoint = f.s < 0 ? model.joints.L.foot : model.joints.R.foot;
      const ankle = footJoint.getWorldPosition(V());
      if (!f.step) maxAnkleErr = Math.max(maxAnkleErr, ankle.distanceTo(V(f.pos.x, DIM.ankleHeight, f.pos.z)));
      maxFootDrift = Math.max(maxFootDrift, Math.hypot(f.pos.x - model.root.position.x, f.pos.z - model.root.position.z));
    });
  }
  return { maxSlide, maxAnkleErr, maxFootDrift, steps: anim.stepsTaken };
}

describe('robot locomotion', () => {
  it('walks forward without foot sliding', () => {
    const r = makeRobot();
    const v = V(0, 0, 3);
    const res = runAndCheckFeet(r, 4, (t, root, dt) => {
      root.position.addScaledVector(v, dt);
      return v;
    });
    expect(res.maxSlide).toBe(0);
    expect(res.maxAnkleErr).toBeLessThan(0.01);
    expect(res.maxFootDrift).toBeLessThan(1.2); // feet keep up with the body
    expect(res.steps).toBeGreaterThan(12);
  });

  it('strafes sideways without foot sliding', () => {
    const r = makeRobot();
    const v = V(2.5, 0, 0);
    const res = runAndCheckFeet(r, 3, (t, root, dt) => {
      root.position.addScaledVector(v, dt);
      return v;
    });
    expect(res.maxSlide).toBe(0);
    expect(res.maxAnkleErr).toBeLessThan(0.01);
    expect(res.maxFootDrift).toBeLessThan(1.2);
  });

  it('steps while turning in place, then settles with feet under the body', () => {
    const r = makeRobot();
    const still = V();
    const res = runAndCheckFeet(r, 3, (t, root, dt) => {
      if (t < 1) root.rotation.y += Math.PI * dt;
      return still;
    });
    expect(res.maxSlide).toBe(0);
    expect(res.steps).toBeGreaterThanOrEqual(2);
    for (const f of r.anim.feet) {
      expect(Math.abs(Math.atan2(Math.sin(f.yaw - r.model.root.rotation.y), Math.cos(f.yaw - r.model.root.rotation.y)))).toBeLessThan(0.3);
    }
  });

  it('recovers from a knockback and from a stop', () => {
    const r = makeRobot();
    const v = V();
    const res = runAndCheckFeet(r, 3, (t, root, dt) => {
      v.set(0, 0, t < 0.3 ? -5 : t < 1.5 ? 3 : 0);
      root.position.addScaledVector(v, dt);
      return v;
    });
    expect(res.maxSlide).toBe(0);
    expect(res.maxFootDrift).toBeLessThan(1.3);
    // after stopping, feet end up close to their home positions
    for (const f of r.anim.feet) {
      expect(f.step).toBeNull();
      expect(Math.hypot(f.pos.x - r.model.root.position.x, f.pos.z - r.model.root.position.z)).toBeLessThan(0.3);
    }
  });

  it('keeps answer carriers facing the player and the shield in front', () => {
    const { model, anim } = makeRobot();
    model.root.rotation.y = 0.4; // body not quite facing the player at +Z
    anim.plant(model.root);
    anim.update(1 / 60, { velocity: V(), aimAt: V(0, 1.75, 20), mode: 'move', modeT: 0, kick: 0 });
    model.root.updateWorldMatrix(true, true);
    for (const c of model.carriers) {
      const n = V(0, 0, 1).applyQuaternion(c.group.getWorldQuaternion(new THREE.Quaternion()));
      expect(n.z).toBeGreaterThan(0.8); // facing roughly toward +Z
      const p = c.group.getWorldPosition(V());
      expect(p.y).toBeGreaterThan(1.0);
      expect(p.y).toBeLessThan(2.3);
    }
    const shield = model.carriers.find((c) => c.kind === 'shield').group.getWorldPosition(V());
    expect(shield.z).toBeGreaterThan(0.25); // held in front of the body
  });
});
