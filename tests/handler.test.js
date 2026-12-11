import { describe, it, expect, beforeEach } from 'vitest';
import { createHandler, normalizeOrigin } from '../supabase/functions/_shared/handler.js';
import { RULES_VERSION } from '../supabase/functions/_shared/game/rules.js';
import { loadLists, toSimplified } from './wordlists.js';
import { simulate } from './helpers.js';

function fakeDb() {
  const db = {
    sessions: new Map(),
    scores: [],
    classes: new Map([['K7M3QX', { label: '三年二班', active: true }], ['ABCDEF', { label: '過期班', active: false }]]),
    hits: new Map(),
    async rateLimit(key, limit) {
      const n = (db.hits.get(key) ?? 0) + 1;
      db.hits.set(key, n);
      return n <= limit;
    },
    async wordLists() {
      return loadLists();
    },
    async activeClass(code) {
      const c = db.classes.get(code);
      return c && c.active ? { label: c.label } : null;
    },
    async createSession(row) {
      const id = crypto.randomUUID();
      db.sessions.set(id, { ...row, id, status: 'active', started_at: new Date(db.now - 0).toISOString() });
      return { id };
    },
    async getSession(id) {
      return db.sessions.get(id) ?? null;
    },
    async finalizeSession(id, accepted, reason, r) {
      const s = db.sessions.get(id);
      if (!s || s.status !== 'active') return 'not_active';
      s.status = accepted ? 'submitted' : 'rejected';
      s.reason = reason;
      if (!accepted) return 'rejected';
      db.scores.push({ nickname: s.nickname, class_code: s.class_code, mode: s.mode, ...r, created_at: new Date().toISOString() });
      return 'ok';
    },
    async leaderboard(scope, mode, cls, limit) {
      return db.scores
        .filter((s) => (scope !== 'class' || s.class_code === cls) && (!mode || s.mode === mode))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    },
    async rankOf(score, nickname) {
      return 1 + db.scores.filter((s) => s.nickname !== nickname && s.score > score).length;
    },
    async ping() {},
    async createClass(label, expiresAt, keyHash, ipHash) {
      const code = `T${String(db.classes.size).padStart(5, '2')}`.replace(/[01]/g, '2');
      db.classes.set(code, { label, active: true, expires_at: expiresAt, teacher_key_hash: keyHash, ipHash });
      return code;
    },
    async classForTeacher(code) {
      const c = db.classes.get(code);
      if (!c) return null;
      return {
        code,
        label: c.label,
        is_active: c.active,
        expires_at: c.expires_at ?? '2099-01-01T00:00:00.000Z',
        teacher_key_hash: c.teacher_key_hash ?? null,
      };
    },
    async classScores(code, since, limit) {
      return db.scores
        .filter((s) => s.class_code === code && (!since || s.created_at >= since))
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
        .slice(0, limit);
    },
    async updateClass(code, patch) {
      const c = db.classes.get(code);
      if ('is_active' in patch) c.active = patch.is_active;
      if ('expires_at' in patch) c.expires_at = patch.expires_at;
    },
    now: Date.now(),
  };
  return db;
}

let db;
let handle;
let clock;
const BASE = 'https://x.supabase.co/functions/v1/api';

beforeEach(() => {
  db = fakeDb();
  clock = Date.now();
  db.now = clock;
  handle = createHandler({
    db,
    toSimplified,
    randomSeed: () => 4242,
    hashIp: async (ip) => `h-${ip}`,
    now: () => clock,
  });
});

