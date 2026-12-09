'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ledgerPeople, eventMonthBudget, formatDateKo, formatShortDate, hasLivingBudget, lastBankUpload } from '@/domain';
import { useLedger, useSession } from '@/state';
import { AvatarGroup, PageHeader, SegmentedControl, WIDE_QUERY, cx, useMediaQuery } from '@/ui';
import { LedgerSwitcher } from '../_components';
import { HomeSkeleton, useLedgerFallback } from './LedgerGate';
import styles from './home.module.css';
import { MeChooser } from './MeChooser';
import { LivingItemsCard, LivingSetupCard } from './LivingItemsCard';
import { SendCard } from './SendCard';
import { MonthEndCard } from '../_components/MonthEndCard';
import { AssetsCard, LeftoverTile, NetWorthTile, SpentTile, TodoCard, TrendCard } from './Dashboard';
import { MoneyFlowCard } from './MoneyFlowCard';

/**
 * 홈 '/' 대시보드: 일상 지출의 원본은 뱅크샐러드라 (PLAN 0장) 홈은 한눈에 보기만 해요.
 * 뱅크샐러드를 마지막으로 올린 날 · 누구 생활비 → 항목별 생활비(+ 이벤트 한 줄, 가운데) → 숫자 세 칸(이번 달 쓴 돈 · 남을 돈 예상 · 순자산) →
 * 오늘 보낼 돈 · 챙길 것 → 돈 흐름 · 12개월 · 자산 · 대출. 최근 지출은 내역 탭에서 봐요
 */
export function HomeView() {
  const ledger = useLedger();
  const session = useSession();
  const fallback = useLedgerFallback(<HomeSkeleton />);
  const data = ledger.data;
  const name = data?.settings.name ?? session.activeLedger?.name ?? '가계부';
  // 함께 쓰는 사람 = 지금 공유돼 있는 멤버 (공유 목록에서 저절로 맞춰져요)
  const people = useMemo(() => (data ? ledgerPeople(data) : []), [data]);

  return (
    <div className={styles.home}>
      <PageHeader
        className={styles.oHeader}
        eyebrow={formatDateKo(ledger.today)}
        titleAs="div"
        title={
          data ? (
            <>
              {/* 1280px 이상은 사이드바에 가계부 전환이 있어서 이름만 보여요 */}
              <LedgerSwitcher variant="title" className="hide-wide" />
              <span className="show-wide">{name}</span>
            </>
          ) : (
            name
          )
        }
        actions={
          people.length > 1 ? (
            <AvatarGroup people={people.map((p) => ({ name: p.name }))} label={`함께 쓰는 사람 ${people.length}명`} />
          ) : undefined
        }
      />
      {fallback ?? <HomeBody />}
    </div>
  );
}

