/**
 * 홈 항목별 생활비에서 고른 달에 이 사람 생활비 통장으로 배분할(배분한) 돈 — 새 계산 없이 있는 것을 모아요.
 * - 그달 배분 = 이 통장으로 들어오는 배분 규칙의 그달 회차 (ruleOccurrenceDate). 금액은 이벤트 줄 한도와 같은 방식
 *   (ruleAmountFor: 매달 같은 금액은 그대로, 알아서 맞추기는 windowNeed = 고정비 + 할부 + 생활비 항목 예산)
 * - 실제로 보낸 돈 = 그 회차의 자동 기록 이체 (autoTransferId, isCountedTransfer)
 * - 지난달 월말: 남은 돈은 고른 곳(넘기기 · 개인 지출용 · 저수지)으로, 넘친 돈은 그달 예산에서 빠져요 (monthEnd · computeLiving 이월).
 *   배분 금액은 월말과 상관없어요 (넘긴 돈은 그달 항목 예산에 더해지고, 배분은 그대로)
 */
import { needBreakdownText, windowNeed, isAutoRule, type WindowNeed } from './allocation';
import { isCountedTransfer } from './balances';
import { addMonths, compareMonth, formatMonthKo, monthOf } from './dates';
import { autoTransferId } from './ids';
import { isComputedRule, projectRemainders, ruleAmountFor } from './income';
import { livingAccountIdsFor } from './internal';
import { withTopic } from './korean';
import { monthEndOverText, monthEndSummaryText } from './monthEnd';
import { formatWon } from './money';
import { ruleOccurrenceDate } from './recurring';
import type { Id, ISODate, LedgerData, MonthEndChoice, MonthEndFillSource, MonthEndItem, Won, YearMonth } from './types';

export interface LivingAllocationLine {
  ruleId: Id;
  /** 그달 배분일 */
  date: ISODate;
  /** 계획한 금액 (지금 규칙 · 예산으로 계산) */
  planned: Won;
  /** 기록된 자동 이체 금액 (아직 기록 전이면 null) */
  sent: Won | null;
  /** 알아서 맞추기면 내역 (고정비 · 할부 · 생활비 항목) */
  need: WindowNeed | null;
}

export interface LivingMonthCarry {
  /** 월말을 처리한 달 (고른 달의 앞 달) */
  month: YearMonth;
  choice: Exclude<MonthEndChoice, 'pending'>;
  /** 이 통장의 남은 항목 합 (양수) */
  leftover: Won;
  /** 이 통장의 넘친 항목 중 고른 달 예산에서 빠진 돈 (양수로). 채운 몫 · 안 뺀 몫은 빼요 */
  over: Won;
  /** 넘친 항목 중 채운 몫 (저수지 · 용돈 → 생활비 통장 이체, 2026-12) */
  overFilled?: Won;
  /** 채운 곳 (overFilled 가 있을 때) */
  fillFrom?: MonthEndFillSource;
  /** 넘친 항목 중 안 뺀 몫 (통장에 마이너스로 남김, 2026-12) */
  overKept?: Won;
  /** 저수지 · 용돈으로 보냈거나 그대로 둔 달에 그달 골라서 다음 달로 넘긴 남은 항목 합 (leftover 중 넘긴 몫, 이월이면 0) */
  carried?: Won;
  /** 안 넘기고 생활비 통장에 그대로 둔 남은 항목 합 (leftover 중 그 몫) */
  kept?: Won;
}

export interface LivingAllocationMonth {
  month: YearMonth;
  accountId: Id;
  lines: LivingAllocationLine[];
  planned: Won;
  /** 기록된 이체 합 (하나도 없으면 null) */
  sent: Won | null;
  carry: LivingMonthCarry | null;
}

