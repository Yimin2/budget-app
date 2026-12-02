'use client';

import { useId, useState, type FormEvent } from 'react';
import { CLAIM_ACCOUNT_ERROR, canClaimOnAccount, formatWon, tripItemForCategory } from '@/domain';
import type { Expense, Id } from '@/domain';
import { useLedger } from '@/state';
import { Badge, Button, DateInput, Dialog, Field, TextInput, useToast, focusFirstInvalid } from '@/ui';
import { ClaimFields } from '../_components/ClaimFields';
import { SpenderField } from '../_components/SpenderField';
import { CategoryPicker } from '../_components/CategoryPicker';
import { errorMessage, expenseTitle, type Source } from './selectors';
import styles from './home.module.css';
import { RecordAccountField, recordChoices } from '../_components/RecordAccountField';
import { useRecordChoice } from '../_components/useRecordChoice';

export interface RecordSheetProps {
  amount: number;
  source: Source;
  categoryId: Id | null;
  /** 사도 돼?에서 고른 여행 (여행에 묶어 기록해요) */
  tripId?: Id | null;
  /** 사도 돼?에서 고른 사람 (누가 썼나요? 기본값, spenders 키). 없으면 나 */
  spenderKey?: string | null;
  onClose: () => void;
  /** 기록이 끝나면 (label: 알림에 쓸 이름) */
  onRecorded: (expense: Expense, label: string) => void;
}

const SOURCE_LABEL: Record<Source, string> = { living: '생활비로', event: '이벤트통장으로' };

/**
 * [샀어요] 확인 시트. 날짜(기본 오늘) · 카테고리 · 내용 · 어느 돈으로 썼나요 [생활비 · 용돈 · 이벤트] (자동, 바꿀 수 있음).
 * 개인 돈으로 냈어요를 켜면 이벤트로 잠가요.
 * 열 때마다 새로 그려서 값이 초기화되도록 {open ? <RecordSheet/> : null} 로 쓰세요.
 */
export function RecordSheet({ amount, source, categoryId, tripId = null, spenderKey = null, onClose, onRecorded }: RecordSheetProps) {
  const ledger = useLedger();
  const toast = useToast();
  const formId = `record-${useId().replace(/:/g, '')}`;
  // 누가 썼나요? (기본: 사도 돼?에서 고른 사람 → 나). 고른 사람의 생활비 통장으로 기록해요
  const [pickedSpender, setSpender] = useState<string | null>(null);
  const spender = pickedSpender ?? spenderKey ?? ledger.mySpenderKey ?? null;
  const spenderLiving = (key: string | null) =>
    (key ? ledger.spenders.find((s) => s.key === key)?.livingAccountId : null) ??
    ledger.myLivingAccountId ??
    ledger.living?.livingAccountId ??
    null;
  const livingAccountId = spenderLiving(spender);

  const [date, setDate] = useState(ledger.today);
  const [category, setCategory] = useState<string>(categoryId ?? '');
  const [memo, setMemo] = useState('');
  const [paidBy, setPaidBy] = useState<string | null>(null);
  const [payerError, setPayerError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [dateError, setDateError] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);

  const categories = ledger.activeCategories;
  const tripName = tripId ? (ledger.data?.trips.find((t) => t.id === tripId)?.name ?? null) : null;
  // 어느 돈으로 썼나요? [생활비 · 용돈 · 이벤트] (2026-12): 이벤트로 판단했거나 여행이면 이벤트, 생활비 항목이면 그 사람 생활비, 아니면 용돈
  const rc = useRecordChoice({
    spenderKey: spender,
    livingId: livingAccountId,
    category: categories.find((c) => c.id === category) ?? null,
    date,
    claim: paidBy !== null,
    trip: source === 'event' || !!tripId,
    whenNoCategory: 'living',
  });
  const accountId = rc.accountId ?? (recordChoices(rc.accounts).length === 0 ? (ledger.activeAccounts[0]?.id ?? '') : '');

  function changeCategory(id: string) {
    setCategory(id);
  }

  function changeSpender(key: string) {
    setSpender(key);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const badDate = !/^\d{4}-\d{2}-\d{2}$/.test(date);
    setDateError(badDate ? '날짜를 골라 주세요' : null);
    // 개인 돈으로 냈다고 골랐는데 청구할 수 없는 통장이면 막아요 (조용히 보통 지출로 기록하지 않게)
    const payer = paidBy !== null ? paidBy.trim() : null;
    const wrongAccount = payer !== null && !!accountId && !!ledger.data && !canClaimOnAccount(ledger.data, accountId);
    setAccountError(!accountId ? '어느 돈으로 썼는지 골라 주세요' : wrongAccount ? CLAIM_ACCOUNT_ERROR : null);
    setPayerError(payer === '' ? '누가 냈는지 골라 주세요' : undefined);
    if (badDate || !accountId || wrongAccount || payer === '') {
      focusFirstInvalid();
      return;
    }

    setSaving(true);
    try {
      const expense = await ledger.addExpense({
        date,
        amount,
        accountId,
        categoryId: category || null,
        memo: memo.trim(),
        paidBy: payer,
        tripId,
        tripItem: tripId ? tripItemForCategory(categories.find((c) => c.id === category)?.name) : null,
      });
      onRecorded(expense, expenseTitle(expense, categories));
    } catch (err) {
      toast.error(errorMessage(err, '지출을 기록하지 못했어요'));
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      dismissible={!saving}
      title="지출로 기록할게요"
      actions={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            취소
          </Button>
          <Button type="submit" form={formId} loading={saving} icon="check">
            기록하기
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.sheetForm} onSubmit={submit} noValidate>
        <div className={styles.sheetSummary}>
          <span>
            <Badge tone={source === 'event' ? 'info' : 'brand'} size="sm">
              {SOURCE_LABEL[source]}
            </Badge>
            {tripName ? (
              <Badge tone="neutral" size="sm" dot={false}>
                {tripName}
              </Badge>
            ) : null}
          </span>
          <strong>{formatWon(amount)}</strong>
        </div>
        <SpenderField value={spender} onChange={(key) => changeSpender(key)} disabled={saving} />
        <Field label="날짜" error={dateError} required>
          <DateInput value={date} onChange={setDate} />
        </Field>
        <fieldset className={styles.sheetFieldset}>
          <legend className="label">
            카테고리 <span className="opt-text">(선택)</span>
          </legend>
          <CategoryPicker value={category || null} onChange={(id) => changeCategory(id ?? '')} accountId={accountId || null} disabled={saving} />
        </fieldset>
        <Field label="내용" optional>
          <TextInput value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="예: 운동화" maxLength={100} enterKeyHint="done" />
        </Field>
        <RecordAccountField
          value={rc.choice}
          onChange={(c) => {
            rc.pick(c);
            setAccountError(null);
          }}
          accounts={rc.accounts}
          lockedToEvent={paidBy !== null}
          hint={rc.hint}
          error={accountError ?? undefined}
          disabled={saving}
        />
        <ClaimFields
          accountId={accountId}
          amount={amount}
          paidBy={paidBy}
          onChange={(v) => {
            setPaidBy(v);
            setPayerError(undefined);
            if (v === null) setAccountError(null);
          }}
          disabled={saving}
          error={payerError}
        />
      </form>
    </Dialog>
  );
}
