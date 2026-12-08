/**
 * 홈 대시보드 숫자 (2026-12, PLAN 6 [홈]) — 화면과 떼어 둔 순수 함수.
 * 새 돈 계산을 만들지 않고 있던 계산을 묶어요:
 * - 쓴 돈 = 지운 것을 뺀 그달 지출 중 오늘까지 (통계의 monthExpenses 와 같은 지출)
 * - 들어온 돈 = 기록된 수입(kind 'income') 이체 · 기대 수입 = 수입 계획마다 기록된 월급(recordedIncomeAmount), 없으면 계획 금액
 * - 남을 돈 예상 = 기대 수입 − (오늘까지 쓴 돈 + 생활비 항목에 남은 돈 + 아직 안 나간 고정비 · 할부 + 남은 용돈 + 이벤트통장 예정)
 * - 돈 흐름 = 이번 달 매달 배분(기록된 이체, 없으면 규칙 금액) · 통장 역할별 쓴 돈 · 쓴 곳(카테고리)
 * - 12개월 = 달마다 들어온 돈 · 쓴 돈 (spendingTrend)
 */
import { isCountedTransfer } from './balances';
import { addMonths, monthOf, monthRange } from './dates';
import { autoTransferId } from './ids';
import { activeIncomePlans, incomePlanMemo, isComputedRule, plannedIncome, projectRemainders, recordedIncomeAmount, ruleAmountFor } from './income';
import { ruleOccurrenceDate } from './recurring';
import { eventMonthUsage, type Settlement } from './settlement';
import { budgetVsActual, groupByCategory, spendingTrend } from './stats';
import type { AssetSnapshotView } from './bankImport';
import type { AccountRole, Expense, Id, ISODate, LedgerData, LivingStatus, Won, YearMonth } from './types';

/* ---------- 통장 묶음 ---------- */

/** 돈 흐름 · 쓴 돈에서 통장을 묶는 이름 */
export type FlowGroup = 'living' | 'allowance' | 'event' | 'reservoir' | 'other';

export const FLOW_GROUPS: readonly FlowGroup[] = ['living', 'allowance', 'event', 'reservoir', 'other'];

export const FLOW_GROUP_LABEL: Record<FlowGroup, string> = {
  living: '생활비',
  allowance: '용돈',
  event: '이벤트',
  reservoir: '저수지',
  other: '그 밖',
};

/** 통장 역할 → 묶음 (생활비 통장은 역할 fixed) */
export function flowGroupOf(role: AccountRole | undefined): FlowGroup {
  switch (role) {
    case 'fixed':
      return 'living';
    case 'allowance':
      return 'allowance';
    case 'event':
      return 'event';
    case 'reservoir':
    case 'savings':
      return 'reservoir';
    default:
      return 'other';
  }
}

function emptyGroups(): Record<FlowGroup, Won> {
  return { living: 0, allowance: 0, event: 0, reservoir: 0, other: 0 };
}

/** 그달 지출 중 오늘까지 (지운 것 빼고). 다른 달이면 그달 전체 */
function spentExpenses(data: LedgerData, month: YearMonth, today: ISODate): Expense[] {
  return data.expenses.filter((e) => !e.deleted && monthOf(e.date) === month && e.date <= today);
}

/* ---------- 이번 달 쓴 돈 ---------- */

export interface MonthSpentSummary {
  month: YearMonth;
  /** 이번 달 1일 ~ 오늘 쓴 돈 (둘이 · 모든 통장) */
  total: Won;
  /** 통장 묶음마다 */
  byGroup: Record<FlowGroup, Won>;
  /** 지난달 1일 ~ 같은 날까지 쓴 돈 (지난달에 그날이 없으면 말일까지) */
  lastMonthSoFar: Won;
}

