import { account, emptyLedger, expense, fixed } from './_fixtures';
import {
  allowanceFillSources, allowanceTargets, decideMonthEnd, monthEndItemKey, monthEndOutcome, monthEndOverOutcome, monthEndOverText,
  monthEndSummaryText, pendingMonthEnd, splitMonthEnd, splitMonthEndOver,
} from './monthEnd';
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
  it('asks about an overspent-only month too (2026-12), null when ledger created this month', () => {
    const d = base();
    d.expenses.push(expense({ date: '2026-10-20', amount: 100_000, accountId: fixedAcc.id }));
    const p = pendingMonthEnd(d, '2026-11-02')!;
    expect(p).toMatchObject({ month: '2026-10', leftover: 0, over: -37_000 });
    // 고르지 않으면(모두 다음 달에서 빼기) 예전 자동 기록과 같아요
    const r = decideMonthEnd(d, p.month, p.leftover, 'carryover', 'a', 'NOW', p.items);
    expect(r.monthEnd).toEqual({
      month: '2026-10', leftover: 0, choice: 'carryover', decidedBy: 'a', decidedAt: 'NOW', overCarried: true, items: [{ categoryId: null, leftover: -37_000 }],
    });
    expect(r.transfers).toEqual([]);
    d.monthEnds.push(r.monthEnd);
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

describe('월말 항목마다 넘기기 · 보내기 · 안 넘기기', () => {
  const cats = [
    { id: 'food', name: '식비', icon: 'utensils', defaultAccountRole: 'fixed' as const, order: 0, deleted: false },
    { id: 'shop', name: '쇼핑', icon: 'bag', defaultAccountRole: 'fixed' as const, order: 1, deleted: false },
    { id: 'cafe', name: '카페', icon: 'coffee', defaultAccountRole: 'fixed' as const, order: 2, deleted: false },
    { id: 'gift', name: '선물', icon: 'gift', defaultAccountRole: 'fixed' as const, order: 3, deleted: false },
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
        fixed({ kind: 'living', name: '선물', amount: 40_000, accountId: fixedAcc.id, categoryId: 'gift', spread: 'monthly', startMonth: '2026-10' }),
      ],
      expenses: [
        expense({ date: '2026-10-10', amount: 268_000, accountId: fixedAcc.id, categoryId: 'food' }), // 3.2만 남음
        expense({ date: '2026-10-12', amount: 120_000, accountId: fixedAcc.id, categoryId: 'shop' }), // 2만 넘음
        expense({ date: '2026-10-14', amount: 35_000, accountId: fixedAcc.id, categoryId: 'cafe' }), // 1.5만 남음
        expense({ date: '2026-10-16', amount: 30_000, accountId: fixedAcc.id, categoryId: 'gift' }), // 1만 남음
      ],
    });
  const food = monthEndItemKey({ categoryId: 'food' });
  const cafe = monthEndItemKey({ categoryId: 'cafe' });
  const gift = monthEndItemKey({ categoryId: 'gift' });
  const nov = (d: LedgerData) => computeLiving(d, '2026-11-02').items.map((i) => [i.categoryId, i.carryIn]);
  const apply = (d: LedgerData, r: ReturnType<typeof decideMonthEnd>) => {
    d.monthEnds.push(r.monthEnd);
    d.transfers.push(...r.transfers);
    return d;
  };
  const note = (d: LedgerData) => livingAllocationNotes(livingAllocationForMonth(d, '2026-11-02', fixedAcc.id, '2026-11'), '2026-11-02');

  it('나누기: 보낼 항목 · 안 넘길 항목 · 나머지는 넘기기, 넘친 항목은 어디에도 없어요', () => {
    const p = pendingMonthEnd(ledger(), '2026-11-02')!;
    expect(p.leftover).toBe(57_000);
    const s = splitMonthEnd(p.items, [cafe, monthEndItemKey({ categoryId: 'shop' })], [gift]);
    expect([s.carried.map((i) => i.name), s.excluded.map((i) => i.name), s.kept.map((i) => i.name)]).toEqual([['식비'], ['카페'], ['선물']]);
    expect([s.carriedTotal, s.excludedTotal, s.keptTotal]).toEqual([32_000, 15_000, 10_000]);
    // 두 곳에 다 있으면 안 넘기기
    expect(splitMonthEnd(p.items, [gift], [gift]).kept.map((i) => i.name)).toEqual(['선물']);
  });

  it('모두 안 넘기기: 처리 그대로 · 이체 없음 · 다음 달 예산에 더하지 않고 넘친 항목만 빼요', () => {
    const d = ledger();
    const p = pendingMonthEnd(d, '2026-11-02')!;
    const r = decideMonthEnd(d, p.month, p.leftover, 'keep', 'a', 'NOW', p.items, [], [food, cafe, gift]);
    expect(r.monthEnd).toMatchObject({ choice: 'keep', leftover: 57_000, overCarried: true });
    expect(r.monthEnd.carried).toBeUndefined();
    expect(r.monthEnd.kept?.map((i) => [i.categoryId, i.leftover])).toEqual([['food', 32_000], ['cafe', 15_000], ['gift', 10_000]]);
    expect(r.transfers).toEqual([]);
    // 항목 키 없이 그대로를 골라도 같아요
    expect(decideMonthEnd(d, p.month, p.leftover, 'keep', 'a', 'NOW', p.items)).toEqual(r);
    apply(d, r);
    expect(nov(d)).toEqual([['food', 0], ['shop', -20_000], ['cafe', 0], ['gift', 0]]);
    expect(monthEndOutcome(r.monthEnd)).toEqual({ carried: 0, sent: 0, kept: 57_000 });
    expect(note(d)).toContain('10월 남은 돈 57,000원은 통장에 그대로 뒀어요');
    expect(pendingMonthEnd(d, '2026-11-02')).toBeNull();
  });

  it('모두 넘기기 · 모두 보내기는 지금까지와 같아요 (안넘긴항목 없음)', () => {
    const d = ledger();
    const p = pendingMonthEnd(d, '2026-11-02')!;
    const carry = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, [], []);
    expect(carry).toEqual(decideMonthEnd(d, p.month, p.leftover, 'carryover', 'a', 'NOW', p.items));
    expect(carry.monthEnd.choice).toBe('carryover');
    const send = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, [food, cafe, gift], []);
    expect(send).toEqual(decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items));
    expect(send.monthEnd.kept).toBeUndefined();
    expect(send.transfers.map((t) => t.amount)).toEqual([57_000]);
  });

  it('섞기: 넘기기 하나 · 보내기 하나 · 안 넘기기 하나 → 보낸 돈만 이체 한 건, 넘긴 항목만 다음 달에 더해요', () => {
    const d = ledger();
    const p = pendingMonthEnd(d, '2026-11-02')!;
    const r = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, [cafe], [gift]);
    expect(r.monthEnd).toMatchObject({
      choice: 'reservoir', leftover: 57_000,
      carried: [{ categoryId: 'food', leftover: 32_000 }],
      kept: [{ categoryId: 'gift', leftover: 10_000 }],
    });
    expect(r.transfers.map((t) => [t.id, t.fromAccountId, t.toAccountId, t.amount])).toEqual([['monthend:2026-10', fixedAcc.id, reservoir.id, 15_000]]);
    apply(d, r);
    expect(isCountedTransfer(d, r.transfers[0]!)).toBe(true);
    expect(nov(d)).toEqual([['food', 32_000], ['shop', -20_000], ['cafe', 0], ['gift', 0]]);
    expect(monthEndOutcome(r.monthEnd)).toEqual({ carried: 32_000, sent: 15_000, kept: 10_000 });
    expect(note(d)).toContain('10월 남은 돈 중 32,000원은 11월로, 15,000원은 저수지로, 10,000원은 그대로 뒀어요');

    // 넘기기 + 안 넘기기 (보내기 없음) → 그대로, 넘긴항목에 넘긴 항목
    const d2 = ledger();
    const r2 = decideMonthEnd(d2, p.month, p.leftover, 'keep', 'a', 'NOW', p.items, [], [gift]);
    expect(r2.monthEnd).toMatchObject({ choice: 'keep', kept: [{ categoryId: 'gift', leftover: 10_000 }] });
    expect(r2.monthEnd.carried?.map((i) => i.categoryId)).toEqual(['food', 'cafe']);
    expect(r2.transfers).toEqual([]);
    apply(d2, r2);
    expect(nov(d2)).toEqual([['food', 32_000], ['shop', -20_000], ['cafe', 15_000], ['gift', 0]]);
    expect(note(d2)).toContain('10월 남은 돈 중 47,000원은 11월로 넘기고 10,000원은 통장에 그대로 뒀어요');

    // 보내기 + 안 넘기기 (넘기기 없음)
    const r3 = decideMonthEnd(ledger(), p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, [food, cafe], [gift]);
    expect(r3.monthEnd.carried).toBeUndefined();
    expect(r3.transfers.map((t) => t.amount)).toEqual([47_000]);
    expect(monthEndSummaryText(monthEndOutcome(r3.monthEnd), '11월', '저수지')).toBe('47,000원은 저수지로 보내고 10,000원은 통장에 그대로 뒀어요');
  });

  it('예전 행은 예전 뜻 그대로 읽어요 (안넘긴항목 없음)', () => {
    expect(monthEndOutcome({ choice: 'carryover', leftover: 5000 })).toEqual({ carried: 5000, sent: 0, kept: 0 });
    expect(monthEndOutcome({ choice: 'reservoir', leftover: 5000 })).toEqual({ carried: 0, sent: 5000, kept: 0 });
    expect(monthEndOutcome({ choice: 'allowance', leftover: 5000, carried: [{ categoryId: 'a', leftover: 2000 }] })).toEqual({ carried: 2000, sent: 3000, kept: 0 });
    expect(monthEndOutcome({ choice: 'pending', leftover: 5000 })).toEqual({ carried: 0, sent: 0, kept: 0 });
    // 예전 저수지 행(넘친돈이월 없음 · 항목 없음)은 다음 달에 아무것도 더하거나 빼지 않아요
    const d = ledger();
    d.monthEnds.push({ month: '2026-10', leftover: 57_000, choice: 'reservoir', decidedBy: 'a', decidedAt: 'NOW', items: null });
    expect(nov(d).every(([, c]) => c === 0)).toBe(true);
    expect(note(d)).toContain('10월 남은 돈 57,000원은 저수지로 보냈어요');
  });

  it('다시 적어도 같은 행 키 · 같은 이체 id 라 늘어나지 않고, 처리한 달은 다시 묻지 않아요', () => {
    const d = ledger();
    const p = pendingMonthEnd(d, '2026-11-02')!;
    const a = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, [cafe], [gift]);
    const b = decideMonthEnd(d, p.month, p.leftover, 'reservoir', 'a', 'NOW', p.items, [cafe], [gift]);
    expect(b).toEqual(a);
    apply(d, a);
    expect(pendingMonthEnd(d, '2026-11-02')).toBeNull();
    expect(Object.keys(a.monthEnd).sort()).toEqual(['carried', 'choice', 'decidedAt', 'decidedBy', 'items', 'kept', 'leftover', 'month', 'overCarried']);
    expect(d.settings).toEqual(ledger().settings);
  });
});

