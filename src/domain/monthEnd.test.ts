import { account, emptyLedger, expense, fixed } from './_fixtures';
import { allowanceTargets, autoMonthEnds, decideMonthEnd, monthEndItemKey, pendingMonthEnd, splitMonthEnd } from './monthEnd';
import { computeLiving } from './living';
import { isCountedTransfer } from './balances';
import { livingAllocationForMonth, livingAllocationNotes } from './livingAllocation';
import type { LedgerData } from './types';

const fixedAcc = account('fixed');
const reservoir = account('reservoir', { order: 1 });
const base = (): LedgerData =>
  emptyLedger({
    settings: { name: '테스트', kind: 'shared', sharedLedgerId: null, schemaVersion: 1, createdAt: '2026-10-01T00:00:00.000Z' },
    accounts: [fixedAcc, reservoir],
    fixedExpenses: [fixed({ kind: 'living', amount: 600_000, accountId: fixedAcc.id })],
    expenses: [expense({ date: '2026-10-15', amount: 537_000, accountId: fixedAcc.id })],
  });

describe('pendingMonthEnd', () => {
  it('asks about last month leftover', () => {
    expect(pendingMonthEnd(base(), '2026-11-02')).toEqual({
      month: '2026-10', leftover: 63_000, over: 0, items: [{ categoryId: null, leftover: 63_000, name: '고정', icon: 'wallet' }],
    });
  });
  it('null when decided, pending row still asks', () => {
    const d = base();
    d.monthEnds.push({ month: '2026-10', leftover: 63_000, choice: 'pending', decidedBy: null, decidedAt: null, items: null });
    expect(pendingMonthEnd(d, '2026-11-02')).not.toBeNull();
    d.monthEnds[0]!.choice = 'reservoir';
    expect(pendingMonthEnd(d, '2026-11-02')).toBeNull();
  });
  it('nothing to ask when only overspent (auto-recorded), null when ledger created this month', () => {
    const d = base();
    d.expenses.push(expense({ date: '2026-10-20', amount: 100_000, accountId: fixedAcc.id }));
    expect(pendingMonthEnd(d, '2026-11-02')).toMatchObject({ month: '2026-10', leftover: 0, over: -37_000 });
    const auto = autoMonthEnds(d, '2026-11-02', 'NOW');
    expect(auto).toEqual([
      { month: '2026-10', leftover: 0, choice: 'carryover', decidedBy: null, decidedAt: 'NOW', overCarried: true, items: [{ categoryId: null, leftover: -37_000 }] },
    ]);
    d.monthEnds.push(...auto);
    expect(pendingMonthEnd(d, '2026-11-02')).toBeNull();
    // 넘친 37,000원은 이번 달 생활비에서 빠져요
    expect(computeLiving(d, '2026-11-01').monthBudget).toBe(563_000);
    const fresh = { ...base(), settings: { ...base().settings, createdAt: '2026-11-01T00:00:00Z' } };
    expect(pendingMonthEnd(fresh, '2026-11-02')).toBeNull();
  });
});

describe('decideMonthEnd', () => {
  it('reservoir → transfer on next month 1st', () => {
    const r = decideMonthEnd(base(), '2026-12', 63_000, 'reservoir', 'minji@demo', 'NOW');
    expect(r.monthEnd).toEqual({ month: '2026-12', leftover: 63_000, choice: 'reservoir', decidedBy: 'minji@demo', decidedAt: 'NOW', items: null, overCarried: true });
    expect(r.transfer).toMatchObject({
      date: '2027-01-01', kind: 'transfer', status: 'done', fromAccountId: fixedAcc.id, toAccountId: reservoir.id, amount: 63_000,
    });
  });
  it('carryover → no transfer, next month budget increases', () => {
    const d = base();
    const r = decideMonthEnd(d, '2026-10', 63_000, 'carryover', 'a', 'NOW');
    expect(r.transfer).toBeNull();
    d.monthEnds.push(r.monthEnd);
    expect(computeLiving(d, '2026-11-01').monthBudget).toBe(663_000);
    expect(pendingMonthEnd(d, '2026-11-02')).toBeNull();
  });
  it('no reservoir account → no transfer', () => {
    const d = { ...base(), accounts: [fixedAcc] };
    expect(decideMonthEnd(d, '2026-10', 63_000, 'reservoir', 'a', 'NOW').transfer).toBeNull();
  });
});

