// @vitest-environment jsdom
/* 사람별 생활비 (PLAN 4-13 · 4-14): 부부 체험 예시로 홈 · 이벤트 청구 기록 · 고칠 때 누가 썼나요 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLedger } from '@/state';
import { ExpenseDialog } from '../history/_expenses/ExpenseDialog';
import { HomeView } from './HomeView';
import { makeHarness } from './testUtils';

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

beforeEach(() => nav.push.mockReset());
afterEach(cleanup);

const MINJI = 'demo-acc-living-minji';
const JUNHO = 'demo-acc-living-junho';

/** 가계부를 다 불러온 뒤에 그려요 (기록 창은 데이터가 있을 때만 열려요) */
function WhenReady({ children }: { children: React.ReactNode }) {
  return useLedger().status === 'ready' ? <>{children}</> : null;
}

async function renderWith(ui: React.ReactElement) {
  const h = makeHarness({ couple: true });
  await act(async () => {
    render(<WhenReady>{ui}</WhenReady>, { wrapper: h.Wrapper });
  });
  return h;
}

describe('홈 — 사람별 항목별 생활비', () => {
  it('기본은 로그인한 사람(민지)의 항목별 생활비, 준호로 바꿔 볼 수 있어요. 오늘 써도 되는 돈 · 자주 쓰는 지출은 없어요', async () => {
    const h = await renderWith(<HomeView />);
    await screen.findByRole('region', { name: '항목별 생활비 · 민지' });
    expect(h.probe.ledger!.myLivingAccountId).toBe(MINJI);
    expect(screen.queryByRole('region', { name: /써도 되는 돈/ })).toBeNull();
    expect(screen.queryByRole('region', { name: '자주 쓰는 지출' })).toBeNull();
    const source = screen.getByTestId('home-source');
    expect(source.textContent).toContain('엑셀 올리기');
    const switcher = within(source).getByRole('radiogroup', { name: '누구 생활비를 볼까요' });
    expect(within(switcher).getByRole('radio', { name: '민지 (나)' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(switcher).getByRole('radio', { name: '준호' }));
    expect(await screen.findByRole('region', { name: '항목별 생활비 · 준호' })).toBeTruthy();
  });
});

describe('이벤트 청구 기록 창', () => {
  it('새 기록은 개인 돈으로 낸 이벤트 청구(낸 사람 = 나, 이벤트통장). 고치는 지출은 그 통장 주인이 골라져 있어요', async () => {
    const h = await renderWith(<ExpenseDialog onClose={() => {}} />);
    const dialog = await screen.findByRole('dialog', { name: '이벤트 청구 기록' });
    expect((within(dialog).getByRole('checkbox', { name: /개인 돈으로 냈어요/ }) as HTMLInputElement).checked).toBe(true);
    expect(within(dialog).queryByRole('group', { name: '누가 썼나요?' })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^금액/), { target: { value: '52000' } });
    fireEvent.change(within(dialog).getByLabelText(/내용/), { target: { value: '선물 테스트' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));
    });
    const event = h.probe.ledger!.accountByRole('event')!.id;
    await waitFor(() => expect(h.probe.ledger!.data!.expenses.find((e) => e.memo === '선물 테스트')).toMatchObject({ accountId: event, paidBy: '민지' }));
    cleanup();

    const saved = h.probe.ledger!.data!.expenses.find((e) => e.memo === '선물 테스트')!;
    await renderWith(<ExpenseDialog expense={{ ...saved, paidBy: null, accountId: JUNHO }} onClose={() => {}} />);
    const edit = await screen.findByRole('dialog', { name: '지출 고치기' });
    const who = within(edit).getByRole('group', { name: '누가 썼나요?' });
    await waitFor(() => expect(within(who).getByRole('button', { name: '준호' }).getAttribute('aria-pressed')).toBe('true'));
  });
});