const post = (route, body, ip = '1.1.1.1') =>
  handle(new Request(`${BASE}/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  }));
const get = (path) => handle(new Request(`${BASE}/${path}`, { headers: { 'x-forwarded-for': '1.1.1.1' } }));

describe('api handler', () => {
  it('checks nicknames without revealing why', async () => {
    expect(await (await post('check-nickname', { nickname: '雷射小隊長' })).json()).toEqual({ ok: true });
    expect(await (await post('check-nickname', { nickname: '靠北' })).json()).toEqual({ ok: false });
  });

  it('checks class codes (active only, case-insensitive)', async () => {
    expect(await (await post('check-class', { code: 'k7m3qx' })).json()).toEqual({ ok: true, label: '三年二班' });
    expect(await (await post('check-class', { code: 'ABCDEF' })).json()).toEqual({ ok: false });
    expect(await (await post('check-class', { code: 'O0O0O0' })).json()).toEqual({ ok: false });
  });

  it('refuses to start a game with a bad nickname or class', async () => {
    let res = await post('start-session', { nickname: '幹你娘', mode: 'mixed', rules: RULES_VERSION });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('nickname');
    res = await post('start-session', { nickname: '小明', classCode: 'ZZZZZZ', mode: 'mixed', rules: RULES_VERSION });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('class');
    expect(db.sessions.size).toBe(0);
  });

  it('runs a full game: start → submit → leaderboard', async () => {
    const start = await (await post('start-session', { nickname: '雷射小隊長', classCode: 'K7M3QX', mode: 'mixed', rules: RULES_VERSION })).json();
    expect(start.seed).toBe(4242);
    const { run, events } = simulate(start.seed, 'mixed', (k, w) => (w <= 2 ? 'correct' : 'collide'));
    clock += run.lastT + 1000;

    const res = await post('submit-score', { sessionId: start.sessionId, events });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, score: run.score, rankWeek: 1, rankClass: 1 });

    // second submission of the same session is refused
    expect((await post('submit-score', { sessionId: start.sessionId, events })).status).toBe(409);

    const lb = await (await get('leaderboard?scope=class&class=K7M3QX')).json();
    expect(lb.classLabel).toBe('三年二班');
    expect(lb.rows[0]).toMatchObject({ nickname: '雷射小隊長', score: run.score });
    expect(lb.rows[0]).not.toHaveProperty('class_code');
  });

  it('rejects a tampered run and records the reason', async () => {
    const start = await (await post('start-session', { nickname: '小明', mode: 'addsub', rules: RULES_VERSION })).json();
    const { events } = simulate(start.seed, 'addsub', (k, w) => (w <= 2 ? 'correct' : 'collide'));
    clock += 10 * 60 * 1000;
    events[0] = { ...events[0], v: events[0].v + 100 };
    const res = await post('submit-score', { sessionId: start.sessionId, events });
    expect(res.status).toBe(422);
    expect(db.sessions.get(start.sessionId).status).toBe('rejected');
    expect(db.scores).toHaveLength(0);
  });

  it('rejects a run submitted faster than it could be played', async () => {
    const start = await (await post('start-session', { nickname: '小明', mode: 'addsub', rules: RULES_VERSION })).json();
    const { events } = simulate(start.seed, 'addsub', (k, w) => (w <= 4 ? 'correct' : 'collide'));
    clock += 2000; // the run claims minutes of game time
    expect((await post('submit-score', { sessionId: start.sessionId, events })).status).toBe(422);
    expect(db.sessions.get(start.sessionId).reason).toBe('clock_mismatch');
  });

  it('rejects expired sessions', async () => {
    const start = await (await post('start-session', { nickname: '小明', mode: 'addsub', rules: RULES_VERSION })).json();
    const { events } = simulate(start.seed, 'addsub', () => 'collide');
    clock += 3 * 60 * 60 * 1000;
    expect((await post('submit-score', { sessionId: start.sessionId, events })).status).toBe(422);
    expect(db.sessions.get(start.sessionId).reason).toBe('expired');
  });

  it('rate-limits per IP', async () => {
    let last;
    for (let i = 0; i < 21; i++) last = await post('check-nickname', { nickname: '小明' }, '9.9.9.9');
    expect(last.status).toBe(429);
    expect((await post('check-nickname', { nickname: '小明' }, '8.8.8.8')).status).toBe(200);
  });

  it('handles CORS, bad JSON, unknown routes and wrong methods', async () => {
    const pre = await handle(new Request(`${BASE}/start-session`, { method: 'OPTIONS', headers: { origin: 'https://a.github.io' } }));
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('*');
    const bad = await handle(new Request(`${BASE}/check-nickname`, { method: 'POST', body: '{nope' }));
    expect(bad.status).toBe(400);
    expect((await get('nope')).status).toBe(404);
    expect((await get('check-nickname')).status).toBe(405);
    expect((await get('health')).status).toBe(200);
  });

  it('matches allowed origins even when the setting has a path, trailing slash or capitals', async () => {
    expect(normalizeOrigin('https://User.github.io/math-fps/')).toBe('https://user.github.io');
    expect(normalizeOrigin(' https://user.github.io/ ')).toBe('https://user.github.io');
    expect(normalizeOrigin('*')).toBe('*');
    const h = createHandler({
      db,
      toSimplified,
      randomSeed: () => 1,
      hashIp: async (ip) => ip,
      allowedOrigins: ['https://cc1973116.github.io/math-fps/', 'http://localhost:5173'],
    });
    const pre = (origin) =>
      h(new Request(`${BASE}/check-nickname`, { method: 'OPTIONS', headers: { origin } }));
    expect((await pre('https://cc1973116.github.io')).headers.get('access-control-allow-origin')).toBe(
      'https://cc1973116.github.io',
    );
    expect((await pre('http://localhost:5173')).headers.get('access-control-allow-origin')).toBe(
      'http://localhost:5173',
    );
    expect((await pre('https://evil.example')).headers.get('access-control-allow-origin')).toBe(
      'https://cc1973116.github.io',
    );
  });

  it('asks a page with older game rules to reload', async () => {
    const old = await post('start-session', { nickname: '小明', mode: 'mixed' });
    expect(old.status).toBe(409);
    expect((await old.json()).error).toBe('outdated');
    const wrong = await post('start-session', { nickname: '小明', mode: 'mixed', rules: RULES_VERSION - 1 });
    expect(wrong.status).toBe(409);
  });

});

describe('teacher area', () => {
  /** Creates a class through the API and returns {code, key}. */
  async function createClass(label = '四年一班', extra = {}) {
    const res = await post('teacher-create-class', { label, months: 6, ...extra });
    return { res, body: await res.json() };
  }

  /** Plays and submits one finished game in `classCode`. */
  async function playIn(classCode, nickname, plan) {
    const start = await (await post('start-session', { nickname, classCode, mode: 'mixed', rules: RULES_VERSION })).json();
    const { run, events } = simulate(start.seed, 'mixed', plan);
    clock += run.lastT + 1000;
    const res = await post('submit-score', { sessionId: start.sessionId, events });
    expect(res.status).toBe(200);
    return run;
  }

  it('lets a teacher create a class and shows the admin key once', async () => {
    const { res, body } = await createClass();
    expect(res.status).toBe(200);
    expect(body.code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect(body.key).toMatch(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
    const stored = db.classes.get(body.code);
    expect(stored.teacher_key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(body.key.replace('-', ''));
    // students can now join it
    expect(await (await post('check-class', { code: body.code })).json()).toMatchObject({ ok: true, label: '四年一班' });
  });

  it('refuses offensive class names', async () => {
    const { res } = await createClass('幹你娘班');
    expect(res.status).toBe(422);
  });

  it('needs the invite code when the admin set one', async () => {
    handle = createHandler({ db, toSimplified, randomSeed: () => 4242, hashIp: async (ip) => ip, now: () => clock, teacherInviteCode: 'Spring2027' });
    expect((await (await get('teacher-config')).json()).inviteRequired).toBe(true);
    expect((await createClass('五年三班')).res.status).toBe(403);
    expect((await createClass('五年三班', { invite: ' spring2027 ' })).res.status).toBe(200);
  });

  it('reports per-operation accuracy, common mistakes and per-student results', async () => {
    const { body } = await createClass();
    const { code, key } = body;
    const runA = await playIn(code, '小明', (k, w) => (w <= 2 ? (k % 3 === 0 ? 'wrong-then-correct' : 'correct') : 'collide'));
    await playIn(code, '小華', (k, w) => (w <= 1 ? 'correct' : 'collide'));
    await playIn('K7M3QX', '別班的', () => 'collide');

    const res = await post('teacher-report', { code: code.toLowerCase(), key: key.toLowerCase().replace('-', ' '), range: 'all' });
    expect(res.status).toBe(200);
    const { class: cls, report } = await res.json();
    expect(cls).toMatchObject({ code, label: '四年一班', isActive: true });
    expect(report.players).toBe(2);
    expect(report.runs).toBe(2);
    const ming = report.students.find((s) => s.nickname === '小明');
    expect(ming.solved).toBe(runA.solved);
    expect(ming.wrong).toBe(runA.wrong);
    expect(Object.values(ming.ops).reduce((n, o) => n + o.w, 0)).toBe(runA.wrong);
    expect(report.mistakes.reduce((n, m) => n + m.count, 0)).toBe(runA.wrong);
    expect(report.mistakes[0].label).toBeTruthy();
    expect(report.students.some((s) => s.nickname === '別班的')).toBe(false);
  });

  it('treats a wrong key and an unknown class the same', async () => {
    const { body } = await createClass();
    const wrongKey = await post('teacher-report', { code: body.code, key: 'AAAAA-AAAAA' });
    const noClass = await post('teacher-report', { code: 'ZZZZZZ', key: body.key });
    const handMade = await post('teacher-report', { code: 'K7M3QX', key: body.key });
    for (const r of [wrongKey, noClass, handMade]) {
      expect(r.status).toBe(403);
      expect((await r.json()).error).toBe('key');
    }
  });

  it('lets the teacher close, reopen and extend the class', async () => {
    const { body } = await createClass();
    const act = (action) => post('teacher-update-class', { code: body.code, key: body.key, action });
    expect((await act('deactivate')).status).toBe(200);
    expect((await (await post('check-class', { code: body.code })).json()).ok).toBe(false);
    expect((await act('activate')).status).toBe(200);
    expect((await (await post('check-class', { code: body.code })).json()).ok).toBe(true);
    const ext = await (await act('extend')).json();
    expect(new Date(ext.class.expiresAt).getTime()).toBeGreaterThan(new Date(body.expiresAt).getTime());
    expect((await act('explode')).status).toBe(400);
  });
});
