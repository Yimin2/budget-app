import { addMonths, monthOf } from './dates';
import type { BudgetGroup, BudgetLine, BudgetSent, ISODate, Id, LedgerData, Won, YearMonth } from './types';

/**
 * 한 달 예산표 (2026-12, 노션 '자금 흐름' 대신).
 * 묶음(생활비 · 이벤트 · 용돈 …)마다 항목 줄을 적어 두면 묶음 합계가 그 이체일에 보낼 돈이 돼요.
 * 통장 잔액은 계산하지 않아요 (PLAN 0장): [이체하기]의 체크는 '은행에서 보냈어요' 표시일 뿐이에요.
 */

/** 누구 몫인지 고를 때 '둘이 함께' */
export const BUDGET_TOGETHER = '함께';

/** 처음 예산표를 열 때 만들어 주는 묶음 (노션 페이지의 21일 · 25일 구성). 저수지는 월급마다 남는 돈을 받아요 */
export const DEFAULT_BUDGET_GROUPS: Omit<BudgetGroup, 'id' | 'deleted'>[] = [
  { name: '월급', icon: '💵', kind: 'in', day: 21, order: 0 },
  { name: '생활비', icon: '🛒', kind: 'out', day: 21, order: 1 },
  { name: '이벤트', icon: '🎉', kind: 'out', day: 21, order: 2 },
  { name: '용돈 · 헌금', icon: '👛', kind: 'out', day: 25, order: 3 },
  { name: '투자', icon: '📈', kind: 'out', day: 25, order: 4 },
  { name: '저수지', icon: '🛟', kind: 'out', day: 25, remainder: true, order: 5 },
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

/** 더 줄일 수 있는 돈: 그달 금액 - 줄일 수 있는 금액 (꼭 나가는 돈이거나 이미 그만큼 줄였으면 0) */
export function lineCut(line: BudgetLine, amount: Won): Won {
  return typeof line.cutTo === 'number' ? Math.max(0, amount - line.cutTo) : 0;
}

/** 표 한 줄: 구분과 이름이 같은 항목을 사람 상관없이 모아요 */
export interface BudgetItemRow {
  key: string;
  section: BudgetLine['section'];
  name: string;
  lines: BudgetGroupView['lines'];
  total: Won;
  cut: Won;
}

/** 같은 항목(통신비 민지 · 통신비 준호)을 한 줄로 (처음 나온 순서, 띄어쓰기만 다른 이름은 같은 항목) */
export function budgetItemRows(view: BudgetGroupView): BudgetItemRow[] {
  const rows = new Map<string, BudgetItemRow>();
  for (const l of view.lines) {
    const key = `${l.line.section}:${l.line.name.replace(/\s+/g, '')}`;
    const row = rows.get(key) ?? { key, section: l.line.section, name: l.line.name, lines: [], total: 0, cut: 0 };
    row.lines.push(l);
    row.total += l.amount;
    row.cut += lineCut(l.line, l.amount);
    rows.set(key, row);
  }
  return [...rows.values()];
}

/**
 * 아직 시작하지 않은 항목 (다음 달부터 넣은 항목). 매달 금액을 바꿔 이어진 줄은 이달 표에 이미 있으니 빼요
 */
export function upcomingLines(data: LedgerData, groupId: Id, month: YearMonth): BudgetLine[] {
  const all = (data.budgetLines ?? []).filter((l) => l.groupId === groupId && !l.deleted);
  const now = all.filter((l) => isLineActive(l, month));
  return all
    .filter((l) => l.startMonth > month && !now.some((n) => n.name === l.name && n.who === l.who))
    .sort((a, b) => cmpMonth(a.startMonth, b.startMonth) || a.order - b.order);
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

/** 저축 묶음인지: 정해 둔 값, 없으면 남는 돈 받는 묶음이거나 이름에 저수지 · 투자 · 저축 · 적금 · 청약이 들어가면 저축 */
export function isSavingGroup(g: BudgetGroup): boolean {
  if (typeof g.saving === 'boolean') return g.saving;
  return !!g.remainder || /저수지|투자|저축|적금|청약/.test(g.name);
}

/** 월급을 나눈 비율 한 칸 (들어오는 돈 기준) */
export interface BudgetShare {
  group: BudgetGroup;
  amount: Won;
  /** 0~100 (들어오는 돈이 0이면 0) */
  pct: number;
  saving: boolean;
}

export interface BudgetPlanView {
  month: YearMonth;
  incomes: BudgetGroupView[];
  outs: BudgetGroupView[];
  incomeTotal: Won;
  outTotal: Won;
  fixedTotal: Won;
  /** 더 줄일 수 있는 돈 합 (저축 묶음은 빼요) */
  cutTotal: Won;
  /** 들어오는 돈 - 보낼 돈 (남는 돈 받는 묶음으로 가는 돈. 음수면 정한 예산이 월급보다 많아요) */
  left: Won;
  /** 남는 돈 받는 묶음 (없으면 null) */
  remainder: BudgetGroup | null;
  /** 묶음마다 월급에서 차지하는 몫 (남는 돈 묶음은 남는 돈만큼, 0원 묶음 포함) */
  shares: BudgetShare[];
  /** 지출 · 저축 합 (저축 = 저축 묶음 + 남는 돈) */
  spendTotal: Won;
  saveTotal: Won;
}

/**
 * 살아 있는 묶음 (순서대로). 남는 돈 받는 묶음을 따로 정하지 않았으면 이름에 '저수지'가 들어간 보내는 묶음이 받아요
 * (시트에 붙여넣은 예산표처럼 '남는돈' 칸이 비어 있어도 저수지로 남는 돈이 가요)
 */
function activeGroups(data: LedgerData): BudgetGroup[] {
  const list = (data.budgetGroups ?? []).filter((g) => !g.deleted).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'ko'));
  if (list.some((g) => g.kind === 'out' && g.remainder)) return list;
  const guess = list.find((g) => g.kind === 'out' && g.name.includes('저수지'));
  return guess ? list.map((g) => (g.id === guess.id ? { ...g, remainder: true } : g)) : list;
}