/** 이번 달 쓴 돈 (오늘까지) · 통장 묶음별 · 지난달 같은 날까지 */
export function monthSpentSummary(data: LedgerData, today: ISODate): MonthSpentSummary {
  const month = monthOf(today);
  const roles = new Map(data.accounts.map((a) => [a.id, a.role]));
  const byGroup = emptyGroups();
  let total = 0;
  for (const e of spentExpenses(data, month, today)) {
    total += e.amount;
    byGroup[flowGroupOf(roles.get(e.accountId))] += e.amount;
  }
  const prev = addMonths(month, -1);
  const lastDay = `${prev}-${today.slice(8, 10)}`;
  const lastMonthSoFar = data.expenses.reduce((s, e) => (!e.deleted && monthOf(e.date) === prev && e.date <= lastDay ? s + e.amount : s), 0);
  return { month, total, byGroup, lastMonthSoFar };
}

/* ---------- 들어온 돈 ---------- */

/** 그달 기록된 수입(월급 등 kind 'income') 이체 합 */
export function monthIncome(data: LedgerData, month: YearMonth): Won {
  return data.transfers.reduce((s, t) => (t.kind === 'income' && monthOf(t.date) === month && isCountedTransfer(data, t) ? s + t.amount : s), 0);
}

export interface IncomeSource {
  /** 계획 id (계획이 없으면 'recorded') */
  key: string;
  /** '민구 월급' 처럼 보여 줄 이름 */
  name: string;
  amount: Won;
  /** 이번 달 받았는지 (아니면 계획 금액) */
  received: boolean;
}

export interface ExpectedIncome {
  /** 이번 달 들어올 돈 합 (받은 월급 + 아직 안 받은 계획 금액) */
  amount: Won;
  /** 그중 아직 안 받은 돈 */
  pending: Won;
  sources: IncomeSource[];
}

/**
 * 그달 기대 수입: 수입 계획마다 기록된 월급(없으면 계획 금액). 계획이 없으면 기록된 수입 이체 합.
 * 둘 다 없으면 0
 */
export function expectedIncome(data: LedgerData, month: YearMonth): ExpectedIncome {
  const plans = activeIncomePlans(data, month);
  if (plans.length === 0) {
    const recorded = monthIncome(data, month);
    return { amount: recorded, pending: 0, sources: recorded > 0 ? [{ key: 'recorded', name: '들어온 돈', amount: recorded, received: true }] : [] };
  }
  const sources = plans.map((p) => {
    const got = recordedIncomeAmount(data, p, month);
    return { key: p.id, name: incomePlanMemo(p), amount: got ?? p.amount, received: got !== null };
  });
  return {
    amount: sources.reduce((s, x) => s + x.amount, 0),
    pending: sources.reduce((s, x) => (x.received ? s : s + x.amount), 0),
    sources,
  };
}

/* ---------- 남을 돈 예상 ---------- */

export interface LeftoverForecast {
  income: Won;
  /** 이번 달 나갈 돈 = 쓴 돈 + 아직 남은 예정 */
  outflow: Won;
  /** income − outflow (음수면 모자라요) */
  leftover: Won;
  /** 오늘까지 쓴 돈 */
  spent: Won;
  /** 아직 남은 예정 (생활비 항목 남은 돈 + 고정비 · 할부 + 용돈 + 이벤트통장 예정) */
  planned: Won;
}

/**
 * 이번 달 남을 돈 예상. living 은 모두 합친 생활비(ledger.living), settlement 는 이번 달 정산(이벤트통장이 없으면 null).
 * 예정 = 생활비 항목마다 남은 돈(넘친 항목은 0) + 그달 결제할 고정비 · 할부 중 아직 기록 안 된 몫 +
 * 용돈 배분 중 아직 안 쓴 몫 + 이벤트통장 남은 일정 · 여행 예산(eventMonthUsage)
 */
