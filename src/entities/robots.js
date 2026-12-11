import * as THREE from 'three';
import { ARENA_HALF, player } from '../core/state.js';
import { world } from '../render/world.js';
import { createLEDTexture } from '../render/textures.js';

// P0: same blocky robot as the original game, rebuilt on shared geometry/materials so
// that removing a robot frees everything it allocated (its 4 LED textures + materials).
// P2 replaces this file with the rigged humanoid model.

const GEO = {
  eqBoard: new THREE.BoxGeometry(2.35, 0.62, 0.12),
  head: new THREE.BoxGeometry(0.62, 0.62, 0.56),
  torso: new THREE.BoxGeometry(1.12, 1.15, 0.62),
  pelvis: new THREE.BoxGeometry(0.92, 0.44, 0.54),
  arm: new THREE.BoxGeometry(0.28, 1.08, 0.3),
  leg: new THREE.BoxGeometry(0.34, 1.08, 0.36),
};

const MAT = {
  joint: new THREE.MeshStandardMaterial({ color: 0x171d29, roughness: 0.5, metalness: 0.8 }),
  cyan: new THREE.MeshStandardMaterial({
    color: 0x1ee6c8, emissive: 0x0a6e60, emissiveIntensity: 0.55, roughness: 0.3, metalness: 0.65,
  }),
  crimson: new THREE.MeshStandardMaterial({
    color: 0x6b0f1a, emissive: 0x3b050b, emissiveIntensity: 0.55, roughness: 0.3, metalness: 0.65,
  }),
};

const PANEL_SPECS = [
  { pos: [0, 2.78, 0.32], size: [0.64, 0.54, 0.1] }, // head
  { pos: [0, 1.92, 0.36], size: [0.84, 0.66, 0.1] }, // chest
  { pos: [0, 1.06, 0.34], size: [0.78, 0.56, 0.1] }, // lower body
];
const PANEL_GEO = PANEL_SPECS.map((s) => new THREE.BoxGeometry(...s.size));

/** @type {object[]} */
export const robots = [];
/** Meshes the crosshair ray can hit. */
export const answerHitboxes = [];

function ledFace(text, w, h, font) {
  const map = createLEDTexture(text, w, h, font, '#ff2222');
  const mat = new THREE.MeshBasicMaterial({ map });
  return mat;
}

/**
 * @param {number} k        global robot index in this run
 * @param {{equation: string, answer: number, options: number[]}} problem
 * @param {number} wave
 */
export function spawnRobot(k, problem, wave) {
  const group = new THREE.Group();
  const isCrimson = Math.random() < 0.45;
  const armor = isCrimson ? MAT.crimson : MAT.cyan;
  const ownedMaterials = [];

  const eqMat = ledFace(problem.equation, 512, 130, 74);
  ownedMaterials.push(eqMat);
  const j = MAT.joint;
  const eqBoard = new THREE.Mesh(GEO.eqBoard, [j, j, j, j, eqMat, j]);
  eqBoard.position.set(0, 3.62, 0);
  group.add(eqBoard);

  const part = (geo, mat, x, y, parent = group) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, 0);
    parent.add(m);
    return m;
  };
  part(GEO.head, armor, 0, 2.78);
  part(GEO.torso, armor, 0, 1.82);
  part(GEO.pelvis, MAT.joint, 0, 1.05);

  const limb = (x, y, geo, offsetY) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    part(geo, armor, 0, offsetY, pivot);
    group.add(pivot);
    return pivot;
  };
  const leftArm = limb(-0.74, 2.24, GEO.arm, -0.45);
  const rightArm = limb(0.74, 2.24, GEO.arm, -0.45);
  const leftLeg = limb(-0.28, 0.96, GEO.leg, -0.48);
  const rightLeg = limb(0.28, 0.96, GEO.leg, -0.48);

  const panels = PANEL_SPECS.map((spec, idx) => {
    const value = problem.options[idx];
    const face = ledFace(String(value), 256, 200, 118);
    ownedMaterials.push(face);
    const panel = new THREE.Mesh(PANEL_GEO[idx], [j, j, j, j, face, j]);
    panel.position.set(...spec.pos);
    panel.userData = { robotIndex: k, value };
    group.add(panel);
    answerHitboxes.push(panel);
    return panel;
  });

  // Spawn at a safe distance from the player
  let sx = 0;
  let sz = 0;
  for (let attempt = 0; attempt < 20; attempt++) {
    const angle = Math.random() * Math.PI * 2;
    const dist = 16 + Math.random() * 8;
    sx = clampArena(player.pos.x + Math.cos(angle) * dist, 2);
    sz = clampArena(player.pos.z + Math.sin(angle) * dist, 2);
    if (Math.hypot(sx - player.pos.x, sz - player.pos.z) > 12 && !insidePillar(sx, sz, 0.6)) break;
  }
  group.position.set(sx, 0, sz);
  world.scene.add(group);

  const robot = {
    k,
    group,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    panels,
    problem,
    ownedMaterials,
    speed: 1.65 + Math.min(wave * 0.22, 2.2) + Math.random() * 0.35,
    walkPhase: Math.random() * Math.PI * 2,
    hitShake: 0,
    accentColor: isCrimson ? 0xff2a55 : 0x00ffdd,
  };
  robots.push(robot);
  return robot;
}

