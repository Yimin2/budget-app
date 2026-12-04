import { addMonths, compareMonth, dateInMonth, isValidMonth, localDateOf, monthOf, monthRange } from './dates';
import { monthEndFillTransferId, monthEndTransferId } from './ids';
import { firstAccountByRole, livingAccountIdsFor, monthEndItemKey, subtractedOverItems } from './internal';

export { monthEndItemKey, subtractedOverItems };
import { directionParticle, withTopic } from './korean';
import { livingLeftoverItems } from './living';
import { formatWon } from './money';
import type {
  Account, Id, ISODate, LedgerData, MonthEnd, MonthEndFillSource, MonthEndItem, PendingMonthEnd, Transfer, YearMonth, Won,
} from './types';

/** 월말 처리를 거슬러 묻는 최대 달 수 */
export const MONTH_END_LOOKBACK = 12;

/** 월말에 남은 돈을 보낼 곳. keep = 보내지도 넘기지도 않고 생활비 통장에 그대로 (2026-12) */
export type MonthEndDecision = 'reservoir' | 'carryover' | 'allowance' | 'keep';

/**
 * 아직 처리하지 않은 가장 오래된 달의 월말 {month, leftover, over, items}. 없으면 null.
 * - leftover = 남은 항목(양수)의 합, over = 넘친 항목(음수)의 합. items 는 0 이 아닌 항목
 * - 살펴보는 달: max(가계부 만든 달(이 기기 시간대), 마지막으로 처리한 달 + 1, 지난달 − 11) ~ 지난달
 * - 이미 처리(choice ≠ pending)했거나 남은 · 넘친 항목이 없는 달은 건너뛴다
 * - leftover = 0 이면 넘친 돈만 있는 달: 이것도 물어요 (2026-12, 넘친 항목마다 빼기 · 채우기 · 안 빼기)
 */
export function pendingMonthEnd(data: LedgerData, today: ISODate): PendingMonthEnd | null {
  const last = addMonths(monthOf(today), -1);
  let from = addMonths(last, -(MONTH_END_LOOKBACK - 1));
  const created = localDateOf(data.settings.createdAt);
  if (created) {
    const cm = monthOf(created);
    if (isValidMonth(cm) && compareMonth(cm, from) > 0) from = cm;
  }
  for (const m of data.monthEnds) {
    if (m.choice === 'pending' || !isValidMonth(m.month)) continue;
    const after = addMonths(m.month, 1);
    if (compareMonth(after, from) > 0) from = after;
  }
  for (const month of monthRange(from, last)) {
    const existing = data.monthEnds.find((m) => m.month === month);
    if (existing && existing.choice !== 'pending') continue;
    const items = livingLeftoverItems(data, month);
    const leftover = items.reduce((s, i) => s + Math.max(0, i.leftover), 0);
    const over = items.reduce((s, i) => s + Math.min(0, i.leftover), 0);
    if (leftover > 0 || over < 0) return { month, leftover, over, items };
  }
  return null;
}

/**
 * 생활비 통장 주인의 용돈 통장. 생활비 통장 주인(이름 · 이메일)과 같은 주인인 용돈 통장, 없으면 null
 */
export function allowanceAccountFor(data: LedgerData, livingAccountId: Id): Account | null {
  const living = data.accounts.find((a) => a.id === livingAccountId);
  if (!living) return null;
  const name = living.ownerName?.trim() || null;
  const email = living.ownerEmail?.trim().toLowerCase() || null;
  if (!name && !email) return null;
  return (
    data.accounts
      .filter((a) => !a.deleted && a.role === 'allowance')
      .sort((a, b) => a.order - b.order)
      .find((a) => (email && a.ownerEmail?.trim().toLowerCase() === email) || (name && a.ownerName?.trim() === name)) ?? null
  );
}

/** 남은 항목(양수)을 생활비 통장마다 합해요. 통장이 없는 예전 항목은 첫 생활비 통장 */
function positivesByAccount(items: MonthEndItem[], primary: Id): Map<Id, Won> {
  const per = new Map<Id, Won>();
  for (const i of items) {
    if (i.leftover <= 0) continue;
    const acc = i.accountId ?? primary;
    per.set(acc, (per.get(acc) ?? 0) + i.leftover);
  }
  return per;
}

