// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { current, renderApp, startDemo } from '../_components/__tests__/harness';

const nav = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  usePathname: () => '/history',
  useSearchParams: () => nav.params,
}));

import { HistoryScreen, historyHref, parseHistoryTab } from './HistoryScreen';

beforeEach(() => {
  nav.params = new URLSearchParams();
  nav.router.replace.mockClear();
  nav.router.push.mockClear();
});
afterEach(cleanup);

async function open(params = '') {
  nav.params = new URLSearchParams(params);
  const h = renderApp(<HistoryScreen />);
  await startDemo(h);
  return h;
}

describe('내역 화면', () => {
  it('탭 주소: 모르는 값은 지출, 지출은 /history', () => {
    expect(parseHistoryTab(null)).toBe('expenses');
    expect(parseHistoryTab('nope')).toBe('expenses');
    expect(parseHistoryTab('accounts')).toBe('expenses');
    expect(historyHref('expenses')).toBe('/history');
    expect(historyHref('transfers')).toBe('/history?tab=transfers');
  });

  it('기본은 지출, 탭을 바꾸면 주소의 ?tab= 이 바뀌어요', async () => {
    await open();
    expect(screen.getByRole('heading', { level: 1, name: '내역' })).toBeTruthy();
    const tabs = screen.getByRole('radiogroup', { name: '내역 종류' });
    // 이체 탭은 통장 관리를 빼면서 감췄어요 (PLAN 0장, 2026-12-12)
    expect(within(tabs).getAllByRole('radio').map((r) => r.textContent)).toEqual(['지출', '통계']);
    expect(within(tabs).getByRole('radio', { name: '지출' }).getAttribute('aria-checked')).toBe('true');
    expect(await screen.findByRole('region', { name: '2026년 11월 지출 목록' })).toBeTruthy();
  });

  it('통계는 내역의 두 번째 탭이에요 (누르면 /history/stats)', async () => {
    await open();
    const tabs = screen.getByRole('radiogroup', { name: '내역 종류' });
    fireEvent.click(within(tabs).getByRole('radio', { name: '통계' }));
    expect(nav.router.push).toHaveBeenCalledWith('/history/stats');
  });

  it('옛 통장 잔액 주소(?tab=accounts)는 자산 화면으로 보내요', () => {
    nav.params = new URLSearchParams('tab=accounts&id=demo-acc-event');
    renderApp(<HistoryScreen />);
    expect(nav.router.replace).toHaveBeenCalledWith('/assets?tab=accounts&id=demo-acc-event');
  });
});