function HomeBody() {
  const ledger = useLedger();
  const wide = useMediaQuery(WIDE_QUERY);
  // 사람별 생활비 (PLAN 4-14): 기본은 나, 다른 사람으로 바꿔 볼 수 있어요
  const [viewId, setViewId] = useState<string | null>(null);
  const views = ledger.livingViews;
  const multi = views.length > 1;
  // 내가 어느 생활비 통장과도 이어지지 않았으면(고르기 전) 모두 합친 화면이에요. 첫 사람을 '나'로 짐작하지 않아요
  const targetId = viewId ?? ledger.myLivingAccountId;
  const selected = multi && targetId ? (views.find((v) => v.accountId === targetId) ?? views[0]!) : null;
  const living = selected ? selected.status : ledger.living;
  // 항목별 생활비 맨 아래 '이벤트' 줄: 이번 달 이벤트통장 쓴 돈 / 적립액
  const event = useMemo(
    () => (ledger.data && ledger.settlement ? eventMonthBudget(ledger.data, ledger.settlement, ledger.today) : null),
    [ledger.data, ledger.settlement, ledger.today],
  );

  // 누가 나인지 고르기 전(사람별인데 고른 사람 없음)에는 모두 합친 항목별 생활비
  const showItems = !!living && living.items.length > 0;
  const items = showItems ? (
    <LivingItemsCard
      key={`items-${selected?.accountId ?? ''}`}
      living={living!}
      accountId={selected?.accountId}
      owner={selected?.name ?? null}
      event={event}
    />
  ) : null;
  // 월급을 기록해 배분이 생기면 은행에서 보낼 일 (다 보내면 사라져요)
  const send = <SendCard key="send" className={styles.oSend} />;
  const todo = <TodoCard key="todo" living={showItems ? living : null} owner={multi ? (selected?.name ?? null) : null} className={styles.oTodo} />;
  const flow = <MoneyFlowCard key="flow" className={styles.oFlow} />;
  const trend = <TrendCard key="trend" className={styles.oTrend} />;
  const assets = <AssetsCard key="assets" className={styles.oAssets} />;

  // 폰: 올린 날 → 항목별 생활비 → 숫자 세 칸 → 보낼 돈 · 챙길 것 → (접힘) 돈 흐름 · 12개월 · 자산 · 대출.
  // 넓은 화면(1280px 이상)은 숫자 칸 아래를 두 칸으로: 왼쪽(넓게) = 항목별 생활비 · 돈 흐름 · 12개월, 오른쪽 = 보낼 돈 · 챙길 것 · 자산 · 대출.
  // 탭 순서 = 보이는 순서가 되게 넓이에 따라 DOM 을 바꿔요
  return (
    <>
      {ledger.meChoices.length > 0 ? <MeChooser names={ledger.meChoices} /> : null}
      <SourceBar
        views={multi ? views : []}
        value={selected?.accountId ?? null}
        myAccountId={ledger.myLivingAccountId}
        onPick={setViewId}
      />
      {living && hasLivingBudget(living) ? null : <LivingSetupCard />}
      {wide ? null : items}
      <div className={styles.kpis}>
        <SpentTile className={styles.kSpent} />
        <LeftoverTile className={styles.kLeft} />
        <NetWorthTile className={styles.kNet} />
      </div>
      <MonthEndCard className={styles.oMonthEnd} />
      {wide ? (
        <>
          <div className={cx(styles.col, styles.colMain)}>
            {items}
            {flow}
            {trend}
          </div>
          <div className={cx(styles.col, styles.colSide)}>
            {send}
            {todo}
            {assets}
          </div>
        </>
      ) : (
        <>
          {send}
          {todo}
          {/* 폰은 길어서 돈 흐름 · 12개월 · 자산은 접어 두고 눌러서 펼쳐요 */}
          <details className={styles.more}>
            <summary className={styles.moreSummary}>돈 흐름 · 12개월 · 자산 · 대출 보기</summary>
            <div className={styles.moreBody}>
              {flow}
              {trend}
              {assets}
            </div>
          </details>
        </>
      )}
    </>
  );
}

/**
 * 맨 위 한 줄: 뱅크샐러드 엑셀을 마지막으로 올린 날(내 것, 없으면 누구든) + [엑셀 올리기] 링크, 사람별 생활비면 누구 것을 볼지
 */
function SourceBar({
  views,
  value,
  myAccountId,
  onPick,
}: {
  views: { accountId: string; name: string }[];
  value: string | null;
  myAccountId: string | null;
  onPick: (accountId: string) => void;
}) {
  const ledger = useLedger();
  const data = ledger.data;
  const upload = data ? (lastBankUpload(data, ledger.mySpenderKey) ?? lastBankUpload(data)) : null;
  return (
    <div className={styles.oSource} data-testid="home-source">
      <p className={styles.sourceLine}>
        {upload ? (
          <>
            {upload.to ? <>뱅크샐러드 내역 <strong>{formatShortDate(upload.to)}</strong>까지 · </> : null}{formatShortDate(upload.at)}에 올렸어요
          </>
        ) : (
          '아직 뱅크샐러드 엑셀을 올리지 않았어요'
        )}{' '}
        <Link href="/history?import=banksalad" className={styles.sourceLink}>
          엑셀 올리기
        </Link>
      </p>
      {views.length > 1 && value ? (
        <SegmentedControl<string>
          ariaLabel="누구 생활비를 볼까요"
          block
          value={value}
          onChange={onPick}
          options={views.map((v) => ({ value: v.accountId, label: v.accountId === myAccountId ? `${v.name} (나)` : v.name }))}
        />
      ) : null}
    </div>
  );
}

/* ───────── 누가 나인지 ───────── */
