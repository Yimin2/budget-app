import { account, emptyLedger, fixed, rule, transfer } from './_fixtures';
import { autoTransferId } from './ids';
import { livingAllocationForMonth, livingAllocationNotes } from './livingAllocation';
import { autoRuleAmount, needBreakdownText, windowNeed } from './allocation';
import type { LedgerData, MonthEnd } from './types';

const TODAY = '2026-11-20';
const income = account('income');
const living = account('fixed', { order: 1 });
const reservoir = account('reservoir', { order: 2 });

function ledger(p: Partial<LedgerData> = {}): LedgerData {
  return emptyLedger({
    accounts: [income, living, reservoir],
    fixedExpenses: [
      fixed({ id: 'food', amount: 400_000, accountId: living.id, kind: 'living', categoryId: 'c-food' }),
      fixed({ id: 'cafe', amount: 100_000, accountId: living.id, kind: 'living', categoryId: 'c-cafe' }),
      fixed({ id: 'phone', amount: 50_000, accountId: living.id, kind: 'bill', dayOfMonth: 5 }),
    ],
    ...p,
  });
}

const monthEnd = (month: string, choice: MonthEnd['choice'], items: MonthEnd['items'], leftover: number): MonthEnd => ({
  month, leftover, choice, decidedBy: 'a@x', decidedAt: '2026-11-01T00:00:00.000Z', items, overCarried: true,
});

describe('livingAllocationForMonth — 홈 항목별 생활비의 그달 배분', () => {
  it('매달 같은 금액: 계획 = 규칙 금액, 기록이 있으면 실제로 보낸 돈과 차이', () => {
    const r = rule({ id: 'r1', fromAccountId: income.id, toAccountId: living.id, amount: 600_000, dayOfMonth: 21 });
    const d = ledger({ rules: [r], transfers: [transfer({ id: autoTransferId('r1', '2026-10'), date: '2026-10-21', amount: 580_000, fromAccountId: income.id, toAccountId: living.id, ruleId: 'r1' })] });
    const oct = livingAllocationForMonth(d, TODAY, living.id, '2026-10');
    expect(oct.planned).toBe(600_000);
    expect(oct.sent).toBe(580_000);
    expect(livingAllocationNotes(oct, TODAY)).toEqual(['10월 배분할 돈 600,000원 · 매달 같은 금액', '실제로 보낸 돈 580,000원 · 계획보다 20,000원 덜 보냈어요']);
    // 이번 달은 아직 기록 전 (21일)
    const nov = livingAllocationForMonth(d, TODAY, living.id, '2026-11');
    expect(nov.sent).toBeNull();
    expect(livingAllocationNotes(nov, TODAY)).toEqual(['11월 배분할 돈 600,000원 · 매달 같은 금액']);
    // 다른 통장으로 가는 배분은 안 셈
    expect(livingAllocationForMonth(d, TODAY, reservoir.id, '2026-11').lines).toEqual([]);
  });

  it('알아서 맞추기: 계획 = windowNeed (고정비 + 생활비 항목 예산), 내역을 같은 문구로', () => {
    const r = rule({ id: 'r2', fromAccountId: income.id, toAccountId: living.id, amount: 0, dayOfMonth: 1, kind: 'auto' });
    const d = ledger({ rules: [r] });
    const dec = livingAllocationForMonth(d, TODAY, living.id, '2026-12');
    const need = windowNeed(d, living.id, '2026-12-01', 1);
    expect(dec.planned).toBe(autoRuleAmount(d, r, '2026-12-01'));
    expect(dec.planned).toBe(550_000);
    expect(dec.lines[0]!.need).toEqual(need);
    expect(livingAllocationNotes(dec, TODAY)[0]).toBe(`12월 배분할 돈 550,000원 = ${needBreakdownText(need)}`);
  });

  it('앞 달 월말: 남은 돈은 고른 곳(넘기기 · 저수지 · 개인 지출용), 넘친 돈은 그달 예산에서 빠져요', () => {
    const r = rule({ id: 'r1', fromAccountId: income.id, toAccountId: living.id, amount: 600_000, dayOfMonth: 1 });
    const items = [
      { categoryId: 'c-food', leftover: 80_000 },
      { categoryId: 'c-cafe', leftover: -30_000 },
    ];
    const carry = livingAllocationForMonth(ledger({ rules: [r], monthEnds: [monthEnd('2026-11', 'carryover', items, 80_000)] }), TODAY, living.id, '2026-12');
    expect(carry.carry).toEqual({ month: '2026-11', choice: 'carryover', leftover: 80_000, over: 30_000 });
    // 배분 금액은 월말과 상관없어요
    expect(carry.planned).toBe(600_000);
    expect(livingAllocationNotes(carry, TODAY)).toEqual([
      '12월 배분할 돈 600,000원 · 매달 같은 금액',
      '11월 남은 돈 80,000원은 12월로 넘겼어요',
      '11월 넘은 돈 30,000원은 12월 예산에서 빼요',
    ]);
    const res = livingAllocationForMonth(ledger({ monthEnds: [monthEnd('2026-09', 'reservoir', items, 80_000)] }), TODAY, living.id, '2026-10');
    expect(livingAllocationNotes(res, TODAY)).toEqual(['9월 남은 돈 80,000원은 저수지로 보냈어요', '9월 넘은 돈 30,000원은 10월 예산에서 뺐어요']);
    const allow = livingAllocationForMonth(ledger({ monthEnds: [monthEnd('2026-10', 'allowance', [items[0]!], 80_000)] }), TODAY, living.id, '2026-11');
    expect(livingAllocationNotes(allow, TODAY)).toEqual(['10월 남은 돈 80,000원은 개인 지출용으로 보냈어요']);
    // 처리 전(pending)이거나 다른 통장 몫이면 없음
    expect(livingAllocationForMonth(ledger({ monthEnds: [monthEnd('2026-10', 'pending', items, 80_000)] }), TODAY, living.id, '2026-11').carry).toBeNull();
    expect(livingAllocationForMonth(ledger({ monthEnds: [monthEnd('2026-10', 'carryover', items.map((i) => ({ ...i, accountId: 'other' })), 80_000)] }), TODAY, living.id, '2026-11').carry).toBeNull();
  });

  it('배분도 월말도 없으면 줄이 없어요', () => {
    expect(livingAllocationNotes(livingAllocationForMonth(ledger(), TODAY, living.id, '2026-11'), TODAY)).toEqual([]);
  });
});
