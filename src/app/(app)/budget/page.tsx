'use client';

import { PageHeader } from '@/ui';
import { PageSkeleton } from '../_components/PageSkeleton';
import { RequireLedger } from '../_components/RequireLedger';
import { BudgetPlanScreen } from './plan/BudgetPlanScreen';

/**
 * '/budget' 예산 (2026-12, 노션 '자금 흐름' 대신): [이체하기] 이체일별로 보낼 돈 · 보냈어요 체크,
 * [예산 정하기] 묶음(생활비 · 이벤트 · 용돈 …)마다 항목을 쭉 적어요. 통장 잔액은 계산하지 않아요 (PLAN 0장).
 * 예전 예산 화면(통장별 배분)은 LegacyBudget 에 남아 있어요 (메뉴에서는 열지 않아요)
 */
export default function BudgetPage() {
  return (
    <>
      <PageHeader title="예산" subtitle="월급을 목적별로 얼마씩 보낼지 정하고, 보냈으면 체크해요" />
      <RequireLedger skeleton={<PageSkeleton withHeader={false} cards={3} label="예산을 불러오는 중이에요" />}>
        {(ledger) => <BudgetPlanScreen ledger={ledger} />}
      </RequireLedger>
    </>
  );
}
