'use client';

import Link from 'next/link';
import { Fragment, useId, useMemo, type CSSProperties, type ReactNode } from 'react';
import {
  assetBreakdown, formatManShort, formatMonthKo, formatShortDate, FLOW_GROUP_LABEL, incomeSpendTrend, lastBankUpload, latestAssetSnapshot,
  ledgerPeople, leftoverForecast, monthOf, monthSpentSummary, type FlowGroup, type LivingStatus,
} from '@/domain';
import { useLedger } from '@/state';
import { Button, Card, ListRow, cx } from '@/ui';
import { todoItems } from './selectors';
import styles from './dashboard.module.css';
import { useCardTitle } from './useCardTitle';
import { BankFilePickLink } from '../history/_import/BankFilePickLink';

const BANK_IMPORT_HREF = '/history?import=banksalad';

/* ───────── 숫자 칸 ───────── */

function Tile({ label, value, sub, tone, className, children }: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'good' | 'bad';
  className?: string;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section className={cx(styles.kpi, className)} aria-labelledby={id}>
      <h2 id={id} className={styles.kpiLabel}>
        {label}
      </h2>
      <p className={cx(styles.kpiValue, tone === 'good' && styles.good, tone === 'bad' && styles.bad)}>{value}</p>
      {sub ? <p className={styles.kpiSub}>{sub}</p> : null}
      {children}
    </section>
  );
}

/** 이번 달 쓴 돈 (둘이 · 모든 통장, 오늘까지) + 통장 묶음별 + 지난달 같은 날까지와 견주기 */
export function SpentTile({ className }: { className?: string }) {
  const { data, today } = useLedger();
  const s = useMemo(() => (data ? monthSpentSummary(data, today) : null), [data, today]);
  if (!data || !s) return null;
  const n = ledgerPeople(data).length;
  const label = n === 2 ? '이번 달 쓴 돈 (둘이)' : n > 2 ? '이번 달 쓴 돈 (모두)' : '이번 달 쓴 돈';
  const parts = (Object.keys(s.byGroup) as FlowGroup[])
    .filter((g) => s.byGroup[g] > 0)
    .sort((a, b) => s.byGroup[b] - s.byGroup[a])
    .slice(0, 3)
    .map((g) => `${FLOW_GROUP_LABEL[g]} ${formatManShort(s.byGroup[g])}`);
  const diff = s.total - s.lastMonthSoFar;
  const compare =
    s.lastMonthSoFar > 0 && diff !== 0
      ? `지난달 이맘때보다 ${formatManShort(Math.abs(diff))} ${diff > 0 ? '더 썼어요' : '덜 썼어요'}`
      : null;
  return (
    <Tile label={label} value={formatManShort(s.total)} sub={parts.length > 0 ? parts.join(' · ') : '아직 쓴 돈이 없어요'} className={className}>
      {compare ? <p className={cx(styles.kpiSub, diff > 0 && styles.warnText)}>{compare}</p> : null}
    </Tile>
  );
}

/** 이번 달 남을 돈 예상 = 들어올 돈 − (쓴 돈 + 남은 예정) */
export function LeftoverTile({ className }: { className?: string }) {
  const { data, today, living, settlement } = useLedger();
  const f = useMemo(() => (data ? leftoverForecast(data, today, living, settlement) : null), [data, today, living, settlement]);
  if (!f) return null;
  if (f.income <= 0) {
    return (
      <Tile label="이번 달 남을 돈 (예상)" value="—" className={className}>
        <p className={styles.kpiSub}>
          월급 계획을 정하면 보여요 ·{' '}
          <Link href="/budget#st-income" className={styles.inlineLink}>
            예산에서 정하기
          </Link>
        </p>
      </Tile>
    );
  }
  return (
    <Tile
      label="이번 달 남을 돈 (예상)"
      value={`${f.leftover > 0 ? '+' : ''}${formatManShort(f.leftover)}`}
      tone={f.leftover >= 0 ? 'good' : 'bad'}
      sub={`들어올 돈 ${formatManShort(f.income)} − 쓴 돈 · 예정 ${formatManShort(f.outflow)}`}
      className={className}
    />
  );
}

/** 순자산 (엑셀 자산현황의 가장 최근 기준일). 없으면 올리기 안내 */
export function NetWorthTile({ className }: { className?: string }) {
  const { data } = useLedger();
  const snap = useMemo(() => (data ? latestAssetSnapshot(data) : null), [data]);
  if (!data) return null;
  if (!snap) {
    return (
      <Tile label="순자산" value="—" className={className}>
        <BankFilePickLink className={styles.tileLink}>엑셀 올리면 보여요</BankFilePickLink>
      </Tile>
    );
  }
  return (
    <Tile
      label="순자산"
      value={formatManShort(snap.net)}
      tone={snap.net < 0 ? 'bad' : undefined}
      sub={`자산 ${formatManShort(snap.assets)} · 대출 ${formatManShort(snap.debts)} · ${formatShortDate(snap.date)} 기준`}
      className={className}
    />
  );
}

