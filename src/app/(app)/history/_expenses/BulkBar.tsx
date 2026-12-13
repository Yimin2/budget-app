'use client';

import { useMemo, useState } from 'react';
import { claimPayers, formatWon, linkableTrips, tripPeriodText } from '@/domain';
import type { Expense, Id } from '@/domain/types';
import { Button, Chip, ChipGroup, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';
import { planClaim, planClear, planTrip, type BulkPlan } from './bulkEdit';
import { errorText } from './selectors';
import styles from './expenses.module.css';

type Panel = 'claim' | 'trip' | null;

interface Props {
  ledger: ReadyLedger;
  selected: Expense[];
  spenderName: (e: Expense) => string;
  onClear: () => void;
}

/**
 * 내역에서 여러 건을 고르면 목록 위에 뜨는 막대: [이벤트 청구로] · [여행에 넣기] · [청구 · 여행 빼기].
 * 누르면 막대 아래에 작은 칸이 펼쳐져요 (창 아님). 바꾼 뒤 알림의 [되돌리기]로 원래대로 돌려요
 */
export function BulkBar({ ledger, selected, spenderName, onClear }: Props) {
  const { data, today } = ledger;
  const toast = useToast();
  const [panel, setPanel] = useState<Panel>(null);
  // 낸 사람: null = 쓴 사람 그대로
  const [payer, setPayer] = useState<string | null>(null);
  const [tripId, setTripId] = useState<Id | null>(null);
  const [alsoClaim, setAlsoClaim] = useState(false);
  const [busy, setBusy] = useState(false);

  const total = selected.reduce((n, e) => n + e.amount, 0);
  const byPerson = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of selected) {
      const name = spenderName(e);
      m.set(name, (m.get(name) ?? 0) + 1);
    }
    return [...m.entries()];
  }, [selected, spenderName]);
  const people = useMemo(() => claimPayers(data), [data]);
  const trips = useMemo(() => linkableTrips(data, today), [data, today]);
  const pickedTrip = trips.find((t) => t.id === tripId) ?? trips[0] ?? null;

  async function apply(plan: BulkPlan, done: (n: number) => string) {
    if (plan.changes.length === 0) {
      toast.show('바꿀 지출이 없어요 (이미 그렇게 되어 있어요)');
      return;
    }
    setBusy(true);
    const before = new Map(selected.map((e) => [e.id, e] as const));
    const applied: Expense[] = [];
    try {
      for (const e of plan.changes) {
        await ledger.updateExpense(e);
        applied.push(before.get(e.id)!);
      }
    } catch (err) {
      setBusy(false);
      toast.error(`${applied.length}건까지 바꿨어요. ${errorText(err, '나머지를 바꾸지 못했어요')}`);
      return;
    }
    setBusy(false);
    setPanel(null);
    onClear();
    const skip = plan.skipped > 0 ? ` · ${plan.skipped}건은 그대로` : '';
    toast.success(`${done(applied.length)}${skip}`, {
      action: {
        label: '되돌리기',
        onClick: () => {
          void (async () => {
            try {
              for (const e of applied) await ledger.updateExpense(e);
              toast.show('되돌렸어요');
            } catch (err) {
              toast.error(errorText(err, '되돌리지 못했어요'));
            }
          })();
        },
      },
    });
  }

  function runClaim() {
    try {
      void apply(planClaim(data, selected, payer, spenderName), (n) => `${n}건을 이벤트 청구로 바꿨어요`);
    } catch (err) {
      toast.error(errorText(err, '청구로 바꾸지 못했어요'));
    }
  }

  function runTrip() {
    if (!pickedTrip) return;
    try {
      const trip = planTrip(data, selected, pickedTrip.id);
      let plan = trip;
      if (alsoClaim) {
        // 여행에 넣은 결과에 청구까지 얹어요 (이미 여행인 건도 청구는 바꿀 수 있게)
        const merged = new Map(selected.map((e) => [e.id, e] as const));
        for (const e of trip.changes) merged.set(e.id, e);
        const claim = planClaim(data, [...merged.values()], payer, spenderName);
        const ids = new Set([...trip.changes, ...claim.changes].map((e) => e.id));
        const out = new Map(trip.changes.map((e) => [e.id, e] as const));
        for (const e of claim.changes) out.set(e.id, e);
        plan = { changes: [...out.values()], skipped: selected.length - ids.size };
      }
      const name = pickedTrip.name;
      void apply(plan, (n) => `${n}건을 ${name}에 넣었어요${alsoClaim ? ' · 청구로도 바꿨어요' : ''}`);
    } catch (err) {
      toast.error(errorText(err, '여행에 넣지 못했어요'));
    }
  }

  function runClear() {
    void apply(planClear(data, selected), (n) => `${n}건에서 청구 · 여행 표시를 뺐어요`);
  }

  const payerChips = (
    <ChipGroup label="낸 사람">
      <Chip selected={payer === null} onClick={() => setPayer(null)}>
        쓴 사람 그대로 ({byPerson.map(([n, c]) => `${n} ${c}`).join(' · ')})
      </Chip>
      {people.map((p) => (
        <Chip key={p} selected={payer === p} onClick={() => setPayer(p)}>
          모두 {p}
        </Chip>
      ))}
    </ChipGroup>
  );

  return (
    <section className={styles.bulk} aria-label="고른 지출">
      <div className={styles.bulkBar}>
        <strong className={styles.bulkCount} role="status">
          {selected.length}건 골랐어요 · {formatWon(total)}
        </strong>
        <span className={styles.bulkWho}>{byPerson.map(([n, c]) => `${n} ${c}건`).join(' · ')}</span>
        <div className={styles.bulkActions}>
          <Button aria-expanded={panel === 'claim'} disabled={busy} onClick={() => setPanel(panel === 'claim' ? null : 'claim')}>
            이벤트 청구로
          </Button>
          <Button
           
            variant="secondary"
            iconRight="chevron-down"
            aria-expanded={panel === 'trip'}
            disabled={busy}
            onClick={() => setPanel(panel === 'trip' ? null : 'trip')}
          >
            여행에 넣기
          </Button>
          <Button variant="secondary" disabled={busy} onClick={runClear}>
            청구 · 여행 빼기
          </Button>
          <Button variant="ghost" icon="x" disabled={busy} onClick={onClear}>
            선택 풀기
          </Button>
        </div>
      </div>

      {panel === 'claim' ? (
        <div className={styles.bulkPanel} role="group" aria-label="이벤트 청구로 바꾸기">
          <span className={styles.bulkLabel}>이벤트 청구로 바꾸기 — 누가 냈나요?</span>
          {payerChips}
          <p className={styles.bulkNote}>이벤트통장 지출로 옮기고 청구 화면 &lsquo;미지급&rsquo;에 들어가요. 청구 화면에서 정산해요.</p>
          <div className={styles.bulkFoot}>
            <Button variant="outline" onClick={() => setPanel(null)}>
              취소
            </Button>
            <Button loading={busy} onClick={runClaim}>
              {selected.length}건 청구로 바꾸기
            </Button>
          </div>
        </div>
      ) : null}

      {panel === 'trip' ? (
        <div className={styles.bulkPanel} role="group" aria-label="여행에 넣기">
          <span className={styles.bulkLabel}>여행에 넣기 — 어느 여행?</span>
          {trips.length === 0 ? (
            <p className={styles.bulkNote}>넣을 여행이 없어요. 이벤트 화면에서 여행을 먼저 추가해 주세요.</p>
          ) : (
            <>
              <ChipGroup label="여행">
                {trips.map((t) => (
                  <Chip key={t.id} selected={pickedTrip?.id === t.id} onClick={() => setTripId(t.id)}>
                    ✈ {t.name} ({tripPeriodText(t)})
                  </Chip>
                ))}
              </ChipGroup>
              <p className={styles.bulkNote}>항목(항공 · 숙박 · 교통 …)은 카테고리를 보고 넣어요. 모르면 &lsquo;기타&rsquo;로 넣고, 여행 화면에서 고칠 수 있어요.</p>
              <label className={styles.bulkCheck}>
                <input type="checkbox" checked={alsoClaim} onChange={(e) => setAlsoClaim(e.target.checked)} />
                이벤트 청구로도 바꾸기 (개인 돈으로 냈으면)
              </label>
              {alsoClaim ? payerChips : null}
            </>
          )}
          <div className={styles.bulkFoot}>
            <Button variant="outline" onClick={() => setPanel(null)}>
              취소
            </Button>
            <Button loading={busy} disabled={!pickedTrip} onClick={runTrip}>
              {pickedTrip ? `${selected.length}건 ${pickedTrip.name}에 넣기` : '여행을 골라 주세요'}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
