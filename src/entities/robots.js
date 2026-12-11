import * as THREE from 'three';
import { ARENA_HALF, player } from '../core/state.js';
import { world } from '../render/world.js';
import { createLEDTexture } from '../render/textures.js';
import { spawnColumn, spawnExplosion } from '../render/fx.js';
import { createRobotModel } from './robot/RobotModel.js';
import { RobotAnimator } from './robot/RobotAnimator.js';

// Robot lifecycle and behaviour.
//
//   spawn (1 s, beams in, not targetable)
//     → approach ⇄ strafe          walk toward the player, sometimes side-step; steer around pillars
//     → hit (0.6 s)                wrong answer: shield bash back, slowed
//     → down (1 s)                 correct answer: kneels, visor goes dark, then removed
//     → celebrate (1 s)            reached the player: cheers, then teleports out
//
// Answers are on the shield and the two shoulder badges, shuffled per robot.

const SPAWN_TIME = 1.0;
const DOWN_TIME = 1.0;
const CELEBRATE_TIME = 1.0;
const HIT_TIME = 0.6;
const REACH_DISTANCE = 2.3;
const ROBOT_RADIUS = 0.7;
const TURN_RATE = 4.0; // rad/s
const ACCEL = 7.0; // m/s²

/** @type {object[]} all robots in the scene, including ones playing an exit animation */
export const robots = [];
/** Meshes the crosshair ray can hit (only robots that can currently be answered). */
export const answerHitboxes = [];

const _aim = new THREE.Vector3();
const _desired = new THREE.Vector3();

export const isActive = (r) => r.state !== 'down' && r.state !== 'celebrate';
/** Robots that still count for the wave (not playing an exit animation). */
export const activeRobotCount = () => robots.filter(isActive).length;

const clampArena = (v, margin = 0) => Math.max(-ARENA_HALF + margin, Math.min(ARENA_HALF - margin, v));
const insidePillar = (x, z, pad = 0) => world.pillars.some((p) => Math.hypot(x - p.x, z - p.z) < p.radius + pad);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * @param {number} k        global robot index in this run
 * @param {{equation: string, answer: number, options: number[]}} problem
 * @param {number} wave
 */
export function spawnRobot(k, problem, wave) {
  const variant = Math.random() < 0.45 ? 'crimson' : 'cyan';
  const model = createRobotModel({
    equationTexture: createLEDTexture(problem.equation, 512, 130, 74, '#ff2222'),
    options: problem.options,
    variant,
  });
  for (const c of model.carriers) c.hitbox.userData.robotIndex = k;

  let sx = 0;
  let sz = 0;
  for (let attempt = 0; attempt < 20; attempt++) {
    const angle = Math.random() * Math.PI * 2;
    const dist = 16 + Math.random() * 8;
    sx = clampArena(player.pos.x + Math.cos(angle) * dist, 2);
    sz = clampArena(player.pos.z + Math.sin(angle) * dist, 2);
    if (Math.hypot(sx - player.pos.x, sz - player.pos.z) > 12 && !insidePillar(sx, sz, 0.8)) break;
  }
  model.root.position.set(sx, 0, sz);
  model.root.rotation.y = Math.atan2(player.pos.x - sx, player.pos.z - sz);
  world.scene.add(model.root);

  const animator = new RobotAnimator(model);
  animator.plant(model.root);
  spawnColumn(model.root.position, model.accentHex);

  const robot = {
    k,
    problem,
    model,
    animator,
    group: model.root,
    accentColor: model.accentHex,
    speed: 1.65 + Math.min(wave * 0.22, 2.2) + Math.random() * 0.35,
    // per-robot personality
    strafeChance: 0.2 + Math.random() * 0.25,
    strafeDir: Math.random() < 0.5 ? -1 : 1,
    velocity: new THREE.Vector3(),
    state: 'spawn',
    stateT: 0,
    decisionT: 1 + Math.random(),
    kick: 0,
    targetable: false,
  };
  robots.push(robot);
  return robot;
}

