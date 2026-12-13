'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { addMonths, daysBetween, eventLedgerMonths, eventRecordStatus, formatMan, formatManShort, formatShortDate, formatWon, liveTransferIds, lunarRepeatLabel, monthOf, tripEndDate, tripPeriodText } from '@/domain';
import type { Category, EventRecordStatus, Expense, Id, ISODate, LedgerData, PlannedEvent, TripStatus, Won, YearMonth } from '@/domain';
import { RECURRING_HINT_KEY, useLedger } from '@/state';
import { Badge, Button, Card, Icon, cx } from '@/ui';
import { AnnualCard } from './AnnualCard';
import { ExpenseDialog } from '../history/_expenses/ExpenseDialog';
import { EmptyEvents } from './EmptyEvents';
import type { EventPreset } from './EventDialog';
import { CardHead, cardStyles } from './CardHead';
import { RecurringCard } from './RecurringCard';
import { dateLabel, monthLabel, REPEAT_LABEL, weekdayShort, type EventSections } from './selectors';
import { remainingText, tripHref, tripPhaseText } from './trips/selectors';
import { isLedgerReady } from '../_components/RequireLedger';
import shared from './events.module.css';
import styles from './ScheduleCard.module.css';

export interface ScheduleCardProps {
  sections: EventSections;
  today: ISODate;
  categories: Category[];
  /** 일정 id → 그 일정으로 기록한 지출 합 */
  spent: Map<Id, Won>;
  displayName: (email: string) => string;
  /** 지금 '취소됐어요'를 처리 중인 일정 */
  busyId: Id | null;
  /** 여행 (이벤트통장이 없으면 빈 목록) */
  trips: TripStatus[];
  data: LedgerData;
  /** 일정이 하나도 없을 때 빈 상태의 예시 카테고리 */
  emptyCategories: Category[];
  /** 카드 안에 펼친 칸 (화면 머리 [+ 추가] 메뉴 · 안내 [보기]로 열어요) */
  panel: SchedulePanel;
  /** 칸을 열 때마다 늘어요 → 그 칸으로 포커스 */
  focusReq: number;
  /** 기록에서 찾은 매년 반복되는 일 수 (0이면 안내 없음) */
  recurring: number;
  onOpenPanel: (p: Exclude<SchedulePanel, null>) => void;
  onClosePanel: () => void;
  onAdd: (preset?: EventPreset) => void;
  onEdit: (event: PlannedEvent) => void;
  onComplete: (event: PlannedEvent) => void;
  onCancel: (event: PlannedEvent) => void;
  /** 달마다 달 말 잔액 (쓴 날 기준). 주면 달 머리에 '달 말 ○'(모자라면 경고 색) */
  monthEnds?: Map<string, Won>;
}

type RowProps = Pick<ScheduleCardProps, 'today' | 'categories' | 'spent' | 'displayName' | 'busyId' | 'onEdit' | 'onComplete' | 'onCancel'>;

const PAST_PAGE = 10;
/** 처음 펼쳐 두는 다가오는 달 수 (일정 · 여행이 있는 달) */
/** 연간 일정에서 처음부터 펼쳐 둘 가까운 달 수 (이번 달 포함) */
export const SHOWN_MONTHS = 1;

