// @vitest-environment jsdom
/** 이벤트 화면 '일정' 카드: 일정 · 여행을 날짜순 한 목록(가까운 3개 달 + [N건 더]) · 화면 머리 [+ 추가 ▾] 메뉴 · 기록에서 찾은 일 안내 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlannedEvent, TripStatus } from '@/domain';
import { EventsView } from './EventsView';
import { scheduleGroups } from './ScheduleCard';
import { chooseScheduleAdd, headerAddButton, makeHarness, openAllScheduleMonths } from './testHarness';
import type { EventSections } from './selectors';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/plan',
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const TODAY = '2026-11-20';
const ev = (id: string, date: string, amount: number) => ({ id, date, amount, name: id }) as PlannedEvent;
const trip = (id: string, startDate: string, phase: TripStatus['phase'], remaining: number) =>
  ({ trip: { id, name: id, startDate, endDate: startDate }, phase, remaining, budget: 900_000, spent: 900_000 - remaining }) as TripStatus;

describe('scheduleGroups', () => {
  const sections: EventSections = {
    overdue: [],
    past: [],
    total: 3,
    upcoming: [
      { month: '2026-12', events: [ev('a', '2026-12-05', 100_000), ev('b', '2026-12-25', 100_000)], total: 200_000 },
      { month: '2027-05', events: [ev('c', '2027-05-08', 200_000)], total: 200_000 },
    ],
  } as EventSections;

  it('여행을 떠나는 날의 달에 날짜순으로 섞고, 금액은 남은 예산(넘었으면 0) · 지난 여행은 빼요', () => {
    const groups = scheduleGroups(
      sections,
      [trip('jeju', '2027-02-20', 'upcoming', 450_000), trip('busan', '2026-12-05', 'upcoming', -10_000), trip('old', '2026-03-01', 'past', 0)],
      TODAY,
    );
    expect(groups.map((g) => g.month)).toEqual(['2026-12', '2027-02', '2027-05']);
    expect(groups[0]!.entries.map((e) => (e.kind === 'event' ? e.event.id : `trip:${e.trip.trip.id}`))).toEqual(['a', 'trip:busan', 'b']);
    expect(groups[0]!.total).toBe(200_000);
    expect(groups[1]!.total).toBe(450_000);
  });

  it('여행 중이라 떠난 날이 지났으면 이번 달 맨 앞에', () => {
    const groups = scheduleGroups(sections, [trip('now', '2026-11-18', 'ongoing', 100_000)], TODAY);
    expect(groups[0]!.month).toBe('2026-11');
    expect(groups[0]!.entries[0]).toMatchObject({ kind: 'trip', date: TODAY });
  });
});

async function renderCard(opts: { open?: boolean } = {}) {
  const h = makeHarness();
  render(<EventsView />, { wrapper: h.Wrapper });
  const card = await screen.findByRole('region', { name: /^연간 일정 · / });
  if (opts.open !== false) openAllScheduleMonths();
  return { h, card, add: headerAddButton() };
}

/** 작년 12월 기록 → '기록에서 찾기' 제안 1건 */
async function withSuggestion(h: ReturnType<typeof makeHarness>) {
  await act(async () => {
    await h.probe.ledger!.addExpense({ date: '2025-12-08', amount: 120_000, accountId: 'demo-acc-event', categoryId: null, memo: '하늘 생신' });
  });
  await screen.findByText('지난 기록에서 매년 반복되는 일 1건을 찾았어요');
}

const itemNames = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((el) => el.getAttribute('data-item-id'));

