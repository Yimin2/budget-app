// @vitest-environment jsdom
/* 지출 기록 창 — 한 줄로 기록 · 자동 완성 · 가벼운 창 (부부 체험 예시, 로그인 = 민지) */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLedger } from '@/state';
import { makeHarness } from '../../_home/testUtils';
import { ExpenseDialog } from './ExpenseDialog';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const MINJI = 'demo-acc-living-minji';

beforeEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    // 무시
  }
});
afterEach(cleanup);

function WhenReady({ children }: { children: React.ReactNode }) {
  return useLedger().status === 'ready' ? <>{children}</> : null;
}

async function openNew() {
  const h = makeHarness({ couple: true });
  const onClose = vi.fn();
  await act(async () => {
    render(
      <WhenReady>
        <ExpenseDialog onClose={onClose} />
      </WhenReady>,
      { wrapper: h.Wrapper },
    );
  });
  const dialog = await screen.findByRole('dialog', { name: '지출 기록' });
  const input = within(dialog).getByRole('combobox', { name: '한 줄로 기록' }) as HTMLInputElement;
  return { h, dialog, input, onClose };
}

const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });

describe('지출 기록 창 — 한 줄로 기록', () => {
  it("'점심 12000' → Enter: 오늘 · 나(민지) · 내 생활비 통장 · 지난번 같은 내용의 카테고리(식비)로 기록하고 [되돌리기]", async () => {
    const { h, dialog, input, onClose } = await openNew();
    // 창을 열면 한 줄 입력에 바로 포커스, 휴대폰은 글자 키보드
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.getAttribute('inputmode')).toBe('text');
    expect(input.placeholder).toBe('예: 점심 12000 · 스타벅스 4500 카페');
    // 가벼운 창: 날짜 · 통장 · 금액 칸은 접혀 있어요
    expect(within(dialog).queryByLabelText(/^날짜/)).toBeNull();
    expect(within(dialog).queryByLabelText(/^통장/)).toBeNull();
    expect(within(dialog).queryByLabelText(/^금액/)).toBeNull();
    // 추천 카테고리 3개 + [더 보기 (N)]
    const chips = within(within(dialog).getByRole('group', { name: '카테고리' })).getAllByRole('button');
    expect(chips).toHaveLength(4);
    expect(chips[3]!.textContent).toMatch(/^더 보기 \(\d+\)$/);

    type(input, '점심 12000');
    expect(within(dialog).getByRole('status').textContent).toBe('미리 보기: 점심 · 12,000원 · 식비');
    expect(within(dialog).getByRole('button', { name: '식비' }).getAttribute('aria-pressed')).toBe('true');

    const before = h.probe.ledger!.data!.expenses.length;
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    await screen.findByText('점심 12,000원 기록했어요');
    expect(screen.getByRole('button', { name: '되돌리기' })).toBeTruthy();
    const data = h.probe.ledger!.data!;
    expect(data.expenses).toHaveLength(before + 1);
    const added = data.expenses.find((e) => e.memo === '점심' && e.amount === 12_000)!;
    expect(added).toMatchObject({ date: '2026-11-20', accountId: MINJI, categoryId: 'demo-cat-food' });
    expect(added.paidBy ?? null).toBeNull();
    expect(added.tripId ?? null).toBeNull();
    expect(onClose).toHaveBeenCalled();
  });

  it('금액 없이 Enter 면 기록하지 않고 알려 줘요, 카테고리 칩을 직접 고르면 한 줄을 고쳐도 그대로', async () => {
    const { h, dialog, input } = await openNew();
    const before = h.probe.ledger!.data!.expenses.length;
    type(input, '운동화');
    expect(within(dialog).getByRole('status').textContent).toBe('미리 보기: 운동화 · 금액을 적어 주세요');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await within(dialog).findByText('금액을 입력해 주세요')).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(h.probe.ledger!.data!.expenses).toHaveLength(before);

    fireEvent.click(within(dialog).getByRole('button', { name: '카페/간식' }));
    type(input, '점심 9000');
    // 직접 고른 카테고리가 이겨요
    expect(within(dialog).getByRole('status').textContent).toBe('미리 보기: 점심 · 9,000원 · 카페/간식');
  });

  it('자동 완성: 한 글자부터 나의 최근 지출을 보여 주고, ↓ + Enter · 누르기로 내용 · 금액 · 카테고리를 채워요 (적은 금액은 그대로)', async () => {
    const { dialog, input } = await openNew();
    type(input, '커');
    const list = within(dialog).getByRole('listbox', { name: '최근에 쓴 지출' });
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe(list.id);
    const options = within(list).getAllByRole('option');
    expect(options.length).toBeGreaterThan(0);
    expect(options.length).toBeLessThanOrEqual(5);
    expect(options[0]!.textContent).toBe('커피 · 4,500 · 카페/간식');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]!.id);
    expect(options[0]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('커피 4500');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(within(dialog).getByRole('status').textContent).toBe('미리 보기: 커피 · 4,500원 · 카페/간식');

    // 금액을 먼저 적었으면 그 금액을 지켜요 (누르기)
    type(input, '커 3000');
    fireEvent.click(within(within(dialog).getByRole('listbox')).getAllByRole('option')[0]!);
    expect(input.value).toBe('커피 3000');
    expect(within(dialog).getByRole('status').textContent).toBe('미리 보기: 커피 · 3,000원 · 카페/간식');

    // Esc 는 목록만 닫고 창은 그대로
    type(input, '커');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('dialog', { name: '지출 기록' })).toBeTruthy();
  });

  it('[생활비 · 용돈 · 이벤트]: 내 생활비 항목은 생활비, 이벤트 카테고리는 이벤트, 그 밖은 용돈 · 개인 돈이면 이벤트로 잠가요', async () => {
    const { h, dialog, input } = await openNew();
    const group = within(dialog).getByRole('radiogroup', { name: '어느 돈으로 썼나요' });
    const picked = () => within(group).getByRole('radio', { checked: true }).textContent;
    // 한 줄 화면에서 바로 보여요 (저수지는 [더 보기]를 펼쳤을 때만)
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['생활비', '용돈', '이벤트']);
    type(input, '점심 12000');
    expect(picked()).toBe('생활비');
    expect(within(dialog).getByText('식비는 생활비 항목이라 생활비로 골라 뒀어요')).toBeTruthy();
    type(input, '꽃 30000 선물');
    expect(picked()).toBe('이벤트');
    type(input, '게임 9000 미분류');
    expect(picked()).toBe('용돈');
    expect(within(dialog).getByText('미분류는 생활비 항목이 아니라 용돈으로 골라 뒀어요')).toBeTruthy();
    // 직접 바꾸면 그대로 기록해요
    fireEvent.click(within(group).getByRole('radio', { name: '생활비' }));
    expect(picked()).toBe('생활비');
    fireEvent.click(within(group).getByRole('radio', { name: '용돈' }));

    // 개인 돈으로 냈어요 → 이벤트로 잠가요 ([더 보기]를 열지 않아도 보여요)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /개인 돈으로 냈어요/ }));
    expect(picked()).toBe('이벤트');
    expect((within(group).getByRole('radio', { name: '용돈' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /개인 돈으로 냈어요/ }));
    expect(picked()).toBe('용돈');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));
    });
    await screen.findByText('게임 9,000원 기록했어요');
    expect(h.probe.ledger!.data!.expenses.find((e) => e.memo === '게임')).toMatchObject({ accountId: 'demo-acc-allowance-minji' });
  });

  it('새 기록은 한 줄 입력이 기본이고, 개인 돈 · 여행은 [더 보기] 밖에 보여요. 날짜 · 일정은 접혀 있어요', async () => {
    const { dialog } = await openNew();
    const extras = within(dialog).getByTestId('quick-extras');
    expect(within(extras).getByRole('checkbox', { name: /개인 돈으로 냈어요/ })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '더 보기' }).getAttribute('aria-expanded')).toBe('false');
    expect(within(dialog).queryByLabelText(/^날짜/)).toBeNull();
    // 예시 가계부의 여행도 같은 줄에서 골라요 (펼치지 않아도)
    const trip = within(extras).getByRole('combobox', { name: /^여행/ }) as HTMLSelectElement;
    expect(within(trip).getAllByRole('option').length).toBeGreaterThan(1);
    expect(within(dialog).getAllByRole('combobox', { name: /^여행/ })).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: '더 보기' }));
    expect(within(dialog).getAllByRole('combobox', { name: /^여행/ })).toHaveLength(1);
  });

  it('[더 보기]를 누르면 같은 창 안에서 날짜 · 금액 칸과 저수지가 펼쳐지고, 카테고리 없는 지출은 용돈이에요', async () => {
    const { h, dialog, input } = await openNew();
    const more = within(dialog).getByRole('button', { name: '더 보기' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(within(dialog).getByRole('button', { name: '접기' }).getAttribute('aria-expanded')).toBe('true');
    expect((within(dialog).getByLabelText(/^날짜/) as HTMLInputElement).value).toBe('2026-11-20');
    // 통장 목록 대신 [생활비 · 용돈 · 이벤트] — 생활비 항목이 아닌(카테고리 없는) 지출은 내 용돈, 저수지는 펼쳤을 때만
    const group = within(dialog).getByRole('radiogroup', { name: '어느 돈으로 썼나요' });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['생활비', '용돈', '이벤트', '저수지']);
    expect(within(group).getByRole('radio', { checked: true }).textContent).toBe('용돈');
    expect(within(dialog).queryByLabelText(/^통장/)).toBeNull();
    expect(within(dialog).getByLabelText(/^금액/)).toBeTruthy();
    // 개인 돈 칸은 [더 보기] 밖 한 줄에 하나만 있어요
    expect(within(dialog).getAllByRole('checkbox', { name: /개인 돈으로 냈어요/ })).toHaveLength(1);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);

    // 금액 칸(숫자 키패드)으로 적어도 돼요
    type(input, '택시');
    fireEvent.change(within(dialog).getByLabelText(/^금액/), { target: { value: '15000' } });
    expect(within(dialog).getByRole('status').textContent).toBe('미리 보기: 택시 · 15,000원');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));
    });
    await screen.findByText('택시 15,000원 기록했어요');
    expect(h.probe.ledger!.data!.expenses.find((e) => e.memo === '택시')).toMatchObject({ amount: 15_000, accountId: 'demo-acc-allowance-minji' });
    expect(JSON.parse(window.localStorage.getItem('budget:quickEntryLast')!)).toEqual({ accountId: null, categoryId: null });
  });

  it('고치는 지출은 전체 칸 그대로 (한 줄 입력 · [더 보기] 없음)', async () => {
    const h = makeHarness({ couple: true });
    await act(async () => {
      render(<WhenReady>{null}</WhenReady>, { wrapper: h.Wrapper });
    });
    await waitFor(() => expect(h.probe.ledger?.status).toBe('ready'));
    const saved = h.probe.ledger!.data!.expenses.find((e) => !e.deleted && e.memo === '커피')!;
    cleanup();
    const h2 = makeHarness({ couple: true });
    await act(async () => {
      render(
        <WhenReady>
          <ExpenseDialog expense={saved} onClose={() => {}} />
        </WhenReady>,
        { wrapper: h2.Wrapper },
      );
    });
    const dialog = await screen.findByRole('dialog', { name: '지출 고치기' });
    expect(within(dialog).queryByRole('combobox', { name: '한 줄로 기록' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '더 보기' })).toBeNull();
    expect((within(dialog).getByLabelText(/^금액/) as HTMLInputElement).value).toBe('4,500');
    expect(within(dialog).getByLabelText(/^날짜/)).toBeTruthy();
    expect(within(dialog).getByLabelText(/^통장/)).toBeTruthy();
    expect((within(dialog).getByLabelText(/내용/) as HTMLInputElement).value).toBe('커피');
    expect(within(dialog).getByRole('button', { name: '저장하기' })).toBeTruthy();
  });
});
