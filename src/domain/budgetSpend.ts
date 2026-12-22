import { budgetMonthPlan, isSavingGroup } from './budgetPlan';
import { monthOf } from './dates';
import { budgetState, type BudgetState } from './stats';
import type { Expense, LedgerData, Won, YearMonth } from './types';

/** 예산표 항목 하나와 그달 쓴 돈 */
export interface PlanSpendRow {
  key: string;
  name: string;
  budget: Won;
  spent: Won;
  ratio: number;
  state: BudgetState;
  /** 이름이 같은 카테고리가 있어 쓴 돈을 셀 수 있는지 */
  matched: boolean;
}

export interface PlanSpend {
  rows: PlanSpendRow[];
  budget: Won;
  spent: Won;
  overCount: number;
  warningCount: number;
}

const FIXED = '_fixed';
const OTHER = '_other';

/** 이름을 낱말로: '식비 · 장보기' → 식, 장보기 / '주거/통신' → 주거, 통신 (끝의 '비'는 떼고 견줘요) */
function words(name: string): string[] {
  return name.split(/[·/,&\s]+/).map((w) => (w.length > 1 ? w.replace(/비$/, '') : w)).filter(Boolean);
}

/**
 * 통계의 예산: [예산] 화면에 적은 금액 그대로와 그달 쓴 돈 (예산표가 없으면 null → 예전 생활비 예산).
 * 쓴 돈은 카테고리 · 소분류 이름이 예산 항목과 같은 것끼리 세고, 짝이 없거나 여러 항목에 걸리면 '그 밖'에 둬요.
 * 이벤트 묶음과 이벤트통장 지출은 1년 회고에서 따로 보므로 빼요. 저축 묶음도 쓰는 돈이 아니라 빼요
 */
export function budgetPlanSpend(data: LedgerData, month: YearMonth): PlanSpend | null {
  if (!(data.budgetGroups ?? []).some((g) => !g.deleted && g.kind === 'out')) return null;
  const targets = new Map<string, { name: string; budget: Won; spent: Won; matched: boolean }>();
  const byWord = new Map<string, Set<string>>();
  for (const g of budgetMonthPlan(data, month).outs) {
    if (isSavingGroup(g.group) || g.group.name.includes('이벤트')) continue;
    for (const { line, amount } of g.lines) {
      const key = line.section === 'fixed' ? FIXED : line.name.trim();
      const t = targets.get(key) ?? { name: key === FIXED ? '고정비' : key, budget: 0, spent: 0, matched: false };
      t.budget += amount;
      targets.set(key, t);
      for (const w of words(line.name)) byWord.set(w, (byWord.get(w) ?? new Set()).add(key));
    }
  }
  const find = (name: string | null | undefined): string | null => {
    const hit = new Set(words(name ?? '').flatMap((w) => [...(byWord.get(w) ?? [])]));
    return hit.size === 1 ? [...hit][0]! : null;
  };
  const names = new Map(data.categories.map((c) => [c.id, c.name] as const));
  const roles = new Map(data.accounts.map((a) => [a.id, a.role] as const));
  const allowance = [...targets.keys()].find((k) => k.includes('용돈')) ?? null;
  const targetOf = (e: Expense): string | null => {
    if (e.fixedExpenseId !== null && targets.has(FIXED)) return FIXED;
    if (allowance && roles.get(e.accountId) === 'allowance') return allowance;
    return find(e.subcategory) ?? find(e.categoryId ? names.get(e.categoryId) : null);
  };

  for (const c of data.categories) {
    const key = c.deleted ? null : find(c.name);
    if (key) targets.get(key)!.matched = true;
  }
  let other = 0;
  let spent = 0;
  for (const e of data.expenses) {
    if (e.deleted || monthOf(e.date) !== month || e.eventId !== null || roles.get(e.accountId) === 'event') continue;
    spent += e.amount;
    const key = targetOf(e);
    if (!key) {
      other += e.amount;
      continue;
    }
    const t = targets.get(key)!;
    t.spent += e.amount;
    t.matched = true;
  }
  const rows: PlanSpendRow[] = [...targets].map(([key, t]) => ({
    key, ...t, ratio: t.budget > 0 ? t.spent / t.budget : 0, state: budgetState(t.spent, t.budget),
  }));
  rows.sort((a, b) => Number(a.key === FIXED) - Number(b.key === FIXED));
  if (other !== 0) rows.push({ key: OTHER, name: '그 밖 (예산에 없는 지출)', budget: 0, spent: other, ratio: 0, state: 'none', matched: true });
  return {
    rows,
    budget: rows.reduce((s, r) => s + r.budget, 0),
    spent,
    overCount: rows.filter((r) => r.state === 'over').length,
    warningCount: rows.filter((r) => r.state === 'warning').length,
  };
}
