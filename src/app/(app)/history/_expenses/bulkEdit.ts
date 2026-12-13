import { isClaimExpense, isClaimSettled, tripItemForCategory } from '@/domain';
import type { Expense, Id, LedgerData } from '@/domain/types';

/**
 * 내역에서 여러 건을 골라 한 번에 바꾸기 (청구로 · 여행에 넣기 · 청구 · 여행 빼기).
 * 바꿀 지출만 돌려줘요. 이미 보낸(지급 완료) 청구는 건드리지 않아요.
 */
export interface BulkPlan {
  changes: Expense[];
  /** 건너뛴 건수 (이미 보낸 청구 · 이미 그렇게 된 것) */
  skipped: number;
}

/** 이벤트통장 (청구는 늘 이벤트통장 지출이에요) */
export function eventAccountId(data: LedgerData): Id | null {
  return data.accounts.find((a) => !a.deleted && a.role === 'event')?.id ?? null;
}

/** 이미 보낸(지급 완료) 청구 — 고를 수 없어요 */
export function isLockedClaim(data: LedgerData, e: Expense): boolean {
  return isClaimExpense(e) && isClaimSettled(data, e.id);
}

/**
 * 청구로 바꾸기. payer = 낸 사람 이름, 또는 null 이면 지출마다 쓴 사람(spenderName) 그대로.
 * 통장은 이벤트통장으로 옮겨요.
 */
export function planClaim(
  data: LedgerData,
  list: Expense[],
  payer: string | null,
  spenderName: (e: Expense) => string,
): BulkPlan {
  const event = eventAccountId(data);
  if (!event) throw new Error('이벤트통장이 없어서 청구로 바꿀 수 없어요');
  const changes: Expense[] = [];
  let skipped = 0;
  for (const e of list) {
    const name = (payer ?? spenderName(e)).trim();
    if (isLockedClaim(data, e) || !name || (e.paidBy?.trim() === name && e.accountId === event)) {
      skipped += 1;
      continue;
    }
    changes.push({ ...e, paidBy: name, accountId: event });
  }
  return { changes, skipped };
}

/** 여행에 넣기. 항목은 카테고리 이름으로 짐작하고, 모르면 '기타' */
export function planTrip(data: LedgerData, list: Expense[], tripId: Id): BulkPlan {
  const catName = new Map(data.categories.map((c) => [c.id, c.name] as const));
  const changes: Expense[] = [];
  let skipped = 0;
  for (const e of list) {
    if (e.tripId === tripId) {
      skipped += 1;
      continue;
    }
    const item = tripItemForCategory(e.categoryId ? catName.get(e.categoryId) : null) ?? 'other';
    changes.push({ ...e, tripId, tripItem: item });
  }
  return { changes, skipped };
}

/** 청구 · 여행 빼기. 보낸 청구는 청구 표시를 그대로 두고 여행만 빼요 */
export function planClear(data: LedgerData, list: Expense[]): BulkPlan {
  const changes: Expense[] = [];
  let skipped = 0;
  for (const e of list) {
    const dropClaim = isClaimExpense(e) && !isLockedClaim(data, e);
    const dropTrip = !!e.tripId;
    if (!dropClaim && !dropTrip) {
      skipped += 1;
      continue;
    }
    changes.push({
      ...e,
      ...(dropClaim ? { paidBy: null } : {}),
      ...(dropTrip ? { tripId: null, tripItem: null } : {}),
    });
  }
  return { changes, skipped };
}