/** 고른 달에 이 생활비 통장으로 배분할(한) 돈과 앞 달 월말 (홈 항목별 생활비 달 넘기기) */
export function livingAllocationForMonth(data: LedgerData, today: ISODate, accountId: Id, month: YearMonth): LivingAllocationMonth {
  const rules = data.rules.filter((r) => !r.deleted && r.toAccountId === accountId && r.fromAccountId !== accountId);
  const ahead = compareMonth(month, monthOf(today));
  // 남는 돈 전부 규칙은 이번 달부터만 예상할 수 있어요 (이벤트 줄 한도와 같게)
  const remainders = ahead >= 0 && rules.some(isComputedRule) ? projectRemainders(data, today, ahead + 1) : new Map<string, Won>();
  const lines: LivingAllocationLine[] = [];
  for (const r of rules) {
    const date = ruleOccurrenceDate(data, r, month);
    if (date === null) continue;
    const t = data.transfers.find((x) => x.id === autoTransferId(r.id, month));
    const sent = t && isCountedTransfer(data, t) ? t.amount : null;
    lines.push({
      ruleId: r.id,
      date,
      planned: ruleAmountFor(r, month, remainders, data),
      sent,
      need: isAutoRule(r) ? windowNeed(data, accountId, date, r.dayOfMonth) : null,
    });
  }
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const recorded = lines.filter((l) => l.sent !== null);
  return {
    month,
    accountId,
    lines,
    planned: lines.reduce((s, l) => s + l.planned, 0),
    sent: recorded.length > 0 ? recorded.reduce((s, l) => s + (l.sent ?? 0), 0) : null,
    carry: carryInto(data, accountId, month),
  };
}

/** 앞 달 월말에서 이 통장 몫: 남은 돈(보낸 곳) · 넘친 돈(이 달 예산에서 빠짐). 처리 전이거나 둘 다 0 이면 null */
function carryInto(data: LedgerData, accountId: Id, month: YearMonth): LivingMonthCarry | null {
  const prev = addMonths(month, -1);
  const me = data.monthEnds.find((m) => m.month === prev);
  if (!me || me.choice === 'pending') return null;
  const primary = livingAccountIdsFor(data, prev)[0] ?? null;
  let leftover = 0;
  let over = 0;
  if (me.items && me.items.length > 0) {
    for (const i of me.items) {
      if ((i.accountId ?? primary) !== accountId) continue;
      if (i.leftover > 0) leftover += i.leftover;
      else over -= i.leftover;
    }
  } else if (accountId === primary) {
    // 예전 기록 (항목 구분 없음): 합계 하나
    if (me.leftover > 0) leftover = me.leftover;
    else over = -me.leftover;
  }
  // 넘친 돈은 이월이거나 overCarried 기록일 때만 다음 달에서 빠져요 (computeLiving 이월과 같게)
  if (me.choice !== 'carryover' && !me.overCarried) over = 0;
  // 넘친 항목 중 채운 몫 · 안 뺀 몫 (이 통장 항목만)은 예산에서 빼지 않아요
  const mineOver = (list: MonthEndItem[] | null | undefined) =>
    (list ?? []).reduce((s, i) => s + (i.leftover < 0 && (i.accountId ?? primary) === accountId ? -i.leftover : 0), 0);
  const overFilled = me.fillFrom ? mineOver(me.filled) : 0;
  const overKept = mineOver(me.overKept);
  over = Math.max(0, over - overFilled - overKept);
  if (leftover === 0 && over === 0 && overFilled === 0 && overKept === 0) return null;
  // 저수지 · 용돈 · 그대로인 달에 몇 항목만 넘긴 몫 · 안 넘긴 몫 (이 통장 항목만)
  const mine = (list: MonthEndItem[] | null | undefined) =>
    (list ?? []).reduce((s, i) => s + (i.leftover > 0 && (i.accountId ?? primary) === accountId ? i.leftover : 0), 0);
  let carried = 0;
  let kept = 0;
  if (me.choice !== 'carryover' && me.overCarried) {
    carried = Math.min(mine(me.carried), leftover);
    // 그대로: 넘기지 않은 나머지는 모두 통장에 그대로
    kept = me.choice === 'keep' ? leftover - carried : Math.min(mine(me.kept), leftover - carried);
  }
  return {
    month: prev, choice: me.choice, leftover, over, ...(carried > 0 ? { carried } : {}), ...(kept > 0 ? { kept } : {}),
    ...(overFilled > 0 && me.fillFrom ? { overFilled, fillFrom: me.fillFrom } : {}),
    ...(overKept > 0 ? { overKept } : {}),
  };
}

