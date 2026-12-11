import { RULES, robotsInWave, waveOf, MODES } from './rules.js';
import { problemFor, LEVEL_MIN, LEVEL_MAX } from './problems.js';

/**
 * Run state. The browser drives its score/HP/combo through applyEvent(), and the
 * server re-runs the exact same function over the submitted event log, so a score
 * on the leaderboard is always one the game rules could actually produce.
 *
 * Events:
 *   { k, v, t }     shot hit an answer panel showing value v on robot k at game time t (ms)
 *   { k, c: 1, t }  robot k reached the player at game time t
 */
export function createRun(seed, mode) {
  return {
    seed: seed >>> 0,
    mode,
    hp: RULES.MAX_HP,
    score: 0,
    combo: 1,
    solved: 0,
    wrong: 0,
    wave: 1,
    waveResolved: 0,
    waveClearedAt: null,
    resolved: new Set(),
    lastT: 0,
    lastHitT: -Infinity,
    over: false,
    problems: new Map(),
    /** Adaptive difficulty: offset used for the current wave's problems. */
    level: 0,
    /** Answers in the current wave, for the next level decision. */
    waveStats: { correct: 0, wrong: 0, missed: 0 },
    /** Teaching stats per operation and per mistake type (stored with the score). */
    stats: {
      ops: { '+': { c: 0, w: 0, m: 0 }, '-': { c: 0, w: 0, m: 0 }, '×': { c: 0, w: 0, m: 0 } },
      mistakes: {},
    },
  };
}

/**
 * Next wave's level from how the player did in the wave just cleared.
 * Deterministic, so the server's replay reaches the same problems as the browser.
 */
export function nextLevel(level, { correct, wrong, missed }) {
  const total = correct + wrong + missed;
  if (total === 0) return level;
  const rate = correct / total;
  if (rate >= 0.9 && missed === 0) return Math.min(LEVEL_MAX, level + 1);
  if (rate < 0.6) return Math.max(LEVEL_MIN, level - 1);
  return level;
}

export function getProblem(run, k) {
  let p = run.problems.get(k);
  if (!p) {
    p = problemFor(run.seed, k, run.mode, waveOf(k), run.level);
    run.problems.set(k, p);
  }
  return p;
}

const fail = (reason) => ({ ok: false, reason });

/**
 * Applies one event. Mutates `run` only when the event is valid.
 * @returns {{ok: true, kind: 'correct'|'wrong'|'collide', gained: number, mistake: string|null,
 *            waveCleared: boolean, levelChange: number, gameOver: boolean}
 *          | {ok: false, reason: string}}
 */
export function applyEvent(run, ev) {
  if (run.over) return fail('after_game_over');
  if (!ev || typeof ev !== 'object') return fail('bad_event');
  const { k, t } = ev;
  if (!Number.isInteger(k) || k < 0) return fail('bad_index');
  if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) return fail('bad_time');
  if (t < run.lastT) return fail('time_order');
  if (waveOf(k) !== run.wave) return fail('wrong_wave');
  if (run.resolved.has(k)) return fail('already_resolved');
  if (run.wave > 1 && t - run.waveClearedAt < RULES.MIN_WAVE_GAP_MS) return fail('wave_too_soon');

  const isCollide = ev.c === 1;
  let kind;
  let gained = 0;
  let mistake = null;
  let levelChange = 0;

  if (isCollide) {
    kind = 'collide';
    run.stats.ops[getProblem(run, k).op].m++;
    run.waveStats.missed++;
    run.hp = Math.max(0, run.hp - RULES.COLLIDE_DAMAGE);
    run.combo = 1;
  } else {
    if (!Number.isInteger(ev.v)) return fail('bad_value');
    if (t - run.lastHitT < RULES.MIN_HIT_INTERVAL_MS) return fail('too_fast');
    const problem = getProblem(run, k);
    if (!problem.options.includes(ev.v)) return fail('bad_value');
    run.lastHitT = t;

    if (ev.v === problem.answer) {
      kind = 'correct';
      gained = RULES.POINTS_PER_CORRECT * run.combo;
      run.score += gained;
      run.solved++;
      run.stats.ops[problem.op].c++;
      run.waveStats.correct++;
      run.combo = Math.min(run.combo + 1, RULES.MAX_COMBO);
    } else {
      kind = 'wrong';
      run.wrong++;
      run.stats.ops[problem.op].w++;
      run.waveStats.wrong++;
      const tag = problem.mistakes[ev.v] ?? 'near';
      run.stats.mistakes[tag] = (run.stats.mistakes[tag] ?? 0) + 1;
      mistake = tag;
      run.combo = 1;
      run.hp = Math.max(0, run.hp - RULES.WRONG_DAMAGE);
    }
  }

  run.lastT = t;
  if (run.hp <= 0) run.over = true;

  let waveCleared = false;
  if (kind !== 'wrong') {
    run.resolved.add(k);
    run.waveResolved++;
    if (!run.over && run.waveResolved === robotsInWave(run.wave)) {
      run.hp = Math.min(RULES.MAX_HP, run.hp + RULES.WAVE_CLEAR_HEAL);
      run.wave++;
      run.waveResolved = 0;
      run.waveClearedAt = t;
      waveCleared = true;
      const lv = nextLevel(run.level, run.waveStats);
      levelChange = lv - run.level;
      run.level = lv;
      run.waveStats = { correct: 0, wrong: 0, missed: 0 };
    }
  }

  return { ok: true, kind, gained, mistake, waveCleared, levelChange, gameOver: run.over };
}

/**
 * Server-side check of a whole run.
 * @param {{seed: number, mode: string, events: unknown, elapsedMs: number}} input
 *        elapsedMs = server clock time since the session was created
 */
export function verifyRun({ seed, mode, events, elapsedMs }) {
  if (!MODES.includes(mode)) return fail('bad_mode');
  if (!Array.isArray(events)) return fail('bad_events');
  if (events.length === 0) return fail('no_events');
  if (events.length > RULES.MAX_EVENTS) return fail('too_many_events');

  const run = createRun(seed, mode);
  for (let i = 0; i < events.length; i++) {
    const res = applyEvent(run, events[i]);
    if (!res.ok) return fail(`${res.reason}@${i}`);
  }
  if (!run.over) return fail('not_finished');
  if (run.lastT > elapsedMs + RULES.CLOCK_TOLERANCE_MS) return fail('clock_mismatch');

  return {
    ok: true,
    result: {
      score: run.score,
      wave: run.wave,
      solved: run.solved,
      wrong: run.wrong,
      durationMs: Math.round(run.lastT),
      stats: { ...run.stats, level: run.level },
    },
  };
}
