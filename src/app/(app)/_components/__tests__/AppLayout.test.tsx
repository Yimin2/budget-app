// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoLedger, formatMan, formatWon, livingLeftover } from '@/domain';
import { DEMO_LEDGER_ID } from '@/state';
import { createMemoryStorage, LocalBackend } from '@/storage';
import { current, renderApp, startDemo } from './harness';

const nav = vi.hoisted(() => {
  const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
  return { router, pathname: '/' };
});
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  usePathname: () => nav.pathname,
}));

import AppLayout from '../../layout';

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  nav.pathname = '/';
});

describe('앱 틀 (app)/layout', () => {
  it('로그인 전이면 /start 로 보내고 화면 내용은 그리지 않아요', async () => {
    renderApp(
      <AppLayout>
        <p>홈 내용</p>
      </AppLayout>,
    );
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith('/start'));
    expect(screen.queryByText('홈 내용')).toBeNull();
  });

  it('체험 모드: 메뉴 5개(청구 · 예산 · 이벤트 · 내역 · 자산) + 오른쪽 아래 + 기록 · 내 정보 버튼 → 설정 · 가계부 전환', async () => {
    nav.pathname = '/settings';
    const h = renderApp(
      <AppLayout>
        <p>설정 내용</p>
      </AppLayout>,
    );
    await startDemo(h);
    // 체험을 시작하기 전(로그인 전)에는 /start 로 보냈을 수 있어요. 그 뒤로는 보내지 않아요
    nav.router.replace.mockClear();
    expect(screen.getByText('설정 내용')).toBeTruthy();
    const [side, dock] = screen.getAllByRole('navigation', { name: '주 메뉴' }) as [HTMLElement, HTMLElement];
    // 사이드바(태블릿 · 데스크톱)와 하단 메뉴(모바일) 모두 청구 · 예산 · 이벤트 · 내역 · 자산 (예산 = 한 달 예산표, PLAN 0장)
    expect(within(side).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/budget', '/plan', '/history', '/assets']);
    expect(within(dock).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/budget', '/plan', '/history', '/assets']);
    expect(within(dock).getAllByRole('link').map((a) => a.textContent)).toEqual(['청구', '예산', '이벤트', '내역', '자산']);
    // + 기록은 하단 메뉴 밖, 오른쪽 아래 떠 있는 버튼
    expect(within(dock).queryByRole('button')).toBeNull();
    expect((document.querySelector('.fab') as HTMLElement).getAttribute('aria-label')).toBe('청구');
    // 설정은 메뉴가 아니라 내 정보 버튼 (모바일 머리 · 사이드바 아래)
    expect(within(dock).queryByRole('link', { current: 'page' })).toBeNull();
    // 모바일 머리 오른쪽은 설정 톱니바퀴 하나, 사이드바 아래는 내 정보 버튼
    const profiles = [screen.getByRole('link', { name: '설정' }), ...screen.getAllByRole('link', { name: '내 정보와 설정' })];
    expect(profiles).toHaveLength(2);
    for (const p of profiles) {
      expect(p.getAttribute('href')).toBe('/settings');
      expect(p.getAttribute('aria-current')).toBe('page');
    }
    expect(nav.router.replace).not.toHaveBeenCalled();

    const trigger = screen.getByRole('button', { name: /민지·준호 가계부, 공용 가계부/ });
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu', { name: '가계부 바꾸기' });
    const radio = within(menu).getByRole('menuitemradio');
    expect(radio.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radio);
    // 체험 모드는 공유받은 가계부를 열 수 없어요
    expect(within(menu).getByRole('menuitem', { name: /공유받은 가계부 열기/ }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /새 가계부/ }));
    expect(nav.router.push).toHaveBeenCalledWith('/start/new');
  });

  it('통계(/history/stats)는 내역의 탭이라 사이드바 · 하단 메뉴 모두 내역이 켜져요', async () => {
    nav.pathname = '/history/stats';
    const h = renderApp(
      <AppLayout>
        <p>통계 내용</p>
      </AppLayout>,
    );
    await startDemo(h);
    const [side, dock] = screen.getAllByRole('navigation', { name: '주 메뉴' }) as [HTMLElement, HTMLElement];
    expect(within(side).getByRole('link', { current: 'page' }).getAttribute('href')).toBe('/history');
    expect(within(dock).getAllByRole('link', { current: 'page' }).map((a) => a.textContent)).toEqual(['내역']);
  });

  it('+ 청구: 이벤트 청구 기록 창이 바로 열려요', async () => {
    nav.pathname = '/history';
    const h = renderApp(
      <AppLayout>
        <p>내역 내용</p>
      </AppLayout>,
    );
    await startDemo(h);
    const [dockPlus, sidePlus] = [
      document.querySelector('.fab') as HTMLElement,
      document.querySelector('.side-create') as HTMLElement,
    ];
    expect(sidePlus.getAttribute('aria-label')).toBe('청구');
    expect(dockPlus.getAttribute('aria-expanded')).toBe('false');

    // + → 바로 이벤트 청구 기록 창 (일상 지출은 뱅크샐러드 엑셀로, 사도 돼? · 이체 탭 없음)
    fireEvent.click(dockPlus);
    screen.getByRole('dialog', { name: '이벤트 청구 기록' });
    expect(dockPlus.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('radiogroup', { name: '무엇을 기록할까요' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // 사이드바 '+ 청구'도 같은 창
    fireEvent.click(sidePlus);
    screen.getByRole('dialog', { name: '이벤트 청구 기록' });
    expect(current(h).session.status).toBe('signedIn');
  });

  it('가계부 전환: 최근 가계부에서 고르면 바뀌어요', async () => {
    const h = renderApp(
      <AppLayout>
        <p>내용</p>
      </AppLayout>,
    );
    await startDemo(h);
    await act(async () => {
      await current(h).session.createLedger({ kind: 'personal', name: '내 용돈' });
    });
    await waitFor(() => expect(current(h).ledger.data?.settings.name).toBe('내 용돈'));
    fireEvent.click(screen.getByRole('button', { name: /내 용돈, 개인 가계부/ }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(2);
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /민지·준호 가계부/ }));
    await waitFor(() => expect(current(h).session.activeLedger?.id).toBe(DEMO_LEDGER_ID));
  });
});