function setTargetable(r, on) {
  if (r.targetable === on) return;
  r.targetable = on;
  for (const c of r.model.carriers) {
    const i = answerHitboxes.indexOf(c.hitbox);
    if (on && i < 0) answerHitboxes.push(c.hitbox);
    if (!on && i >= 0) answerHitboxes.splice(i, 1);
  }
}

function setState(r, state) {
  r.state = state;
  r.stateT = 0;
}

/** Correct answer: the robot powers down (no longer targetable) and is removed after the animation. */
export function defeatRobot(r) {
  setTargetable(r, false);
  setState(r, 'down');
  r.model.visorMat.opacity = 1;
}

/** Wrong answer on carrier `value`: shield bash and a short stagger. */
export function hitRobot(r, value) {
  const c = r.model.carriers.find((x) => x.value === value);
  if (c) c.pulse = 1;
  r.kick = 1;
  if (isActive(r)) setState(r, 'hit');
  // knock back a little, away from the player
  _desired.set(r.group.position.x - player.pos.x, 0, r.group.position.z - player.pos.z).normalize();
  r.velocity.addScaledVector(_desired, 2.5);
}

/** Reached the player: celebrates, then teleports out. */
export function celebrateRobot(r) {
  setTargetable(r, false);
  setState(r, 'celebrate');
}

export function removeRobot(robot) {
  setTargetable(robot, false);
  world.scene.remove(robot.group);
  robot.model.dispose();
  const idx = robots.indexOf(robot);
  if (idx >= 0) robots.splice(idx, 1);
}

export function clearRobots() {
  while (robots.length) removeRobot(robots[robots.length - 1]);
}

export function findRobot(k) {
  return robots.find((r) => r.k === k);
}

// ---------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------
function desiredVelocity(r, dist, out) {
  const pos = r.group.position;
  const tx = (player.pos.x - pos.x) / dist;
  const tz = (player.pos.z - pos.z) / dist;
  let dirX = tx;
  let dirZ = tz;
  let speed = r.speed;

  if (r.state === 'strafe') {
    dirX = -tz * r.strafeDir + tx * 0.25;
    dirZ = tx * r.strafeDir + tz * 0.25;
    speed *= 0.75;
  }

  // Steer around pillars ahead
  for (const p of world.pillars) {
    const px = p.x - pos.x;
    const pz = p.z - pos.z;
    const ahead = px * dirX + pz * dirZ;
    if (ahead <= 0 || ahead > 4 || ahead > dist) continue;
    const side = px * -dirZ + pz * dirX;
    const clearance = p.radius + ROBOT_RADIUS;
    if (Math.abs(side) < clearance) {
      const push = (1 - Math.abs(side) / clearance) * 1.6;
      const sgn = side >= 0 ? -1 : 1;
      const nx = dirX + -dirZ * sgn * push;
      const nz = dirZ + dirX * sgn * push;
      dirX = nx;
      dirZ = nz;
    }
  }
  // Keep apart from other robots
  for (const other of robots) {
    if (other === r || !isActive(other)) continue;
    const sx = pos.x - other.group.position.x;
    const sz = pos.z - other.group.position.z;
    const d = Math.hypot(sx, sz);
    if (d < 2.6 && d > 0.01) {
      dirX += (sx / d) * 0.8;
      dirZ += (sz / d) * 0.8;
    }
  }
  const len = Math.hypot(dirX, dirZ) || 1;
  if (r.state === 'hit') speed *= 0.3;
  return out.set((dirX / len) * speed, 0, (dirZ / len) * speed);
}

