import * as THREE from 'three';

export const MODE_LABELS = { addsub: '加減', mul: '乘法', mixed: '綜合' };

export const ARENA_HALF = 20.5;
export const PLAYER_HEIGHT = 1.75;
export const PLAYER_SPEED = 7.8;
export const MAX_ACTIVE_ROBOTS = 4;

export const STATE = {
  status: 'menu', // 'menu' | 'starting' | 'playing' | 'paused' | 'gameover'
  mode: 'mixed',
  wave: 1, // wave currently being spawned/played (display)
  robotsToSpawn: 0,
  spawnTimer: 0,
  nextWaveTimer: -1, // game-time seconds until the next wave starts; -1 = none pending
  gameTimeMs: 0, // game time (excludes pauses); used for event timestamps
  lastShotMs: -Infinity,
  nextRobotIndex: 0,
  run: null, // replay.js run state (score, hp, combo, ...)
  events: [], // event log sent to the server
  session: null, // { sessionId, seed, guest, nickname, classCode, classLabel }
  isTouchDevice: 'ontouchstart' in window || navigator.maxTouchPoints > 0,
  showTouchControls: false,
};

export const player = {
  pos: new THREE.Vector3(0, PLAYER_HEIGHT, 13),
  yaw: 0,
  pitch: 0,
  bobTime: 0,
};

export const input = {
  keys: {},
  joy: { x: 0, y: 0 },
  pointerLocked: false,
};

export const $ = (id) => document.getElementById(id);
