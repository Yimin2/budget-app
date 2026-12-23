/**
 * 청구를 매달 나눠서 돌려주기 (할부, 2026-12-23).
 * 카드 할부로 낸 이벤트 비용은 낸 사람에게 매달 카드값이 나갈 때마다 그달 몫만 돌려줄 수 있어요.
 * - 달마다 지출 한 줄: id 'inst:<원래 지출 id>:<회차>', 할부회차 · 할부개월 칸. 그달이 되면 줄 돈에 나와요 (pendingClaims)
 * - 이미 있는 청구(엑셀에서 온 것 포함)를 나누면 원래 줄은 지운 표시만 해요. 엑셀을 다시 올려도 나눈 줄이 있으면 '이미 있음'이에요
 */
import { addMonths, dateInMonth, isValidMonth, monthOf } from './dates';
import { isClaimSettled } from './claims';
import { splitTotal } from './installments';
import type { Expense, Id, ISODate, LedgerData, Won, YearMonth } from './types';

export const MAX_CLAIM_MONTHS = 60;

export interface ClaimSplit {
  /** 몇 번에 나눠 (2~60) */
  months: number;
  /** 첫 번째를 돌려주는 달 */
  firstMonth: YearMonth;
}

export interface ClaimPart {
  id: Id;
  date: ISODate;
  amount: Won;
  installmentNo: number;
  installmentCount: number;
}

const PART = /^inst:(.+):(\d+)$/;

export function claimPartId(baseId: Id, no: number): Id {
  return `inst:${baseId}:${no}`;
}

/** 나눈 줄이면 원래 지출 id, 아니면 null */
export function claimPartBase(id: Id): Id | null {
  return PART.exec(id)?.[1] ?? null;
}

/** 나누는 입력 확인. 문제가 없으면 null */
export function claimSplitError(total: Won, split: ClaimSplit): string | null {
  if (!Number.isInteger(split.months) || split.months < 2 || split.months > MAX_CLAIM_MONTHS) return `2~${MAX_CLAIM_MONTHS}개월로 골라 주세요`;
  if (!isValidMonth(split.firstMonth)) return '첫 달을 골라 주세요';
  if (total < split.months) return '금액이 개월 수보다 적어요';
  return null;
}

/** 달마다 돌려줄 몫. 날짜는 낸 날과 같은 날(없으면 말일), 나누고 남는 원은 첫 번째에 */
export function claimParts(base: { id: Id; date: ISODate; amount: Won }, split: ClaimSplit): ClaimPart[] {
  const day = Number(base.date.slice(8, 10));
  return splitTotal(base.amount, split.months).map((amount, i) => ({
    id: claimPartId(base.id, i + 1),
    date: dateInMonth(addMonths(split.firstMonth, i), day),
    amount,
    installmentNo: i + 1,
    installmentCount: split.months,
  }));
}

/** '3/12' (나눈 청구가 아니면 빈 글) */
export function claimPartText(e: Pick<Expense, 'installmentNo' | 'installmentCount'>): string {
  return e.installmentNo && e.installmentCount ? `${e.installmentNo}/${e.installmentCount}` : '';
}

/** 아직 때가 안 된 몫: 그달 1일부터 줄 돈에 나와요 */
export function isFutureClaimPart(e: Pick<Expense, 'installmentNo' | 'date'>, today: ISODate): boolean {
  return !!e.installmentNo && monthOf(e.date) > monthOf(today);
}

export interface ClaimInstallment {
  baseId: Id;
  memo: string;
  payer: string;
  count: number;
  /** 돌려준 횟수 */
  paid: number;
  /** 아직 안 준 몫 (오래된 것부터) */
  left: Expense[];
  leftTotal: Won;
}

/** 나눠서 주는 중인 청구 (다 준 것은 빼요). 다음 줄 날이 가까운 것부터 */
export function claimInstallments(data: LedgerData): ClaimInstallment[] {
  const map = new Map<Id, Expense[]>();
  for (const e of data.expenses) {
    const base = claimPartBase(e.id);
    if (!base || e.deleted || !e.installmentNo || !e.paidBy) continue;
    map.set(base, [...(map.get(base) ?? []), e]);
  }
  const out: ClaimInstallment[] = [];
  for (const [baseId, rows] of map) {
    const left = rows.filter((e) => !isClaimSettled(data, e.id)).sort((a, b) => a.installmentNo! - b.installmentNo!);
    const first = left[0];
    if (!first) continue;
    out.push({
      baseId,
      memo: first.memo,
      payer: first.paidBy!.trim(),
      count: first.installmentCount ?? rows.length,
      paid: rows.length - left.length,
      left,
      leftTotal: left.reduce((s, e) => s + e.amount, 0),
    });
  }
  return out.sort((a, b) => (a.left[0]!.date < b.left[0]!.date ? -1 : a.left[0]!.date > b.left[0]!.date ? 1 : 0));
}

/**
 * 남은 몫을 한 번에 주는 청구 하나로 모아요. 바꿀 줄만 돌려줘요.
 * 아직 하나도 안 줬고 나누기 전 줄이 있으면 그 줄을 되살리고, 아니면 남은 첫 줄에 남은 금액을 모두 담아요
 */
export function mergeClaimParts(data: LedgerData, baseId: Id, today: ISODate): Expense[] {
  const it = claimInstallments(data).find((x) => x.baseId === baseId);
  if (!it) return [];
  const drop = (e: Expense): Expense => ({ ...e, deleted: true });
  const original = data.expenses.find((e) => e.id === baseId && e.deleted);
  if (it.paid === 0 && original && original.amount === it.leftTotal) return [{ ...original, deleted: false }, ...it.left.map(drop)];
  const [first, ...rest] = it.left;
  return [
    { ...first!, amount: it.leftTotal, date: first!.date > today ? today : first!.date, installmentNo: null, installmentCount: null },
    ...rest.map(drop),
  ];
}