/** '매년 반복되는 일 N건을 찾았어요' 안내를 이 기기에서 닫았는지 (못 읽으면 안 닫은 것으로) */
function readHintDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(RECURRING_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function writeHintDismissed(): void {
  try {
    window.localStorage.setItem(RECURRING_HINT_KEY, '1');
  } catch {
    // 사생활 보호 모드 등: 이번 화면에서만 닫혀요
  }
}

export type SchedulePanel = 'annual' | 'recurring' | null;

/** 다가오는 줄: 일정 또는 여행 (날짜순으로 섞어요) */
type Entry = { kind: 'event'; date: ISODate; event: PlannedEvent } | { kind: 'trip'; date: ISODate; trip: TripStatus };

interface EntryGroup {
  month: YearMonth;
  entries: Entry[];
  total: Won;
}

/** 여행 줄 금액 = 남은 예산 (넘었으면 0) */
const tripAmount = (t: TripStatus) => Math.max(0, t.remaining);

/**
 * 다가오는 일정(달별)에 다가오는 · 여행 중인 여행을 떠나는 날로 섞어요. 여행 중이라 떠난 날이 지났으면 이번 달에 넣어요.
 * 같은 날이면 일정 먼저
 */
export function scheduleGroups(sections: EventSections, trips: TripStatus[], today: ISODate): EntryGroup[] {
  const thisMonth = monthOf(today);
  const map = new Map<YearMonth, Entry[]>();
  for (const g of sections.upcoming) map.set(g.month, g.events.map((event) => ({ kind: 'event' as const, date: event.date, event })));
  for (const t of trips) {
    if (t.phase === 'past') continue;
    const date = t.trip.startDate < today ? today : t.trip.startDate;
    const month = date < today ? thisMonth : monthOf(date);
    const list = map.get(month) ?? [];
    list.push({ kind: 'trip', date, trip: t });
    map.set(month, list);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([month, entries]) => {
      const sorted = [...entries].sort((x, y) => (x.date !== y.date ? (x.date < y.date ? -1 : 1) : x.kind === y.kind ? 0 : x.kind === 'event' ? -1 : 1));
      const total = sorted.reduce((sum, e) => sum + (e.kind === 'event' ? e.event.amount : tripAmount(e.trip)), 0);
      return { month, entries: sorted, total };
    });
}

/**
 * 이벤트 화면 카드 4 '일정 · 10건 170만' (PLAN 4-3 · 4-11). 금액은 만 단위(formatManShort), 정확한 금액은 일정 창과 화면 읽기용 글에.
 * 추가 버튼은 카드에 없고 화면 머리의 [+ 추가 ▾] 하나예요. 그 메뉴의 매년 일정 · 기록에서 찾기는 이 카드 안에서 펼쳐요 ([닫기]로 접음). 기록에서 찾은 게 있으면 목록 위에 '… N건을 찾았어요 [보기]' 안내(이 기기에서 닫을 수 있음).
 * 날짜가 지난 예정 일정(썼어요 / 취소됐어요) → 다가오는 일정과 여행(달별, 날짜순. 여행은 여행 달에 한 줄: '여행' 표시 · '쓴 돈 45만 / 예산 90만 · 미리 낸 돈 2건 포함' · 막대 · '남은 45만', 누르면 여행 화면, [펼치기]로 미리 낸 돈)
 * → 지난 일정(접힘). 다가오는 달은 가까운 3개만 펼쳐 두고 [N건 더 ▾]로 나머지 (폰 · 넓은 화면 같아요). 넓은 카드는 달 묶음을 두 칸으로 흘려요
 */
export function ScheduleCard(props: ScheduleCardProps) {
  const { sections, today, trips, data, panel, focusReq, recurring, onOpenPanel, onClosePanel, onAdd, onEdit } = props;
  const titleId = useId();
  const ids = useId().replace(/:/g, '');
  const [hintHidden, setHintHidden] = useState(readHintDismissed);
  const panelRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => scheduleGroups(sections, trips, today), [sections, trips, today]);
  // 연간 일정 (2026-11): 이번 달부터 12개월을 달마다 한 줄로. 누르면 그 달 일정이 펼쳐져요 (처음엔 이번 달만 펼쳐 둬요 — 짧게)
  // 두 달력은 12개월씩 따로 넘겨요: 왼쪽은 지난해로(0 = 이번 달까지), 오른쪽은 다음 해로(0 = 이번 달부터)
  const [pastPage, setPastPage] = useState(0);
  const [futurePage, setFuturePage] = useState(0);
  const year = useMemo(() => {
    const byMonth = new Map(groups.map((g) => [g.month, g]));
    return Array.from({ length: 12 }, (_, k) => {
      const month = addMonths(monthOf(today), futurePage * 12 + k);
      return { month, group: byMonth.get(month) ?? null };
    });
  }, [groups, today, futurePage]);
  const lastGroupMonth = groups[groups.length - 1]?.month;
  const hasLater = !!lastGroupMonth && lastGroupMonth > year[11]!.month;
  const [openMonths, setOpenMonths] = useState<ReadonlySet<string>>(
    () => new Set(Array.from({ length: SHOWN_MONTHS }, (_, k) => addMonths(monthOf(today), k))),
  );
  const toggleMonth = (m: string) =>
    setOpenMonths((prev) => {
      const next = new Set(prev);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      return next;
    });
  const count = groups.reduce((s, g) => s + g.entries.length, 0);
  const total = groups.reduce((s, g) => s + g.total, 0);
  const pastTrips = trips.filter((t) => t.phase === 'past').length;
  const empty = sections.total === 0;
  const thisMonth = monthOf(today);
  // 왼쪽 달력: 지난 12개월(이번 달 포함) 이벤트 지출. [‹]로 그 전 12개월
  const spentMonths = useMemo(() => eventLedgerMonths(data), [data]);
  const past = useMemo(() => {
    const byMonth = new Map(spentMonths.map((m) => [m.month, m]));
    return Array.from({ length: 12 }, (_, k) => {
      const month = addMonths(thisMonth, k - 11 - pastPage * 12);
      return { month, spent: byMonth.get(month) ?? null };
    });
  }, [spentMonths, thisMonth, pastPage]);
  const firstSpentMonth = spentMonths[spentMonths.length - 1]?.month;
  const hasEarlier = !!firstSpentMonth && firstSpentMonth < past[0]!.month;
  const windowTotal = year.reduce((s, y) => s + (y.group?.total ?? 0), 0);
  const pastTotal = past.reduce((s, p) => s + (p.spent?.total ?? 0), 0);
  // 칸 색 진하기: 두 달력을 같은 잣대로 (가장 큰 달 = 3단계)
  const maxMonth = Math.max(1, ...past.map((p) => p.spent?.total ?? 0), ...year.map((y) => y.group?.total ?? 0));
  const heat = (v: Won) => (v <= 0 ? 0 : v >= maxMonth * 0.66 ? 3 : v >= maxMonth * 0.33 ? 2 : 1);
  const [openPast, setOpenPast] = useState<ReadonlySet<string>>(() => new Set());
  const togglePast = (m: string) =>
    setOpenPast((prev) => {
      const next = new Set(prev);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      return next;
    });
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const tripName = (id: string | null | undefined) => (id ? data.trips.find((t) => t.id === id)?.name : undefined);
  const eventName = (id: string | null | undefined) => (id ? data.events.find((t) => t.id === id)?.name : undefined);
  const spentTag = (e: Expense) => {
    const trip = tripName(e.tripId);
    if (trip) return ` · 여행 ${trip}`;
    const ev = eventName(e.eventId);
    return ev ? ` · ${ev}` : '';
  };

  useEffect(() => {
    if (focusReq > 0) panelRef.current?.focus();
  }, [focusReq]);

  const dismissHint = () => {
    setHintHidden(true);
    writeHintDismissed();
  };

  const panelName = panel === 'annual' ? '매년 일정 한 번에 등록' : '매년 돌아오는 일';
  const showHint = recurring > 0 && !hintHidden && panel !== 'recurring';

  return (
    <Card as="section" className={cx(cardStyles.card, styles.card)} aria-labelledby={titleId}>
      <CardHead
        titleId={titleId}
        title={count > 0 ? `연간 일정 · ${count}건 ${formatMan(total)}` : '연간 일정'}
      />

      {panel ? (
        <div id={`${ids}-panel`} ref={panelRef} tabIndex={-1} className={styles.panelWrap}>
          <div className={styles.panelBar}>
            <Button variant="ghost" plain icon="x" onClick={onClosePanel} aria-label={`${panelName} 닫기`}>
              닫기
            </Button>
          </div>
          {panel === 'annual' ? <AnnualCard data={data} today={today} onEdit={onEdit} /> : null}
          {panel === 'recurring' ? <RecurringCard data={data} today={today} categories={data.categories} /> : null}
        </div>
      ) : null}

      {showHint ? (
        <div className={styles.hint} role="status">
          <Icon name="sparkles" size={20} className={styles.hintIcon} />
          <p className={styles.hintText}>지난 기록에서 매년 반복되는 일 {recurring}건을 찾았어요</p>
          <div className={styles.hintActions}>
            <Button variant="ghost" onClick={() => onOpenPanel('recurring')}>
              보기
            </Button>
            <Button variant="ghost" plain iconOnly icon="x" aria-label="매년 반복되는 일 안내 닫기" onClick={dismissHint} />
          </div>
        </div>
      ) : null}

      {empty ? <EmptyEvents categories={props.emptyCategories} onAdd={onAdd} /> : null}
      {empty && count === 0 ? null : (
        <>
          {sections.overdue.length > 0 ? <OverdueSection {...props} /> : null}
          <div className={styles.listArea}>
            <section aria-label="다가오는 일정" className={styles.upcoming}>
              {/* 왼쪽 쓴 돈(지난 12개월) · 오른쪽 나갈 돈(앞으로 12개월)을 12칸 달력으로 나란히 (2026-12-13).
                  많이 쓰는 · 나가는 달일수록 진한 칸. 칸을 누르면 그 달 내역이 아래에 펼쳐져요 */}
              <div className={styles.sideBySide}>
                <div className={styles.side}>
                  <p className={styles.sideHead}>
                    <strong>쓴 돈</strong>
                    <span className={styles.sideTotal}>{formatManShort(pastTotal)}</span>
                  </p>
                  <YearNav
                    label={`${ymText(past[0]!.month)} ~ ${pastPage === 0 ? '이번 달' : ymText(past[11]!.month)}`}
                    what="쓴 돈"
                    canPrev={hasEarlier}
                    canNext={pastPage > 0}
                    onPrev={() => setPastPage((p) => p + 1)}
                    onNext={() => setPastPage((p) => Math.max(0, p - 1))}
                    onReset={pastPage > 0 ? () => setPastPage(0) : undefined}
                  />
                  <ul className={styles.tiles} aria-label={pastPage === 0 ? '지난 12개월 쓴 돈' : `${ymText(past[0]!.month)}부터 12개월 쓴 돈`}>
                    {past.map(({ month, spent: m }) => (
                      <li key={month}>
                        <button
                          type="button"
                          className={cx(styles.tile, styles[`lv${heat(m?.total ?? 0)}`], month === thisMonth && styles.tileThis)}
                          aria-expanded={m ? openPast.has(month) : undefined}
                          disabled={!m}
                          onClick={() => togglePast(month)}
                          aria-label={`${monthLabel(month, today)} 쓴 돈 · ${m ? `${m.expenses.length}건 ${formatWon(m.total)}` : '없음'}`}
                        >
                          <span className={styles.tileMonth}>{Number(month.slice(5))}월</span>
                          <span className={styles.tileAmt}>{m ? formatManShort(m.total) : '-'}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className={styles.side}>
                  <p className={styles.sideHead}>
                    <strong>나갈 돈</strong>
                    <span className={styles.sideTotal}>{formatManShort(windowTotal)}</span>
                  </p>
                  <YearNav
                    label={`${futurePage === 0 ? '이번 달' : ymText(year[0]!.month)} ~ ${ymText(year[11]!.month)}`}
                    what="나갈 돈"
                    canPrev={futurePage > 0}
                    canNext={hasLater || futurePage < 1}
                    onPrev={() => setFuturePage((p) => Math.max(0, p - 1))}
                    onNext={() => setFuturePage((p) => p + 1)}
                    onReset={futurePage > 0 ? () => setFuturePage(0) : undefined}
                  />
                  <ul id={`${ids}-groups`} className={styles.tiles} aria-label={futurePage === 0 ? '앞으로 12개월' : `${ymText(year[0]!.month)}부터 12개월`}>
                    {year.map(({ month, group: g }) => {
                      const end = props.monthEnds?.get(month);
                      return (
                        <li key={month}>
                          <button
                            type="button"
                            id={`${ids}-${month}`}
                            className={cx(styles.tile, styles[`lv${heat(g?.total ?? 0)}`], month === thisMonth && styles.tileThis)}
                            aria-expanded={g ? openMonths.has(month) : undefined}
                            aria-controls={g && openMonths.has(month) ? `${ids}-${month}-list` : undefined}
                            disabled={!g}
                            onClick={() => toggleMonth(month)}
                            // 이름은 줄마다 따로 읽어요: 달 · 건수 · 합계 · 달 말 잔액만
                            aria-label={`${monthLabel(month, today)}${month === thisMonth ? ' 이번 달' : ''} · ${g ? `${g.entries.length}건 ${formatWon(g.total)}` : '일정 없음'}${end !== undefined ? ` · 달 말 ${formatWon(end)}` : ''}`}
                          >
                            <span className={styles.tileMonth}>{Number(month.slice(5))}월</span>
                            <span className={styles.tileAmt}>{g ? formatManShort(g.total) : '-'}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>

              {past
                .filter(({ month, spent: m }) => m && openPast.has(month))
                .map(({ month, spent: m }) => (
                  <div key={`past-${month}`} className={styles.detail}>
                    <p className={styles.detailHead}>
                      <span>{monthLabel(month, today)} 쓴 돈</span>
                      <span>
                        {m!.expenses.length}건 · {formatWon(m!.total)}
                      </span>
                    </p>
                    <ul className={styles.rows} aria-label={`${monthLabel(month, today)} 쓴 돈`}>
                      {m!.expenses.map((e) => (
                        <li key={e.id}>
                          <button type="button" className={styles.spentRow} onClick={() => setEditingExpense(e)}>
                            <span className={styles.spentMain}>
                              <span className={styles.spentMemo}>{e.memo || '(내용 없음)'}</span>
                              <span className={styles.spentMeta}>
                                {formatShortDate(e.date)}
                                {e.paidBy ? ` · ${e.paidBy}가 냄` : ''}
                                {spentTag(e)}
                              </span>
                            </span>
                            <span className={styles.spentAmt}>{formatWon(e.amount)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              {year
                .filter(({ month, group: g }) => g && openMonths.has(month))
                .map(({ month, group: g }) => (
                  <div key={`up-${month}`} className={styles.detail}>
                    <p className={styles.detailHead}>
                      <span>{monthLabel(month, today)} 나갈 돈</span>
                      <span>
                        {g!.entries.length}건 · {formatWon(g!.total)}
                      </span>
                    </p>
                    <ul id={`${ids}-${month}-list`} className={styles.rows} aria-label={monthLabel(month, today)}>
                      {g!.entries.map((e) =>
                        e.kind === 'event' ? (
                          <EventRow key={e.event.id} event={e.event} variant="upcoming" {...props} />
                        ) : (
                          <TripEntryRow key={`trip:${e.trip.trip.id}`} status={e.trip} data={data} displayName={props.displayName} />
                        ),
                      )}
                    </ul>
                  </div>
                ))}
              {editingExpense ? <ExpenseDialog expense={editingExpense} onClose={() => setEditingExpense(null)} /> : null}
            </section>
            {sections.past.length > 0 ? <PastSection {...props} /> : null}
            {pastTrips > 0 ? (
              <Link href="/plan/trips" className={styles.moreLink}>
                지난 여행까지 모두 보기 ({trips.length}개)
                <Icon name="chevron-right" size={16} />
              </Link>
            ) : null}
          </div>
        </>
      )}
    </Card>
  );
}

/** '2025년 12월' */
function ymText(m: YearMonth): string {
  return `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;
}

/** 달력 위 '‹ 2025년 1월 ~ 12월 ›' — 12개월씩 넘겨요 */
function YearNav({
  label, what, canPrev, canNext, onPrev, onNext, onReset,
}: {
  label: string;
  what: string;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onReset?: () => void;
}) {
  return (
    <div className={styles.yearNav}>
      <Button variant="ghost" plain iconOnly icon="chevron-left" aria-label={`${what} 이전 12개월`} disabled={!canPrev} onClick={onPrev} />
      <span className={styles.sideRange} aria-live="polite">
        {label}
      </span>
      <Button variant="ghost" plain iconOnly icon="chevron-right" aria-label={`${what} 다음 12개월`} disabled={!canNext} onClick={onNext} />
      {onReset ? (
        <Button variant="ghost" plain onClick={onReset}>
          지금으로
        </Button>
      ) : null}
    </div>
  );
}

/** 여행 줄의 미리 낸 돈 정산 상태 (그냥 지출은 표시 없음) */
const PRE_STATUS: Partial<Record<EventRecordStatus, { text: string; tone: 'warning' | 'success' | 'info' }>> = {
  claimPending: { text: '줄 돈', tone: 'warning' },
  claimPaid: { text: '지급함', tone: 'success' },
  borrowed: { text: '저수지에서 빌려 줌', tone: 'info' },
};

/** 여행에 묶은 지출 중 떠나는 날 전에 쓴 것 (미리 낸 돈, 날짜순) */
export function tripPrepaid(s: TripStatus): Expense[] {
  return s.expenses.filter((e) => e.date < s.trip.startDate);
}

/**
 * 여행 한 줄 (여행 달에 한 줄만): 떠나는 날 · 이름 [여행] · '쓴 돈 45만 / 예산 90만 · 미리 낸 돈 2건 포함' · 가는 막대 · 남은 예산, 누르면 여행 화면.
 * 미리 낸 돈이 있으면 오른쪽 [펼치기]로 같은 자리에서 '여행 전 (미리 낸 돈)' 목록(날짜 · 이름 · 누가 냈는지 · 정산 상태 · 금액)과 여행 화면 링크
 */
function TripEntryRow({ status: s, data, displayName }: { status: TripStatus; data: LedgerData; displayName: (email: string) => string }) {
  const ids = useId().replace(/:/g, '');
  const [open, setOpen] = useState(false);
  const over = s.remaining < 0;
  const pre = tripPrepaid(s);
  const live = useMemo(() => liveTransferIds(data), [data]);
  const ratio = s.budget > 0 ? Math.min(1, s.spent / s.budget) : s.spent > 0 ? 1 : 0;
  const preText = pre.length > 0 ? ` · 미리 낸 돈 ${pre.length}건 포함` : '';
  const listId = `${ids}-pre`;
  return (
    <li className={cx(styles.item, styles.tripItem)}>
      <div className={styles.tripLine}>
        <Link
          href={tripHref(s.trip.id)}
          className={styles.rowMain}
          // 숫자를 한 번씩만 읽도록 짧은 이름을 준다
          aria-label={`${s.trip.name}, ${tripPhaseText(s)}, ${tripPeriodText(s.trip)}, ${formatWon(s.budget)} 중 ${formatWon(s.spent)} 썼어요${pre.length > 0 ? `, 미리 낸 돈 ${pre.length}건 포함` : ''}, ${remainingText(s.remaining)}`}
        >
          <span className={styles.date} aria-hidden>
            <span className={styles.md}>{formatShortDate(s.trip.startDate)}</span>
            <span className={styles.wd}>{s.phase === 'ongoing' ? '여행 중' : weekdayShort(s.trip.startDate)}</span>
          </span>
          <span className={styles.main}>
            <span className={styles.nameLine}>
              <span className={styles.name}>{s.trip.name}</span>
              <Badge size="sm" tone="info" variant="soft" dot={false}>
                <Icon name="plane" size={16} />
                여행
              </Badge>
            </span>
            <span className={styles.meta}>
              쓴 돈 {formatManShort(s.spent)} / 예산 {formatManShort(s.budget)}
              {preText}
            </span>
            <span className={styles.tripBar} aria-hidden>
              <span className={cx(styles.tripBarFill, over && styles.tripBarOver)} style={{ width: `${Math.round(ratio * 100)}%` }} />
            </span>
          </span>
          <span className={cx(styles.amt, over && shared.bad)}>
            <span>{over ? `${formatManShort(-s.remaining)} 넘었어요` : `남은 ${formatManShort(s.remaining)}`}</span>
          </span>
        </Link>
        {pre.length > 0 ? (
          <Button
            variant="ghost"
            plain
            iconOnly
            icon={open ? 'chevron-up' : 'chevron-down'}
            className={styles.tripToggle}
            aria-expanded={open}
            aria-controls={listId}
            aria-label={`${s.trip.name} 미리 낸 돈 ${open ? '접기' : '펼치기'}`}
            onClick={() => setOpen((o) => !o)}
          />
        ) : null}
      </div>
      {open && pre.length > 0 ? (
        <div id={listId} className={styles.prePanel}>
          <h4 id={`${listId}-t`} className={styles.preTitle}>
            <span aria-hidden>▸ </span>여행 전 (미리 낸 돈)
          </h4>
          <ul className={styles.preList} aria-labelledby={`${listId}-t`}>
            {pre.map((e) => {
              const st = PRE_STATUS[eventRecordStatus(data, e, live)];
              const payer = (e.paidBy ?? '').trim() || (e.author ? displayName(e.author) : '');
              const title = e.memo.trim() || (e.categoryId ? data.categories.find((c) => c.id === e.categoryId)?.name : '') || '지출';
              return (
                <li key={e.id} className={styles.preRow}>
                  <span className={styles.preDate}>{formatShortDate(e.date)}</span>
                  <span className={styles.preMain}>
                    <span className={styles.preName}>{title}</span>
                    <span className={styles.preMeta}>
                      {payer ? `${payer} 냄` : null}
                      {st ? (
                        <Badge size="sm" tone={st.tone} variant="soft" dot={false}>
                          {st.text}
                        </Badge>
                      ) : null}
                    </span>
                  </span>
                  <span className={styles.preAmt}>
                    <span aria-hidden>{formatManShort(e.amount)}</span>
                    <span className="sr-only">{formatWon(e.amount)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <Link href={tripHref(s.trip.id)} className={styles.moreLink}>
            자세히는 여행 화면
            <Icon name="chevron-right" size={16} />
          </Link>
        </div>
      ) : null}
    </li>
  );
}

function OverdueSection({ sections, ...rest }: ScheduleCardProps) {
  const titleId = useId();
  const list = sections.overdue;
  return (
    <section className={styles.attention} aria-labelledby={titleId}>
      <div className={shared.txt}>
        <h3 id={titleId} className={styles.cardTitle}>
          <Icon name="alert-triangle" size={20} className={shared.warn} />
          날짜가 지난 일정 {list.length}건
        </h3>
        <span className={styles.cardSub}>썼는지 알려 주세요. 알려 줄 때까지 이번 달에 나갈 돈으로 계산해요</span>
      </div>
      <ul className={styles.rows}>
        {list.map((e) => (
          <EventRow key={e.id} event={e} variant="overdue" {...rest} />
        ))}
      </ul>
    </section>
  );
}

function PastSection({ sections, ...rest }: ScheduleCardProps) {
  const ids = useId().replace(/:/g, '');
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(PAST_PAGE);
  const list = sections.past;
  const shown = list.slice(0, limit);
  const done = list.filter((e) => e.status === 'done').length;
  return (
    <section className={styles.pastSec} aria-labelledby={`${ids}-t`}>
      <h3 className={styles.pastHeading}>
        <button
          type="button"
          className={shared.disclosure}
          aria-expanded={open}
          aria-controls={`${ids}-list`}
          onClick={() => setOpen((v) => !v)}
        >
          <span className={shared.txt}>
            <span id={`${ids}-t`} className={styles.cardTitle}>
              지난 일정 {list.length}건
            </span>
            <span className={styles.cardSub}>
              쓴 일정 {done}건 · 취소 {list.length - done}건
            </span>
          </span>
          <Icon name="chevron-down" size={20} />
        </button>
      </h3>
      {open ? (
        <div id={`${ids}-list`}>
          <ul className={styles.rows}>
            {shown.map((e) => (
              <EventRow key={e.id} event={e} variant="past" {...rest} />
            ))}
          </ul>
          {list.length > shown.length ? (
            <Button variant="ghost" block onClick={() => setLimit((n) => n + PAST_PAGE * 2)}>
              {list.length - shown.length}건 더 보기
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function EventRow({
  event,
  variant,
  today,
  categories,
  spent,
  displayName,
  busyId,
  onEdit,
  onComplete,
  onCancel,
}: RowProps & { event: PlannedEvent; variant: 'overdue' | 'upcoming' | 'past' }) {
  const category = event.categoryId ? categories.find((c) => c.id === event.categoryId) : undefined;
  const author = event.author ? displayName(event.author) : '';
  const meta = [author, category?.name, event.memo.trim()].filter(Boolean).join(' · ');
  const done = event.status === 'done';
  const canceled = event.status === 'canceled';
  const actual = done ? (spent.get(event.id) ?? 0) : null;
  const shownAmount = actual ?? event.amount;
  const busy = busyId === event.id;

  return (
    <li className={cx(styles.item, variant === 'overdue' && styles.overdue, variant === 'past' && styles.past)}>
      <button type="button" className={styles.rowMain} onClick={() => onEdit(event)}>
        <span className={styles.date} aria-hidden>
          <span className={styles.md}>{formatShortDate(event.date)}</span>
          <span className={styles.wd}>{weekdayShort(event.date)}</span>
        </span>
        <span className={styles.main}>
          <span className={styles.nameLine}>
            <span className="sr-only">{dateLabel(event.date, today)}, </span>
            <span className={styles.name}>{event.name}</span>
            {event.date === today && event.status === 'planned' ? <span className={styles.todayTag}>오늘</span> : null}
            {event.repeat !== 'none' ? (
              <Badge size="sm" dot={false}>
                <Icon name="repeat" size={16} />
                {REPEAT_LABEL[event.repeat]}
                {event.repeat === 'yearly' && event.lunar ? ` ${lunarRepeatLabel(event.lunar, event.date, today)}` : ''}
              </Badge>
            ) : null}
            {done ? (
              <Badge size="sm" tone="success">
                썼어요
              </Badge>
            ) : null}
            {canceled ? <Badge size="sm">취소됐어요</Badge> : null}
          </span>
          {meta ? <span className={styles.meta}>{meta}</span> : null}
        </span>
        <span className={styles.amt}>
          <span>
            {canceled ? <span className="sr-only">예상 </span> : null}
            <span aria-hidden>{formatManShort(shownAmount)}</span>
            <span className="sr-only">{formatWon(shownAmount)}</span>
          </span>
          {done && actual !== event.amount ? (
            <span className={styles.was}>
              <span aria-hidden>예상 {formatManShort(event.amount)}</span>
              <span className="sr-only">예상 {formatWon(event.amount)}</span>
            </span>
          ) : null}
        </span>
        <span className="sr-only">, 고치기</span>
      </button>
      {variant === 'overdue' ? (
        <>
          <p className={styles.overdueNote}>
            <Icon name="clock" size={16} />
            날짜가 지났어요. 이 일정에 돈을 썼나요?
          </p>
          <div className={styles.rowActions}>
            <Button icon="check" onClick={() => onComplete(event)} disabled={busy} aria-label={`${event.name} 썼어요`}>
              썼어요
            </Button>
            <Button
              variant="outline"
              icon="x"
              onClick={() => onCancel(event)}
              loading={busy}
              aria-label={`${event.name} 취소됐어요`}
            >
              취소됐어요
            </Button>
          </div>
        </>
      ) : null}
    </li>
  );
}
