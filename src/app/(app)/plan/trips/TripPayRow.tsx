'use client';

import { TRIP_ITEM_LABELS, expenseTripItem, formatShortDate, formatWon, isClaimExpense, isClaimSettled } from '@/domain';
import type { Expense } from '@/domain';
import { Badge } from '@/ui';
import type { ReadyLedger } from '../../_components';
import styles from './trips.module.css';

/** 여행에 낸 돈 한 줄 (통장은 앱에서 관리하지 않아 보여 주지 않아요). 누르면 지출 고치기 창 (낸 돈 목록 · 날짜별 펼친 칸이 함께 써요) */
export function TripPayRow({ ledger, expense: e, onEdit, hideItem }: { ledger: ReadyLedger; expense: Expense; onEdit: (e: Expense) => void; hideItem?: boolean }) {
  const { data, today } = ledger;
  const categoryName = e.categoryId ? data.categories.find((c) => c.id === e.categoryId)?.name : undefined;
  const title = e.memo.trim() || categoryName || '지출';
  const claim = isClaimExpense(e);
  const settled = claim && isClaimSettled(data, e.id);
  return (
    <button type="button" className={styles.payRow} onClick={() => onEdit(e)}>
      <span className={styles.payDate}>{formatShortDate(e.date)}</span>
      <span className={styles.payMain}>
        <span className={styles.payTitle}>{title}</span>
        {hideItem && e.date <= today ? null : (
          <span className={styles.payMeta}>
            {[hideItem ? null : TRIP_ITEM_LABELS[expenseTripItem(e)], e.date > today ? '미리 기록' : null].filter(Boolean).join(' · ')}
          </span>
        )}
        {claim ? (
          <span className={styles.badges}>
            <Badge size="sm" tone={settled ? 'success' : 'warning'}>
              {settled ? `${e.paidBy} 돌려받음` : `${e.paidBy} 돌려받기 전`}
            </Badge>
          </span>
        ) : null}
      </span>
      <span className={styles.payAmount}>{formatWon(e.amount)}</span>
    </button>
  );
}
