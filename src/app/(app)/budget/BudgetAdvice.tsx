'use client';

import { useId, useMemo, useState } from 'react';
import { ADVICE_MONTHS, budgetSuggestions, findFixedCandidates, formatManShort, formatMonthKo, formatWon } from '@/domain';
import type { BudgetSuggestion, FixedCandidate } from '@/domain';
import { Button, Card, useToast } from '@/ui';
import type { ReadyLedger } from '../_components/RequireLedger';

/** 처음에 보여 줄 줄 수 (나머지는 [N개 더 보기]) */
const SHOWN = 3;

const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/**
 * 예산 점검 (이번 달 예산에서만): ① 최근 3달 평균과 예산이 많이 다른 생활비 항목 → [평균으로 맞추기]
 * ② 매달 같은 곳에 나가는데 고정비에 없는 지출 → [고정비로 넣기]. [괜찮아요]는 가계부 설정에 숨겨 다시 보이지 않아요.
 * 처음엔 한 줄 요약만 보이고 [보기]로 펼쳐요. 둘 다 없으면 카드를 그리지 않아요
 */
export function BudgetAdvice({ ledger }: { ledger: ReadyLedger }) {
  const { data, today } = ledger;
  const toast = useToast();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [allBudget, setAllBudget] = useState(false);
  const [allFixed, setAllFixed] = useState(false);
  const budgets = useMemo(() => budgetSuggestions(data, today), [data, today]);
  const fixed = useMemo(() => findFixedCandidates(data, today), [data, today]);
  if (budgets.length === 0 && fixed.length === 0) return null;

  async function run(key: string, work: () => Promise<void>, fail: string) {
    if (busy) return;
    setBusy(key);
    try {
      await work();
    } catch (e) {
      toast.error(errorText(e, fail));
    } finally {
      setBusy(null);
    }
  }

  const dismiss = (key: string, name: string) =>
    run(
      key,
      async () => {
        const before = data.settings.dismissedRecurring ?? [];
        await ledger.saveDismissedRecurring([...before, key]);
        toast.show(`‘${name}’ 제안은 다시 보이지 않아요`, {
          action: {
            label: '되돌리기',
            onClick: () => {
              ledger.saveDismissedRecurring(before).catch((e: unknown) => toast.error(errorText(e, '되돌리지 못했어요')));
            },
          },
        });
      },
      '저장하지 못했어요',
    );

  const applyBudget = (s: BudgetSuggestion) =>
    run(
      s.key,
      async () => {
        const row = data.fixedExpenses.find((f) => f.id === s.rowId);
        if (!row) throw new Error('생활비 예산을 찾을 수 없어요');
        await ledger.saveLivingItem(row.id, { ...row, amount: s.average });
        toast.success(`‘${s.name}’ 예산을 이번 달부터 ${formatManShort(s.average)}으로 바꿨어요. 아래 통장 카드에서 다시 고칠 수 있어요`);
      },
      '예산을 바꾸지 못했어요',
    );

  const addFixed = (c: FixedCandidate) =>
    run(
      c.key,
      async () => {
        const row = await ledger.addFixed({
          name: c.name,
          amount: c.amount,
          accountId: c.accountId,
          categoryId: c.categoryId,
          dayOfMonth: c.day,
          kind: 'bill',
          targetEmail: null,
          spread: 'daily',
          startMonth: c.startMonth,
          endMonth: null,
        });
        toast.success(`‘${c.name}’을 ${formatMonthKo(c.startMonth)}부터 매달 ${c.day}일 고정비로 넣었어요`, {
          action: {
            label: '되돌리기',
            onClick: () => {
              ledger.saveFixed({ ...row, deleted: true }).catch((e: unknown) => toast.error(errorText(e, '되돌리지 못했어요')));
            },
          },
        });
      },
      '고정비로 넣지 못했어요',
    );

  const shownBudgets = allBudget ? budgets : budgets.slice(0, SHOWN);
  const shownFixed = allFixed ? fixed : fixed.slice(0, SHOWN);
  return (
    <Card
      as="section"
      aria-labelledby={titleId}
      title={<span id={titleId}>예산 점검</span>}
      aside={
        <Button variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? '접기' : '보기'}
        </Button>
      }
      className="bd-advice"
    >
      <p className="bd-advice-note">
        {[budgets.length > 0 ? `평균과 다른 예산 ${budgets.length}개` : '', fixed.length > 0 ? `고정비로 넣을 만한 지출 ${fixed.length}개` : ''].filter(Boolean).join(' · ')}
        를 찾았어요
      </p>
      {open && budgets.length > 0 ? (
        <div className="bd-advice-group">
          <h3>최근 {Math.min(ADVICE_MONTHS, budgets[0]!.months)}달 평균과 다른 예산</h3>
          <ul>
            {shownBudgets.map((s) => (
              <li key={s.key}>
                <div className="bd-advice-text">
                  <strong>
                    {s.name}
                    {s.owner ? ` · ${s.owner}` : ''}
                  </strong>
                  <span>
                    예산 {formatManShort(s.budget)} · 평균 {formatManShort(s.average)} 썼어요 ({s.direction === 'raise' ? '모자라요' : '남아요'})
                  </span>
                </div>
                <div className="bd-advice-actions">
                  <Button
                    variant="outline"
                    loading={busy === s.key}
                    disabled={busy !== null && busy !== s.key}
                    onClick={() => void applyBudget(s)}
                    aria-label={`‘${s.name}${s.owner ? ` · ${s.owner}` : ''}’ 예산을 ${formatManShort(s.average)}으로 맞추기`}
                  >
                    {formatManShort(s.average)}으로 맞추기
                  </Button>
                  <Button variant="ghost" disabled={busy !== null} onClick={() => void dismiss(s.key, s.name)} aria-label={`‘${s.name}${s.owner ? ` · ${s.owner}` : ''}’ 예산 제안 괜찮아요`}>
                    괜찮아요
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {budgets.length > SHOWN ? (
            <Button variant="ghost" aria-expanded={allBudget} onClick={() => setAllBudget((v) => !v)}>
              {allBudget ? '접기' : `${budgets.length - SHOWN}개 더 보기`}
            </Button>
          ) : null}
        </div>
      ) : null}
      {open && fixed.length > 0 ? (
        <div className="bd-advice-group">
          <h3>매달 나가는데 고정비에 없는 지출</h3>
          <ul>
            {shownFixed.map((c) => (
              <li key={c.key}>
                <div className="bd-advice-text">
                  <strong>{c.name}</strong>
                  <span>
                    매달 {c.day}일쯤 {formatWon(c.amount)} · {c.months}달 동안 나갔어요
                  </span>
                </div>
                <div className="bd-advice-actions">
                  <Button
                    variant="outline"
                    icon="plus"
                    loading={busy === c.key}
                    disabled={busy !== null && busy !== c.key}
                    onClick={() => void addFixed(c)}
                    aria-label={`‘${c.name}’ 고정비로 넣기`}
                  >
                    고정비로 넣기
                  </Button>
                  <Button variant="ghost" disabled={busy !== null} onClick={() => void dismiss(c.key, c.name)} aria-label={`‘${c.name}’ 고정비 제안 괜찮아요`}>
                    괜찮아요
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {fixed.length > SHOWN ? (
            <Button variant="ghost" aria-expanded={allFixed} onClick={() => setAllFixed((v) => !v)}>
              {allFixed ? '접기' : `${fixed.length - SHOWN}개 더 보기`}
            </Button>
          ) : null}
          <p className="bd-advice-note">고정비로 넣으면 결제일에 저절로 기록돼요. 그 뒤로는 직접 적지 않아도 돼요</p>
        </div>
      ) : null}
    </Card>
  );
}
