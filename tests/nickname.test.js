import { describe, it, expect } from 'vitest';
import { checkNickname, compileLists } from '../supabase/functions/_shared/nickname.js';
import { loadLists, toSimplified } from './wordlists.js';

const compiled = compileLists(loadLists(), toSimplified);
const ok = (n) => checkNickname(n, compiled).ok;

describe('nickname filter', () => {
  it.each([
    '雷射小隊長', '星際小算神', '數學小英雄', '奶奶的好孫子', '幹勁十足', '餅乾怪獸', '能幹的小明',
    'ClassLead', 'passion', 'Button', 'Sky Walker', 'Peacock', '小乾淨', '個性小貓', '處女座阿明', 'Ace 07', 'BigBlack', 'BlackCat',
  ])('allows %s', (n) => expect(ok(n)).toBe(true));

  it.each([
    '幹', '幹你娘', '干你娘', '幹幹幹', '靠北', '靠 北', '靠-北', '機掰', '雞掰人', '賤人', '白癡', '白痴王',
    '智障', '腦殘', '去死吧', '屎', 'ㄍㄢˋ', 'ＦＵＣＫ', 'fuck', 'f u c k', 'fuuuck', 'sh1t', 'b1tch', 'ass', 'ASS 王',
    'motherfucker', 'kys', '幹勁幹',
  ])('blocks %s', (n) => expect(ok(n)).toBe(false));

  it('blocks personal data and links', () => {
    expect(ok('0912345678')).toBe(false);
    expect(ok('A123456789')).toBe(false);
    expect(ok('12345')).toBe(false);
    expect(ok('www.abc.tw')).toBe(false);
    expect(ok('a@b')).toBe(false);
  });

  it('enforces length and strips invisible characters', () => {
    expect(ok('')).toBe(false);
    expect(ok('   ')).toBe(false);
    expect(ok('一二三四五六七八九十一')).toBe(false);
    expect(ok('一二三四五六七八九十')).toBe(true);
    expect(checkNickname('  小​明  ', compiled)).toEqual({ ok: true, nickname: '小明' });
    expect(ok('<b>x</b>')).toBe(false);
  });
});
