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
import { MODES, RULES } from './game/rules.js';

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
};

/**
 * @typedef {{score: number, wave: number, solved: number, wrong: number, durationMs: number}} RunResult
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
 */

/**
 * @param {{ db: Db, toSimplified: (s: string) => string, randomSeed: () => number,
 *           hashIp: (ip: string) => Promise<string>, now?: () => number,
 *           allowedOrigins?: string[], log?: (...a: unknown[]) => void }} deps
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

    async health(req) {
      await deps.db.ping();
      return json(req, 200, { ok: true });
    },
  };

  const GET_ROUTES = new Set(['leaderboard', 'health']);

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
