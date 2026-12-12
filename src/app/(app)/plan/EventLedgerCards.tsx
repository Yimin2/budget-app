'use client';

import { useId, useMemo, useState } from 'react';
import { eventLedgerMonths, formatShortDate, formatWon, monthOf, upcomingByMonth, type UpcomingMonth } from '@/domain';
import type { Expense, ISODate, LedgerData, YearMonth } from '@/domain/types';
import { Badge, Card, Icon, Money, StatTile } from '@/ui';
import { ExpenseDialog } from '../history/_expenses/ExpenseDialog';
import styles from './eventLedger.module.css';

function monthText(m: YearMonth): string {
  return `${Number(m.slice(0, 4))}년 ${Number(m.slice(5, 7))}월`;
}

/** 처음에 펼쳐 둘 달 수 */
const OPEN_MONTHS = 3;

/**
 * 달별 이벤트 지출 (PLAN 0장, 2026-12-12): 이벤트통장 · 여행 · 일정 · 청구 지출을 달마다 합쳐 보여 줘요 (최근 달부터).
 * 달을 누르면 그달 지출이 펼쳐지고, 지출을 누르면 고치기 창이 열려요. 통장 잔액은 보여 주지 않아요
 */
export function EventMonthsCard({ data }: { data: LedgerData }) {
  const titleId = useId();
  const months = useMemo(() => eventLedgerMonths(data), [data]);
  const [open, setOpen] = useState<Set<YearMonth>>(() => new Set(months.slice(0, 1).map((m) => m.month)));
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const shown = showAll ? months : months.slice(0, OPEN_MONTHS);
  const max = Math.max(1, ...months.map((m) => m.total));
  const tripName = (id: string | null | undefined) => (id ? data.trips.find((t) => t.id === id)?.name : undefined);
  const eventName = (id: string | null | undefined) => (id ? data.events.find((t) => t.id === id)?.name : undefined);

  return (
    <Card as="section" aria-labelledby={titleId} title={<span id={titleId}>달별 이벤트 지출</span>}>
      {months.length === 0 ? (
        <p className={styles.muted}>아직 이벤트 지출이 없어요. 청구를 기록하거나 엑셀에서 [이벤트 청구]를 누르면 여기에 모여요</p>
      ) : (
        <ul className={styles.months}>
          {shown.map((g) => {
            const on = open.has(g.month);
            return (
              <li key={g.month} data-testid="event-month">
                <button
                  type="button"
                  className={styles.monthHead}
                  aria-expanded={on}
                  onClick={() =>
                    setOpen((s) => {
                      const n = new Set(s);
                      if (n.has(g.month)) n.delete(g.month);
                      else n.add(g.month);
                      return n;
                    })
                  }
                >
                  <span className={styles.monthName}>{monthText(g.month)}</span>
                  <span className={styles.track} aria-hidden>
                    <span className={styles.fill} style={{ width: `${Math.max(4, (g.total / max) * 100)}%` }} />
                  </span>
                  <span className={styles.sum}>
                    <span className={styles.count}>{g.expenses.length}건</span> {formatWon(g.total)}
                  </span>
                  <Icon name={on ? 'chevron-up' : 'chevron-down'} size={18} className={styles.chev} />
                </button>
                {on ? (
                  <ul className={styles.rows} aria-label={`${monthText(g.month)} 이벤트 지출`}>
                    {g.expenses.map((e) => {
                      const trip = tripName(e.tripId);
                      const ev = eventName(e.eventId);
                      return (
                        <li key={e.id}>
                          <button type="button" className={styles.row} onClick={() => setEditing(e)}>
                            <span className={styles.main}>
                              <span className={styles.memo}>{e.memo || '(내용 없음)'}</span>
                              <span className={styles.meta}>
                                {formatShortDate(e.date)}
                                {e.paidBy ? ` · ${e.paidBy}가 냄` : ''}
                                {trip ? ` · 여행 ${trip}` : ev ? ` · ${ev}` : ''}
                              </span>
                            </span>
                            {e.paidBy ? (
                              <Badge tone="info" size="sm">
                                청구
                              </Badge>
                            ) : null}
                            <span className={styles.amount}>{formatWon(e.amount)}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {!showAll && months.length > OPEN_MONTHS ? (
        <button type="button" className={styles.more} onClick={() => setShowAll(true)}>
          지난 달 {months.length - OPEN_MONTHS}개 더 보기
        </button>
      ) : null}
      {editing ? <ExpenseDialog expense={editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

/**
 * 이벤트 한눈에 (PLAN 0장, 2026-12-12): 이번 달 쓴 돈 · 앞으로 12개월 나갈 돈 · 다음 일정 세 칸.
 * 달마다 나갈 일정은 아래 '연간 일정'에 있어서 여기서는 합계만 보여 줘요. 통장 잔액은 셈하지 않아요
 */
export function EventSummary({ data, today }: { data: LedgerData; today: ISODate }) {
  const titleId = useId();
  const months = useMemo<UpcomingMonth[]>(() => upcomingByMonth(data, today, 12), [data, today]);
  const thisMonth = useMemo(() => eventLedgerMonths(data).find((m) => m.month === monthOf(today)), [data, today]);
  const total = months.reduce((s, m) => s + m.total, 0);
  const count = months.reduce((s, m) => s + m.items.length, 0);
  const next = months.flatMap((m) => m.items)[0];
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
      <StatTile label="앞으로 12개월" value={<Money amount={total} />} sub={count > 0 ? `일정 ${count}건` : '등록한 일정이 없어요'} />
      <StatTile
        className={styles.nextTile}
        label="다음 일정"
        value={next ? `${next.kind === 'trip' ? '✈ ' : ''}${next.name}` : '없어요'}
        sub={next ? `${formatShortDate(next.date)} · ${formatWon(next.amount)}` : '아래에서 일정을 등록해요'}
      />
    </section>
  );
}
