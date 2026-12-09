'use client';

import { useId, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_JPY_RATE, canClaimOnAccount, formatDateKo, formatWon, formatYen, linkableTrips, newId, parseJpyRate, parsePastedExpenses,
  pasteMemo, pasteTotals, pasteWon, suggestPasteCategory, tripItemForCategory,
  findCategoryByName, TRAVEL_CATEGORY_NAMES,
} from '@/domain';
import type { Id, ISODate, PasteCurrency, PasteProblem } from '@/domain';
import { PASTE_JPY_RATE_KEY, PASTE_PAYER_KEY, useSession } from '@/state';
import { Button, DateInput, Field, Icon, MoneyInput, Select, TextInput, Textarea, cx, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components';
import styles from './paste.module.css';

/** 미리보기 한 줄 (고칠 수 있어요). id 는 정리할 때 정해 두고 저장에 그대로 써요 — 다시 눌러도 두 번 들어가지 않게 */
export interface PasteRow {
  id: Id;
  date: ISODate;
  memo: string;
  /** 적힌 금액 (그 통화 단위). 비우면 null */
  amount: number | null;
  currency: PasteCurrency;
  categoryId: string;
}

function readStored(key: string): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 사생활 보호 모드 등: 이번 화면에서만 기억해요
  }
}

export interface PasteExpensesPanelProps {
  ledger: ReadyLedger;
  /** 처음 고른 여행 (여행 화면에서 열면 그 여행) */
  tripId: Id | null;
  onClose: () => void;
}

/**
 * 여러 건 붙여넣어 기록 (PLAN 4-11). 메모장에 적어 둔 지출을 붙여넣고 [표로 정리하기] → 같은 자리에서 미리보기 표를 고친 뒤
 * [N건 기록하기]로 한 번에 기록해요. 창을 띄우지 않고 카드 안에서 펼쳐요.
 * - 위: 낸 사람(개인 돈이면 청구 · 줄 돈) · 통장(기본 이벤트통장) · 여행 · 엔이 있으면 환율 칸(이 기기에 기억)
 * - 표: 날짜별 묶음(소계) 안에 줄마다 날짜 · 내용 · 금액(엔은 원으로 바꾼 금액도) · 카테고리(내용으로 짐작) · 빼기(x)
 * - 기록하면 'N건을 기록했어요 [되돌리기]' (되돌리면 그 묶음을 지워요)
 */
