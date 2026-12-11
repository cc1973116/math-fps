// HTTP API for the game. Pure: everything environment-specific comes in through `deps`,
// so this file runs unchanged in the Supabase Edge Function (Deno) and in Vitest (Node).
//
// Routes (POST, JSON body unless noted):
//   /check-nickname  { nickname }                    → { ok }
//   /check-class     { code }                        → { ok, label? }
//   /start-session   { nickname, classCode?, mode }  → { sessionId, seed } | 422 { error: 'nickname' | 'class' }
//   /submit-score    { sessionId, events }           → { ok, score, wave, rankWeek, rankClass? }
//   GET /leaderboard?scope=week|all|class&mode=&class=&limit=
//   GET /health

import { checkNickname, compileLists } from './nickname.js';
import { verifyRun } from './game/replay.js';
import { MODES, RULES, RULES_VERSION } from './game/rules.js';
import { generateTeacherKey, normalizeTeacherKey, hashTeacherKey, sameHash, buildClassReport } from './teacher.js';

const CLASS_RE = /^[A-HJKMNP-Z2-9]{6}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 256 * 1024;
const WORDS_TTL_MS = 5 * 60 * 1000;

const LIMITS = {
  'check-nickname': [20, 60],
  'check-class': [10, 60],
  'start-session': [10, 60],
  'submit-score': [10, 60],
  leaderboard: [60, 60],
  'teacher-config': [30, 60],
  'teacher-create-class': [10, 3600], // a school often shares one IP
  'teacher-report': [120, 3600],
  'teacher-update-class': [20, 3600],
};

/** Class label: same word filter as nicknames, up to 20 characters. */
const CLASS_LABEL_MAX = 20;
const CLASS_MONTHS = [3, 6, 12];
const REPORT_RANGES = { week: 7, month: 30, all: null };
const MAX_REPORT_ROWS = 5000;

/**
 * @typedef {{score: number, wave: number, solved: number, wrong: number, durationMs: number, stats?: unknown}} RunResult
 */

/**
 * @typedef {object} Db
 * @property {(key: string, limit: number, windowSec: number) => Promise<boolean>} rateLimit
 * @property {() => Promise<{banned: string[], allowed: string[]}>} wordLists
 * @property {(code: string) => Promise<{label: string} | null>} activeClass
 * @property {(row: Record<string, unknown>) => Promise<{id: string}>} createSession
 * @property {(id: string) => Promise<Record<string, unknown> | null>} getSession
 * @property {(id: string, accepted: boolean, reason: string | null, r: RunResult | null) => Promise<string>} finalizeSession
 * @property {(scope: string, mode: string | null, cls: string | null, limit: number) => Promise<Record<string, unknown>[]>} leaderboard
 * @property {(score: number, nickname: string, scope: string, cls: string | null) => Promise<number>} rankOf
 * @property {() => Promise<void>} ping
 * @property {(label: string, expiresAt: string, keyHash: string, ipHash: string) => Promise<string>} createClass
 * @property {(code: string) => Promise<{code: string, label: string, is_active: boolean, expires_at: string, teacher_key_hash: string | null} | null>} classForTeacher
 * @property {(code: string, since: string | null, limit: number) => Promise<Record<string, any>[]>} classScores
 * @property {(code: string, patch: {is_active?: boolean, expires_at?: string}) => Promise<void>} updateClass
 */

/**
 * @param {{ db: Db, toSimplified: (s: string) => string, randomSeed: () => number,
 *           hashIp: (ip: string) => Promise<string>, now?: () => number,
 *           allowedOrigins?: string[], log?: (...a: unknown[]) => void,
 *           teacherInviteCode?: string }} deps
 * teacherInviteCode: when set, creating a class needs this code (the admin gives it to teachers).
 */
