import { describe, expect, it } from 'vitest';
import { budgetSuggestions, findFixedCandidates } from './budgetAdvice';
import { createDemoLedger } from './defaults';
import type { Expense, LedgerData } from './types';

const TODAY = '2026-11-20';
const demo = (): LedgerData => createDemoLedger(TODAY, '2026-11-20T01:00:00.000Z', { history: true });

function expense(d: LedgerData, id: string, date: string, amount: number, memo: string, extra: Partial<Expense> = {}): Expense {
  return {
    id,
    date,
    amount,
    accountId: d.accounts.find((a) => a.role === 'fixed')!.id,
    categoryId: null,
    memo,
    eventId: null,
    fixedExpenseId: null,
    author: 'me',
    createdAt: `${date}T00:00:00.000Z`,
    updatedAt: `${date}T00:00:00.000Z`,
    deleted: false,
    ...extra,
  };
}

describe('예산 추천', () => {
  it('최근 3달 평균과 예산이 많이 다른 항목만, 차이가 큰 순으로', () => {
    const list = budgetSuggestions(demo(), TODAY);
    expect(list.map((s) => s.name)).toEqual(['교통', '생활']);
    expect(list[0]).toMatchObject({ rowId: 'demo-fixed-living-transport', budget: 20_000, average: 10_000, months: 3, direction: 'lower' });
  });

  it('[괜찮아요]로 숨긴 것 · 이번 달만 다른 금액을 적은 항목은 빼요', () => {
    const d = demo();
    d.settings.dismissedRecurring = ['bd|demo-fixed-living-transport|10000'];
    expect(budgetSuggestions(d, TODAY).map((s) => s.name)).toEqual(['생활']);
  });

  it('지난 기록이 두 달이 안 되면 알리지 않아요', () => {
    const d = demo();
    d.expenses = d.expenses.filter((e) => e.date >= '2026-10-01');
    expect(budgetSuggestions(d, TODAY)).toEqual([]);
  });
});

describe('새 고정비 찾기', () => {
  const withSubs = (): LedgerData => {
    const d = demo();
    d.expenses.push(
      expense(d, 's1', '2026-08-15', 14_900, '예시 영상 구독'),
      expense(d, 's2', '2026-09-15', 14_900, '예시 영상 구독'),
      expense(d, 's3', '2026-10-16', 14_900, '예시 영상 구독'),
      // 자주 가는 가게 (한 달에 여러 번) · 금액이 들쭉날쭉 · 두 달뿐
      expense(d, 'c1', '2026-09-03', 5_000, '예시 빵집'),
      expense(d, 'c2', '2026-09-20', 5_000, '예시 빵집'),
      expense(d, 'c3', '2026-10-03', 5_000, '예시 빵집'),
      expense(d, 'c4', '2026-11-03', 5_000, '예시 빵집'),
      expense(d, 'v1', '2026-08-10', 30_000, '예시 주유'),
      expense(d, 'v2', '2026-09-10', 80_000, '예시 주유'),
      expense(d, 'v3', '2026-10-10', 50_000, '예시 주유'),
      expense(d, 't1', '2026-09-25', 9_900, '예시 음악'),
      expense(d, 't2', '2026-10-25', 9_900, '예시 음악'),
    );
    return d;
  };

  it('세 달 넘게 비슷한 날 · 같은 금액으로 한 번씩 나간 것만 찾아요', () => {
    const list = findFixedCandidates(withSubs(), TODAY);
    expect(list.map((c) => c.name)).toEqual(['예시 영상 구독']);
    // 이번 달 15일은 지났으니 다음 달부터
    expect(list[0]).toMatchObject({ key: 'fx|예시영상구독', amount: 14_900, day: 15, months: 3, lastDate: '2026-10-16', startMonth: '2026-12' });
  });

  it('결제일이 아직 안 왔으면 이번 달부터 시작해요', () => {
    const d = withSubs();
    for (const e of d.expenses) if (e.memo === '예시 영상 구독') e.date = `${e.date.slice(0, 8)}25`;
    expect(findFixedCandidates(d, TODAY)[0]).toMatchObject({ day: 25, startMonth: '2026-11' });
  });

  it('이미 고정비에 있거나 숨긴 것은 빼요', () => {
    const d = withSubs();
    d.settings.dismissedRecurring = ['fx|예시영상구독'];
    expect(findFixedCandidates(d, TODAY)).toEqual([]);
    const d2 = withSubs();
    const bill = d2.fixedExpenses.find((f) => f.kind === 'bill')!;
    d2.fixedExpenses.push({ ...bill, id: 'sub-bill', name: '예시 영상 구독', endMonth: null });
    expect(findFixedCandidates(d2, TODAY)).toEqual([]);
  });
});