/** 넘친 항목(음수)을 생활비 통장마다 합해요 (양수로). 통장이 없는 예전 항목은 첫 생활비 통장 */
function overflowByAccount(items: MonthEndItem[], primary: Id): Map<Id, Won> {
  const per = new Map<Id, Won>();
  for (const i of items) {
    if (i.leftover >= 0) continue;
    const acc = i.accountId ?? primary;
    per.set(acc, (per.get(acc) ?? 0) - i.leftover);
  }
  return per;
}

/**
 * '개인 지출용'을 고를 수 있는지: 남은 돈이 있는 생활비 통장마다 주인의 용돈 통장이 있어야 해요.
 * 고를 수 있으면 [생활비 통장, 용돈 통장, 금액] 목록, 아니면 null
 */
export function allowanceTargets(data: LedgerData, month: YearMonth, items: MonthEndItem[]): { from: Id; to: Account; amount: Won }[] | null {
  const primary = livingAccountIdsFor(data, month)[0] ?? null;
  if (!primary) return null;
  const out: { from: Id; to: Account; amount: Won }[] = [];
  for (const [from, amount] of positivesByAccount(items, primary)) {
    const to = allowanceAccountFor(data, from);
    if (!to) return null;
    out.push({ from, to, amount });
  }
  return out.length > 0 ? out : null;
}

/**
 * 넘친 항목을 '개인 용돈'에서 채울 수 있는지: 넘친 돈이 있는 생활비 통장마다 주인의 용돈 통장이 있어야 해요.
 * 채울 수 있으면 [생활비 통장, 용돈 통장, 금액(양수)] 목록, 아니면 null
 */
export function allowanceFillSources(data: LedgerData, month: YearMonth, items: MonthEndItem[]): { to: Id; from: Account; amount: Won }[] | null {
  const primary = livingAccountIdsFor(data, month)[0] ?? null;
  if (!primary) return null;
  const out: { to: Id; from: Account; amount: Won }[] = [];
  for (const [to, amount] of overflowByAccount(items, primary)) {
    const from = allowanceAccountFor(data, to);
    if (!from) return null;
    out.push({ to, from, amount });
  }
  return out.length > 0 ? out : null;
}


/** 남은 항목마다 고르는 것: 다음 달로 넘기기 · 고른 곳(저수지 · 개인 지출용)으로 보내기 · 안 넘기기(통장에 그대로) */
export type MonthEndItemMode = 'carry' | 'send' | 'keep';

/**
 * 월말에 그때그때 골라서 나눈 남은 항목: 넘길 항목 · 보낼 항목(excluded) · 안 넘길 항목(kept).
 * 넘친 항목(음수)은 어느 쪽에도 없어요
 */
export interface MonthEndSplit<T extends MonthEndItem = MonthEndItem> {
  carried: T[];
  /** 보낼 항목 (넘기지 않고 고른 곳으로) */
  excluded: T[];
  /** 안 넘길 항목 (보내지도 않고 통장에 그대로) */
  kept: T[];
  carriedTotal: Won;
  excludedTotal: Won;
  keptTotal: Won;
}

/**
 * 남은 항목(양수)을 보낼 항목 키 · 안 넘길 항목 키로 나눠요 (두 곳에 다 있으면 안 넘기기). 처음엔 모두 넘기기.
 * 항목별 설정은 남기지 않아요 — 다음 달 월말은 다시 모두 넘기기로 시작해요
 */
