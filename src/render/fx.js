import * as THREE from 'three';
import { world } from './world.js';

// Geometries are shared and never disposed; each effect owns only its material
// (needed for per-object fading), which is disposed when the effect ends.
const GEO = {
  shard: new THREE.OctahedronGeometry(1),
  cube: new THREE.BoxGeometry(1, 1, 1),
  ring: new THREE.RingGeometry(0.3, 0.52, 28),
  beam: new THREE.CylinderGeometry(0.018, 0.018, 1, 6).rotateX(Math.PI / 2), // unit length along Z
  column: new THREE.CylinderGeometry(0.7, 0.7, 1, 20, 1, true).translate(0, 0.5, 0), // unit height, base at y=0
};

const particles = [];
const shockwaves = [];
const beams = [];
const columns = [];

function add(list, mesh, extra) {
  world.scene.add(mesh);
  list.push({ mesh, ...extra });
}

function release(entry) {
  world.scene.remove(entry.mesh);
  entry.mesh.material.dispose();
}

function fadeMaterial(color, opacity = 1) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity });
}

export function spawnExplosion(position, colorHex) {
  for (let i = 0; i < 22; i++) {
    const isShard = i % 2 === 0;
    const mesh = new THREE.Mesh(isShard ? GEO.shard : GEO.cube, fadeMaterial(i % 3 === 0 ? 0xffdd44 : colorHex));
    mesh.scale.setScalar(isShard ? 0.14 + Math.random() * 0.14 : 0.18);
    mesh.position.copy(position);
    mesh.position.y += (Math.random() - 0.3) * 1.4;
    const vel = new THREE.Vector3((Math.random() - 0.5) * 9, Math.random() * 6 + 2, (Math.random() - 0.5) * 9);
    add(particles, mesh, { vel, life: 0.75 + Math.random() * 0.35, maxLife: 1.1 });
  }

  const ringMat = fadeMaterial(colorHex, 0.9);
  ringMat.side = THREE.DoubleSide;
  const ring = new THREE.Mesh(GEO.ring, ringMat);
  ring.position.copy(position);
  ring.position.y = 1.6;
  ring.lookAt(world.camera.position);
  add(shockwaves, ring, { life: 0.45, maxLife: 0.45 });
}

export function spawnSparks(position, colorHex) {
  for (let i = 0; i < 8; i++) {
    const mesh = new THREE.Mesh(GEO.cube, fadeMaterial(colorHex));
    mesh.scale.setScalar(0.08);
    mesh.position.copy(position);
    const vel = new THREE.Vector3((Math.random() - 0.5) * 5, Math.random() * 3 + 1, (Math.random() - 0.5) * 5);
    add(particles, mesh, { vel, life: 0.35, maxLife: 0.35 });
  }
}

const _start = new THREE.Vector3();
export function spawnLaserBeam(targetPoint, colorHex = 0x00ffff) {
  world.muzzleFlash.getWorldPosition(_start);
  const beam = new THREE.Mesh(GEO.beam, fadeMaterial(colorHex, 0.9));
  beam.scale.z = _start.distanceTo(targetPoint);
  beam.position.copy(_start).lerp(targetPoint, 0.5);
  beam.lookAt(targetPoint);
  add(beams, beam, { life: 0.09, maxLife: 0.09 });
}

/** Teleport beam: a glowing column at a robot's feet (spawn / leave). */
export function spawnColumn(position, colorHex) {
  const mat = fadeMaterial(colorHex, 0.55);
  mat.side = THREE.DoubleSide;
  mat.blending = THREE.AdditiveBlending;
  mat.depthWrite = false;
  const col = new THREE.Mesh(GEO.column, mat);
  col.position.set(position.x, 0, position.z);
  col.scale.set(1, 6, 1);
  add(columns, col, { life: 0.9, maxLife: 0.9 });

  const ringMat = fadeMaterial(colorHex, 0.9);
  ringMat.side = THREE.DoubleSide;
  const ring = new THREE.Mesh(GEO.ring, ringMat);
  ring.position.set(position.x, 0.05, position.z);
  ring.rotation.x = -Math.PI / 2;
  add(shockwaves, ring, { life: 0.5, maxLife: 0.5 });
}

function tick(list, dt, step) {
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    e.life -= dt;
    if (e.life <= 0) {
      release(e);
      list.splice(i, 1);
      continue;
    }
    step(e);
  }
}

export function updateFX(dt) {
  tick(particles, dt, (p) => {
    p.vel.y -= 13 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += dt * 7;
    p.mesh.rotation.y += dt * 5;
    p.mesh.material.opacity = p.life / p.maxLife;
  });
  tick(shockwaves, dt, (s) => {
    const scale = 1 + (1 - s.life / s.maxLife) * 6.5;
    s.mesh.scale.set(scale, scale, 1);
    s.mesh.material.opacity = (s.life / s.maxLife) * 0.85;
  });
  tick(beams, dt, (b) => {
    b.mesh.material.opacity = b.life / b.maxLife;
  });
  tick(columns, dt, (c) => {
    const k = c.life / c.maxLife;
    c.mesh.material.opacity = 0.55 * k;
    c.mesh.scale.x = c.mesh.scale.z = 0.4 + 0.6 * k;
  });
  if (world.ambientMotes) world.ambientMotes.rotation.y += dt * 0.04;
}

export function clearFX() {
  for (const list of [particles, shockwaves, beams, columns]) {
    list.forEach(release);
    list.length = 0;
  }
}

/** For tests / debugging: number of live effect meshes. */
export function fxCount() {
  return particles.length + shockwaves.length + beams.length + columns.length;
}
