import { describe, it, expect } from 'vitest';
import { mulberry32, deriveSeed } from '../supabase/functions/_shared/game/rng.js';
import { waveOf, waveStartIndex, robotsInWave, RULES } from '../supabase/functions/_shared/game/rules.js';
import { problemFor } from '../supabase/functions/_shared/game/problems.js';
import { verifyRun, createRun, applyEvent, getProblem } from '../supabase/functions/_shared/game/replay.js';
import { simulate } from './helpers.js';

describe('rng', () => {
  it('is deterministic per (seed, index)', () => {
    const a = mulberry32(deriveSeed(42, 7));
    const b = mulberry32(deriveSeed(42, 7));
    for (let i = 0; i < 20; i++) expect(a()).toBe(b());
    expect(deriveSeed(42, 7)).not.toBe(deriveSeed(42, 8));
  });
});

describe('waves', () => {
  it('maps robot index to wave', () => {
    expect([waveStartIndex(1), waveStartIndex(2), waveStartIndex(3)]).toEqual([0, 3, 7]);
    expect([0, 2, 3, 6, 7].map(waveOf)).toEqual([1, 1, 2, 2, 3]);
    for (let w = 1; w < 30; w++) {
      expect(waveOf(waveStartIndex(w))).toBe(w);
      expect(waveOf(waveStartIndex(w) + robotsInWave(w) - 1)).toBe(w);
    }
  });
});

describe('problems', () => {
  it('always has 3 distinct positive options including the answer', () => {
    for (const mode of ['addsub', 'mul', 'mixed']) {
      for (let k = 0; k < 300; k++) {
        const p = problemFor(123456, k, mode);
        expect(new Set(p.options).size).toBe(3);
        expect(p.options).toContain(p.answer);
        expect(p.options.every((o) => o > 0)).toBe(true);
      }
    }
  });
  it('is the same on every call', () => {
    expect(problemFor(9, 5, 'mixed')).toEqual(problemFor(9, 5, 'mixed'));
  });
});

describe('replay / verifyRun', () => {
  const elapsedMs = 60 * 60 * 1000;

  it('accepts an honest run and recomputes the score', () => {
    // Perfect for 3 waves, then robots get through until game over.
    const { run, events } = simulate(777, 'mixed', (k, w) => (w <= 3 ? 'correct' : 'collide'));
    expect(run.over).toBe(true);
    const res = verifyRun({ seed: 777, mode: 'mixed', events, elapsedMs });
    expect(res.ok).toBe(true);
    expect(res.result.score).toBe(run.score);
    expect(res.result.wave).toBe(run.wave);
    // combo: 100,200,...,800,800,... for the 3+4+5 = 12 correct answers
    const expected = [1, 2, 3, 4, 5, 6, 7, 8, 8, 8, 8, 8].reduce((s, c) => s + c * 100, 0);
    expect(res.result.score).toBe(expected);
  });

  it('rejects a run with a forged value', () => {
    const { events } = simulate(1, 'addsub', () => 'collide');
    const forged = [{ k: 0, v: 99999, t: 1500 }, ...events.map((e) => ({ ...e, t: e.t + 1000 }))];
    expect(verifyRun({ seed: 1, mode: 'addsub', events: forged, elapsedMs }).reason).toMatch(/^bad_value/);
  });

  it('rejects answers from a different seed', () => {
    const { events } = simulate(5, 'mul', (k, w) => (w <= 2 ? 'correct' : 'collide'));
    const res = verifyRun({ seed: 6, mode: 'mul', events, elapsedMs });
    expect(res.ok).toBe(false);
  });

  it('rejects shots faster than the weapon cooldown', () => {
    const run = createRun(3, 'mixed');
    const p0 = getProblem(run, 0);
    const p1 = getProblem(run, 1);
    expect(applyEvent(run, { k: 0, v: p0.answer, t: 1000 }).ok).toBe(true);
    expect(applyEvent(run, { k: 1, v: p1.answer, t: 1100 })).toEqual({ ok: false, reason: 'too_fast' });
  });

  it('rejects the next wave starting too soon', () => {
    const run = createRun(3, 'addsub');
    let t = 1000;
    for (let k = 0; k < 3; k++) applyEvent(run, { k, v: getProblem(run, k).answer, t: (t += 300) });
    expect(run.wave).toBe(2);
    const p = getProblem(run, 3);
    expect(applyEvent(run, { k: 3, v: p.answer, t: t + 500 })).toEqual({ ok: false, reason: 'wave_too_soon' });
    expect(applyEvent(run, { k: 3, v: p.answer, t: t + 2000 }).ok).toBe(true);
  });

  it('rejects robots from a future wave, repeats, time travel and unfinished runs', () => {
    const run = createRun(3, 'addsub');
    expect(applyEvent(run, { k: 5, c: 1, t: 10 }).reason).toBe('wrong_wave');
    expect(applyEvent(run, { k: 0, c: 1, t: 1000 }).ok).toBe(true);
    expect(applyEvent(run, { k: 0, c: 1, t: 2000 }).reason).toBe('already_resolved');
    expect(applyEvent(run, { k: 1, c: 1, t: 500 }).reason).toBe('time_order');

    const { events } = simulate(8, 'addsub', () => 'correct', { maxWaves: 2 });
    expect(verifyRun({ seed: 8, mode: 'addsub', events, elapsedMs }).reason).toBe('not_finished');
  });

  it('rejects a run longer than the server clock allows', () => {
    const { events } = simulate(11, 'mixed', (k, w) => (w <= 2 ? 'correct' : 'collide'));
    const res = verifyRun({ seed: 11, mode: 'mixed', events, elapsedMs: 1000 });
    expect(res.reason).toBe('clock_mismatch');
  });

  it('handles wrong answers until game over', () => {
    const { run, events } = simulate(2, 'mul', () => 'wrong');
    expect(run.hp).toBe(0);
    expect(run.wrong).toBe(Math.ceil(RULES.MAX_HP / RULES.WRONG_DAMAGE));
    expect(verifyRun({ seed: 2, mode: 'mul', events, elapsedMs }).ok).toBe(true);
  });

  it('caps the event count', () => {
    const events = Array.from({ length: RULES.MAX_EVENTS + 1 }, (_, i) => ({ k: 0, v: 1, t: i }));
    expect(verifyRun({ seed: 1, mode: 'mixed', events, elapsedMs }).reason).toBe('too_many_events');
  });
});
