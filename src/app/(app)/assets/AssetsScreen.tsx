'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, type CSSProperties } from 'react';
import { assetChange, assetHistory, formatManShort, formatShortDate, investSummary, loanSummary } from '@/domain';
import type { AssetPoint } from '@/domain';
import { Button, Card, EmptyState, PageHeader, ProgressBar, SegmentedControl, cx } from '@/ui';
import { PageSkeleton } from '../_components/PageSkeleton';
import { RequireLedger, type ReadyLedger } from '../_components/RequireLedger';
import { AssetsCard } from '../_home/Dashboard';
import { AccountsScreen } from '../history/_accounts/AccountsScreen';
import styles from './assets.module.css';

export type AssetsTab = 'overview' | 'accounts';

const TABS: { value: AssetsTab; label: string }[] = [
  { value: 'overview', label: '자산 현황' },
  { value: 'accounts', label: '통장 잔액' },
];

const BANK_IMPORT_HREF = '/history?import=banksalad';
/** 추이에 보여 줄 기준일 수 (가장 최근부터) */
const TREND_POINTS = 12;

export function parseAssetsTab(value: string | null | undefined): AssetsTab {
  return value === 'accounts' ? 'accounts' : 'overview';
}

export function assetsHref(tab: AssetsTab): string {
  return tab === 'overview' ? '/assets' : `/assets?tab=${tab}`;
}

/**
 * '/assets' 자산 (PLAN 4-17): [자산 현황 | 통장 잔액].
 * 자산 현황은 엑셀을 올릴 때마다 쌓인 기준일별 자산 · 대출로 순자산 추이 · 투자 · 대출 갚기를 보여요.
 * 통장 잔액은 가계부가 계산한 통장별 잔액이에요 (?tab=accounts, &id=<통장 id> 면 통장 하나)
 */
