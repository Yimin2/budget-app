'use client';

import { useState } from 'react';
import { BUDGET_TOGETHER, budgetGroupView, formatMan, monthOf } from '@/domain';
import type { TransferDay, TransferRow } from '@/domain';
import type { YearMonth } from '@/domain/types';
import { Button, Card, EmptyState, Icon, ProgressBar, cx, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';
import styles from './plan.module.css';

/** [이체하기]: 이체일마다 보낼 돈. 금액은 [예산 정하기]의 항목 합이고, 여기서는 보냈는지만 체크해요 */
export function SendTab({ ledger, month, days, onEdit }: { ledger: ReadyLedger; month: YearMonth; days: TransferDay[]; onEdit: () => void }) {
  if (days.length === 0) {
    return (
      <EmptyState
        icon="wallet"
        title="보낼 돈이 아직 없어요"
        description="[예산 정하기]에서 묶음마다 항목과 금액을 적으면 이체일별로 모여요."
        action={<Button onClick={onEdit}>예산 정하기</Button>}
      />
    );
  }
  return (
    <div className={styles.days}>
      {days.map((d) => (
        <DayCard key={d.day} ledger={ledger} month={month} day={d} />
      ))}
    </div>
  );
}

function rowLabel(r: TransferRow): string {
  return r.who ? `${r.group.name} ${r.who}` : r.group.name;
}

function DayCard({ ledger, month, day }: { ledger: ReadyLedger; month: YearMonth; day: TransferDay }) {
  const today = ledger.today;
  const isThisMonth = monthOf(today) === month;
  const todayDay = Number(today.slice(8, 10));
  const left = isThisMonth ? day.day - todayDay : null;
  const when = left === null ? '' : left > 0 ? ` · ${left}일 남았어요` : left === 0 ? ' · 오늘 보내요' : '';
  const titleId = `send-day-${day.day}`;
  return (
    <Card as="section" className={styles.card} aria-labelledby={titleId}>
      <div className={styles.cardHead}>
        <h2 id={titleId} className="card-title">
          {day.day}일 이체
        </h2>
        <strong className={styles.cardTotal}>{formatMan(day.total)}</strong>
      </div>
      <ProgressBar
        value={day.sentCount}
        max={day.rows.length}
        track="subtle"
        label={`${day.day}일 이체 보낸 정도`}
        valueText={`${day.rows.length}개 중 ${day.sentCount}개 보냈어요`}
      />
      <p className={styles.muted}>
        {day.rows.length}개 중 {day.sentCount}개 보냈어요{when}
      </p>
      <ul className={styles.sendList}>
        {day.rows.map((r) => (
          <li key={`${r.groupId}:${r.who ?? ''}`}>
            <SendRow ledger={ledger} month={month} row={r} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function SendRow({ ledger, month, row }: { ledger: ReadyLedger; month: YearMonth; row: TransferRow }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const label = rowLabel(row);
  const sent = !!row.sent;
  const view = open ? budgetGroupView(ledger.data, row.group, month) : null;
  const lines = view ? view.lines.filter((l) => row.who === null || l.line.who === row.who) : [];
  const link = row.group.name.includes('이벤트') ? { href: '/', text: '청구' } : row.group.name.includes('저수지') ? { href: '/', text: '갚을 돈' } : null;
  const listId = `send-lines-${row.groupId}-${row.who ?? 'all'}`;

  async function toggle() {
    setBusy(true);
    try {
      await ledger.setBudgetSent({ month, groupId: row.groupId, who: row.who, amount: row.amount, sent: !sent });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '저장하지 못했어요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cx(styles.sendRow, sent && styles.sent)}>
      <div className={styles.sendTop}>
        <input
          type="checkbox"
          className={styles.check}
          checked={sent}
          disabled={busy}
          onChange={() => void toggle()}
          aria-label={`${label} ${formatMan(row.amount)} 보냈어요`}
        />
        <span className={styles.sendName}>
          {row.group.icon ? <span aria-hidden>{row.group.icon} </span> : null}
          {row.group.name}
          {row.who ? <span className={styles.who}>{row.who === BUDGET_TOGETHER ? '함께' : row.who}</span> : null}
        </span>
        <span className={styles.sendAmt}>
          <strong>{formatMan(row.amount)}</strong>
          {row.prevAmount !== null && row.prevAmount !== row.amount ? <small>지난달 {formatMan(row.prevAmount)}</small> : null}
        </span>
        <button
          type="button"
          className={styles.expand}
          aria-expanded={open}
          aria-controls={listId}
          aria-label={`${label} 항목 ${open ? '접기' : '보기'}`}
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} />
        </button>
      </div>
      {open ? (
        <div id={listId} className={styles.inner}>
          {lines.map(({ line, amount }) => (
            <div key={line.id} className={styles.innerRow}>
              <span>
                {line.name}
                {line.due ? <span className={styles.muted}> · {line.due}</span> : null}
              </span>
              <span>{formatMan(amount)}</span>
            </div>
          ))}
          {row.fixed > 0 ? (
            <div className={cx(styles.innerRow, styles.muted)}>
              <span>
                이 중 고정비 {formatMan(row.fixed)} · 쓸 수 있는 돈 {formatMan(row.amount - row.fixed)}
              </span>
            </div>
          ) : null}
          {link ? (
            <div className={styles.innerRow}>
              <Button variant="ghost" href={link.href} iconRight="chevron-right">
                {link.text} 화면으로
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
