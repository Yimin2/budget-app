import type { BudgetGroup, BudgetLine, BudgetSent, Id, LedgerData, Won, YearMonth } from './types';

/**
 * 한 달 예산표 (2026-12, 노션 '자금 흐름' 대신).
 * 묶음(생활비 · 이벤트 · 용돈 …)마다 항목 줄을 적어 두면 묶음 합계가 그 이체일에 보낼 돈이 돼요.
 * 통장 잔액은 계산하지 않아요 (PLAN 0장): [이체하기]의 체크는 '은행에서 보냈어요' 표시일 뿐이에요.
 */

/** 누구 몫인지 고를 때 '둘이 함께' */
export const BUDGET_TOGETHER = '함께';

/** 처음 예산표를 열 때 만들어 주는 묶음 (노션 페이지의 21일 · 25일 구성) */
export const DEFAULT_BUDGET_GROUPS: Omit<BudgetGroup, 'id' | 'deleted'>[] = [
  { name: '월급', icon: '💵', kind: 'in', day: 21, order: 0 },
  { name: '생활비', icon: '🛒', kind: 'out', day: 21, order: 1 },
  { name: '이벤트', icon: '🎉', kind: 'out', day: 21, order: 2 },
  { name: '용돈 · 헌금', icon: '👛', kind: 'out', day: 25, order: 3 },
  { name: '저수지', icon: '🛟', kind: 'out', day: 25, order: 4 },
  { name: '투자', icon: '📈', kind: 'out', day: 25, order: 5 },
];

const cmpMonth = (a: YearMonth, b: YearMonth) => (a < b ? -1 : a > b ? 1 : 0);

/** 그달에 살아 있는 줄인지 (시작월 ~ 종료월) */
export function isLineActive(line: BudgetLine, month: YearMonth): boolean {
  if (line.deleted) return false;
  if (cmpMonth(line.startMonth, month) > 0) return false;
  return line.endMonth === null || cmpMonth(month, line.endMonth) <= 0;
}

/** 그달 금액 (이번 달만 바꾼 금액이 있으면 그 금액) */
export function lineAmount(line: BudgetLine, month: YearMonth): Won {
  const only = line.monthAmounts?.[month];
  return typeof only === 'number' ? only : line.amount;
}

/** 지난달에도 같은 항목이 있었으면 그 금액 (매달 바꾼 줄은 앞 줄을 이어요) */
export function previousLineAmount(lines: BudgetLine[], line: BudgetLine, month: YearMonth): Won | null {
  const prev = prevMonth(month);
  const same = lines.find(
    (l) => !l.deleted && isLineActive(l, prev) && (l.id === line.id || (l.groupId === line.groupId && l.name === line.name && l.who === line.who)),
  );
  return same ? lineAmount(same, prev) : null;
}

export function prevMonth(month: YearMonth): YearMonth {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface BudgetGroupView {
  group: BudgetGroup;
  lines: { line: BudgetLine; amount: Won; prev: Won | null }[];
  total: Won;
  fixedTotal: Won;
  /** 누구 몫별 합 (줄 순서대로 처음 나온 순) */
  byWho: { who: string; total: Won; fixed: Won }[];
  /** 지난달 합 (지난달에 줄이 하나도 없으면 null) */
  prevTotal: Won | null;
}

export interface BudgetPlanView {
  month: YearMonth;
  incomes: BudgetGroupView[];
  outs: BudgetGroupView[];
  incomeTotal: Won;
  outTotal: Won;
  fixedTotal: Won;
  /** 들어오는 돈 - 보낼 돈 (음수면 모자라요) */
  left: Won;
}

function activeGroups(data: LedgerData): BudgetGroup[] {
  return (data.budgetGroups ?? []).filter((g) => !g.deleted).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'ko'));
}