describe('per-item month end', () => {
  const cats = [
    { id: 'food', name: '식비', icon: 'utensils', defaultAccountRole: 'fixed' as const, order: 0, deleted: false },
    { id: 'shop', name: '쇼핑', icon: 'bag', defaultAccountRole: 'fixed' as const, order: 1, deleted: false },
  ];
  const itemsLedger = (): LedgerData =>
    emptyLedger({
      settings: { name: '테스트', kind: 'shared', sharedLedgerId: null, schemaVersion: 1, createdAt: '2026-10-01T00:00:00.000Z' },
      accounts: [fixedAcc, reservoir],
      categories: cats,
      fixedExpenses: [
        fixed({ kind: 'living', name: '식비', amount: 300_000, accountId: fixedAcc.id, categoryId: 'food', startMonth: '2026-10' }),
        fixed({ kind: 'living', name: '쇼핑', amount: 100_000, accountId: fixedAcc.id, categoryId: 'shop', spread: 'monthly', startMonth: '2026-10' }),
      ],
      expenses: [
        expense({ date: '2026-10-10', amount: 250_000, accountId: fixedAcc.id, categoryId: 'food' }),
        expense({ date: '2026-10-12', amount: 120_000, accountId: fixedAcc.id, categoryId: 'shop' }),
      ],
    });

  it('pending month end: leftover is the left items only, over is the overspent items', () => {
    const p = pendingMonthEnd(itemsLedger(), '2026-11-02')!;
    expect(p.leftover).toBe(50_000);
    expect(p.over).toBe(-20_000);
    expect(p.items.map((i) => [i.name, i.leftover])).toEqual([
      ['식비', 50_000],
      ['쇼핑', -20_000],
    ]);
  });

  it('carryover adds each item leftover to the same item next month; reservoir sends only left items and still deducts overspent ones', () => {
    const d = itemsLedger();
    const p = pendingMonthEnd(d, '2026-11-02')!;
    const carry = decideMonthEnd(d, p.month, p.leftover, 'carryover', 'a', 'NOW', p.items);
    expect(carry.monthEnd.items).toEqual([
      { categoryId: 'food', leftover: 50_000 },
      { categoryId: 'shop', leftover: -20_000 },
    ]);
    d.monthEnds.push(carry.monthEnd);
    const nov = computeLiving(d, '2026-11-02');
    expect(nov.items.map((i) => [i.categoryId, i.carryIn, i.monthBudget])).toEqual([
      ['food', 50_000, 350_000],
      ['shop', -20_000, 80_000],
    ]);
    expect(nov.monthBudget).toBe(430_000);

    const d2 = itemsLedger();
    const res = decideMonthEnd(d2, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items);
    expect(res.transfer).toMatchObject({ amount: 50_000, fromAccountId: fixedAcc.id, toAccountId: reservoir.id });
    expect(res.monthEnd.items).toHaveLength(2);
    d2.monthEnds.push(res.monthEnd);
    d2.transfers.push(...res.transfers);
    const nov2 = computeLiving(d2, '2026-11-02');
    expect(nov2.items.map((i) => [i.categoryId, i.carryIn])).toEqual([
      ['food', 0],
      ['shop', -20_000],
    ]);
  });

  it('old reservoir records (no overCarried) do not deduct next month', () => {
    const d = itemsLedger();
    d.monthEnds.push({ month: '2026-10', leftover: 30_000, choice: 'reservoir', decidedBy: 'a', decidedAt: 'x', items: [{ categoryId: 'shop', leftover: -20_000 }, { categoryId: 'food', leftover: 50_000 }] });
    expect(computeLiving(d, '2026-11-02').items.every((i) => i.carryIn === 0)).toBe(true);
  });
});

