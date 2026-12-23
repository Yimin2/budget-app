'use client';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CLAIM_ACCOUNT_ERROR, TRIP_ITEMS, TRIP_ITEM_ICONS, TRIP_ITEM_LABELS, canClaimOnAccount, formatDateKo, recordChoiceOf, formatShortDate, formatWon,
  claimInstallments, claimPartBase, claimPartText, claimParts, claimSplitError, isAutoFixedRecord, isClaimSettled, monthOf, newId, type ClaimSplit, knownSubcategories, linkableTrips, tripItemForCategory, tripPeriodText,
} from '@/domain';
import type { Category, Expense, Id, ISODate, TripItem } from '@/domain/types';
import { useLedger, useSession } from '@/state';
import {
  Badge, Banner, Button, Chip, ChipGroup, DateInput, Dialog, Field, Icon, isIconName, MoneyInput, Select, TextInput, useToast, focusFirstInvalid,
} from '@/ui';
import { ClaimPlanFields } from '../../_components/ClaimPlanFields';
import { ClaimFields, claimToastSuffix } from '../../_components/ClaimFields';
import { CategoryPicker } from '../../_components/CategoryPicker';
import { spenderKeyForAccount } from '@/domain';
import { accountForCategory, errorText, expenseTitle, isISODate, linkableEvents } from './selectors';
import styles from './expenses.module.css';
import { recordChoices } from '../../_components/RecordAccountField';
import { useRecordChoice } from '../../_components/useRecordChoice';

export interface ExpenseDialogProps {
  /** 고칠 지출. 없으면 새로 기록해요 */
  expense?: Expense | null;
  /** 새로 기록할 때 미리 채울 값 */
  initial?: { date?: ISODate; accountId?: Id | null; categoryId?: Id | null; tripId?: Id | null; tripItem?: TripItem | null };
  onClose: () => void;
  /** 기록 · 고치기 · 지우기가 끝나면 (창은 스스로 닫혀요) */
  onDone?: (expense: Expense, action: 'added' | 'updated' | 'deleted') => void;
  /** 닫을 때 연 행이 사라졌으면(지움) 포커스할 곳 */
  returnFocus?: () => HTMLElement | null | undefined;
}

type Errors = Partial<Record<'amount' | 'date' | 'account' | 'payer' | 'split', string>>;

/** 카테고리 아이콘 이름 (모르는 이름이면 dots) */
export function categoryIcon(category: Pick<Category, 'icon'> | null | undefined) {
  return category && isIconName(category.icon) ? category.icon : 'dots';
}

/**
 * 이벤트 청구 기록 · 지출 고치기 창.
 * 일상 지출의 원본은 뱅크샐러드라 앱에서 새로 적는 건 **개인 돈으로 낸 이벤트 청구**뿐이에요 (PLAN 0장, 뱅크샐러드를 안 쓰는 사람용):
 * 금액 · 카테고리 · 날짜 · 내용 · 누가 냈나요(기본 나) · 일정 · 여행. 통장은 이벤트통장으로 잠가요. '개인 돈으로 냈어요'를 끄면 이벤트통장 지출로 적어요.
 * 고칠 때는 전체 칸을 그대로 보여 주고, 아래에 지우기가 있고, 같은 창 안에서 한 번 더 확인해요.
 * 열 때마다 새로 그려서 값이 초기화되도록 {open ? <ExpenseDialog/> : null} 로 쓰세요.
 */
