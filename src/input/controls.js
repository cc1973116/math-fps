import { STATE, player, input, $ } from '../core/state.js';
import { fireWeapon, pauseGame, requestPointerLockSafe } from '../game/game.js';

const clampPitch = (p, lim) => Math.max(-lim, Math.min(lim, p));

export function setupGameControls() {
  const canvas = $('game-canvas');
  let mouseDragging = false;
  let lastMouseX = 0;
  let lastMouseY = 0;

  window.addEventListener('keydown', (e) => {
    // Don't steal keys while typing a nickname / class code
    if (e.target instanceof HTMLInputElement) return;
    input.keys[e.code] = true;
    if (e.code === 'Space' && STATE.status === 'playing') {
      e.preventDefault();
      fireWeapon();
    }
    if (e.code === 'Escape' && STATE.status === 'playing') pauseGame();
  });
  window.addEventListener('keyup', (e) => {
    input.keys[e.code] = false;
  });
  window.addEventListener('blur', () => {
    input.keys = {};
  });

  document.addEventListener('pointerlockchange', () => {
    input.pointerLocked = document.pointerLockElement === canvas;
    // Browsers release pointer lock on ESC without a keydown event: treat it as pause.
    if (!input.pointerLocked && STATE.status === 'playing' && !STATE.isTouchDevice) pauseGame();
  });

  canvas.addEventListener('mousedown', (e) => {
    if (STATE.status !== 'playing' || e.button !== 0) return;
    if (!input.pointerLocked && !STATE.isTouchDevice) requestPointerLockSafe();
    mouseDragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    fireWeapon();
  });
  window.addEventListener('mouseup', () => {
    mouseDragging = false;
  });
  window.addEventListener('mousemove', (e) => {
    if (STATE.status !== 'playing') return;
    if (input.pointerLocked) {
      player.yaw -= e.movementX * 0.0024;
      player.pitch = clampPitch(player.pitch - e.movementY * 0.0024, 1.05);
    } else if (mouseDragging) {
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      player.yaw -= dx * 0.0045;
      player.pitch = clampPitch(player.pitch - dy * 0.0045, 1.05);
    }
  });

  setupJoystick();
  setupTouchLook(canvas);

  const fireBtn = $('mobile-fire-btn');
  fireBtn.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      fireWeapon();
    },
    { passive: false },
  );
  fireBtn.addEventListener('click', (e) => {
    e.preventDefault();
    if (!STATE.isTouchDevice) fireWeapon();
  });
}

function setupJoystick() {
  const zone = $('joystick-zone');
  const knob = $('joystick-knob');
  const maxRadius = 42;
  let touchId = null;
  let cx = 0;
  let cy = 0;

  const update = (x, y) => {
    let dx = x - cx;
    let dy = y - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    input.joy.x = dx / maxRadius;
    input.joy.y = dy / maxRadius;
  };

  zone.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      const t = e.changedTouches[0];
      touchId = t.identifier;
      const rect = zone.getBoundingClientRect();
      cx = rect.left + rect.width / 2;
      cy = rect.top + rect.height / 2;
      update(t.clientX, t.clientY);
    },
    { passive: false },
  );
  zone.addEventListener(
    'touchmove',
    (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) if (t.identifier === touchId) update(t.clientX, t.clientY);
    },
    { passive: false },
  );
  const reset = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier !== touchId) continue;
      touchId = null;
      input.joy.x = 0;
      input.joy.y = 0;
      knob.style.transform = 'translate(0px, 0px)';
    }
  };
  zone.addEventListener('touchend', reset);
  zone.addEventListener('touchcancel', reset);
}

function setupTouchLook(canvas) {
  let lookId = null;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener(
    'touchstart',
    (e) => {
      if (STATE.status !== 'playing') return;
      for (const t of e.changedTouches) {
        if (lookId === null) {
          lookId = t.identifier;
          lastX = t.clientX;
          lastY = t.clientY;
        }
      }
    },
    { passive: false },
  );
  canvas.addEventListener(
    'touchmove',
    (e) => {
      if (STATE.status !== 'playing') return;
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier !== lookId) continue;
        player.yaw -= (t.clientX - lastX) * 0.0055;
        player.pitch = clampPitch(player.pitch - (t.clientY - lastY) * 0.0055, 1.0);
        lastX = t.clientX;
        lastY = t.clientY;
      }
    },
    { passive: false },
  );
  const end = (e) => {
    for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null;
  };
  canvas.addEventListener('touchend', end);
  canvas.addEventListener('touchcancel', end);
}
