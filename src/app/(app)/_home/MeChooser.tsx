'use client';

import { useId, useState, type ReactNode } from 'react';
import { formatManShort, formatWon, withSubject } from '@/domain';
import type { LivingStatus, LivingView } from '@/domain';
import { useLedger } from '@/state';
import { Card, Chip, ChipGroup, Icon, Money, ProgressBar, SegmentedControl, useToast, cx } from '@/ui';
import { errorMessage } from './selectors';
import styles from './home.module.css';

/**
 * 로그인한 계정이 어느 생활비 통장과도 이어지지 않았을 때: 통장 주인 이름 칩으로 나를 골라요.
 * 고르면 그 이름의 통장(주인 이메일이 빈 것)을 모두 내 이메일과 이어 시트에 써 둬요 (다음부터 묻지 않아요)
 */
export function MeChooser({ names }: { names: string[] }) {
  const ledger = useLedger();
  const toast = useToast();
  const titleId = useId();
  const [busy, setBusy] = useState<string | null>(null);

  async function choose(name: string) {
    if (busy) return;
    setBusy(name);
    try {
      await ledger.claimOwner(name);
      toast.success(`${name} 님으로 이었어요`);
    } catch (e) {
      toast.error(errorMessage(e, '나를 정하지 못했어요'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={cx(styles.section, styles.meChooser)} aria-labelledby={titleId}>
      <h2 id={titleId} className="section-title">
        누가 나인지 골라 주세요
      </h2>
      <p className={styles.meHint}>고른 사람의 통장이 이 계정과 이어져요. 그전까지는 모두 합친 생활비를 보여 줘요</p>
      <ChipGroup label="나는 누구인가요">
        {names.map((n) => (
          <Chip key={n} disabled={busy !== null} aria-busy={busy === n || undefined} onClick={() => void choose(n)}>
            {n}
          </Chip>
        ))}
      </ChipGroup>
    </section>
  );
}
