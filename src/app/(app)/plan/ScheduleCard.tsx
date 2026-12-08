'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { addMonths, daysBetween, eventRecordStatus, formatMan, formatManShort, formatShortDate, formatWon, liveTransferIds, lunarRepeatLabel, monthOf, tripEndDate, tripPeriodText } from '@/domain';
import type { Category, EventRecordStatus, Expense, Id, ISODate, LedgerData, PlannedEvent, TripStatus, Won, YearMonth } from '@/domain';
import { RECURRING_HINT_KEY, useLedger } from '@/state';
import { Badge, Button, Card, Icon, cx } from '@/ui';
import { AnnualCard } from './AnnualCard';
import { EmptyEvents } from './EmptyEvents';
import type { EventPreset } from './EventDialog';
import { CardHead, cardStyles } from './CardHead';
import { RecurringCard } from './RecurringCard';
import { dateLabel, monthLabel, REPEAT_LABEL, weekdayShort, type EventSections } from './selectors';
import { remainingText, tripHref, tripPhaseText } from './trips/selectors';
import { PasteExpensesPanel } from './trips/PasteExpensesPanel';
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

export type SchedulePanel = 'annual' | 'recurring' | 'paste' | null;

/**
 * 이벤트 화면 머리의 '여러 건 붙여넣기': 여행 고르기가 있는 붙여넣기 칸. 처음 고른 여행은 여행 중인 여행,
 * 없으면 2주 안에 다녀온 여행 (없으면 여행 없이)
 */
function PasteFromEvents({ trips, today, onClose }: { trips: TripStatus[]; today: ISODate; onClose: () => void }) {
  const ledger = useLedger();
  if (!isLedgerReady(ledger)) return null;
  const ongoing = trips.find((t) => t.phase === 'ongoing');
  const recent = trips.find((t) => t.phase === 'past' && daysBetween(tripEndDate(t.trip), today) <= 14);
  return <PasteExpensesPanel ledger={ledger} tripId={(ongoing ?? recent)?.trip.id ?? null} onClose={onClose} />;
}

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
  const year = useMemo(() => {
    const out: { month: YearMonth; group: EntryGroup | null }[] = [];
    const byMonth = new Map(groups.map((g) => [g.month, g]));
    for (let k = 0; k < 12; k++) {
      const month = addMonths(monthOf(today), k);
      out.push({ month, group: byMonth.get(month) ?? null });
    }
    // 12개월 뒤 일정도 빼지 않아요
    for (const g of groups) if (!out.some((x) => x.month === g.month)) out.push({ month: g.month, group: g });
    return out;
  }, [groups, today]);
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
  // 일정 없는 달은 접어 둬요 (이번 달 · 모자라는 달은 늘 보여요)
  const [showEmpty, setShowEmpty] = useState(false);
  const isQuiet = (y: (typeof year)[number]) => y.group === null && y.month !== thisMonth && !((props.monthEnds?.get(y.month) ?? 0) < 0);
  const quietCount = year.filter(isQuiet).length;
  const shownYear = showEmpty ? year : year.filter((y) => !isQuiet(y));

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

      {panel === 'paste' ? (
        <div id={`${ids}-panel`} ref={panelRef} tabIndex={-1} className={styles.panelWrap}>
          <PasteFromEvents trips={trips} today={today} onClose={onClosePanel} />
        </div>
      ) : panel ? (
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
              <ul id={`${ids}-groups`} className={styles.yearList} aria-label="앞으로 12개월">
                {shownYear.map(({ month, group: g }, i) => {
                  const headId = `${ids}-${month}`;
                  const panelId = `${headId}-list`;
                  const isOpen = g !== null && openMonths.has(month);
                  const end = props.monthEnds?.get(month);
                  const short = end !== undefined && end < 0;
                  const names = g ? g.entries.map((e) => (e.kind === 'event' ? e.event.name : e.trip.trip.name)) : [];
                  const summary = names.length === 0 ? '일정 없음' : names.length <= 2 ? names.join(' · ') : `${names.slice(0, 2).join(' · ')} 외 ${names.length - 2}건`;
                  // 해가 바뀌는 곳에 '2027년' 머리 (달 이름은 '1월'처럼 짧게)
                  const yearChanged = i === 0 || shownYear[i - 1]!.month.slice(0, 4) !== month.slice(0, 4);
                  return (
                    <li key={month} className={cx(styles.yearRow, !g && styles.yearEmpty, short && styles.yearShort)}>
                      {yearChanged ? (
                        <p className={styles.yearDivider} aria-hidden>
                          {month.slice(0, 4)}년
                        </p>
                      ) : null}
                      <button
                        type="button"
                        id={headId}
                        className={styles.yearHead}
                        aria-expanded={g ? isOpen : undefined}
                        aria-controls={isOpen ? panelId : undefined}
                        disabled={!g}
                        onClick={() => toggleMonth(month)}
                        // 이름은 줄마다 따로 읽어요: 달 · 건수 · 합계 · 달 말 잔액만
                        aria-label={`${monthLabel(month, today)}${month === thisMonth ? ' 이번 달' : ''} · ${g ? `${g.entries.length}건 ${formatWon(g.total)}` : '일정 없음'}${end !== undefined ? ` · 달 말 ${formatWon(end)}` : ''}`}
                      >
                        <span className={cx(styles.yearMonth, month === thisMonth && styles.yearMonthThis)}>
                          <strong>{Number(month.slice(5))}월</strong>
                          {month === thisMonth ? <span className={styles.yearThis}>이번 달</span> : null}
                        </span>
                        <span className={styles.yearMain}>
                          <span className={styles.yearNames}>{summary}</span>
                          {end !== undefined ? (
                            <span className={styles.yearEnd} data-testid={`month-end-${month}`}>
                              {short ? <Icon name="alert-triangle" size={12} /> : null}
                              달 말 {formatManShort(end)}
                              {short ? ' · 모자라요' : ''}
                            </span>
                          ) : null}
                        </span>
                        <span className={styles.yearTotal}>{g ? formatManShort(g.total) : ''}</span>
                        {g ? <Icon name="chevron-down" size={16} className={cx(styles.yearChevron, isOpen && styles.yearChevronOpen)} /> : <span aria-hidden />}
                      </button>
                      {isOpen && g ? (
                        <ul id={panelId} className={cx(styles.rows, styles.yearRows)} aria-label={monthLabel(month, today)}>
                          {g.entries.map((e) =>
                            e.kind === 'event' ? (
                              <EventRow key={e.event.id} event={e.event} variant="upcoming" {...props} />
                            ) : (
                              <TripEntryRow key={`trip:${e.trip.trip.id}`} status={e.trip} data={data} displayName={props.displayName} />
                            ),
                          )}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {quietCount > 0 ? (
                <Button variant="ghost" aria-expanded={showEmpty} aria-controls={`${ids}-groups`} onClick={() => setShowEmpty((v) => !v)}>
                  {showEmpty ? '일정 없는 달 접기' : `일정 없는 달 ${quietCount}개 보기`}
                </Button>
              ) : null}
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