export function splitMonthEnd<T extends MonthEndItem>(
  items: readonly T[],
  excludedKeys: Iterable<string> = [],
  keptKeys: Iterable<string> = [],
): MonthEndSplit<T> {
  const ex = new Set(excludedKeys);
  const keep = new Set(keptKeys);
  const carried: T[] = [];
  const excluded: T[] = [];
  const kept: T[] = [];
  for (const i of items) {
    if (i.leftover <= 0) continue;
    const k = monthEndItemKey(i);
    (keep.has(k) ? kept : ex.has(k) ? excluded : carried).push(i);
  }
  const sum = (list: T[]) => list.reduce((s, i) => s + i.leftover, 0);
  return { carried, excluded, kept, carriedTotal: sum(carried), excludedTotal: sum(excluded), keptTotal: sum(kept) };
}

/** 넘친 항목마다 고르는 것: 다음 달 같은 항목에서 빼기 · 고른 곳(저수지 · 개인 용돈)에서 채우기 · 안 빼기(통장에 마이너스로) */
export type MonthEndOverMode = 'subtract' | 'fill' | 'keep';

/** 월말에 고른 넘친 항목: 뺄 항목 · 채울 항목 · 안 뺄 항목. 합계는 양수 */
export interface MonthEndOverSplit<T extends MonthEndItem = MonthEndItem> {
  subtracted: T[];
  filled: T[];
  kept: T[];
  subtractedTotal: Won;
  filledTotal: Won;
  keptTotal: Won;
}

/** 넘친 항목(음수)을 채울 항목 키 · 안 뺄 항목 키로 나눠요 (두 곳에 다 있으면 안 빼기). 처음엔 모두 다음 달에서 빼기 */
export function splitMonthEndOver<T extends MonthEndItem>(
  items: readonly T[],
  fillKeys: Iterable<string> = [],
  keptKeys: Iterable<string> = [],
): MonthEndOverSplit<T> {
  const fill = new Set(fillKeys);
  const keep = new Set(keptKeys);
  const subtracted: T[] = [];
  const filled: T[] = [];
  const kept: T[] = [];
  for (const i of items) {
    if (i.leftover >= 0) continue;
    const k = monthEndItemKey(i);
    (keep.has(k) ? kept : fill.has(k) ? filled : subtracted).push(i);
  }
  const sum = (list: T[]) => list.reduce((s, i) => s - i.leftover, 0);
  return { subtracted, filled, kept, subtractedTotal: sum(subtracted), filledTotal: sum(filled), keptTotal: sum(kept) };
}

/**
 * 월말 행에서 넘친 돈을 어떻게 했는지 (양수): 다음 달에서 뺀 돈 · 채운 돈 · 안 뺀 돈.
 * 예전 행(채운항목 · 안뺀항목 없음)은 넘친 돈 모두 다음 달에서 빼요. 넘친 돈을 빼지 않던 더 예전 행(넘친돈이월 없음 · 이월 아님)은 0
 */
export function monthEndOverOutcome(
  m: Pick<MonthEnd, 'choice' | 'items'> & Partial<Pick<MonthEnd, 'filled' | 'overKept' | 'overCarried'>>,
): { subtracted: Won; filled: Won; kept: Won } {
  if (m.choice === 'pending') return { subtracted: 0, filled: 0, kept: 0 };
  const neg = (list: MonthEndItem[] | null | undefined) => (list ?? []).reduce((s, i) => s - Math.min(0, i.leftover), 0);
  const filled = neg(m.filled);
  const kept = neg(m.overKept);
  const subtracted = m.choice === 'carryover' || m.overCarried ? neg(subtractedOverItems(m)) : 0;
  return { subtracted, filled, kept };
}

/**
 * 넘친 돈을 어떻게 했는지 한 문장으로: '넘친 15,000원은 저수지에서 채웠어요',
 * 둘 이상이면 '넘친 돈 중 ○원은 12월 예산에서 빼고 ○원은 저수지에서 채웠어요'. 모두 0 이면 빈 문자열
 * - target: 빼는 달 이름 ('이번 달' · '12월'), from: 채운 곳 ('저수지' · '개인 용돈')
 */