export function leftoverForecast(data: LedgerData, today: ISODate, living: LivingStatus | null, settlement: Settlement | null): LeftoverForecast {
  const month = monthOf(today);
  const income = expectedIncome(data, month).amount;
  const spent = monthSpentSummary(data, today).total;
  const livingLeft = living ? living.items.reduce((s, i) => s + Math.max(0, i.remaining), 0) : 0;
  const bva = budgetVsActual(data, month, today);
  const billsLeft = bva.fixed ? Math.max(0, bva.fixed.planned - bva.fixed.paid) : 0;
  const allowanceLeft = bva.allowance ? Math.max(0, bva.allowance.planned - bva.allowance.spent) : 0;
  let eventLeft = 0;
  if (settlement?.eventAccountId) {
    const u = eventMonthUsage(data, settlement, today);
    eventLeft = Math.max(0, u.planned) + Math.max(0, u.tripPlanned);
  }
  const planned = livingLeft + billsLeft + allowanceLeft + eventLeft;
  const outflow = spent + planned;
  return { income, outflow, leftover: income - outflow, spent, planned };
}

/* ---------- 돈 흐름 ---------- */

export interface FlowGroupNode {
  group: FlowGroup;
  label: string;
  /** 이번 달 이 묶음으로 배분된 돈 (기록된 이체, 아직이면 규칙 금액) */
  allocated: Won;
  /** 이번 달 이 묶음 통장에서 쓴 돈 (오늘까지) */
  spent: Won;
}

export interface FlowCategoryNode {
  key: string;
  categoryId: Id | null;
  name: string;
  amount: Won;
}

export interface MoneyFlow {
  month: YearMonth;
  income: ExpectedIncome;
  /** 배분 · 쓴 돈이 있는 묶음만 (FLOW_GROUPS 순서) */
  groups: FlowGroupNode[];
  /** 쓴 곳 (큰 순 top 개 + '기타') */
  categories: FlowCategoryNode[];
  /** 묶음 → 쓴 곳 (0 보다 큰 것만) */
  links: { group: FlowGroup; category: string; amount: Won }[];
}

/** 쓴 곳 '기타' 묶음 key */
export const FLOW_OTHER_CATEGORY = '_rest';

/**
 * 이번 달 돈 흐름: 월급 → 통장 묶음(배분) → 쓴 곳(카테고리 top 개 + 기타).
 * 배분은 월급(수입) 통장에서 나가는 매달 배분 규칙만 보고, 기록된 이체가 있으면 그 금액 · 없으면 규칙 금액(나머지 전부는 예상)
 */
export function moneyFlow(data: LedgerData, today: ISODate, top = 4): MoneyFlow {
  const month = monthOf(today);
  const roles = new Map(data.accounts.filter((a) => !a.deleted).map((a) => [a.id, a.role]));
  const allocated = emptyGroups();
  const rules = data.rules.filter(
    (r) => !r.deleted && roles.get(r.fromAccountId) === 'income' && roles.has(r.toAccountId) && roles.get(r.toAccountId) !== 'income',
  );
  const remainders = rules.some(isComputedRule) ? projectRemainders(data, today, 1) : new Map<string, Won>();
  for (const r of rules) {
    if (ruleOccurrenceDate(data, r, month) === null) continue;
    const recorded = data.transfers.find((t) => t.id === autoTransferId(r.id, month) && !t.deleted);
    allocated[flowGroupOf(roles.get(r.toAccountId))] += Math.max(0, recorded ? recorded.amount : ruleAmountFor(r, month, remainders, data));
  }

  const expenses = spentExpenses(data, month, today);
  const spent = emptyGroups();
  for (const e of expenses) spent[flowGroupOf(roles.get(e.accountId))] += e.amount;
  const groups = FLOW_GROUPS.filter((g) => allocated[g] > 0 || spent[g] > 0).map((g) => ({
    group: g,
    label: FLOW_GROUP_LABEL[g],
    allocated: allocated[g],
    spent: spent[g],
  }));

  const cats = groupByCategory(data, expenses);
  const shown = cats.slice(0, top);
  const shownKeys = new Set(shown.map((c) => c.key));
  const rest = cats.slice(top).reduce((s, c) => s + c.amount, 0);
  const categories: FlowCategoryNode[] = shown.map((c) => ({ key: c.key, categoryId: c.categoryId, name: c.name, amount: c.amount }));
  if (rest > 0) categories.push({ key: FLOW_OTHER_CATEGORY, categoryId: null, name: '기타', amount: rest });

  const linkMap = new Map<string, { group: FlowGroup; category: string; amount: Won }>();
  for (const e of expenses) {
    const group = flowGroupOf(roles.get(e.accountId));
    const key = e.categoryId ?? '_none';
    const category = shownKeys.has(key) ? key : FLOW_OTHER_CATEGORY;
    const id = `${group}|${category}`;
    const l = linkMap.get(id) ?? { group, category, amount: 0 };
    l.amount += e.amount;
    linkMap.set(id, l);
  }
  const links = [...linkMap.values()].filter((l) => l.amount > 0 && categories.some((c) => c.key === l.category));
  return { month, income: expectedIncome(data, month), groups, categories, links };
}

