// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoLedger, formatMan, livingLeftover } from '@/domain';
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

  it('체험 모드: 메뉴 4개(홈 · 내역 · 이벤트 · 예산) + 오른쪽 아래 + 기록 · 내 정보 버튼 → 설정 · 가계부 전환', async () => {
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
    // 사이드바(태블릿 · 데스크톱)와 하단 메뉴(모바일) 모두 홈 · 내역 · 이벤트 · 예산 (통계는 내역의 탭)
    expect(within(side).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/history', '/plan', '/budget']);
    expect(within(dock).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/history', '/plan', '/budget']);
    expect(within(dock).getAllByRole('link').map((a) => a.textContent)).toEqual(['홈', '내역', '이벤트', '예산']);
    // + 기록은 하단 메뉴 밖, 오른쪽 아래 떠 있는 버튼
    expect(within(dock).queryByRole('button')).toBeNull();
    expect((document.querySelector('.fab') as HTMLElement).getAttribute('aria-label')).toBe('기록');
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

  it('+ 기록: 지출 기록 · 사도 돼? · 이체 기록 중에서 골라요', async () => {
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
    expect(sidePlus.getAttribute('aria-label')).toBe('기록');
    expect(dockPlus.getAttribute('aria-expanded')).toBe('false');

    // + → 바로 지출 기록 창 (위쪽 탭: 지출 · 사도 돼? · 이체)
    fireEvent.click(dockPlus);
    let dialog = screen.getByRole('dialog', { name: '지출 기록' });
    expect(dockPlus.getAttribute('aria-expanded')).toBe('true');
    const kinds = within(dialog).getByRole('radiogroup', { name: '무엇을 기록할까요' });
    expect(within(kinds).getAllByRole('radio').map((b) => b.textContent)).toEqual(['지출', '사도 돼?', '이체']);
    expect(within(kinds).getByRole('radio', { name: '지출' }).getAttribute('aria-checked')).toBe('true');

    // 이체 탭 → 이체 기록 창
    fireEvent.click(within(kinds).getByRole('radio', { name: '이체' }));
    dialog = screen.getByRole('dialog', { name: '이체 기록' });
    expect(screen.queryByRole('dialog', { name: '지출 기록' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '이체 기록' })).toBeNull());

    // 사이드바 '+ 기록'도 같은 창, 사도 돼? 탭 → /check
    fireEvent.click(sidePlus);
    dialog = screen.getByRole('dialog', { name: '지출 기록' });
    fireEvent.click(within(within(dialog).getByRole('radiogroup', { name: '무엇을 기록할까요' })).getByRole('radio', { name: '사도 돼?' }));
    expect(nav.router.push).toHaveBeenCalledWith('/check');
    expect(screen.queryByRole('dialog')).toBeNull();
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

  it('월말 처리: 지난달 생활비가 남았으면 저절로 묻고, 저수지로 보내면 기록해요', async () => {
    const ledgerStorage = createMemoryStorage();
    const lastMonth = createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z');
    const leftover = livingLeftover(lastMonth, '2026-10');
    expect(leftover).toBeGreaterThan(0);
    await new LocalBackend(ledgerStorage).create(lastMonth, DEMO_LEDGER_ID);

    const h = renderApp(
      <AppLayout>
        <p>홈</p>
      </AppLayout>,
      { ledgerStorage },
    );
    await startDemo(h);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading').textContent).toContain('지난달 생활비가');
    expect(within(dialog).getByText('공용 가계부는 먼저 고른 사람의 선택이 적용돼요. 누가 골랐는지 기록에 남아요.')).toBeTruthy();
    // 항목별 남은 돈 (넘긴 항목은 '넘음')
    const items = within(dialog).getByRole('list', { name: '항목별 남은 돈' });
    const rows = within(items).getAllByRole('listitem');
    expect(rows.length).toBe(current(h).ledger.pendingMonthEnd!.items.length);
    expect(rows[0]!.textContent).toContain('식비');

    // 모두 빼고 저수지로 = 예전 '저수지로 보내기'
    fireEvent.click(within(dialog).getByRole('button', { name: '모두 빼기' }));
    expect(within(dialog).getAllByRole('checkbox').every((c) => !(c as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: '저수지로 보내기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const data = current(h).ledger.data!;
    expect(data.monthEnds.find((m) => m.month === '2026-10')).toMatchObject({ choice: 'reservoir', decidedBy: 'minji@demo' });
    expect(data.transfers.some((t) => t.id === 'monthend:2026-10' && t.amount === leftover)).toBe(true);
    expect(await screen.findByText(/저수지로 .*원을 보냈어요/)).toBeTruthy();
  });

  it('월말 처리: 이월하면 항목마다 같은 항목의 이번 달 예산에 더해요', async () => {
    const ledgerStorage = createMemoryStorage();
    const lastMonth = createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z');
    await new LocalBackend(ledgerStorage).create(lastMonth, DEMO_LEDGER_ID);
    const h = renderApp(
      <AppLayout>
        <p>홈</p>
      </AppLayout>,
      { ledgerStorage },
    );
    await startDemo(h);
    const dialog = await screen.findByRole('dialog');
    const pending = current(h).ledger.pendingMonthEnd!;
    // 처음엔 남은 항목이 모두 체크돼 있어요 (= 모두 넘기기). 넘친 항목은 체크 칸이 없어요
    const boxes = within(dialog).getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes).toHaveLength(pending.items.filter((i) => i.leftover > 0).length);
    expect(boxes.every((c) => c.checked)).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: '이번 달로 넘기기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const row = current(h).ledger.data!.monthEnds.find((m) => m.month === '2026-10')!;
    expect(row.choice).toBe('carryover');
    expect(row.items).toEqual(pending.items.map((i) => ({ categoryId: i.categoryId, leftover: i.leftover })));
    const food = pending.items.find((i) => i.name === '식비')!;
    expect(current(h).ledger.living!.items.find((i) => i.name === '식비')!.carryIn).toBe(food.leftover);
  });

  it('월말 처리: 그때그때 체크 — 체크를 푼 항목만 고른 곳으로 보내고 나머지는 넘겨요, 합계는 바로 바뀌어요', async () => {
    const ledgerStorage = createMemoryStorage();
    const lastMonth = createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z');
    await new LocalBackend(ledgerStorage).create(lastMonth, DEMO_LEDGER_ID);
    const h = renderApp(
      <AppLayout>
        <p>홈</p>
      </AppLayout>,
      { ledgerStorage },
    );
    await startDemo(h);
    const dialog = await screen.findByRole('dialog');
    const pending = current(h).ledger.pendingMonthEnd!;
    const positives = pending.items.filter((i) => i.leftover > 0);
    expect(positives.length).toBeGreaterThan(1);
    const food = positives.find((i) => i.name === '식비')!;
    const total = positives.reduce((s, i) => s + i.leftover, 0);
    const man = (n: number) => formatMan(n);
    const totals = within(dialog).getByLabelText('넘기는 돈 · 빼는 돈');
    expect(totals.textContent).toContain(`넘기는 돈 ${man(total)} (${positives.length}개 항목)`);
    expect(totals.textContent).toContain(`빼는 돈 0원 → 저수지`);

    // '식비 남은 돈 ○만 → 이번 달로 넘기기' 체크를 풀어요
    const foodBox = within(dialog).getByRole('checkbox', { name: `식비 남은 돈 ${man(food.leftover)} → 이번 달로 넘기기` }) as HTMLInputElement;
    expect(foodBox.checked).toBe(true);
    fireEvent.click(foodBox);
    expect(foodBox.checked).toBe(false);
    expect(within(dialog).getByRole('checkbox', { name: `식비 남은 돈 ${man(food.leftover)} → 저수지로 보내기` })).toBe(foodBox);
    expect(totals.textContent).toContain(`넘기는 돈 ${man(total - food.leftover)} (${positives.length - 1}개 항목)`);
    expect(totals.textContent).toContain(`빼는 돈 ${man(food.leftover)} → 저수지`);
    expect(within(dialog).getByText(`넘길 항목은 이번 달로 · 뺀 항목 ${man(food.leftover)}은`)).toBeTruthy();
    const dest = within(dialog).getByRole('radiogroup', { name: '뺀 항목을 보낼 곳' });
    expect(within(dest).getByRole('radio', { name: '저수지' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(within(dialog).getByRole('button', { name: '이대로 정하기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const data = current(h).ledger.data!;
    const row = data.monthEnds.find((m) => m.month === '2026-10')!;
    expect(row.choice).toBe('reservoir');
    expect(row.carried?.map((i) => i.categoryId)).toEqual(positives.filter((i) => i !== food).map((i) => i.categoryId));
    expect(data.transfers.filter((t) => t.id.startsWith('monthend:2026-10')).map((t) => t.amount)).toEqual([food.leftover]);
    const living = current(h).ledger.living!;
    expect(living.items.find((i) => i.name === '식비')!.carryIn).toBe(0);
    for (const i of positives.filter((x) => x !== food)) expect(living.items.find((x) => x.categoryId === i.categoryId)!.carryIn).toBe(i.leftover);
    expect(await screen.findByText(/이번 달로 넘기고, 저수지로 .*원을 보냈어요/)).toBeTruthy();

    // 다시 정해도(같은 달) 아무것도 늘지 않아요
    await act(async () => {
      await current(h).ledger.decideMonthEnd('reservoir', [], '2026-10');
    });
    const again = current(h).ledger.data!;
    expect(again.monthEnds.filter((m) => m.month === '2026-10')).toEqual([row]);
    expect(again.transfers.filter((t) => t.id.startsWith('monthend:2026-10'))).toHaveLength(1);
  });

  it('월말 처리: 나중에 고를게요로 닫으면 이번 접속 동안은 다시 묻지 않아요', async () => {
    const ledgerStorage = createMemoryStorage();
    await new LocalBackend(ledgerStorage).create(createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z'), DEMO_LEDGER_ID);
    const h = renderApp(
      <AppLayout>
        <p>홈</p>
      </AppLayout>,
      { ledgerStorage },
    );
    await startDemo(h);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '나중에 고를게요' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(current(h).ledger.pendingMonthEnd).not.toBeNull();
  });
});
