// Teacher area: class admin keys and the class report.
// Shared by the Edge Function and the tests (plain JS, no Deno or Node APIs beyond Web Crypto).

import { MISTAKES } from './game/problems.js';

/** Same alphabet as class codes: no look-alikes (0 O 1 I L). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const KEY_LEN = 10;
/** Prefix hashed with every key; the SQL helper reset_teacher_key() uses the same one. */
const HASH_PREFIX = 'mathfps-teacher:';

/** A new admin key, shown to the teacher once, e.g. "K7M3Q-X2P9A". */
export function generateTeacherKey() {
  const bytes = new Uint8Array(KEY_LEN);
  crypto.getRandomValues(bytes);
  // 248 = 8 * 31: rejecting bytes above it keeps every character equally likely.
  let out = '';
  while (out.length < KEY_LEN) {
    for (const b of bytes) {
      if (b < 248 && out.length < KEY_LEN) out += ALPHABET[b % 31];
    }
    crypto.getRandomValues(bytes);
  }
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

/** Accepts the key with or without the dash, spaces or lowercase letters. */
export function normalizeTeacherKey(input) {
  if (typeof input !== 'string') return null;
  const k = input.normalize('NFKC').toUpperCase().replace(/[\s-]/g, '');
  return k.length === KEY_LEN && [...k].every((c) => ALPHABET.includes(c)) ? k : null;
}

/** Hex SHA-256 of the normalized key (only the hash is stored). */
export async function hashTeacherKey(normalizedKey) {
  const data = new TextEncoder().encode(HASH_PREFIX + normalizedKey);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compares two hex strings in time independent of where they differ. */
export function sameHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const OPS = ['+', '-', '×'];
const emptyOps = () => Object.fromEntries(OPS.map((op) => [op, { c: 0, w: 0, m: 0 }]));
const rate = (o) => {
  const n = o.c + o.w + o.m;
  return n === 0 ? null : Math.round((o.c / n) * 1000) / 1000;
};
/** Below this answer rate (with enough answers) a student is flagged for the teacher. */
const WEAK_RATE = 0.6;
const WEAK_MIN_ANSWERS = 8;

/**
 * Aggregates a class's scores for the teacher.
 * @param {{nickname: string, score: number, wave: number, solved: number, wrong: number,
 *          mode: string, stats: any, created_at: string}[]} rows
 */
export function buildClassReport(rows) {
  const ops = emptyOps();
  const mistakes = {};
  const students = new Map();

  for (const r of rows) {
    let s = students.get(r.nickname);
    if (!s) {
      s = { nickname: r.nickname, runs: 0, best: 0, lastAt: r.created_at, solved: 0, wrong: 0, ops: emptyOps(), mistakes: {} };
      students.set(r.nickname, s);
    }
    s.runs++;
    s.best = Math.max(s.best, r.score);
    if (r.created_at > s.lastAt) s.lastAt = r.created_at;
    s.solved += r.solved;
    s.wrong += r.wrong;

    const st = r.stats;
    if (!st || typeof st !== 'object') continue; // scores from before P3 have no stats
    for (const op of OPS) {
      const o = st.ops?.[op];
      if (!o) continue;
      for (const f of ['c', 'w', 'm']) {
        const v = Number(o[f]) || 0;
        ops[op][f] += v;
        s.ops[op][f] += v;
      }
    }
    for (const [tag, n] of Object.entries(st.mistakes ?? {})) {
      if (!(tag in MISTAKES)) continue;
      mistakes[tag] = (mistakes[tag] ?? 0) + (Number(n) || 0);
      s.mistakes[tag] = (s.mistakes[tag] ?? 0) + (Number(n) || 0);
    }
  }

  const mistakeList = (m) => {
    const total = Object.values(m).reduce((a, b) => a + b, 0);
    return Object.entries(m)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([tag, n]) => ({ tag, label: MISTAKES[tag].label, count: n, share: Math.round((n / total) * 1000) / 1000 }));
  };
  const opSummary = (o) =>
    Object.fromEntries(OPS.map((op) => [op, { ...o[op], answers: o[op].c + o[op].w + o[op].m, rate: rate(o[op]) }]));

  const studentList = [...students.values()]
    .map((s) => {
      const summary = opSummary(s.ops);
      const weak = OPS.filter((op) => summary[op].answers >= WEAK_MIN_ANSWERS && summary[op].rate < WEAK_RATE);
      const top = mistakeList(s.mistakes)[0] ?? null;
      return {
        nickname: s.nickname,
        runs: s.runs,
        best: s.best,
        lastAt: s.lastAt,
        solved: s.solved,
        wrong: s.wrong,
        ops: summary,
        weak,
        topMistake: top ? { tag: top.tag, label: top.label, count: top.count } : null,
      };
    })
    .sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0));

  const all = OPS.reduce((acc, op) => ({ c: acc.c + ops[op].c, w: acc.w + ops[op].w, m: acc.m + ops[op].m }), { c: 0, w: 0, m: 0 });
  return {
    runs: rows.length,
    players: students.size,
    overall: { ...all, rate: rate(all) },
    ops: opSummary(ops),
    mistakes: mistakeList(mistakes),
    students: studentList,
  };
}
