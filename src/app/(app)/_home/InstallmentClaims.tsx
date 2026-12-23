'use client';

import { claimInstallments, claimPartText, formatShortDate, formatWon, isFutureClaimPart } from '@/domain';
import type { ReadyLedger } from '../_components/RequireLedger';
import { personTone } from '../_components/personTone';
import styles from './claimsHome.module.css';

/** 매달 나눠서 주는 청구: 몇 번 줬고 얼마 남았는지. 남은 것을 한 번에 주는 청구로 바꿀 수 있어요 */
export function InstallmentClaims({ ledger, busy, onMerge }: { ledger: ReadyLedger; busy: boolean; onMerge: (baseId: string, name: string) => void }) {
  const list = claimInstallments(ledger.data);
  if (list.length === 0) return null;
  return (
    <section className={styles.inst} aria-label="매달 나눠서 주는 청구">
      <h2 className={styles.instTitle}>매달 나눠서 주는 청구</h2>
      <ul className={styles.sentList}>
        {list.map((it) => {
          const name = it.memo || '청구';
          const next = it.left[0]!;
          return (
            <li key={it.baseId} className={styles.instRow} data-testid="claim-installment">
              <span className={styles.instMain}>
                <span className={styles.instName}>
                  {name}
                  <span className={styles.whoTag} data-person={personTone(it.payer, ledger.claimPayers)}>
                    {it.payer}
                  </span>
                </span>
                <span className={styles.small}>
                  {it.count}번 중 {it.paid}번 줬어요 ·{' '}
                  {isFutureClaimPart(next, ledger.today)
                    ? `다음은 ${formatShortDate(next.date)} ${formatWon(next.amount)}`
                    : `이번에 줄 것 ${claimPartText(next)} ${formatWon(next.amount)}`}
                </span>
              </span>
              <span className={styles.instEnd}>
                <strong className={styles.amount}>남은 {formatWon(it.leftTotal)}</strong>
                <button type="button" className={styles.linkBtn} disabled={busy} onClick={() => onMerge(it.baseId, name)} aria-label={`${name} 남은 것 한 번에 주기`}>
                  남은 것 한 번에 주기
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