/** 묶음 하나의 그달 모습 */
export function budgetGroupView(data: LedgerData, group: BudgetGroup, month: YearMonth): BudgetGroupView {
  const all = (data.budgetLines ?? []).filter((l) => l.groupId === group.id);
  const lines = all
    .filter((l) => isLineActive(l, month))
    .sort((a, b) => (a.section === b.section ? 0 : a.section === 'fixed' ? -1 : 1) || a.order - b.order)
    .map((line) => ({ line, amount: lineAmount(line, month), prev: previousLineAmount(all, line, month) }));
  const prev = prevMonth(month);
  const prevLines = all.filter((l) => isLineActive(l, prev));
  const byWho = new Map<string, { who: string; total: Won; fixed: Won }>();
  let total = 0;
  let fixedTotal = 0;
  for (const { line, amount } of lines) {
    total += amount;
    if (line.section === 'fixed') fixedTotal += amount;
    const w = byWho.get(line.who) ?? { who: line.who, total: 0, fixed: 0 };
    w.total += amount;
    if (line.section === 'fixed') w.fixed += amount;
    byWho.set(line.who, w);
  }
  return {
    group,
    lines,
    total,
    fixedTotal,
    byWho: [...byWho.values()],
    prevTotal: prevLines.length > 0 ? prevLines.reduce((s, l) => s + lineAmount(l, prev), 0) : null,
  };
}

/** 그달 예산표 전체 */
export function budgetMonthPlan(data: LedgerData, month: YearMonth): BudgetPlanView {
  const groups = activeGroups(data).map((g) => budgetGroupView(data, g, month));
  const incomes = groups.filter((g) => g.group.kind === 'in');
  const outs = groups.filter((g) => g.group.kind === 'out');
  const incomeTotal = incomes.reduce((s, g) => s + g.total, 0);
  const outTotal = outs.reduce((s, g) => s + g.total, 0);
  return { month, incomes, outs, incomeTotal, outTotal, fixedTotal: outs.reduce((s, g) => s + g.fixedTotal, 0), left: incomeTotal - outTotal };
}

/** 보냈어요 체크 id */
export function budgetSentId(month: YearMonth, groupId: Id, who: string): Id {
  return `sent:${month}:${groupId}:${who}`;
}

export interface TransferRow {
  groupId: Id;
  group: BudgetGroup;
  /** 사람 몫으로 나눠 보내면 그 사람, 아니면 null (묶음 하나로 보내요) */
  who: string | null;
  amount: Won;
  fixed: Won;
  prevAmount: Won | null;
  sent: BudgetSent | null;
}

export interface TransferDay {
  day: number;
  total: Won;
  rows: TransferRow[];
  sentCount: number;
}

/**
 * [이체하기]: 보내는 묶음을 이체일별로. 한 묶음에 사람 몫(함께 말고)이 둘 이상이면 사람마다 한 줄씩
 * (생활비 민구 · 생활비 기쁜 · 생활비 함께), 아니면 묶음 한 줄이에요. 0원 줄은 빼요
 */
export function transferDays(data: LedgerData, month: YearMonth): TransferDay[] {
  const plan = budgetMonthPlan(data, month);
  const sent = new Map((data.budgetSent ?? []).filter((s) => !s.deleted && s.month === month).map((s) => [s.id, s] as const));
  const prevPlan = budgetMonthPlan(data, prevMonth(month));
  const prevByGroup = new Map(prevPlan.outs.map((g) => [g.group.id, g] as const));
  const days = new Map<number, TransferRow[]>();
  for (const g of plan.outs) {
    const people = g.byWho.filter((w) => w.who !== BUDGET_TOGETHER);
    const split = people.length >= 2;
    const prevG = prevByGroup.get(g.group.id) ?? null;
    const rows: TransferRow[] = split
      ? g.byWho.map((w) => ({
          groupId: g.group.id,
          group: g.group,
          who: w.who,
          amount: w.total,
          fixed: w.fixed,
          prevAmount: prevG ? (prevG.byWho.find((p) => p.who === w.who)?.total ?? null) : null,
          sent: sent.get(budgetSentId(month, g.group.id, w.who)) ?? null,
        }))
      : [
          {
            groupId: g.group.id,
            group: g.group,
            who: null,
            amount: g.total,
            fixed: g.fixedTotal,
            prevAmount: prevG ? prevG.total : null,
            sent: sent.get(budgetSentId(month, g.group.id, '')) ?? null,
          },
        ];
    const list = days.get(g.group.day) ?? [];
    list.push(...rows.filter((r) => r.amount > 0));
    days.set(g.group.day, list);
  }
  return [...days.entries()]
    .filter(([, rows]) => rows.length > 0)
    .sort((a, b) => a[0] - b[0])
    .map(([day, rows]) => ({ day, rows, total: rows.reduce((s, r) => s + r.amount, 0), sentCount: rows.filter((r) => r.sent).length }));
}
