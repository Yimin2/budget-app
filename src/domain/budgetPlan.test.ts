import { describe, expect, it } from 'vitest';
import { emptyLedger } from './_fixtures';
import { budgetMonthPlan, isLineActive, lineAmount, prevMonth, transferDays } from './budgetPlan';
import type { BudgetGroup, BudgetLine } from './types';

const group = (id: string, kind: 'in' | 'out', day: number, order = 0): BudgetGroup => ({ id, name: id, icon: '', kind, day, order, deleted: false });
const line = (id: string, groupId: string, who: string, amount: number, extra: Partial<BudgetLine> = {}): BudgetLine => ({
  id, groupId, section: 'spend', name: id, who, due: '', memo: '', amount, startMonth: '2026-11', endMonth: null, monthAmounts: {}, order: 0, deleted: false,
  ...extra,
});

describe('한 달 예산표', () => {
  it('그달 금액: 시작 · 종료월, 이번 달만 금액', () => {
    const l = line('a', 'g', '함께', 100, { startMonth: '2026-11', endMonth: '2027-01', monthAmounts: { '2026-12': 70 } });
    expect(isLineActive(l, '2026-10')).toBe(false);
    expect(isLineActive(l, '2027-02')).toBe(false);
    expect(lineAmount(l, '2026-11')).toBe(100);
    expect(lineAmount(l, '2026-12')).toBe(70);
    expect(prevMonth('2027-01')).toBe('2026-12');
  });

  it('합계 · 고정비 · 남는 돈, [이체하기]는 이체일별 · 사람이 둘 이상이면 사람마다 한 줄', () => {
    const data = emptyLedger({
      budgetGroups: [group('월급', 'in', 21), group('생활비', 'out', 21, 1), group('투자', 'out', 25, 2)],
      budgetLines: [
        line('m', '월급', '민구', 3_000_000),
        line('통신비', '생활비', '민구', 90_000, { section: 'fixed' }),
        line('보험', '생활비', '기쁜', 120_000, { section: 'fixed' }),
        line('식비', '생활비', '함께', 600_000),
        line('주식', '투자', '함께', 700_000),
      ],
      budgetSent: [{ id: 'sent:2026-12:투자:', month: '2026-12', groupId: '투자', who: '', amount: 700_000, sentAt: null, deleted: false }],
    });
    const plan = budgetMonthPlan(data, '2026-12');
    expect(plan.incomeTotal).toBe(3_000_000);
    expect(plan.outTotal).toBe(1_510_000);
    expect(plan.fixedTotal).toBe(210_000);
    expect(plan.left).toBe(1_490_000);
    const days = transferDays(data, '2026-12');
    expect(days.map((d) => [d.day, d.total, d.sentCount])).toEqual([[21, 810_000, 0], [25, 700_000, 1]]);
    expect(days[0]!.rows.map((r) => [r.who, r.amount, r.fixed])).toEqual([['민구', 90_000, 90_000], ['기쁜', 120_000, 120_000], ['함께', 600_000, 0]]);
    expect(days[1]!.rows[0]!.who).toBeNull();
  });
});
