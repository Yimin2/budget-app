import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageSkeleton } from '../_components/PageSkeleton';
import { AssetsScreen } from './AssetsScreen';

export const metadata: Metadata = { title: '자산' };

/** '/assets' 자산 — 자산 현황(순자산 추이 · 투자 · 대출 갚기) · 통장 잔액 (?tab=accounts) */
export default function AssetsPage() {
  return (
    <Suspense fallback={<PageSkeleton label="자산을 불러오는 중이에요" />}>
      <AssetsScreen />
    </Suspense>
  );
}
