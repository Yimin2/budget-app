import { describe, expect, it } from 'vitest';
import { emptyLedger } from './_fixtures';
import { budgetGroupView, budgetItemRows, budgetMonthPlan, firstBudgetMonth, isLineActive, lineAmount, prevMonth, transferDays } from './budgetPlan';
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

  it('같은 항목은 한 줄로 모으고, 줄일 수 있는 돈은 저축 묶음을 빼고 세요', () => {
    const data = emptyLedger({
      budgetGroups: [group('생활비', 'out', 1, 1), group('투자', 'out', 1, 2)],
      budgetLines: [
        line('a', '생활비', '민지', 100, { name: '보험', section: 'fixed', cutTo: 70 }),
        line('b', '생활비', '준호', 200, { name: '보 험', section: 'fixed', cutTo: 250 }),
        line('c', '생활비', '함께', 50, { name: '보험' }),
        line('d', '투자', '함께', 500, { cutTo: 0 }),
      ],
    });
    const rows = budgetItemRows(budgetGroupView(data, data.budgetGroups![0]!, '2026-12'));
    expect(rows.map((r) => [r.section, r.lines.length, r.total, r.cut])).toEqual([['fixed', 2, 300, 30], ['spend', 1, 50, 0]]);
    expect(budgetMonthPlan(data, '2026-12').cutTotal).toBe(30);
  });

  it('합계 · 고정비 · 남는 돈, [이체하기]는 월급날마다 고른 묶음 + 남는 돈은 저수지로', () => {
    const data = emptyLedger({
      budgetGroups: [
        group('월급', 'in', 21),
        { ...group('생활비', 'out', 1, 1), payer: '기쁜' },
        { ...group('용돈', 'out', 1, 2), payer: '민구' },
        { ...group('저수지', 'out', 25, 3), remainder: true },
        group('기타', 'out', 10, 4),
      ],
      budgetLines: [
        line('m', '월급', '민구', 2_880_000, { payDay: 25 }),
        line('k', '월급', '기쁜', 2_970_000, { payDay: 21 }),
        line('통신비', '생활비', '민구', 90_000, { section: 'fixed' }),
        line('식비', '생활비', '함께', 2_000_000),
        line('용돈', '용돈', '민구', 3_000_000),
        line('적립', '저수지', '함께', 999_999),
        line('선물', '기타', '함께', 50_000),
      ],
      budgetSent: [{ id: 'sent:2026-12:저수지:기쁜', month: '2026-12', groupId: '저수지', who: '기쁜', amount: 880_000, sentAt: null, deleted: false }],
    });
    const plan = budgetMonthPlan(data, '2026-12');
    expect(plan.incomeTotal).toBe(5_850_000);
    // 저수지 항목은 합에 넣지 않아요
    expect(plan.outTotal).toBe(5_140_000);
    expect(plan.remainder?.id).toBe('저수지');
    const days = transferDays(data, '2026-12');
    expect(days.map((d) => [d.key, d.day, d.total, d.remainder?.amount ?? null, d.over, d.count, d.sentCount])).toEqual([
      ['day:10', 10, 50_000, null, 0, 1, 0],
      ['pay:기쁜', 21, 2_090_000, 880_000, 0, 2, 1],
      ['pay:민구', 25, 3_000_000, null, 120_000, 1, 0],
    ]);
    expect(days[1]!.remainder?.who).toBe('기쁜');
    // 사람 몫이 둘 이상인 묶음은 사람마다 한 줄
    const split = transferDays(
      { ...data, budgetLines: [...data.budgetLines!, line('보험', '생활비', '기쁜', 100_000, { section: 'fixed' })] },
      '2026-12',
    ).find((d) => d.key === 'pay:기쁜')!;
    expect(split.rows.map((r) => [r.who, r.amount, r.fixed])).toEqual([['민구', 90_000, 90_000], ['기쁜', 100_000, 100_000], ['함께', 2_000_000, 0]]);
    // 지난달(11월)에도 있던 묶음은 지난달 금액, 이번 달에 새로 적은 묶음은 없음
    expect(days[1]!.rows[0]!.prevAmount).toBe(2_090_000);
    const fresh = transferDays({ ...data, budgetLines: data.budgetLines!.map((l) => ({ ...l, startMonth: '2026-12' })) }, '2026-12');
    expect(fresh.every((d) => d.rows.every((r) => r.prevAmount === null))).toBe(true);
  });

  it('새 항목 시작 달: 월급날 전이면 이번 달, 당일 · 지나면 다음 달, 다른 달을 보면 그 달', () => {
    expect(firstBudgetMonth('2026-12-17', '2026-12', 21)).toBe('2026-12');
    expect(firstBudgetMonth('2026-12-21', '2026-12', 21)).toBe('2027-01');
    expect(firstBudgetMonth('2026-12-23', '2026-12', 21)).toBe('2027-01');
    expect(firstBudgetMonth('2026-12-23', '2027-02', 21)).toBe('2027-02');
  });

  it('월급 · 남는 돈 칸이 비어 있어도: 같은 날 월급에 묶고, 저수지 묶음이 남는 돈을 받아요', () => {
    const data = emptyLedger({
      budgetGroups: [group('월급', 'in', 21), group('생활비', 'out', 21, 1), group('용돈', 'out', 25, 2), group('저수지', 'out', 25, 3)],
      budgetLines: [
        line('k', '월급', '기쁜', 3_000_000, { payDay: 21 }),
        line('m', '월급', '민구', 2_000_000, { payDay: 25 }),
        line('식비', '생활비', '함께', 1_000_000),
        line('용돈', '용돈', '민구', 500_000),
        line('적립', '저수지', '함께', 2_150_000),
      ],
    });
    const plan = budgetMonthPlan(data, '2026-12');
    expect(plan.remainder?.id).toBe('저수지');
    expect(plan.outTotal).toBe(1_500_000);
    // 월급 500만 중 지출 150만(30%) · 저축 = 남는 돈 350만(70%)
    expect(plan.shares.map((x) => [x.group.id, x.amount, Math.round(x.pct), x.saving])).toEqual([
      ['생활비', 1_000_000, 20, false],
      ['용돈', 500_000, 10, false],
      ['저수지', 3_500_000, 70, true],
    ]);
    expect([plan.spendTotal, plan.saveTotal]).toEqual([1_500_000, 3_500_000]);
    const days = transferDays(data, '2026-12');
    expect(days.map((d) => [d.key, d.total, d.remainder?.amount])).toEqual([
      ['pay:기쁜', 1_000_000, 2_000_000],
      ['pay:민구', 500_000, 1_500_000],
    ]);
  });
});
