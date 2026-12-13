'use client';

import { useId, useMemo } from 'react';
import { daysBetween, eventLedgerMonths, formatShortDate, formatWon, monthOf, upcomingByMonth, type TripStatus, type UpcomingMonth } from '@/domain';
import type { ISODate, LedgerData } from '@/domain/types';
import { Money, StatTile } from '@/ui';
import styles from './eventLedger.module.css';

/**
 * 이벤트 한눈에 (PLAN 0장, 2026-12-12): 이번 달 쓴 돈 · 앞으로 12개월 나갈 돈 · 다음 일정 · 다음 여행 네 칸.
 * 달마다 나갈 일정은 아래 '연간 일정'에 있어서 여기서는 합계만 보여 줘요. 통장 잔액은 셈하지 않아요
 */
export function EventSummary({ data, today, trips }: { data: LedgerData; today: ISODate; trips: TripStatus[] }) {
  const titleId = useId();
  const months = useMemo<UpcomingMonth[]>(() => upcomingByMonth(data, today, 12), [data, today]);
  const thisMonth = useMemo(() => eventLedgerMonths(data).find((m) => m.month === monthOf(today)), [data, today]);
  const total = months.reduce((s, m) => s + m.total, 0);
  const count = months.reduce((s, m) => s + m.items.length, 0);
  const next = months.flatMap((m) => m.items).find((it) => it.kind === 'event');
  const nextTrip = trips.filter((t) => t.phase !== 'past').sort((a, b) => (a.trip.startDate < b.trip.startDate ? -1 : 1))[0];
  const eventCount = months.reduce((s, m) => s + m.items.filter((it) => it.kind === 'event').length, 0);
  return (
    <section className={styles.summary} aria-labelledby={titleId}>
      <h2 id={titleId} className="sr-only">
        이벤트 한눈에
      </h2>
      <StatTile
        variant="brand"
        label="이번 달 쓴 돈"
        value={<Money amount={thisMonth?.total ?? 0} />}
        sub={thisMonth ? `${thisMonth.expenses.length}건` : '아직 없어요'}
      />
      <StatTile label="앞으로 12개월" value={<Money amount={total} />} sub={count > 0 ? `일정 ${eventCount}${count > eventCount ? ` · 여행 ${count - eventCount}` : ''}` : '등록한 일정이 없어요'} />
      <StatTile
        className={styles.nextTile}
        label="다음 일정"
        value={next ? next.name : '없어요'}
        sub={next ? `${formatShortDate(next.date)} · ${formatWon(next.amount)} · D-${daysBetween(today, next.date)}` : '아래에서 일정을 등록해요'}
      />
      <StatTile
        className={styles.nextTile}
        label="다음 여행"
        value={nextTrip ? `✈ ${nextTrip.trip.name}` : '없어요'}
        sub={
          nextTrip
            ? nextTrip.phase === 'ongoing'
              ? '여행 중이에요'
              : `${formatShortDate(nextTrip.trip.startDate)} 출발 · D-${nextTrip.daysUntil ?? 0}`
            : '아래 여행 칸에서 추가해요'
        }
      />
    </section>
  );
}
