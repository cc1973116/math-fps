import { readFileSync } from 'node:fs';
import * as OpenCC from 'opencc-js';

const read = (f) =>
  readFileSync(new URL(`../wordlists/${f}`, import.meta.url), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

/** Same lists the seed SQL is built from. */
export function loadLists() {
  const excluded = new Set(read('excluded.txt').map((l) => l.split('\t')[0]));
  const banned = [...read('ldnoobw-zh.txt'), ...read('ldnoobw-en.txt'), ...read('custom-tw.txt')].filter((w) => !excluded.has(w));
  return { banned, allowed: read('allowed.txt') };
}

export const toSimplified = OpenCC.Converter({ from: 'tw', to: 'cn' });
