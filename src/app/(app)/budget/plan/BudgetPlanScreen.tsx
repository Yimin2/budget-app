'use client';

import { useMemo, useState } from 'react';
import { addMonths, budgetMonthPlan, formatMan, formatMonthKo, monthOf, transferDays } from '@/domain';
import type { YearMonth } from '@/domain/types';
import { Button, EmptyState, Icon, SegmentedControl, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';
import { EditTab } from './EditTab';
import { SendTab } from './SendTab';
import styles from './plan.module.css';

type Tab = 'send' | 'edit';

/** 예산 두 탭: [이체하기] 평소 돈 보낼 때 · [예산 정하기] 노션처럼 항목마다 고칠 때 */
export function BudgetPlanScreen({ ledger }: { ledger: ReadyLedger }) {
  const toast = useToast();
  const thisMonth = monthOf(ledger.today);
  const [month, setMonth] = useState<YearMonth>(thisMonth);
  const [tab, setTab] = useState<Tab>('send');
  const [seeding, setSeeding] = useState(false);
  const plan = useMemo(() => budgetMonthPlan(ledger.data, month), [ledger.data, month]);
  const days = useMemo(() => transferDays(ledger.data, month), [ledger.data, month]);
  const hasGroups = plan.incomes.length + plan.outs.length > 0;
  const baseYear = Number(ledger.today.slice(0, 4));

  if (!hasGroups) {
    return (
      <EmptyState
        icon="wallet"
        title="한 달 예산표를 만들어요"
        description="월급 · 생활비 · 이벤트 · 용돈 · 헌금 · 투자 · 저수지 묶음과 사람마다 월급 줄을 만들어 드려요. 월급날과 금액을 적고, 묶음마다 어느 월급에서 보낼지 고르면 돼요."
        action={
          <Button
            icon="plus"
            loading={seeding}
            onClick={() => {
              setSeeding(true);
              ledger
                .seedBudgetGroups(ledger.claimPayers ?? [], month)
                .then(() => setTab('edit'))
                .catch((e: unknown) => toast.error(e instanceof Error ? e.message : '예산 묶음을 만들지 못했어요'))
                .finally(() => setSeeding(false));
            }}
          >
            예산표 만들기
          </Button>
        }
      />
    );
  }

  const incomeByWho = plan.incomes.flatMap((g) => g.byWho);
  return (
    <div className={styles.page}>
      <div className={styles.bar}>
        <SegmentedControl<Tab>
          ariaLabel="예산 보기"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'send', label: '이체하기' },
            { value: 'edit', label: '예산 정하기' },
          ]}
        />
        <div className={styles.month}>
          <Button variant="ghost" icon="chevron-left" aria-label="이전 달" onClick={() => setMonth(addMonths(month, -1))} />
          <strong aria-live="polite">{formatMonthKo(month, baseYear)}</strong>
          <Button variant="ghost" icon="chevron-right" aria-label="다음 달" onClick={() => setMonth(addMonths(month, 1))} />
          {month !== thisMonth ? (
            <Button variant="ghost" onClick={() => setMonth(thisMonth)}>
              이번 달로
            </Button>
          ) : null}
        </div>
      </div>

      <dl className={styles.sum}>
        <div className={styles.stat}>
          <dt>들어오는 돈</dt>
          <dd>{formatMan(plan.incomeTotal)}</dd>
          <small>{incomeByWho.length > 1 ? incomeByWho.map((w) => `${w.who} ${formatMan(w.total)}`).join(' · ') : '월급 묶음에 적어요'}</small>
        </div>
        <div className={styles.stat}>
          <dt>보낼 돈</dt>
          <dd>{formatMan(plan.outTotal)}</dd>
          <small>{days.length > 0 ? days.map((d) => `${d.day ?? '?'}일 ${formatMan(d.total)}`).join(' · ') : '아직 정한 항목이 없어요'}</small>
        </div>
        <div className={styles.stat} data-tone={plan.left < 0 ? 'danger' : 'brand'}>
          <dt>{plan.left < 0 ? '월급보다 많이 정한 돈' : plan.remainder ? `남는 돈 → ${plan.remainder.name}` : '남는 돈'}</dt>
          <dd>{formatMan(Math.abs(plan.left))}</dd>
          <small>{plan.left < 0 ? '보낼 돈이 월급보다 많아요' : `고정비 ${formatMan(plan.fixedTotal)} 포함해서 정했어요`}</small>
        </div>
      </dl>

      {tab === 'send' ? (
        <SendTab ledger={ledger} month={month} days={days} onEdit={() => setTab('edit')} />
      ) : (
        <EditTab ledger={ledger} month={month} plan={plan} />
      )}
      <p className={styles.foot}>
        <Icon name="info" size={16} />
        통장 잔액은 계산하지 않아요. 체크는 은행에서 보냈다는 표시예요.
      </p>
    </div>
  );
}
