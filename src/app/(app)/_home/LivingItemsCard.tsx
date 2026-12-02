'use client';

import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import {
  addMonths, compareMonth, earliestLivingMonth, eventMonthBudget, eventRecords, formatMan, formatMonthKo, formatNumber, formatShortDate, formatWon,
  livingAllocationForMonth, livingAllocationNotes, livingAsOf, livingDayNote, livingForMonth, livingItemExpenses, livingItemKey, livingMonthKind, monthOf, nextBudgetMonth, recordPhase, scheduleLabel,
} from '@/domain';
import type { EventMonthBudget, Expense, ISODate, LivingItem, LivingMonthKind, LivingStatus, YearMonth } from '@/domain';
import { useLedger } from '@/state';
import { Badge, Button, Card, Icon, ListRow, Money, ProgressBar, cx, isIconName } from '@/ui';
import { ExpenseDialog } from '../history/_expenses/ExpenseDialog';
import { expenseTitle, livingHistoryHref } from './selectors';
import styles from './home.module.css';
import { DailyLine } from './TodayCard';
import { useCardTitle } from './useCardTitle';

function itemTone(i: LivingItem): 'primary' | 'warning' | 'danger' {
  if (i.remaining < 0) return 'danger';
  if (i.monthBudget > 0 && i.spent / i.monthBudget >= 0.8) return 'warning';
  return 'primary';
}

/**
 * 항목별 생활비: 항목을 누르면 창 없이 그 아래로 고른 달 그 항목 지출(새것부터)이 펼쳐져요. 여러 항목을 함께 펼칠 수 있고, 다시 누르면 접혀요.
 * 지출을 누르면 내역과 같은 고치기 창. 머리 링크는 이 사람 생활비 통장의 고른 달 내역 (예산 바꾸기는 예산 탭에서)
 * 맨 아래 '이벤트' 한 줄: 고른 달 이벤트통장에서 쓴 돈 / 그달 적립액 (두 사람이 함께 써요). 누르면 이벤트 화면
 * ◀ 11월 ▶ 로 지난 달(가장 앞 달까지) ~ 다음 달을 넘겨 봐요. 이 카드만 달이 바뀌고, 사람을 바꾸거나 다시 열면 이번 달로 돌아와요 (저장하지 않음).
 * 지난 달은 월말 기준 남은 돈 · 넘은 돈만(하루 예산 · 남은 일수 줄 없음), 다음 달은 예산만 보여요
 */
