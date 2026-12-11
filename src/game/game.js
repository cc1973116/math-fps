import * as THREE from 'three';
import { STATE, player, input, ARENA_HALF, PLAYER_HEIGHT, PLAYER_SPEED, MAX_ACTIVE_ROBOTS, $ } from '../core/state.js';
import { world } from '../render/world.js';
import { spawnSparks, spawnLaserBeam, updateFX, clearFX } from '../render/fx.js';
import {
  answerHitboxes, spawnRobot, clearRobots, findRobot, updateRobots, activeRobotCount, defeatRobot, hitRobot,
  celebrateRobot,
} from '../entities/robots.js';
import { sound } from '../audio/SoundEngine.js';
import { updateHUD, showFeedback, showHint, flashScreen, show, hide, updateTouchControlsVisibility } from '../ui/hud.js';
import { createRun, applyEvent, getProblem } from '@game/replay.js';
import { RULES, robotsInWave } from '@game/rules.js';
import { MISTAKES } from '@game/problems.js';

const raycaster = new THREE.Raycaster();
const centerNDC = new THREE.Vector2(0, 0);

/** Set by main.js: called once when a run ends (HP reaches 0). */
let onGameOver = () => {};
export function setGameOverHandler(fn) {
  onGameOver = fn;
}

// ---------------------------------------------------------------------------
// Pointer lock helpers
// ---------------------------------------------------------------------------
export function requestPointerLockSafe() {
  try {
    const res = $('game-canvas').requestPointerLock?.();
    if (res && typeof res.catch === 'function') res.catch(() => {});
  } catch {
    /* ignore */
  }
}

