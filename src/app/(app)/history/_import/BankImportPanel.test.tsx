// @vitest-environment jsdom
/** 내역 › 엑셀 올리기: 파일 고르기 → 미리보기(빼기 · 다시 넣기 · 개인 돈) → 기록 → 다시 올리기. 엑셀 읽기는 가짜 시트로 바꿔요 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BANKSALAD_HEADERS, lastBankUpload, type BankCell, type BankSheet } from '@/domain';
import { current, renderApp, startDemo } from '../../_components/__tests__/harness';

const nav = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  usePathname: () => '/history',
  useSearchParams: () => nav.params,
}));

const book = vi.hoisted(() => ({ sheets: [] as BankSheet[] }));
vi.mock('./readWorkbook', () => ({ readWorkbook: async () => book.sheets }));

import { ExpensesScreen } from '../_expenses/ExpensesScreen';

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** 가짜 뱅크샐러드 시트 (코드로 만든 값) */
function fakeBook(): BankSheet[] {
  const row = (date: string, time: string, type: string, major: string, content: string, amount: number): BankCell[] => [
    utc(date), time, type, major, '', content, amount, 'KRW', '테스트카드', null,
  ];
  return [
    {
      name: '가계부 내역',
      rows: [
        [...BANKSALAD_HEADERS],
        row('2026-11-19', '12:10:00', '지출', '식비', '가짜식당', -9_000),
        row('2026-11-18', '08:30:00', '지출', '교통', '하이패스', -12_300),
        row('2026-11-17', '19:00:00', '지출', '카페/간식', '가짜카페', -4_500),
        row('2026-11-16', '14:00:00', '지출', '여행/숙박', '가짜호텔', -120_000),
        row('2026-11-15', '09:00:00', '이체', '카드대금', '테스트카드', -500_000),
        row('2026-11-14', '09:00:00', '수입', '급여', '가짜회사', 3_000_000),
      ],
    },
  ];
}

beforeEach(() => {
  nav.params = new URLSearchParams();
  book.sheets = fakeBook();
});
afterEach(cleanup);

async function openPanel() {
  const h = renderApp(<ExpensesScreen />, { couple: true });
  await startDemo(h);
  await screen.findByRole('region', { name: '2026년 11월 지출 목록' });
  fireEvent.click(screen.getByRole('button', { name: '엑셀 올리기' }));
  const panel = screen.getByRole('group', { name: '엑셀 내역 올리기' });
  return { h, panel };
}

async function pick(panel: HTMLElement) {
  const input = within(panel).getByLabelText('엑셀 파일') as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['x'], '뱅샐-2026-11-01~2026-11-20.xlsx')] } });
  });
  return within(panel).findByTestId('bank-summary');
}

const rowOf = (panel: HTMLElement, name: string) =>
  within(panel).getAllByTestId('bank-row').find((li) => li.textContent?.includes(name))!;