export function LivingItemsCard({
  living: current,
  accountId,
  owner = null,
  event: currentEvent = null,
}: {
  living: LivingStatus;
  /** 사람별 생활비면 그 사람 생활비 통장 (지난 달 · 다음 달 계산에 써요) */
  accountId?: string;
  owner?: string | null;
  event?: EventMonthBudget | null;
}) {
  const { today, data, settlement } = useLedger();
  const heading = useCardTitle(owner ? `항목별 생활비 · ${owner}` : '항목별 생활비');
  const uid = useId().replace(/:/g, '');
  const thisMonth = monthOf(today);
  const [month, setMonth] = useState<YearMonth>(thisMonth);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [editing, setEditing] = useState<{ expense: Expense; toggleId: string } | null>(null);
  const min = useMemo(() => (data ? earliestLivingMonth(data, today, accountId) : thisMonth), [data, today, accountId, thisMonth]);
  const max = nextBudgetMonth(today);
  // 날짜가 바뀌어 고를 수 있는 달 밖이 되면 끝 달로 맞춰요
  const shown = compareMonth(month, min) < 0 ? min : compareMonth(month, max) > 0 ? max : month;
  const kind = livingMonthKind(today, shown);
  const asOf = livingAsOf(today, shown);
  const living = useMemo(
    () => (kind === 'current' || !data ? current : livingForMonth(data, today, shown, accountId)),
    [kind, data, current, today, shown, accountId],
  );
  const event = useMemo(
    () => (kind === 'current' || !currentEvent || !data || !settlement ? currentEvent : eventMonthBudget(data, settlement, asOf)),
    [kind, currentEvent, data, settlement, asOf],
  );
  // 그달 이 사람 생활비 통장으로 배분할(한) 돈 · 앞 달 월말 (남은 돈은 보낸 곳, 넘친 돈은 그달 예산에서 빠짐)
  const allocAccount = accountId ?? living.livingAccountId;
  const allocation = useMemo(
    () => (data && allocAccount ? livingAllocationNotes(livingAllocationForMonth(data, today, allocAccount, shown), today) : []),
    [data, today, allocAccount, shown],
  );
  const monthName = formatMonthKo(shown, Number(today.slice(0, 4)));
  const monthLabel = kind === 'current' ? '이번 달' : monthName;

  function go(next: YearMonth) {
    setMonth(next);
    setOpen(new Set());
  }

  function toggle(key: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <Card
      as="section"
      {...heading}
      aside={
        <Button
          href={livingHistoryHref(living.month, living.livingAccountId)}
          variant="ghost"
          iconRight="chevron-right"
          className={styles.asideLink}
        >
          내역 보기
        </Button>
      }
      className={cx(styles.cardGap, styles.oItems)}
    >
      <div className={styles.itemsMonth} role="group" aria-label="항목별 생활비 달 고르기">
        <Button
          variant="ghost"
          plain
          iconOnly
          icon="chevron-left"
          aria-label="이전 달"
          onClick={() => go(addMonths(shown, -1))}
          disabled={compareMonth(shown, min) <= 0}
        />
        <span className={styles.itemsMonthLabel} aria-live="polite" data-testid="items-month">
          {monthName}
        </span>
        <Button
          variant="ghost"
          plain
          iconOnly
          icon="chevron-right"
          aria-label="다음 달"
          onClick={() => go(addMonths(shown, 1))}
          disabled={compareMonth(shown, max) >= 0}
        />
        {kind !== 'current' ? (
          <Button variant="ghost" onClick={() => go(thisMonth)} className={styles.itemsMonthNow}>
            이번 달
          </Button>
        ) : null}
      </div>
      {kind !== 'current' ? (
        <p className={styles.itemsMonthNote}>
          {kind === 'past'
            ? `${monthName} 말 기준 · ${formatNumber(living.spent)} / ${formatWon(living.monthBudget)} 썼어요 · ${
                living.remaining < 0 ? `넘은 돈 ${formatWon(-living.remaining)}` : `남은 돈 ${formatWon(living.remaining)}`
              }`
            : `${monthName} 예산이에요 · 모두 ${formatWon(living.monthBudget)}`}
        </p>
      ) : null}
      {allocation.length > 0 ? (
        <div className={styles.itemsAlloc} role="group" aria-label={`${monthName} 배분`} data-testid="items-allocation">
          {allocation.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
      {living.items.length === 0 ? <p className={styles.emptyLine}>{monthLabel}에는 생활비 항목이 없어요.</p> : null}
      <ul className={styles.items}>
        {living.items.map((i) => {
          const key = livingItemKey(i.categoryId);
          const isOpen = open.has(key);
          const toggleId = `li${uid}-${key || 'etc'}`;
          const panelId = `${toggleId}-panel`;
          return (
            <li key={key} className={styles.item}>
              <button
                type="button"
                id={toggleId}
                className={styles.itemToggle}
                aria-expanded={isOpen}
                aria-controls={isOpen ? panelId : undefined}
                onClick={() => toggle(key)}
              >
                <span className={styles.itemHead}>
                  <span className={styles.itemName}>
                    <Icon name={isIconName(i.icon) ? i.icon : 'dots'} size={20} />
                    <span className={styles.itemText}>{i.name}</span>
                    {i.spread === 'daily' || i.noDaysLeft ? (
                      <Badge size="sm" tone="brand" dot={false}>
                        {(i.schedule && scheduleLabel(i.schedule)) || '하루씩'}
                      </Badge>
                    ) : null}
                  </span>
                  <span className={styles.itemLeft}>
                    {kind === 'next' ? (
                      <>
                        <span className={styles.itemCap}>예산</span> <Money amount={i.monthBudget} className={styles.amountCell} />
                      </>
                    ) : i.remaining < 0 ? (
                      <span className={styles.bad}>{formatWon(-i.remaining)} 넘음</span>
                    ) : (
                      <>
                        <span className={styles.itemCap}>남은 돈</span>{' '}
                        <Money amount={i.remaining} animate={kind === 'current'} className={styles.amountCell} />
                      </>
                    )}
                    <Icon name="chevron-down" size={20} className={cx(styles.itemChevron, isOpen && styles.itemChevronOpen)} />
                  </span>
                </span>
                {kind === 'next' ? null : (
                  <ProgressBar
                    value={i.spent}
                    max={i.monthBudget}
                    label={`${i.name} 사용`}
                    valueText={`${formatWon(i.monthBudget)} 중 ${formatWon(i.spent)} 썼어요`}
                    tone={itemTone(i)}
                    track="subtle"
                    decorative
                  />
                )}
                <span className={styles.itemMeta}>
                  <span>
                    {kind === 'next'
                      ? [i.unbudgeted ? '예산 없음' : null, i.carryIn !== 0 ? `이월 ${formatWon(i.carryIn)} 포함` : null].filter(Boolean).join(' · ')
                      : `${formatNumber(i.spent)} / ${formatWon(i.monthBudget)}${i.carryIn !== 0 ? ` · 이월 ${formatWon(i.carryIn)}` : ''}`}
                  </span>
                  {kind !== 'current' ? (
                    // 지난 달 · 다음 달은 하루 예산 · 남은 일수 줄이 없어요 (하루씩 항목은 이름 옆 표시로 충분해요)
                    i.unbudgeted ? (
                      kind === 'past' ? <span>예산 없음</span> : null
                    ) : i.spread === 'daily' || i.noDaysLeft ? null : (
                      <span>한 달 한도</span>
                    )
                  ) : livingDayNote(i, today) && !(i.weekly?.usedToday) ? (
                    <span>{livingDayNote(i, today)}</span>
                  ) : i.todayAvailable !== null ? (
                    <DailyLine spent={i.spentToday} available={i.todayAvailable} />
                  ) : (
                    <span>{i.unbudgeted ? '예산 없음' : '한 달 한도'}</span>
                  )}
                </span>
              </button>
              {isOpen && data ? (
                <LivingItemPanel
                  id={panelId}
                  living={living}
                  item={i}
                  monthLabel={monthLabel}
                  onEdit={(expense) => setEditing({ expense, toggleId })}
                />
              ) : null}
            </li>
          );
        })}
        {event ? (
          <EventItemRow
            event={event}
            month={shown}
            kind={kind}
            asOf={asOf}
            monthLabel={monthLabel}
            uid={uid}
            open={open.has('event:')}
            onToggle={() => toggle('event:')}
            onEdit={(expense, toggleId) => setEditing({ expense, toggleId })}
          />
        ) : null}
      </ul>
      {editing ? (
        <ExpenseDialog
          expense={editing.expense}
          onClose={() => setEditing(null)}
          returnFocus={() => document.getElementById(editing.toggleId)}
        />
      ) : null}
    </Card>
  );
}

/**
 * 항목별 생활비의 '이벤트' 줄: 생활비 항목과 같은 모양. 누르면 그 아래로 고른 달 이벤트통장 지출(여행 포함, 새것부터)이 펼쳐지고,
 * 지출을 누르면 고치기 창. 여행 지출은 한도와 견주지 않고 '여행' 표시만.
 * 지난 달은 그달 말 기준 쓴 돈 / 적립액(예정 없음), 다음 달은 적립액(예산)과 그달 예정만
 */
function EventItemRow({
  event,
  month,
  kind = 'current',
  asOf,
  monthLabel = '이번 달',
  open,
  onToggle,
  onEdit,
  uid,
}: {
  event: EventMonthBudget;
  month: YearMonth;
  kind?: LivingMonthKind;
  /** 그달 계산 기준 날짜 (이번 달 = 오늘, 지난 달 = 말일, 다음 달 = 1일) */
  asOf: ISODate;
  monthLabel?: string;
  open: boolean;
  onToggle: () => void;
  onEdit: (e: Expense, toggleId: string) => void;
  uid: string;
}) {
  const { data, eventProjection } = useLedger();
  // 그달 일정에 넣어 둔 것 (아직 안 쓴 일정 · 반복 회차): 목록 맨 위에 '예정'으로, 남은 돈에서도 미리 빼요. 지난 달은 없어요
  const planned = useMemo(() => {
    if (kind === 'past') return [];
    const m = eventProjection?.months.find((x) => x.month === month);
    return (m?.events ?? []).filter((e) => e.date.startsWith(month)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }, [eventProjection, month, kind]);
  const plannedTotal = planned.reduce((t, e) => t + e.amount, 0);
  const remaining = event.limit - event.spent - plannedTotal;
  // 지난 달에 이벤트통장 배분 기록이 없으면 한도와 견주지 않고 쓴 돈만 보여 줘요 (0원 한도로 '넘음'이 되지 않게)
  const noLimit = kind === 'past' && event.limit === 0;
  const tone = remaining < 0 ? 'danger' : event.limit > 0 && event.spent / event.limit >= 0.8 ? 'warning' : 'primary';
  const toggleId = `li${uid}-event`;
  const panelId = `${toggleId}-panel`;
  const rows = useMemo(() => {
    if (!data || kind === 'next') return [];
    return eventRecords(data, event.accountId, { reservoirClaims: false, month })
      .filter((r) => recordPhase(r.record, asOf) === 'spent')
      .map((r) => r.expense)
      .sort((x, y) => (x.date !== y.date ? (x.date < y.date ? 1 : -1) : y.createdAt.localeCompare(x.createdAt)));
  }, [data, asOf, month, kind, event.accountId]);
  const trips = useMemo(() => new Map((data?.trips ?? []).filter((t) => !t.deleted).map((t) => [t.id, t.name])), [data]);
  return (
    <li className={styles.item} data-testid="living-event">
      <button
        type="button"
        id={toggleId}
        className={styles.itemToggle}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={onToggle}
      >
        <span className={styles.itemHead}>
          <span className={styles.itemName}>
            <Icon name="calendar" size={20} />
            <span className={styles.itemText}>이벤트</span>
            <Badge size="sm" tone="neutral" dot={false}>
              함께
            </Badge>
          </span>
          <span className={styles.itemLeft}>
            {kind === 'next' ? (
              <>
                <span className={styles.itemCap}>예산</span> <Money amount={event.limit} className={styles.amountCell} />
              </>
            ) : noLimit ? (
              <>
                <span className={styles.itemCap}>쓴 돈</span> <Money amount={event.spent} className={styles.amountCell} />
              </>
            ) : remaining < 0 ? (
              <span className={styles.bad}>{formatWon(-remaining)} 넘음</span>
            ) : (
              <>
                <span className={styles.itemCap}>남은 돈</span> <Money amount={remaining} className={styles.amountCell} />
              </>
            )}
            <Icon name="chevron-down" size={20} className={cx(styles.itemChevron, open && styles.itemChevronOpen)} />
          </span>
        </span>
        {kind === 'next' || noLimit ? null : (
          <ProgressBar
            value={event.spent}
            max={Math.max(event.limit, 1)}
            label="이벤트 사용"
            valueText={`${formatWon(event.limit)} 중 ${formatWon(event.spent)} 썼어요`}
            tone={tone}
            track="subtle"
            decorative
          />
        )}
        <span className={styles.itemMeta}>
          <span>
            {kind === 'next' ? `${monthLabel} 적립 한도` : noLimit ? `${monthLabel} 적립 기록 없음` : `${formatNumber(event.spent)} / ${formatWon(event.limit)}`}
          </span>
          <span>
            {[plannedTotal > 0 ? `예정 ${formatMan(plannedTotal)}${kind === 'next' ? '' : ' 포함'}` : null, event.tripSpent > 0 ? `여행 ${formatMan(event.tripSpent)} 따로` : null]
              .filter(Boolean)
              .join(' · ') || (kind === 'next' || noLimit ? '' : `${monthLabel} 적립 한도`)}
          </span>
        </span>
      </button>
      {open && data ? (
        <div id={panelId} className={styles.itemPanel} role="group" aria-label={`${monthLabel} 이벤트통장 지출`}>
          {planned.length > 0 ? <p className={styles.itemPanelLabel}>{monthLabel} 예정 · {formatMan(plannedTotal)}</p> : null}
          {planned.length > 0 ? (
            <ul className={cx(styles.itemExpenses, styles.itemPlannedList)} aria-label={`${monthLabel} 예정 일정`}>
              {planned.map((e) => (
                <li key={`${e.id}:${e.date}`}>
                  <Link
                    href="/plan"
                    className={cx(styles.itemExpense, styles.itemPlanned)}
                    aria-label={`${formatShortDate(e.date)} ${e.name} ${formatWon(e.amount)} 예정. 이벤트 화면에서 보기`}
                  >
                    <span className={styles.itemExpenseDate}>{formatShortDate(e.date)}</span>
                    <span className={styles.itemExpenseTitle}>
                      {e.name}{' '}
                      <Badge size="sm" tone="neutral" dot={false}>
                        예정
                      </Badge>
                    </span>
                    <Money amount={e.amount} className={styles.amountCell} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          {planned.length > 0 && rows.length > 0 ? <p className={styles.itemPanelLabel}>쓴 돈 · {formatMan(event.spent + event.tripSpent)}</p> : null}
          {rows.length === 0 ? (
            planned.length === 0 ? <p className={styles.emptyLine}>{monthLabel} 이벤트통장 지출이 없어요.</p> : null
          ) : (
            <ul className={styles.itemExpenses}>
              {rows.slice(0, PANEL_MAX).map((e) => {
                const title = expenseTitle(e, data.categories);
                const trip = e.tripId ? trips.get(e.tripId) : undefined;
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      className={styles.itemExpense}
                      onClick={() => onEdit(e, toggleId)}
                      aria-label={`${formatShortDate(e.date)} ${title}${trip ? ` (여행 ${trip})` : ''} ${formatWon(e.amount)} 고치기`}
                    >
                      <span className={styles.itemExpenseDate}>{formatShortDate(e.date)}</span>
                      <span className={styles.itemExpenseTitle}>
                        {title}
                        {trip ? (
                          <>
                            {' '}
                            <Badge size="sm" tone="brand" dot={false}>
                              여행
                            </Badge>
                          </>
                        ) : null}
                      </span>
                      <Money amount={e.amount} className={styles.amountCell} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <Link href="/plan" className={styles.itemPanelMore}>
            {rows.length > PANEL_MAX ? `전체 ${rows.length}건은 이벤트 화면에서` : '이벤트 화면 보기'}
            <Icon name="chevron-right" size={16} />
          </Link>
        </div>
      ) : null}
    </li>
  );
}

/** 펼친 목록에 보여 줄 최근 지출 수 (더 있으면 '전체 N건 보기') */
const PANEL_MAX = 5;

/** 펼친 생활비 항목: 고른 달 그 항목 지출(날짜 · 내용 · 금액) · 그 항목 내역 보기 (고른 달) */
function LivingItemPanel({
  id,
  living,
  item,
  monthLabel = '이번 달',
  onEdit,
}: {
  id: string;
  living: LivingStatus;
  item: LivingItem;
  monthLabel?: string;
  onEdit: (expense: Expense) => void;
}) {
  const ledger = useLedger();
  const data = ledger.data!;
  const rows = useMemo(() => livingItemExpenses(data, living, item), [data, living, item]);
  // 기타 묶음은 예산 항목이 없는 카테고리도 들어가서, 모두 카테고리가 없을 때만 '카테고리 없음'으로 걸러요
  const category = item.categoryId ?? (rows.length > 0 && rows.every((e) => e.categoryId === null) ? 'none' : null);
  const accountId = item.accountId ?? living.livingAccountId;

  return (
    <div id={id} className={styles.itemPanel} role="group" aria-label={`${monthLabel} ${item.name} 지출`}>
      {rows.length === 0 ? (
        <p className={styles.emptyLine}>
          {monthLabel} {item.name} 지출이 없어요.
        </p>
      ) : (
        <ul className={styles.itemExpenses}>
          {rows.slice(0, PANEL_MAX).map((e) => {
            const title = expenseTitle(e, data.categories);
            return (
              <li key={e.id}>
                <button
                  type="button"
                  className={styles.itemExpense}
                  onClick={() => onEdit(e)}
                  aria-label={`${formatShortDate(e.date)} ${title} ${formatWon(e.amount)} 고치기`}
                >
                  <span className={styles.itemExpenseDate}>{formatShortDate(e.date)}</span>
                  <span className={styles.itemExpenseTitle}>{title}</span>
                  <Money amount={e.amount} className={styles.amountCell} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Link href={livingHistoryHref(living.month, accountId, category)} className={styles.itemPanelMore}>
        {rows.length > PANEL_MAX ? `${item.name} 전체 ${rows.length}건 보기` : `${item.name} 내역 보기`}
        <Icon name="chevron-right" size={16} />
      </Link>
    </div>
  );
}

/* ───────── 이번 달 쓴 돈 (고정비 · 기타 · 용돈 · 이벤트통장) ───────── */

export function LivingSetupCard() {
  const titleId = useId();
  return (
    <Card as="section" variant="brand" className={cx(styles.setup, styles.oHero)} aria-labelledby={titleId}>
      <span className={styles.setupIcon}>
        <Icon name="wallet" size={24} />
      </span>
      <h2 id={titleId} className={styles.setupTitle}>
        생활비 예산을 정해 주세요
      </h2>
      <p className={styles.setupText}>식비·카페처럼 항목마다 예산을 정하면 오늘 써도 되는 돈을 매일 계산해 드려요.</p>
      <Button href="/budget#st-living" icon="settings">
        생활비 정하기
      </Button>
    </Card>
  );
}

/* ───────── 자주 쓰는 지출 (자동 추천) ───────── */