export function exitPointerLockSafe() {
  try {
    if (document.pointerLockElement) document.exitPointerLock();
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Run lifecycle
// ---------------------------------------------------------------------------

/**
 * Starts a new run.
 * @param {{seed: number, sessionId: string | null, guest: boolean, nickname: string,
 *          classCode: string | null, classLabel: string | null}} session
 */
export function startGame(session) {
  sound.init();
  clearRobots();
  clearFX();

  STATE.session = session;
  STATE.run = createRun(session.seed, STATE.mode);
  STATE.events = [];
  STATE.gameTimeMs = 0;
  STATE.lastShotMs = -Infinity;
  STATE.nextRobotIndex = 0;
  STATE.nextWaveTimer = -1;
  STATE.status = 'playing';

  player.pos.set(0, PLAYER_HEIGHT, 13);
  player.yaw = 0;
  player.pitch = 0;

  ['start-overlay', 'pause-overlay', 'gameover-overlay'].forEach(hide);
  show('hud');
  show('crosshair');

  STATE.showTouchControls = STATE.isTouchDevice;
  updateTouchControlsVisibility();

  startWave(1);
  if (!STATE.isTouchDevice) requestPointerLockSafe();
}

function startWave(waveNum) {
  STATE.wave = waveNum;
  STATE.robotsToSpawn = robotsInWave(waveNum);
  STATE.spawnTimer = RULES.FIRST_SPAWN_DELAY_MS / 1000;
  STATE.nextWaveTimer = -1;
  showFeedback(`WAVE ${waveNum} 開始！`, 'text-cyan-300');
  updateHUD();
}

export function pauseGame() {
  if (STATE.status !== 'playing') return;
  STATE.status = 'paused';
  exitPointerLockSafe();
  $('pause-wave').textContent = STATE.wave;
  $('pause-score').textContent = STATE.run.score;
  show('pause-overlay');
  updateTouchControlsVisibility();
}

export function resumeGame() {
  if (STATE.status !== 'paused') return;
  STATE.status = 'playing';
  hide('pause-overlay');
  updateTouchControlsVisibility();
  if (!STATE.isTouchDevice) requestPointerLockSafe();
}

export function backToMenu() {
  STATE.status = 'menu';
  clearRobots();
  clearFX();
  ['pause-overlay', 'hud', 'crosshair', 'mobile-controls', 'gameover-overlay'].forEach(hide);
  show('start-overlay');
}

function gameOver() {
  STATE.status = 'gameover';
  exitPointerLockSafe();
  ['hud', 'crosshair', 'mobile-controls'].forEach(hide);
  onGameOver({ run: STATE.run, events: STATE.events.slice(), session: STATE.session });
}

/** Records an event, applies it to the run, and returns the result. */
function commit(ev) {
  const res = applyEvent(STATE.run, ev);
  if (!res.ok) {
    // Should never happen in a fair game; the server would reject this run.
    console.warn('event rejected locally', res.reason, ev);
    return res;
  }
  STATE.events.push(ev);
  if (res.waveCleared) {
    sound.playWaveClear();
    showFeedback(`WAVE ${STATE.wave} 過關！護盾回復`, 'text-amber-300');
    if (res.levelChange > 0) showHint('答得真好！下一波題目會難一點 ▲');
    else if (res.levelChange < 0) showHint('下一波題目簡單一點，慢慢來 ▼');
    STATE.nextWaveTimer = RULES.NEXT_WAVE_DELAY_MS / 1000;
  }
  updateHUD();
  if (res.gameOver) gameOver();
  return res;
}

const eventTime = () => Math.round(STATE.gameTimeMs);

// ---------------------------------------------------------------------------
// Shooting
// ---------------------------------------------------------------------------
export function fireWeapon() {
  if (STATE.status !== 'playing') return;
  if (STATE.gameTimeMs - STATE.lastShotMs < RULES.FIRE_COOLDOWN_MS) return;
  STATE.lastShotMs = STATE.gameTimeMs;

  sound.playLaser();
  gunRecoil = 1.0;
  world.muzzleFlash.material.opacity = 0.95;

  const ch = $('crosshair');
  ch.classList.add('recoil');
  setTimeout(() => ch.classList.remove('recoil'), 90);

  raycaster.setFromCamera(centerNDC, world.camera);
  const hit = raycaster.intersectObjects(answerHitboxes, false)[0];
  const robot = hit && findRobot(hit.object.userData.robotIndex);

  if (!robot) {
    const far = raycaster.ray.origin.clone().add(raycaster.ray.direction.clone().multiplyScalar(45));
    spawnLaserBeam(far, 0x00e5ff);
    return;
  }

  const value = hit.object.userData.value;
  const res = commit({ k: robot.k, v: value, t: eventTime() });
  if (!res.ok) return;

  if (res.kind === 'correct') {
    spawnLaserBeam(hit.point, 0x00ffaa);
    sound.playCorrect();
    spawnSparks(hit.point, 0x00ffaa);
    defeatRobot(robot);
    const eqClean = robot.problem.equation.replace('?', robot.problem.answer);
    showFeedback(`太棒了！${eqClean}  +${res.gained}`, 'text-emerald-300');
    flashScreen('rgba(0, 255, 170, 0.16)');
  } else {
    spawnLaserBeam(hit.point, 0xff2a55);
    spawnSparks(hit.point, 0xff2a55);
    sound.playWrong();
    hitRobot(robot, value);
    showFeedback(`差一點！${value} 不是正確答案`, 'text-rose-400');
    if (res.mistake) showHint(MISTAKES[res.mistake].hint);
    flashScreen('rgba(255, 30, 66, 0.28)');
  }
  updateHUD();
}

function robotReachedPlayer(robot) {
  if (STATE.status !== 'playing') return; // run already ended this frame
  celebrateRobot(robot);
  sound.playDamage();
  showFeedback(`小心！機器人撞到護盾了 -${RULES.COLLIDE_DAMAGE}`, 'text-rose-400');
  flashScreen('rgba(255, 20, 50, 0.45)');
  commit({ k: robot.k, c: 1, t: eventTime() });
}

// ---------------------------------------------------------------------------
// Per-frame updates
// ---------------------------------------------------------------------------
let gunRecoil = 0;

function updatePlayer(dt) {
  const { keys, joy } = input;
  let moveForward = 0;
  let moveRight = 0;
  if (keys.KeyW || keys.ArrowUp) moveForward += 1;
  if (keys.KeyS || keys.ArrowDown) moveForward -= 1;
  if (keys.KeyD || keys.ArrowRight) moveRight += 1;
  if (keys.KeyA || keys.ArrowLeft) moveRight -= 1;
  moveForward -= joy.y;
  moveRight += joy.x;

  const mag = Math.hypot(moveForward, moveRight);
  if (mag > 0.05) {
    const normF = moveForward / Math.max(1, mag);
    const normR = moveRight / Math.max(1, mag);
    const sinY = Math.sin(player.yaw);
    const cosY = Math.cos(player.yaw);
    const dx = (-sinY * normF + cosY * normR) * PLAYER_SPEED * dt;
    const dz = (-cosY * normF - sinY * normR) * PLAYER_SPEED * dt;

    let nextX = Math.max(-ARENA_HALF, Math.min(ARENA_HALF, player.pos.x + dx));
    let nextZ = Math.max(-ARENA_HALF, Math.min(ARENA_HALF, player.pos.z + dz));
    for (const p of world.pillars) {
      const px = nextX - p.x;
      const pz = nextZ - p.z;
      const dist = Math.hypot(px, pz);
      if (dist < p.radius && dist > 0.001) {
        nextX = p.x + (px / dist) * p.radius;
        nextZ = p.z + (pz / dist) * p.radius;
      }
    }
    player.pos.x = nextX;
    player.pos.z = nextZ;
    player.bobTime += dt * 9.5;
  }

  const { camera, gunGroup, muzzleFlash } = world;
  const bobY = mag > 0.05 ? Math.sin(player.bobTime) * 0.05 : 0;
  camera.position.set(player.pos.x, player.pos.y + bobY, player.pos.z);
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch;

  gunRecoil = Math.max(0, gunRecoil - dt * 6.5);
  const moving = mag > 0.05;
  const swayX = Math.cos(player.bobTime * 0.5) * (moving ? 0.012 : 0.002);
  const swayY = Math.abs(Math.sin(player.bobTime * 0.5)) * (moving ? 0.012 : 0.002);
  gunGroup.position.set(0.32 + swayX, -0.29 - swayY + gunRecoil * 0.025, -0.58 + gunRecoil * 0.11);
  gunGroup.rotation.x = gunRecoil * 0.18;
  if (muzzleFlash.material.opacity > 0) {
    muzzleFlash.material.opacity = Math.max(0, muzzleFlash.material.opacity - dt * 14);
  }

  raycaster.setFromCamera(centerNDC, camera);
  $('crosshair').classList.toggle('target-locked', raycaster.intersectObjects(answerHitboxes, false).length > 0);
}

function updateWaves(dt) {
  if (STATE.nextWaveTimer >= 0) {
    STATE.nextWaveTimer -= dt;
    if (STATE.nextWaveTimer < 0) startWave(STATE.run.wave);
    return;
  }
  if (STATE.robotsToSpawn > 0 && activeRobotCount() < MAX_ACTIVE_ROBOTS) {
    STATE.spawnTimer -= dt;
    if (STATE.spawnTimer <= 0) {
      const k = STATE.nextRobotIndex++;
      spawnRobot(k, getProblem(STATE.run, k), STATE.wave);
      STATE.robotsToSpawn--;
      STATE.spawnTimer = Math.max(1.8, 3.6 - STATE.wave * 0.25);
      updateHUD();
    }
  }
}

export function animate() {
  requestAnimationFrame(animate);
  world.timer.update();
  const dt = Math.min(world.timer.getDelta(), 0.05);

  if (STATE.status === 'playing') {
    STATE.gameTimeMs += dt * 1000;
    updatePlayer(dt);
    updateWaves(dt);
    updateRobots(dt, robotReachedPlayer);
    updateFX(dt);
  } else if (STATE.status === 'paused') {
    // Frozen: keep the current view (the original orbited the camera here by mistake).
  } else {
    const t = world.timer.getElapsed() * 0.22;
    world.camera.position.set(Math.sin(t) * 14, 3.6, Math.cos(t) * 14);
    world.camera.lookAt(0, 2.2, 0);
    updateFX(dt);
  }

  world.renderer.render(world.scene, world.camera);
}
