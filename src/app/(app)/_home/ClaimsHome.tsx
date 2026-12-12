'use client';

import { useId, useMemo, useState } from 'react';
import { formatShortDate, formatWon, groupByPerson, isClaimSettled, lastBankUpload, monthOf, type PendingClaim } from '@/domain';
import type { Expense, Id, LedgerData, YearMonth } from '@/domain/types';
import { useLedger } from '@/state';
import { Avatar, Button, Card, Chip, ChipGroup, EmptyState, Money, useToast } from '@/ui';
import { useSettleActions } from '../_components/SettlementCard';
import { CLAIM_PICK_CAP, pickFromBottom } from './claimPick';
import { ExpenseDialog } from '../history/_expenses/ExpenseDialog';
import { BankFilePickLink } from '../history/_import/BankFilePickLink';
import styles from './claimsHome.module.css';
import { MeChooser } from './MeChooser';

function monthText(m: YearMonth): string {
  return `${Number(m.slice(0, 4))}년 ${Number(m.slice(5, 7))}월`;
}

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
 * 돌려받을 돈(사람별) → [엑셀 올리기] · [+ 청구 기록] → 청구할 것(달별, 낸 사람 고르기, 줄마다 [받았어요] · 고르기) →
 * 여러 줄을 고르면 아래 막대에 '기쁜에게 ○원 · 민지에게 ○원' + [고른 N건 받았어요] → 받은 청구(접힘, [취소]).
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

  // 낸 사람 고르기 · 달별로 묶기 (최근 달부터)
  const [person, setPerson] = useState<string | null>(null);
  const payers = useMemo(() => [...new Set(pending.map((c) => c.payer))].sort(), [pending]);
  const visible = person ? pending.filter((c) => c.payer === person) : pending;
  const months = useMemo(() => {
    const out: { month: YearMonth; total: number; claims: PendingClaim[] }[] = [];
    for (const c of visible) {
      const m = monthOf(c.expense.date);
      let g = out.find((x) => x.month === m);
      if (!g) out.push((g = { month: m, total: 0, claims: [] }));
      g.total += c.amount;
      g.claims.push(c);
    }
    return out;
  }, [visible]);

  // 여러 줄을 골라 누구에게 얼마 줄지 보고 한 번에 받았어요
  const [picked, setPicked] = useState<Set<Id>>(() => new Set());
  const pickMany = (ids: Id[], on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      for (const id of ids) {
        if (on) n.add(id);
        else n.delete(id);
      }
      return n;
    });
  const chosen = pending.filter((c) => picked.has(c.expense.id));
  const chosenTotal = chosen.reduce((s, c) => s + c.amount, 0);
  /** 전체 · 달 고르기: 밑(오래된 것)부터 한 번에 70만원까지 */
  const pickBottomUp = (list: PendingClaim[], from: ReadonlySet<Id>, fromTotal: number) => {
    const next = pickFromBottom(list, from, fromTotal);
    if (next.size === from.size && list.some((c) => !from.has(c.expense.id))) {
      toast.show(`한 번에 ${formatWon(CLAIM_PICK_CAP)}까지만 골라요. 더 큰 건은 한 건씩 골라 주세요`);
    }
    setPicked(next);
  };
  const chosenPeople = groupByPerson(chosen).sort((a, b) => b.amount - a.amount);

  const receive = (list: PendingClaim[], key?: string) => {
    const ids = list.map((c) => c.expense.id);
    const people = groupByPerson(list).map((g) => `${g.name} ${formatWon(g.amount)}`).join(' · ');
    return run(
      key ?? ids[0]!,
      async () => {
        await ledger.settleClaims(ids, ledger.today);
        setPicked((s) => {
          const n = new Set(s);
          for (const id of ids) n.delete(id);
          return n;
        });
      },
      () => ledger.unsettleClaims(ids),
      list.length > 1 ? `${list.length}건 받았어요 (${people})` : `${people} 받았어요`,
    );
  };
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
      <Card as="section" aria-labelledby={titleId}>
        <h2 className={styles.heroLabel}>
          <span id={titleId}>돌려받을 돈</span> <span className={styles.count}>{pending.length}건</span>
        </h2>
        <p className={styles.heroTotal}>
          <Money amount={total} />
        </p>
        {people.length > 0 ? (
          <ul className={styles.people} aria-label="사람마다 돌려받을 돈">
            {people.map((g) => (
              <li key={g.name}>
                <Avatar name={g.name} size="sm" alt={false} />
                <span className={styles.personName}>{g.name}</span>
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
        <div className={styles.listHead}>
          <div className={styles.headRow}>
            <h2 className={styles.head}>
              청구할 것 <span className={styles.count}>{pending.length}건</span>
            </h2>
            {visible.length > 0 ? (
              picked.size > 0 ? (
                <button type="button" className={styles.pickAll} onClick={() => setPicked(new Set())}>
                  고르기 풀기
                </button>
              ) : (
                <button type="button" className={styles.pickAll} onClick={() => pickBottomUp(visible, new Set(), 0)}>
                  전체 고르기
                </button>
              )
            ) : null}
          </div>
          {payers.length > 1 ? (
            <ChipGroup label="낸 사람">
              <Chip selected={person === null} onClick={() => setPerson(null)}>
                전체
              </Chip>
              {payers.map((n) => (
                <Chip key={n} selected={person === n} onClick={() => setPerson(n)}>
                  {n}
                </Chip>
              ))}
            </ChipGroup>
          ) : null}
        </div>
        {visible.length === 0 ? (
          <EmptyState icon="check" title="청구할 것이 없어요" description="개인 돈으로 낸 이벤트 비용을 기록하면 여기에 모여요" />
        ) : (
          months.map((g) => {
            const allOn = g.claims.every((c) => picked.has(c.expense.id));
            return (
              <div key={g.month} className={styles.month} data-testid="claim-month">
                <div className={styles.monthHead}>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      checked={allOn}
                      onChange={(e) =>
                        e.target.checked ? pickBottomUp(g.claims, picked, chosenTotal) : pickMany(g.claims.map((c) => c.expense.id), false)
                      }
                      aria-label={`${monthText(g.month)} 모두 고르기`}
                    />
                    {monthText(g.month)}
                  </label>
                  <span className={styles.count}>
                    {g.claims.length}건 · {formatWon(g.total)}
                  </span>
                </div>
                <ul className={styles.rows} aria-label={`${monthText(g.month)} 청구`}>
                  {g.claims.map((c) => {
                    const name = c.expense.memo || '청구';
                    const tag = claimTag(data, c.expense);
                    return (
                      <li key={c.expense.id} className={styles.row} data-testid="claim-row">
                        <input
                          type="checkbox"
                          className={styles.pick}
                          checked={picked.has(c.expense.id)}
                          onChange={(e) => pickMany([c.expense.id], e.target.checked)}
                          aria-label={`${name} 고르기`}
                        />
                        <div className={styles.main}>
                          <span className={styles.memo}>{c.expense.memo || '(내용 없음)'}</span>
                          <span className={styles.meta}>
                            {formatShortDate(c.expense.date)} · {c.payer}
                            {tag ? ` · ${tag}` : ''}
                          </span>
                        </div>
                        <span className={styles.amount}>{formatWon(c.amount)}</span>
                        <Button
                          className={styles.receive}
                          variant="outline"
                          icon="check"
                          loading={busy === c.expense.id}
                          disabled={!!busy && busy !== c.expense.id}
                          onClick={() => void receive([c])}
                          aria-label={`${name} ${formatWon(c.amount)} 받았어요`}
                        >
                          받았어요
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })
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
                <li key={e.id} className={`${styles.row} ${styles.doneRow}`} data-testid="claim-done-row">
                  <div className={styles.main}>
                    <span className={styles.memo}>{e.memo || '(내용 없음)'}</span>
                    <span className={styles.meta}>
                      {formatShortDate(e.date)} · {e.paidBy}
                      {claimTag(data, e) ? ` · ${claimTag(data, e)}` : ''}
                    </span>
                  </div>
                  <span className={styles.amountDone}>{formatWon(e.amount)}</span>
                  <Button className={styles.receive} variant="ghost" onClick={() => void unreceive(e)} aria-label={`${e.memo || '청구'} 받은 것 취소`}>
                    취소
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {chosen.length > 0 ? (
        <>
          <div className={styles.barSpace} aria-hidden />
          <div className={styles.bar} role="region" aria-label="고른 청구">
            <div className={styles.barInner}>
              <div className={styles.barText}>
                <strong>
                  {chosen.length}건 · {formatWon(chosenTotal)}
                </strong>
                <span className={styles.barNote}>오래된 것부터 · 한 번에 {formatWon(CLAIM_PICK_CAP)}까지</span>
                <span data-testid="claims-pay-to">
                  {chosenPeople.map((g) => `${g.name}에게 ${formatWon(g.amount)}`).join(' · ')}
                </span>
              </div>
              <div className={styles.barActions}>
                <Button variant="ghost" onClick={() => setPicked(new Set())}>
                  고르기 풀기
                </Button>
                <Button icon="check" loading={busy === 'many'} disabled={!!busy} onClick={() => void receive(chosen, 'many')}>
                  고른 {chosen.length}건 받았어요
                </Button>
              </div>
            </div>
          </div>
        </>
      ) : null}
      {adding ? <ExpenseDialog onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
