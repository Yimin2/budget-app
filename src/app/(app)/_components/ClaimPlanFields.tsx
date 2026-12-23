'use client';

import { MAX_CLAIM_MONTHS, addMonths, claimParts, formatWon, monthOf, type ClaimSplit } from '@/domain';
import type { ISODate, YearMonth } from '@/domain/types';
import { Chip, ChipGroup, Field, Select } from '@/ui';
import styles from './claims.module.css';

const monthKo = (m: YearMonth) => `${Number(m.slice(0, 4))}년 ${Number(m.slice(5, 7))}월`;

/** 고르는 개월 수 (카드 할부에 흔한 것) */
const MONTHS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24, 36, 48, MAX_CLAIM_MONTHS];

export interface ClaimPlanFieldsProps {
  amount: number | null;
  /** 낸 날 */
  date: ISODate;
  today: ISODate;
  /** null = 한 번에 전부 */
  split: ClaimSplit | null;
  onSplit: (v: ClaimSplit | null) => void;
  /** 저수지에서 빌려서 */
  fromReservoir: boolean;
  onFromReservoir: (v: boolean) => void;
  hasReservoir: boolean;
  /** 이미 매달 나눈 청구의 한 달치 ('3/12') */
  partText?: string;
  disabled?: boolean;
  error?: string;
}

/** 청구를 어떻게 돌려줄지: 한 번에 전부 · 매달 나눠서, 이벤트통장 · 저수지에서 빌려서 */
export function ClaimPlanFields({ amount, date, today, split, onSplit, fromReservoir, onFromReservoir, hasReservoir, partText, disabled, error }: ClaimPlanFieldsProps) {
  const start = monthOf(date);
  const last = [addMonths(start, 2), addMonths(monthOf(today), 2)].sort()[1]!;
  const firstMonths: YearMonth[] = [];
  for (let m = start; m <= last && firstMonths.length < 36; m = addMonths(m, 1)) firstMonths.push(m);
  const first = split && firstMonths.includes(split.firstMonth) ? split.firstMonth : start;
  const parts = split && amount && amount >= split.months ? claimParts({ id: 'x', date, amount }, { ...split, firstMonth: first }) : [];
  const monthly = parts[1]?.amount ?? 0;
  const firstAmount = parts[0]?.amount ?? 0;
  return (
    <div className={styles.plan}>
      {partText ? (
        <p className={styles.planNote}>
          매달 나눠서 주는 청구의 <strong>{partText}번째</strong>예요. 여기서 고치면 이 달 것만 바뀌어요.
        </p>
      ) : (
        <div className={styles.planRow}>
          <span className="label" aria-hidden>
            어떻게 돌려줄까요?
          </span>
          <ChipGroup label="어떻게 돌려줄까요?">
            <Chip selected={!split} disabled={disabled} onClick={() => onSplit(null)}>
              한 번에 전부
            </Chip>
            <Chip selected={!!split} disabled={disabled} onClick={() => onSplit(split ?? { months: 12, firstMonth: start })}>
              매달 나눠서 (할부)
            </Chip>
          </ChipGroup>
        </div>
      )}
      {split ? (
        <>
          <div className={styles.planGrid}>
            <Field label="몇 개월로 나눌까요?" error={error}>
              <Select
                value={String(split.months)}
                onChange={(v) => onSplit({ ...split, months: Number(v) })}
                disabled={disabled}
                options={MONTHS.map((n) => ({ value: String(n), label: `${n}개월` }))}
              />
            </Field>
            <Field label="첫 번째로 주는 달">
              <Select
                value={first}
                onChange={(v) => onSplit({ ...split, firstMonth: v as YearMonth })}
                disabled={disabled}
                options={firstMonths.map((m) => ({ value: m, label: monthKo(m) }))}
              />
            </Field>
          </div>
          {parts.length > 0 ? (
            <p className={styles.planNote} role="status">
              매달 <strong>{formatWon(monthly)}</strong>씩 {split.months}번 · {monthKo(first)} ~ {monthKo(addMonths(first, split.months - 1))}
              {firstAmount !== monthly ? ` (첫 달은 ${formatWon(firstAmount)})` : ''}
            </p>
          ) : null}
        </>
      ) : null}
      {hasReservoir ? (
        <div className={styles.planRow}>
          <span className="label" aria-hidden>
            어느 돈으로 줄까요?
          </span>
          <ChipGroup label="어느 돈으로 줄까요?">
            <Chip selected={!fromReservoir} disabled={disabled} onClick={() => onFromReservoir(false)}>
              이벤트통장
            </Chip>
            <Chip selected={fromReservoir} disabled={disabled} onClick={() => onFromReservoir(true)}>
              저수지에서 빌려서
            </Chip>
          </ChipGroup>
          {fromReservoir ? <p className={styles.checkHint}>보낼 때마다 &lsquo;저수지에 갚을 돈&rsquo;에 쌓여요. 이벤트 예산 한도에는 넣지 않아요.</p> : null}
        </div>
      ) : null}
    </div>
  );
}
