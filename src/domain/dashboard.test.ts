import { describe, expect, it } from 'vitest';
import {
  assetBreakdown, expectedIncome, flowGroupOf, incomeSpendTrend, leftoverForecast, monthIncome, moneyFlow, monthSpentSummary,
} from './dashboard';
import { latestAssetSnapshot } from './bankImport';
import { autoTransferId } from './ids';
import { computeLiving } from './living';
import { account, emptyLedger, expense, fixed, rule, transfer } from './_fixtures';
import type { AssetSnapshotRow, IncomePlan } from './types';

const TODAY = '2026-11-20';
const IN = 'acc-income';
const LIV = 'acc-fixed';
const EV = 'acc-event';
const RES = 'acc-reservoir';
const ALW = 'acc-allowance';

function plan(p: Partial<IncomePlan> & Pick<IncomePlan, 'amount'>): IncomePlan {
  return {
    id: 'plan-a', personName: '가나', personEmail: null, dayOfMonth: 10, accountId: IN, startMonth: '2026-01', endMonth: null, memo: '', deleted: false,
    ...p,
  } as IncomePlan;
}

/** 지어낸 예시: 월급통장 → 생활비 · 이벤트 · 저수지, 지출 몇 건 */
function ledger() {
  return emptyLedger({
    accounts: [account('income'), account('fixed'), account('event'), account('reservoir'), account('allowance')],
    categories: [
      { id: 'cat-food', name: '식비', order: 0, deleted: false } as never,
      { id: 'cat-cafe', name: '카페', order: 1, deleted: false } as never,
      { id: 'cat-gift', name: '선물', order: 2, deleted: false } as never,
    ],
    incomePlans: [plan({ id: 'plan-a', personName: '가나', amount: 3_000_000, dayOfMonth: 10 }), plan({ id: 'plan-b', personName: '다라', amount: 2_000_000, dayOfMonth: 25 })],
    rules: [
      rule({ id: 'r-liv', fromAccountId: IN, toAccountId: LIV, amount: 1_000_000, dayOfMonth: 10 }),
      rule({ id: 'r-ev', fromAccountId: IN, toAccountId: EV, amount: 300_000, dayOfMonth: 10 }),
      rule({ id: 'r-res', fromAccountId: IN, toAccountId: RES, amount: 500_000, dayOfMonth: 25 }),
    ],
    transfers: [
      transfer({ id: 'sal-a', kind: 'income', date: '2026-11-10', amount: 3_100_000, toAccountId: IN }),
      transfer({ id: autoTransferId('r-liv', '2026-11'), date: '2026-11-10', amount: 900_000, fromAccountId: IN, toAccountId: LIV, ruleId: 'r-liv' }),
      transfer({ id: 'sal-oct', kind: 'income', date: '2026-10-10', amount: 2_900_000, toAccountId: IN }),
    ],
    expenses: [
      expense({ date: '2026-11-02', amount: 50_000, accountId: LIV, categoryId: 'cat-food' }),
      expense({ date: '2026-11-15', amount: 10_000, accountId: LIV, categoryId: 'cat-cafe' }),
      expense({ date: '2026-11-18', amount: 100_000, accountId: EV, categoryId: 'cat-gift' }),
      expense({ date: '2026-11-19', amount: 20_000, accountId: ALW, categoryId: 'cat-cafe' }),
      // 오늘 뒤 · 지운 지출은 쓴 돈이 아니에요
      expense({ date: '2026-11-28', amount: 999_000, accountId: LIV, categoryId: 'cat-food' }),
      expense({ date: '2026-11-03', amount: 777_000, accountId: LIV, categoryId: 'cat-food', deleted: true }),
      // 지난달 같은 날까지 40,000 + 그 뒤 5,000
      expense({ date: '2026-10-20', amount: 40_000, accountId: LIV, categoryId: 'cat-food' }),
      expense({ date: '2026-10-21', amount: 5_000, accountId: LIV, categoryId: 'cat-food' }),
    ],
  });
}