describe('개인 지출용 (용돈 통장으로)', () => {
  const garam = account('fixed', { id: 'liv-g', name: '생활비(가람)', ownerName: '가람' });
  const narae = account('fixed', { id: 'liv-n', name: '생활비(나래)', order: 1, ownerName: '나래' });
  const alG = account('allowance', { id: 'al-g', name: '가람 용돈', order: 4, ownerName: '가람' });
  const alN = account('allowance', { id: 'al-n', name: '나래 용돈', order: 5, ownerName: '나래' });
  const cat = { id: 'food', name: '식비', icon: 'utensils', defaultAccountRole: 'fixed' as const, order: 0, deleted: false };
  const make = (accounts = [garam, narae, alG, alN, reservoir]): LedgerData =>
    emptyLedger({
      settings: { name: '테스트', kind: 'shared', sharedLedgerId: null, schemaVersion: 1, createdAt: '2026-10-01T00:00:00.000Z' },
      accounts,
      categories: [cat],
      fixedExpenses: [
        fixed({ kind: 'living', amount: 100_000, accountId: garam.id, categoryId: 'food', startMonth: '2026-10' }),
        fixed({ kind: 'living', amount: 100_000, accountId: narae.id, categoryId: 'food', startMonth: '2026-10' }),
      ],
      expenses: [
        expense({ date: '2026-10-05', amount: 70_000, accountId: garam.id, categoryId: 'food' }),
        expense({ date: '2026-10-06', amount: 80_000, accountId: narae.id, categoryId: 'food' }),
      ],
    });

  it('남은 돈을 통장 주인의 용돈 통장으로 한 건씩 보내요', () => {
    const d = make();
    const p = pendingMonthEnd(d, '2026-11-02')!;
    expect(allowanceTargets(d, p.month, p.items)?.map((t) => [t.from, t.to.id, t.amount])).toEqual([
      ['liv-g', 'al-g', 30_000],
      ['liv-n', 'al-n', 20_000],
    ]);
    const r = decideMonthEnd(d, p.month, p.leftover, 'allowance', 'a', 'NOW', p.items);
    expect(r.monthEnd.choice).toBe('allowance');
    expect(r.transfers.map((t) => [t.fromAccountId, t.toAccountId, t.amount, t.date])).toEqual([
      ['liv-g', 'al-g', 30_000, '2026-11-01'],
      ['liv-n', 'al-n', 20_000, '2026-11-01'],
    ]);
  });

  it('용돈 통장이 없는 사람이 있으면 고를 수 없어요', () => {
    const d = make([garam, narae, alG, reservoir]);
    const p = pendingMonthEnd(d, '2026-11-02')!;
    expect(allowanceTargets(d, p.month, p.items)).toBeNull();
  });
});