export function removeRobot(robot) {
  world.scene.remove(robot.group);
  for (const m of robot.ownedMaterials) {
    m.map?.dispose();
    m.dispose();
  }
  robot.ownedMaterials.length = 0;
  for (let i = answerHitboxes.length - 1; i >= 0; i--) {
    if (answerHitboxes[i].userData.robotIndex === robot.k) answerHitboxes.splice(i, 1);
  }
  const idx = robots.indexOf(robot);
  if (idx >= 0) robots.splice(idx, 1);
}

export function clearRobots() {
  while (robots.length) removeRobot(robots[robots.length - 1]);
}

export function findRobot(k) {
  return robots.find((r) => r.k === k);
}

function clampArena(v, margin = 0) {
  return Math.max(-ARENA_HALF + margin, Math.min(ARENA_HALF - margin, v));
}

function insidePillar(x, z, pad = 0) {
  return world.pillars.some((p) => Math.hypot(x - p.x, z - p.z) < p.radius + pad);
}

const ROBOT_RADIUS = 0.7;
const _toPlayer = new THREE.Vector3();

/**
 * Moves and animates robots. Calls onReachPlayer(robot) when one gets close enough;
 * the callback is responsible for removing it.
 */
export function updateRobots(dt, onReachPlayer) {
  for (let i = robots.length - 1; i >= 0; i--) {
    const r = robots[i];
    const pos = r.group.position;
    _toPlayer.set(player.pos.x - pos.x, 0, player.pos.z - pos.z);
    const dist = _toPlayer.length();

    if (dist <= 2.3) {
      onReachPlayer(r);
      continue;
    }

    _toPlayer.normalize();
    const tx = _toPlayer.x;
    const tz = _toPlayer.z;
    let dirX = tx;
    let dirZ = tz;

    // Steer around pillars: if a pillar is ahead and close, push sideways along the
    // perpendicular (-tz, tx), away from the side the pillar is on.
    for (const p of world.pillars) {
      const px = p.x - pos.x;
      const pz = p.z - pos.z;
      const ahead = px * tx + pz * tz;
      if (ahead <= 0 || ahead > 4 || ahead > dist) continue;
      const side = px * -tz + pz * tx; // signed lateral offset of the pillar
      const clearance = p.radius + ROBOT_RADIUS;
      if (Math.abs(side) < clearance) {
        const push = (1 - Math.abs(side) / clearance) * 1.6;
        const sgn = side >= 0 ? -1 : 1;
        dirX += -tz * sgn * push;
        dirZ += tx * sgn * push;
      }
    }
    const len = Math.hypot(dirX, dirZ) || 1;
    dirX /= len;
    dirZ /= len;

    pos.x += dirX * r.speed * dt;
    pos.z += dirZ * r.speed * dt;

    // Keep robots apart from each other
    for (const other of robots) {
      if (other === r) continue;
      const sepX = pos.x - other.group.position.x;
      const sepZ = pos.z - other.group.position.z;
      const sepDist = Math.hypot(sepX, sepZ);
      if (sepDist < 2.6 && sepDist > 0.01) {
        pos.x += (sepX / sepDist) * dt * 2.2;
        pos.z += (sepZ / sepDist) * dt * 2.2;
      }
    }

    // Hard collision with pillars (never inside one)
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

    // Face the player
    r.group.rotation.y = Math.atan2(player.pos.x - pos.x, player.pos.z - pos.z);

    // Walk cycle
    r.walkPhase += dt * r.speed * 2.8;
    const swing = Math.sin(r.walkPhase) * 0.45;
    r.leftLeg.rotation.x = swing;
    r.rightLeg.rotation.x = -swing;
    r.leftArm.rotation.x = -swing * 0.7;
    r.rightArm.rotation.x = swing * 0.7;
    pos.y = Math.abs(Math.sin(r.walkPhase)) * 0.08;

    // Wrong-answer shake
    if (r.hitShake > 0) {
      r.hitShake = Math.max(0, r.hitShake - dt);
      r.group.rotation.z = Math.sin(r.hitShake * 45) * 0.14;
    } else {
      r.group.rotation.z = 0;
    }
  }
}