describe('넘친 항목마다 다음 달에서 빼기 · 채우기 · 안 빼기', () => {
  const cats = [
    { id: 'food', name: '식비', icon: 'utensils', defaultAccountRole: 'fixed' as const, order: 0, deleted: false },
    { id: 'shop', name: '쇼핑', icon: 'bag', defaultAccountRole: 'fixed' as const, order: 1, deleted: false },
    { id: 'cafe', name: '카페', icon: 'coffee', defaultAccountRole: 'fixed' as const, order: 2, deleted: false },
    { id: 'gift', name: '선물', icon: 'gift', defaultAccountRole: 'fixed' as const, order: 3, deleted: false },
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
        fixed({ kind: 'living', name: '선물', amount: 40_000, accountId: fixedAcc.id, categoryId: 'gift', spread: 'monthly', startMonth: '2026-10' }),
      ],
      expenses: [
        expense({ date: '2026-10-10', amount: 268_000, accountId: fixedAcc.id, categoryId: 'food' }), // 3.2만 남음
        expense({ date: '2026-10-12', amount: 120_000, accountId: fixedAcc.id, categoryId: 'shop' }), // 2만 넘음
        expense({ date: '2026-10-14', amount: 80_000, accountId: fixedAcc.id, categoryId: 'cafe' }), // 3만 넘음
        expense({ date: '2026-10-16', amount: 50_000, accountId: fixedAcc.id, categoryId: 'gift' }), // 1만 넘음
      ],
    });
  const food = monthEndItemKey({ categoryId: 'food' });
  const shop = monthEndItemKey({ categoryId: 'shop' });
  const cafe = monthEndItemKey({ categoryId: 'cafe' });
  const gift = monthEndItemKey({ categoryId: 'gift' });
  const nov = (d: LedgerData) => computeLiving(d, '2026-11-02').items.map((i) => [i.categoryId, i.carryIn, i.monthBudget]);
  const apply = (d: LedgerData, r: ReturnType<typeof decideMonthEnd>) => {
    d.monthEnds.push(r.monthEnd);
    d.transfers.push(...r.transfers);
    return d;
  };
  const note = (d: LedgerData) => livingAllocationNotes(livingAllocationForMonth(d, '2026-11-02', fixedAcc.id, '2026-11'), '2026-11-02');
  const decide = (d: LedgerData, overflow: Parameters<typeof decideMonthEnd>[9], picked: 'carryover' | 'reservoir' | 'keep' = 'carryover', send: string[] | null = null, keep: string[] | null = null) => {
    const p = pendingMonthEnd(d, '2026-11-02')!;
    return decideMonthEnd(d, p.month, p.leftover, picked, 'a', 'NOW', p.items, send, keep, overflow);
  };

  it('나누기: 채울 항목 · 안 뺄 항목 · 나머지는 빼기, 남은 항목은 어디에도 없어요', () => {
    const p = pendingMonthEnd(ledger(), '2026-11-02')!;
    expect([p.leftover, p.over]).toEqual([32_000, -60_000]);
    const s = splitMonthEndOver(p.items, [cafe, food], [gift]);
    expect([s.subtracted.map((i) => i.name), s.filled.map((i) => i.name), s.kept.map((i) => i.name)]).toEqual([['쇼핑'], ['카페'], ['선물']]);
    expect([s.subtractedTotal, s.filledTotal, s.keptTotal]).toEqual([20_000, 30_000, 10_000]);
    expect(splitMonthEndOver(p.items, [gift], [gift]).kept.map((i) => i.name)).toEqual(['선물']);
    // 처음엔 모두 빼기
    expect(splitMonthEndOver(p.items).subtractedTotal).toBe(60_000);
  });

  it('다음 달에서 빼기만 (고르지 않음): 예전과 같아요 — 채운항목 · 안뺀항목 없이 넘친 항목을 모두 빼요', () => {
    const d = ledger();
    const r = decide(d, { fillKeys: [], keptKeys: [], fillFrom: 'reservoir' });
    expect(r).toEqual(decide(ledger(), null));
    expect(r.monthEnd.filled).toBeUndefined();
    expect(r.monthEnd.overKept).toBeUndefined();
    expect(r.monthEnd.fillFrom).toBeUndefined();
    apply(d, r);
    expect(nov(d)).toEqual([['food', 32_000, 332_000], ['shop', -20_000, 80_000], ['cafe', -30_000, 20_000], ['gift', -10_000, 30_000]]);
    expect(monthEndOverOutcome(r.monthEnd)).toEqual({ subtracted: 60_000, filled: 0, kept: 0 });
    expect(note(d)).toContain('10월 넘은 돈 60,000원은 11월 예산에서 빼요');
  });

  it('모두 채우기 (저수지): 저수지 → 생활비 통장 이체 한 건(monthend:<월>:fill), 다음 달 예산은 줄지 않아요', () => {
    const d = ledger();
    const r = decide(d, { fillKeys: [shop, cafe, gift], fillFrom: 'reservoir' });
    expect(r.monthEnd).toMatchObject({
      choice: 'carryover', fillFrom: 'reservoir',
      filled: [{ categoryId: 'shop', leftover: -20_000 }, { categoryId: 'cafe', leftover: -30_000 }, { categoryId: 'gift', leftover: -10_000 }],
    });
    expect(r.monthEnd.overKept).toBeUndefined();
    expect(r.transfer).toBeNull();
    expect(r.transfers.map((t) => [t.id, t.fromAccountId, t.toAccountId, t.amount, t.date, t.status])).toEqual([
      ['monthend:2026-10:fill', reservoir.id, fixedAcc.id, 60_000, '2026-11-01', 'done'],
    ]);
    apply(d, r);
    expect(isCountedTransfer(d, r.transfers[0]!)).toBe(true);
    expect(nov(d)).toEqual([['food', 32_000, 332_000], ['shop', 0, 100_000], ['cafe', 0, 50_000], ['gift', 0, 40_000]]);
    expect(monthEndOverOutcome(r.monthEnd)).toEqual({ subtracted: 0, filled: 60_000, kept: 0 });
    expect(note(d)).toContain('10월 넘친 60,000원은 저수지에서 채웠어요');
    expect(pendingMonthEnd(d, '2026-11-02')).toBeNull();
  });

  it('모두 안 빼기: 이체 없음 · 다음 달은 평소 예산 그대로 (넘친 돈은 통장에 마이너스로)', () => {
    const d = ledger();
    const r = decide(d, { keptKeys: [shop, cafe, gift] });
    expect(r.monthEnd.overKept?.map((i) => [i.categoryId, i.leftover])).toEqual([['shop', -20_000], ['cafe', -30_000], ['gift', -10_000]]);
    expect(r.monthEnd.filled).toBeUndefined();
    expect(r.transfers).toEqual([]);
    apply(d, r);
    expect(nov(d)).toEqual([['food', 32_000, 332_000], ['shop', 0, 100_000], ['cafe', 0, 50_000], ['gift', 0, 40_000]]);
    expect(monthEndOverOutcome(r.monthEnd)).toEqual({ subtracted: 0, filled: 0, kept: 60_000 });
    expect(note(d)).toContain('10월 넘친 60,000원은 안 뺐어요');
  });

  it('섞기: 남은 항목은 보내고 넘친 항목은 빼기 · 채우기 · 안 빼기 하나씩 — 보내는 이체와 채우는 이체 id 가 겹치지 않아요', () => {
    const d = ledger();
    const r = decide(d, { fillKeys: [cafe], keptKeys: [gift], fillFrom: 'reservoir' }, 'reservoir', [food]);
    expect(r.monthEnd).toMatchObject({
      choice: 'reservoir', leftover: 32_000, fillFrom: 'reservoir',
      filled: [{ categoryId: 'cafe', leftover: -30_000 }],
      overKept: [{ categoryId: 'gift', leftover: -10_000 }],
    });
    expect(r.transfers.map((t) => [t.id, t.fromAccountId, t.toAccountId, t.amount])).toEqual([
      ['monthend:2026-10', fixedAcc.id, reservoir.id, 32_000],
      ['monthend:2026-10:fill', reservoir.id, fixedAcc.id, 30_000],
    ]);
    expect(r.transfer?.id).toBe('monthend:2026-10');
    apply(d, r);
    expect(r.transfers.every((t) => isCountedTransfer(d, t))).toBe(true);
    expect(nov(d)).toEqual([['food', 0, 300_000], ['shop', -20_000, 80_000], ['cafe', 0, 50_000], ['gift', 0, 40_000]]);
    const o = monthEndOverOutcome(r.monthEnd);
    expect(o).toEqual({ subtracted: 20_000, filled: 30_000, kept: 10_000 });
    expect(monthEndSummaryText(monthEndOutcome(r.monthEnd), '11월', '저수지', { ...o, from: '저수지' })).toBe(
      '32,000원은 저수지로 보냈어요. 넘친 돈 중 20,000원은 11월 예산에서 빼고, 30,000원은 저수지에서 채우고, 10,000원은 안 뺐어요',
    );
    expect(note(d)).toEqual(
      expect.arrayContaining([
        '10월 남은 돈 32,000원은 저수지로 보냈어요',
        '10월 넘친 돈 중 20,000원은 11월 예산에서 빼고, 30,000원은 저수지에서 채우고, 10,000원은 안 뺐어요',
      ]),
    );

    // 남은 항목 넘기기 + 넘친 항목 채우기 하나: 이월 그대로, 채운 항목만 이체
    const d2 = ledger();
    const r2 = decide(d2, { fillKeys: [shop], fillFrom: 'reservoir' });
    expect(r2.monthEnd.choice).toBe('carryover');
    expect(r2.transfers.map((t) => [t.id, t.amount])).toEqual([['monthend:2026-10:fill', 20_000]]);
    apply(d2, r2);
    expect(nov(d2)).toEqual([['food', 32_000, 332_000], ['shop', 0, 100_000], ['cafe', -30_000, 20_000], ['gift', -10_000, 30_000]]);
    // 남은 항목 그대로 + 넘친 항목 안 빼기
    const r3 = decide(ledger(), { keptKeys: [cafe] }, 'keep', [], [food]);
    expect(r3.monthEnd).toMatchObject({ choice: 'keep', kept: [{ categoryId: 'food' }], overKept: [{ categoryId: 'cafe' }] });
    expect(r3.transfers).toEqual([]);
  });

  it('채울 곳이 없으면(저수지 없음 · 용돈 통장 없음) 채우기 항목은 다음 달에서 빼요', () => {
    const d = { ...ledger(), accounts: [fixedAcc] };
    const r = decide(d, { fillKeys: [shop], fillFrom: 'reservoir' });
    expect(r.monthEnd.filled).toBeUndefined();
    expect(r.monthEnd.fillFrom).toBeUndefined();
    expect(r.transfers).toEqual([]);
    const r2 = decide(ledger(), { fillKeys: [shop], fillFrom: null });
    expect(r2.monthEnd.filled).toBeUndefined();
    expect(allowanceFillSources(ledger(), '2026-10', pendingMonthEnd(ledger(), '2026-11-02')!.items)).toBeNull();
  });

  it('개인 용돈에서 채우기: 사람마다 주인의 용돈 통장 → 그 생활비 통장 (monthend:<월>:fill · :fill@<통장id>)', () => {
    const garam = account('fixed', { id: 'liv-g', name: '생활비(가람)', ownerName: '가람' });
    const narae = account('fixed', { id: 'liv-n', name: '생활비(나래)', order: 1, ownerName: '나래' });
    const alG = account('allowance', { id: 'al-g', name: '가람 용돈', order: 4, ownerName: '가람' });
    const alN = account('allowance', { id: 'al-n', name: '나래 용돈', order: 5, ownerName: '나래' });
    const d = emptyLedger({
      settings: { name: '테스트', kind: 'shared', sharedLedgerId: null, schemaVersion: 1, createdAt: '2026-10-01T00:00:00.000Z' },
      accounts: [garam, narae, alG, alN, reservoir],
      categories: [cats[0]!],
      fixedExpenses: [
        fixed({ kind: 'living', amount: 100_000, accountId: garam.id, categoryId: 'food', startMonth: '2026-10' }),
        fixed({ kind: 'living', amount: 100_000, accountId: narae.id, categoryId: 'food', startMonth: '2026-10' }),
      ],
      expenses: [
        expense({ date: '2026-10-05', amount: 130_000, accountId: garam.id, categoryId: 'food' }),
        expense({ date: '2026-10-06', amount: 115_000, accountId: narae.id, categoryId: 'food' }),
      ],
    });
    const p = pendingMonthEnd(d, '2026-11-02')!;
    expect([p.leftover, p.over]).toEqual([0, -45_000]);
    expect(allowanceFillSources(d, p.month, p.items)?.map((t) => [t.to, t.from.id, t.amount])).toEqual([
      ['liv-g', 'al-g', 30_000],
      ['liv-n', 'al-n', 15_000],
    ]);
    const r = decideMonthEnd(d, p.month, p.leftover, 'carryover', 'a', 'NOW', p.items, null, null, { fillKeys: p.items.map(monthEndItemKey), fillFrom: 'allowance' });
    expect(r.monthEnd.fillFrom).toBe('allowance');
    expect(r.transfers.map((t) => [t.id, t.fromAccountId, t.toAccountId, t.amount])).toEqual([
      ['monthend:2026-10:fill', 'al-g', 'liv-g', 30_000],
      ['monthend:2026-10:fill@liv-n', 'al-n', 'liv-n', 15_000],
    ]);
    apply(d, r);
    expect(r.transfers.every((t) => isCountedTransfer(d, t))).toBe(true);
    expect(computeLiving(d, '2026-11-02').monthBudget).toBe(200_000);
    expect(livingAllocationNotes(livingAllocationForMonth(d, '2026-11-02', 'liv-n', '2026-11'), '2026-11-02')).toContain(
      '10월 넘친 15,000원은 개인 용돈에서 채웠어요',
    );
    // 용돈 통장이 없는 사람이 있으면 개인 용돈은 고를 수 없어요
    expect(allowanceFillSources({ ...d, accounts: [garam, narae, alG, reservoir] }, p.month, p.items)).toBeNull();
  });

  it('예전 행(채운항목 · 안뺀항목 없음)은 넘친 항목을 모두 다음 달에서 빼요, 채우기 이체는 행에 채운 항목이 있을 때만 잔액에 들어가요', () => {
    const d = ledger();
    d.monthEnds.push({
      month: '2026-10', leftover: 32_000, choice: 'carryover', decidedBy: 'a', decidedAt: 'x', overCarried: true,
      items: [{ categoryId: 'food', leftover: 32_000 }, { categoryId: 'shop', leftover: -20_000 }, { categoryId: 'cafe', leftover: -30_000 }, { categoryId: 'gift', leftover: -10_000 }],
    });
    expect(nov(d)).toEqual([['food', 32_000, 332_000], ['shop', -20_000, 80_000], ['cafe', -30_000, 20_000], ['gift', -10_000, 30_000]]);
    expect(monthEndOverOutcome(d.monthEnds[0]!)).toEqual({ subtracted: 60_000, filled: 0, kept: 0 });
    // 넘친돈이월 없는 더 예전 저수지 행: 빼지 않아요
    expect(monthEndOverOutcome({ choice: 'reservoir', items: [{ categoryId: 'shop', leftover: -20_000 }] })).toEqual({ subtracted: 0, filled: 0, kept: 0 });
    // 행에 채운 항목이 없으면(다른 사람이 먼저 빼기로 골랐으면) 채우기 이체는 잔액에 들어가지 않아요
    const fill = decide(ledger(), { fillKeys: [shop], fillFrom: 'reservoir' }).transfers[0]!;
    d.transfers.push(fill);
    expect(isCountedTransfer(d, fill)).toBe(false);
  });

  it('다시 적어도 같은 행 · 같은 이체 id 라 늘어나지 않고, 처리한 달은 다시 묻지 않아요', () => {
    const d = ledger();
    const a = decide(d, { fillKeys: [cafe], keptKeys: [gift], fillFrom: 'reservoir' }, 'reservoir', [food]);
    const b = decide(d, { fillKeys: [cafe], keptKeys: [gift], fillFrom: 'reservoir' }, 'reservoir', [food]);
    expect(b).toEqual(a);
    expect(new Set(a.transfers.map((t) => t.id)).size).toBe(a.transfers.length);
    apply(d, a);
    expect(pendingMonthEnd(d, '2026-11-02')).toBeNull();
    // 항목별 설정은 남기지 않아요
    expect(d.settings).toEqual(ledger().settings);
  });

  it('넘친 돈 문장', () => {
    expect(monthEndOverText({ subtracted: 20_000, filled: 0, kept: 0 }, '이번 달', '저수지')).toBe('넘친 20,000원은 이번 달 예산에서 빼요');
    expect(monthEndOverText({ subtracted: 0, filled: 30_000, kept: 10_000 }, '이번 달', '개인 용돈')).toBe(
      '넘친 돈 중 30,000원은 개인 용돈에서 채우고 10,000원은 안 뺐어요',
    );
    expect(monthEndOverText({ subtracted: 0, filled: 0, kept: 0 }, '이번 달', '저수지')).toBe('');
    expect(monthEndSummaryText({ carried: 0, sent: 0, kept: 0 }, '이번 달', '저수지', { subtracted: 0, filled: 30_000, kept: 0, from: '저수지' })).toBe(
      '넘친 30,000원은 저수지에서 채웠어요',
    );
    expect(monthEndSummaryText({ carried: 5_000, sent: 0, kept: 0 }, '이번 달', '저수지')).toBe('5,000원은 이번 달로 넘겼어요');
  });
});