export function PasteExpensesPanel({ ledger, tripId: initialTripId, onClose }: PasteExpensesPanelProps) {
  const toast = useToast();
  const session = useSession();
  const uid = useId().replace(/:/g, '');
  const { data, today } = ledger;

  const payers = ledger.claimPayers;
  const [payer, setPayer] = useState<string>(() => {
    const saved = readStored(PASTE_PAYER_KEY);
    if (saved !== null && (saved === '' || payers.includes(saved))) return saved;
    const me = session.user ? ledger.displayName(session.user.email) : '';
    return payers.includes(me) ? me : (payers[0] ?? '');
  });
  const eventAccountId = ledger.accountByRole('event')?.id ?? '';
  const [accountId, setAccountId] = useState<string>(eventAccountId || (ledger.activeAccounts[0]?.id ?? ''));
  const trips = useMemo(() => linkableTrips(data, today, initialTripId), [data, today, initialTripId]);
  const [tripId, setTripId] = useState<string>(initialTripId ?? '');
  const trip = trips.find((t) => t.id === tripId) ?? null;
  const [rateText, setRateText] = useState<string>(() => {
    const saved = readStored(PASTE_JPY_RATE_KEY);
    return saved !== null && parseJpyRate(saved) !== null ? saved : String(DEFAULT_JPY_RATE);
  });
  const rate = parseJpyRate(rateText);

  const [text, setText] = useState('');
  const [rows, setRows] = useState<PasteRow[] | null>(null);
  const [problems, setProblems] = useState<PasteProblem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const categories = ledger.pickableCategories;
  const travelCategoryId = findCategoryByName(categories, ...TRAVEL_CATEGORY_NAMES)?.id ?? null;
  const accounts = ledger.activeAccounts.filter((a) => (payer ? canClaimOnAccount(data, a.id) : true));

  function organize() {
    const r = parsePastedExpenses(text, { today, trip });
    setRows(
      r.items.map((it) => ({
        id: newId(),
        date: it.date,
        memo: it.memo,
        amount: it.amount,
        currency: it.currency,
        categoryId: suggestPasteCategory(it.memo, categories, travelCategoryId) ?? '',
      })),
    );
    setProblems(r.problems);
    setError(null);
  }

  const priced = (rows ?? []).map((r) => ({
    ...r,
    won: r.amount !== null && r.amount > 0 ? pasteWon({ amount: r.amount, currency: r.currency }, rate) : null,
  }));
  const totals = pasteTotals(priced.map((r) => ({ date: r.date, won: r.won, currency: r.currency })));
  const hasYen = priced.some((r) => r.currency === 'JPY');
  const invalid = priced.filter((r) => r.won === null || !r.memo.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)).length;

  const update = (id: Id, patch: Partial<PasteRow>) => setRows((list) => (list ? list.map((r) => (r.id === id ? { ...r, ...patch } : r)) : list));
  const remove = (id: Id) => setRows((list) => (list ? list.filter((r) => r.id !== id) : list));

  function changePayer(v: string) {
    setPayer(v);
    writeStored(PASTE_PAYER_KEY, v);
    // 개인 돈이면 청구할 수 있는 통장만: 지금 통장이 안 되면 이벤트통장으로
    if (v && accountId && !canClaimOnAccount(data, accountId)) setAccountId(eventAccountId);
  }

  function changeRate(v: string) {
    setRateText(v);
    if (parseJpyRate(v) !== null) writeStored(PASTE_JPY_RATE_KEY, v.trim());
  }

  async function save() {
    if (savingRef.current || !rows || rows.length === 0) return;
    if (!accountId) {
      setError('어느 통장에 기록할지 골라 주세요');
      return;
    }
    if (hasYen && rate === null) {
      setError('환율을 입력해 주세요');
      return;
    }
    if (invalid > 0) {
      setError(`내용 · 금액 · 날짜를 확인해 주세요 (${invalid}건)`);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    const inputs = priced.map((r) => {
      const cat = categories.find((c) => c.id === r.categoryId) ?? null;
      return {
        id: r.id,
        date: r.date,
        amount: r.won!,
        accountId,
        categoryId: cat?.id ?? null,
        memo: pasteMemo({ memo: r.memo.trim(), amount: r.amount!, currency: r.currency }),
        paidBy: payer || null,
        tripId: tripId || null,
        tripItem: tripId ? tripItemForCategory(cat?.name) : null,
      };
    });
    try {
      const saved = await ledger.addExpenses(inputs);
      const ids = saved.map((e) => e.id);
      toast.success(`${saved.length}건을 기록했어요`, {
        action: {
          label: '되돌리기',
          onClick: () => {
            ledger
              .deleteExpenses(ids)
              .then((n) => toast.show(`${n}건을 지웠어요`))
              .catch((e: unknown) => toast.error(e instanceof Error ? e.message : '되돌리지 못했어요'));
          },
        },
      });
      setRows(null);
      setText('');
      setProblems([]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '지출을 기록하지 못했어요');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const summary = `${totals.count}건 · 합계 ${formatWon(totals.total)}${totals.yenCount > 0 ? ` (엔 ${totals.yenCount}건 포함)` : ''}`;
  const payerOptions = [...payers.map((p) => ({ value: p, label: `${p} (개인 돈)` })), { value: '', label: '통장에서 바로 냈어요' }];
  const categoryOptions = [{ value: '', label: '카테고리 없음' }, ...categories.map((c) => ({ value: c.id, label: c.name }))];

  return (
    <div className={styles.panel} role="group" aria-labelledby={`${uid}-title`}>
      <div className={styles.head}>
        <h3 id={`${uid}-title`} className={styles.title}>
          여러 건 붙여넣기
        </h3>
        <Button variant="ghost" plain icon="x" onClick={onClose} aria-label="여러 건 붙여넣기 닫기">
          닫기
        </Button>
      </div>

      <div className={styles.shared}>
        <Field label="낸 사람" hint={payer ? `${payer}에게 정산일에 돌려줘요 (정산의 줄 돈)` : undefined}>
          <Select value={payer} onChange={changePayer} options={payerOptions} />
        </Field>
        <Field label="통장">
          <Select value={accountId} onChange={setAccountId} options={accounts.map((a) => ({ value: a.id, label: a.name }))} placeholder="통장 고르기" />
        </Field>
        <Field label="여행" optional>
          <Select
            value={tripId}
            onChange={setTripId}
            options={[{ value: '', label: '여행 없이' }, ...trips.map((t) => ({ value: t.id, label: t.name }))]}
          />
        </Field>
      </div>

      <Field label="붙여넣을 내용" hint="날짜 줄(11월 25일 수 · 26일 목 · 11/27) 아래에 '내용 금액'을 한 줄씩. 원 · 엔 · ¥ 를 읽어요">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={rows ? 4 : 8}
          placeholder={'11월 25일 수\n롯데리아 13900원\n팝콘 400엔'}
          className={styles.textarea}
        />
      </Field>
      <div className={styles.actions}>
        <Button variant={rows ? 'outline' : 'primary'} icon="list" onClick={organize} disabled={!text.trim()}>
          {rows ? '다시 정리하기' : '표로 정리하기'}
        </Button>
      </div>

      {problems.length > 0 ? (
        <div className={styles.problems} role="status">
          <p className={styles.problemsTitle}>
            <Icon name="alert-circle" size={16} />
            읽지 못한 줄 {problems.length}개 (기록하지 않아요)
          </p>
          <ul className={styles.problemList}>
            {problems.map((p) => (
              <li key={p.line}>
                <span className={styles.problemLine}>{p.line}번째 줄</span> ‘{p.text}’ — {p.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {rows ? (
        rows.length === 0 ? (
          <p className={styles.muted}>읽은 지출이 없어요. 날짜 줄과 &apos;내용 금액&apos; 줄을 확인해 주세요.</p>
        ) : (
          <section className={styles.preview} aria-label="미리보기">
            {hasYen ? (
              <div className={styles.rate}>
                <label htmlFor={`${uid}-rate`}>환율 1엔 =</label>
                <TextInput
                  id={`${uid}-rate`}
                  inputMode="decimal"
                  value={rateText}
                  onChange={(e) => changeRate(e.target.value)}
                  className={styles.rateInput}
                  aria-invalid={rate === null}
                  aria-label="환율 (1엔에 몇 원)"
                />
                <span>원</span>
                {rate === null ? <span className={styles.rateError}>환율을 입력해 주세요</span> : null}
              </div>
            ) : null}
            <p className={styles.summary} data-testid="paste-summary">
              {summary}
            </p>
            {totals.byDate.map((g) => (
              <div key={g.date} className={styles.group}>
                <p className={styles.groupHead}>
                  <span>{formatDateKo(g.date)}</span>
                  <span className={styles.groupSum}>
                    {g.count}건 · {formatWon(g.total)}
                  </span>
                </p>
                <ul className={styles.rows} aria-label={`${formatDateKo(g.date)} 지출`}>
                  {priced
                    .filter((r) => r.date === g.date)
                    .map((r) => (
                      <li key={r.id} className={styles.row}>
                        <DateInput
                          value={r.date}
                          onChange={(v) => update(r.id, { date: v })}
                          className={styles.cDate}
                          aria-label={`${r.memo} 날짜`}
                        />
                        <TextInput
                          value={r.memo}
                          onChange={(e) => update(r.id, { memo: e.target.value })}
                          className={styles.cMemo}
                          aria-label="내용"
                          aria-invalid={!r.memo.trim()}
                        />
                        <div className={styles.cAmount}>
                          <MoneyInput
                            value={r.amount}
                            onChange={(v) => update(r.id, { amount: v })}
                            unit={r.currency === 'JPY' ? '엔' : '원'}
                            aria-label={`${r.memo} 금액 (${r.currency === 'JPY' ? '엔' : '원'})`}
                          />
                          {r.currency === 'JPY' ? (
                            <span className={styles.won}>{r.won === null ? '환율 필요' : `= ${formatWon(r.won)}`}</span>
                          ) : null}
                        </div>
                        <Select
                          value={r.categoryId}
                          onChange={(v) => update(r.id, { categoryId: v })}
                          options={categoryOptions}
                          className={styles.cCat}
                          aria-label={`${r.memo} 카테고리`}
                        />
                        <Button
                          variant="ghost"
                          plain
                          iconOnly
                          icon="x"
                          className={styles.cRemove}
                          aria-label={`${r.memo} 빼기`}
                          onClick={() => remove(r.id)}
                        />
                      </li>
                    ))}
                </ul>
              </div>
            ))}
            {error ? (
              <p className={styles.error} role="alert">
                {error}
              </p>
            ) : null}
            <div className={cx(styles.actions, styles.saveBar)}>
              <span className={styles.saveNote}>
                {payer ? `${payer} 개인 돈 · ` : ''}
                {ledger.activeAccounts.find((a) => a.id === accountId)?.name ?? ''}
                {trip ? ` · ${trip.name}` : ''}
              </span>
              <Button icon="check" onClick={() => void save()} loading={saving} disabled={saving || totals.count === 0}>
                {totals.count}건 기록하기
              </Button>
            </div>
          </section>
        )
      ) : null}
    </div>
  );
}
