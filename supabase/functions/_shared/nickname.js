// Nickname rules. Pure functions: the word lists and the Traditional→Simplified
// converter are passed in, so the same code runs in the Edge Function and in tests.
//
// Matching happens on a normalized form of both the nickname and every word:
//   NFKC (full-width → half-width) → lower-case → Traditional→Simplified
//   → strip spaces, punctuation, emoji and zero-width characters.
// Chinese words and latin words of 5+ letters match as substrings; short latin words
// (≤ 4 letters, e.g. "ass") only match a whole latin run, so "class" is not blocked.
// Allowed words (e.g. 幹勁, 餅乾) are cut out of the nickname before matching.

export const NICKNAME_MIN = 1;
export const NICKNAME_MAX = 10;

const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' };

/** Latin words that are offensive even inside a longer latin run. */
const STRONG_LATIN = ['fuck', 'fuk', 'fck', 'shit', 'cunt', 'bitch', 'whore', 'slut', 'porn', 'nigg', 'dick', 'penis', 'pussy'];

const IDENTITY = (s) => s;

function baseNormalize(s, toSimplified) {
  return toSimplified(String(s).normalize('NFKC').toLowerCase());
}

function stripNoise(s) {
  // keep letters, digits, CJK, bopomofo; drop everything else (spaces, punctuation, emoji, ZW chars)
  return s.replace(/[^\p{L}\p{N}]/gu, '');
}

const leet = (s) => s.replace(/[013457@$!]/g, (c) => LEET[c]);
const squeeze = (s) => s.replace(/(.)\1+/gu, '$1');

/**
 * Prepares word lists once (cache the result).
 * @param {{banned: string[], allowed: string[]}} lists
 * @param {(s: string) => string} toSimplified
 */
export function compileLists({ banned, allowed }, toSimplified = IDENTITY) {
  const cjk = new Set();
  const latinShort = new Set();
  const latinLong = new Set(STRONG_LATIN);
  for (const raw of banned) {
    const w = stripNoise(baseNormalize(raw, toSimplified));
    if (!w) continue;
    if (/^[a-z0-9]+$/.test(w)) {
      (w.length <= 4 ? latinShort : latinLong).add(w);
    } else {
      cjk.add(w);
    }
  }
  const allow = allowed
    .map((a) => stripNoise(baseNormalize(a, toSimplified)))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length); // longest first
  return { cjk: [...cjk], latinShort, latinLong: [...latinLong], allow, toSimplified };
}

/** Patterns that are never allowed regardless of word lists (personal data, links). */
function personalDataReason(nfkc) {
  const compact = nfkc.replace(/[\s\-_.]/g, '');
  if (/^\d+$/.test(compact)) return 'digits_only';
  if (/\d{7,}/.test(compact)) return 'phone_like';
  if (/[a-z][12]\d{8}/i.test(compact)) return 'id_like';
  if (/(https?:|www\.|\.com|\.tw|@)/i.test(nfkc)) return 'link_like';
  return null;
}

/**
 * @returns {{ok: true, nickname: string} | {ok: false, reason: string}}
 * `reason` is for logs only — never show it to the player.
 */
export function checkNickname(input, compiled, { max = NICKNAME_MAX } = {}) {
  if (typeof input !== 'string') return { ok: false, reason: 'not_string' };
  const nickname = input.normalize('NFKC').replace(/[​-‍﻿]/g, '').trim().replace(/\s+/g, ' ');
  const len = [...nickname].length;
  if (len < NICKNAME_MIN) return { ok: false, reason: 'empty' };
  if (len > max) return { ok: false, reason: 'too_long' };
  if (/[<>]/.test(nickname)) return { ok: false, reason: 'markup' };

  const pd = personalDataReason(nickname.toLowerCase());
  if (pd) return { ok: false, reason: pd };

  const lowered = baseNormalize(nickname, compiled.toSimplified);

  // Latin runs (before stripping, so word boundaries survive)
  const runs = (lowered.match(/[a-z0-9@$!]+/g) || []).flatMap((r) => [r, leet(r), squeeze(leet(r))]);
  for (const r of runs) {
    for (const w of compiled.latinShort) if (r === w) return { ok: false, reason: 'banned_word' };
  }

  let s = stripNoise(lowered);
  for (const a of compiled.allow) s = s.split(a).join('|');

  const variants = new Set([s, leet(s), squeeze(s), squeeze(leet(s))]);
  for (const v of variants) {
    for (const w of compiled.cjk) if (v.includes(w)) return { ok: false, reason: 'banned_word' };
    for (const w of compiled.latinLong) if (v.includes(w)) return { ok: false, reason: 'banned_word' };
  }
  return { ok: true, nickname };
}
