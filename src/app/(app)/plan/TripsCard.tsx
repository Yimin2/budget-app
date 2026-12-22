'use client';

import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import {
  daysBetween,
  formatManShort,
  formatShortDate,
  formatWon,
  isClaimSettled,
  TRIP_ITEM_LABELS,
  tripDailySpending,
  tripEndDate,
  tripPeriodText,
  type TripStatus,
} from '@/domain';
import type { Expense } from '@/domain/types';
import { Button, Card, Icon, ProgressBar, cx } from '@/ui';
import type { ReadyLedger } from '../_components';
import { ExpenseDialog } from '../history/_expenses/ExpenseDialog';
import { tripHref } from './trips/selectors';
import styles from './tripsCard.module.css';

/** 최근 여행: 끝난 지 이 날수 안이면 보여요 */
const RECENT_DAYS = 120;
const RECENT_MAX = 2;

/** 'D-69' · '여행 중' · '다녀왔어요' */
function dday(s: TripStatus): string {
  if (s.phase === 'ongoing') return '여행 중';
  if (s.phase === 'past') return '다녀왔어요';
  return s.daysUntil === 0 ? 'D-DAY' : `D-${s.daysUntil ?? 0}`;
}

/**
 * 이벤트 화면 여행 칸 (2026-12-13 시안): 달력 아래 가로 한 줄.
 * 다가오는 · 여행 중인 여행 카드(D-day · 쓴 돈 / 예산 막대 · 남은 돈 · 미지급 청구) + [+ 여행 추가].
 * 카드를 누르면 여행 칸 아래로 펼쳐요: 왼쪽 지출(청구 상태) · [+ 여행 지출 기록], 오른쪽 항목별 예산 · 날마다 쓴 돈.
 * 최근 다녀온 여행(120일 안, 없으면 가장 최근 하나 · 최대 2개)은 뒤에 흐리게. 그보다 지난 여행은 여행 화면에서 봐요
 */
export function TripsCard({ ledger, onAddTrip }: { ledger: ReadyLedger; onAddTrip: () => void }) {
  const titleId = useId();
  const { data } = ledger;
  const trips = ledger.trips;
  // 다가오는 · 여행 중인 여행 + 최근 다녀온 여행 (끝난 지 RECENT_DAYS 안, 없으면 가장 최근 하나 · 최대 RECENT_MAX개)
  const active = useMemo(() => {
    const coming = trips.filter((t) => t.phase !== 'past').sort((a, b) => (a.trip.startDate < b.trip.startDate ? -1 : 1));
    const past = trips
      .filter((t) => t.phase === 'past')
      .sort((a, b) => (tripEndDate(a.trip) > tripEndDate(b.trip) ? -1 : 1));
    const recent = past.filter((t) => daysBetween(tripEndDate(t.trip), ledger.today) <= RECENT_DAYS);
    return [...coming, ...(recent.length > 0 ? recent : past).slice(0, RECENT_MAX)];
  }, [trips, ledger.today]);
  const pastCount = trips.length - active.length;
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const open = active.find((t) => t.trip.id === openId) ?? null;
  const pendingByTrip = useMemo(() => {
    const m = new Map<string, { count: number; who: Map<string, number> }>();
    for (const c of ledger.claims?.pending ?? []) {
      const id = c.expense.tripId;
      if (!id) continue;
      const g = m.get(id) ?? { count: 0, who: new Map() };
      g.count += 1;
      g.who.set(c.payer, (g.who.get(c.payer) ?? 0) + c.amount);
      m.set(id, g);
    }
    return m;
  }, [ledger.claims]);

  return (
    <Card as="section" aria-labelledby={titleId}>
      <div className={styles.head}>
        <h2 id={titleId} className={styles.title}>
          여행
        </h2>
        {trips.length > 0 ? (
          <Link href="/plan/trips" className={styles.more}>
            {pastCount > 0 ? `지난 여행 ${pastCount}개 더 · ` : ''}여행 화면에서 모두 보기
            <Icon name="chevron-right" size={16} />
          </Link>
        ) : null}
      </div>

      <ul className={styles.cards} aria-label="다가오는 · 최근 여행">
        {active.map((s) => {
          const on = s.trip.id === openId;
          const pend = pendingByTrip.get(s.trip.id);
          const over = s.remaining < 0;
          return (
            <li key={s.trip.id} className={styles.tripItem}>
              <button
                type="button"
                className={cx(styles.trip, on && styles.tripOn, s.phase === 'past' && styles.tripPast)}
                aria-expanded={on}
                onClick={() => setOpenId(on ? null : s.trip.id)}
                aria-label={`${s.trip.name} ${dday(s)}, 쓴 돈 ${formatWon(s.spent)} / 예산 ${formatWon(s.budget)}`}
              >
                <span className={styles.tripHead}>
                  <strong className={styles.tripName}>✈ {s.trip.name}</strong>
                  <span className={styles.dday}>{dday(s)}</span>
                </span>
                <span className={styles.small}>{tripPeriodText(s.trip)}</span>
                <ProgressBar
                  decorative
                  label={`${s.trip.name} 예산 사용`}
                  value={s.spent}
                  max={Math.max(1, s.budget)}
                  tone={over ? 'warning' : 'primary'}
                  track="subtle"
                  className={styles.bar}
                />
                <span className={styles.row2}>
                  <span>
                    쓴 돈 {formatManShort(s.spent)} / 예산 {formatManShort(s.budget)}
                  </span>
                  <strong className={over ? styles.overText : undefined}>{over ? `${formatManShort(-s.remaining)} 넘음` : `남은 ${formatManShort(s.remaining)}`}</strong>
                </span>
              </button>
              {pend ? (
                <Link href="/" className={styles.warn}>
                  <span>
                    청구 {pend.count}건 미지급 ({[...pend.who].map(([n, a]) => `${n} ${formatManShort(a)}`).join(' · ')})
                  </span>
                  <Icon name="chevron-right" size={16} />
                </Link>
              ) : null}
            </li>
          );
        })}
        <li>
          <button type="button" className={styles.add} onClick={onAddTrip}>
            <Icon name="plus" size={18} />
            여행 추가
          </button>
        </li>
      </ul>

      {open ? <TripDetail key={open.trip.id} s={open} data={data} onEdit={setEditing} onAdd={() => setAdding(open.trip.id)} /> : null}
      {editing ? <ExpenseDialog expense={editing} onClose={() => setEditing(null)} /> : null}
      {adding ? <ExpenseDialog initial={{ tripId: adding }} onClose={() => setAdding(null)} /> : null}
    </Card>
  );
}