describe('대시보드 숫자', () => {
  it('통장 역할을 묶음으로: 생활비(fixed) · 용돈 · 이벤트 · 저수지(예전 저축투자 포함) · 그 밖', () => {
    expect(flowGroupOf('fixed')).toBe('living');
    expect(flowGroupOf('savings')).toBe('reservoir');
    expect(flowGroupOf('income')).toBe('other');
    expect(flowGroupOf(undefined)).toBe('other');
  });

  it('이번 달 쓴 돈은 오늘까지 · 지운 것 빼고, 묶음별 · 지난달 같은 날까지와 함께', () => {
    const s = monthSpentSummary(ledger(), TODAY);
    expect(s.total).toBe(180_000);
    expect(s.byGroup).toEqual({ living: 60_000, allowance: 20_000, event: 100_000, reservoir: 0, other: 0 });
    expect(s.lastMonthSoFar).toBe(40_000);
  });

  it('기대 수입: 받은 월급은 기록한 금액, 아직이면 계획 금액. 계획이 없으면 기록된 수입', () => {
    const d = ledger();
    const inc = expectedIncome(d, '2026-11');
    expect(inc.amount).toBe(3_100_000 + 2_000_000);
    expect(inc.pending).toBe(2_000_000);
    expect(inc.sources.map((s) => [s.name, s.received])).toEqual([
      ['가나 월급', true],
      ['다라 월급', false],
    ]);
    expect(monthIncome(d, '2026-11')).toBe(3_100_000);
    const noPlans = { ...d, incomePlans: [] };
    expect(expectedIncome(noPlans, '2026-11')).toMatchObject({ amount: 3_100_000, pending: 0 });
    expect(expectedIncome(noPlans, '2026-09')).toEqual({ amount: 0, pending: 0, sources: [] });
  });

  it('남을 돈 예상 = 기대 수입 − (쓴 돈 + 생활비 항목에 남은 돈 + 아직 안 나간 고정비)', () => {
    const d = ledger();
    d.fixedExpenses.push(
      fixed({ id: 'liv-food', name: '식비', amount: 300_000, accountId: LIV, kind: 'living', categoryId: 'cat-food' }),
      fixed({ id: 'bill', name: '통신비', amount: 60_000, accountId: LIV, kind: 'bill', dayOfMonth: 25, categoryId: null }),
    );
    const living = computeLiving(d, TODAY);
    const f = leftoverForecast(d, TODAY, living, null);
    const livingLeft = living.items.reduce((s, i) => s + Math.max(0, i.remaining), 0);
    expect(f.spent).toBe(180_000);
    expect(f.planned).toBe(livingLeft + 60_000);
    expect(f.outflow).toBe(f.spent + f.planned);
    expect(f.leftover).toBe(5_100_000 - f.outflow);
  });

  it('돈 흐름: 배분은 기록된 이체(없으면 규칙 금액), 묶음 → 쓴 곳 띠의 합 = 묶음 쓴 돈', () => {
    const flow = moneyFlow(ledger(), TODAY, 2);
    expect(flow.groups.map((g) => [g.group, g.allocated, g.spent])).toEqual([
      ['living', 900_000, 60_000],
      ['allowance', 0, 20_000],
      ['event', 300_000, 100_000],
      ['reservoir', 500_000, 0],
    ]);
    expect(flow.categories.map((c) => [c.name, c.amount])).toEqual([
      ['선물', 100_000],
      ['식비', 50_000],
      ['기타', 30_000],
    ]);
    for (const g of flow.groups) {
      expect(flow.links.filter((l) => l.group === g.group).reduce((s, l) => s + l.amount, 0)).toBe(g.spent);
    }
  });

  it('12개월: 달마다 기록된 수입 · 쓴 돈 (오래된 순)', () => {
    const t = incomeSpendTrend(ledger(), '2026-11', 3);
    expect(t.map((m) => m.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(t[1]).toEqual({ month: '2026-10', income: 2_900_000, spent: 45_000, plannedIncome: 0 });
    // 이번 달 쓴 돈은 통계와 같이 그달 지출 전체 (미리 적은 것 포함)
    expect(t[2]!.income).toBe(3_100_000);
  });

  it('12개월: 수입 기록이 없는 달은 (지출이 있거나 이번 달이면) 계획한 수입을 대신 보여요', () => {
    const d = ledger();
    const noIncome = { ...d, transfers: d.transfers.filter((t) => t.kind !== 'income') };
    const t = incomeSpendTrend(noIncome, '2026-11', 3);
    // 9월: 지출도 수입도 없음 → 채우지 않아요
    expect(t[0]).toMatchObject({ month: '2026-09', income: 0, plannedIncome: 0 });
    // 10월: 지출만 있음 → 계획한 수입 (300만 + 200만)
    expect(t[1]).toMatchObject({ month: '2026-10', income: 0, plannedIncome: 5_000_000 });
    // 이번 달
    expect(t[2]).toMatchObject({ month: '2026-11', income: 0, plannedIncome: 5_000_000 });
  });

  it('자산 · 대출: 종류별로 묶고 큰 순, 많으면 그 밖으로', () => {
    const row = (group: AssetSnapshotRow['group'], kind: string, name: string, amount: number): AssetSnapshotRow => ({
      id: `asset:2026-11-19:${group}:${name}`, date: '2026-11-19', group, kind, name, amount, principal: null, rate: null, interest: null, deleted: false,
    });
    const snap = latestAssetSnapshot({
      assets: [
        row('자산', '자유입출금', '가', 1_000_000),
        row('자산', '자유입출금', '나', 500_000),
        row('자산', '저축성', '다', 3_000_000),
        row('자산', '자동차', '라', 2_000_000),
        row('자산', '보험', '마', 300_000),
        row('자산', '기타', '바', 200_000),
        row('투자', '주식', '사', 800_000),
        row('부채', '학자금대출', '아', 1_200_000),
      ],
    })!;
    const b = assetBreakdown(snap, 3);
    expect(b.assets.map((l) => [l.label, l.amount, l.count])).toEqual([
      ['저축성', 3_000_000, 1],
      ['자동차', 2_000_000, 1],
      ['자유입출금', 1_500_000, 2],
      ['그 밖 자산', 500_000, 2],
    ]);
    expect(b.debts).toEqual([{ label: '학자금대출', amount: 1_200_000, count: 1 }]);
    expect(b.investments).toBe(800_000);
  });
});
