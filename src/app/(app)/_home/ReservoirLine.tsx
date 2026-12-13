'use client';

import { useState } from 'react';
import { formatMan, formatMonthKo, formatWon, loanPayoff, monthOf } from '@/domain';
import { useLedger } from '@/state';
import { Button, ProgressBar } from '@/ui';
import { readRepayMonths } from '../plan/CompromisePanel';
import { loanSummaryText, useLoanActions } from '../plan/LoanLine';
import styles from './claimsHome.module.css';

/**
 * 청구 첫 화면의 '저수지에 갚을 돈' 한 줄: 남은 돈 · 갚은 정도 · 매달 얼마씩 · [이번 달 ○ 갚았어요].
 * 저수지에서 빌려 지급하면 여기에 쌓여요. 저수지통장이 없거나 갚을 돈 · 기록이 없으면 그리지 않아요
 */
export function ReservoirLine() {
  const ledger = useLedger();
  const { act, lock } = useLoanActions();
  const [months] = useState(readRepayMonths);
  const s = ledger.settlement;
  if (!s?.reservoirAccountId) return null;
  const { loan } = s;
  if (loan.balance <= 0 && !loan.repaidThisMonth) return null;
  const today = ledger.today;
  const payoff = loanPayoff(loan.balance, months, monthOf(today));
  const baseYear = Number(today.slice(0, 4));
  return (
    <section className={styles.loan} aria-label="저수지에 갚을 돈">
      <div className={styles.loanHead}>
        <span className={styles.heroLabel}>저수지에 갚을 돈</span>
        <strong className={styles.loanAmt} data-testid="loan-balance">
          {formatWon(loan.balance)}
        </strong>
      </div>
      <div className={styles.loanBody}>
        <ProgressBar value={loan.repaid} max={loan.borrowed} tone="warning" label="저수지에 갚은 정도" valueText={`${formatMan(loan.repaid)} 갚음`} />
        <span className={styles.small}>
          {loanSummaryText(loan)}
          {payoff ? ` · 매달 ${formatMan(payoff.monthly)}씩 · ${formatMonthKo(payoff.endMonth, baseYear)}에 끝` : ''}
        </span>
      </div>
      {loan.repaidThisMonth ? (
        <Button
          variant="ghost"
          {...lock('undoRepay')}
          onClick={() => void act('undoRepay', () => ledger.undoRepayLoan(), '갚은 기록을 되돌렸어요')}
          aria-label={`이번 달 ${formatWon(loan.repaidThisMonth.amount)} 갚은 기록 되돌리기`}
        >
          이번 달 {formatMan(loan.repaidThisMonth.amount)} 갚음 · 되돌리기
        </Button>
      ) : s.repay ? (
        <Button
          variant="outline"
          icon="check"
          {...lock('repay')}
          onClick={() =>
            void act('repay', () => ledger.repayLoan(s.repay!.amount), `저수지에 ${formatWon(s.repay!.amount)} 갚았다고 기록했어요`, () =>
              ledger.undoRepayLoan(),
            )
          }
          aria-label={`저수지에 ${formatWon(s.repay.amount)} 갚았어요`}
        >
          이번 달 {formatMan(s.repay.amount)} 갚았어요
        </Button>
      ) : null}
    </section>
  );
}