function TripDetail({ s, data, onEdit, onAdd }: { s: TripStatus; data: ReadyLedger['data']; onEdit: (e: Expense) => void; onAdd: () => void }) {
  const daily = useMemo(() => tripDailySpending(s.trip, s.expenses), [s.trip, s.expenses]);
  const days = daily.rows.filter((r) => r.kind === 'day');
  const expenses = [...s.expenses].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return (
    <div className={styles.detail} role="region" aria-label={`${s.trip.name} 자세히`}>
      <div className={styles.detailMain}>
        <div className={styles.detailHead}>
          <strong>
            {s.trip.name} · 지출 {s.expenses.length}건
          </strong>
          <Link href={tripHref(s.trip.id)} className={styles.more}>
            여행 화면에서 고치기
          </Link>
        </div>
        {expenses.length === 0 ? (
          <p className={styles.small}>아직 이 여행에 묶은 지출이 없어요</p>
        ) : (
          <ul className={styles.expRows} aria-label={`${s.trip.name} 지출`}>
            {expenses.map((e) => {
              const claim = e.paidBy ? (isClaimSettled(data, e.id) ? 'paid' : 'pending') : null;
              const item = e.tripItem ? TRIP_ITEM_LABELS[e.tripItem] : null;
              return (
                <li key={e.id}>
                  <button type="button" className={styles.expRow} onClick={() => onEdit(e)}>
                    <span className={styles.expMain}>
                      <span>{e.memo || '(내용 없음)'}</span>
                      <span className={styles.small}>
                        {formatShortDate(e.date)}
                        {item ? ` · ${item}` : ''}
                        {e.paidBy ? ` · ${e.paidBy}가 냄` : ' · 이벤트통장'}
                      </span>
                    </span>
                    <span className={styles.expEnd}>
                      <strong>{formatWon(e.amount)}</strong>
                      {claim ? (
                        <span className={claim === 'pending' ? styles.claimPending : styles.claimPaid}>
                          {claim === 'pending' ? '청구 미지급 · 청구 화면에서 정산' : '청구 지급함'}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className={styles.detailActions}>
          <Button icon="plus" onClick={onAdd}>
            여행 지출 기록
          </Button>
        </div>
      </div>
      <div className={styles.detailSide}>
        <p className={styles.label}>항목별</p>
        {s.items.length === 0 ? (
          <p className={styles.small}>항목 예산을 정하지 않았어요</p>
        ) : (
          <ul className={styles.items} aria-label="항목별 예산">
            {s.items.map((it) => (
              <li key={it.item} className={cx(styles.item, it.remaining !== null && it.remaining < 0 && styles.itemOver)}>
                <span className={styles.small}>{TRIP_ITEM_LABELS[it.item]}</span>
                <strong>
                  {formatManShort(it.spent)}
                  {it.budget !== null ? ` / ${formatManShort(it.budget)}` : ''}
                </strong>
              </li>
            ))}
          </ul>
        )}
        <p className={styles.label}>날마다{s.phase === 'upcoming' ? ' (여행 중에 채워져요)' : ''}</p>
        <ul className={styles.days} aria-label="날마다 쓴 돈">
          {days.map((r) => (
            <li key={r.date} className={styles.day}>
              <span className={styles.small}>{r.date ? formatShortDate(r.date) : ''}</span>
              <strong>{r.total > 0 ? formatManShort(r.total) : '-'}</strong>
            </li>
          ))}
        </ul>
        {daily.before > 0 ? <p className={styles.small}>떠나기 전에 낸 돈 {formatWon(daily.before)}</p> : null}
      </div>
    </div>
  );
}