/** 묶음 하나의 그달 모습 */
export function budgetGroupView(data: LedgerData, group: BudgetGroup, month: YearMonth): BudgetGroupView {
  // 남는 돈 받는 묶음(저수지)은 항목을 적지 않아요: 금액은 월급마다 남는 돈으로 셈해요
  const all = group.remainder ? [] : (data.budgetLines ?? []).filter((l) => l.groupId === group.id);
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
  const remainder = outs.find((g) => g.group.remainder)?.group ?? null;
  const left = incomeTotal - outTotal;
  const pct = (n: Won) => (incomeTotal > 0 ? (n / incomeTotal) * 100 : 0);
  const shares: BudgetShare[] = outs.map((g) => {
    const amount = g.group.remainder ? Math.max(0, left) : g.total;
    return { group: g.group, amount, pct: pct(amount), saving: isSavingGroup(g.group) };
  });
  const saveTotal = shares.filter((s) => s.saving).reduce((s, x) => s + x.amount, 0);
  const spendTotal = shares.filter((s) => !s.saving).reduce((s, x) => s + x.amount, 0);
  const cutTotal = outs.filter((g) => !isSavingGroup(g.group)).reduce((s, g) => s + g.lines.reduce((t, l) => t + lineCut(l.line, l.amount), 0), 0);
  return {
    cutTotal, month, incomes, outs, incomeTotal, outTotal, fixedTotal: outs.reduce((s, g) => s + g.fixedTotal, 0), left, remainder, shares, spendTotal, saveTotal,
  };
}

/**
 * 청구를 한 번에 보낼 한도: 예산 화면 이벤트 묶음 금액. 이달에 없으면(다음 달부터 적은 예산) 다음 달 금액, 그것도 없으면 null
 */
