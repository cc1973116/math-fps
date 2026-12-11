// Local stand-in for the Supabase Edge Function, for development without a backend.
// Uses the real handler + nickname filter + replay check, with an in-memory database.
//   node scripts/mock-api.mjs            → http://localhost:8787
//   VITE_API_BASE=http://localhost:8787 npm run dev
// Class code for testing: K7M3QX (三年二班).
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import * as OpenCC from 'opencc-js';
import { createHandler } from '../supabase/functions/_shared/handler.js';
import { randomSeed } from '../supabase/functions/_shared/game/rng.js';

const PORT = Number(process.env.PORT ?? 8787);
const read = (f) =>
  readFileSync(new URL(`../wordlists/${f}`, import.meta.url), 'utf8')
    .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const excluded = new Set(read('excluded.txt').map((l) => l.split('\t')[0]));

const sessions = new Map();
const scores = [];
const classes = new Map([['K7M3QX', '三年二班']]);
const weekStart = () => {
  const d = new Date(Date.now() + 8 * 3600e3); // Taipei
  const day = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day) - 8 * 3600e3;
};
const visible = (scope, mode, cls) =>
  scores.filter((s) => (!mode || s.mode === mode) && (scope !== 'week' || s.createdAt >= weekStart()) && (scope !== 'class' || s.class_code === cls));
const bestPerNick = (rows) => {
  const best = new Map();
  for (const r of rows) if (!best.has(r.nickname) || best.get(r.nickname).score < r.score) best.set(r.nickname, r);
  return [...best.values()].sort((a, b) => b.score - a.score);
};

const db = {
  rateLimit: async () => true,
  wordLists: async () => ({
    banned: [...read('ldnoobw-zh.txt'), ...read('ldnoobw-en.txt'), ...read('custom-tw.txt')].filter((w) => !excluded.has(w)),
    allowed: read('allowed.txt'),
  }),
  activeClass: async (code) => (classes.has(code) ? { label: classes.get(code) } : null),
  createSession: async (row) => {
    const id = crypto.randomUUID();
    sessions.set(id, { ...row, id, status: 'active', started_at: new Date().toISOString() });
    return { id };
  },
  getSession: async (id) => sessions.get(id) ?? null,
  finalizeSession: async (id, accepted, reason, r) => {
    const s = sessions.get(id);
    if (!s || s.status !== 'active') return 'not_active';
    s.status = accepted ? 'submitted' : 'rejected';
    if (!accepted) {
      console.log('rejected', id, reason);
      return 'rejected';
    }
    scores.push({ nickname: s.nickname, mode: s.mode, class_code: s.class_code, ...r, createdAt: Date.now(), created_at: new Date().toISOString() });
    return 'ok';
  },
  leaderboard: async (scope, mode, cls, limit) => bestPerNick(visible(scope, mode, cls)).slice(0, limit),
  rankOf: async (score, nickname, scope, cls) =>
    1 + bestPerNick(visible(scope, null, cls)).filter((r) => r.nickname !== nickname && r.score > score).length,
  ping: async () => {},
};

const handle = createHandler({
  db,
  toSimplified: OpenCC.Converter({ from: 'tw', to: 'cn' }),
  randomSeed,
  hashIp: async (ip) => ip,
  log: (...a) => console.log(...a),
});

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(`http://localhost:${PORT}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks),
  });
  const response = await handle(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, () => console.log(`mock api on http://localhost:${PORT}`));