describe('일정 카드', () => {
  it('카드에는 추가 버튼이 없고 화면 머리의 [+ 추가 ▾] 하나', async () => {
    const { card, add } = await renderCard();
    expect(within(card).getByRole('heading', { level: 2 }).textContent).toMatch(/^연간 일정 · \d+건 .+만$/);
    expect(within(card).queryByRole('button', { name: '추가' })).toBeNull();
    expect(card.contains(add)).toBe(false);
    // 여행 칸의 [+ 여행 추가] 카드 말고는 추가 버튼이 머리 하나뿐이에요
    expect(screen.getAllByRole('button', { name: /추가/ }).filter((b) => b.textContent?.trim() !== '여행 추가')).toHaveLength(1);
    expect(within(card).queryByRole('button', { name: '매년 일정 한 번에 등록' })).toBeNull();
    expect(within(card).queryByRole('button', { name: /^기록에서 찾기/ })).toBeNull();
    expect(add.getAttribute('aria-haspopup')).toBe('menu');
    expect(add.getAttribute('aria-expanded')).toBe('false');
  });

  it('연간 일정: 왼쪽 쓴 돈 · 오른쪽 나갈 돈 12칸 달력, 처음엔 이번 달만 펼쳐 두고 칸을 눌러 펼쳐요', async () => {
    const { card } = await renderCard({ open: false });
    const upcoming = within(card).getByRole('region', { name: '다가오는 일정' });
    const year = within(upcoming).getByRole('list', { name: '앞으로 12개월' });
    const past = within(upcoming).getByRole('list', { name: '지난 12개월 쓴 돈' });
    // 일정 없는 달도 칸으로 모두 보여요 (12칸, 그 뒤는 [›]로)
    expect(year.querySelectorAll(':scope > li')).toHaveLength(12);
    expect(past.querySelectorAll(':scope > li')).toHaveLength(12);
    // 범위에 해가 바뀌는 곳까지 적어요
    expect(upcoming.textContent).toContain('2027년');
    // 다른 달은 접혀 있어요: 결혼기념일은 그 달 칸을 누르면 일정 줄이 펼쳐져요
    expect(within(upcoming).queryByRole('button', { name: /결혼기념일/ })).toBeNull();
    const closed = within(year)
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-expanded') === 'false');
    const far = closed[closed.length - 1]!;
    fireEvent.click(far);
    expect(far.getAttribute('aria-expanded')).toBe('true');
    expect(within(upcoming).getByRole('button', { name: /결혼기념일/ })).toBeTruthy();
  });

  it('두 달력은 12개월씩 따로 넘겨요: 쓴 돈은 지난해로, 나갈 돈은 다음 해로, [지금으로]로 돌아와요', async () => {
    const { h, card } = await renderCard({ open: false });
    await act(async () => {
      await h.probe.ledger!.addExpense({ date: '2025-03-08', amount: 77_000, accountId: 'demo-acc-event', categoryId: null, memo: '가짜 돌잔치' });
    });
    const upcoming = within(card).getByRole('region', { name: '다가오는 일정' });
    expect(within(upcoming).getByRole('button', { name: '쓴 돈 다음 12개월' })).toHaveProperty('disabled', true);
    fireEvent.click(within(upcoming).getByRole('button', { name: '쓴 돈 이전 12개월' }));
    const older = within(upcoming).getByRole('list', { name: /부터 12개월 쓴 돈$/ });
    const march = within(older).getByRole('button', { name: /^2025년 3월 쓴 돈 · 1건/ });
    fireEvent.click(march);
    expect(within(upcoming).getByText('가짜 돌잔치')).toBeTruthy();
    fireEvent.click(within(upcoming).getAllByRole('button', { name: '지금으로' })[0]!);
    expect(within(upcoming).getByRole('list', { name: '지난 12개월 쓴 돈' })).toBeTruthy();

    expect(within(upcoming).getByRole('button', { name: '나갈 돈 이전 12개월' })).toHaveProperty('disabled', true);
    fireEvent.click(within(upcoming).getByRole('button', { name: '나갈 돈 다음 12개월' }));
    expect(within(upcoming).getByRole('list', { name: /^\d{4}년 \d+월부터 12개월$/ })).toBeTruthy();
  });
});