export function AssetsScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = parseAssetsTab(params?.get('tab'));
  const accountId = params?.get('id') || null;
  const switcher = (
    <SegmentedControl ariaLabel="자산 종류" block options={TABS} value={tab} onChange={(t) => router.replace(assetsHref(t), { scroll: false })} />
  );
  if (tab === 'accounts') return <AccountsScreen switcher={accountId ? undefined : switcher} />;
  return (
    <>
      <PageHeader title="자산" subtitle="가진 돈과 빌린 돈이 어떻게 바뀌는지 봐요" />
      {switcher}
      <RequireLedger skeleton={<PageSkeleton withHeader={false} cards={3} label="자산을 불러오는 중이에요" />}>
        {(ledger) => <Overview ledger={ledger} />}
      </RequireLedger>
    </>
  );
}

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatManShort(Math.abs(n))}`;

function Overview({ ledger }: { ledger: ReadyLedger }) {
  const { data } = ledger;
  const history = useMemo(() => assetHistory(data), [data]);
  const loans = useMemo(() => loanSummary(data), [data]);
  const invest = useMemo(() => investSummary(data), [data]);
  const now = history[history.length - 1];
  if (!now) {
    return (
      <Card>
        <EmptyState
          icon="trending-up"
          headingLevel={2}
          title="아직 자산 기록이 없어요"
          description="뱅크샐러드 엑셀을 올리면 자산 · 투자 · 대출을 함께 읽어서 여기에 보여 줘요. 올릴 때마다 날짜별로 쌓여서 얼마나 늘었는지 볼 수 있어요."
          action={
            <Button href={BANK_IMPORT_HREF} icon="upload">
              엑셀 내역 올리기
            </Button>
          }
        />
      </Card>
    );
  }
  const change = assetChange(history);
  return (
    <div className={styles.layout}>
      <div className={styles.col}>
        <Card as="section" variant="brand" aria-label="순자산" className={styles.netCard}>
          <span className={styles.netLabel}>순자산 (가진 돈 − 빌린 돈)</span>
          <strong className={styles.netValue}>{formatManShort(now.net)}</strong>
          <span className={styles.netSub}>
            엑셀 {formatShortDate(now.date)} 기준
            {change ? ` · 지난 기록(${formatShortDate(change.since)})보다 ${signed(change.net)}` : ''}
          </span>
        </Card>
        <TrendCard history={history} />
        <AssetsCard detailLink={false} />
      </div>
      <div className={styles.col}>
        <LoanCard loans={loans} />
        <InvestCard invest={invest} />
      </div>
    </div>
  );
}

/* ───────── 순자산 추이 ───────── */

function TrendCard({ history }: { history: AssetPoint[] }) {
  const points = history.slice(-TREND_POINTS);
  const max = Math.max(1, ...points.map((p) => Math.abs(p.net)));
  return (
    <Card as="section" title="순자산 추이" aria-label="순자산 추이" className={styles.card}>
      {points.length < 2 ? (
        <p className={styles.note}>엑셀을 한 번 더 올리면 얼마나 늘고 줄었는지 여기에 보여요. 한 달에 한 번쯤 올리면 좋아요</p>
      ) : null}
      <ol className={styles.trend}>
        {points.map((p, i) => {
          const prev = points[i - 1];
          const diff = prev ? p.net - prev.net : null;
          return (
            <li key={p.date} className={styles.trendRow}>
              <span className={styles.trendDate}>{formatShortDate(p.date)}</span>
              <span className={styles.trendTrack} aria-hidden="true">
                <i className={cx(styles.trendBar, p.net < 0 && styles.trendNeg)} style={{ width: `${Math.max(2, (Math.abs(p.net) / max) * 100)}%` } as CSSProperties} />
              </span>
              <span className={styles.trendValue}>
                <strong>{formatManShort(p.net)}</strong>
                {diff !== null && diff !== 0 ? <small className={diff > 0 ? styles.good : styles.bad}>{signed(diff)}</small> : null}
              </span>
            </li>
          );
        })}
      </ol>
      {history.length > points.length ? <p className={styles.note}>가장 최근 {points.length}번만 보여요</p> : null}
    </Card>
  );
}

/* ───────── 대출 갚기 ───────── */

function LoanCard({ loans }: { loans: ReturnType<typeof loanSummary> }) {
  if (loans.lines.length === 0) {
    return (
      <Card as="section" title="대출 갚기" aria-label="대출 갚기" className={styles.card}>
        <p className={styles.note}>엑셀에 대출이 없어요</p>
      </Card>
    );
  }
  return (
    <Card
      as="section"
      title="대출 갚기"
      aria-label="대출 갚기"
      aside={<span className={styles.aside}>남은 돈 {formatManShort(loans.left)}</span>}
      className={styles.card}
    >
      {loans.paidPct !== null ? (
        <div className={styles.sum}>
          <ProgressBar value={loans.paid} max={loans.principal} label="갚은 비율" valueText={`${loans.paidPct}% 갚았어요`} tone="success" track="subtle" />
          <p className={styles.sumText}>
            빌린 돈 {formatManShort(loans.principal)} 중 <strong>{formatManShort(loans.paid)}</strong> 갚았어요 ({loans.paidPct}%)
          </p>
        </div>
      ) : null}
      {loans.paidSince !== null && loans.since ? (
        <p className={styles.note}>
          지난 기록({formatShortDate(loans.since)})보다{' '}
          {loans.paidSince > 0 ? `${formatManShort(loans.paidSince)} 줄었어요` : loans.paidSince < 0 ? `${formatManShort(-loans.paidSince)} 늘었어요` : '그대로예요'}
        </p>
      ) : null}
      <ul className={styles.lines}>
        {loans.lines.map((l) => (
          <li key={l.id} className={styles.line}>
            <div className={styles.lineHead}>
              <span className={styles.lineName}>{l.name}</span>
              <strong className={styles.num}>{formatManShort(l.left)}</strong>
            </div>
            <div className={styles.lineSub}>
              <span>
                {l.kind}
                {l.interest !== null ? ` · 금리 ${l.interest}%` : ''}
              </span>
              <span>
                {l.paidPct !== null ? `${l.paidPct}% 갚음` : ''}
                {l.paidSince !== null && l.paidSince !== 0 ? `${l.paidPct !== null ? ' · ' : ''}${l.paidSince > 0 ? '−' : '+'}${formatManShort(Math.abs(l.paidSince))}` : ''}
              </span>
            </div>
            {l.paidPct !== null && l.principal !== null ? (
              <ProgressBar value={l.paid ?? 0} max={l.principal} label={`${l.name} 갚은 비율`} tone="success" track="subtle" decorative />
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ───────── 투자 ───────── */

function InvestCard({ invest }: { invest: ReturnType<typeof investSummary> }) {
  if (invest.lines.length === 0) {
    return (
      <Card as="section" title="투자" aria-label="투자" className={styles.card}>
        <p className={styles.note}>엑셀에 투자 내역이 없어요</p>
      </Card>
    );
  }
  const tone = (n: number | null) => (n === null || n === 0 ? undefined : n > 0 ? styles.good : styles.bad);
  return (
    <Card
      as="section"
      title="투자"
      aria-label="투자"
      aside={<span className={styles.aside}>지금 값 {formatManShort(invest.value)}</span>}
      className={styles.card}
    >
      {invest.rate !== null ? (
        <p className={styles.sumText}>
          넣은 돈 {formatManShort(invest.principal)} →{' '}
          <strong className={tone(invest.gain)}>
            {signed(invest.gain)} ({invest.rate > 0 ? '+' : ''}
            {invest.rate}%)
          </strong>
        </p>
      ) : null}
      <ul className={styles.lines}>
        {invest.lines.map((l) => (
          <li key={l.id} className={styles.line}>
            <div className={styles.lineHead}>
              <span className={styles.lineName}>{l.name}</span>
              <strong className={styles.num}>{formatManShort(l.value)}</strong>
            </div>
            <div className={styles.lineSub}>
              <span>
                {l.kind}
                {l.principal !== null ? ` · 넣은 돈 ${formatManShort(l.principal)}` : ''}
              </span>
              {l.rate !== null ? (
                <span className={tone(l.rate)}>
                  {l.gain !== null ? `${signed(l.gain)} · ` : ''}
                  {l.rate > 0 ? '+' : ''}
                  {l.rate}%
                </span>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
