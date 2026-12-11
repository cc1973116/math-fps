import { describe, it, expect } from 'vitest';
import { mulberry32, deriveSeed } from '../supabase/functions/_shared/game/rng.js';
import { waveOf, waveStartIndex, robotsInWave, RULES } from '../supabase/functions/_shared/game/rules.js';
import { problemFor, MISTAKES, mistakeCandidates } from '../supabase/functions/_shared/game/problems.js';
import { verifyRun, createRun, applyEvent, getProblem, nextLevel } from '../supabase/functions/_shared/game/replay.js';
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
  it('always has 3 distinct options in 1..199 including the answer, at every level', () => {
    for (const mode of ['addsub', 'mul', 'mixed']) {
      for (const level of [-2, -1, 0, 1, 2]) {
        for (let k = 0; k < 300; k++) {
          const p = problemFor(123456, k, mode, 1 + (k % 8), level);
          expect(new Set(p.options).size).toBe(3);
          expect(p.options).toContain(p.answer);
          expect(p.options.every((o) => o > 0 && o <= 199)).toBe(true);
          // every wrong option is tagged with a known mistake
          for (const o of p.options) {
            if (o === p.answer) expect(p.mistakes[o]).toBeUndefined();
            else expect(Object.keys(MISTAKES)).toContain(p.mistakes[o]);
          }
        }
      }
    }
  });
  it('is the same on every call', () => {
    expect(problemFor(9, 5, 'mixed', 2, 1)).toEqual(problemFor(9, 5, 'mixed', 2, 1));
  });
  it('uses typical mistakes as wrong answers', () => {
    const tags = (op, a, b, ans) =>
      mistakeCandidates(op, a, b, ans).reduce((m, c) => ((m[c.tag] ??= []).push(c.value), m), {});
    // 27 + 15: forgetting the carry gives 32; reading it as minus gives 12
    expect(tags('+', 27, 15, 42)).toMatchObject({ carry: [32], op: [12] });
    // 42 - 17: "smaller from larger" in the ones column gives 35; plus gives 59
    expect(tags('-', 42, 17, 25)).toMatchObject({ borrow: [35], op: [59] });
    // 7 x 8: neighbouring facts 7x9, 7x7, 8x8; plus gives 15
    expect(tags('×', 7, 8, 56)).toMatchObject({ table: [63, 49, 64], op: [15] });
  });
  it('makes problems harder at a higher level', () => {
    const avg = (level) => {
      let sum = 0;
      for (let k = 0; k < 400; k++) sum += problemFor(77, k, 'addsub', 2, level).answer;
      return sum / 400;
    };
    expect(avg(2)).toBeGreaterThan(avg(0));
    expect(avg(0)).toBeGreaterThan(avg(-2));
  });
});

describe('adaptive difficulty', () => {
  it('raises the level after a perfect wave and lowers it after a poor one', () => {
    expect(nextLevel(0, { correct: 4, wrong: 0, missed: 0 })).toBe(1);
    expect(nextLevel(2, { correct: 4, wrong: 0, missed: 0 })).toBe(2);
    expect(nextLevel(0, { correct: 9, wrong: 1, missed: 0 })).toBe(1);
    expect(nextLevel(0, { correct: 3, wrong: 0, missed: 1 })).toBe(0);
    expect(nextLevel(0, { correct: 1, wrong: 2, missed: 0 })).toBe(-1);
    expect(nextLevel(-2, { correct: 0, wrong: 3, missed: 0 })).toBe(-2);
  });
  it('replays to the same level and stats as the live run', () => {
    const { run, events } = simulate(31337, 'mixed', (k) =>
      k % 5 === 0 ? 'wrong-then-correct' : k > 30 ? 'collide' : 'correct',
    );
    const res = verifyRun({ seed: 31337, mode: 'mixed', events, elapsedMs: 3_600_000 });
    expect(res.ok).toBe(true);
    expect(res.result.stats.level).toBe(run.level);
    expect(res.result.stats.ops).toEqual(run.stats.ops);
    const ops = Object.values(res.result.stats.ops);
    expect(ops.reduce((n, o) => n + o.c, 0)).toBe(res.result.solved);
    expect(ops.reduce((n, o) => n + o.w, 0)).toBe(res.result.wrong);
    expect(Object.values(res.result.stats.mistakes).reduce((n, v) => n + v, 0)).toBe(res.result.wrong);
  });
  it('levels up a player who never misses', () => {
    const { run } = simulate(5, 'addsub', (k, w) => (w < 4 ? 'correct' : 'collide'));
    expect(run.level).toBe(2);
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
