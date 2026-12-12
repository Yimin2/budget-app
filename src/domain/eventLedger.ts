/**
 * 이벤트 화면 (PLAN 0장, 2026-12-12): 통장 잔액 없이 '달별 이벤트 지출'과 '앞으로 나갈 돈'만 셈해요.
 * 이벤트 지출 = 이벤트통장 지출 · 여행 · 일정에 묶은 지출 · 청구.
 * 앞으로 나갈 돈 = 아직 안 한 예정 일정(반복은 펼쳐서) + 여행의 남은 예산(떠나는 달)
 */
import { addMonths, compareMonth, monthOf } from './dates';
import { expandOccurrences } from './events';
import { tripStatuses } from './trips';
import type { Expense, ISODate, LedgerData, Won, YearMonth } from './types';

export function isEventExpense(data: Pick<LedgerData, 'accounts'>, e: Expense): boolean {
  if (e.deleted) return false;
  if (e.tripId || e.eventId || e.paidBy) return true;
  return data.accounts.some((a) => a.id === e.accountId && a.role === 'event');
}

export interface EventMonth {
  month: YearMonth;
  total: Won;
  /** 그달 이벤트 지출 (새것부터) */
  expenses: Expense[];
}

/** 달별 이벤트 지출 (최근 달부터). 지출이 없는 달은 빼요 */
export function eventLedgerMonths(data: LedgerData): EventMonth[] {
  const by = new Map<YearMonth, EventMonth>();
  for (const e of data.expenses) {
    if (!isEventExpense(data, e)) continue;
    const m = monthOf(e.date);
    const g = by.get(m) ?? { month: m, total: 0, expenses: [] };
    g.total += e.amount;
    g.expenses.push(e);
    by.set(m, g);
  }
  const out = [...by.values()].sort((a, b) => compareMonth(b.month, a.month));
  for (const g of out) g.expenses.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return out;
}

export interface UpcomingItem {
  kind: 'event' | 'trip';
  id: string;
  name: string;
  date: ISODate;
  amount: Won;
}

export interface UpcomingMonth {
  month: YearMonth;
  total: Won;
  items: UpcomingItem[];
}

/** 이번 달부터 months 달 동안 달마다 나갈 돈 (예정 일정 + 여행 남은 예산). 나갈 돈이 없는 달도 0 으로 넣어요 */
export function upcomingByMonth(data: LedgerData, today: ISODate, months = 12): UpcomingMonth[] {
  const from = monthOf(today);
  const to = addMonths(from, months - 1);
  const list: UpcomingMonth[] = [];
  for (let i = 0; i < months; i++) list.push({ month: addMonths(from, i), total: 0, items: [] });
  const put = (it: UpcomingItem) => {
    const g = list.find((x) => x.month === monthOf(it.date));
    if (!g || it.amount <= 0) return;
    g.items.push(it);
    g.total += it.amount;
  };
  for (const ev of data.events) {
    if (ev.deleted || ev.status !== 'planned') continue;
    for (const o of expandOccurrences(ev, from, to)) {
      if (o.date < today) continue;
      put({ kind: 'event', id: `${o.id}@${o.date}`, name: o.name, date: o.date, amount: o.amount });
    }
  }
  for (const s of tripStatuses(data, today)) {
    const t = s.trip;
    const end = t.endDate < t.startDate ? t.startDate : t.endDate;
    if (end < today || s.remaining <= 0) continue;
    const date = t.startDate < today ? today : t.startDate;
    put({ kind: 'trip', id: t.id, name: t.name, date, amount: s.remaining });
  }
  for (const g of list) g.items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return list;
}
