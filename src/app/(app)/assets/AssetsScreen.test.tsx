// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, startDemo } from '../_components/__tests__/harness';

const nav = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  usePathname: () => '/assets',
  useSearchParams: () => nav.params,
}));

import { AssetsScreen, assetsHref, parseAssetsTab } from './AssetsScreen';

async function open(params = '', opts: { couple?: boolean; history?: boolean } = {}) {
  nav.params = new URLSearchParams(params);
  const h = renderApp(<AssetsScreen />, opts);
  await startDemo(h);
  return h;
}

beforeEach(() => {
  nav.params = new URLSearchParams();
  nav.router.replace.mockClear();
});
afterEach(cleanup);

describe('자산 화면', () => {
  it('탭 주소: 자산 현황은 /assets, 통장 잔액은 ?tab=accounts', () => {
    expect(parseAssetsTab(null)).toBe('overview');
    expect(parseAssetsTab('nope')).toBe('overview');
    expect(parseAssetsTab('accounts')).toBe('accounts');
    expect(assetsHref('overview')).toBe('/assets');
    expect(assetsHref('accounts')).toBe('/assets?tab=accounts');
  });

  it('자산 현황: 순자산 · 추이 · 자산 · 대출 갚기 · 투자가 보여요', async () => {
    await open('', { couple: true, history: true });
    expect(screen.getByRole('heading', { level: 1, name: '자산' })).toBeTruthy();
    const net = await screen.findByRole('region', { name: '순자산' });
    expect(net.textContent).toContain('지난 기록');
    const trend = screen.getByRole('region', { name: '순자산 추이' });
    expect(within(trend).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('region', { name: '자산 · 대출' })).toBeTruthy();
    const loans = screen.getByRole('region', { name: '대출 갚기' });
    expect(loans.textContent).toContain('예시 학자금 대출');
    expect(loans.textContent).toContain('2,500만 중 700만 갚았어요 (28%)');
    expect(loans.textContent).toContain('30만 줄었어요');
    const invest = screen.getByRole('region', { name: '투자' });
    expect(invest.textContent).toContain('예시 주식');
    expect(invest.textContent).toContain('+10.7%');
    // 통장 잔액 탭은 없어요 (PLAN 0장, 2026-12-12)
    expect(screen.queryByRole('radiogroup', { name: '자산 종류' })).toBeNull();
  });

  it('엑셀을 올린 적이 없으면 올리기 안내가 보여요', async () => {
    await open();
    expect(await screen.findByText('아직 자산 기록이 없어요')).toBeTruthy();
    expect(screen.getByRole('link', { name: '엑셀 내역 올리기' }).getAttribute('href')).toBe('/history?import=banksalad');
  });

  it('옛 통장 잔액 주소(?tab=accounts)도 자산 현황을 보여 줘요 (통장은 관리하지 않아요)', async () => {
    await open('tab=accounts');
    expect(await screen.findByText('아직 자산 기록이 없어요')).toBeTruthy();
    expect(screen.queryByRole('region', { name: '통장 잔액 합계' })).toBeNull();
  });
});
