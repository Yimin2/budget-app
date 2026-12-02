'use client';

import { useId } from 'react';
import { RECORD_CHOICE_LABEL, type RecordAccounts, type RecordChoice } from '@/domain';
import { Icon, SegmentedControl } from '@/ui';

export interface RecordAccountFieldProps {
  value: RecordChoice | null;
  onChange: (choice: RecordChoice) => void;
  /** 쓴 사람 기준으로 고를 수 있는 통장 (없는 쪽은 빼요) */
  accounts: RecordAccounts;
  /** '개인 돈으로 냈어요'를 켜면 이벤트로 잠가요 */
  lockedToEvent?: boolean;
  /** 저수지도 보여 줄지 ([더 보기]를 펼쳤을 때만) */
  showReservoir?: boolean;
  hint?: string;
  error?: string;
  disabled?: boolean;
}

const CHOICES: RecordChoice[] = ['living', 'allowance', 'event'];

/** 고를 수 있는 쪽 (통장이 있는 것만) */
export function recordChoices(accounts: RecordAccounts, showReservoir = false): RecordChoice[] {
  return [...CHOICES, ...(showReservoir ? (['reservoir'] as const) : [])].filter((c) => !!accounts[c]);
}

/**
 * 지출 기록의 '어느 돈으로 썼나요?' [생활비 · 용돈 · 이벤트] (2026-12). 사람은 '누가 썼나요'에서 정해요 (그 사람 생활비 · 용돈).
 * 저수지는 [더 보기]를 펼쳤을 때만. '개인 돈으로 냈어요'를 켜면 이벤트로 잠가요 (이벤트통장에서 돌려줘요)
 */
export function RecordAccountField({ value, onChange, accounts, lockedToEvent, showReservoir, hint, error, disabled }: RecordAccountFieldProps) {
  const labelId = useId();
  const hintId = useId();
  const options = recordChoices(accounts, showReservoir || value === 'reservoir');
  if (options.length < 2) return null;
  return (
    <div className="stack gap-2" role="group" aria-labelledby={labelId} aria-describedby={hint || error ? hintId : undefined}>
      <span className="label" id={labelId}>
        어느 돈으로 썼나요?
      </span>
      <SegmentedControl<RecordChoice>
        ariaLabel="어느 돈으로 썼나요"
        block
        value={value ?? options[0]!}
        onChange={(c) => {
          if (!disabled && !(lockedToEvent && c !== 'event')) onChange(c);
        }}
        options={options.map((c) => ({ value: c, label: RECORD_CHOICE_LABEL[c], disabled: disabled || (lockedToEvent && c !== 'event') }))}
      />
      {error ? (
        <span className="hint err" id={hintId} role="alert">
          <Icon name="alert-circle" size={16} />
          {error}
        </span>
      ) : hint ? (
        <span className="hint" id={hintId}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}
