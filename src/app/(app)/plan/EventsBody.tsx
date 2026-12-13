'use client';

import { useMemo } from 'react';
import type { Id, PlannedEvent } from '@/domain';
import type { ReadyLedger } from '../_components';
import type { EventPreset } from './EventDialog';
import { EventSummary } from './EventLedgerCards';
import { NoEventAccount } from './NoEventAccount';
import { TripsCard } from './TripsCard';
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
  /** 여행 칸의 [+ 여행 추가] */
  onAddTrip: () => void;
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
  onAddTrip,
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

  // PLAN 0장 (2026-12-12): 통장 잔액 · 모자라는 달 · 정산 막대 없이 — 한눈에(네 칸) → 연간 일정(왼쪽 쓴 돈 · 오른쪽 나갈 돈 12칸 달력) → 여행(카드 한 줄, 누르면 아래로 펼침)
  return (
    <div className={styles.grid}>
      {hasEventAccount ? null : <NoEventAccount ledger={ledger} />}
      <EventSummary data={data} today={today} trips={ledger.trips} />
      {schedule}
      <TripsCard ledger={ledger} onAddTrip={onAddTrip} />
    </div>
  );
}
