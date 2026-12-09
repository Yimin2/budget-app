import { describe, expect, it } from 'vitest';
import { applyMergeRows } from './categoryMerge';
import { bankCategoryNameFor, bankOnlyNotice, isBankCategory, planBankOnlyCategories } from './bankOnlyCategories';
import { activeLivingRows } from './living';
import { emptyLedger, event, expense, fixed } from './_fixtures';
import type { Category } from './types';

const cat = (id: string, name: string, order: number, p: Partial<Category> = {}): Category => ({
  id, name, icon: 'dots', defaultAccountRole: 'fixed', order, deleted: false, ...p,
});

describe('카테고리는 뱅크샐러드 분류만', () => {
  it('뱅크샐러드 분류 = 기본 대분류 이름이거나 엑셀에서 더한 카테고리', () => {
    expect(isBankCategory({ id: 'x', name: '카페/간식' })).toBe(true);
    expect(isBankCategory({ id: 'x', name: ' 식 비 ' })).toBe(true);
    expect(isBankCategory({ id: 'bs:새분류', name: '새분류' })).toBe(true);
    expect(isBankCategory({ id: 'x', name: '데이트' })).toBe(false);
  });

  it('예전 이름은 짝 목록 → 대분류의 한쪽 이름 → 비슷한 이름 순서로 짝을 찾고, 없으면 미분류', () => {
    expect(bankCategoryNameFor('카페')).toBe('카페/간식');
    expect(bankCategoryNameFor('외식')).toBe('식비');
    expect(bankCategoryNameFor('쇼핑')).toBe('패션/쇼핑');
    expect(bankCategoryNameFor('경조사')).toBe('경조/선물');
    expect(bankCategoryNameFor('선물')).toBe('경조/선물');
    expect(bankCategoryNameFor('큰 구매')).toBe('패션/쇼핑');
    expect(bankCategoryNameFor('주유')).toBe('자동차');
    expect(bankCategoryNameFor('숙박')).toBe('여행/숙박');
    expect(bankCategoryNameFor('통신비')).toBe('주거/통신');
    expect(bankCategoryNameFor('데이트')).toBe('미분류');
  });

  it('다른 카테고리의 지출 · 일정 · 예산을 옮기고 지운 표시만 해요. 다시 하면 할 게 없어요', () => {
    const data = emptyLedger({
      categories: [
        cat('c-food', '식비', 0),
        cat('c-cafe', '카페/간식', 1),
        cat('c-etc', '미분류', 2),
        cat('c-snack', '간식', 3),
        cat('c-date', '데이트', 4, { hidden: true }),
        cat('c-old', '예전것', 5, { deleted: true }),
      ],
      expenses: [
        expense({ id: 'e1', date: '2026-11-01', amount: 3000, accountId: 'acc-fixed', categoryId: 'c-snack' }),
        expense({ id: 'e2', date: '2026-11-02', amount: 9000, accountId: 'acc-fixed', categoryId: 'c-date' }),
        expense({ id: 'e3', date: '2026-11-03', amount: 7000, accountId: 'acc-fixed', categoryId: 'c-food' }),
      ],
      events: [event({ id: 'v1', date: '2026-12-01', amount: 50_000, accountId: 'acc-event', categoryId: 'c-date' })],
      fixedExpenses: [
        fixed({ id: 'f-cafe', kind: 'living', name: '카페/간식', amount: 50_000, accountId: 'acc-fixed', categoryId: 'c-cafe' }),
        fixed({ id: 'f-snack', kind: 'living', name: '간식', amount: 20_000, accountId: 'acc-fixed', categoryId: 'c-snack' }),
      ],
    });
    const plan = planBankOnlyCategories(data)!;
    expect(plan.moved).toEqual([
      { from: '간식', to: '카페/간식' },
      { from: '데이트', to: '미분류' },
    ]);
    expect(plan.categories.map((c) => [c.id, c.deleted])).toEqual([
      ['c-snack', true],
      ['c-date', true],
    ]);
    const next = applyMergeRows(data, plan);
    expect(next.expenses.map((e) => e.categoryId)).toEqual(['c-cafe', 'c-etc', 'c-food']);
    expect(next.events[0]!.categoryId).toBe('c-etc');
    // 간식 예산은 카페/간식 예산에 더해져요
    const living = activeLivingRows(next, '2026-11').filter((f) => f.categoryId === 'c-cafe');
    expect(living.reduce((n, f) => n + f.amount, 0)).toBe(70_000);
    expect(next.categories.filter((c) => !c.deleted).map((c) => c.name)).toEqual(['식비', '카페/간식', '미분류']);
    expect(planBankOnlyCategories(next)).toBeNull();
    expect(bankOnlyNotice(plan)).toBe('예전 카테고리를 뱅크샐러드 분류로 합쳤어요 (간식 → 카페/간식 · 데이트 → 미분류). 지난 기록과 예산은 옮겼어요');
  });

  it('합칠 뱅크샐러드 카테고리가 없으면 그대로 둬요', () => {
    const data = emptyLedger({ categories: [cat('c-date', '데이트', 0)] });
    expect(planBankOnlyCategories(data)).toBeNull();
  });
});

describe('소분류', () => {
  it('카테고리에서 쓴 적 있는 소분류를 많이 쓴 순으로', async () => {
    const { knownSubcategories } = await import('./categories');
    const ex = (categoryId: string, subcategory?: string, deleted = false) =>
      ({ ...expense({ date: '2026-11-01', amount: 1000, accountId: 'acc-fixed', categoryId }), ...(subcategory ? { subcategory } : {}), deleted });
    const list = [ex('c-food', '배달'), ex('c-food', '외식'), ex('c-food', '배달'), ex('c-food'), ex('c-cafe', '커피'), ex('c-food', '지움', true)];
    expect(knownSubcategories(list, 'c-food')).toEqual(['배달', '외식']);
    expect(knownSubcategories(list, null)).toEqual([]);
  });

  it('통계: 카테고리마다 소분류별 합계 (소분류가 없으면 빈 목록, 빈 소분류는 그 밖)', async () => {
    const { groupByCategory } = await import('./stats');
    const data = emptyLedger({ categories: [cat('c-food', '식비', 0), cat('c-cafe', '카페/간식', 1)] });
    const ex = (categoryId: string, amount: number, subcategory?: string) =>
      ({ ...expense({ date: '2026-11-01', amount, accountId: 'acc-fixed', categoryId }), ...(subcategory ? { subcategory } : {}) });
    const rows = groupByCategory(data, [ex('c-food', 9000, '배달'), ex('c-food', 3000), ex('c-food', 5000, '외식'), ex('c-cafe', 4000)]);
    expect(rows.map((r) => [r.name, r.amount, r.subs.map((x) => [x.name, x.amount])])).toEqual([
      ['식비', 17000, [['배달', 9000], ['외식', 5000], ['그 밖', 3000]]],
      ['카페/간식', 4000, []],
    ]);
  });
});
