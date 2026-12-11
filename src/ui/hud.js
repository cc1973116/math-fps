import { STATE, MODE_LABELS, $ } from '../core/state.js';
import { activeRobotCount } from '../entities/robots.js';

export function initHPBar() {
  const container = $('hp-bar-container');
  container.innerHTML = '';
  for (let i = 0; i < 10; i++) {
    const seg = document.createElement('div');
    seg.className = 'hp-segment flex-1 rounded-sm bg-cyan-400';
    container.appendChild(seg);
  }
}

export function updateHUD() {
  const run = STATE.run;
  if (!run) return;
  $('score-text').textContent = run.score;
  $('wave-text').textContent = `WAVE ${STATE.wave}`;
  $('robots-left').textContent = activeRobotCount() + STATE.robotsToSpawn;
  $('combo-text').textContent = `COMBO x${run.combo}`;
  $('mode-badge').textContent = MODE_LABELS[STATE.mode];
  $('hp-text').textContent = `${Math.ceil(run.hp)}%`;

  const activeSegs = Math.ceil(run.hp / 10);
  const color = run.hp <= 30 ? 'bg-rose-500' : run.hp <= 60 ? 'bg-amber-400' : 'bg-cyan-400';
  const segs = $('hp-bar-container').children;
  for (let i = 0; i < segs.length; i++) {
    const on = i < activeSegs;
    segs[i].style.opacity = on ? '1' : '0.18';
    segs[i].className = `hp-segment flex-1 rounded-sm ${on ? color : 'bg-slate-500'}`;
  }
}

export function showFeedback(text, colorClass = 'text-cyan-300') {
  const el = document.createElement('div');
  el.className = `feedback-pop absolute left-1/2 top-0 whitespace-nowrap px-4 py-1.5 rounded-full bg-slate-950/80 border border-cyan-500/40 font-black text-sm sm:text-base tracking-wide shadow-lg ${colorClass}`;
  el.textContent = text;
  $('feedback-container').appendChild(el);
  setTimeout(() => el.remove(), 1200);
}

/** A short teaching hint under the feedback line (replaces any hint still showing). */
export function showHint(text) {
  const box = $('feedback-container');
  box.querySelectorAll('.hint-pop').forEach((n) => n.remove());
  const el = document.createElement('div');
  el.className =
    'hint-pop absolute left-1/2 top-12 w-max max-w-[90vw] px-3 py-1 rounded-lg bg-amber-950/85 border border-amber-400/50 text-amber-200 text-xs sm:text-sm font-bold text-center';
  el.textContent = `💡 ${text}`;
  box.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

export function flashScreen(rgbaColor) {
  const flash = $('screen-flash');
  flash.style.background = `radial-gradient(circle, transparent 40%, ${rgbaColor} 100%)`;
  flash.style.opacity = '1';
  setTimeout(() => {
    flash.style.opacity = '0';
  }, 140);
}

export function show(id) {
  $(id).classList.remove('hidden');
}
export function hide(id) {
  $(id).classList.add('hidden');
}

export function updateTouchControlsVisibility() {
  $('mobile-controls').classList.toggle('hidden', !(STATE.status === 'playing' && STATE.showTouchControls));
}
