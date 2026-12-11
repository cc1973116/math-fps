import { mulberry32, deriveSeed } from './rng.js';

/**
 * Wrong answers are built from mistakes children really make, so a wrong shot tells the
 * player (and the teacher) something. Each tag has a short hint shown after the shot.
 */
export const MISTAKES = Object.freeze({
  carry: { label: '進位忘記加', hint: '個位相加滿十，記得要進位喔！' },
  borrow: { label: '借位錯誤（大減小）', hint: '個位不夠減時，要向十位借 1 當 10 喔！' },
  op: { label: '看錯運算符號', hint: '先看清楚是加、減還是乘喔！' },
  table: { label: '九九乘法背錯（相鄰答案）', hint: '再背一次這一排九九乘法吧！' },
  tens: { label: '十位算錯', hint: '十位數要再檢查一次喔！' },
  off1: { label: '差一（數錯了）', hint: '只差 1！再仔細數一數。' },
  near: { label: '其他計算錯誤', hint: '再算一次，你可以的！' },
});

/** Difficulty level offset applied on top of the wave (adaptive difficulty). */
export const LEVEL_MIN = -2;
export const LEVEL_MAX = 2;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const MAX_VALUE = 199; // the answer-badge texture holds 0–199

/**
 * Kid-friendly arithmetic problem with 3 answer options, driven by a seeded RNG.
 * @param {() => number} rand  PRNG returning [0, 1)
 * @param {'addsub'|'mul'|'mixed'} mode
 * @param {number} wave
 * @param {number} [level=0]  adaptive offset in [LEVEL_MIN, LEVEL_MAX]
 * @returns {{equation: string, op: '+'|'-'|'×', a: number, b: number, answer: number,
 *            options: number[], mistakes: Record<number, string>}}
 */
export function generateProblem(rand, mode, wave, level = 0) {
  let op;
  if (mode === 'addsub') {
    op = rand() < 0.65 ? '+' : '-';
  } else if (mode === 'mul') {
    op = '×';
  } else {
    const r = rand();
    op = r < 0.35 ? '+' : r < 0.65 ? '-' : '×';
  }

  // Effective difficulty: the wave, nudged by how well the player is doing.
  const s = clamp(wave + level, 1, 6);
  let a, b, answer;

  if (op === '+') {
    const maxNum = 7 + s * 3;
    a = Math.floor(rand() * maxNum) + 1;
    b = Math.floor(rand() * maxNum) + 1;
    answer = a + b;
  } else if (op === '-') {
    const maxNum = 9 + s * 3;
    a = Math.floor(rand() * maxNum) + 3;
    b = Math.floor(rand() * (a - 1)) + 1;
    answer = a - b;
  } else {
    const maxMul = s <= 2 ? 6 : 9;
    a = Math.floor(rand() * maxMul) + 2;
    b = Math.floor(rand() * (s <= 1 ? 5 : 9)) + 1;
    answer = a * b;
  }

  const candidates = mistakeCandidates(op, a, b, answer);
  const options = [answer];
  const mistakes = {};
  const take = (value, tag) => {
    if (options.length >= 3) return;
    if (!Number.isInteger(value) || value <= 0 || value > MAX_VALUE || options.includes(value)) return;
    options.push(value);
    mistakes[value] = tag;
  };

  // Pick up to two typical mistakes at random, then fill with near misses.
  const pool = candidates.slice();
  while (options.length < 3 && pool.length) {
    const [c] = pool.splice(Math.floor(rand() * pool.length), 1);
    take(c.value, c.tag);
  }
  let guard = 0;
  while (options.length < 3 && guard < 40) {
    guard++;
    const offset = (Math.floor(rand() * 5) + 1) * (rand() < 0.5 ? 1 : -1);
    take(answer + offset, Math.abs(offset) === 1 ? 'off1' : 'near');
  }
  for (let d = 2; options.length < 3; d++) take(answer + d, 'near');

  // Shuffle
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }

  return { equation: `${a} ${op} ${b} = ?`, op, a, b, answer, options, mistakes };
}

/** Typical wrong answers for a problem, each with the mistake that produces it. */
export function mistakeCandidates(op, a, b, answer) {
  const out = [];
  if (op === '+') {
    if ((a % 10) + (b % 10) >= 10) out.push({ value: answer - 10, tag: 'carry' });
    if (a !== b) out.push({ value: Math.abs(a - b), tag: 'op' });
    out.push({ value: answer + (answer % 2 ? 1 : -1), tag: 'off1' });
    if (answer > 15) out.push({ value: answer + 10, tag: 'tens' });
  } else if (op === '-') {
    if (a % 10 < b % 10 && a >= 10) {
      // "Smaller from larger" in the ones column, and no borrow from the tens.
      const tens = Math.floor(a / 10) - Math.floor(b / 10);
      out.push({ value: tens * 10 + ((b % 10) - (a % 10)), tag: 'borrow' });
    }
    out.push({ value: a + b, tag: 'op' });
    out.push({ value: answer + (answer % 2 ? 1 : -1), tag: 'off1' });
    if (answer > 15) out.push({ value: answer - 10, tag: 'tens' });
  } else {
    out.push({ value: a * (b + 1), tag: 'table' });
    if (b > 1) out.push({ value: a * (b - 1), tag: 'table' });
    out.push({ value: (a + 1) * b, tag: 'table' });
    out.push({ value: a + b, tag: 'op' });
  }
  return out;
}

/** The problem carried by robot k in a session. Same on client and server. */
export function problemFor(seed, k, mode, wave, level = 0) {
  return generateProblem(mulberry32(deriveSeed(seed, k)), mode, wave, level);
}
