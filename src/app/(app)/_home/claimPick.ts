import type { Id } from '@/domain/types';

/** 예산에 이벤트 금액이 없을 때 한 번에 고를 금액 (있으면 그 금액이 한도 — eventBudgetAmount) */
export const CLAIM_PICK_CAP = 700_000;

interface Pickable {
  /** fromReservoir = 저수지에서 줄 청구 (이벤트 예산 한도에 넣지 않아요) */
  expense: { id: Id; fromReservoir?: boolean };
  amount: number;
}

/**
 * 화면 목록(최근 것이 위)의 밑에서부터, 즉 오래된 청구부터 차례로 담아요.
 * 담으면 합계가 cap 을 넘는 건은 건너뛰고 다음 건을 봐요. 이미 고른 건은 그대로 두고 그 합계부터 셈해요.
 */
export function pickFromBottom<T extends Pickable>(list: T[], picked: ReadonlySet<Id>, pickedTotal: number, cap: number): Set<Id> {
  const next = new Set(picked);
  let total = pickedTotal;
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i]!;
    if (next.has(c.expense.id)) continue;
    if (c.expense.fromReservoir) {
      next.add(c.expense.id);
      continue;
    }
    if (total + c.amount > cap) continue;
    next.add(c.expense.id);
    total += c.amount;
  }
  return next;
}
