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
import { MonthEndCard } from '../MonthEndCard';

/** 홈의 '지난달 정리' 카드를 [정리하기]로 펼쳐요 */
async function openCard(): Promise<HTMLElement> {
  const card = await screen.findByRole('region', { name: '지난달 정리' });
  fireEvent.click(within(card).getByRole('button', { name: '정리하기' }));
  return card;
}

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

  it('체험 모드: 메뉴 5개(홈 · 내역 · 이벤트 · 예산 · 자산) + 오른쪽 아래 + 기록 · 내 정보 버튼 → 설정 · 가계부 전환', async () => {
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
    // 사이드바(태블릿 · 데스크톱)와 하단 메뉴(모바일) 모두 홈 · 내역 · 이벤트 · 예산 · 자산 (통계는 내역의 탭)
    expect(within(side).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/history', '/plan', '/budget', '/assets']);
    expect(within(dock).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/history', '/plan', '/budget', '/assets']);
    expect(within(dock).getAllByRole('link').map((a) => a.textContent)).toEqual(['홈', '내역', '이벤트', '예산', '자산']);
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

  it('월말 처리: 지난달 생활비가 남았으면 홈 카드로 알리고, 펼쳐서 저수지로 보내면 기록해요', async () => {
    const ledgerStorage = createMemoryStorage();
    const lastMonth = createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z');
    const leftover = livingLeftover(lastMonth, '2026-10');
    expect(leftover).toBeGreaterThan(0);
    await new LocalBackend(ledgerStorage).create(lastMonth, DEMO_LEDGER_ID);

    const h = renderApp(
      <MonthEndCard />,
      { ledgerStorage },
    );
    await startDemo(h);
    const dialog = await openCard();
    expect(within(dialog).getByRole('heading', { name: /지난달 생활비가/ }).textContent).toContain('지난달 생활비가');
    expect(within(dialog).getByText('공용 가계부는 먼저 고른 사람의 선택이 적용돼요. 누가 골랐는지 기록에 남아요.')).toBeTruthy();
    // 항목별 남은 돈 (넘친 항목은 따로 '넘친 항목' 목록)
    const items = within(dialog).getByRole('list', { name: '항목별 남은 돈' });
    const rows = within(items).getAllByRole('listitem');
    expect(rows.length).toBe(current(h).ledger.pendingMonthEnd!.items.filter((i) => i.leftover > 0).length);
    expect(within(dialog).queryByRole('list', { name: '넘친 항목' })).toBeNull();
    expect(rows[0]!.textContent).toContain('식비');

    // 보낼 곳은 보내기 항목이 있을 때만 보여요
    expect(within(dialog).queryByRole('radiogroup', { name: '보낼 곳' })).toBeNull();
    // 모두 보내고 저수지로 = 예전 '저수지로 보내기'
    fireEvent.click(within(dialog).getByRole('button', { name: '모두 보내기' }));
    const sendRadios = within(items).getAllByRole('radio', { name: '보내기' });
    expect(sendRadios.every((r) => r.getAttribute('aria-checked') === 'true')).toBe(true);
    expect(within(dialog).getByRole('radiogroup', { name: '보낼 곳' })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '저수지로 보내기' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '지난달 정리' })).toBeNull());
    const data = current(h).ledger.data!;
    expect(data.monthEnds.find((m) => m.month === '2026-10')).toMatchObject({ choice: 'reservoir', decidedBy: 'minji@demo' });
    expect(data.transfers.some((t) => t.id === 'monthend:2026-10' && t.amount === leftover)).toBe(true);
    expect(await screen.findByText(/원은 저수지로 보냈어요/)).toBeTruthy();
  });

  it('월말 처리: 이월하면 항목마다 같은 항목의 이번 달 예산에 더해요', async () => {
    const ledgerStorage = createMemoryStorage();
    const lastMonth = createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z');
    await new LocalBackend(ledgerStorage).create(lastMonth, DEMO_LEDGER_ID);
    const h = renderApp(
      <MonthEndCard />,
      { ledgerStorage },
    );
    await startDemo(h);
    const dialog = await openCard();
    const pending = current(h).ledger.pendingMonthEnd!;
    // 처음엔 남은 항목이 모두 넘기기예요
    const carryRadios = within(within(dialog).getByRole('list', { name: '항목별 남은 돈' })).getAllByRole('radio', { name: '넘기기' });
    expect(carryRadios).toHaveLength(pending.items.filter((i) => i.leftover > 0).length);
    expect(carryRadios.every((r) => r.getAttribute('aria-checked') === 'true')).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: '이번 달로 넘기기' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '지난달 정리' })).toBeNull());
    const row = current(h).ledger.data!.monthEnds.find((m) => m.month === '2026-10')!;
    expect(row.choice).toBe('carryover');
    expect(row.items).toEqual(pending.items.map((i) => ({ categoryId: i.categoryId, leftover: i.leftover })));
    const food = pending.items.find((i) => i.name === '식비')!;
    expect(current(h).ledger.living!.items.find((i) => i.name === '식비')!.carryIn).toBe(food.leftover);
  });

  it('월말 처리: 항목마다 넘기기 · 보내기 · 안 넘기기 — 보낸 돈만 이체 한 건, 넘긴 항목만 이번 달 예산에 더해요', async () => {
    const ledgerStorage = createMemoryStorage();
    const lastMonth = createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z');
    await new LocalBackend(ledgerStorage).create(lastMonth, DEMO_LEDGER_ID);
    const h = renderApp(
      <MonthEndCard />,
      { ledgerStorage },
    );
    await startDemo(h);
    const dialog = await openCard();
    const pending = current(h).ledger.pendingMonthEnd!;
    const positives = pending.items.filter((i) => i.leftover > 0);
    expect(positives.length).toBeGreaterThan(2);
    const [a, b, c] = positives as [(typeof positives)[0], (typeof positives)[0], (typeof positives)[0]];
    const total = positives.reduce((s, i) => s + i.leftover, 0);
    const man = (n: number) => formatMan(n);
    const row = (i: typeof a) => within(dialog).getByRole('radiogroup', { name: `${i.name} 남은 돈 ${man(i.leftover)}` });
    const totals = within(dialog).getByLabelText('넘기는 돈 · 보내는 돈 · 안 넘기는 돈');
    expect(totals.textContent).toContain(`넘기는 돈 ${man(total)} (${positives.length}개)`);
    expect(totals.textContent).toContain('보내는 돈 0원 → 저수지');
    expect(totals.textContent).toContain('안 넘기는 돈 0원 (통장에 그대로)');
    expect(within(dialog).queryByRole('radiogroup', { name: '보낼 곳' })).toBeNull();

    // a 넘기기(그대로) · b 보내기 · c 안 넘기기 (나머지는 넘기기)
    expect(within(row(a)).getByRole('radio', { name: '넘기기' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(row(b)).getByRole('radio', { name: '보내기' }));
    fireEvent.click(within(row(c)).getByRole('radio', { name: '안 넘기기' }));
    expect(within(row(b)).getByRole('radio', { name: '보내기' }).getAttribute('aria-checked')).toBe('true');
    expect(within(row(c)).getByRole('radio', { name: '안 넘기기' }).getAttribute('aria-checked')).toBe('true');
    const carriedTotal = total - b.leftover - c.leftover;
    expect(totals.textContent).toContain(`넘기는 돈 ${man(carriedTotal)} (${positives.length - 2}개)`);
    expect(totals.textContent).toContain(`보내는 돈 ${man(b.leftover)} → 저수지`);
    expect(totals.textContent).toContain(`안 넘기는 돈 ${man(c.leftover)} (통장에 그대로)`);
    const dest = within(dialog).getByRole('radiogroup', { name: '보낼 곳' });
    expect(within(dest).getByRole('radio', { name: '저수지' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(within(dialog).getByRole('button', { name: '이대로 정하기' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '지난달 정리' })).toBeNull());
    const data = current(h).ledger.data!;
    const saved = data.monthEnds.find((m) => m.month === '2026-10')!;
    expect(saved.choice).toBe('reservoir');
    expect(saved.carried?.map((i) => i.categoryId)).toEqual(positives.filter((i) => i !== b && i !== c).map((i) => i.categoryId));
    expect(saved.kept?.map((i) => [i.categoryId, i.leftover])).toEqual([[c.categoryId, c.leftover]]);
    // 이체는 보낸 돈만 한 건
    expect(data.transfers.filter((t) => t.id.startsWith('monthend:2026-10')).map((t) => t.amount)).toEqual([b.leftover]);
    const living = current(h).ledger.living!;
    expect(living.items.find((x) => x.categoryId === b.categoryId)!.carryIn).toBe(0);
    expect(living.items.find((x) => x.categoryId === c.categoryId)!.carryIn).toBe(0);
    for (const i of positives.filter((x) => x !== b && x !== c)) expect(living.items.find((x) => x.categoryId === i.categoryId)!.carryIn).toBe(i.leftover);
    expect(
      await screen.findByText(`${formatWon(carriedTotal)}은 이번 달로, ${formatWon(b.leftover)}은 저수지로, ${formatWon(c.leftover)}은 그대로 뒀어요`),
    ).toBeTruthy();

    // 다시 정해도(같은 달) 아무것도 늘지 않아요
    await act(async () => {
      await current(h).ledger.decideMonthEnd('reservoir', [], '2026-10');
    });
    const again = current(h).ledger.data!;
    expect(again.monthEnds.filter((m) => m.month === '2026-10')).toEqual([saved]);
    expect(again.transfers.filter((t) => t.id.startsWith('monthend:2026-10'))).toHaveLength(1);
  });

  it('월말 처리: 모두 안 넘기기 — 이체 없이 처리 그대로, 이번 달 예산에 더하지 않아요', async () => {
    const ledgerStorage = createMemoryStorage();
    await new LocalBackend(ledgerStorage).create(createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z'), DEMO_LEDGER_ID);
    const h = renderApp(
      <MonthEndCard />,
      { ledgerStorage },
    );
    await startDemo(h);
    const dialog = await openCard();
    const pending = current(h).ledger.pendingMonthEnd!;
    fireEvent.click(within(dialog).getByRole('button', { name: '모두 안 넘기기' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '통장에 그대로 두기' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '지난달 정리' })).toBeNull());
    const data = current(h).ledger.data!;
    expect(data.monthEnds.find((m) => m.month === '2026-10')).toMatchObject({ choice: 'keep' });
    expect(data.transfers.some((t) => t.id.startsWith('monthend:2026-10'))).toBe(false);
    for (const i of pending.items.filter((x) => x.leftover > 0)) {
      expect(current(h).ledger.living!.items.find((x) => x.categoryId === i.categoryId)!.carryIn).toBe(0);
    }
    expect(await screen.findByText(`${formatWon(pending.leftover)}은 통장에 그대로 뒀어요`)).toBeTruthy();
  });

  it('월말 처리: 넘친 항목마다 다음 달에서 빼기 · 채우기 · 안 빼기 — 채운 돈만 저수지에서 이체, 뺀 항목만 이번 달 예산이 줄어요', async () => {
    const ledgerStorage = createMemoryStorage();
    const lastMonth = createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z');
    // 식비 · 카페 · 교통을 넘치게 써요
    const sample = lastMonth.expenses.find((e) => e.categoryId === 'demo-cat-food' && e.date.startsWith('2026-10'))!;
    const extra = (id: string, categoryId: string, amount: number) => ({ ...sample, id, categoryId, amount, date: '2026-10-28', memo: '넘친 지출' });
    lastMonth.expenses.push(extra('x-food', 'demo-cat-food', 56_100), extra('x-cafe', 'demo-cat-cafe', 35_900), extra('x-bus', 'demo-cat-transport', 16_500));
    await new LocalBackend(ledgerStorage).create(lastMonth, DEMO_LEDGER_ID);
    const h = renderApp(
      <MonthEndCard />,
      { ledgerStorage },
    );
    await startDemo(h);
    const dialog = await openCard();
    const pending = current(h).ledger.pendingMonthEnd!;
    const over = (name: string) => pending.items.find((i) => i.name === name)!;
    const [food, cafe, bus] = [over('식비'), over('카페/간식'), over('교통')];
    expect([food.leftover, cafe.leftover, bus.leftover]).toEqual([-50_000, -30_000, -10_000]);
    const man = (n: number) => formatMan(n);
    const overList = within(dialog).getByRole('list', { name: '넘친 항목' });
    expect(within(overList).getAllByRole('listitem')).toHaveLength(3);
    const row = (i: typeof food) => within(dialog).getByRole('radiogroup', { name: `${i.name} 넘친 돈 ${man(-i.leftover)}` });
    // 처음엔 모두 다음 달에서 빼기, 채울 곳은 채우기 항목이 있을 때만
    expect(within(overList).getAllByRole('radio', { name: '다음 달에서 빼기' }).every((r) => r.getAttribute('aria-checked') === 'true')).toBe(true);
    expect(within(dialog).queryByRole('radiogroup', { name: '채울 곳' })).toBeNull();
    const totals = within(dialog).getByLabelText('빼는 돈 · 채우는 돈 · 안 빼는 돈');
    expect(totals.textContent).toBe(`다음 달에서 빼는 돈 ${man(90_000)} · 채우는 돈 0원 ← 저수지 · 안 빼는 돈 0원`);
    // 한 번에 고르기
    fireEvent.click(within(dialog).getByRole('button', { name: '모두 안 빼기' }));
    expect(within(overList).getAllByRole('radio', { name: '안 빼기' }).every((r) => r.getAttribute('aria-checked') === 'true')).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: '모두 다음 달에서 빼기' }));

    // 식비 빼기(그대로) · 카페 채우기 · 교통 안 빼기
    fireEvent.click(within(row(cafe)).getByRole('radio', { name: '채우기' }));
    fireEvent.click(within(row(bus)).getByRole('radio', { name: '안 빼기' }));
    expect(totals.textContent).toBe(`다음 달에서 빼는 돈 ${man(50_000)} · 채우는 돈 ${man(30_000)} ← 저수지 · 안 빼는 돈 ${man(10_000)}`);
    const src = within(dialog).getByRole('radiogroup', { name: '채울 곳' });
    expect(within(src).getByRole('radio', { name: '저수지' }).getAttribute('aria-checked')).toBe('true');
    // 데모에는 용돈 통장이 없어서 개인 용돈은 고를 수 없어요
    expect(within(src).getByRole('radio', { name: '개인 용돈' }).hasAttribute('disabled')).toBe(true);

    const leftover = pending.leftover;
    fireEvent.click(within(dialog).getByRole('button', { name: '이대로 정하기' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '지난달 정리' })).toBeNull());
    const data = current(h).ledger.data!;
    const saved = data.monthEnds.find((m) => m.month === '2026-10')!;
    expect(saved).toMatchObject({
      choice: 'carryover', fillFrom: 'reservoir',
      filled: [{ categoryId: cafe.categoryId, leftover: -30_000 }],
      overKept: [{ categoryId: bus.categoryId, leftover: -10_000 }],
    });
    // 이체는 채운 돈만 한 건 (저수지 → 생활비 통장)
    const fills = data.transfers.filter((t) => t.id.startsWith('monthend:2026-10'));
    expect(fills.map((t) => [t.id, t.fromAccountId, t.amount])).toEqual([['monthend:2026-10:fill', 'demo-acc-reservoir', 30_000]]);
    const living = current(h).ledger.living!;
    const budget = (c: typeof food) => living.items.find((x) => x.categoryId === c.categoryId)!;
    expect([budget(food).carryIn, budget(cafe).carryIn, budget(bus).carryIn]).toEqual([-50_000, 0, 0]);
    expect(budget(food).monthBudget).toBe(budget(food).base - 50_000);
    expect(budget(cafe).monthBudget).toBe(budget(cafe).base);
    expect(budget(bus).monthBudget).toBe(budget(bus).base);
    expect(
      await screen.findByText(
        `${formatWon(leftover)}은 이번 달로 넘겼어요. 넘친 돈 중 50,000원은 이번 달 예산에서 빼고, 30,000원은 저수지에서 채우고, 10,000원은 안 뺐어요`,
      ),
    ).toBeTruthy();

    // 다시 정해도(같은 달) 아무것도 늘지 않아요
    await act(async () => {
      await current(h).ledger.decideMonthEnd('carryover', null, '2026-10', null, { fillKeys: [], fillFrom: 'reservoir' });
    });
    const again = current(h).ledger.data!;
    expect(again.monthEnds.filter((m) => m.month === '2026-10')).toEqual([saved]);
    expect(again.transfers.filter((t) => t.id.startsWith('monthend:2026-10'))).toHaveLength(1);
  });

  it('월말 처리: 창이 저절로 뜨지 않고 한 줄만 보여요. [정리하기]로 펼치고 [접기]로 닫아요', async () => {
    const ledgerStorage = createMemoryStorage();
    await new LocalBackend(ledgerStorage).create(createDemoLedger('2026-10-31', '2026-10-01T00:00:00.000Z'), DEMO_LEDGER_ID);
    const h = renderApp(<MonthEndCard />, { ledgerStorage });
    await startDemo(h);
    const card = await screen.findByRole('region', { name: '지난달 정리' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(card).getByRole('heading', { name: /지난달 생활비가 .+ 남았어요/ })).toBeTruthy();
    expect(within(card).queryByRole('list', { name: '항목별 남은 돈' })).toBeNull();
    const toggle = within(card).getByRole('button', { name: '정리하기' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(within(card).getByRole('list', { name: '항목별 남은 돈' })).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: '접기' }));
    expect(within(card).queryByRole('list', { name: '항목별 남은 돈' })).toBeNull();
    expect(current(h).ledger.pendingMonthEnd).not.toBeNull();
  });
});