describe('엑셀 내역 올리기', () => {
  it('미리보기 → 빼기 · 다시 넣기 · 개인 돈 → 기록하고, 다시 올리면 이미 있음 · 지난번에 뺀 것', async () => {
    const { h, panel } = await openPanel();
    expect(within(panel).getByTestId('bank-last-upload').textContent).toContain('아직 올린 적이 없어요');
    const summary = await pick(panel);
    // 지출 4건만 (카드대금 · 급여는 묶음으로 빼 둬요)
    expect(summary.textContent).toContain('4건');
    expect(within(panel).getByRole('button', { name: '카드대금 1건' }).getAttribute('aria-pressed')).toBe('false');
    expect(within(panel).getByRole('button', { name: '급여 1건' })).toBeTruthy();
    // 카테고리 짝: 식비 → 식비 (짐작)
    const foodMap = within(panel).getByRole('combobox', { name: '식비 카테고리' }) as HTMLSelectElement;
    expect(foodMap.selectedOptions[0]!.textContent).toBe('식비');

    // 줄 빼기 → 회색 + 다시 넣기, 뺀 것 1건
    fireEvent.click(within(rowOf(panel, '가짜카페')).getByRole('button', { name: '가짜카페 빼기' }));
    expect(within(panel).getByTestId('bank-excluded-count').textContent).toBe('뺀 것 1건');
    expect(summary.textContent).toContain('3건');
    fireEvent.click(within(rowOf(panel, '가짜카페')).getByRole('button', { name: '가짜카페 다시 넣기' }));
    expect(within(panel).getByTestId('bank-excluded-count').textContent).toBe('뺀 것 0건');
    fireEvent.click(within(rowOf(panel, '가짜카페')).getByRole('button', { name: '가짜카페 빼기' }));

    // ‘하이패스’ 전부 빼기 + 앞으로도 늘 빼기
    fireEvent.click(within(rowOf(panel, '하이패스')).getByRole('button', { name: '하이패스 더 빼기' }));
    fireEvent.click(within(panel).getByRole('button', { name: '‘하이패스’ 전부 빼기' }));
    const rules = within(panel).getByRole('list', { name: '늘 빼는 것' });
    expect(rules.textContent).toContain('‘하이패스’ 내용');
    fireEvent.click(within(rules).getByRole('checkbox', { name: '앞으로도 늘 빼기' }));
    expect(within(panel).getByTestId('bank-excluded-count').textContent).toBe('뺀 것 2건');

    // 여행 숙박은 고르기 → 선택한 줄을 이벤트 청구로
    fireEvent.click(within(rowOf(panel, '가짜호텔')).getByRole('checkbox', { name: '가짜호텔 고르기' }));
    fireEvent.click(within(panel).getByRole('button', { name: '선택한 줄을 이벤트 청구로' }));
    expect((within(rowOf(panel, '가짜호텔')).getByRole('checkbox', { name: '가짜호텔 개인 돈으로 냈어요' }) as HTMLInputElement).checked).toBe(true);
    // 식비는 줄에서 바로 개인 돈
    fireEvent.click(within(rowOf(panel, '가짜식당')).getByRole('checkbox', { name: '가짜식당 개인 돈으로 냈어요' }));
    expect(rowOf(panel, '가짜식당').textContent).toContain('이벤트 · 돌려받아요');

    const record = within(panel).getByRole('button', { name: '2건 기록하기' });
    await act(async () => {
      fireEvent.click(record);
    });
    expect(await screen.findByText('2건을 기록했어요')).toBeTruthy();

    const ledger = current(h).ledger;
    const stored = await h.local.open(ledger.ref!).load();
    const imported = stored.expenses.filter((e) => e.id.startsWith('imp:banksalad:') && !e.deleted);
    expect(imported).toHaveLength(2);
    const event = ledger.accountByRole('event')!.id;
    const me = ledger.spenders.find((s) => s.key === ledger.mySpenderKey)!;
    for (const e of imported) expect(e).toMatchObject({ accountId: event, paidBy: me.name });
    expect(ledger.claims!.pending.filter((c) => c.expense.id.startsWith('imp:banksalad:'))).toHaveLength(2);
    const prefs = stored.settings.bankImport!;
    expect(prefs.skipped).toHaveLength(1);
    expect(prefs.rules).toEqual([{ kind: 'content', value: '하이패스' }]);
    expect(prefs.map['식비']).toBeTruthy();
    expect(lastBankUpload(stored, ledger.mySpenderKey)).toMatchObject({ at: '2026-11-20', from: '2026-11-16', to: '2026-11-19' });

    // 다시 올리기: 기록한 줄은 이미 있음, 뺀 줄은 지난번에 뺀 것, 하이패스는 늘 빼는 것 → 기록할 것 0건
    fireEvent.click(screen.getByRole('button', { name: '엑셀 올리기' }));
    const again = screen.getByRole('group', { name: '엑셀 내역 올리기' });
    expect(within(again).getByTestId('bank-last-upload').textContent).toContain('마지막으로 올린 날 11/20');
    // 지난번 올린 뒤부터(11/19) 가 기본이라 기간을 처음부터로 넓혀요
    await pick(again);
    fireEvent.change(within(again).getByRole('combobox', { name: '처음 달' }), { target: { value: '' } });
    expect(within(again).getByTestId('bank-summary').textContent).toContain('0건');
    expect(within(again).getByText(/지난번에 올린 줄이라 건너뛰어요/).textContent).toContain('2건');
    const rememberedBtn = within(again).getByRole('button', { name: '지난번에 뺀 것 1건' });
    fireEvent.click(rememberedBtn);
    fireEvent.click(within(again).getByRole('button', { name: '가짜카페 다시 넣기' }));
    expect(within(again).getByTestId('bank-summary').textContent).toContain('1건');
    await act(async () => {
      fireEvent.click(within(again).getByRole('button', { name: '1건 기록하기' }));
    });
    await waitFor(async () => {
      const s = await h.local.open(current(h).ledger.ref!).load();
      expect(s.expenses.filter((e) => e.id.startsWith('imp:banksalad:') && !e.deleted)).toHaveLength(3);
      expect(s.settings.bankImport!.skipped).toEqual([]);
    });
  });

  it('모르는 파일이면 알기 쉬운 오류를 보여요', async () => {
    book.sheets = [{ name: 'Sheet1', rows: [['일자', '금액'], ['2026-11-01', 1000]] }];
    const { panel } = await openPanel();
    const input = within(panel).getByLabelText('엑셀 파일') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['x'], 'other.xlsx')] } });
    });
    expect((await within(panel).findByRole('alert')).textContent).toContain('뱅크샐러드에서 내보낸 엑셀 파일이 아니에요');
  });
});
