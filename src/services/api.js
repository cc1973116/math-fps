import { RULES_VERSION } from '@game/rules.js';

// Thin client for the Supabase Edge Function `api`.
// VITE_API_BASE is the function URL, e.g. https://<ref>.supabase.co/functions/v1/api
// When it is not configured (local dev without a backend), the game runs in guest mode.

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '');
const TIMEOUT_MS = 8000;

export const apiConfigured = API_BASE !== '';

export class ApiError extends Error {
  /** @param {number} status  0 = network error / timeout */
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
  get offline() {
    return this.status === 0 || this.status >= 500;
  }
}

async function request(path, { method = 'GET', body, query } = {}) {
  if (!apiConfigured) throw new ApiError(0, 'not_configured');
  const url = new URL(`${API_BASE}/${path}`);
  if (query) for (const [k, v] of Object.entries(query)) if (v != null && v !== '') url.searchParams.set(k, v);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    throw new ApiError(0, ctrl.signal.aborted ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'http');
  return data;
}

export const api = {
  checkNickname: (nickname) => request('check-nickname', { method: 'POST', body: { nickname } }),
  checkClass: (code) => request('check-class', { method: 'POST', body: { code } }),
  startSession: (nickname, classCode, mode) =>
    request('start-session', { method: 'POST', body: { nickname, classCode, mode, rules: RULES_VERSION } }),
  submitScore: (sessionId, events) => request('submit-score', { method: 'POST', body: { sessionId, events } }),
  leaderboard: ({ scope, mode, classCode, limit = 20 }) =>
    request('leaderboard', { query: { scope, mode, class: classCode, limit } }),

  // Teacher area
  teacherConfig: () => request('teacher-config'),
  teacherCreateClass: (label, months, invite) =>
    request('teacher-create-class', { method: 'POST', body: { label, months, invite } }),
  teacherReport: (code, key, range) => request('teacher-report', { method: 'POST', body: { code, key, range } }),
  teacherUpdateClass: (code, key, action) =>
    request('teacher-update-class', { method: 'POST', body: { code, key, action } }),
};
