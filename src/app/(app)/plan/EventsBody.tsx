'use client';

import { useMemo } from 'react';
import type { Id, PlannedEvent } from '@/domain';
import type { ReadyLedger } from '../_components';
import type { EventPreset } from './EventDialog';
import { EventMonthsCard, EventSummary } from './EventLedgerCards';
import { NoEventAccount } from './NoEventAccount';
import { eventCategories, sectionEvents, spentByEvent } from './selectors';
import { ScheduleCard, type SchedulePanel } from './ScheduleCard';
import styles from './EventsBody.module.css';

export interface EventsBodyProps {
  ledger: ReadyLedger;
  busyId: Id | null;
  onAdd: (preset?: EventPreset) => void;
  onEdit: (event: PlannedEvent) => void;
  onComplete: (event: PlannedEvent) => void;
  onCancel: (event: PlannedEvent) => void;
  /** '일정' 카드 안에 펼친 칸 (머리 [+ 추가] 메뉴로 열어요) */
  panel: SchedulePanel;
  focusReq: number;
  /** 기록에서 찾은 매년 반복되는 일 수 */
  recurring: number;
  onOpenPanel: (p: Exclude<SchedulePanel, null>) => void;
  onClosePanel: () => void;
}

export function EventsBody({
  ledger,
  busyId,
  onAdd,
  onEdit,
  onComplete,
  onCancel,
  panel,
  focusReq,
  recurring,
  onOpenPanel,
  onClosePanel,
}: EventsBodyProps) {
  const { data, today } = ledger;
  const projection = ledger.eventProjection;
  const sections = useMemo(() => sectionEvents(data.events, today), [data.events, today]);
  const spent = useMemo(() => spentByEvent(data.expenses), [data.expenses]);
  const hasEventAccount = Boolean(projection?.accountId);

  const schedule = (
    <ScheduleCard
      sections={sections}
      today={today}
      categories={data.categories}
      spent={spent}
      displayName={ledger.displayName}
      busyId={busyId}
      trips={ledger.trips}
      data={data}
      emptyCategories={eventCategories(ledger.activeCategories)}
      panel={panel}
      focusReq={focusReq}
      recurring={recurring}
      onOpenPanel={onOpenPanel}
      onClosePanel={onClosePanel}
      onAdd={onAdd}
      onEdit={onEdit}
      onComplete={onComplete}
      onCancel={onCancel}
    />
  );

  // PLAN 0장 (2026-12-12): 통장 잔액 · 모자라는 달 · 정산 막대 없이 — 한눈에(세 칸) → 연간 일정(매년 일정 · 여행) → 달별 이벤트 지출
  return (
    <div className={styles.grid}>
      {hasEventAccount ? null : <NoEventAccount ledger={ledger} />}
      <EventSummary data={data} today={today} />
      {schedule}
      <EventMonthsCard data={data} />
    </div>
  );
}
