import { bankMerchantKey } from './bankImport';
import { addMonths, isMonthActive, monthOf } from './dates';
import { isAutoFixedRecord } from './installments';
import { isLivingOverride } from './living';
import { budgetVsActual } from './stats';
import type { Expense, Id, ISODate, LedgerData, Won, YearMonth } from './types';

/* 예산 점검 (PLAN 6 [예산]): 최근 3달 평균과 예산이 많이 다른 항목 · 매달 같은 곳에 나가는데 고정비에 없는 지출을 찾아요 */

/** 평균을 볼 지난 달 수 */
export const ADVICE_MONTHS = 3;
/** 이만큼(비율) 이상 달라야 알려요 */
const BUDGET_GAP_RATIO = 0.15;
const MAN = 10_000;

export interface BudgetSuggestion {
  /** 숨김 키 ('bd|<예산 행 id>|<추천 금액>') */
  key: string;
  /** 이번 달 예산 행 (금액을 바꿀 행) */
  rowId: Id;
  name: string;
  /** 사람별 생활비 통장이 여럿일 때 통장 주인 */
  owner: string | null;
  budget: Won;
  /** 지난 달들 평균 (만원에서 반올림) */
  average: Won;
  /** 평균에 쓴 달 수 */
  months: number;
  /** 평균이 예산보다 크면 'raise' */
  direction: 'raise' | 'lower';
}

/** 평균에 쓸 지난 달: 가계부에 지출이 있는 첫 달부터, 가장 가까운 ADVICE_MONTHS 달 */
function adviceMonths(data: LedgerData, today: ISODate): YearMonth[] {
  const now = monthOf(today);
  let first: YearMonth | null = null;
  for (const e of data.expenses) {
    if (e.deleted || !e.date) continue;
    const m = monthOf(e.date);
    if (first === null || m < first) first = m;
  }
  if (first === null) return [];
  const out: YearMonth[] = [];
  for (let i = 1; i <= ADVICE_MONTHS; i++) {
    const m = addMonths(now, -i);
    if (m >= first) out.push(m);
  }
  return out;
}

/** 생활비 항목 예산과 최근 평균이 많이 다른 것 (두 달 이상 기록이 있어야 알려요) */
export function budgetSuggestions(data: LedgerData, today: ISODate): BudgetSuggestion[] {
  const months = adviceMonths(data, today);
  if (months.length < 2) return [];
  const now = monthOf(today);
  const dismissed = new Set(data.settings.dismissedRecurring ?? []);
  const spent = new Map<string, Won>();
  for (const m of months) for (const r of budgetVsActual(data, m, today).rows) spent.set(r.key, (spent.get(r.key) ?? 0) + r.spent);
  const owners = new Map(budgetVsActual(data, now, today).rows.map((r) => [r.key, r.owner] as const));

  // 이번 달 예산 행 (항목마다 하나일 때만: 여럿이면 어느 행을 바꿀지 몰라요)
  const rows = data.fixedExpenses.filter(
    (f) => !f.deleted && f.kind === 'living' && !isLivingOverride(f) && f.categoryId !== null && f.amount > 0 && isMonthActive(now, f.startMonth, f.endMonth),
  );
  const count = new Map<string, number>();
  const keyOf = (f: { accountId: Id; categoryId: Id | null }) => `${f.accountId}:${f.categoryId ?? ''}`;
  for (const f of rows) count.set(keyOf(f), (count.get(keyOf(f)) ?? 0) + 1);
  // 이번 달만 다른 금액을 적어 둔 항목은 건드리지 않아요
  const overridden = new Set(
    data.fixedExpenses.filter((f) => !f.deleted && isLivingOverride(f) && isMonthActive(now, f.startMonth, f.endMonth)).map(keyOf),
  );

  const out: BudgetSuggestion[] = [];
  for (const f of rows) {
    const k = keyOf(f);
    // 지난 달에 한 번도 안 쓴 항목은 알리지 않아요 (없애라는 뜻이 될 수 있어요)
    if (count.get(k) !== 1 || overridden.has(k) || !((spent.get(k) ?? 0) > 0)) continue;
    const average = Math.max(MAN, Math.round(spent.get(k)! / months.length / MAN) * MAN);
    const gap = Math.abs(average - f.amount);
    if (gap < MAN || gap < f.amount * BUDGET_GAP_RATIO) continue;
    const key = `bd|${f.id}|${average}`;
    if (dismissed.has(key)) continue;
    out.push({ key, rowId: f.id, name: f.name, owner: owners.get(k) ?? null, budget: f.amount, average, months: months.length, direction: average > f.amount ? 'raise' : 'lower' });
  }
  return out.sort((a, b) => Math.abs(b.average - b.budget) - Math.abs(a.average - a.budget));
}