function move(r, dt, dist) {
  desiredVelocity(r, dist, _desired);
  const dv = _desired.sub(r.velocity);
  const maxDv = ACCEL * dt;
  if (dv.length() > maxDv) dv.setLength(maxDv);
  r.velocity.add(dv);

  const pos = r.group.position;
  pos.x += r.velocity.x * dt;
  pos.z += r.velocity.z * dt;

  // never inside a pillar or outside the arena
  for (const p of world.pillars) {
    const dx = pos.x - p.x;
    const dz = pos.z - p.z;
    const d = Math.hypot(dx, dz);
    const min = p.radius + ROBOT_RADIUS * 0.5;
    if (d < min && d > 0.001) {
      pos.x = p.x + (dx / d) * min;
      pos.z = p.z + (dz / d) * min;
    }
  }
  pos.x = clampArena(pos.x, 0.5);
  pos.z = clampArena(pos.z, 0.5);
}

function turnToward(r, dt) {
  const target = Math.atan2(player.pos.x - r.group.position.x, player.pos.z - r.group.position.z);
  const diff = wrapAngle(target - r.group.rotation.y);
  const step = Math.min(Math.abs(diff), TURN_RATE * dt);
  r.group.rotation.y = wrapAngle(r.group.rotation.y + Math.sign(diff) * step);
}

/**
 * Updates every robot. Calls onReachPlayer(robot) when one gets close enough
 * (before it starts celebrating).
 */
export function updateRobots(dt, onReachPlayer) {
  _aim.set(player.pos.x, player.pos.y, player.pos.z);

  for (let i = robots.length - 1; i >= 0; i--) {
    const r = robots[i];
    if (!robots.includes(r)) continue; // removed by a callback this frame
    r.stateT += dt;
    r.kick = Math.max(0, r.kick - dt / HIT_TIME);
    const pos = r.group.position;
    const dist = Math.max(0.001, Math.hypot(player.pos.x - pos.x, player.pos.z - pos.z));
    let mode = 'move';
    let modeT = 0;

    switch (r.state) {
      case 'spawn': {
        modeT = Math.min(1, r.stateT / SPAWN_TIME);
        mode = 'spawn';
        pos.y = 2.2 * (1 - modeT) ** 2;
        if (modeT >= 1) {
          pos.y = 0;
          r.animator.plant(r.group);
          setState(r, 'approach');
          setTargetable(r, true);
        }
        break;
      }
      case 'approach':
      case 'strafe':
      case 'hit': {
        if (dist <= REACH_DISTANCE) {
          onReachPlayer(r);
          if (robots.includes(r) && isActive(r)) celebrateRobot(r);
          r.velocity.set(0, 0, 0);
          break;
        }
        if (r.state === 'hit' && r.stateT >= HIT_TIME) setState(r, 'approach');
        r.decisionT -= dt;
        if (r.decisionT <= 0) {
          r.decisionT = 1.5 + Math.random() * 1.5;
          if (r.state === 'approach' && dist < 10 && dist > 4 && Math.random() < r.strafeChance) {
            setState(r, 'strafe');
            r.strafeDir = Math.random() < 0.5 ? -1 : 1;
          }
        }
        if (r.state === 'strafe' && r.stateT > 1.5) setState(r, 'approach');
        move(r, dt, dist);
        turnToward(r, dt);
        break;
      }
      case 'down': {
        mode = 'down';
        modeT = Math.min(1, r.stateT / DOWN_TIME);
        r.velocity.multiplyScalar(Math.max(0, 1 - dt * 8));
        r.model.visorMat.opacity = Math.max(0.05, 1 - modeT * 1.5);
        if (modeT >= 1) {
          spawnExplosion(pos.clone(), r.accentColor);
          removeRobot(r);
          continue;
        }
        break;
      }
      case 'celebrate': {
        mode = 'celebrate';
        modeT = Math.min(1, r.stateT / CELEBRATE_TIME);
        if (modeT >= 1) {
          spawnColumn(pos, r.accentColor);
          removeRobot(r);
          continue;
        }
        break;
      }
    }

    r.animator.update(dt, { velocity: r.velocity, aimAt: _aim, mode, modeT, kick: r.kick });
  }
}
