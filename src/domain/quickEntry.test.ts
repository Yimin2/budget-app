import { describe, expect, it } from 'vitest';
import { account, emptyLedger } from './_fixtures';
import { guessQuickCategory, parseQuickEntry, quickEntrySuggestions } from './quickEntry';
import type { Category, Expense, LedgerData } from './types';

const TODAY = '2026-11-20';
const ME = 'me@x';
const YOU = 'you@x';
const MINE = 'acc-mine';
const YOURS = 'acc-yours';

const cat = (id: string, name = id, p: Partial<Category> = {}): Category =>
  ({ id, name, icon: 'dots', defaultAccountRole: 'fixed', order: 0, deleted: false, ...p }) as Category;

const CATS = [cat('food', '식비'), cat('cafe', '카페'), cat('taxi', '교통'), cat('gone', '술', { deleted: true }), cat('hid', '비밀', { hidden: true })];

let seq = 0;
function ex(p: Partial<Expense> & Pick<Expense, 'date' | 'amount'>): Expense {
  seq += 1;
  return {
    id: `e${seq}`, accountId: MINE, categoryId: 'food', memo: '점심', eventId: null, fixedExpenseId: null, author: ME,
    createdAt: `${p.date}T12:00:${String(seq % 60).padStart(2, '0')}.000Z`, updatedAt: `${p.date}T12:00:00.000Z`, deleted: false, ...p,
  };
}

function ledger(expenses: Expense[]): LedgerData {
  return emptyLedger({
    accounts: [
      account('fixed', { id: MINE, name: '생활비(나)', ownerName: '나', ownerEmail: ME, order: 0 }),
      account('fixed', { id: YOURS, name: '생활비(너)', ownerName: '너', ownerEmail: YOU, order: 1 }),
    ],
    members: [
      { email: ME, displayName: '나' },
      { email: YOU, displayName: '너' },
    ] as LedgerData['members'],
    categories: CATS,
    expenses,
  });
}

describe('한 줄 해석 (parseQuickEntry)', () => {
  it('내용 금액', () => {
    expect(parseQuickEntry('점심 12000', CATS)).toEqual({ memo: '점심', amount: 12_000, categoryId: null });
    expect(parseQuickEntry('  회사 앞   김밥  3500 ', CATS)).toEqual({ memo: '회사 앞 김밥', amount: 3_500, categoryId: null });
  });

  it('금액 내용 (금액이 먼저)', () => {
    expect(parseQuickEntry('12000 점심', CATS)).toEqual({ memo: '점심', amount: 12_000, categoryId: null });
    expect(parseQuickEntry('12000 점심 식비', CATS)).toEqual({ memo: '점심', amount: 12_000, categoryId: 'food' });
  });

  it('만 · 천 단위', () => {
    expect(parseQuickEntry('택시 1.2만', CATS).amount).toBe(12_000);
    expect(parseQuickEntry('장보기 3만원', CATS).amount).toBe(30_000);
    expect(parseQuickEntry('주차 5천', CATS).amount).toBe(5_000);
  });

  it('쉼표 · 원', () => {
    expect(parseQuickEntry('운동화 89,000원', CATS)).toEqual({ memo: '운동화', amount: 89_000, categoryId: null });
    expect(parseQuickEntry('1,250,000 노트북', CATS).amount).toBe(1_250_000);
  });

  it('맨 끝 낱말이 카테고리 이름이면 그 카테고리 (대소문자 무시, 지운 · 숨긴 카테고리는 아님)', () => {
    expect(parseQuickEntry('스타벅스 4500 카페', CATS)).toEqual({ memo: '스타벅스', amount: 4_500, categoryId: 'cafe' });
    // 카테고리가 아니면 내용에 이어 붙여요
    expect(parseQuickEntry('점심 12000 회사앞', CATS)).toEqual({ memo: '점심 회사앞', amount: 12_000, categoryId: null });
    expect(parseQuickEntry('맥주 8000 술', CATS).categoryId).toBeNull();
    expect(parseQuickEntry('선물 8000 비밀', CATS).categoryId).toBeNull();
    expect(parseQuickEntry('Bus 1250 bus', [cat('b', 'BUS')]).categoryId).toBe('b');
    // 내용이 카테고리 이름 하나뿐이면 내용으로 둬요
    expect(parseQuickEntry('4500 카페', CATS)).toEqual({ memo: '카페', amount: 4_500, categoryId: null });
  });

  it('금액이 없으면 전부 내용', () => {
    expect(parseQuickEntry('스타', CATS)).toEqual({ memo: '스타', amount: null, categoryId: null });
    expect(parseQuickEntry('만원', CATS)).toEqual({ memo: '만원', amount: null, categoryId: null });
    expect(parseQuickEntry('', CATS)).toEqual({ memo: '', amount: null, categoryId: null });
    expect(parseQuickEntry('점심 0', CATS).amount).toBeNull();
  });

  it('숫자 낱말이 여럿이면 마지막 것', () => {
    expect(parseQuickEntry('7호선 2 1250', CATS)).toEqual({ memo: '7호선 2', amount: 1_250, categoryId: null });
  });
});

