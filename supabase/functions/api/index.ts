// Supabase Edge Function `api` — wires the shared handler to Supabase (Postgres) and Deno.
// Deploy:  supabase functions deploy api --no-verify-jwt
// Secrets: supabase secrets set IP_HASH_SALT=<random string> ALLOWED_ORIGINS=https://<user>.github.io
//          TEACHER_INVITE_CODE=<optional; when set, teachers need it to create a class>
// (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.)

import { createClient } from '@supabase/supabase-js';
import * as OpenCC from 'opencc-js';
import { createHandler } from '../_shared/handler.js';
import { randomSeed } from '../_shared/game/rng.js';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
);

const salt = Deno.env.get('IP_HASH_SALT') ?? '';
if (!salt) console.warn('IP_HASH_SALT is not set');

const allowedOrigins = (Deno.env.get('ALLOWED_ORIGINS') ?? '*')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const toSimplified = OpenCC.Converter({ from: 'tw', to: 'cn' });

function must<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data;
}

async function hashIp(ip: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

const db = {
  async rateLimit(key: string, limit: number, windowSec: number) {
    return must(await supabase.rpc('hit_rate_limit', { p_key: key, p_limit: limit, p_window_seconds: windowSec })) as boolean;
  },
  async wordLists() {
    const banned = must(await supabase.from('banned_words').select('word').limit(20000)) as { word: string }[];
    const allowed = must(await supabase.from('allowed_words').select('word').limit(20000)) as { word: string }[];
    return { banned: banned.map((r) => r.word), allowed: allowed.map((r) => r.word) };
  },
  async activeClass(code: string) {
    const rows = must(
      await supabase
        .from('classes')
        .select('label')
        .eq('code', code)
        .eq('is_active', true)
        .gt('expires_at', new Date().toISOString())
        .limit(1),
    ) as { label: string }[];
    return rows[0] ?? null;
  },
  async createSession(row: Record<string, unknown>) {
    return must(await supabase.from('game_sessions').insert(row).select('id').single()) as { id: string };
  },
  async getSession(id: string) {
    const rows = must(
      await supabase
        .from('game_sessions')
        .select('id, seed, mode, nickname, class_code, started_at, status')
        .eq('id', id)
        .limit(1),
    ) as Record<string, unknown>[];
    return rows[0] ?? null;
  },
  async finalizeSession(
    id: string,
    accepted: boolean,
    reason: string | null,
    r: { score: number; wave: number; solved: number; wrong: number; durationMs: number; stats?: unknown } | null,
  ) {
    return must(
      await supabase.rpc('finalize_session', {
        p_session_id: id,
        p_accepted: accepted,
        p_reason: reason,
        p_score: r?.score ?? null,
        p_wave: r?.wave ?? null,
        p_solved: r?.solved ?? null,
        p_wrong: r?.wrong ?? null,
        p_duration_ms: r?.durationMs ?? null,
        p_stats: r?.stats ?? null,
      }),
    ) as string;
  },
  async leaderboard(scope: string, mode: string | null, cls: string | null, limit: number) {
    return must(
      await supabase.rpc('leaderboard', { p_scope: scope, p_mode: mode, p_class: cls, p_limit: limit }),
    ) as Record<string, unknown>[];
  },
  async rankOf(score: number, nickname: string, scope: string, cls: string | null) {
    return must(
      await supabase.rpc('rank_of', { p_score: score, p_nickname: nickname, p_scope: scope, p_class: cls }),
    ) as number;
  },
  async createClass(label: string, expiresAt: string, keyHash: string, ipHash: string) {
    return must(
      await supabase.rpc('create_class', {
        p_label: label,
        p_expires_at: expiresAt,
        p_teacher_key_hash: keyHash,
        p_creator_ip_hash: ipHash,
      }),
    ) as string;
  },
  async classForTeacher(code: string) {
    const rows = must(
      await supabase
        .from('classes')
        .select('code, label, is_active, expires_at, teacher_key_hash')
        .eq('code', code)
        .limit(1),
    ) as { code: string; label: string; is_active: boolean; expires_at: string; teacher_key_hash: string | null }[];
    return rows[0] ?? null;
  },
  async classScores(code: string, since: string | null, limit: number) {
    let q = supabase
      .from('scores')
      .select('nickname, score, wave, solved, wrong, mode, stats, created_at')
      .eq('class_code', code)
      .eq('is_hidden', false)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (since) q = q.gte('created_at', since);
    return must(await q) as Record<string, unknown>[];
  },
  async updateClass(code: string, patch: { is_active?: boolean; expires_at?: string }) {
    must(await supabase.from('classes').update(patch).eq('code', code));
  },
  async ping() {
    must(await supabase.from('classes').select('code', { head: true, count: 'exact' }).limit(1));
  },
};

const handle = createHandler({
  db,
  toSimplified,
  randomSeed,
  hashIp,
  allowedOrigins,
  teacherInviteCode: Deno.env.get('TEACHER_INVITE_CODE') ?? '',
  log: (...a: unknown[]) => console.log(...a),
});

Deno.serve(handle);
