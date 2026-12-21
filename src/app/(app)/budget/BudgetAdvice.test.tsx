// @vitest-environment jsdom
/* 예산 점검: 최근 3달 평균과 다른 예산 → [맞추기] · 매달 나가는데 고정비에 없는 지출 → [고정비로 넣기] · [괜찮아요] */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { current, renderApp, startDemo, type AppHarness } from '../_components/__tests__/harness';

const nav = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => nav.router, usePathname: () => '/budget' }));

import { livingBudgetOf } from '@/domain';
import type { ReadyLedger } from '../_components/RequireLedger';
import BudgetPage from './LegacyBudget';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const ledgerOf = (h: AppHarness) => current(h).ledger as ReadyLedger;

/** 카드는 한 줄 요약으로 접혀 있어요. [보기]로 펼쳐요 */
async function openCard(): Promise<HTMLElement> {
  const card = await screen.findByRole('region', { name: '예산 점검' });
  const toggle = within(card).getByRole('button', { name: '보기' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  return card;
}

async function open(opts: { history?: boolean } = { history: true }) {
  const h = renderApp(<BudgetPage />, opts);
  await startDemo(h);
  return h;
}

describe('예산 점검', () => {
  it('지난 기록이 없으면 카드가 없어요', async () => {
    await open({});
    await screen.findByRole('navigation', { name: '예산 차례' });
    expect(screen.queryByRole('region', { name: '예산 점검' })).toBeNull();
  });

  it('평균과 다른 예산을 한 번 눌러 맞추고, 지난 달은 그대로 둬요', async () => {
    const h = await open();
    const card = await openCard();
    expect(card.textContent).toContain('평균과 다른 예산 2개를 찾았어요');
    expect(card.textContent).toContain('예산 2만 · 평균 1만 썼어요 (남아요)');
    const account = ledgerOf(h).data.fixedExpenses.find((f) => f.id === 'demo-fixed-living-transport')!.accountId;
    const before = livingBudgetOf(ledgerOf(h).data, account, '2026-11');
    fireEvent.click(within(card).getByRole('button', { name: '‘교통’ 예산을 1만으로 맞추기' }));
    await waitFor(() => expect(livingBudgetOf(ledgerOf(h).data, account, '2026-11')).toBe(before - 10_000));
    expect(livingBudgetOf(ledgerOf(h).data, account, '2026-10')).toBe(before);
    await waitFor(() => expect(within(screen.getByRole('region', { name: '예산 점검' })).queryByText('교통')).toBeNull());
  });

  it('[괜찮아요]는 가계부 설정에 숨겨요', async () => {
    const h = await open();
    const card = await openCard();
    fireEvent.click(within(card).getByRole('button', { name: '‘교통’ 예산 제안 괜찮아요' }));
    await waitFor(() => expect(ledgerOf(h).data.settings.dismissedRecurring).toContain('bd|demo-fixed-living-transport|10000'));
  });

  it('매달 나가는 지출을 고정비로 넣으면 다음 결제일부터 저절로 기록돼요', async () => {
    const h = await open();
    const account = ledgerOf(h).data.accounts.find((a) => a.role === 'fixed')!.id;
    for (const date of ['2026-08-15', '2026-09-15', '2026-10-15']) {
      await act(async () => {
        await ledgerOf(h).addExpense({ date, amount: 14_900, accountId: account, categoryId: null, memo: '예시 영상 구독', eventId: null });
      });
    }
    const card = await openCard();
    expect(card.textContent).toContain('매달 15일쯤 14,900원 · 3달 동안 나갔어요');
    fireEvent.click(within(card).getByRole('button', { name: '‘예시 영상 구독’ 고정비로 넣기' }));
    await waitFor(() => {
      const bill = ledgerOf(h).data.fixedExpenses.find((f) => f.name === '예시 영상 구독' && !f.deleted);
      expect(bill).toMatchObject({ kind: 'bill', amount: 14_900, dayOfMonth: 15, startMonth: '2026-12', accountId: account });
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: '‘예시 영상 구독’ 고정비로 넣기' })).toBeNull());
  });
});
