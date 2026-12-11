// Game rules shared by the browser and the server. Changing a value here changes
// both the game and the leaderboard validation, so they can never drift apart.

export const MODES = ['addsub', 'mul', 'mixed'];

/**
 * Bump whenever a change here or in problems.js/replay.js would make the server replay
 * a run differently. start-session refuses an older page and asks the player to reload.
 *   1 = P0–P2, 2 = P3 (common-mistake options, adaptive difficulty)
 */
export const RULES_VERSION = 2;

export const RULES = Object.freeze({
  MAX_HP: 100,
  POINTS_PER_CORRECT: 100,
  MAX_COMBO: 8,
  WRONG_DAMAGE: 8,
  COLLIDE_DAMAGE: 20,
  WAVE_CLEAR_HEAL: 15,

  /** Minimum time between two shots (the client enforces it as weapon cooldown). */
  FIRE_COOLDOWN_MS: 250,
  /** Server tolerance for the cooldown (rounding of event timestamps). */
  MIN_HIT_INTERVAL_MS: 240,

  /** Pause after a wave is cleared before the next wave begins (game time). */
  NEXT_WAVE_DELAY_MS: 1400,
  /** Delay before the first robot of a wave spawns. */
  FIRST_SPAWN_DELAY_MS: 600,
  /** Server tolerance: no event on a new wave's robots earlier than this after the clear. */
  MIN_WAVE_GAP_MS: 1900,

  /** Limits for a submitted run. */
  MAX_EVENTS: 4000,
  CLOCK_TOLERANCE_MS: 5000,
  SESSION_TTL_MS: 2 * 60 * 60 * 1000,
});

/** Number of robots in wave w (wave 1 → 3 robots, wave 2 → 4, ...). */
export function robotsInWave(wave) {
  return 2 + wave;
}

/** Global index of the first robot of wave w (0-based). */
export function waveStartIndex(wave) {
  const n = wave - 1;
  return 2 * n + (n * (n + 1)) / 2;
}

/** Which wave robot k (0-based global spawn index) belongs to. */
export function waveOf(k) {
  let w = 1;
  while (waveStartIndex(w + 1) <= k) w++;
  return w;
}