export function ExpenseDialog({ expense, initial, onClose, onDone, returnFocus }: ExpenseDialogProps) {
  const ledger = useLedger();
  const session = useSession();
  const toast = useToast();
  const uid = useId().replace(/:/g, '');
  const formId = `expense-${uid}`;
  const data = ledger.data;
  const editing = !!expense;
  // 누가 썼나요? (PLAN 4-14): 새 기록은 나, 고치는 지출은 그 통장 주인 → 기록한 사람
  const defaultSpender = expense
    ? (spenderKeyForAccount(ledger.spenders, expense.accountId) ??
      ledger.spenders.find((s) => s.email && s.email.toLowerCase() === expense.author.toLowerCase())?.key ??
      ledger.mySpenderKey ??
      null)
    : (spenderKeyForAccount(ledger.spenders, initial?.accountId) ?? ledger.mySpenderKey ?? null);
  const spender = defaultSpender;
  const spenderLiving = (key: string | null) =>
    (key ? ledger.spenders.find((s) => s.key === key)?.livingAccountId : null) ??
    ledger.myLivingAccountId ??
    ledger.living?.livingAccountId ??
    null;
  const livingId = spenderLiving(spender);

  // 지운 · 숨긴 카테고리 · 통장이라도 지금 지출이 쓰고 있으면 이름을 찾을 수 있게 둬요 (칩은 CategoryPicker 가 숨긴 것을 빼요)
  const categories = useMemo(() => {
    const list = [...ledger.activeCategories];
    const cur = expense?.categoryId ? data?.categories.find((c) => c.id === expense.categoryId) : undefined;
    if (cur && !list.some((c) => c.id === cur.id)) list.push(cur);
    return list;
  }, [ledger.activeCategories, data, expense]);
  const events = useMemo(() => (data ? linkableEvents(data, expense?.eventId ?? null) : []), [data, expense]);
  const trips = useMemo(
    () => (data ? linkableTrips(data, ledger.today, expense?.tripId ?? initial?.tripId ?? null) : []),
    [data, ledger.today, expense, initial?.tripId],
  );

  // 새 기록은 이벤트 청구 (PLAN 0장): 낸 사람은 나부터
  const meName = session.user ? ledger.displayName(session.user.email) : '';
  const payerPeople = ledger.claimPayers ?? [];
  const defaultPayer = payerPeople.includes(meName) ? meName : (payerPeople[0] ?? meName);

  const startCategory = expense ? expense.categoryId : (initial?.categoryId ?? null);
  const [amount, setAmount] = useState<number | null>(expense?.amount ?? null);
  const [date, setDate] = useState<string>(expense?.date ?? initial?.date ?? ledger.today);
  const [categoryId, setCategoryId] = useState<Id | null>(startCategory);
  /** 통장 고르기(AccountPicker)로 고른 통장 — 고칠 때 · [생활비 · 용돈 · 이벤트]로 못 고르는 통장일 때 */
  const [pickedAccountId, setAccountId] = useState<string>(
    () =>
      expense?.accountId ??
      initial?.accountId ??
      accountForCategory(categories.find((c) => c.id === startCategory), ledger.activeAccounts, livingId) ??
      '',
  );
  const [accountTouched] = useState(editing || !!initial?.accountId);
  const formRef = useRef<HTMLFormElement>(null);
  const [memo, setMemo] = useState(expense?.memo ?? '');
  const [subcategory, setSubcategory] = useState(expense?.subcategory ?? '');
  const [eventId, setEventId] = useState<string>(expense?.eventId ?? '');
  const [markDone, setMarkDone] = useState(true);
  const [tripId, setTripId] = useState<string>(expense?.tripId ?? initial?.tripId ?? '');
  const [tripItem, setTripItem] = useState<TripItem | null>(
    expense ? (expense.tripItem ?? null) : (initial?.tripItem ?? (initial?.tripId ? tripItemForCategory(categories.find((c) => c.id === startCategory)?.name) : null)),
  );
  const [tripItemTouched, setTripItemTouched] = useState(editing || !!initial?.tripItem);
  const [excluded, setExcluded] = useState<boolean>(expense?.excluded === true);
  const [paidBy, setPaidBy] = useState<string | null>(expense ? (expense.paidBy?.trim() ? expense.paidBy.trim() : null) : defaultPayer);
  /** 매달 나눠서 돌려주기 (null = 한 번에 전부) */
  const [split, setSplit] = useState<ClaimSplit | null>(null);
  const [fromReservoir, setFromReservoir] = useState(expense?.fromReservoir === true);
  /** 나눈 줄 id 의 바탕: 저장에 실패해 다시 눌러도 같은 줄이라 두 번 들어가지 않아요 */
  const [splitBase] = useState(() => newId());
  /** 일정 · 여행은 자주 안 써서 접어 둬요 (개인 돈은 늘 보여요). 고칠 때 · 여행에서 열었을 때는 펼쳐요 */
  const [moreOpen, setMoreOpen] = useState(editing || !!initial?.tripId);
  const claimSettled = !!expense && !!data && isClaimSettled(data, expense.id);
  // 새 기록은 [생활비 · 용돈 · 이벤트]로 골라요 (2026-12). 개인 돈으로 냈으면 이벤트로 잠가요
  const rc = useRecordChoice({
    spenderKey: spender,
    livingId,
    category: categories.find((c) => c.id === categoryId) ?? null,
    date,
    claim: !editing && paidBy !== null,
    trip: !!tripId,
    startAccountId: initial?.accountId ?? null,
    rememberedAccountId: null,
  });
  const choicePath =
    !editing && recordChoices(rc.accounts, true).length > 0 && !(initial?.accountId && recordChoiceOf(rc.accounts, initial.accountId) === null);
  // 통장은 앱에서 고르지 않아요 (PLAN 0장): 새 기록은 이벤트통장, 고치는 지출은 그 통장 그대로.
  // 개인 돈으로 냈다고 바꾸면 청구할 수 있는 이벤트통장으로 옮겨요 (예전 청구는 그 통장 그대로)
  const eventAccountForRecord = ledger.accountByRole('event')?.id ?? null;
  const baseAccountId = choicePath ? (eventAccountForRecord ?? rc.accountId ?? '') : pickedAccountId;
  const moveToEvent =
    !!eventAccountForRecord &&
    !!data &&
    paidBy !== null &&
    !claimSettled &&
    !canClaimOnAccount(data, baseAccountId, expense?.paidBy?.trim() ? expense.accountId : null);
  const accountId = moveToEvent ? eventAccountForRecord! : baseAccountId;
  // 이미 돌려준 청구는 그대로. 청구할 수 없는 통장이면 저장하지 않고 통장을 다시 고르게 해요 (조용히 청구를 빼지 않게)
  const effectivePaidBy = claimSettled ? (expense?.paidBy ?? null) : paidBy !== null ? paidBy.trim() : null;
  const keepClaimAccount = expense?.paidBy?.trim() ? expense.accountId : null;
  const claimOnWrongAccount =
    !claimSettled && paidBy !== null && !!accountId && !!data && !canClaimOnAccount(data, accountId, keepClaimAccount);
  const hasReservoir = !!ledger.accountByRole('reservoir');
  const planOpen = effectivePaidBy !== null && !claimSettled;
  // 첫 달이 낸 달보다 앞이면(날짜를 바꿈) 낸 달부터
  const claimSplit: ClaimSplit | null =
    planOpen && split && isISODate(date) ? { ...split, firstMonth: split.firstMonth < monthOf(date) ? monthOf(date) : split.firstMonth } : null;
  const reservoirPay = planOpen && hasReservoir && fromReservoir;
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState<'save' | 'delete' | null>(null);
  const [step, setStep] = useState<'form' | 'confirm'>('form');

  // 지우기 확인으로 넘어가거나 돌아오면 포커스를 옮겨요 (같은 창이라 Dialog 가 옮겨 주지 않아요)
  const [stepChanged, setStepChanged] = useState(false);
  useEffect(() => {
    if (!stepChanged) return;
    document.getElementById(step === 'confirm' ? `${uid}-keep` : `${uid}-delete`)?.focus();
  }, [step, stepChanged, uid]);

  const selectedCategory = categories.find((c) => c.id === categoryId) ?? null;
  // 이 카테고리의 뱅크샐러드 소분류 (지금 값이 목록에 없으면 앞에 붙여요)
  const subOptions = useMemo(() => {
    const list = knownSubcategories(data?.expenses ?? [], categoryId);
    return subcategory && !list.includes(subcategory) ? [subcategory, ...list] : list;
  }, [data, categoryId, subcategory]);

  function pickCategory(id: Id | null) {
    if (id !== categoryId) setSubcategory('');
    setCategoryId(id);
    if (tripId && !tripItemTouched) setTripItem(tripItemForCategory(categories.find((c) => c.id === id)?.name));
    if (accountTouched) return;
    const next = accountForCategory(categories.find((c) => c.id === id), ledger.activeAccounts, livingId);
    if (next) setAccountId(next);
  }

  /** 일정과 여행은 하나만 연결해요 (둘 다 연결하면 예측에서 두 번 빠져요) */
  function pickEvent(id: string) {
    setEventId(id);
    if (id) setTripId('');
    const ev = events.find((e) => e.id === id);
    if (!ev || editing) return;
    if (amount === null) setAmount(ev.amount);
    if (!memo.trim()) setMemo(ev.name);
    if (categoryId === null && ev.categoryId) setCategoryId(ev.categoryId);
    if (!accountTouched && ev.accountId && ledger.activeAccounts.some((a) => a.id === ev.accountId)) setAccountId(ev.accountId);
    const evChoice = recordChoiceOf(rc.accounts, ev.accountId);
    if (choicePath && !rc.touched && evChoice) rc.pick(evChoice);
  }

  /** 여행을 고르면 (새 기록이고 통장을 직접 고르지 않았으면) 이벤트통장으로, 항목은 카테고리로 짐작해요 */
  function pickTrip(id: string) {
    setTripId(id);
    if (!id) return;
    setEventId('');
    if (!tripItemTouched) setTripItem(tripItemForCategory(selectedCategory?.name));
    const eventAccount = ledger.accountByRole('event');
    if (!editing && !accountTouched && eventAccount) setAccountId(eventAccount.id);
  }

  function validate(): boolean {
    const next: Errors = {};
    if (amount === null || amount <= 0) next.amount = '금액을 입력해 주세요';
    if (!isISODate(date)) next.date = '날짜를 골라 주세요';
    if (!accountId) next.account = choicePath ? '어느 돈으로 썼는지 골라 주세요' : '어느 통장에서 나갔는지 골라 주세요';
    else if (claimOnWrongAccount) next.account = CLAIM_ACCOUNT_ERROR;
    if (effectivePaidBy !== null && !effectivePaidBy) next.payer = '누가 냈는지 골라 주세요';
    if (claimSplit && amount) {
      const e = claimSplitError(amount, claimSplit);
      if (e) next.split = e;
    }
    setErrors(next);
    if (Object.keys(next).length > 0) focusFirstInvalid();
    return Object.keys(next).length === 0;
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving || !validate()) return;
    const value = amount!;
    setSaving('save');
    try {
      if (expense) {
        const next: Expense = {
          ...expense,
          amount: value,
          date,
          categoryId,
          accountId,
          memo: memo.trim(),
          eventId: tripId ? null : eventId || null,
          paidBy: effectivePaidBy,
          tripId: tripId || null,
          tripItem: tripId ? tripItem : null,
          excluded: excluded ? true : undefined,
          subcategory: subcategory.trim() || undefined,
          fromReservoir: (claimSettled ? expense.fromReservoir : reservoirPay) || undefined,
        };
        if (claimSplit) {
          const before = await ledger.splitClaim(next, claimSplit);
          toast.success(`${memo.trim() || '청구'}를 ${claimSplit.months}개월로 나눴어요`, {
            action: {
              label: '되돌리기',
              onClick: () => {
                ledger.restoreRows(before).then(
                  () => toast.show('나누기 전으로 되돌렸어요'),
                  (err: unknown) => toast.error(errorText(err, '되돌리지 못했어요')),
                );
              },
            },
          });
          onDone?.(next, 'updated');
          onClose();
          return;
        }
        await ledger.updateExpense(next);
        toast.success('지출을 고쳤어요');
        onDone?.(next, 'updated');
        onClose();
        return;
      }
      const input = {
        date,
        amount: value,
        accountId,
        categoryId,
        memo: memo.trim(),
        eventId: tripId ? null : eventId || null,
        paidBy: effectivePaidBy,
        tripId: tripId || null,
        tripItem: tripId ? tripItem : null,
        ...(excluded ? { excluded: true } : {}),
        ...(subcategory.trim() ? { subcategory: subcategory.trim() } : {}),
        ...(reservoirPay ? { fromReservoir: true } : {}),
      };
      const rows = claimSplit
        ? await ledger.addExpenses(claimParts({ id: splitBase, date, amount: value }, claimSplit).map((p) => ({ ...input, ...p })))
        : [await ledger.addExpense(input)];
      const created = rows[0]!;
      let completed = false;
      if (eventId && !tripId && markDone) {
        try {
          await ledger.completeEvent(eventId, 0, date);
          completed = true;
        } catch (err) {
          toast.error(errorText(err, '일정을 완료로 바꾸지 못했어요'));
        }
      }
      const label = `${expenseTitle(created, selectedCategory)} ${formatWon(value)}`;
      const claimNote = claimSplit ? ` · 매달 나눠서 ${claimSplit.months}번 돌려줘요` : claimToastSuffix(created);
      if (completed) {
        toast.success(`${label} 기록하고 일정을 완료했어요${claimNote}`);
      } else {
        toast.success(`${label} 기록했어요${claimNote}`, {
          action: {
            label: '되돌리기',
            onClick: () => {
              ledger.deleteExpenses(rows.map((r) => r.id)).then(
                () => toast.show('기록을 되돌렸어요'),
                (err: unknown) => toast.error(errorText(err, '되돌리지 못했어요')),
              );
            },
          },
        });
      }
      onDone?.(created, 'added');
      onClose();
    } catch (err) {
      toast.error(errorText(err, expense ? '지출을 고치지 못했어요' : '지출을 기록하지 못했어요'));
      setSaving(null);
    }
  }

  /** 나눠서 주는 청구를 지우면 아직 안 준 몫을 모두 지워요 (한 달치만 지우면 다음 달 몫이 계속 나와요). 이미 준 것은 남아요 */
  const plan = ledger.data && expense?.installmentNo && !claimSettled ? claimInstallments(ledger.data).find((x) => x.baseId === claimPartBase(expense.id)) : undefined;

  async function remove() {
    if (!expense || saving) return;
    setSaving('delete');
    try {
      const gone = plan?.left ?? [];
      if (gone.length > 0) await ledger.deleteExpenses(gone.map((e) => e.id));
      else await ledger.deleteExpense(expense.id);
      toast.success('지출을 지웠어요', {
        action: {
          label: '되돌리기',
          onClick: () => {
            (gone.length > 0 ? ledger.restoreRows({ expenses: gone, transfers: [] }) : ledger.updateExpense({ ...expense, deleted: false })).then(
              () => toast.show('지출을 되살렸어요'),
              (err: unknown) => toast.error(errorText(err, '되돌리지 못했어요')),
            );
          },
        },
      });
      onDone?.(expense, 'deleted');
      onClose();
    } catch (err) {
      toast.error(errorText(err, '지출을 지우지 못했어요'));
      setSaving(null);
    }
  }

  function goStep(next: 'form' | 'confirm') {
    setStep(next);
    setStepChanged(true);
  }

  const close = () => {
    if (!saving) onClose();
  };

  if (step === 'confirm' && expense) {
    const cat = categories.find((c) => c.id === expense.categoryId);
    return (
      <Dialog
        open
        onClose={close}
        dismissible={!saving}
        showClose={false}
        returnFocus={returnFocus}
        title="이 지출을 지울까요?"
        description={`${expenseTitle(expense, cat)} ${formatWon(expense.amount)} · ${formatDateKo(expense.date)}`}
        actions={
          <>
            <Button id={`${uid}-keep`} variant="outline" onClick={() => goStep('form')} disabled={saving === 'delete'}>
              취소
            </Button>
            <Button variant="danger" icon="trash" onClick={() => void remove()} loading={saving === 'delete'}>
              지우기
            </Button>
          </>
        }
      >
        {plan ? (
          <p className={styles.note}>
            매달 나눠서 주는 청구예요. 아직 안 준 {plan.left.length}번 {formatWon(plan.leftTotal)}을 모두 지워요. 이미 준 것은 그대로 남아요.
          </p>
        ) : isAutoFixedRecord(expense) ? (
          <p className={styles.note}>매달 자동으로 기록된 고정 지출이에요. 지워도 다음 달 기록은 그대로 생겨요.</p>
        ) : (
          <p className={styles.note}>지운 기록은 잔액과 생활비 계산에서 빠져요.</p>
        )}
      </Dialog>
    );
  }

  const linkedEvent = events.find((e) => e.id === eventId) ?? null;
  // 예외 표시는 이벤트통장 지출에만 뜻이 있어요 (이미 켜 둔 지출은 어느 통장이든 끌 수 있게 보여 줘요)
  const eventAccountId = ledger.accountByRole('event')?.id ?? null;
  const showExcluded = !expense?.fixedExpenseId && ((!!eventAccountId && accountId === eventAccountId) || excluded);
  const showEventField = events.length > 0;
  const moreLabels = [showEventField ? '일정' : null, trips.length > 0 ? '여행' : null].filter(
    (x): x is string => x !== null,
  );

  const amountField = (
    <Field label="금액" error={errors.amount} required>
      <MoneyInput
        size="lg"
        value={amount}
        onChange={(v) => {
          setAmount(v);
          if (errors.amount) setErrors((x) => ({ ...x, amount: undefined }));
        }}
        data-autofocus=""
      />
    </Field>
  );
  const claimField = !expense?.fixedExpenseId ? (
    <ClaimFields
      hint={claimSplit || reservoirPay ? `${claimSplit ? '매달 나눠서' : '이번 정산 때'} ${reservoirPay ? '저수지에서 빌려' : '이벤트통장에서'} 돌려받아요` : undefined}
      accountId={accountId}
      amount={amount}
      paidBy={claimSettled ? (expense?.paidBy ?? null) : paidBy}
      onChange={(v) => {
        setPaidBy(v);
        // 개인 돈으로 냈어요 = 이벤트통장 지출 (2026-12). 통장 고르기로 고치는 중이면 이벤트통장으로 바꿔요 (예전 청구는 그 통장 그대로)
        const eventAccount = ledger.accountByRole('event');
        if (v !== null && !choicePath && eventAccount && data && !canClaimOnAccount(data, pickedAccountId, keepClaimAccount)) {
          setAccountId(eventAccount.id);
        }
        if (errors.payer || errors.account) setErrors((x) => ({ ...x, payer: undefined, account: undefined }));
      }}
      expense={expense}
      settled={claimSettled}
      disabled={!!saving}
      error={errors.payer}
    />
  ) : null;
  const planField = planOpen ? (
    <ClaimPlanFields
      amount={amount}
      date={isISODate(date) ? date : ledger.today}
      today={ledger.today}
      split={claimSplit}
      onSplit={(v) => {
        setSplit(v);
        if (errors.split) setErrors((x) => ({ ...x, split: undefined }));
      }}
      fromReservoir={reservoirPay}
      onFromReservoir={setFromReservoir}
      hasReservoir={hasReservoir}
      partText={expense ? claimPartText(expense) : ''}
      disabled={!!saving}
      error={errors.split}
    />
  ) : null;
  const tripFields = (
    <>
      {trips.length > 0 ? (
        <Field
          label="여행"
          optional
          hint={
            eventId && !tripId
              ? '여행을 고르면 일정 연결이 풀려요.'
              : editing || tripId
                ? undefined
                : '여행에 쓴 돈이면 골라 주세요. 날짜가 달라도 여행 예산에 함께 잡혀요.'
          }
        >
          <Select
            value={tripId}
            onChange={pickTrip}
            options={[
              { value: '', label: '여행 아님' },
              ...trips.map((t) => ({
                value: t.id,
                label: `${t.name} · ${tripPeriodText(t)}${t.deleted ? ' (지운 여행)' : ''}`,
              })),
            ]}
          />
        </Field>
      ) : null}

      {tripId ? (
        <fieldset className={styles.fieldset}>
          <legend className="label">
            여행 항목 <span className="opt-text">(선택)</span>
          </legend>
          <ChipGroup label="여행 항목">
            {TRIP_ITEMS.map((item) => (
              <Chip
                key={item}
                icon={isIconName(TRIP_ITEM_ICONS[item]) ? TRIP_ITEM_ICONS[item] : 'dots'}
                selected={tripItem === item}
                onClick={() => {
                  setTripItem(tripItem === item ? null : item);
                  setTripItemTouched(true);
                }}
              >
                {TRIP_ITEM_LABELS[item]}
              </Chip>
            ))}
          </ChipGroup>
        </fieldset>
      ) : null}
    </>
  );
  const detailFields = (
    <>
      <Field label="날짜" error={errors.date} required>
        <DateInput
          value={date}
          onChange={(v) => {
            setDate(v);
            if (errors.date) setErrors((x) => ({ ...x, date: undefined }));
          }}
        />
      </Field>

      <Field label="내용" optional>
        <TextInput value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="예: 점심, 운동화" maxLength={100} enterKeyHint="done" />
      </Field>

      {editing ? claimField : null}
      {editing ? planField : null}

      {moreOpen || moreLabels.length === 0 ? (
        <>

        {showEventField ? (
          <Field
            label="이벤트 일정 연결"
            optional
            hint={
              tripId
                ? '여행에 묶은 지출은 여행 예산으로 세요. 일정을 고르면 여행 연결이 풀려요.'
                : editing
                  ? undefined
                  : '예정된 일정에 쓴 돈이면 골라 주세요. 금액과 내용을 채워 드려요.'
            }
          >
            <Select
              value={tripId ? '' : eventId}
              onChange={pickEvent}
              options={[
                { value: '', label: '연결하지 않기' },
                ...events.map((ev) => ({
                  value: ev.id,
                  label: `${formatShortDate(ev.date)} ${ev.name} · ${formatWon(ev.amount)}${ev.status === 'planned' ? '' : ' (완료)'}`,
                })),
              ]}
            />
          </Field>
        ) : null}

        {tripFields}
        </>
      ) : (
        <Button variant="secondary" icon="plus" className={styles.moreButton} onClick={() => setMoreOpen(true)} aria-expanded={false}>
          {moreLabels.join(' · ')} <span className="opt-text">(선택)</span>
        </Button>
      )}

      {showExcluded ? (
        <label className={styles.check}>
          <input type="checkbox" checked={excluded} onChange={(e) => setExcluded(e.target.checked)} disabled={!!saving} />
          <span>
            <strong>예외 (평소 지출 아님)</strong>
            <span className={styles.checkHint}>
              한 번뿐인 큰 지출이면 켜 주세요. 이벤트 예측의 ‘평소 쓰는 돈’에서 빠져요
            </span>
          </span>
        </label>
      ) : null}

      {!editing && !tripId && linkedEvent && linkedEvent.status === 'planned' ? (
        <label className={styles.check}>
          <input type="checkbox" checked={markDone} onChange={(e) => setMarkDone(e.target.checked)} />
          <span>
            <strong>&lsquo;{linkedEvent.name}&rsquo; 일정을 완료로 바꿔요</strong>
            <span className={styles.checkHint}>
              {linkedEvent.repeat === 'none' ? '이벤트 예정 목록에서 빠져요' : '다음 회차 일정이 새로 생겨요'}
            </span>
          </span>
        </label>
      ) : null}
    </>
  );

  return (
    <Dialog
      open
      wide
      className={styles.sheet}
      returnFocus={returnFocus}
      onClose={close}
      dismissible={!saving}
      title={editing ? '지출 고치기' : '이벤트 청구 기록'}
      description={editing ? undefined : '개인 돈으로 낸 이벤트 비용을 적어요. 일상 지출은 뱅크샐러드 엑셀로 들어와요'}
      actions={
        <>
          <Button variant="outline" onClick={close} disabled={!!saving}>
            취소
          </Button>
          <Button type="submit" form={formId} icon="check" loading={saving === 'save'} disabled={saving === 'delete'}>
            {editing ? '저장하기' : '기록하기'}
          </Button>
        </>
      }
    >
      <form ref={formRef} id={formId} className={styles.form} onSubmit={save} noValidate>
        {expense && isAutoFixedRecord(expense) ? (
          <Banner tone="info" title="매달 자동으로 기록된 고정 지출이에요">
            여기서 고쳐도 다음 달 기록은 설정의 금액으로 생겨요.
          </Banner>
        ) : null}

        {amountField}

        {editing ? null : claimField}
        {editing ? null : planField}

        {/* 새 청구 기록에는 카테고리 칸이 없어요 (2026-12-13 — 카테고리는 엑셀이 정해요). 고칠 때 · 개인 돈이 아닌 지출에만 보여요 */}
        {editing || paidBy === null ? (
          <fieldset className={styles.fieldset}>
            <legend className="label">
              카테고리 <span className="opt-text">(선택)</span>
            </legend>
            <CategoryPicker
              value={categoryId}
              onChange={pickCategory}
              accountId={accountId || null}
              extra={expense?.categoryId ? (data?.categories.find((c) => c.id === expense.categoryId) ?? null) : null}
              disabled={!!saving}
            />
          </fieldset>
        ) : null}

        {(editing || paidBy === null) && subOptions.length > 0 ? (
          <Field label="소분류" optional hint="뱅크샐러드 소분류예요. 엑셀에서 들어온 소분류 중에서 골라요.">
            <Select
              value={subcategory}
              onChange={setSubcategory}
              options={[{ value: '', label: '없음' }, ...subOptions.map((n) => ({ value: n, label: n }))]}
              disabled={!!saving}
            />
          </Field>
        ) : null}

        {detailFields}

        {editing ? (
          <div className={styles.dangerRow}>
            <span className={styles.meta}>
              {expense && isAutoFixedRecord(expense) ? (
                <Badge size="sm" dot={false}>
                  자동
                </Badge>
              ) : null}
              <span>
                {expense ? `${ledger.displayName(expense.author)}님이 기록했어요` : null}
              </span>
            </span>
            <Button
              id={`${uid}-delete`}
              variant="ghost"
              icon="trash"
              className={styles.dangerBtn}
              onClick={() => goStep('confirm')}
              disabled={!!saving}
            >
              지우기
            </Button>
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}

/** 지출 줄 왼쪽 카테고리 아이콘 (화면 읽기에서는 숨김) */
export function CategoryIcon({ category, className }: { category: Category | null | undefined; className?: string }) {
  return (
    <span className={className} aria-hidden>
      <Icon name={categoryIcon(category)} size={20} />
    </span>
  );
}
