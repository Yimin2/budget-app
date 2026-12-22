import { describe, expect, it } from 'vitest';
import { budgetPlanSpend } from './budgetSpend';
import { account, emptyLedger, expense } from './_fixtures';
import type { BudgetGroup, BudgetLine, Category } from './types';

const group = (id: string, name: string, extra: Partial<BudgetGroup> = {}): BudgetGroup => ({ id, name, icon: '', kind: 'out', day: 21, order: 0, deleted: false, ...extra });
const line = (id: string, groupId: string, name: string, amount: number, extra: Partial<BudgetLine> = {}): BudgetLine => ({
  id, groupId, name, amount, section: 'spend', who: '함께', due: '', payDay: null, memo: '', startMonth: '2026-10', endMonth: null, monthAmounts: {}, order: 0, deleted: false, ...extra,
});
const cat = (id: string, name: string): Category => ({ id, name, icon: 'dots', defaultAccountRole: 'fixed', order: 0, deleted: false });
const living = account('fixed', { id: 'acc' });
const eventAcc = account('event', { id: 'ev' });

function data(foodBudget: number) {
  return emptyLedger({
    accounts: [living, eventAcc],
    categories: [cat('food', '식비'), cat('car', '교통'), cat('home', '주거/통신'), cat('etc', '취미')],
    budgetGroups: [group('live', '생활비'), group('event', '이벤트'), group('save', '투자')],
    budgetLines: [
      line('l1', 'live', '식비 · 장보기', foodBudget),
      line('l2', 'live', '교통', 100_000, { who: '가람' }),
      line('l3', 'live', '교통', 50_000, { who: '나래' }),
      line('l4', 'live', '통신비', 80_000, { section: 'fixed' }),
      line('l5', 'live', '용돈', 300_000),
      line('l6', 'event', '적립', 600_000),
      line('l7', 'save', '주식', 700_000),
    ],
    expenses: [
      expense({ date: '2026-11-02', amount: 200_000, accountId: 'acc', categoryId: 'food' }),
      expense({ date: '2026-11-03', amount: 160_000, accountId: 'acc', categoryId: 'car' }),
      expense({ date: '2026-11-04', amount: 70_000, accountId: 'acc', categoryId: 'home' }),
      expense({ date: '2026-11-05', amount: 30_000, accountId: 'acc', categoryId: 'etc' }),
      expense({ date: '2026-11-06', amount: 900_000, accountId: 'ev', categoryId: 'etc' }),
      expense({ date: '2026-10-06', amount: 900_000, accountId: 'acc', categoryId: 'food' }),
    ],
  });
}

describe('통계의 예산 = 예산 화면에 적은 금액', () => {
  it('항목마다 예산과 쓴 돈, 이벤트 · 저축은 빼고 짝 없는 지출은 그 밖에', () => {
    const r = budgetPlanSpend(data(600_000), '2026-11')!;
    expect(r.rows.map((x) => [x.name, x.budget, x.spent, x.state])).toEqual([
      ['식비 · 장보기', 600_000, 200_000, 'ok'],
      ['교통', 150_000, 160_000, 'over'],
      ['용돈', 300_000, 0, 'ok'],
      ['고정비', 80_000, 70_000, 'ok'],
      ['그 밖 (예산에 없는 지출)', 0, 30_000, 'none'],
    ]);
    expect(r.rows.find((x) => x.name === '용돈')!.matched).toBe(false);
    expect([r.budget, r.spent, r.overCount]).toEqual([1_130_000, 460_000, 1]);
  });

  it('예산 화면에서 금액을 바꾸면 같이 바뀌어요', () => {
    expect(budgetPlanSpend(data(900_000), '2026-11')!.rows[0]!.budget).toBe(900_000);
  });

  it('예산표가 없으면 null', () => {
    expect(budgetPlanSpend(emptyLedger({}), '2026-11')).toBeNull();
  });
});