/* ---------- 12개월 ---------- */

export interface IncomeSpendMonth {
  month: YearMonth;
  /** 기록된 수입 이체 */
  income: Won;
  /** 쓴 돈 (그달 지출 전체) */
  spent: Won;
  /** 수입 기록이 없는 달(지출이 있거나 이번 달)에 대신 보여 줄 계획한 수입. 기록이 있으면 0 */
  plannedIncome: Won;
}

/** endMonth 까지 n 달(오래된 순)의 들어온 돈 · 쓴 돈 */
export function incomeSpendTrend(data: LedgerData, endMonth: YearMonth, n = 12): IncomeSpendMonth[] {
  const trend = spendingTrend(data, endMonth, n);
  const months = monthRange(addMonths(endMonth, -(n - 1)), endMonth);
  const income = new Map(months.map((m) => [m, 0]));
  for (const t of data.transfers) {
    if (t.kind !== 'income') continue;
    const m = monthOf(t.date);
    if (!income.has(m) || !isCountedTransfer(data, t)) continue;
    income.set(m, income.get(m)! + t.amount);
  }
  return trend.map((t) => {
    const got = income.get(t.month) ?? 0;
    const fill = got === 0 && (t.total > 0 || t.month === endMonth) ? plannedIncome(data, t.month) : 0;
    return { month: t.month, income: got, spent: t.total, plannedIncome: fill };
  });
}

/* ---------- 자산 · 대출 ---------- */

export interface AssetLine {
  label: string;
  amount: Won;
  count: number;
}

export interface AssetBreakdown {
  /** 자산을 종류(자유입출금 · 저축성 · 자동차 …)로 묶어 큰 순 top 개 + '그 밖' */
  assets: AssetLine[];
  /** 대출을 종류로 묶어 큰 순 */
  debts: AssetLine[];
  /** 투자 평가금액 합 (자산의 투자성 항목과 겹쳐 따로) */
  investments: Won;
}

function groupLines(rows: { kind: string; name: string; amount: Won }[], top: number, restLabel: string): AssetLine[] {
  const map = new Map<string, AssetLine>();
  for (const r of rows) {
    const label = r.kind.trim() || r.name.trim() || restLabel;
    const l = map.get(label) ?? { label, amount: 0, count: 0 };
    l.amount += r.amount;
    l.count += 1;
    map.set(label, l);
  }
  const all = [...map.values()].filter((l) => l.amount > 0).sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label, 'ko'));
  if (all.length <= top + 1) return all;
  const rest = all.slice(top);
  return [...all.slice(0, top), { label: restLabel, amount: rest.reduce((s, l) => s + l.amount, 0), count: rest.reduce((s, l) => s + l.count, 0) }];
}

/** 자산현황(가장 최근 기준일)을 종류별로 묶어요 */
export function assetBreakdown(snapshot: AssetSnapshotView, top = 3): AssetBreakdown {
  return {
    assets: groupLines(snapshot.items.filter((i) => i.group === '자산'), top, '그 밖 자산'),
    debts: groupLines(snapshot.items.filter((i) => i.group === '부채'), top, '그 밖 대출'),
    investments: snapshot.investments,
  };
}
