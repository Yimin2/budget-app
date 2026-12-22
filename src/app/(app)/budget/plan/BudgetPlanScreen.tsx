'use client';

import { useMemo, useState } from 'react';
import { addMonths, budgetMonthPlan, formatMan, formatMonthKo, monthOf, transferDays } from '@/domain';
import type { BudgetPlanView } from '@/domain';
import type { YearMonth } from '@/domain/types';
import { Button, EmptyState, Icon, SegmentedControl, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';
import { EditTab } from './EditTab';
import { pctText } from './labels';
import { SendTab } from './SendTab';
import styles from './plan.module.css';

type Tab = 'send' | 'edit';


/** 월급을 나눈 비율: 묶음마다 막대 한 칸 (주황 지출 · 초록 저축) + 지출 · 저축 합 */
function RatioCard({ plan }: { plan: BudgetPlanView }) {
  const shares = plan.shares.filter((s) => s.amount > 0).sort((a, b) => Number(a.saving) - Number(b.saving));
  const spendPct = (plan.spendTotal / plan.incomeTotal) * 100;
  // 지출 + 저축이 월급 전부면 반올림해도 합이 100%가 되게 저축 = 100 − 지출
  const whole = plan.spendTotal + plan.saveTotal === plan.incomeTotal;
  const savePct = whole ? 100 - Math.round(spendPct) : (plan.saveTotal / plan.incomeTotal) * 100;
  return (
    <section className={styles.ratio} aria-labelledby="plan-ratio">
      <h2 id="plan-ratio" className="card-title">
        월급을 이렇게 나눠요
      </h2>
      <div className={styles.ratioBar} role="img" aria-label={shares.map((s) => `${s.group.name} ${pctText(s.pct)}`).join(', ')}>
        {shares.map((s, i) => (
          <span
            key={s.group.id}
            className={styles.ratioSeg}
            data-kind={s.saving ? 'save' : 'spend'}
            data-shade={i % 3}
            data-narrow={s.pct < 20 ? '' : undefined}
            style={{ flexGrow: s.amount }}
            title={`${s.group.name} ${formatMan(s.amount)} · ${pctText(s.pct)}`}
          >
            {s.pct >= 8 ? `${s.group.name} ${pctText(s.pct)}` : ''}
          </span>
        ))}
      </div>
      <p className={styles.ratioLeg}>
        <span data-kind="spend">
          지출 <strong>{pctText(spendPct)}</strong> · {formatMan(plan.spendTotal)}
        </span>
        <span data-kind="save">
          저축 <strong>{pctText(savePct)}</strong> · {formatMan(plan.saveTotal)}
        </span>
      </p>
    </section>
  );
}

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
          {/* 자리를 늘 비워 둬서 버튼이 나타나도 달 표시가 움직이지 않아요 */}
          <Button variant="ghost" onClick={() => setMonth(thisMonth)} style={{ visibility: month === thisMonth ? 'hidden' : 'visible' }}>
            이번 달로
          </Button>
          <Button variant="ghost" icon="chevron-left" aria-label="이전 달" onClick={() => setMonth(addMonths(month, -1))} />
          <strong aria-live="polite">{formatMonthKo(month, baseYear)}</strong>
          <Button variant="ghost" icon="chevron-right" aria-label="다음 달" onClick={() => setMonth(addMonths(month, 1))} />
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

      {plan.incomeTotal > 0 && plan.shares.some((s) => s.amount > 0) ? <RatioCard plan={plan} /> : null}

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
