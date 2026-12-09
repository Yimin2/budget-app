import { account, emptyLedger, expense, transfer } from './_fixtures';
import { assetAccountChoices, linkedAssetBalance } from './bankImport';
import { accountBalance, adjustmentDelta, allBalances } from './balances';

describe('balances', () => {
  const fixedAcc = account('fixed', { openingBalance: 1_000_000, openingDate: '2026-11-01' });
  const event = account('event', { openingBalance: 100_000, openingDate: '2026-11-01' });
  const gone = account('other', { id: 'gone', deleted: true });
  const data = emptyLedger({
    accounts: [fixedAcc, event, gone],
    transfers: [
      transfer({ date: '2026-11-01', amount: 300_000, fromAccountId: fixedAcc.id, toAccountId: event.id }),
      transfer({ date: '2026-11-05', amount: 50_000, toAccountId: fixedAcc.id, kind: 'income' }),
      transfer({ date: '2026-11-06', amount: 1_000, toAccountId: fixedAcc.id, deleted: true }),
      transfer({ date: '2026-11-07', amount: 7_000, toAccountId: fixedAcc.id, status: 'planned' }),
      transfer({ date: '2026-10-31', amount: 9_999, toAccountId: fixedAcc.id }), // 시작일 이전
      transfer({ date: '2026-11-08', amount: 20_000, fromAccountId: fixedAcc.id, kind: 'adjustment' }),
    ],
    expenses: [
      expense({ date: '2026-11-03', amount: 10_000, accountId: fixedAcc.id }),
      expense({ date: '2026-11-03', amount: 5_000, accountId: fixedAcc.id, deleted: true }),
      expense({ date: '2026-11-20', amount: 70_000, accountId: fixedAcc.id }), // asOf 이후
    ],
  });

  it('computes balance with done, non-deleted rows in range', () => {
    expect(accountBalance(data, fixedAcc.id, '2026-11-10')).toBe(1_000_000 - 300_000 + 50_000 - 20_000 - 10_000);
    expect(accountBalance(data, event.id, '2026-11-10')).toBe(400_000);
    expect(accountBalance(data, fixedAcc.id, '2026-11-30')).toBe(720_000 - 70_000);
    expect(accountBalance(data, 'missing', '2026-11-10')).toBe(0);
  });
  it('allBalances skips deleted accounts', () => {
    const all = allBalances(data, '2026-11-10');
    expect(Object.keys(all).sort()).toEqual([event.id, fixedAcc.id].sort());
  });
  it('adjustmentDelta', () => {
    expect(adjustmentDelta(data, event.id, 450_000, '2026-11-10')).toBe(50_000);
    expect(adjustmentDelta(data, event.id, 380_000, '2026-11-10')).toBe(-20_000);
    expect(adjustmentDelta(data, event.id, 400_000, '2026-11-10')).toBe(0);
  });
});

describe('뱅크샐러드 자산현황과 이은 통장', () => {
  const snap = (date: string, name: string, amount: number, group: '자산' | '부채' | '투자' = '자산') => ({
    id: `as-${date}-${name}`, date, group, kind: '자유입출금', name, amount, principal: null, rate: null, interest: null, deleted: false,
  });
  const ev = account('event', { openingBalance: 100_000, openingDate: '2026-11-01', bankAsset: '가짜은행 통장' });
  const data = emptyLedger({
    accounts: [ev],
    expenses: [
      expense({ date: '2026-11-03', amount: 10_000, accountId: ev.id }),
      expense({ date: '2026-11-12', amount: 4_000, accountId: ev.id }), // 자산현황 다음 날 → 빼요
    ],
    assets: [snap('2026-11-05', '가짜은행 통장', 500_000), snap('2026-11-11', '가짜은행 통장', 480_000), snap('2026-11-11', '다른 통장', 1)],
  });

  it('가장 최근 자산현황 금액 + 그 다음 날부터의 기록', () => {
    expect(accountBalance(data, ev.id, '2026-11-20')).toBe(480_000 - 4_000);
  });
  it('그 전 날짜는 그 날까지의 자산현황 (없으면 기록으로 계산)', () => {
    expect(accountBalance(data, ev.id, '2026-11-08')).toBe(500_000);
    expect(accountBalance(data, ev.id, '2026-11-04')).toBe(100_000 - 10_000);
  });
  it('잇지 않았거나 이름이 없으면 기록으로 계산', () => {
    const unlinked = { ...data, accounts: [{ ...ev, bankAsset: undefined }] };
    expect(accountBalance(unlinked, ev.id, '2026-11-20')).toBe(100_000 - 14_000);
    const missing = { ...data, accounts: [{ ...ev, bankAsset: '없는 통장' }] };
    expect(accountBalance(missing, ev.id, '2026-11-20')).toBe(100_000 - 14_000);
  });
  it('고를 수 있는 통장은 마지막 기준일의 자산 줄, 이은 통장의 기준일', () => {
    expect(assetAccountChoices(data).map((c) => c.name)).toEqual(['가짜은행 통장', '다른 통장']);
    expect(linkedAssetBalance(data, ev)).toEqual({ amount: 480_000, date: '2026-11-11' });
    expect(linkedAssetBalance(data, { bankAsset: undefined })).toBeNull();
  });
});