export function eventBudgetAmount(data: LedgerData, month: YearMonth): Won | null {
  for (const m of [month, addMonths(month, 1)]) {
    const sum = budgetMonthPlan(data, m)
      .outs.filter((g) => !g.group.remainder && g.group.name.includes('이벤트'))
      .reduce((s, g) => s + g.total, 0);
    if (sum > 0) return sum;
  }
  return null;
}

/** 보냈어요 체크 id */
export function budgetSentId(month: YearMonth, groupId: Id, who: string): Id {
  return `sent:${month}:${groupId}:${who}`;
}

/** 월급 하나: 들어오는 돈 묶음에서 사람마다 (그달 금액 합, 월급날은 날짜를 적은 첫 줄) */
export interface Salary {
  who: string;
  day: number | null;
  amount: Won;
}

/** 그달 월급들 (월급날 순, 날짜 없는 월급은 뒤로) */
export function budgetSalaries(data: LedgerData, month: YearMonth): Salary[] {
  const byWho = new Map<string, Salary>();
  for (const g of budgetMonthPlan(data, month).incomes) {
    for (const { line, amount } of g.lines) {
      const s = byWho.get(line.who) ?? { who: line.who, day: null, amount: 0 };
      s.amount += amount;
      if (s.day === null && typeof line.payDay === 'number' && line.payDay >= 1) s.day = Math.min(31, Math.round(line.payDay));
      byWho.set(line.who, s);
    }
  }
  return [...byWho.values()].sort((a, b) => (a.day ?? 99) - (b.day ?? 99));
}

/** 묶음을 보내는 날: 고른 월급이 있고 그 월급날을 알면 그 날, 아니면 묶음에 적은 이체일 */
/**
 * 묶음을 보내는 월급: 고른 월급(payer), 안 골랐으면 이체일과 월급날이 같은 월급
 * (21일 이체 묶음은 21일에 들어오는 월급에서 보내요)
 */
export function budgetGroupSalary(group: BudgetGroup, salaries: Salary[]): Salary | undefined {
  if (group.payer) return salaries.find((x) => x.who === group.payer);
  return salaries.find((x) => x.day === group.day);
}

export function budgetGroupDay(group: BudgetGroup, salaries: Salary[]): number {
  return budgetGroupSalary(group, salaries)?.day ?? group.day;
}

export interface TransferRow {
  groupId: Id;
  group: BudgetGroup;
  /** 사람 몫으로 나눠 보내는 줄이면 그 사람, 남는 돈 줄이면 그 월급 주인, 묶음 하나로 보내면 null */
  who: string | null;
  amount: Won;
  fixed: Won;
  prevAmount: Won | null;
  sent: BudgetSent | null;
}

export interface TransferDay {
  /** 카드 열쇠: 월급 카드는 'pay:<누구>', 날짜 카드는 'day:<날>' */
  key: string;
  /** 보내는 날 (월급날을 아직 안 적었으면 null) */
  day: number | null;
  /** 이 날 들어오는 월급 (월급과 묶지 않은 날짜 카드는 null) */
  salary: Salary | null;
  /** 보낼 묶음 (남는 돈 줄은 빼고) */
  rows: TransferRow[];
  /** 보낼 묶음 합 */
  total: Won;
  /** 월급 - 보낼 돈 = 남는 돈 받는 묶음으로 보낼 줄 (월급 카드에 남는 돈 묶음이 있고 0원보다 많을 때) */
  remainder: TransferRow | null;
  /** 보낼 돈이 월급보다 많으면 그만큼 (아니면 0) */
  over: Won;
  /** 체크할 줄 수 (남는 돈 줄 포함) · 보낸 줄 수 */
  count: number;
  sentCount: number;
}

/**
 * [이체하기]: 월급날마다 카드 하나. 묶음은 고른 월급(payer)의 카드에 들어가고, 월급에서 보낼 돈을 빼고
 * 남는 돈은 남는 돈 받는 묶음(저수지)으로 보내는 줄이 맨 아래 생겨요. 월급을 안 고른 묶음은 이체일 카드로 모여요.
 * 0원 묶음은 빼요. 통장 잔액이 아니라 정해 둔 예산끼리 셈해요
 */
