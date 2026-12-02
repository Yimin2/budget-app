/**
 * 청구(돌려받기) — PLAN 4-9.
 * 누군가 이벤트에 쓸 돈을 개인 돈으로 내면, 이벤트통장이 나중에 돌려준다 (2026-12: '개인 돈으로 냈어요'는 늘 이벤트).
 * 예전 기록(생활비 · 저수지에 적은 청구)은 그대로 읽고, 돌려줄 때도 이벤트통장에서 준다 (claimPayAccountId).
 * - 지출 행에 낸 사람(paidBy) · 돌려받을 통장(claimAccountId) · 정산일(claimDue)을 적는다
 * - 돌려주면 이체 claim:<지출id> (함께 쓰는 통장 → 낸 사람 통장, 없으면 받는 통장 없이) 를 남긴다.
 *   이 이체가 있으면(지워지지 않은 완료 이체) 돌려준 것으로 본다 — 지출 행을 다시 쓰지 않아도 되고 다시 시도해도 하나만 생긴다
 * - 아직 안 돌려준 청구는 함께 쓰는 통장 잔액에서 빠지지 않고, 예측에서 정산일 달에 나갈 돈으로 잡힌다
 */
import { accountBalance, isClaimExpense } from './balances';
import { addMonths, dateInMonth, formatDateKo, isMonthActive, isValidDate, monthOf } from './dates';
import { activeAccountsSorted } from './internal';
import { withSubject } from './korean';
import { formatWon } from './money';
import { ledgerPeople, personByName } from './people';
import type { ClaimSummary, Expense, Id, ISODate, LedgerData, PendingClaim, Won } from './types';

/** 정산일을 정할 규칙이 없을 때의 기본 월급날 */
export const DEFAULT_SETTLE_DAY = 21;

/** 돌려준 이체의 결정적 id */
export function claimTransferId(expenseId: Id): string {
  return `claim:${expenseId}`;
}

/** [저수지에서 빌려 지급]한 청구의 빌린 이체 id (저수지 → 이벤트통장, settlement.ts) */
export function claimLoanTransferId(expenseId: Id): string {
  return `loan:claim:${expenseId}`;
}

/**
 * 저수지통장에서 나간 이벤트 지출인지: 통장이 저수지이고, 일정 · 여행에 묶였거나 카테고리의 기본 통장이 이벤트통장인 것.
 * 이벤트통장에 돈이 없어 저수지 돈으로 낸 것이라, 이벤트통장이 저수지에서 빌린 돈으로 본다 (PLAN 4-9)
 */
export function isReservoirEventExpense(data: LedgerData, e: Pick<Expense, 'accountId' | 'eventId' | 'tripId' | 'categoryId'>): boolean {
  const acc = data.accounts.find((a) => a.id === e.accountId);
  if (!acc || acc.role !== 'reservoir') return false;
  if (e.eventId || e.tripId) return true;
  if (e.categoryId === null) return false;
  return data.categories.some((c) => c.id === e.categoryId && c.defaultAccountRole === 'event');
}

/** 이 청구를 저수지 돈으로 돌려줬는지: 저수지에서 빌려 지급했거나, 돌려준 이체가 저수지에서 나갔으면 */
export function isClaimPaidFromReservoir(data: LedgerData, expenseId: Id): boolean {
  const reservoirIds = new Set(data.accounts.filter((a) => a.role === 'reservoir').map((a) => a.id));
  const loanId = claimLoanTransferId(expenseId);
  const settleId = claimTransferId(expenseId);
  return data.transfers.some(
    (t) =>
      !t.deleted &&
      t.status === 'done' &&
      (t.id === loanId || (t.id === settleId && t.fromAccountId !== null && reservoirIds.has(t.fromAccountId))),
  );
}

/** 이 청구를 돌려줬는지 (이체 claim:<지출id> 가 지워지지 않은 완료 기록으로 있으면) */
export function isClaimSettled(data: LedgerData, expenseId: Id): boolean {
  const id = claimTransferId(expenseId);
  return data.transfers.some((t) => t.id === id && !t.deleted && t.status === 'done');
}

function validDay(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 31;
}

/**
 * 정산일(매달 며칠) = 다음 월급날.
 * 1) 설정의 정산일 2) 그달 유효한 수입통장 → 이벤트통장 매달 배분의 이체일 (여럿이면 금액이 큰 것) 3) 21일
 */
export function settleDayOf(data: LedgerData, month?: string): number {
  if (validDay(data.settings.settleDay)) return data.settings.settleDay;
  return autoSettleDay(data, month);
}