export function createHandler(deps) {
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? (() => {});
  let words = null;
  let wordsAt = 0;

  async function compiledWords() {
    if (!words || now() - wordsAt > WORDS_TTL_MS) {
      words = compileLists(await deps.db.wordLists(), deps.toSimplified);
      wordsAt = now();
    }
    return words;
  }

  const allowed = (deps.allowedOrigins ?? ['*']).map(normalizeOrigin).filter(Boolean);

  function corsHeaders(req) {
    const origin = req.headers.get('origin') ?? '';
    const allowOrigin = allowed.includes('*')
      ? '*'
      : allowed.includes(normalizeOrigin(origin))
        ? origin
        : (allowed[0] ?? '');
    return {
      'Access-Control-Allow-Origin': allowOrigin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
  }

  const json = (req, status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(req) },
    });

  async function readJson(req) {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) throw new HttpError(413, 'too_large');
    try {
      const body = JSON.parse(text || '{}');
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
      return body;
    } catch {
      throw new HttpError(400, 'bad_json');
    }
  }

  function clientIp(req) {
    const fwd = req.headers.get('x-forwarded-for');
    return (fwd ? fwd.split(',')[0] : req.headers.get('x-real-ip') ?? 'unknown').trim();
  }

  async function nicknameOk(nickname) {
    const res = checkNickname(nickname, await compiledWords());
    if (!res.ok) log('nickname rejected', res.reason);
    return res;
  }

  const inviteCode = (deps.teacherInviteCode ?? '').trim();
  const sameInvite = (v) =>
    typeof v === 'string' && v.normalize('NFKC').trim().toUpperCase() === inviteCode.normalize('NFKC').toUpperCase();

  /** The class, if `key` is its admin key. Wrong code and wrong key look the same. */
  async function teacherClass(body) {
    const code = normalizeClass(body.code);
    const key = normalizeTeacherKey(body.key);
    if (!CLASS_RE.test(code) || !key) throw new HttpError(403, 'key');
    const cls = await deps.db.classForTeacher(code);
    const hash = await hashTeacherKey(key);
    if (!cls || !cls.teacher_key_hash || !sameHash(cls.teacher_key_hash, hash)) throw new HttpError(403, 'key');
    return cls;
  }

  const classInfo = (cls) => ({
    code: cls.code,
    label: cls.label,
    isActive: cls.is_active,
    expiresAt: new Date(cls.expires_at).toISOString(),
  });

  async function classOk(code) {
    if (typeof code !== 'string' || !CLASS_RE.test(code)) return null;
    return deps.db.activeClass(code);
  }

  const routes = {
    async 'check-nickname'(req) {
      const { nickname } = await readJson(req);
      const res = await nicknameOk(nickname);
      return json(req, 200, { ok: res.ok });
    },

    async 'check-class'(req) {
      const { code } = await readJson(req);
      const cls = await classOk(normalizeClass(code));
      return json(req, 200, cls ? { ok: true, label: cls.label } : { ok: false });
    },

    async 'start-session'(req, ipHash) {
      const body = await readJson(req);
      // A page cached from before a rules change would play different problems.
      if (body.rules !== RULES_VERSION) return json(req, 409, { error: 'outdated' });
      const mode = MODES.includes(body.mode) ? body.mode : null;
      if (!mode) return json(req, 400, { error: 'mode' });

      const nick = await nicknameOk(body.nickname);
      if (!nick.ok) return json(req, 422, { error: 'nickname' });

      let classCode = null;
      if (body.classCode != null && body.classCode !== '') {
        classCode = normalizeClass(body.classCode);
        if (!(await classOk(classCode))) return json(req, 422, { error: 'class' });
      }

      const seed = deps.randomSeed() >>> 0;
      const { id } = await deps.db.createSession({
        seed,
        mode,
        nickname: nick.nickname,
        class_code: classCode,
        ip_hash: ipHash,
      });
      return json(req, 200, { sessionId: id, seed });
    },

    async 'submit-score'(req) {
      const { sessionId, events } = await readJson(req);
      if (typeof sessionId !== 'string' || !UUID_RE.test(sessionId)) return json(req, 400, { error: 'session' });

      const session = await deps.db.getSession(sessionId);
      if (!session || session.status !== 'active') return json(req, 409, { error: 'session' });

      const elapsedMs = now() - new Date(session.started_at).getTime();
      let check;
      if (elapsedMs > RULES.SESSION_TTL_MS) {
        check = { ok: false, reason: 'expired' };
      } else {
        check = verifyRun({ seed: Number(session.seed), mode: session.mode, events, elapsedMs });
      }

      if (!check.ok) {
        log('run rejected', sessionId, check.reason);
        await deps.db.finalizeSession(sessionId, false, check.reason, null);
        return json(req, 422, { error: 'rejected' });
      }

      const r = check.result;
      const status = await deps.db.finalizeSession(sessionId, true, null, r);
      if (status !== 'ok') return json(req, 409, { error: 'session' });

      const rankWeek = await deps.db.rankOf(r.score, session.nickname, 'week', null);
      const rankClass = session.class_code
        ? await deps.db.rankOf(r.score, session.nickname, 'class', session.class_code)
        : null;
      return json(req, 200, { ok: true, score: r.score, wave: r.wave, rankWeek, rankClass });
    },

    async leaderboard(req) {
      const url = new URL(req.url);
      const scope = ['week', 'all', 'class'].includes(url.searchParams.get('scope')) ? url.searchParams.get('scope') : 'week';
      const modeParam = url.searchParams.get('mode');
      const mode = MODES.includes(modeParam) ? modeParam : null;
      const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') ?? '20', 10) || 20));
      let cls = null;
      if (scope === 'class') {
        cls = normalizeClass(url.searchParams.get('class'));
        const found = await classOk(cls);
        if (!found) return json(req, 404, { error: 'class' });
        const rows = await deps.db.leaderboard(scope, mode, cls, limit);
        return json(req, 200, { rows: rows.map(publicRow), classLabel: found.label });
      }
      const rows = await deps.db.leaderboard(scope, mode, null, limit);
      return json(req, 200, { rows: rows.map(publicRow) });
    },

    async 'teacher-config'(req) {
      return json(req, 200, { inviteRequired: inviteCode !== '', months: CLASS_MONTHS, labelMax: CLASS_LABEL_MAX });
    },

    async 'teacher-create-class'(req, ipHash) {
      const body = await readJson(req);
      if (inviteCode && !sameInvite(body.invite)) return json(req, 403, { error: 'invite' });
      const label = checkNickname(body.label, await compiledWords(), { max: CLASS_LABEL_MAX });
      if (!label.ok) {
        log('class label rejected', label.reason);
        return json(req, 422, { error: 'label' });
      }
      const months = CLASS_MONTHS.includes(body.months) ? body.months : 6;
      const expires = new Date(now());
      expires.setUTCMonth(expires.getUTCMonth() + months);

      const key = generateTeacherKey();
      const hash = await hashTeacherKey(normalizeTeacherKey(key));
      const code = await deps.db.createClass(label.nickname, expires.toISOString(), hash, ipHash);
      return json(req, 200, { code, key, label: label.nickname, expiresAt: expires.toISOString() });
    },

    async 'teacher-report'(req) {
      const body = await readJson(req);
      const cls = await teacherClass(body);
      const range = body.range in REPORT_RANGES ? body.range : 'month';
      const days = REPORT_RANGES[range];
      const since = days == null ? null : new Date(now() - days * 86400000).toISOString();
      const rows = await deps.db.classScores(cls.code, since, MAX_REPORT_ROWS);
      return json(req, 200, {
        class: classInfo(cls),
        range,
        truncated: rows.length >= MAX_REPORT_ROWS,
        report: buildClassReport(rows),
      });
    },

    async 'teacher-update-class'(req) {
      const body = await readJson(req);
      const cls = await teacherClass(body);
      /** @type {{is_active?: boolean, expires_at?: string}} */
      const patch = {};
      if (body.action === 'deactivate') patch.is_active = false;
      else if (body.action === 'activate') patch.is_active = true;
      else if (body.action === 'extend') {
        const from = new Date(Math.max(now(), new Date(cls.expires_at).getTime()));
        from.setUTCMonth(from.getUTCMonth() + 6);
        patch.expires_at = from.toISOString();
      } else return json(req, 400, { error: 'action' });
      await deps.db.updateClass(cls.code, patch);
      return json(req, 200, { class: classInfo({ ...cls, ...patch }) });
    },

    async health(req) {
      await deps.db.ping();
      return json(req, 200, { ok: true });
    },
  };

  const GET_ROUTES = new Set(['leaderboard', 'health', 'teacher-config']);

  return async function handle(req) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) });

    const route = new URL(req.url).pathname.split('/').filter(Boolean).pop() ?? '';
    const fn = routes[route];
    if (!fn) return json(req, 404, { error: 'not_found' });
    const expected = GET_ROUTES.has(route) ? 'GET' : 'POST';
    if (req.method !== expected) return json(req, 405, { error: 'method' });

    try {
      const ipHash = await deps.hashIp(clientIp(req));
      const limit = LIMITS[route];
      if (limit && !(await deps.db.rateLimit(`${route}:${ipHash}`, limit[0], limit[1]))) {
        return json(req, 429, { error: 'rate_limited' });
      }
      return await fn(req, ipHash);
    } catch (err) {
      if (err instanceof HttpError) return json(req, err.status, { error: err.code });
      log('internal error', err);
      return json(req, 500, { error: 'internal' });
    }
  };
}

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/**
 * Reduces an origin setting to scheme://host[:port], so common mistakes such as
 * "https://user.github.io/math-fps/" or uppercase letters still match the browser's Origin header.
 */
export function normalizeOrigin(value) {
  const v = String(value ?? '').trim();
  if (v === '*') return '*';
  try {
    return new URL(v).origin.toLowerCase();
  } catch {
    return v.replace(/\/+$/, '').toLowerCase();
  }
}

function normalizeClass(code) {
  return typeof code === 'string' ? code.normalize('NFKC').trim().toUpperCase() : '';
}

function publicRow(r) {
  return { nickname: r.nickname, score: r.score, wave: r.wave, mode: r.mode, createdAt: r.created_at };
}