/* ───────── 챙길 것 ───────── */

export function TodoCard({ living, owner, className }: { living: LivingStatus | null; owner: string | null; className?: string }) {
  const ledger = useLedger();
  const heading = useCardTitle('챙길 것');
  const { data, today, settlement, eventProjection, trips, mySpenderKey } = ledger;
  const items = useMemo(
    () =>
      data
        ? todoItems({
            today,
            settlement,
            projection: eventProjection,
            trips,
            living,
            owner,
            upload: lastBankUpload(data, mySpenderKey),
          })
        : [],
    [data, today, settlement, eventProjection, trips, living, owner, mySpenderKey],
  );
  if (!data) return null;
  const count = items.filter((i) => i.key !== 'bank-upload').length;
  return (
    <Card
      as="section"
      {...heading}
      aside={<span className={styles.count}>{count > 0 ? `${count}건` : '없어요'}</span>}
      className={cx(styles.card, className)}
    >
      {count === 0 ? <p className={styles.cardNote}>지금 챙길 일은 없어요</p> : null}
      <ul className={cx('list', styles.todo)}>
        {items.map((i) => (
          <li key={i.key} className={cx(i.tone === 'warning' && styles.todoWarn)}>
            <ListRow
              title={i.title}
              subtitle={i.subtitle}
              trailing={i.amount ? <strong className={styles.num}>{i.amount}</strong> : undefined}
              href={i.href}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ───────── 12개월 들어온 돈 · 나간 돈 ───────── */

export function TrendCard({ className }: { className?: string }) {
  const { data, today } = useLedger();
  const heading = useCardTitle('12개월 들어온 돈 · 나간 돈');
  const months = useMemo(() => (data ? incomeSpendTrend(data, monthOf(today), 12) : []), [data, today]);
  if (!data) return null;
  const max = Math.max(0, ...months.flatMap((m) => [m.income, m.plannedIncome, m.spent]));
  const hasPlanned = months.some((m) => m.plannedIncome > 0);
  const baseYear = Number(today.slice(0, 4));
  const live = months.filter((m) => m.income > 0 || m.spent > 0 || m.plannedIncome > 0);
  const avg = (k: 'income' | 'spent') => {
    const rows = months.filter((m) => m[k] > 0);
    return rows.length > 0 ? Math.round(rows.reduce((s, m) => s + m[k], 0) / rows.length) : 0;
  };
  const pct = (v: number) => (max > 0 && v > 0 ? Math.max(2, Math.round((v / max) * 100)) : 0);
  return (
    <Card as="section" {...heading} className={cx(styles.card, className)}>
      <div className={styles.legend} aria-hidden="true">
        <span>
          <i className={styles.dotIn} />
          들어온 돈
        </span>
        {hasPlanned ? (
          <span>
            <i className={styles.dotPlan} />
            들어올 돈 (계획)
          </span>
        ) : null}
        <span>
          <i className={styles.dotOut} />
          나간 돈
        </span>
      </div>
      {live.length === 0 ? (
        <p className={styles.empty}>아직 기록이 없어요. 월급과 지출을 기록하면 달마다 보여요</p>
      ) : (
        <>
          <ol className={styles.trend}>
            {months.map((m) => {
              const name = formatMonthKo(m.month, baseYear);
              const current = m.month === monthOf(today);
              return (
                <li key={m.month} className={cx(styles.trendMonth, current && styles.trendNow)}>
                  <span className={styles.trendPair} aria-hidden="true">
                    <i
                      className={m.plannedIncome > 0 ? styles.barPlan : styles.barIn}
                      style={{ height: `${pct(m.plannedIncome > 0 ? m.plannedIncome : m.income)}%` } as CSSProperties}
                    />
                    <i className={styles.barOut} style={{ height: `${pct(m.spent)}%` } as CSSProperties} />
                  </span>
                  <span className={styles.trendLabel} aria-hidden="true">
                    {Number(m.month.slice(5, 7))}
                  </span>
                  <span className="sr-only">
                    {`${name}${current ? ' (이번 달, 오늘까지)' : ''} ${m.plannedIncome > 0 ? `들어올 돈(계획) ${formatManShort(m.plannedIncome)}` : `들어온 돈 ${formatManShort(m.income)}`} · 나간 돈 ${formatManShort(m.spent)}`}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className={styles.cardNote}>
            달 평균 들어온 돈 {formatManShort(avg('income'))} · 나간 돈 {formatManShort(avg('spent'))} (기록이 있는 달만, 이번 달은 오늘까지)
          </p>
        </>
      )}
    </Card>
  );
}

/* ───────── 자산 · 대출 ───────── */

const ASSET_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-4)', 'var(--chart-6)'];

/** detailLink: 자산 화면으로 가는 링크 (자산 화면 안에서는 꺼요) */
/** '투자성' 아래에 붙는 설명 줄. 금액이 같으면 되풀이하지 않아요 */
function InvestRow({ amount, same = false }: { amount: number; same?: boolean }) {
  return (
    <div className={styles.row}>
      <dt className={styles.muted}>└ {same ? '평가금액 기준' : '그중 투자 (평가금액)'}</dt>
      <dd className={cx(styles.num, styles.muted)}>{same ? '' : formatManShort(amount)}</dd>
    </div>
  );
}

export function AssetsCard({ className, detailLink = true }: { className?: string; detailLink?: boolean }) {
  const { data } = useLedger();
  const snap = useMemo(() => (data ? latestAssetSnapshot(data) : null), [data]);
  const heading = useCardTitle('자산 · 대출');
  if (!data) return null;
  if (!snap) {
    return (
      <Card as="section" {...heading} className={cx(styles.card, className)}>
        <p className={styles.empty}>엑셀 올리면 보여요. 뱅크샐러드 엑셀의 자산 · 대출 현황을 함께 읽어요</p>
        <Button href={BANK_IMPORT_HREF} variant="outline" icon="upload">
          엑셀 내역 올리기
        </Button>
      </Card>
    );
  }
  const b = assetBreakdown(snap);
  // 투자 평가금액은 '투자성' 줄에 이미 들어 있어요. 더할 돈처럼 보이지 않게 바로 아래에 붙여요
  const investAt = b.assets.findIndex((l) => l.label.includes('투자'));
  const whole = snap.assets + snap.debts;
  const segments = [
    ...b.assets.map((l, i) => ({ key: `a-${l.label}`, amount: l.amount, color: ASSET_COLORS[i % ASSET_COLORS.length]! })),
    ...(snap.debts > 0 ? [{ key: 'debts', amount: snap.debts, color: 'var(--danger)' }] : []),
  ];
  return (
    <Card as="section" {...heading} aside={<span className={styles.count}>엑셀 {formatShortDate(snap.date)} 기준</span>} className={cx(styles.card, className)}>
      {whole > 0 ? (
        <span className={styles.stack} aria-hidden="true">
          {segments.map((s) => (
            <i key={s.key} style={{ width: `${(s.amount / whole) * 100}%`, background: s.color }} />
          ))}
        </span>
      ) : null}
      <dl className={styles.rows}>
        {b.assets.map((l, i) => (
          <Fragment key={l.label}>
          <div className={styles.row}>
            <dt>
              <i className={styles.swatch} style={{ background: ASSET_COLORS[i % ASSET_COLORS.length] }} aria-hidden="true" />
              {l.label}
              {l.count > 1 ? ` · ${l.count}개` : ''}
            </dt>
            <dd className={styles.num}>{formatManShort(l.amount)}</dd>
          </div>
          {i === investAt && b.investments > 0 ? <InvestRow amount={b.investments} same={b.investments === l.amount} /> : null}
          </Fragment>
        ))}
        {b.investments > 0 && investAt < 0 ? <InvestRow amount={b.investments} /> : null}
        {b.debts.map((l) => (
          <div key={l.label} className={styles.row}>
            <dt>
              <i className={styles.swatch} style={{ background: 'var(--danger)' }} aria-hidden="true" />
              {l.label}
              {l.count > 1 ? ` · ${l.count}건` : ''}
            </dt>
            <dd className={cx(styles.num, styles.bad)}>−{formatManShort(l.amount)}</dd>
          </div>
        ))}
        <div className={cx(styles.row, styles.total)}>
          <dt>순자산</dt>
          <dd className={styles.num}>{formatManShort(snap.net)}</dd>
        </div>
      </dl>
      <p className={styles.cardNote}>
        엑셀을 새로 올리면 바뀌어요 ·{' '}
        <BankFilePickLink className={styles.inlineLink}>다시 올리기</BankFilePickLink>
        {detailLink ? (
          <>
            {' · '}
            <Link href="/assets" className={styles.inlineLink}>
              추이 · 투자 · 대출 보기
            </Link>
          </>
        ) : null}
      </p>
    </Card>
  );
}