/** 설정을 빼고 정한 자동 정산일 (설정 화면의 '자동' 설명용) */
export function autoSettleDay(data: LedgerData, month?: string): number {
  const accounts = activeAccountsSorted(data);
  const incomeIds = new Set(accounts.filter((a) => a.role === 'income').map((a) => a.id));
  const eventIds = new Set(accounts.filter((a) => a.role === 'event').map((a) => a.id));
  const rules = data.rules
    .filter(
      (r) =>
        !r.deleted &&
        incomeIds.has(r.fromAccountId) &&
        eventIds.has(r.toAccountId) &&
        validDay(r.dayOfMonth) &&
        (month === undefined || isMonthActive(month, r.startMonth, r.endMonth)),
    )
    .sort((a, b) => b.amount - a.amount);
  const rule = rules[0];
  if (rule) return rule.dayOfMonth;
  // 이번 달에 유효한 규칙이 없으면 기간과 상관없이 한 번 더 찾는다
  if (month !== undefined) return autoSettleDay(data);
  return DEFAULT_SETTLE_DAY;
}

/**
 * from 날짜 기준 다음 정산일. 그달 정산일이 from 이후(sameDay=true 면 같은 날 포함)면 그날, 아니면 다음 달 정산일
 * (말일보다 큰 날은 말일)
 */
export function nextSettleDate(data: LedgerData, from: ISODate, sameDay = true): ISODate {
  const m = monthOf(from);
  const here = dateInMonth(m, settleDayOf(data, m));
  if (sameDay ? here >= from : here > from) return here;
  const next = addMonths(m, 1);
  return dateInMonth(next, settleDayOf(data, next));
}

function payerOf(e: Expense): string {
  return (e.paidBy ?? '').trim();
}

/** 지출의 정산일. 시트 빈 칸이면 지출 날짜 기준 다음 정산일 */
export function claimDueOf(data: LedgerData, e: Expense): ISODate {
  if (e.claimDue && isValidDate(e.claimDue)) return e.claimDue;
  return nextSettleDate(data, isValidDate(e.date) ? e.date : monthOf(e.date) + '-01');
}

/**
 * 개인 돈으로 낸 지출을 돌려줄 통장 (2026-11, 사용자 결정): 어느 통장 · 어느 항목에 기록했든 모두 이벤트통장에서 돌려줘요.
 * (보통 생활비는 이미 받은 돈으로 써서 개인 돈 표시를 안 하지만, 표시했다면 예외라 이벤트통장에서 줘요. 저수지는 모으는 통장이라 거기서 주지 않아요)
 * 이벤트통장이 없으면 그 지출의 통장
 */
export function claimPayAccountId(data: LedgerData, expenseAccountId: Id): Id {
  const event = data.accounts.find((a) => !a.deleted && a.role === 'event');
  return event?.id ?? expenseAccountId;
}

/** 아직 돌려주지 않은 청구 (지운 지출 · 돌려준 청구 제외), 정산일 → 날짜 순. accountId = 돌려줄 통장(이벤트통장) */
export function pendingClaims(data: LedgerData, today: ISODate): PendingClaim[] {
  const settled = new Set(
    data.transfers.filter((t) => !t.deleted && t.status === 'done' && t.id.startsWith('claim:')).map((t) => t.id),
  );
  const out: PendingClaim[] = [];
  for (const e of data.expenses) {
    if (e.deleted || !isClaimExpense(e) || !(e.amount > 0)) continue;
    if (settled.has(claimTransferId(e.id))) continue;
    const due = claimDueOf(data, e);
    out.push({
      expense: e,
      payer: payerOf(e),
      amount: e.amount,
      accountId: claimPayAccountId(data, e.accountId),
      claimAccountId: e.claimAccountId ?? null,
      due,
      dueNow: due <= today,
    });
  }
  return out.sort((a, b) =>
    a.due !== b.due ? (a.due < b.due ? -1 : 1) : a.expense.date !== b.expense.date ? (a.expense.date < b.expense.date ? -1 : 1) : 0,
  );
}

/** 홈 · 이벤트 화면의 '돌려받을 돈' 요약 */
export function summarizeClaims(data: LedgerData, today: ISODate): ClaimSummary {
  const pending = pendingClaims(data, today);
  const byName = new Map<string, Won>();
  for (const c of pending) byName.set(c.payer, (byName.get(c.payer) ?? 0) + c.amount);
  const byPayer = [...byName.entries()]
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return {
    total: pending.reduce((s, c) => s + c.amount, 0),
    byPayer,
    nextDue: pending[0]?.due ?? null,
    dueNow: pending.filter((c) => c.dueNow),
    pending,
  };
}

/** 통장에서 아직 돌려주지 않은 청구 합 (except: 계산에서 뺄 지출 id) */
export function pendingClaimsTotal(data: LedgerData, accountId: Id, today: ISODate, except?: Id): Won {
  return pendingClaims(data, today).reduce(
    (s, c) => (c.accountId === accountId && c.expense.id !== except ? s + c.amount : s),
    0,
  );
}