export function transferDays(data: LedgerData, month: YearMonth): TransferDay[] {
  const plan = budgetMonthPlan(data, month);
  const salaries = budgetSalaries(data, month);
  const sent = new Map((data.budgetSent ?? []).filter((s) => !s.deleted && s.month === month).map((s) => [s.id, s] as const));
  const cards = new Map<string, { day: number | null; salary: Salary | null; rows: TransferRow[] }>();
  for (const s of salaries) cards.set(`pay:${s.who}`, { day: s.day, salary: s, rows: [] });
  for (const g of plan.outs) {
    if (g.group.remainder || g.total <= 0) continue;
    const salary = budgetGroupSalary(g.group, salaries);
    const key = salary ? `pay:${salary.who}` : `day:${g.group.day}`;
    const card = cards.get(key) ?? { day: g.group.day, salary: null, rows: [] };
    // 한 묶음에 사람 몫(함께 말고)이 둘 이상이면 사람마다 한 줄 (생활비 민구 · 생활비 기쁜 · 생활비 함께)
    const split = g.byWho.filter((w) => w.who !== BUDGET_TOGETHER).length >= 2;
    if (split) {
      const prevG = g.prevTotal === null ? null : budgetGroupView(data, g.group, prevMonth(month));
      for (const w of g.byWho) {
        if (w.total <= 0) continue;
        card.rows.push({
          groupId: g.group.id,
          group: g.group,
          who: w.who,
          amount: w.total,
          fixed: w.fixed,
          prevAmount: prevG ? (prevG.byWho.find((p) => p.who === w.who)?.total ?? null) : null,
          sent: sent.get(budgetSentId(month, g.group.id, w.who)) ?? null,
        });
      }
    } else {
      card.rows.push({
        groupId: g.group.id,
        group: g.group,
        who: null,
        amount: g.total,
        fixed: g.fixedTotal,
        // 지난달에 줄이 하나도 없던 묶음(이번 달에 새로 적은 묶음)은 '지난달 0원'을 보이지 않아요
        prevAmount: g.prevTotal,
        sent: sent.get(budgetSentId(month, g.group.id, '')) ?? null,
      });
    }
    cards.set(key, card);
  }
  const out: TransferDay[] = [];
  for (const [key, c] of cards) {
    const total = c.rows.reduce((s, r) => s + r.amount, 0);
    const left = c.salary ? c.salary.amount - total : 0;
    const remainder: TransferRow | null =
      c.salary && plan.remainder && left > 0
        ? {
            groupId: plan.remainder.id,
            group: plan.remainder,
            who: c.salary.who,
            amount: left,
            fixed: 0,
            prevAmount: null,
            sent: sent.get(budgetSentId(month, plan.remainder.id, c.salary.who)) ?? null,
          }
        : null;
    if (c.rows.length === 0 && !remainder) continue;
    const all = remainder ? [...c.rows, remainder] : c.rows;
    out.push({
      key,
      day: c.day,
      salary: c.salary,
      rows: c.rows,
      total,
      remainder,
      over: c.salary && left < 0 ? -left : 0,
      count: all.length,
      sentCount: all.filter((r) => r.sent).length,
    });
  }
  return out.sort((a, b) => (a.day ?? 99) - (b.day ?? 99) || a.key.localeCompare(b.key));
}

/**
 * 새 항목이 처음 들어가는 달 (월급날 기준): 이번 달을 보고 있을 때 월급날 전이면 이번 달 이체부터,
 * 월급날 당일이거나 지났으면 이번 이체는 이미 끝났으니 다음 달 이체부터. 다른 달을 보고 있으면 그 달부터
 */
export function firstBudgetMonth(today: ISODate, viewMonth: YearMonth, payday: number): YearMonth {
  if (monthOf(today) !== viewMonth) return viewMonth;
  return Number(today.slice(8, 10)) < payday ? viewMonth : addMonths(viewMonth, 1);
}
