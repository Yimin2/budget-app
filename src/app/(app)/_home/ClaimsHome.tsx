'use client';

import { useId, useMemo, useState } from 'react';
import { formatShortDate, formatWon, groupByPerson, isClaimSettled, lastBankUpload, type PendingClaim } from '@/domain';
import type { Expense, LedgerData } from '@/domain/types';
import { useLedger } from '@/state';
import { Button, Card, EmptyState, Money, useToast } from '@/ui';
import { useSettleActions } from '../_components/SettlementCard';
import { ExpenseDialog } from '../history/_expenses/ExpenseDialog';
import { BankFilePickLink } from '../history/_import/BankFilePickLink';
import styles from './claimsHome.module.css';
import { MeChooser } from './MeChooser';

/** 받은 청구는 최근 몇 건까지 보여 줄지 */
const DONE_LIMIT = 30;

/** 청구가 무엇에 쓴 돈인지: 여행 · 일정 이름, 없으면 카테고리 */
function claimTag(data: LedgerData, e: Expense): string {
  if (e.tripId) {
    const t = data.trips.find((x) => x.id === e.tripId);
    if (t) return `여행 · ${t.name}`;
  }
  if (e.eventId) {
    const ev = data.events.find((x) => x.id === e.eventId);
    if (ev) return ev.name;
  }
  return data.categories.find((c) => c.id === e.categoryId)?.name ?? '';
}

/**
 * 홈 '/' = 이벤트 청구 (PLAN 0장, 2026-12-12). 앱의 중심이에요.
 * 돌려받을 돈(사람별) → [엑셀 올리기] · [+ 청구 기록] → 청구할 것 목록(줄마다 [받았어요]) → 받은 청구(접힘, [취소]).
 * 이벤트통장 잔액은 앱이 계산하지 않아요. 받았는지는 우리가 보고 체크해요
 */
export function ClaimsHome() {
  const ledger = useLedger();
  const toast = useToast();
  const titleId = useId();
  const data = ledger.data!;
  const { busy, run } = useSettleActions();
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);

  const pending = useMemo(
    () => [...(ledger.claims?.pending ?? [])].sort((a, b) => (a.expense.date < b.expense.date ? 1 : a.expense.date > b.expense.date ? -1 : 0)),
    [ledger.claims],
  );
  const people = useMemo(() => groupByPerson(pending).sort((a, b) => b.amount - a.amount), [pending]);
  const total = pending.reduce((s, c) => s + c.amount, 0);
  const done = useMemo(
    () =>
      data.expenses
        .filter((e) => !e.deleted && !!e.paidBy && isClaimSettled(data, e.id))
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    [data],
  );
  const upload = lastBankUpload(data, ledger.mySpenderKey) ?? lastBankUpload(data);

  const receive = (c: PendingClaim) =>
    run(
      c.expense.id,
      () => ledger.settleClaims([c.expense.id], ledger.today),
      () => ledger.unsettleClaims([c.expense.id]),
      `${c.payer} ${formatWon(c.amount)} 받았어요`,
    );
  const unreceive = async (e: Expense) => {
    try {
      await ledger.unsettleClaims([e.id]);
      toast.show('받지 않은 것으로 돌렸어요');
    } catch {
      toast.error('바꾸지 못했어요. 잠시 뒤 다시 해 주세요');
    }
  };

  return (
    <div className={styles.page}>
      {/* 누가 나인지 모르면 먼저 골라요 (청구의 낸 사람 = 나) */}
      {ledger.meChoices.length > 0 ? <MeChooser names={ledger.meChoices} /> : null}
      <Card as="section" aria-labelledby={titleId} title={<span id={titleId}>돌려받을 돈</span>} aside={<Money amount={total} />}>
        {people.length > 0 ? (
          <ul className={styles.people} aria-label="사람마다 돌려받을 돈">
            {people.map((g) => (
              <li key={g.name}>
                <span>{g.name}</span>
                <span className={styles.amount}>{formatWon(g.amount)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.muted}>돌려받을 청구가 없어요</p>
        )}
        <div className={styles.actions}>
          <Button icon="plus" onClick={() => setAdding(true)}>
            청구 기록
          </Button>
          <BankFilePickLink className={styles.uploadBtn}>엑셀 올리기</BankFilePickLink>
        </div>
        <p className={styles.muted} data-testid="claims-upload-line">
          {upload
            ? `뱅크샐러드 ${upload.to ? `${formatShortDate(upload.to)}까지 · ` : ''}${formatShortDate(upload.at)}에 올렸어요. 메모에 #청구 를 남긴 줄이 청구로 들어와요`
            : '뱅크샐러드 지출 메모에 #청구 를 남기고 엑셀을 올리면 청구로 들어와요'}
        </p>
      </Card>

      <section className={styles.list} aria-label="청구할 것">
        <h2 className={styles.head}>
          청구할 것 <span className={styles.count}>{pending.length}건</span>
        </h2>
        {pending.length === 0 ? (
          <EmptyState icon="check" title="청구할 것이 없어요" description="개인 돈으로 낸 이벤트 비용을 기록하면 여기에 모여요" />
        ) : (
          <ul className={styles.rows}>
            {pending.map((c) => (
              <li key={c.expense.id} className={styles.row} data-testid="claim-row">
                <div className={styles.main}>
                  <span className={styles.memo}>{c.expense.memo || '(내용 없음)'}</span>
                  <span className={styles.meta}>
                    {formatShortDate(c.expense.date)} · {c.payer}
                    {claimTag(data, c.expense) ? ` · ${claimTag(data, c.expense)}` : ''}
                  </span>
                </div>
                <span className={styles.amount}>{formatWon(c.amount)}</span>
                <Button
                  variant="outline"
                  icon="check"
                  loading={busy === c.expense.id}
                  disabled={!!busy && busy !== c.expense.id}
                  onClick={() => void receive(c)}
                  aria-label={`${c.expense.memo || '청구'} ${formatWon(c.amount)} 받았어요`}
                >
                  받았어요
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 ? (
        <section className={styles.list} aria-label="받은 청구">
          <button type="button" className={styles.toggle} aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>
            받은 청구 {done.length}건 {showDone ? '접기' : '보기'}
          </button>
          {showDone ? (
            <ul className={styles.rows}>
              {done.slice(0, DONE_LIMIT).map((e) => (
                <li key={e.id} className={styles.row} data-testid="claim-done-row">
                  <div className={styles.main}>
                    <span className={styles.memo}>{e.memo || '(내용 없음)'}</span>
                    <span className={styles.meta}>
                      {formatShortDate(e.date)} · {e.paidBy}
                      {claimTag(data, e) ? ` · ${claimTag(data, e)}` : ''}
                    </span>
                  </div>
                  <span className={styles.amountDone}>{formatWon(e.amount)}</span>
                  <Button variant="ghost" onClick={() => void unreceive(e)} aria-label={`${e.memo || '청구'} 받은 것 취소`}>
                    취소
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {adding ? <ExpenseDialog onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