export function monthEndOverText(o: { subtracted: Won; filled: Won; kept: Won }, target: string, from: string): string {
  const parts = [
    o.subtracted > 0 ? { amt: o.subtracted, dir: `${target} 예산에서 `, mid: '빼고', end: '빼요' } : null,
    o.filled > 0 ? { amt: o.filled, dir: `${from}에서 `, mid: '채우고', end: '채웠어요' } : null,
    o.kept > 0 ? { amt: o.kept, dir: '', mid: '안 빼고', end: '안 뺐어요' } : null,
  ].filter((p) => p !== null);
  if (parts.length === 0) return '';
  if (parts.length === 1) return `넘친 ${withTopic(formatWon(parts[0]!.amt))} ${parts[0]!.dir}${parts[0]!.end}`;
  const body = parts.map((p, n) => `${withTopic(formatWon(p.amt))} ${p.dir}${n === parts.length - 1 ? p.end : p.mid}`);
  return `넘친 돈 중 ${body.join(parts.length > 2 ? ', ' : ' ')}`;
}

/** 월말 행에서 넘긴 돈 · 보낸 돈 · 안 넘긴 돈 (남은 항목만). 예전 행도 예전 뜻 그대로 읽어요 */
export function monthEndOutcome(m: Pick<MonthEnd, 'choice' | 'leftover' | 'carried' | 'kept'>): { carried: Won; sent: Won; kept: Won } {
  const pos = (list: MonthEndItem[] | null | undefined) => (list ?? []).reduce((s, i) => s + Math.max(0, i.leftover), 0);
  const total = Math.max(0, m.leftover);
  if (m.choice === 'pending') return { carried: 0, sent: 0, kept: 0 };
  if (m.choice === 'carryover') return { carried: total, sent: 0, kept: 0 };
  const carried = Math.min(pos(m.carried), total);
  // 그대로(keep): 보낸 돈 없음. 안넘긴항목이 비어 있으면 넘기지 않은 나머지가 모두 그대로
  if (m.choice === 'keep') return { carried, sent: 0, kept: total - carried };
  const kept = Math.min(pos(m.kept), total - carried);
  return { carried, sent: total - carried - kept, kept };
}

/**
 * 월말에 한 일을 한 문장으로 (토스트 · 홈 메모): '32,000원은 12월로 넘기고 15,000원은 저수지로 보냈어요',
 * 셋 다 있으면 '○원은 12월로, ○원은 저수지로, ○원은 그대로 뒀어요'. 0 인 몫은 빼요. 모두 0 이면 빈 문자열
 * - target: 넘긴 달 이름 ('이번 달' · '12월'), dest: 보낸 곳 ('저수지' · '개인 지출용' · '용돈 통장')
 * - over 를 주면 넘친 돈 문장을 뒤에 붙여요: '… 넘겼어요. 넘친 15,000원은 저수지에서 채웠어요' (monthEndOverText)
 */
export function monthEndSummaryText(
  o: { carried: Won; sent: Won; kept: Won },
  target: string,
  dest: string,
  over: { subtracted: Won; filled: Won; kept: Won; from: string } | null = null,
): string {
  const left = leftoverSummaryText(o, target, dest);
  const overText = over ? monthEndOverText(over, target, over.from) : '';
  return left && overText ? `${left}. ${overText}` : left || overText;
}

function leftoverSummaryText(o: { carried: Won; sent: Won; kept: Won }, target: string, dest: string): string {
  const parts = [
    o.carried > 0 ? { amt: o.carried, dir: `${target}${directionParticle(target)}`, mid: '넘기고', end: '넘겼어요' } : null,
    o.sent > 0 ? { amt: o.sent, dir: `${dest}${directionParticle(dest)}`, mid: '보내고', end: '보냈어요' } : null,
    o.kept > 0 ? { amt: o.kept, dir: '통장에 그대로', mid: '두고', end: '뒀어요' } : null,
  ].filter((p) => p !== null);
  const head = (p: (typeof parts)[number]) => `${withTopic(formatWon(p.amt))} ${p.dir}`;
  if (parts.length === 0) return '';
  if (parts.length === 1) return `${head(parts[0]!)} ${parts[0]!.end}`;
  if (parts.length === 2) return `${head(parts[0]!)} ${parts[0]!.mid} ${head(parts[1]!)} ${parts[1]!.end}`;
  return `${head(parts[0]!)}, ${head(parts[1]!)}, ${withTopic(formatWon(o.kept))} 그대로 뒀어요`;
}

