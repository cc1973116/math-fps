import { createRun, applyEvent, getProblem } from '../supabase/functions/_shared/game/replay.js';
import { RULES, robotsInWave, waveStartIndex } from '../supabase/functions/_shared/game/rules.js';

/**
 * Plays a run the way a real client would (respecting cooldowns and wave gaps).
 * plan(k, wave) returns 'correct' | 'wrong' | 'collide' | 'wrong-then-correct'.
 * Stops when the run is over or after maxWaves.
 */
export function simulate(seed, mode, plan, { maxWaves = 50 } = {}) {
  const run = createRun(seed, mode);
  const events = [];
  let t = 1000;
  const push = (ev) => {
    const res = applyEvent(run, ev);
    if (!res.ok) throw new Error(`simulation produced invalid event: ${res.reason}`);
    events.push(ev);
    return res;
  };
  while (!run.over && run.wave <= maxWaves) {
    const w = run.wave;
    const first = waveStartIndex(w);
    if (w > 1) t = run.waveClearedAt + RULES.NEXT_WAVE_DELAY_MS + RULES.FIRST_SPAWN_DELAY_MS;
    for (let k = first; k < first + robotsInWave(w) && !run.over; k++) {
      const p = getProblem(run, k);
      const wrongValue = p.options.find((o) => o !== p.answer);
      const action = plan(k, w);
      if (action === 'collide') {
        t += 500;
        push({ k, c: 1, t });
        continue;
      }
      if (action === 'wrong' || action === 'wrong-then-correct') {
        t += RULES.FIRE_COOLDOWN_MS;
        push({ k, v: wrongValue, t });
        if (run.over) break;
        if (action === 'wrong') {
          // keep shooting wrong until dead
          while (!run.over) {
            t += RULES.FIRE_COOLDOWN_MS;
            push({ k, v: wrongValue, t });
          }
          break;
        }
      }
      t += RULES.FIRE_COOLDOWN_MS;
      push({ k, v: p.answer, t });
    }
  }
  return { run, events };
}
