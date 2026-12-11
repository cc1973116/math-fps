// Loaded only by `npm run dev` (never in the production build).
import * as THREE from 'three';
import { STATE, player } from '../core/state.js';
import { robots } from '../entities/robots.js';
import { fireWeapon } from '../game/game.js';
import { world } from '../render/world.js';
import { fxCount } from '../render/fx.js';

const _p = new THREE.Vector3();

/** Points the camera at the answer panel of robot `r` that shows `value`. */
function aimAt(r, value) {
  const panel = r.model.carriers.find((c) => c.value === value).hitbox;
  r.group.updateMatrixWorld(true);
  panel.getWorldPosition(_p);
  const cam = world.camera.position;
  const dx = _p.x - cam.x;
  const dy = _p.y - cam.y;
  const dz = _p.z - cam.z;
  player.yaw = Math.atan2(-dx, -dz);
  player.pitch = Math.atan2(dy, Math.hypot(dx, dz));
}

export function installDevHooks() {
  window.__mathfps = {
    STATE,
    player,
    robots,
    fxCount,
    camPos: () => world.camera.position.toArray(),
    rush: () => robots.forEach((r) => (r.speed = 40)),
    geometries: () => world.renderer.info.memory.geometries,
    textures: () => world.renderer.info.memory.textures,
    /** Aim at the first robot's correct (or a wrong) answer and fire on the next frame. */
    shoot(correct = true) {
      const r = robots.find((x) => x.targetable);
      if (!r) return false;
      const value = correct ? r.problem.answer : r.problem.options.find((o) => o !== r.problem.answer);
      aimAt(r, value);
      return new Promise((resolve) =>
        requestAnimationFrame(() => {
          fireWeapon();
          resolve(true);
        }),
      );
    },
  };
}
