/**
 * 한 줄로 지출 기록 — PLAN 6 (지출 기록 창).
 * '점심 12000' · '스타벅스 4,500원 카페' · '12000 점심' · '택시 1.2만' 처럼 한 줄을 내용 · 금액 · 카테고리로 나눠요.
 * - 금액: 쉼표 · '원' · '만' · '천'을 받아요 (parseWon). 숫자 낱말이 여럿이면 마지막 것
 * - 내용: 금액 앞의 글. 금액이 맨 앞이면 금액 뒤의 글
 * - 맨 끝 낱말이 카테고리 이름과 같으면(대소문자 무시) 그 카테고리. 내용이 따로 있을 때만 떼어 내요
 *   ('4500 카페'는 내용이 '카페' — 카테고리는 아래 짐작이 같은 이름으로 찾아요)
 * 카테고리 짐작(guessQuickCategory): 같은 내용(normalizeMemo)으로 가장 최근에 쓴 지출의 카테고리 →
 *   내용 안에 든 카테고리 이름(긴 이름 먼저) → 없으면 비워 두고 칩으로 물어요
 * 자동 완성(quickEntrySuggestions): 나(spender.ts)의 최근 6개월 지출을 내용으로 묶어 최대 5개.
 *   앞부분이 맞는 것 → 중간에 든 것 → 쓴 횟수 → 최근 순. 마지막 금액 · 카테고리를 보여 줘요
 * 여러 건 붙여넣기 파서와 나중에 합칠 수 있게 한 줄 해석은 이 파일에만 둬요
 */
import { pickableCategories } from './categories';
import { parseWon } from './money';
import { ledgerPeople } from './people';
import { expenseSpender } from './spender';
import { isSuggestableExpense, monthsBefore, normalizeMemo } from './suggestions';
import type { Category, Expense, Id, ISODate, LedgerData, Won } from './types';

export const QUICK_SUGGESTION_MONTHS = 6;
export const QUICK_SUGGESTION_LIMIT = 5;

export interface QuickEntry {
  /** 금액 앞(또는 뒤)의 글, 앞뒤 · 겹친 공백 정리 */
  memo: string;
  amount: Won | null;
  /** 맨 끝 낱말로 고른 카테고리 */
  categoryId: Id | null;
}

/** 금액으로 읽을 수 있는 낱말 (숫자가 하나는 있어야 해요 — '만원'만으로는 금액이 아니에요) */
function amountOf(word: string): Won | null {
  if (!/\d/.test(word)) return null;
  const v = parseWon(word);
  return v !== null && v > 0 ? v : null;
}

function categoryByWord(word: string, categories: Category[]): Category | null {
  const w = normalizeMemo(word);
  if (!w) return null;
  const list = pickableCategories(categories);
  // '카페' 라고 써도 '카페/간식' 을 찾아요 (뱅크샐러드 분류 이름)
  return list.find((c) => normalizeMemo(c.name) === w) ?? list.find((c) => c.name.split('/').some((part) => normalizeMemo(part) === w)) ?? null;
}

/** 한 줄을 내용 · 금액 · 카테고리로 */
export function parseQuickEntry(line: string, categories: Category[] = []): QuickEntry {
  const words = (line ?? '').normalize('NFC').trim().split(/\s+/).filter(Boolean);
  let at = -1;
  for (let i = words.length - 1; i >= 0; i--) {
    if (amountOf(words[i]!) !== null) {
      at = i;
      break;
    }
  }
  if (at < 0) return { memo: words.join(' '), amount: null, categoryId: null };
  const amount = amountOf(words[at]!);
  const before = words.slice(0, at);
  const after = words.slice(at + 1);
  let categoryId: Id | null = null;
  let memoWords: string[];
  if (before.length > 0) {
    // '스타벅스 4500 카페' → 끝 낱말이 카테고리면 떼고, 아니면 내용에 이어 붙여요 (적은 글을 버리지 않게)
    const tail = after.length > 0 ? categoryByWord(after[after.length - 1]!, categories) : null;
    if (tail) {
      categoryId = tail.id;
      memoWords = [...before, ...after.slice(0, -1)];
    } else memoWords = [...before, ...after];
  } else {
    // '12000 점심' · '12000 점심 식비'
    const tail = after.length > 1 ? categoryByWord(after[after.length - 1]!, categories) : null;
    if (tail) {
      categoryId = tail.id;
      memoWords = after.slice(0, -1);
    } else memoWords = after;
  }
  return { memo: memoWords.join(' '), amount, categoryId };
}