/** 홈 메모에 쓰는 채운 곳 이름 */
const FILLED_FROM: Record<MonthEndFillSource, string> = { reservoir: '저수지', allowance: '개인 용돈' };

/** 홈 메모에 쓰는 보낸 곳 이름 */
const SENT_TO: Record<'reservoir' | 'allowance', string> = { reservoir: '저수지', allowance: '개인 지출용' };

/**
 * 홈 카드에 보여 줄 배분 줄들 (남은 돈 / 넘은 돈 줄과 같은 모양):
 * '12월 배분할 돈 900,000원 · 매달 같은 금액' / '… = 고정비 ○ · 생활비 항목 ○' (알아서 맞추기 하나면 내역),
 * 기록이 있으면 '실제로 보낸 돈 ○원 · 계획보다 ○원 덜 보냈어요', 앞 달 월말이 있으면
 * '11월 남은 돈 8만원은 12월로 넘겼어요' (저수지로 · 개인 지출용으로 보냈어요 · 통장에 그대로 뒀어요 · 나눴으면
 * '… 중 ○원은 12월로 넘기고 ○원은 저수지로 보냈어요' / '… 중 ○원은 12월로, ○원은 저수지로, ○원은 그대로 뒀어요')
 * · '11월 넘은 돈 ○원은 12월 예산에서 빼요'
 */
export function livingAllocationNotes(a: LivingAllocationMonth, today: ISODate): string[] {
  const year = Number(today.slice(0, 4));
  const name = formatMonthKo(a.month, year);
  const past = compareMonth(a.month, monthOf(today)) < 0;
  const out: string[] = [];
  if (a.lines.length > 0) {
    const only = a.lines.length === 1 ? a.lines[0]! : null;
    const detail = only ? (only.need ? ` = ${needBreakdownText(only.need)}` : ' · 매달 같은 금액') : '';
    out.push(`${name} 배분할 돈 ${formatWon(a.planned)}${detail}`);
  }
  if (a.sent !== null) {
    const diff = a.sent - a.planned;
    const gap = diff === 0 ? ' · 계획과 같아요' : ` · 계획보다 ${formatWon(Math.abs(diff))} ${diff > 0 ? '더' : '덜'} 보냈어요`;
    out.push(`실제로 보낸 돈 ${formatWon(a.sent)}${a.lines.length > 0 ? gap : ''}`);
  }
  if (a.carry) {
    const prev = formatMonthKo(a.carry.month, year);
    const c = a.carry;
    const carried = c.choice === 'carryover' ? c.leftover : Math.min(c.carried ?? 0, c.leftover);
    const kept = c.choice === 'carryover' ? 0 : Math.min(c.kept ?? 0, c.leftover - carried);
    const sent = c.choice === 'reservoir' || c.choice === 'allowance' ? c.leftover - carried - kept : 0;
    const dest = c.choice === 'reservoir' || c.choice === 'allowance' ? SENT_TO[c.choice] : '';
    const text = monthEndSummaryText({ carried, sent, kept }, name, dest);
    // 둘 이상으로 나눈 달은 '○월 남은 돈 중 …'
    const split = [carried, sent, kept].filter((n) => n > 0).length > 1;
    if (c.leftover > 0 && text) out.push(`${prev} 남은 돈 ${split ? '중 ' : ''}${text}`);
    const overFilled = c.overFilled ?? 0;
    const overKept = c.overKept ?? 0;
    if (overFilled === 0 && overKept === 0) {
      if (c.over > 0) out.push(`${prev} 넘은 돈 ${withTopic(formatWon(c.over))} ${name} 예산에서 ${past ? '뺐어요' : '빼요'}`);
    } else {
      // 채웠거나 안 뺀 넘친 항목이 있으면 '11월 넘친 돈 중 ○원은 12월 예산에서 빼고 ○원은 저수지에서 채웠어요'
      const from = c.fillFrom ? FILLED_FROM[c.fillFrom] : '';
      out.push(`${prev} ${monthEndOverText({ subtracted: c.over, filled: overFilled, kept: overKept }, name, from)}`);
    }
  }
  return out;
}