describe('월말에 그때그때 체크: 넘길 항목 · 뺀 항목', () => {
  const cats = [
    { id: 'food', name: '식비', icon: 'utensils', defaultAccountRole: 'fixed' as const, order: 0, deleted: false },
    { id: 'shop', name: '쇼핑', icon: 'bag', defaultAccountRole: 'fixed' as const, order: 1, deleted: false },
    { id: 'cafe', name: '카페', icon: 'coffee', defaultAccountRole: 'fixed' as const, order: 2, deleted: false },
  ];
  const ledger = (): LedgerData =>
    emptyLedger({
      settings: { name: '테스트', kind: 'shared', sharedLedgerId: null, schemaVersion: 1, createdAt: '2026-10-01T00:00:00.000Z' },
      accounts: [fixedAcc, reservoir],
      categories: cats,
      fixedExpenses: [
        fixed({ kind: 'living', name: '식비', amount: 300_000, accountId: fixedAcc.id, categoryId: 'food', startMonth: '2026-10' }),
        fixed({ kind: 'living', name: '쇼핑', amount: 100_000, accountId: fixedAcc.id, categoryId: 'shop', spread: 'monthly', startMonth: '2026-10' }),
        fixed({ kind: 'living', name: '카페', amount: 50_000, accountId: fixedAcc.id, categoryId: 'cafe', spread: 'monthly', startMonth: '2026-10' }),
      ],
      expenses: [
        expense({ date: '2026-10-10', amount: 268_000, accountId: fixedAcc.id, categoryId: 'food' }), // 3.2만 남음
        expense({ date: '2026-10-12', amount: 120_000, accountId: fixedAcc.id, categoryId: 'shop' }), // 2만 넘음
        expense({ date: '2026-10-14', amount: 35_000, accountId: fixedAcc.id, categoryId: 'cafe' }), // 1.5만 남음
      ],
    });
  const cafeKey = monthEndItemKey({ categoryId: 'cafe' });

  it('처음엔 모두 체크: 남은 항목은 모두 넘기고 넘친 항목은 체크 대상이 아니에요', () => {
    const p = pendingMonthEnd(ledger(), '2026-11-02')!;
    const s = splitMonthEnd(p.items);
    expect(s.carried.map((i) => i.name)).toEqual(['식비', '카페']);
    expect(s.excluded).toEqual([]);
    expect([s.carriedTotal, s.excludedTotal]).toEqual([47_000, 0]);
    // 뺀 항목 없이 저수지를 골라도 지금까지처럼 모두 넘기기 (이체 없음)
    const r = decideMonthEnd(ledger(), p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, []);
    expect(r.monthEnd.choice).toBe('carryover');
    expect(r.monthEnd.carried).toBeUndefined();
    expect(r.transfers).toEqual([]);
  });

  it('합계: 넘기는 돈 · 빼는 돈과 항목 수가 체크에 따라 바뀌어요', () => {
    const p = pendingMonthEnd(ledger(), '2026-11-02')!;
    const one = splitMonthEnd(p.items, [cafeKey]);
    expect([one.carriedTotal, one.carried.length, one.excludedTotal, one.excluded.length]).toEqual([32_000, 1, 15_000, 1]);
    const all = splitMonthEnd(p.items, p.items.map(monthEndItemKey));
    expect([all.carriedTotal, all.carried.length, all.excludedTotal]).toEqual([0, 0, 47_000]);
    // 넘친 항목 키를 넣어도 뺀 돈에 들어가지 않아요
    expect(splitMonthEnd(p.items, [monthEndItemKey({ categoryId: 'shop' })]).excludedTotal).toBe(0);
  });

  it('한 항목을 빼면 그 돈만 고른 곳으로 보내고, 나머지는 다음 달 같은 항목으로 넘겨요', () => {
    const d = ledger();
    const p = pendingMonthEnd(d, '2026-11-02')!;
    const r = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, [cafeKey]);
    expect(r.monthEnd).toMatchObject({
      month: '2026-10', leftover: 47_000, choice: 'reservoir', overCarried: true, carried: [{ categoryId: 'food', leftover: 32_000 }],
    });
    expect(r.transfers.map((t) => [t.id, t.fromAccountId, t.toAccountId, t.amount, t.date])).toEqual([
      ['monthend:2026-10', fixedAcc.id, reservoir.id, 15_000, '2026-11-01'],
    ]);
    d.monthEnds.push(r.monthEnd);
    d.transfers.push(...r.transfers);
    expect(isCountedTransfer(d, r.transfers[0]!)).toBe(true);
    expect(computeLiving(d, '2026-11-02').items.map((i) => [i.categoryId, i.carryIn])).toEqual([
      ['food', 32_000],
      ['shop', -20_000],
      ['cafe', 0],
    ]);
    expect(pendingMonthEnd(d, '2026-11-02')).toBeNull();
    // 홈에서 한 일을 보여 줘요
    const notes = livingAllocationNotes(livingAllocationForMonth(d, '2026-11-02', fixedAcc.id, '2026-11'), '2026-11-02');
    expect(notes).toContain('10월 남은 돈 중 32,000원은 11월로 넘기고 15,000원은 저수지로 보냈어요');

    // 개인 지출용도 같은 방식 (뺀 항목만 용돈 통장으로)
    const owned = account('fixed', { id: 'liv', ownerName: '가람' });
    const al = account('allowance', { id: 'al', name: '가람 용돈', order: 4, ownerName: '가람' });
    const d2: LedgerData = {
      ...ledger(),
      accounts: [owned, al, reservoir],
      fixedExpenses: ledger().fixedExpenses.map((f) => ({ ...f, accountId: owned.id })),
      expenses: ledger().expenses.map((e) => ({ ...e, accountId: owned.id })),
    };
    const p2 = pendingMonthEnd(d2, '2026-11-02')!;
    const food2 = p2.items.find((i) => i.categoryId === 'food')!;
    const r2 = decideMonthEnd(d2, p2.month, p2.leftover, 'allowance', 'a', 'NOW', p2.items, [monthEndItemKey(food2)]);
    expect(r2.monthEnd.carried?.map((i) => [i.categoryId, i.leftover])).toEqual([['cafe', 15_000]]);
    expect(r2.transfers.map((t) => [t.toAccountId, t.amount])).toEqual([['al', 32_000]]);
  });

  it('모두 빼면 예전 저수지로 보내기와 같아요 (넘긴 항목 없음)', () => {
    const d = ledger();
    const p = pendingMonthEnd(d, '2026-11-02')!;
    const r = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, p.items.map(monthEndItemKey));
    const plain = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items);
    expect(r).toEqual(plain);
    expect(r.monthEnd.carried).toBeUndefined();
  });

  it('다시 적어도 같은 행 키 · 같은 이체 id 라 늘어나지 않고, 처리한 달은 다시 묻지 않아요', () => {
    const d = ledger();
    const p = pendingMonthEnd(d, '2026-11-02')!;
    const a = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, [cafeKey]);
    const b = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, [cafeKey]);
    expect(b).toEqual(a);
    d.monthEnds.push(a.monthEnd);
    d.transfers.push(...a.transfers);
    expect(pendingMonthEnd(d, '2026-11-02')).toBeNull();
    // 체크는 그달 행에만 남고 항목별 설정은 없어요: 다음 달 월말은 다시 모두 체크로 시작
    expect(Object.keys(a.monthEnd).sort()).toEqual(['carried', 'choice', 'decidedAt', 'decidedBy', 'items', 'leftover', 'month', 'overCarried']);
    expect(d.settings).toEqual(ledger().settings);
  });
});
