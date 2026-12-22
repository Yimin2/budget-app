// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventsView } from './EventsView';
import { chooseScheduleAdd, headerAddButton, makeHarness, openAllScheduleMonths } from './testHarness';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/plan',
}));

afterEach(cleanup);

async function renderEvents() {
  const h = makeHarness();
  render(<EventsView />, { wrapper: h.Wrapper });
  await screen.findByRole('region', { name: /^연간 일정/ });
  openAllScheduleMonths();
  return h;
}

describe('EventsView — 체험 가계부', () => {
  it('통장 잔액 · 모자라는 달 없이 한눈에(이번 달 · 앞으로 12개월 · 다음 일정) → 연간 일정(쓴 돈 · 나갈 돈 달력) (PLAN 0장)', async () => {
    await renderEvents();
    // 쓴 돈 달력(지난 12개월)과 나갈 돈 달력(앞으로 12개월)이 나란히
    expect(screen.getByRole('list', { name: '지난 12개월 쓴 돈' }).querySelectorAll(':scope > li')).toHaveLength(12);
    expect(screen.getByRole('list', { name: '앞으로 12개월' })).toBeTruthy();
    // 쓴 돈 칸을 누르면 그 달 이벤트 지출이 아래에 펼쳐져요
    const pastList = screen.getByRole('list', { name: '지난 12개월 쓴 돈' });
    const tiles = within(pastList).getAllByRole('button').filter((b) => !(b as HTMLButtonElement).disabled);
    fireEvent.click(tiles[tiles.length - 1]!);
    expect(screen.getAllByRole('list', { name: /쓴 돈$/ }).some((l) => l !== pastList && (l.textContent ?? '').length > 0)).toBe(true);
    const summary = screen.getByRole('region', { name: '이벤트 한눈에' });
    for (const label of ['이번 달 쓴 돈', '앞으로 12개월', '다음 일정']) expect(within(summary).getByText(label)).toBeTruthy();
    expect(summary.textContent).toContain('명절 부모님 용돈');
    expect(summary.textContent).toContain('2,350,000원');
    expect(screen.queryByRole('region', { name: '앞으로 12개월 나갈 돈' })).toBeNull();
    expect(screen.queryByTestId('events-status')).toBeNull();
    expect(screen.queryByRole('heading', { name: '달별 내역' })).toBeNull();
  });

  it('여행 칸: 달력 아래 여행 카드(D-day · 쓴 돈 / 예산 · 미지급 청구), 누르면 지출 · 항목별 · 날마다가 펼쳐져요', async () => {
    await renderEvents();
    const box = screen.getByRole('region', { name: '여행' });
    const card = within(box).getByRole('button', { name: /^제주 여행 D-\d+, 쓴 돈 / });
    expect(card.textContent).toContain('남은');
    expect(card.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(card);
    expect(card.getAttribute('aria-expanded')).toBe('true');
    const detail = within(box).getByRole('region', { name: '제주 여행 자세히' });
    expect(within(detail).getByRole('list', { name: '제주 여행 지출' })).toBeTruthy();
    expect(within(detail).getByRole('list', { name: '날마다 쓴 돈' })).toBeTruthy();
    expect(within(detail).getByRole('link', { name: '여행 화면에서 고치기' }).getAttribute('href')).toBe('/plan/trips?id=demo-trip-jeju');
    // 요약 칸에 다음 여행
    expect(screen.getByRole('region', { name: '이벤트 한눈에' }).textContent).toContain('다음 여행');
  });

  it('여행 칸에 최근 다녀온 여행(120일 안)도 뒤에 보이고, 오래된 여행은 여행 화면으로', async () => {
    const h = await renderEvents();
    await act(async () => {
      await h.probe.ledger!.addTrip({ name: '가짜 부산 여행', startDate: '2026-10-02', endDate: '2026-10-04', budget: 300_000 });
      await h.probe.ledger!.addTrip({ name: '가짜 강릉 여행', startDate: '2025-05-02', endDate: '2025-05-03', budget: 200_000 });
    });
    const box = screen.getByRole('region', { name: '여행' });
    const list = within(box).getByRole('list', { name: '다가오는 · 최근 여행' });
    const names = within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '');
    expect(names.findIndex((n) => n.startsWith('제주 여행'))).toBeLessThan(names.findIndex((n) => n.startsWith('가짜 부산 여행 다녀왔어요')));
    expect(names.some((n) => n.startsWith('가짜 강릉'))).toBe(false);
    expect(within(box).getByRole('link', { name: /지난 여행 1개 더/ })).toBeTruthy();
  });

  it('다가오는 일정은 달별로, 반복 · 작성자 · 카테고리를 함께 보여요', async () => {
    await renderEvents();
    // 일정 7건 1,900,000원 + 제주 여행 남은 예산 450,000원을 날짜순으로 한 목록에
    const card = screen.getByRole('region', { name: '연간 일정 · 8건 235만' });
    const upcoming = within(card).getByRole('region', { name: '다가오는 일정' });
    const jan = within(upcoming).getByRole('list', { name: '2027년 1월' });
    expect(within(jan).getByText('명절 부모님 용돈')).toBeTruthy();
    expect(within(jan).getByText('민지 · 경조/선물')).toBeTruthy();
    // 금액은 만 단위 (정확한 금액은 화면 읽기용 글과 일정 창에)
        expect(within(upcoming).getByRole('button', { name: /^2027년 1월 · 1건 400,000원/ })).toBeTruthy();
    expect(within(jan).getByRole('button', { name: /명절 부모님 용돈/ }).textContent).toContain('40만400,000원');
    // 가까운 6개월(1월 · 2월 · 4월)은 펼쳐 두고, 8월 결혼기념일(매년)은 그 달 줄을 눌러 펼쳐요
    expect(within(upcoming).getByRole('list', { name: '2027년 8월' })).toBeTruthy();
    expect(within(upcoming).getByText('매년')).toBeTruthy();
    // 지난 일정은 없어요
    expect(screen.queryByText(/지난 일정 \d+건/)).toBeNull();
  });

  it('일정 추가: 비우고 누르면 안내, 채우면 목록과 예측에 들어가요', async () => {
    const h = await renderEvents();
    chooseScheduleAdd('새 일정');
    const dialog = await screen.findByRole('region', { name: '일정 추가' });
    fireEvent.click(within(dialog).getByRole('button', { name: '추가하기' }));
    expect(within(dialog).getByText('일정 이름을 입력해 주세요')).toBeTruthy();
    expect(within(dialog).getByText('예상 금액을 입력해 주세요')).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText(/이름/), { target: { value: '지호 돌잔치' } });
    fireEvent.change(within(dialog).getByLabelText(/날짜/), { target: { value: '2026-12-12' } });
    fireEvent.change(within(dialog).getByLabelText(/예상 금액/), { target: { value: '200000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '경조/선물' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: '매년' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '추가하기' }));

    await screen.findByText('‘지호 돌잔치’ 일정을 넣었어요');
    await waitFor(() => expect(screen.queryByRole('region', { name: '일정 추가' })).toBeNull());
    const added = h.probe.ledger!.data!.events.find((e) => e.name === '지호 돌잔치')!;
    expect(added).toMatchObject({
      date: '2026-12-12',
      amount: 200_000,
      repeat: 'yearly',
      categoryId: 'demo-cat-occasion',
    });
    openAllScheduleMonths();
    const dec = within(screen.getByRole('region', { name: '다가오는 일정' })).getByRole('list', { name: '12월' });
    expect(within(dec).getByText('지호 돌잔치')).toBeTruthy();
  });

  it('날짜가 지난 일정: 썼어요(실제 금액) → 지출 기록 + 지난 일정으로', async () => {
    const h = await renderEvents();
    await act(async () => {
      await h.probe.ledger!.addEvent({ date: '2026-11-05', name: '동창 모임', amount: 50_000 });
    });
    const overdue = await screen.findByRole('region', { name: '날짜가 지난 일정 1건' });
    fireEvent.click(within(overdue).getByRole('button', { name: '동창 모임 썼어요' }));

    const dialog = await screen.findByRole('dialog', { name: '‘동창 모임’에 얼마 썼어요?' });
    const amount = within(dialog).getByLabelText(/쓴 금액/) as HTMLInputElement;
    expect(amount.value).toBe('50,000');
    expect((within(dialog).getByLabelText(/쓴 날/) as HTMLInputElement).value).toBe('2026-11-05');
    fireEvent.change(amount, { target: { value: '40000' } });
    expect(within(dialog).getByText(/예상보다 10,000원 덜 썼어요/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));

    await screen.findByText('‘동창 모임’ 40,000원 기록했어요');
    await waitFor(() => expect(screen.queryByRole('region', { name: /날짜가 지난 일정/ })).toBeNull());
    const ev = h.probe.ledger!.data!.events.find((e) => e.name === '동창 모임')!;
    expect(ev.status).toBe('done');
    const spent = h.probe.ledger!.data!.expenses.find((x) => x.eventId === ev.id)!;
    expect(spent).toMatchObject({ amount: 40_000, date: '2026-11-05' });

    const past = screen.getByRole('region', { name: '지난 일정 1건' });
    const toggle = within(past).getByRole('button', { name: /지난 일정 1건/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(within(past).getByText('40,000원')).toBeTruthy();
    expect(within(past).getByText('예상 50,000원')).toBeTruthy();
  });

  it('취소됐어요 → 되돌리기로 다시 예정', async () => {
    const h = await renderEvents();
    await act(async () => {
      await h.probe.ledger!.addEvent({ date: '2026-11-10', name: '회식', amount: 30_000 });
    });
    const overdue = await screen.findByRole('region', { name: '날짜가 지난 일정 1건' });
    fireEvent.click(within(overdue).getByRole('button', { name: '회식 취소됐어요' }));
    await screen.findByText('‘회식’ 일정을 취소로 바꿨어요');
    expect(h.probe.ledger!.data!.events.find((e) => e.name === '회식')!.status).toBe('canceled');

    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(h.probe.ledger!.data!.events.find((e) => e.name === '회식')!.status).toBe('planned'));
    expect(await screen.findByRole('region', { name: '날짜가 지난 일정 1건' })).toBeTruthy();
  });

  it('일정을 눌러 고치고, 지우기는 한 번 더 물어요', async () => {
    const h = await renderEvents();
    const upcoming = screen.getByRole('region', { name: '다가오는 일정' });
    fireEvent.click(within(upcoming).getByRole('button', { name: /지수 결혼식/ }));
    let dialog = await screen.findByRole('dialog', { name: '일정 고치기' });
    const amount = within(dialog).getByLabelText(/예상 금액/) as HTMLInputElement;
    expect(amount.value).toBe('300,000');
    fireEvent.change(amount, { target: { value: '700000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장하기' }));
    await screen.findByText('‘지수 결혼식’ 일정을 고쳤어요');
    expect(h.probe.ledger!.data!.events.find((e) => e.name === '지수 결혼식')!.amount).toBe(700_000);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(within(upcoming).getByRole('button', { name: /지수 결혼식/ }));
    dialog = await screen.findByRole('dialog', { name: '일정 고치기' });
    fireEvent.click(within(dialog).getByRole('button', { name: '지우기' }));
    const confirm = await screen.findByRole('dialog', { name: '일정을 지울까요?' });
    fireEvent.click(within(confirm).getByRole('button', { name: '지우기' }));
    await screen.findByText('‘지수 결혼식’ 일정을 지웠어요');
    expect(h.probe.ledger!.data!.events.find((e) => e.name === '지수 결혼식')!.deleted).toBe(true);
    await waitFor(() => expect(within(upcoming).queryByText('지수 결혼식')).toBeNull());
  });

  it('일정 카드의 여행 줄: 여행 표시 · 쓴 돈 / 예산 · 남은 예산, 누르면 여행 화면, 머리의 [+ 추가 ▾] 메뉴로 여행 추가', async () => {
    const h = await renderEvents();
    const card = screen.getByRole('region', { name: /^연간 일정 · / });
    const link = within(card).getByRole('link', { name: /제주 여행/ });
    expect(link.getAttribute('href')).toBe('/plan/trips?id=demo-trip-jeju');
    expect(link.textContent).toContain('여행');
    expect(link.textContent).toContain('쓴 돈 45만 / 예산 90만');
    expect(link.textContent).toContain('남은 45만');
    // 일정과 함께 떠나는 날의 달에, 날짜순으로
    const febList = within(card).getByRole('list', { name: '2027년 2월' });
    expect(within(febList).getByRole('link', { name: /제주 여행/ })).toBe(link);
    // 링크 이름은 짧게 한 번씩만: 막대는 화면 읽기에서 숨기고 숫자는 이름에 한 번
    expect(within(card).queryByRole('progressbar')).toBeNull();
    expect(link.getAttribute('aria-label')).toMatch(/^제주 여행, .+, 900,000원 중 450,000원 썼어요(, 미리 낸 돈 \d건 포함)?, 남은 예산 450,000원$/);
    // 남은 예산은 한눈에의 '앞으로 12개월' 합계에도 들어가요 (일정 1,900,000 + 여행 450,000)
    expect(screen.getByRole('region', { name: '이벤트 한눈에' }).textContent).toContain('2,350,000원');

    // 머리의 [+ 추가 ▾] 메뉴의 '여행 추가'로 여행 창을 열어요 (카드에는 추가 버튼이 없어요)
    expect(within(card).queryByRole('button', { name: '추가' })).toBeNull();
    const add = headerAddButton();
    expect(add.getAttribute('aria-haspopup')).toBe('menu');
    expect(add.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(add);
    expect(add.getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu', { name: '무엇을 추가할까요' });
    expect(within(menu).getByRole('menuitem', { name: '새 일정' })).toBeTruthy();
    fireEvent.click(within(menu).getByRole('menuitem', { name: '여행 추가' }));
    expect(screen.queryByRole('menu')).toBeNull();
    const dialog = await screen.findByRole('dialog', { name: '여행 추가' });
    fireEvent.click(within(dialog).getByRole('button', { name: '추가하기' }));
    expect(await within(dialog).findByText('여행 이름을 입력해 주세요')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/이름/), { target: { value: '오사카' } });
    fireEvent.change(within(dialog).getByLabelText(/항공/), { target: { value: '400000' } });
    expect(within(dialog).getByText('총예산을 비우면 항목 합 400,000원을 예산으로 잡아요')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '추가하기' }));
    await screen.findByText('‘오사카’ 여행을 추가했어요');
    const added = h.probe.ledger!.trips.find((t) => t.trip.name === '오사카')!;
    expect(added.budget).toBe(400_000);
    await waitFor(() => {
      openAllScheduleMonths();
      expect(within(screen.getByRole('region', { name: /^연간 일정 · / })).getByRole('link', { name: /오사카/ })).toBeTruthy();
    });
    // 미리 낸 돈이 없으면 그 문구와 [펼치기]가 없어요
    const osaka = within(screen.getByRole('region', { name: /^연간 일정 · / })).getByRole('link', { name: /오사카/ });
    expect(osaka.textContent).not.toContain('미리 낸 돈');
    expect(screen.queryByRole('button', { name: '오사카 미리 낸 돈 펼치기' })).toBeNull();
  });

  it('일정이 하나도 없으면 예시와 함께 빈 상태를 보여요', async () => {
    const h = await renderEvents();
    await act(async () => {
      for (const e of h.probe.ledger!.data!.events) await h.probe.ledger!.deleteEvent(e.id);
    });
    expect(await screen.findByText('아직 넣은 일정이 없어요')).toBeTruthy();
    expect(screen.getByText(/결혼식, 명절, 여행처럼 고정비가 아닌 큰 지출을 미리 넣어 두세요/)).toBeTruthy();
    // 다가오는 여행은 빈 상태 아래에 그대로 보여요
    expect(within(screen.getByRole('region', { name: /^연간 일정/ })).getByRole('link', { name: /제주 여행/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '명절' }));
    const dialog = await screen.findByRole('region', { name: '일정 추가' });
    expect((within(dialog).getByLabelText(/이름/) as HTMLInputElement).value).toBe('설날');
    expect(within(dialog).getByRole('radio', { name: '매년' }).getAttribute('aria-checked')).toBe('true');
    expect(within(dialog).getByRole('button', { name: '경조/선물' }).getAttribute('aria-pressed')).toBe('true');
  });
});

