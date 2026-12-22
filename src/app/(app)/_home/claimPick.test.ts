import { describe, expect, it } from 'vitest';
import { pickFromBottom } from './claimPick';

const c = (id: string, amount: number) => ({ expense: { id }, amount });

describe('pickFromBottom — 전체 고르기는 밑(오래된 것)부터 70만원까지', () => {
  // 화면 순서: 최근 것이 위
  const list = [c('new', 100_000), c('mid', 300_000), c('big', 500_000), c('old', 200_000)];
  // old 20만 + big 50만 = 70만 → mid · new 는 넘어서 건너뛰어요

  it('밑에서부터 담고, 담으면 70만원을 넘는 건은 건너뛰어요', () => {
    expect([...pickFromBottom(list, new Set(), 0, 700_000)]).toEqual(['old', 'big']);
  });

  it('70만원을 딱 채우는 건 담아요', () => {
    expect([...pickFromBottom([c('a', 400_000), c('b', 300_000)], new Set(), 0, 700_000)]).toEqual(['b', 'a']);
  });

  it('이미 고른 합계부터 셈해요', () => {
    expect([...pickFromBottom(list, new Set(['big']), 500_000, 700_000)]).toEqual(['big', 'old']);
  });

  it('한도를 바꾸면 그만큼 담아요', () => {
    expect([...pickFromBottom(list, new Set(), 0, 1_000_000)]).toEqual(['old', 'big', 'mid']);
  });

  it('한 건이 70만원을 넘으면 아무것도 담지 않아요', () => {
    expect(pickFromBottom([c('x', 800_000)], new Set(), 0, 700_000).size).toBe(0);
  });
});