/* ---------- 새 고정비 찾기 ---------- */

/** 이번 달과 지난 FIXED_LOOKBACK 달을 봐요 */
const FIXED_LOOKBACK = 4;
/** 이만큼의 달에 나갔어야 알려요 */
const FIXED_MIN_MONTHS = 3;
/** 금액이 가운데 값에서 이 비율 안이어야 같은 결제로 봐요 */
const FIXED_AMOUNT_RATIO = 0.1;
/** 결제일이 이 날 수 안에 모여 있어야 해요 */
const FIXED_DAY_SPREAD = 6;

export interface FixedCandidate {
  /** 숨김 키 ('fx|<가게 키>') */
  key: string;
  name: string;
  /** 가장 최근 금액 */
  amount: Won;
  /** 결제일 (가운데 값) */
  day: number;
  accountId: Id;
  categoryId: Id | null;
  /** 나간 달 수 */
  months: number;
  lastDate: ISODate;
  /** 고정비를 시작할 달 (이번 달 결제가 이미 지났거나 기록돼 있으면 다음 달) */
  startMonth: YearMonth;
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

/** 날짜(1~31)가 달 끝과 처음에 걸쳐 모여 있어도 폭을 재요 (28일 · 1일 → 폭 4) */
function daySpread(days: number[]): number {
  const sorted = [...days].sort((a, b) => a - b);
  let best = sorted[sorted.length - 1]! - sorted[0]!;
  for (let i = 1; i < sorted.length; i++) best = Math.min(best, sorted[i - 1]! + 31 - sorted[i]!);
  return best;
}

/** 매달 비슷한 날 · 비슷한 금액으로 같은 곳에 나갔는데 고정비에 없는 지출 */
export function findFixedCandidates(data: LedgerData, today: ISODate): FixedCandidate[] {
  const now = monthOf(today);
  const since = addMonths(now, -FIXED_LOOKBACK);
  const dismissed = new Set(data.settings.dismissedRecurring ?? []);
  const groups = new Map<string, Expense[]>();
  for (const e of data.expenses) {
    if (e.deleted || !(e.amount > 0) || !e.date || e.date > today || monthOf(e.date) < since) continue;
    if (e.fixedExpenseId !== null || isAutoFixedRecord(e) || e.tripId || e.eventId || e.excluded === true) continue;
    const k = bankMerchantKey(e.memo ?? '');
    if (k.length < 2) continue;
    const list = groups.get(k);
    if (list) list.push(e);
    else groups.set(k, [e]);
  }
  // 이미 있는 고정비 (이름이 겹치면 빼요)
  const billKeys = data.fixedExpenses
    .filter((f) => !f.deleted && (f.kind === 'bill' || f.kind === 'installment') && (f.endMonth === null || f.endMonth >= since))
    .map((f) => bankMerchantKey(f.name))
    .filter((k) => k.length >= 2);

  const out: FixedCandidate[] = [];
  for (const [k, list] of groups) {
    const months = new Set(list.map((e) => monthOf(e.date)));
    // 한 달에 한 번씩만 나간 것 (자주 가는 가게는 고정비가 아니에요)
    if (months.size < FIXED_MIN_MONTHS || months.size !== list.length) continue;
    const mid = median(list.map((e) => e.amount));
    if (list.some((e) => Math.abs(e.amount - mid) > Math.max(1_000, mid * FIXED_AMOUNT_RATIO))) continue;
    const days = list.map((e) => Number(e.date.slice(8, 10)));
    if (daySpread(days) > FIXED_DAY_SPREAD) continue;
    if (billKeys.some((b) => b.includes(k) || k.includes(b))) continue;
    const key = `fx|${k}`;
    if (dismissed.has(key)) continue;
    const last = list.reduce((a, b) => (b.date > a.date ? b : a));
    const day = median(days);
    const paidThisMonth = months.has(now) || day <= Number(today.slice(8, 10));
    out.push({
      key,
      name: last.memo.trim(),
      amount: last.amount,
      day,
      accountId: last.accountId,
      categoryId: last.categoryId ?? null,
      months: months.size,
      lastDate: last.date,
      startMonth: paidThisMonth ? addMonths(now, 1) : now,
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}