/** 넘친 항목마다 고른 것 (월말 그때그때, 저장하는 항목별 설정 없음): 채울 항목 키 · 안 뺄 항목 키 · 채울 곳 */
export interface MonthEndOverChoice {
  fillKeys?: readonly string[] | null;
  keptKeys?: readonly string[] | null;
  fillFrom?: MonthEndFillSource | null;
}

/**
 * 결정 기록: MonthEnd 행(항목별 남은 돈 포함, overCarried) + 저수지 · 용돈이면 생활비 통장에서 나가는 이체(done, 다음 달 1일).
 * - 보내는 돈은 남은 항목(양수)만이에요
 * - 저수지: 생활비 통장마다 남은 항목 합을 저수지로. 첫 생활비 통장은 monthend:<월>, 나머지는 monthend:<월>@<통장id>
 * - 용돈: 생활비 통장마다 그 주인의 용돈 통장으로 (id 같은 방식). 용돈 통장이 없으면 보낼 수 없어요(이체 없음)
 * - 이월: 다음 달 computeLiving 이 items 를 같은 통장 · 같은 항목에 더해요
 * - 그대로(keep): 이체 없음. 남은 돈은 생활비 통장에 그대로, 다음 달 예산에 더하지 않아요
 * - 월말에 항목마다 골랐으면(excludedKeys = 보낼 항목, keptKeys = 안 넘길 항목, monthEndItemKey) 나눠서 적어요:
 *   보낼 항목이 있으면 choice 는 그 곳(저수지 · 용돈), 없고 안 넘길 항목이 있으면 '그대로', 둘 다 없으면 '이월'.
 *   넘긴 항목은 carried(이월이 아닐 때), 안 넘긴 항목은 kept 에 적고, 보낼 항목의 돈만 이체해요.
 *   picked 가 이월 · 그대로면 보낼 항목은 넘겨요. 이체 id · 행 키는 그대로라 같은 달을 다시 적어도 늘어나지 않아요
 * - 넘친 항목(음수)은 처음엔 모두 다음 달 같은 항목에서 빼요. overflow 로 골랐으면 (2026-12):
 *   채울 항목은 filled + fillFrom 에 적고 채울 곳(저수지 · 그 통장 주인의 용돈 통장) → 생활비 통장 이체
 *   (monthend:<월>:fill, 첫 생활비 통장이 아니면 monthend:<월>:fill@<통장id>). 채울 곳이 없는 통장의 항목은 빼기로 둬요.
 *   안 뺄 항목은 overKept 에 적고 아무것도 하지 않아요 (생활비 통장에 마이너스로 남아요)
 */