describe('이벤트 화면 머리 [+ 추가 ▾] 메뉴', () => {
  it('누르면 버튼에 붙은 메뉴(창 아님)가 열리고 첫 항목에 포커스, 다시 누르거나 바깥을 누르면 닫혀요', async () => {
    const { card, add } = await renderCard();
    fireEvent.click(add);
    expect(add.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
    const menu = screen.getByRole('menu', { name: '무엇을 추가할까요' });
    expect(add.getAttribute('aria-controls')).toBe(menu.id);
    // 찾은 기록이 없으면 '기록에서 찾기'는 없어요
    expect(itemNames(menu)).toEqual(['event', 'trip', 'annual']);
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: '새 일정' }));
    // 항목마다 한 줄 설명
    expect(within(menu).getByRole('menuitem', { name: '새 일정' }).getAttribute('aria-describedby')).toBeTruthy();
    expect(within(menu).getByText('결혼식 · 생신처럼 한 번 있는 일')).toBeTruthy();
    expect(within(menu).getByText('기간 · 예산을 정하고 지출을 묶어요')).toBeTruthy();
    expect(within(menu).getByText('설 · 추석 · 생신 · 어버이날')).toBeTruthy();
    fireEvent.click(add);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(add.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(add);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('키보드: ↓ · ↑ (돌아가요) · Home · End 로 옮기고 Esc 는 닫고 버튼으로, Enter · Space 로 골라요', async () => {
    const { card, add } = await renderCard();
    add.focus();
    fireEvent.keyDown(add, { key: 'ArrowUp' });
    let menu = screen.getByRole('menu');
    const item = (name: string) => within(menu).getByRole('menuitem', { name });
    expect(document.activeElement).toBe(item('매년 일정 한 번에 등록'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('새 일정'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('여행 추가'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item('매년 일정 한 번에 등록'));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(item('새 일정'));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(item('매년 일정 한 번에 등록'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(add);

    fireEvent.keyDown(add, { key: 'ArrowDown' });
    menu = screen.getByRole('menu');
    expect(document.activeElement).toBe(item('새 일정'));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(within(card).getByRole('region', { name: '매년 일정 한 번에 등록' })).toBeTruthy();

    fireEvent.keyDown(add, { key: 'ArrowDown' });
    menu = screen.getByRole('menu');
    fireEvent.keyDown(document.activeElement!, { key: ' ' });
    expect(await screen.findByRole('region', { name: '일정 추가' })).toBeTruthy();
  });

  it('새 일정 → 그 자리에 일정 추가 칸, 여행 추가 → 여행 추가 창', async () => {
    const { card } = await renderCard();
    chooseScheduleAdd('새 일정');
    expect(await screen.findByRole('region', { name: '일정 추가' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(within(screen.getByRole('region', { name: '일정 추가' })).getByRole('button', { name: '닫기' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '일정 추가' })).toBeNull());
    chooseScheduleAdd('여행 추가');
    expect(await screen.findByRole('dialog', { name: '여행 추가' })).toBeTruthy();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('매년 일정 · 기록에서 찾기 N건 → 카드 안에서 펼치고(한 번에 하나), [닫기]로 접어요', async () => {
    const { h, card, add } = await renderCard();
    await withSuggestion(h);
    fireEvent.click(add);
    const menu = screen.getByRole('menu');
    expect(itemNames(menu)).toEqual(['event', 'trip', 'annual', 'recurring']);
    expect(within(menu).getByRole('menuitem', { name: /^기록에서 찾기,\s?1건$/ })).toBeTruthy();
    expect(within(menu).getByText('지난 지출에서 매년 반복되는 일 추천')).toBeTruthy();
    fireEvent.keyDown(menu, { key: 'Escape' });

    chooseScheduleAdd('매년 일정 한 번에 등록');
    expect(within(card).getByRole('region', { name: '매년 일정 한 번에 등록' })).toBeTruthy();
    chooseScheduleAdd(/^기록에서 찾기/);
    expect(within(card).queryByRole('region', { name: '매년 일정 한 번에 등록' })).toBeNull();
    const recurring = within(card).getByRole('region', { name: '매년 돌아오는 일' });
    expect(recurring.parentElement!.contains(document.activeElement)).toBe(true);
    fireEvent.click(within(card).getByRole('button', { name: '매년 돌아오는 일 닫기' }));
    expect(within(card).queryByRole('region', { name: '매년 돌아오는 일' })).toBeNull();
    expect(document.activeElement).toBe(add);
  });
});

describe('일정 카드 — 기록에서 찾은 일 안내', () => {
  it('찾은 게 있으면 목록 위에 안내, [보기]는 기록에서 찾기를 펼쳐요', async () => {
    const { h, card } = await renderCard();
    expect(within(card).queryByText(/매년 반복되는 일 \d+건을 찾았어요/)).toBeNull();
    await withSuggestion(h);
    fireEvent.click(within(card).getByRole('button', { name: '보기' }));
    expect(within(card).getByRole('region', { name: '매년 돌아오는 일' })).toBeTruthy();
    // 펼쳐 있는 동안은 안내를 숨겨요
    expect(within(card).queryByText('지난 기록에서 매년 반복되는 일 1건을 찾았어요')).toBeNull();
  });

  it('[닫기]하면 이 기기에 기억해 다시 열어도 보이지 않아요', async () => {
    const { h, card } = await renderCard();
    await withSuggestion(h);
    fireEvent.click(within(card).getByRole('button', { name: '매년 반복되는 일 안내 닫기' }));
    expect(within(card).queryByText('지난 기록에서 매년 반복되는 일 1건을 찾았어요')).toBeNull();
    expect(window.localStorage.getItem('budget:recurringHintDismissed')).toBe('1');
    // 메뉴의 '기록에서 찾기'는 그대로
    chooseScheduleAdd(/^기록에서 찾기/);
    expect(within(card).getByRole('region', { name: '매년 돌아오는 일' })).toBeTruthy();
    cleanup();
    const again = await renderCard();
    await withSuggestion(again.h).catch(() => undefined);
    expect(screen.queryByText('지난 기록에서 매년 반복되는 일 1건을 찾았어요')).toBeNull();
  });

  it('저장소를 못 써도 안내는 보이고 [닫기]는 이번 화면에서만 닫혀요', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { h, card } = await renderCard();
    await withSuggestion(h);
    fireEvent.click(within(card).getByRole('button', { name: '매년 반복되는 일 안내 닫기' }));
    expect(within(card).queryByText('지난 기록에서 매년 반복되는 일 1건을 찾았어요')).toBeNull();
  });
});

describe('일정 카드 — 여행 줄', () => {
  it('여행 달에 한 줄: 쓴 돈 / 예산 · 미리 낸 돈 N건 포함 · 막대 · 남은 예산, [펼치기]로 여행 전 지출과 여행 화면 링크', async () => {
    const { h, card } = await renderCard();
    const trips = within(card).getAllByRole('link', { name: /^제주 여행,/ });
    expect(trips).toHaveLength(1);
    const link = trips[0]!;
    const trip = h.probe.ledger!.trips.find((t) => t.trip.name === '제주 여행')!;
    const pre = trip.expenses.filter((e) => e.date < trip.trip.startDate);
    expect(pre.length).toBeGreaterThan(0);
    expect(link.textContent).toContain(`쓴 돈 45만 / 예산 90만 · 미리 낸 돈 ${pre.length}건 포함`);
    expect(link.textContent).toContain('남은 45만');
    // 미리 낸 지출은 일정 목록에 따로 나오지 않아요
    for (const e of pre) expect(within(card).queryByText(e.memo)).toBeNull();

    const toggle = within(card).getByRole('button', { name: '제주 여행 미리 낸 돈 펼치기' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('제주 여행 미리 낸 돈 접기');
    expect(screen.queryByRole('dialog')).toBeNull();
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(within(panel).getByRole('heading', { name: /여행 전 \(미리 낸 돈\)/ })).toBeTruthy();
    const rows = within(panel).getAllByRole('listitem');
    expect(rows).toHaveLength(pre.length);
    expect(rows[0]!.textContent).toContain(pre[0]!.memo);
    expect(within(panel).getByText('제주 숙소 예약금').closest('li')!.textContent).toMatch(/150,000원$/);
    expect(within(panel).getByRole('link', { name: /자세히는 여행 화면/ }).getAttribute('href')).toBe('/plan/trips?id=demo-trip-jeju');
    fireEvent.click(toggle);
    expect(document.getElementById(panel.id)).toBeNull();
  });

  it('미리 낸 청구는 누가 냈는지와 정산 상태(줄 돈 → 지급함)를 보여요', async () => {
    const { h, card } = await renderCard();
    const trip = h.probe.ledger!.trips.find((t) => t.trip.name === '제주 여행')!;
    await act(async () => {
      await h.probe.ledger!.addExpense({
        date: '2026-11-10',
        amount: 200_000,
        accountId: 'demo-acc-event',
        categoryId: null,
        memo: '렌터카 예약',
        tripId: trip.trip.id,
        tripItem: 'transport',
        paidBy: '민지',
        claimAccountId: 'demo-acc-living',
      } as never);
    });
    const link = within(card).getByRole('link', { name: /^제주 여행,/ });
    await waitFor(() => expect(link.textContent).toContain('쓴 돈 65만 / 예산 90만'));
    fireEvent.click(within(card).getByRole('button', { name: '제주 여행 미리 낸 돈 펼치기' }));
    const row = within(card).getByText('렌터카 예약').closest('li')!;
    expect(row.textContent).toContain('민지 냄');
    expect(row.textContent).toContain('줄 돈');
    expect(row.textContent).toContain('200,000원');
  });
});
