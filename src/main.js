import './styles.css';
import { STATE, $ } from './core/state.js';
import { initWorld } from './render/world.js';
import { initHPBar, updateTouchControlsVisibility } from './ui/hud.js';
import { animate, pauseGame, resumeGame, backToMenu, setGameOverHandler } from './game/game.js';
import { setupGameControls } from './input/controls.js';
import { setupStartScreen, requestStart } from './ui/startScreen.js';
import { setupLeaderboard } from './ui/leaderboard.js';
import { handleGameOver } from './ui/gameOver.js';
import { sound } from './audio/SoundEngine.js';
import { refreshNumberAtlasWhenFontsLoad } from './entities/robot/numberAtlas.js';

function setupMenus() {
  const MODE_IDLE =
    'mode-btn rounded-xl py-2.5 px-2 text-xs sm:text-sm font-bold border border-cyan-500/40 bg-slate-900/70 text-cyan-200 hover:border-cyan-300 transition';
  const MODE_ACTIVE =
    'mode-btn active rounded-xl py-2.5 px-2 text-xs sm:text-sm font-bold border-2 border-cyan-300 bg-cyan-500/25 text-white shadow-lg transition';
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach((b) => (b.className = MODE_IDLE));
      btn.className = MODE_ACTIVE;
      STATE.mode = btn.dataset.mode;
    });
  });

  $('btn-play-again').addEventListener('click', requestStart);
  $('btn-restart-from-pause').addEventListener('click', requestStart);
  $('btn-pause').addEventListener('click', pauseGame);
  $('btn-resume').addEventListener('click', resumeGame);
  $('btn-back-home').addEventListener('click', backToMenu);

  $('btn-mute').addEventListener('click', () => {
    sound.muted = !sound.muted;
    $('icon-sound-on').classList.toggle('hidden', sound.muted);
    $('icon-sound-off').classList.toggle('hidden', !sound.muted);
  });

  $('btn-toggle-touch').addEventListener('click', () => {
    STATE.showTouchControls = !STATE.showTouchControls;
    updateTouchControlsVisibility();
  });
}

initHPBar();
initWorld($('game-canvas'));
refreshNumberAtlasWhenFontsLoad();
setupGameControls();
setupMenus();
setupStartScreen();
setupLeaderboard();
setGameOverHandler(handleGameOver);
animate();

// Dev-only hooks for manual testing and automated browser checks.
if (import.meta.env.DEV) {
  import('./dev/devHooks.js').then((m) => m.installDevHooks());
}
