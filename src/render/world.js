import * as THREE from 'three';
import { ARENA_HALF } from '../core/state.js';
import { createSciFiFloorTexture, createSciFiWallTexture } from './textures.js';

// Three.js r155+ uses physically based light units. The original game was tuned for
// the legacy units (r128), so intensities are scaled by π and point lights keep decay 1.
const LEGACY = Math.PI;

export const world = {
  scene: null,
  camera: null,
  renderer: null,
  timer: null,
  gunGroup: null,
  muzzleFlash: null,
  ambientMotes: null,
  /** @type {{x: number, z: number, radius: number}[]} */
  pillars: [],
};

export function initWorld(canvas) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050a14);
  scene.fog = new THREE.FogExp2(0x050a14, 0.022);

  const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 120);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);

  scene.add(new THREE.AmbientLight(0x88bbff, 0.75 * LEGACY));

  const dirLight = new THREE.DirectionalLight(0xdff6ff, 0.95 * LEGACY);
  dirLight.position.set(10, 18, 12);
  scene.add(dirLight);

  const lightColors = [0x00e5ff, 0x00ffaa, 0x0088ff, 0x00e5ff];
  const lightCoords = [[-12, 8.5, -12], [12, 8.5, -12], [-12, 8.5, 12], [12, 8.5, 12]];
  lightCoords.forEach((pos, idx) => {
    const pl = new THREE.PointLight(lightColors[idx], 1.1 * LEGACY, 32, 1);
    pl.position.set(...pos);
    scene.add(pl);
  });

  Object.assign(world, { scene, camera, renderer, timer: new THREE.Timer() });
  world.timer.connect(document); // pauses delta while the tab is hidden

  buildArena();
  buildFirstPersonGun();
  buildAmbientMotes();

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

function buildArena() {
  const { scene } = world;
  const size = ARENA_HALF * 2 + 2;
  const wallHeight = 10;

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshStandardMaterial({ map: createSciFiFloorTexture(), roughness: 0.35, metalness: 0.65 }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const centerRing = new THREE.Mesh(
    new THREE.RingGeometry(5.5, 5.8, 48),
    new THREE.MeshBasicMaterial({ color: 0x00d2ff, side: THREE.DoubleSide, transparent: true, opacity: 0.45 }),
  );
  centerRing.rotation.x = -Math.PI / 2;
  centerRing.position.y = 0.02;
  scene.add(centerRing);

  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshStandardMaterial({ color: 0x0a1220, roughness: 0.7, metalness: 0.5 }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = wallHeight;
  scene.add(ceiling);

  const barGeo = new THREE.BoxGeometry(size - 6, 0.2, 0.55);
  const barMat = new THREE.MeshBasicMaterial({ color: 0x56ffe0 });
  for (let z = -14; z <= 14; z += 7) {
    const bar = new THREE.Mesh(barGeo, barMat);
    bar.position.set(0, wallHeight - 0.15, z);
    scene.add(bar);
  }

  const wallMat = new THREE.MeshStandardMaterial({ map: createSciFiWallTexture(), roughness: 0.5, metalness: 0.6 });
  const wallGeo = new THREE.PlaneGeometry(size, wallHeight);
  [
    { pos: [0, wallHeight / 2, -size / 2], rotY: 0 },
    { pos: [0, wallHeight / 2, size / 2], rotY: Math.PI },
    { pos: [-size / 2, wallHeight / 2, 0], rotY: Math.PI / 2 },
    { pos: [size / 2, wallHeight / 2, 0], rotY: -Math.PI / 2 },
  ].forEach((cfg) => {
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.position.set(...cfg.pos);
    wall.rotation.y = cfg.rotY;
    scene.add(wall);
  });

  world.pillars = [];
  const pillarGeo = new THREE.BoxGeometry(2.2, wallHeight, 2.2);
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x162438, roughness: 0.4, metalness: 0.75 });
  const trimGeo = new THREE.BoxGeometry(2.32, 0.22, 2.32);
  const trimMat = new THREE.MeshBasicMaterial({ color: 0x00d2ff });

  [[-11, -10], [11, -10], [-11, 10], [11, 10]].forEach(([px, pz]) => {
    const p = new THREE.Mesh(pillarGeo, pillarMat);
    p.position.set(px, wallHeight / 2, pz);
    scene.add(p);
    for (const y of [2.4, 7.6]) {
      const trim = new THREE.Mesh(trimGeo, trimMat);
      trim.position.set(px, y, pz);
      scene.add(trim);
    }
    world.pillars.push({ x: px, z: pz, radius: 1.8 });
  });
}

function buildFirstPersonGun() {
  const gunGroup = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1a2433, roughness: 0.35, metalness: 0.85 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x00ffdd });
  const redAccentMat = new THREE.MeshBasicMaterial({ color: 0xff2a55 });

  gunGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.56), bodyMat));

  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.032, 0.36), glowMat);
  strip.position.set(0, 0.02, -0.04);
  gunGroup.add(strip);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.24, 12), bodyMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.02, -0.35);
  gunGroup.add(barrel);

  const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 0.14), bodyMat);
  sightBase.position.set(0, 0.095, -0.02);
  gunGroup.add(sightBase);

  const sightRing = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.007, 10, 24), bodyMat);
  sightRing.position.set(0, 0.16, -0.02);
  gunGroup.add(sightRing);

  const redDot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 8), redAccentMat);
  redDot.position.set(0, 0.16, -0.02);
  gunGroup.add(redDot);

  const muzzleFlash = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0x66ffff, transparent: true, opacity: 0 }),
  );
  muzzleFlash.position.set(0, 0.02, -0.49);
  gunGroup.add(muzzleFlash);

  gunGroup.position.set(0.32, -0.29, -0.58);
  world.camera.add(gunGroup);
  Object.assign(world, { gunGroup, muzzleFlash });
}

function buildAmbientMotes() {
  const count = 110;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 40;
    positions[i * 3 + 1] = Math.random() * 8 + 0.5;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 40;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0x00e5ff, size: 0.12, transparent: true, opacity: 0.55 });
  world.ambientMotes = new THREE.Points(geo, mat);
  world.scene.add(world.ambientMotes);
}
