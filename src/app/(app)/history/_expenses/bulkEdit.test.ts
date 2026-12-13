import { describe, expect, it } from 'vitest';
import { account, emptyLedger, expense, transfer } from '@/domain/_fixtures';
import { claimTransferId } from '@/domain';
import type { Category, Trip } from '@/domain/types';
import { planClaim, planClear, planTrip } from './bulkEdit';

const living = account('fixed', { id: 'living' });
const event = account('event', { id: 'event' });
const cats = [
  { id: 'c-tr', name: '교통' },
  { id: 'c-gift', name: '경조/선물' },
] as unknown as Category[];
const trip = { id: 't1', name: '제주 여행' } as Trip;

const a = expense({ id: 'a', date: '2026-12-10', amount: 120_000, accountId: 'living', categoryId: 'c-tr' });
const b = expense({ id: 'b', date: '2026-12-10', amount: 30_000, accountId: 'living', categoryId: 'c-gift' });
const sent = expense({ id: 's', date: '2026-12-01', amount: 50_000, accountId: 'event', paidBy: '민지', tripId: 't1' });
const data = emptyLedger({
  accounts: [living, event],
  categories: cats,
  trips: [trip],
  expenses: [a, b, sent],
  transfers: [transfer({ id: claimTransferId('s'), date: '2026-12-05', amount: 50_000, status: 'done' })],
});
const who = () => '준호';

describe('여러 건 한 번에 바꾸기', () => {
  it('청구로: 이벤트통장으로 옮기고, 보낸 청구는 건너뛰어요', () => {
    const plan = planClaim(data, [a, b, sent], null, who);
    expect(plan.changes.map((e) => [e.id, e.paidBy, e.accountId])).toEqual([
      ['a', '준호', 'event'],
      ['b', '준호', 'event'],
    ]);
    expect(plan.skipped).toBe(1);
    expect(planClaim(data, [a], '민지', who).changes[0]?.paidBy).toBe('민지');
  });

  it('여행에: 항목은 카테고리로 짐작하고 모르면 기타', () => {
    const plan = planTrip(data, [a, b, sent], 't1');
    expect(plan.changes.map((e) => [e.id, e.tripId, e.tripItem])).toEqual([
      ['a', 't1', 'transport'],
      ['b', 't1', 'shopping'],
    ]);
    expect(plan.skipped).toBe(1);
  });

  it('빼기: 보낸 청구는 청구를 두고 여행만 빼요', () => {
    const plan = planClear(data, [a, sent]);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({ id: 's', paidBy: '민지', tripId: null });
    expect(plan.skipped).toBe(1);
  });
});