export function decideMonthEnd(
  data: LedgerData,
  month: YearMonth,
  leftover: Won,
  picked: MonthEndDecision,
  author: string,
  now: string,
  items: MonthEndItem[] | null = null,
  excludedKeys: readonly string[] | null = null,
  keptKeys: readonly string[] | null = null,
  overflow: MonthEndOverChoice | null = null,
): { monthEnd: MonthEnd; transfer: Transfer | null; transfers: Transfer[] } {
  const clean = items
    ? items
        .filter((i) => i.leftover !== 0)
        .map((i) => ({ categoryId: i.categoryId, leftover: i.leftover, ...(i.accountId ? { accountId: i.accountId } : {}) }))
    : null;
  const sends = picked === 'reservoir' || picked === 'allowance';
  // 그대로를 항목 없이 고르면 모든 남은 항목을 안 넘겨요
  const keepKeys = keptKeys ?? (picked === 'keep' && clean ? clean.map(monthEndItemKey) : null);
  // 그달만 골라서 나눈 경우 (항목 구분 없는 예전 기록이나 그냥 이월은 나누지 않아요)
  const split =
    clean && clean.length > 0 && ((excludedKeys && sends) || (keepKeys && keepKeys.length > 0))
      ? splitMonthEnd(clean, sends ? (excludedKeys ?? []) : [], keepKeys ?? [])
      : null;
  const choice: MonthEndDecision = !split
    ? picked
    : split.excluded.length > 0
      ? picked
      : split.kept.length > 0
        ? 'keep'
        : 'carryover';
  const carried = split && choice !== 'carryover' && split.carried.length > 0 ? split.carried : null;
  const kept = split && split.kept.length > 0 ? split.kept : null;
  const ids = livingAccountIdsFor(data, month);
  const primary = ids[0] ?? null;
  const reservoir = firstAccountByRole(data, 'reservoir');
  const make = (id: string, from: Id, to: Id, amount: Won, memo: string): Transfer => ({
    id,
    date: dateInMonth(addMonths(month, 1), 1),
    kind: 'transfer',
    fromAccountId: from,
    toAccountId: to,
    amount,
    status: 'done',
    ruleId: null,
    memo,
    author,
    createdAt: now,
    updatedAt: now,
    deleted: false,
  });
  const idFor = (base: string, acc: Id) => (acc === primary ? base : `${base}@${acc}`);

  // 넘친 항목: 채우기 · 안 빼기 (나머지는 다음 달에서 빼요)
  const fillFrom = overflow?.fillFrom ?? null;
  const overSplit = clean && overflow ? splitMonthEndOver(clean, fillFrom ? (overflow.fillKeys ?? []) : [], overflow.keptKeys ?? []) : null;
  const fillTransfers: Transfer[] = [];
  let filled: MonthEndItem[] = [];
  if (overSplit && fillFrom && primary && overSplit.filled.length > 0) {
    const blocked = new Set<Id>();
    for (const [acc, amount] of overflowByAccount(overSplit.filled, primary)) {
      const src = fillFrom === 'reservoir' ? reservoir : allowanceAccountFor(data, acc);
      if (!src || src.id === acc) blocked.add(acc);
      else fillTransfers.push(make(idFor(monthEndFillTransferId(month), acc), src.id, acc, amount, fillFrom === 'reservoir' ? '넘친 생활비 채우기' : '넘친 생활비 채우기 ← 용돈'));
    }
    // 채울 곳이 없는 통장의 항목은 다음 달에서 빼요
    filled = overSplit.filled.filter((i) => !blocked.has(i.accountId ?? primary));
  }
  const overKept = overSplit?.kept ?? [];

  const monthEnd: MonthEnd = {
    month, leftover, choice, decidedBy: author, decidedAt: now, items: clean && clean.length > 0 ? clean : null, overCarried: true,
    ...(carried ? { carried } : {}),
    ...(kept ? { kept } : {}),
    ...(filled.length > 0 ? { filled, fillFrom } : {}),
    ...(overKept.length > 0 ? { overKept } : {}),
  };
  const done = (sendTransfers: Transfer[]) => {
    const transfers = [...sendTransfers, ...fillTransfers];
    return { monthEnd, transfer: sendTransfers[0] ?? null, transfers };
  };
  if (choice === 'carryover' || choice === 'keep' || leftover <= 0 || !primary) return done([]);
  // 예전 기록처럼 항목 구분이 없으면 합계 한 줄
  // 나눴으면 보낼 항목만 보내요
  const per = split ? positivesByAccount(split.excluded, primary) : clean && clean.length > 0 ? positivesByAccount(clean, primary) : new Map([[primary, leftover]]);
  const sendTransfers: Transfer[] = [];
  if (choice === 'reservoir') {
    if (!reservoir) return done([]);
    for (const [acc, amount] of per) if (amount > 0 && acc !== reservoir.id) sendTransfers.push(make(idFor(monthEndTransferId(month), acc), acc, reservoir.id, amount, '남은 생활비'));
  } else {
    for (const [acc, amount] of per) {
      const to = allowanceAccountFor(data, acc);
      if (amount > 0 && to && to.id !== acc) sendTransfers.push(make(idFor(monthEndTransferId(month), acc), acc, to.id, amount, '남은 생활비 → 용돈'));
    }
  }
  return done(sendTransfers);
}