describe('카테고리 짐작 (guessQuickCategory)', () => {
  it('같은 내용으로 가장 최근에 쓴 지출의 카테고리 → 내용 안의 카테고리 이름 → 없음', () => {
    const data = ledger([
      ex({ date: '2026-10-01', amount: 9_000, memo: '점심', categoryId: 'cafe' }),
      ex({ date: '2026-11-10', amount: 9_000, memo: ' 점심 ', categoryId: 'food' }),
      ex({ date: '2026-11-25', amount: 9_000, memo: '점심', categoryId: 'taxi' }), // 미래
      ex({ date: '2026-11-15', amount: 9_000, memo: '점심', categoryId: 'cafe', deleted: true }),
    ]);
    expect(guessQuickCategory(data, '점심', TODAY)).toBe('food');
    expect(guessQuickCategory(data, '동네 카페 라떼', TODAY)).toBe('cafe');
    expect(guessQuickCategory(data, '운동화', TODAY)).toBeNull();
    expect(guessQuickCategory(data, '', TODAY)).toBeNull();
  });
});

describe('자동 완성 (quickEntrySuggestions)', () => {
  const run = (data: LedgerData, query: string) => quickEntrySuggestions(data, { query, today: TODAY, meKey: ME, myLivingId: MINE });

  it('앞부분이 맞는 것 → 중간에 든 것 → 많이 쓴 순 → 최근 순, 최대 5개, 마지막 금액 · 카테고리', () => {
    const data = ledger([
      ex({ date: '2026-11-01', amount: 6_000, memo: '스타필드 주차', categoryId: 'taxi' }),
      ex({ date: '2026-11-02', amount: 4_500, memo: '스타벅스', categoryId: 'cafe' }),
      ex({ date: '2026-11-12', amount: 4_800, memo: '스타벅스 ', categoryId: 'cafe' }),
      ex({ date: '2026-11-18', amount: 5_000, memo: '동네 스타벅스', categoryId: 'cafe' }),
      ex({ date: '2026-11-03', amount: 5_000, memo: '동네 스타벅스', categoryId: 'cafe' }),
      ex({ date: '2026-11-19', amount: 5_000, memo: '동네 스타벅스', categoryId: 'cafe' }),
      ex({ date: '2026-11-04', amount: 1_000, memo: '스타1' }),
      ex({ date: '2026-11-05', amount: 1_000, memo: '스타2' }),
      ex({ date: '2026-11-06', amount: 1_000, memo: '스타3' }),
    ]);
    const out = run(data, '스타');
    expect(out).toHaveLength(5);
    // 앞부분이 맞는 것 먼저: 스타벅스(2회) → 1회짜리는 최근 순(스타3 · 스타2 · 스타필드 주차 11-01 보다 스타1 11-04 …)
    expect(out.map((s) => s.memo)).toEqual(['스타벅스', '스타3', '스타2', '스타1', '스타필드 주차']);
    expect(out[0]).toMatchObject({ amount: 4_800, categoryId: 'cafe', count: 2, lastDate: '2026-11-12' });
    // 중간에 든 것(동네 스타벅스, 3회)은 횟수가 많아도 뒤
    expect(run(data, '벅스').map((s) => s.memo)).toEqual(['동네 스타벅스', '스타벅스']);
  });

  it('나의 최근 6개월 지출만 (남의 지출 · 6개월 전 · 청구 · 자동 기록 · 빈 내용 제외), 빈 검색어는 없음', () => {
    const data = ledger([
      ex({ date: '2026-11-10', amount: 4_500, memo: '커피' }),
      ex({ date: '2026-11-10', amount: 4_500, memo: '커피콩', accountId: YOURS, author: YOU }),
      ex({ date: '2026-05-19', amount: 4_500, memo: '커피 옛날' }),
      ex({ date: '2026-05-20', amount: 4_500, memo: '커피 육개월' }),
      ex({ date: '2026-11-10', amount: 4_500, memo: '커피 청구', paidBy: '나' }),
      ex({ id: 'auto:1', date: '2026-11-10', amount: 4_500, memo: '커피 자동' }),
      ex({ date: '2026-11-10', amount: 4_500, memo: '' }),
    ]);
    expect(run(data, '커피').map((s) => s.memo)).toEqual(['커피', '커피 육개월']);
    expect(run(data, '  ')).toEqual([]);
  });
});
