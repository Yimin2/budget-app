/**
 * 카테고리는 뱅크샐러드 분류만 (PLAN 0장, 2026-12-09).
 * 열 때 한 번: 뱅크샐러드 분류가 아닌 카테고리는 짝이 맞는 뱅크샐러드 카테고리로 합쳐요 (지난 기록 · 예산 · 일정 · 즐겨찾기를 옮기고
 * 예전 카테고리는 지운 표시만 해요). 짝을 못 찾으면 '미분류'로. 다시 해도 같아요.
 * 뱅크샐러드 분류 = 기본 카테고리 이름(뱅크샐러드 대분류)이거나, 엑셀에서 새 분류로 더한 카테고리(id 'bs:')
 */
import { BANK_CATEGORY_HINTS } from './bankImport';
import { applyMergeRows, planCategoryMerge, type CategoryMergeRows } from './categoryMerge';
import { DEFAULT_CATEGORIES, RETIRED_CATEGORIES } from './defaults';
import type { Category, Id, LedgerData } from './types';

const key = (s: string) => s.normalize('NFC').replace(/\s+/g, '');
const BANK_NAMES = new Set(DEFAULT_CATEGORIES.map((d) => key(d.name)));
const FALLBACK = '미분류';

/** 뱅크샐러드 분류 카테고리인가요 */
export function isBankCategory(c: Pick<Category, 'id' | 'name'>): boolean {
  return BANK_NAMES.has(key(c.name)) || c.id.startsWith('bs:');
}

/** 예전 카테고리 이름 → 합칠 뱅크샐러드 분류 이름: 예전 기본 이름 → 짝 목록 → 대분류의 한쪽 이름 → 비슷한 이름, 못 찾으면 '미분류' */
export function bankCategoryNameFor(name: string): string {
  const n = key(name);
  const retired = RETIRED_CATEGORIES[name.trim()];
  const byKey = retired ? DEFAULT_CATEGORIES.find((d) => d.key === retired) : undefined;
  if (byKey) return byKey.name;
  const legacy = DEFAULT_CATEGORIES.find((d) => d.legacy && key(d.legacy) === n);
  if (legacy) return legacy.name;
  // 짝 목록에서 가장 앞에 있는 이름 (같으면 뱅크샐러드 순서)
  let best: { name: string; rank: number } | null = null;
  for (const d of DEFAULT_CATEGORIES) {
    const rank = (BANK_CATEGORY_HINTS[d.name]?.names ?? []).findIndex((x) => key(x) === n);
    if (rank >= 0 && (!best || rank < best.rank)) best = { name: d.name, rank };
  }
  if (best) return best.name;
  const parts = (d: (typeof DEFAULT_CATEGORIES)[number]) => d.name.split('/').map(key).filter((p) => p.length >= 2);
  const part = DEFAULT_CATEGORIES.find((d) => parts(d).includes(n));
  if (part) return part.name;
  const near = DEFAULT_CATEGORIES.find((d) => parts(d).some((p) => n.includes(p) || (n.length >= 2 && p.includes(n))));
  return near?.name ?? FALLBACK;
}

export interface BankOnlyPlan extends CategoryMergeRows {
  /** 합친 짝 (알림에 써요) */
  moved: { from: string; to: string }[];
}

/** 뱅크샐러드 분류가 아닌 카테고리를 합칠 행. 합칠 게 없으면 null */
export function planBankOnlyCategories(data: LedgerData): BankOnlyPlan | null {
  const sources = data.categories.filter((c) => !c.deleted && !isBankCategory(c));
  if (sources.length === 0) return null;
  let cur = data;
  const acc = {
    expenses: new Map<Id, LedgerData['expenses'][number]>(),
    events: new Map<Id, LedgerData['events'][number]>(),
    favorites: new Map<Id, LedgerData['favorites'][number]>(),
    fixedExpenses: new Map<Id, LedgerData['fixedExpenses'][number]>(),
    categories: new Map<Id, Category>(),
  };
  const moved: BankOnlyPlan['moved'] = [];
  for (const source of sources) {
    const toName = bankCategoryNameFor(source.name);
    const target = cur.categories.find((c) => !c.deleted && isBankCategory(c) && key(c.name) === key(toName));
    if (!target) continue;
    const plan = planCategoryMerge(cur, source.id, target.id);
    cur = applyMergeRows(cur, plan);
    for (const r of plan.expenses) acc.expenses.set(r.id, r);
    for (const r of plan.events) acc.events.set(r.id, r);
    for (const r of plan.favorites) acc.favorites.set(r.id, r);
    for (const r of plan.fixedExpenses) acc.fixedExpenses.set(r.id, r);
    for (const r of plan.categories) acc.categories.set(r.id, r);
    moved.push({ from: source.name, to: target.name });
  }
  if (moved.length === 0) return null;
  return {
    expenses: [...acc.expenses.values()],
    events: [...acc.events.values()],
    favorites: [...acc.favorites.values()],
    fixedExpenses: [...acc.fixedExpenses.values()],
    categories: [...acc.categories.values()],
    moved,
  };
}

/** 알림 문장: '예전 카테고리를 뱅크샐러드 분류로 합쳤어요 (카페 → 카페/간식 · 데이트 → 미분류)' */
export function bankOnlyNotice(plan: Pick<BankOnlyPlan, 'moved'>): string {
  const list = plan.moved.slice(0, 6).map((m) => `${m.from} → ${m.to}`);
  const more = plan.moved.length > 6 ? ` 외 ${plan.moved.length - 6}개` : '';
  return `예전 카테고리를 뱅크샐러드 분류로 합쳤어요 (${list.join(' · ')}${more}). 지난 기록과 예산은 옮겼어요`;
}
