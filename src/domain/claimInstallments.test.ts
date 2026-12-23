import { describe, expect, it } from 'vitest';
import { account, emptyLedger, expense, transfer } from './_fixtures';
import { bankRowStatuses, type BankRow } from './bankImport';
import { claimInstallments, claimPartBase, claimPartText, claimParts, claimSplitError, mergeClaimParts } from './claimInstallments';
import { claimTransferId, pendingClaims } from './claims';
import type { Expense } from './types';

const base = { id: 'e1', date: '2026-10-31', amount: 1_000_000 };
const event = account('event', { id: 'event' });
const parts = (split = { months: 3, firstMonth: '2026-10' }, b = base): Expense[] =>
  claimParts(b, split).map((p) => expense({ ...p, accountId: 'event', paidBy: '가람', claimAccountId: null, claimDue: p.date, memo: '가짜 숙소' }));
const pay = (id: string) => transfer({ id: claimTransferId(id), date: '2026-10-31', amount: 1, status: 'done', fromAccountId: 'event' });

describe('청구를 매달 나눠서', () => {
  it('합계가 그대로이고 말일을 맞추고 해를 넘겨요', () => {
    const p = claimParts(base, { months: 3, firstMonth: '2026-11' });
    expect(p.map((x) => x.amount)).toEqual([333_334, 333_333, 333_333]);
    expect(p.map((x) => x.date)).toEqual(['2026-11-30', '2026-12-31', '2027-01-31']);
    expect(p[2]).toMatchObject({ id: 'inst:e1:3', installmentNo: 3, installmentCount: 3 });
    expect(claimPartBase('inst:imp:banksalad:x:1:12')).toBe('imp:banksalad:x:1');
    expect(claimPartBase('e1')).toBeNull();
    expect(claimPartText(p[0]!)).toBe('1/3');
  });

  it('입력 확인', () => {
    expect(claimSplitError(100_000, { months: 12, firstMonth: '2026-11' })).toBeNull();
    expect(claimSplitError(100_000, { months: 1, firstMonth: '2026-11' })).toContain('개월');
    expect(claimSplitError(5, { months: 12, firstMonth: '2026-11' })).toContain('금액');
  });

  it('줄 돈에는 그달까지의 몫만 나와요', () => {
    const data = emptyLedger({ accounts: [event], expenses: parts() });
    expect(pendingClaims(data, '2026-10-05').map((c) => c.expense.installmentNo)).toEqual([1]);
    expect(pendingClaims(data, '2026-11-01')).toHaveLength(2);
    expect(pendingClaims(data, '2027-05-01')).toHaveLength(3);
  });

  it('남은 횟수와 금액을 세고, 다 주면 사라져요', () => {
    const rows = parts();
    const one = emptyLedger({ accounts: [event], expenses: rows, transfers: [pay('inst:e1:1')] });
    expect(claimInstallments(one)).toMatchObject([{ baseId: 'e1', payer: '가람', count: 3, paid: 1, leftTotal: 666_666 }]);
    const all = emptyLedger({ accounts: [event], expenses: rows, transfers: rows.map((r) => pay(r.id)) });
    expect(claimInstallments(all)).toEqual([]);
  });

  it('한 번에: 하나도 안 줬으면 원래 줄을 되살리고, 준 게 있으면 남은 돈을 한 줄에 담아요', () => {
    const rows = parts();
    const original = expense({ ...base, accountId: 'event', paidBy: '가람', deleted: true });
    const fresh = mergeClaimParts(emptyLedger({ accounts: [event], expenses: [...rows, original] }), 'e1', '2026-10-31');
    expect(fresh.filter((e) => !e.deleted)).toMatchObject([{ id: 'e1', amount: 1_000_000 }]);
    const some = emptyLedger({ accounts: [event], expenses: [...rows, original], transfers: [pay('inst:e1:1')] });
    const merged = mergeClaimParts(some, 'e1', '2026-10-31');
    const live = merged.filter((e) => !e.deleted);
    expect(live).toMatchObject([{ id: 'inst:e1:2', amount: 666_666, date: '2026-10-31', installmentNo: null }]);
    const after = { ...some, expenses: some.expenses.map((e) => merged.find((m) => m.id === e.id) ?? e) };
    expect(pendingClaims(after, '2026-10-31').map((c) => c.amount)).toEqual([666_666]);
    expect(claimInstallments(after)).toEqual([]);
  });

  it('엑셀에서 온 청구를 나눈 뒤 같은 엑셀을 올려도 원래 줄이 다시 들어오지 않아요', () => {
    const id = 'imp:banksalad:abc:1';
    const rows = parts({ months: 2, firstMonth: '2026-10' }, { ...base, id });
    const row = { id, date: base.date, amount: -base.amount, content: '가짜 숙소', memo: '#청구', major: '여행', minor: '' } as BankRow;
    const original = expense({ ...base, id, accountId: 'event', deleted: true });
    expect(bankRowStatuses([row], { expenses: [...rows, original], transfers: [] }).get(id)?.status).toBe('existing');
    expect(bankRowStatuses([row], { expenses: [original], transfers: [] }).get(id)?.status).toBe('new');
  });
});