/**
 * 새 청구의 정산일 (PLAN 4-9). 청구는 늘 이벤트통장에서 돌려주므로(claimPayAccountId) 이벤트통장으로 셈해요:
 * 이벤트통장 잔액 − 다른 청구가 금액을 감당하면 오늘, 아니면 다음 월급날(오늘 뒤).
 * (expenseId 를 주면 그 지출은 잔액 · 다른 청구 어느 쪽에도 세지 않는다 — 보통 지출을 청구로 바꿀 때도 맞게)
 * 이벤트통장이 없으면 다음 월급날(오늘 포함)
 */
export function computeClaimDue(
  data: LedgerData,
  input: { accountId: Id; amount: Won; expenseId?: Id },
  today: ISODate,
): ISODate {
  const payId = claimPayAccountId(data, input.accountId);
  const pay = data.accounts.find((a) => a.id === payId);
  if (pay?.role !== 'event') return nextSettleDate(data, today, true);
  // 고치는 지출은 없는 것으로 보고 센다: 보통 지출을 청구로 바꾸면 그 지출은 더 이상 이 통장 잔액에서 빠지지 않는다
  const base = input.expenseId ? { ...data, expenses: data.expenses.filter((e) => e.id !== input.expenseId) } : data;
  const free = accountBalance(base, pay.id, today) - pendingClaimsTotal(base, pay.id, today);
  if (free >= input.amount) return today;
  return nextSettleDate(data, today, false);
}

/**
 * 낸 사람 이름으로 돌려받을 통장 찾기.
 * 1) 이 가계부의 사람(ledgerPeople)이면 그 사람과 이어진 통장
 * 2) 아니면 그 이름이 주인인 수입통장 → 용돈 · 기타 통장 (예전 청구 · 아직 초대하지 않은 사람). 없으면 null
 */
export function claimAccountFor(data: LedgerData, payer: string): Id | null {
  const name = payer.trim();
  if (!name) return null;
  const person = personByName(data, name);
  if (person?.accountId) return person.accountId;
  const owned = activeAccountsSorted(data).filter((a) => (a.ownerName ?? '').trim() === name);
  const rank = (role: string) => (role === 'income' ? 0 : role === 'allowance' ? 1 : role === 'other' ? 2 : 3);
  owned.sort((a, b) => rank(a.role) - rank(b.role));
  const best = owned[0];
  return best && rank(best.role) < 3 ? best.id : null;
}

/** 낸 사람으로 고를 수 있는 이름: 이 가계부의 사람(멤버)만, 한 번씩 (PLAN 4-9) */
export function claimPayers(data: LedgerData): string[] {
  const out: string[] = [];
  for (const p of ledgerPeople(data)) if (p.name && !out.includes(p.name)) out.push(p.name);
  return out;
}

/**
 * 청구할 수 있는 통장인지 (2026-12): '개인 돈으로 냈어요'는 늘 이벤트통장 지출이에요.
 * keep = 이미 있는 청구의 지금 통장 — 예전 청구(생활비 · 저수지에 적은 것)는 그 통장 그대로 고칠 수 있어요 (다른 비이벤트 통장으로 옮기지는 못해요)
 */
export function canClaimOnAccount(data: LedgerData, accountId: Id, keep?: Id | null): boolean {
  const role = data.accounts.find((a) => a.id === accountId)?.role;
  if (role === 'event') return true;
  return !!keep && keep === accountId;
}

/** 청구할 통장이 아닐 때 보여 줄 말 */
export const CLAIM_ACCOUNT_ERROR = '개인 돈으로 낸 지출은 이벤트통장에 기록해요';

export { withSubject } from './korean';

/**
 * 기록 직후 · 목록에 보여 줄 한 줄.
 * 정산일이 오늘(또는 지남): "가람에게 50,000원, 오늘 돌려주세요" / 아니면 "가람이 11월 21일에 돌려받아요"
 */
export function claimMessage(claim: { payer: string; amount: Won; due: ISODate }, today: ISODate): string {
  if (claim.due <= today) return `${claim.payer}에게 ${formatWon(claim.amount)}, 오늘 돌려주세요`;
  return `${withSubject(claim.payer)} ${formatDateKo(claim.due, false)}에 ${formatWon(claim.amount)} 돌려받아요`;
}

/** 지출 하나의 청구 안내 (청구가 아니면 null) */
export function claimMessageFor(data: LedgerData, e: Expense, today: ISODate): string | null {
  if (!isClaimExpense(e)) return null;
  if (isClaimSettled(data, e.id)) {
    return isClaimPaidFromReservoir(data, e.id) ? `${payerOf(e)}에게 저수지에서 돌려줬어요` : `${payerOf(e)}에게 돌려줬어요`;
  }
  return claimMessage({ payer: payerOf(e), amount: e.amount, due: claimDueOf(data, e) }, today);
}