const newer = (a: Expense, b: Expense) => a.date > b.date || (a.date === b.date && (a.createdAt ?? '') > (b.createdAt ?? ''));

/**
 * 내용으로 카테고리 짐작: 같은 내용으로 가장 최근에 쓴 지출(오늘까지, 지운 것 · 지운/숨긴 카테고리 제외)의 카테고리 →
 * 내용 안에 든 카테고리 이름(긴 이름 먼저). 없으면 null
 */
export function guessQuickCategory(
  data: Pick<LedgerData, 'expenses' | 'categories'>,
  memo: string,
  today: ISODate,
): Id | null {
  const key = normalizeMemo(memo);
  if (!key) return null;
  const pickable = pickableCategories(data.categories);
  const live = new Set(pickable.map((c) => c.id));
  let last: Expense | null = null;
  for (const e of data.expenses) {
    if (e.deleted || e.date > today || !e.categoryId || !live.has(e.categoryId)) continue;
    if (normalizeMemo(e.memo) !== key) continue;
    if (!last || newer(e, last)) last = e;
  }
  if (last) return last.categoryId;
  const compact = key.replace(/\s/g, '');
  const byName = [...pickable]
    .filter((c) => {
      const n = normalizeMemo(c.name).replace(/\s/g, '');
      return n.length > 0 && compact.includes(n);
    })
    .sort((a, b) => b.name.length - a.name.length);
  return byName[0]?.id ?? null;
}

export interface QuickSuggestion {
  /** 정리한 내용 (묶음 키) */
  key: string;
  memo: string;
  /** 가장 최근 금액 · 카테고리 */
  amount: Won;
  categoryId: Id | null;
  count: number;
  lastDate: ISODate;
}

/**
 * 한 줄 입력 자동 완성. query 는 사람이 적은 내용(금액 뺀 것). 한 글자 이상일 때만.
 * 나의 최근 6개월 지출(자주 쓰는 지출 칩과 같은 기준: 청구 · 자동 기록 · 일정 · 여행 · 예외 제외)을 내용으로 묶어요
 */
export function quickEntrySuggestions(
  data: LedgerData,
  opts: {
    query: string;
    today: ISODate;
    meKey: string | null;
    myLivingId: Id | null;
    months?: number;
    limit?: number;
  },
): QuickSuggestion[] {
  const q = normalizeMemo(opts.query);
  if (!q) return [];
  const me = (opts.meKey ?? '').trim().toLowerCase();
  if (!me && !opts.myLivingId) return [];
  const from = monthsBefore(opts.today, opts.months ?? QUICK_SUGGESTION_MONTHS);
  const people = ledgerPeople(data);
  const live = new Set(pickableCategories(data.categories).map((c) => c.id));

  const groups = new Map<string, { count: number; last: Expense }>();
  for (const e of data.expenses) {
    if (e.date < from || e.date > opts.today || !isSuggestableExpense(e)) continue;
    const key = normalizeMemo(e.memo);
    if (!key || !key.includes(q)) continue;
    const who = expenseSpender(data, e, people);
    const mine = (!!me && who.key === me) || (!!opts.myLivingId && e.accountId === opts.myLivingId && who.source === 'account');
    if (!mine) continue;
    const g = groups.get(key);
    if (!g) groups.set(key, { count: 1, last: e });
    else {
      g.count += 1;
      if (newer(e, g.last)) g.last = e;
    }
  }

  const rows = [...groups].map(([key, { count, last }]) => ({
    key,
    memo: last.memo.trim().replace(/\s+/g, ' '),
    amount: last.amount,
    categoryId: last.categoryId && live.has(last.categoryId) ? last.categoryId : null,
    count,
    lastDate: last.date,
    prefix: key.startsWith(q),
    last,
  }));
  rows.sort((a, b) => {
    if (a.prefix !== b.prefix) return a.prefix ? -1 : 1;
    if (b.count !== a.count) return b.count - a.count;
    if (newer(a.last, b.last)) return -1;
    if (newer(b.last, a.last)) return 1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
  return rows.slice(0, opts.limit ?? QUICK_SUGGESTION_LIMIT).map(({ key, memo, amount, categoryId, count, lastDate }) => ({
    key,
    memo,
    amount,
    categoryId,
    count,
    lastDate,
  }));
}
