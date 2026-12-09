// @vitest-environment jsdom
/** 여행 화면 '여러 건 붙여넣기': 붙여넣기 → 미리보기 표(고치기) → 한 번에 기록(청구) → 되돌리기. 창 없이 카드 안에서 펼쳐요 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JAPAN_SAMPLE } from '@/domain/_fixtures';
import { chooseScheduleAdd, makeHarness } from '../testHarness';
import { EventsView } from '../EventsView';
import { TripView } from './TripScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/plan/trips',
}));

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

const TRIP = 'demo-trip-jeju';

async function openPaste() {
  const h = makeHarness();
  render(<TripView tripId={TRIP} />, { wrapper: h.Wrapper });
  await waitFor(() => expect(h.probe.ledger?.status).toBe('ready'));
  const toggle = await screen.findByRole('button', { name: '여러 건 붙여넣기' });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  // 창이 아니라 카드 안에서 펼쳐요
  expect(screen.queryByRole('dialog')).toBeNull();
  const panel = screen.getByRole('group', { name: '여러 건 붙여넣기' });
  return { h, panel };
}

function paste(panel: HTMLElement, text: string) {
  fireEvent.change(within(panel).getByLabelText(/붙여넣을 내용/), { target: { value: text } });
  fireEvent.click(within(panel).getByRole('button', { name: '표로 정리하기' }));
}

const summary = () => screen.getByTestId('paste-summary').textContent;

describe('여러 건 붙여넣기 — 여행 화면', () => {
  it('사용자 예시 → 37건 미리보기: 날짜별 소계, 엔은 환율 8.5로 원 금액, 카테고리 짐작, 여행 · 이벤트통장이 골라져 있어요', async () => {
    const { panel } = await openPaste();
    expect((within(panel).getByRole('combobox', { name: /^여행/ }) as HTMLSelectElement).value).toBe(TRIP);
    expect((within(panel).getByRole('combobox', { name: /^통장/ }) as HTMLSelectElement).value).toBe('demo-acc-event');
    paste(panel, JAPAN_SAMPLE);

    // 740,750원 + 5,690엔 × 8.5 (48,365원)
    expect(summary()).toBe('37건 · 합계 789,115원 (엔 8건 포함)');
    expect((within(panel).getByLabelText('환율 (1엔에 몇 원)') as HTMLInputElement).value).toBe('8.5');
    // 여행이 2027년이라 연도도 2027년
    const day25 = within(panel).getByRole('list', { name: /11월 25일.*지출/ });
    expect(within(day25).getAllByRole('listitem')).toHaveLength(8);
    expect(day25.parentElement!.textContent).toContain('8건 · 95,600원');
    const day26 = within(panel).getByRole('list', { name: /11월 26일.*지출/ });
    // 팝콘 400엔 → 3,400원
    expect(day26.textContent).toContain('= 3,400원');
    expect(day26.parentElement!.textContent).toContain('7건 · 173,050원');
    const day27 = within(panel).getByRole('list', { name: /11월 27일.*지출/ });
    // 유자된장 및 선물 2300엔 → 19,550원
    expect(day27.textContent).toContain('= 19,550원');
    expect((within(panel).getByLabelText('롯데리아 날짜') as HTMLInputElement).value).toBe('2027-11-25');

    const cat = (memo: string) => {
      const sel = within(panel).getAllByRole('combobox', { name: `${memo} 카테고리` })[0] as HTMLSelectElement;
      return sel.selectedOptions[0]!.textContent;
    };
    expect(cat('롯데리아')).toBe('식비');
    expect(cat('편의점')).toBe('카페/간식');
    expect(cat('언니 선물')).toBe('경조/선물');
    expect(cat('디즈니 버스비')).toBe('교통');
    expect(cat('프로즌 저니')).toBe('문화/여가');
    expect(cat('돈키호테')).toBe('패션/쇼핑');
    expect(cat('마트')).toBe('카페/간식');
    expect(cat('해리포터 만드라고라')).toBe('패션/쇼핑');
    expect(screen.queryByText(/읽지 못한 줄/)).toBeNull();
  });

  it('미리보기 고치기: 환율 · 금액 · 카테고리 · 빼기(x)가 합계에 바로 들어가요. 환율은 이 기기에 기억해요', async () => {
    const { panel } = await openPaste();
    paste(panel, '11월 25일 수\n롯데리아 13900원\n팝콘 400엔\n음료 5400원');
    expect(summary()).toBe('3건 · 합계 22,700원 (엔 1건 포함)');

    fireEvent.change(within(panel).getByLabelText('환율 (1엔에 몇 원)'), { target: { value: '9.4' } });
    expect(summary()).toBe('3건 · 합계 23,060원 (엔 1건 포함)');
    expect(window.localStorage.getItem('budget:pasteJpyRate')).toBe('9.4');

    fireEvent.change(within(panel).getByLabelText('롯데리아 금액 (원)'), { target: { value: '15000' } });
    expect(summary()).toBe('3건 · 합계 24,160원 (엔 1건 포함)');

    fireEvent.click(within(panel).getByRole('button', { name: '음료 빼기' }));
    expect(summary()).toBe('2건 · 합계 18,760원 (엔 1건 포함)');
    expect(within(panel).getByRole('button', { name: '2건 기록하기' })).toBeTruthy();

    const sel = within(panel).getByRole('combobox', { name: '팝콘 카테고리' }) as HTMLSelectElement;
    const shopping = [...sel.options].find((o) => o.textContent === '패션/쇼핑')!.value;
    fireEvent.change(sel, { target: { value: shopping } });
    expect(sel.value).toBe(shopping);

    // 환율을 지우면 기록할 수 없어요
    fireEvent.change(within(panel).getByLabelText('환율 (1엔에 몇 원)'), { target: { value: '' } });
    expect(within(panel).getByText('환율을 입력해 주세요')).toBeTruthy();
    expect(within(panel).getByText('환율 필요')).toBeTruthy();
  });

  it('기억한 환율이 있으면 그 값으로 열어요', async () => {
    window.localStorage.setItem('budget:pasteJpyRate', '9.1');
    const { panel } = await openPaste();
    paste(panel, '11월 25일\n팝콘 400엔');
    expect((within(panel).getByLabelText('환율 (1엔에 몇 원)') as HTMLInputElement).value).toBe('9.1');
    expect(summary()).toBe('1건 · 합계 3,640원 (엔 1건 포함)');
  });

  it('읽지 못한 줄은 이유와 함께 보여 주고 나머지는 그대로 표에 넣어요', async () => {
    const { panel } = await openPaste();
    paste(panel, '커피 4500원\n11월 25일\n점심 9000원\n그냥 메모');
    expect(summary()).toBe('1건 · 합계 9,000원');
    const problems = within(panel).getByText(/읽지 못한 줄 2개/).closest('div')!;
    expect(problems.textContent).toContain('1번째 줄 ‘커피 4500원’ — 날짜 줄이 먼저 있어야 해요');
    expect(problems.textContent).toContain('4번째 줄 ‘그냥 메모’ — 금액을 찾지 못했어요');
  });

  it('[N건 기록하기]: 한 번에 기록하고 두 번 눌러도 한 번만. 청구(낸 사람) · 여행 · 원 금액으로 들어가고 정산의 줄 돈 · 날짜별에 보여요. [되돌리기]로 묶음을 지워요', async () => {
    const { h, panel } = await openPaste();
    const before = h.probe.ledger!.data!.expenses.length;
    const claimsBefore = h.probe.ledger!.claims?.pending.length ?? 0;
    const payerSel = within(panel).getByRole('combobox', { name: /^낸 사람/ }) as HTMLSelectElement;
    const payer = h.probe.ledger!.claimPayers[1] ?? h.probe.ledger!.claimPayers[0]!;
    fireEvent.change(payerSel, { target: { value: payer } });
    paste(panel, JAPAN_SAMPLE);

    const save = within(panel).getByRole('button', { name: '37건 기록하기' });
    fireEvent.click(save);
    fireEvent.click(save);
    await screen.findByText('37건을 기록했어요');
    // 기록하면 칸을 접어요
    expect(screen.queryByRole('group', { name: '여러 건 붙여넣기' })).toBeNull();

    const data = h.probe.ledger!.data!;
    const added = data.expenses.filter((e) => e.tripId === TRIP && e.date.startsWith('2027-11-'));
    expect(data.expenses.length).toBe(before + 37);
    expect(added).toHaveLength(37);
    expect(new Set(added.map((e) => e.id)).size).toBe(37);
    expect(added.every((e) => e.paidBy === payer && e.accountId === 'demo-acc-event' && !!e.claimDue && !e.deleted)).toBe(true);
    expect(added.reduce((s, e) => s + e.amount, 0)).toBe(789_115);
    expect(added.find((e) => e.memo === '팝콘 (400엔)')).toMatchObject({ amount: 3_400, date: '2027-11-26', tripItem: 'food' });
    expect(added.find((e) => e.memo === '유자된장 및 선물 (2,300엔)')).toMatchObject({ amount: 19_550, tripItem: 'shopping' });
    expect(added.find((e) => e.memo === '돈키호테')).toMatchObject({ amount: 270_000, tripItem: 'shopping' });
    // 정산: 보통 청구와 똑같이 줄 돈에 들어가요
    const pending = h.probe.ledger!.claims!.pending;
    expect(pending.length).toBe(claimsBefore + 37);
    // 여행 쓴 돈 · 낸 돈 목록에도
    await waitFor(() => expect(h.probe.ledger!.trips.find((t) => t.trip.id === TRIP)!.expenses.length).toBe(2 + 37));
    expect(screen.getByRole('heading', { name: /낸 돈 39건/ })).toBeTruthy();

    // 되돌리기: 그 묶음만 지워요
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await screen.findByText('37건을 지웠어요');
    const after = h.probe.ledger!.data!.expenses.filter((e) => added.some((a) => a.id === e.id));
    expect(after.every((e) => e.deleted)).toBe(true);
    expect(h.probe.ledger!.claims?.pending.length ?? 0).toBe(claimsBefore);
    expect(h.probe.ledger!.trips.find((t) => t.trip.id === TRIP)!.expenses).toHaveLength(2);
  });

  it('통장에서 바로 냈어요를 고르면 청구가 아닌 보통 지출이에요', async () => {
    const { h, panel } = await openPaste();
    fireEvent.change(within(panel).getByRole('combobox', { name: /^낸 사람/ }), { target: { value: '' } });
    paste(panel, '11월 25일\n점심 9000원');
    fireEvent.click(within(panel).getByRole('button', { name: '1건 기록하기' }));
    await screen.findByText('1건을 기록했어요');
    const e = h.probe.ledger!.data!.expenses.find((x) => x.memo === '점심' && x.tripId === TRIP)!;
    expect(e.paidBy ?? null).toBeNull();
    expect(window.localStorage.getItem('budget:pastePayer')).toBe('');
  });
});

describe('여러 건 붙여넣기 — 이벤트 화면 머리 [+ 추가 ▾]', () => {
  it('메뉴로 열면 연간 일정 카드 안에서 펼치고 여행을 고를 수 있어요', async () => {
    const h = makeHarness();
    render(<EventsView />, { wrapper: h.Wrapper });
    await waitFor(() => expect(h.probe.ledger?.status).toBe('ready'));
    await screen.findByRole('button', { name: '추가' });
    await waitFor(() => expect(screen.getByRole('button', { name: '추가' }).hasAttribute('disabled')).toBe(false));
    chooseScheduleAdd('여러 건 붙여넣기');
    const panel = await screen.findByRole('group', { name: '여러 건 붙여넣기' });
    expect(screen.queryByRole('dialog')).toBeNull();
    const trip = within(panel).getByRole('combobox', { name: /^여행/ }) as HTMLSelectElement;
    // 여행 중 · 막 다녀온 여행이 없으면 여행 없이
    expect(trip.value).toBe('');
    fireEvent.change(trip, { target: { value: TRIP } });
    paste(panel, '11월 25일\n점심 9000원');
    fireEvent.click(within(panel).getByRole('button', { name: '1건 기록하기' }));
    await screen.findByText('1건을 기록했어요');
    expect(h.probe.ledger!.data!.expenses.find((e) => e.memo === '점심' && e.date === '2027-11-25')!.tripId).toBe(TRIP);
  });
});
