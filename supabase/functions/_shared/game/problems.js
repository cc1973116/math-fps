import { mulberry32, deriveSeed } from './rng.js';
import { waveOf } from './rules.js';

/**
 * Kid-friendly arithmetic problem with 3 answer options.
 * Logic is identical to the original single-file game, but driven by a seeded RNG.
 * @param {() => number} rand  PRNG returning [0, 1)
 * @param {'addsub'|'mul'|'mixed'} mode
 * @param {number} wave
 */
export function generateProblem(rand, mode, wave) {
  let op;
  if (mode === 'addsub') {
    op = rand() < 0.65 ? '+' : '-';
  } else if (mode === 'mul') {
    op = '×';
  } else {
    const r = rand();
    op = r < 0.35 ? '+' : r < 0.65 ? '-' : '×';
  }

  let a, b, answer;
  const scale = Math.min(wave, 5);

  if (op === '+') {
    const maxNum = 7 + scale * 3;
    a = Math.floor(rand() * maxNum) + 1;
    b = Math.floor(rand() * maxNum) + 1;
    answer = a + b;
  } else if (op === '-') {
    const maxNum = 9 + scale * 3;
    a = Math.floor(rand() * maxNum) + 3;
    b = Math.floor(rand() * (a - 1)) + 1;
    answer = a - b;
  } else {
    const maxMul = wave <= 2 ? 6 : 9;
    a = Math.floor(rand() * maxMul) + 2;
    b = Math.floor(rand() * (wave === 1 ? 5 : 9)) + 1;
    answer = a * b;
  }

  // Two plausible wrong answers
  const options = new Set([answer]);
  let guard = 0;
  while (options.size < 3 && guard < 40) {
    guard++;
    const offset = (Math.floor(rand() * 5) + 1) * (rand() < 0.5 ? 1 : -1);
    const wrong = answer + offset;
    if (wrong > 0 && wrong !== answer) options.add(wrong);
  }
  while (options.size < 3) options.add(answer + options.size + 2);

  // Shuffle
  const arr = Array.from(options);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }

  return { equation: `${a} ${op} ${b} = ?`, answer, options: arr };
}

/** The problem carried by robot k in a session. Same on client and server. */
export function problemFor(seed, k, mode) {
  return generateProblem(mulberry32(deriveSeed(seed, k)), mode, waveOf(k));
}
