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
import { peekPendingBankFile, pickXlsx, setPendingBankFile } from './pendingFile';

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const row = (date: string, time: string, type: string, major: string, content: string, amount: number): BankCell[] => [
  utc(date), time, type, major, '', content, amount, 'KRW', '테스트카드', null,
];

/** 가짜 뱅크샐러드 시트 (코드로 만든 값) */
function fakeBook(): BankSheet[] {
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
    // 카테고리는 뱅크샐러드 분류 그대로라 고르는 칸이 없어요
    expect(within(panel).queryByRole('list', { name: '카테고리 짝' })).toBeNull();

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

    // 여러 줄 고르는 칸 · 지우기(X)는 없어요 — 줄마다 이벤트 청구 · 빼기만
    expect(within(rowOf(panel, '가짜호텔')).queryByRole('checkbox', { name: '가짜호텔 고르기' })).toBeNull();
    expect(within(rowOf(panel, '가짜호텔')).queryByRole('button', { name: '가짜호텔 지우기' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: '선택한 줄을 이벤트 청구로' })).toBeNull();
    // 여행 숙박은 줄에서 바로 이벤트 청구
    fireEvent.click(within(rowOf(panel, '가짜호텔')).getByRole('checkbox', { name: '가짜호텔 이벤트 청구' }));
    expect((within(rowOf(panel, '가짜호텔')).getByRole('checkbox', { name: '가짜호텔 이벤트 청구' }) as HTMLInputElement).checked).toBe(true);
    // 식비는 줄에서 바로 개인 돈
    fireEvent.click(within(rowOf(panel, '가짜식당')).getByRole('checkbox', { name: '가짜식당 이벤트 청구' }));
    expect(rowOf(panel, '가짜식당').textContent).toContain('내 돈으로 냈어요 · 돌려받아요');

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
    expect(lastBankUpload(stored, ledger.mySpenderKey)).toMatchObject({ at: '2026-11-20', from: '2026-11-16', to: '2026-11-19' });

    // 다시 올리기: 기록한 줄은 이미 있음, 뺀 줄은 지난번에 뺀 것, 하이패스는 늘 빼는 것 → 기록할 것 0건
    fireEvent.click(screen.getByRole('button', { name: '엑셀 올리기' }));
    const again = screen.getByRole('group', { name: '엑셀 내역 올리기' });
    expect(within(again).getByTestId('bank-last-upload').textContent).toContain('마지막으로 올린 날 11/20');
    // 지난번 올린 뒤부터(11/19) 가 기본이라 기간을 처음부터로 넓혀요
    await pick(again);
    fireEvent.change(within(again).getByRole('combobox', { name: '처음 달' }), { target: { value: '' } });
    expect(within(again).getByTestId('bank-summary').textContent).toContain('0건');
    expect(within(again).getByText(/지난번에 올린 그대로라 건너뛰어요/).textContent).toContain('2건');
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

  it('겹치는 기록은 건너뛰고 펼쳐서 따로 기록 · 가계부에 없는 분류는 카테고리로 저절로 더해요', async () => {
    book.sheets = [
      {
        name: '가계부 내역',
        rows: [
          [...BANKSALAD_HEADERS],
          row('2026-11-19', '12:10:00', '지출', '식비', '가짜식당', -9_000),
          row('2026-11-18', '10:00:00', '지출', '없는분류', '가짜회사식당', -6_000),
          row('2026-11-17', '19:00:00', '지출', '식비', '가짜분식', -4_500),
          row('2026-11-16', '19:00:00', '지출', '식비', '가짜식당', -8_000),
        ],
      },
    ];
    const { h, panel } = await openPanel();
    // 빠른 지출로 적어 둔 같은 날 · 같은 금액 (내용은 달라요)
    const me = current(h).ledger.spenders.find((s) => s.key === current(h).ledger.mySpenderKey)!;
    await act(async () => {
      await current(h).ledger.addExpense({ date: '2026-11-17', amount: 4_500, accountId: me.livingAccountId!, categoryId: null, memo: '점심' });
    });
    const summary = await pick(panel);
    expect(summary.textContent).toContain('3건');
    const overlaps = within(panel).getByTestId('bank-overlaps');
    expect(overlaps.textContent).toContain('겹치는 기록 1건');
    fireEvent.click(within(overlaps).getByRole('button', { name: '어떤 기록인지 보기' }));
    const pair = within(overlaps).getByTestId('bank-overlap-row');
    expect(pair.textContent).toContain('가짜분식');
    expect(pair.textContent).toContain('점심');
    fireEvent.click(within(pair).getByRole('button', { name: '따로 기록' }));
    expect(summary.textContent).toContain('4건');
    fireEvent.click(within(pair).getByRole('button', { name: '따로 기록' }));
    expect(summary.textContent).toContain('3건');

    // 가계부에 없는 분류 → 기록할 때 카테고리로 더해요
    expect(within(panel).getByTestId('bank-new-categories').textContent).toBe('새 분류 ‘없는분류’를 가계부 카테고리로 더해요');
    expect(within(rowOf(panel, '가짜회사식당')).queryByRole('combobox', { name: '가짜회사식당 카테고리' })).toBeNull();

    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '3건 기록하기' }));
    });
    expect(await screen.findByText('3건을 기록했어요')).toBeTruthy();
    const stored = await h.local.open(current(h).ledger.ref!).load();
    const made = stored.categories.find((c) => c.name === '없는분류' && !c.deleted)!;
    expect(made).toMatchObject({ id: 'bs:없는분류', icon: 'dots' });
    expect(stored.expenses.find((e) => e.id.startsWith('imp:banksalad:') && e.memo === '가짜회사식당')!.categoryId).toBe(made.id);
    expect(current(h).ledger.pickableCategories.some((c) => c.id === made.id)).toBe(true);
  });

  it('다시 올리면 바뀐 줄은 엑셀대로 고치고, 없어진 줄은 지워요', async () => {
    book.sheets = [
      {
        name: '가계부 내역',
        rows: [
          [...BANKSALAD_HEADERS],
          row('2026-11-19', '12:10:00', '지출', '식비', '가짜식당', -9_000),
          row('2026-11-18', '19:00:00', '지출', '식비', '가짜분식', -4_500),
          row('2026-11-17', '19:00:00', '지출', '식비', '가짜빵집', -3_000),
        ],
      },
    ];
    const { h, panel } = await openPanel();
    await pick(panel);
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '3건 기록하기' }));
    });
    expect(await screen.findByText('3건을 기록했어요')).toBeTruthy();

    // 뱅크샐러드에서 가짜식당 분류를 카페/간식으로 바꾸고, 가짜분식 줄은 지웠어요
    book.sheets = [
      {
        name: '가계부 내역',
        rows: [
          [...BANKSALAD_HEADERS],
          row('2026-11-19', '12:10:00', '지출', '카페/간식', '가짜식당', -9_000),
          row('2026-11-17', '19:00:00', '지출', '식비', '가짜빵집', -3_000),
        ],
      },
    ];
    fireEvent.click(screen.getByRole('button', { name: '엑셀 올리기' }));
    const again = screen.getByRole('group', { name: '엑셀 내역 올리기' });
    await pick(again);
    expect(within(again).getByText('바뀐 줄').parentElement!.textContent).toContain('1건');
    expect(within(again).getByText('없어진 기록').parentElement!.textContent).toContain('1건');
    await act(async () => {
      fireEvent.click(within(again).getByRole('button', { name: '2건 맞추기' }));
    });
    await waitFor(async () => {
      const s = await h.local.open(current(h).ledger.ref!).load();
      const live = s.expenses.filter((e) => e.id.startsWith('imp:banksalad:') && !e.deleted);
      expect(live).toHaveLength(2);
      const cafe = s.categories.find((c) => c.name === '카페/간식')!;
      expect(live.find((e) => e.date === '2026-11-19')!.categoryId).toBe(cafe.id);
      // 지운 줄은 시트에 남아요 (soft delete)
      expect(s.expenses.some((e) => e.date === '2026-11-18' && e.deleted)).toBe(true);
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

describe('엑셀 올리기를 한 번에', () => {
  const xlsx = () => new File(['x'], '뱅샐-2026-11-01~2026-11-20.xlsx');
  const filesDrag = (files: File[]) => ({ dataTransfer: { types: ['Files'], files, dropEffect: 'none' } });

  it('홈에서 고른 파일을 들고 오면 내역에서 판이 열리며 바로 미리보기를 보여요', async () => {
    const file = xlsx();
    setPendingBankFile(file);
    const h = renderApp(<ExpensesScreen />, { couple: true });
    await startDemo(h);
    const panel = await screen.findByRole('group', { name: '엑셀 내역 올리기' });
    expect((await within(panel).findByTestId('bank-summary')).textContent).toContain('4건');
    // 한 번 넘겨받으면 비워요 (다시 들어와도 또 읽지 않게)
    expect(peekPendingBankFile()).toBeNull();
  });

  it('컴퓨터에서 내역 화면 아무 곳에나 엑셀을 끌어다 놓으면 판이 열리며 바로 미리보기를 보여요', async () => {
    const h = renderApp(<ExpensesScreen />, { couple: true });
    await startDemo(h);
    await screen.findByRole('region', { name: '2026년 11월 지출 목록' });
    expect(screen.queryByRole('group', { name: '엑셀 내역 올리기' })).toBeNull();
    const page = screen.getByTestId('expenses-drop');

    fireEvent.dragEnter(page, filesDrag([xlsx()]));
    expect(screen.getByTestId('bank-drop-hint').textContent).toContain('여기에 놓으면');
    await act(async () => {
      fireEvent.drop(page, filesDrag([xlsx()]));
    });
    expect(screen.queryByTestId('bank-drop-hint')).toBeNull();
    const panel = screen.getByRole('group', { name: '엑셀 내역 올리기' });
    expect((await within(panel).findByTestId('bank-summary')).textContent).toContain('4건');
  });

  it('엑셀이 아닌 파일을 놓으면 아무것도 하지 않아요', async () => {
    const h = renderApp(<ExpensesScreen />, { couple: true });
    await startDemo(h);
    await screen.findByRole('region', { name: '2026년 11월 지출 목록' });
    const page = screen.getByTestId('expenses-drop');
    fireEvent.dragEnter(page, filesDrag([new File(['x'], '사진.png')]));
    fireEvent.drop(page, filesDrag([new File(['x'], '사진.png')]));
    expect(screen.queryByRole('group', { name: '엑셀 내역 올리기' })).toBeNull();
  });

  it('pickXlsx: 여러 파일 중 .xlsx 하나만 골라요', () => {
    expect(pickXlsx([new File([''], 'a.png'), new File([''], 'B.XLSX')])?.name).toBe('B.XLSX');
    expect(pickXlsx([new File([''], 'a.csv')])).toBeNull();
    expect(pickXlsx(null)).toBeNull();
  });
});

describe('미리보기에서 금액 · 여행 고치기', () => {
  it('금액을 눌러 고치고, 청구가 아닌 줄도 여행 · 항목에 묶어 기록해요', async () => {
    const { h, panel } = await openPanel();
    await act(async () => {
      await current(h).ledger.addTrip({ name: '가짜여행', startDate: '2026-11-15', endDate: '2026-11-20', budget: 500_000 });
    });
    await pick(panel);

    // 금액 고치기 → 엑셀 금액 안내 · 되돌리기
    fireEvent.click(within(rowOf(panel, '가짜식당')).getByRole('button', { name: '가짜식당 금액 9,000원 고치기' }));
    fireEvent.change(within(rowOf(panel, '가짜식당')).getByLabelText('가짜식당 금액'), { target: { value: '6,000' } });
    fireEvent.click(within(rowOf(panel, '가짜식당')).getByRole('button', { name: '확인' }));
    expect(rowOf(panel, '가짜식당').textContent).toContain('엑셀 9,000원');
    expect(within(rowOf(panel, '가짜식당')).getByRole('button', { name: '가짜식당 금액 6,000원 고치기' })).toBeTruthy();

    // 청구 체크 없이 여행에 묶기 → 항목은 분류로 짐작(숙박), 바꿀 수 있어요
    const trip = current(h).ledger.data!.trips.find((t) => t.name === '가짜여행')!;
    fireEvent.change(within(rowOf(panel, '가짜호텔')).getByRole('combobox', { name: '가짜호텔 여행' }), { target: { value: trip.id } });
    const item = within(rowOf(panel, '가짜호텔')).getByRole('combobox', { name: '가짜호텔 여행 항목' }) as HTMLSelectElement;
    expect(item.value).toBe('stay');
    fireEvent.change(within(rowOf(panel, '가짜식당')).getByRole('combobox', { name: '가짜식당 여행' }), { target: { value: trip.id } });
    fireEvent.change(within(rowOf(panel, '가짜식당')).getByRole('combobox', { name: '가짜식당 여행 항목' }), { target: { value: 'tour' } });

    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '4건 기록하기' }));
    });
    expect(await screen.findByText('4건을 기록했어요')).toBeTruthy();
    const stored = await h.local.open(current(h).ledger.ref!).load();
    const find = (memo: string) => stored.expenses.find((e) => e.id.startsWith('imp:banksalad:') && e.memo.startsWith(memo))!;
    expect(find('가짜식당')).toMatchObject({ amount: 6000, tripId: trip.id, tripItem: 'tour' });
    expect(find('가짜호텔')).toMatchObject({ amount: 120_000, tripId: trip.id, tripItem: 'stay' });
    expect(find('가짜카페').tripId ?? null).toBeNull();
  });
});

describe('여행 기간 한꺼번에 묶기', () => {
  it('여행 기간에 쓴 줄을 버튼 하나로 묶고, 다시 누르면 풀어요', async () => {
    const { h, panel } = await openPanel();
    await act(async () => {
      await current(h).ledger.addTrip({ name: '가짜여행', startDate: '2026-11-16', endDate: '2026-11-18', budget: 500_000 });
    });
    await pick(panel);
    const trip = current(h).ledger.data!.trips.find((t) => t.name === '가짜여행')!;
    const tripOf = (name: string) => (within(rowOf(panel, name)).getByRole('combobox', { name: `${name} 여행` }) as HTMLSelectElement).value;

    fireEvent.click(within(panel).getByRole('button', { name: '‘가짜여행’ 기간 3건 여행에 묶기' }));
    expect(tripOf('가짜호텔')).toBe(trip.id);
    expect(tripOf('하이패스')).toBe(trip.id);
    expect(tripOf('가짜카페')).toBe(trip.id);
    expect(tripOf('가짜식당')).toBe(''); // 11/19 는 기간 밖
    expect((within(rowOf(panel, '가짜호텔')).getByRole('combobox', { name: '가짜호텔 여행 항목' }) as HTMLSelectElement).value).toBe('stay');

    fireEvent.click(within(panel).getByRole('button', { name: '‘가짜여행’ 묶음 풀기 (3건)' }));
    expect(tripOf('가짜호텔')).toBe('');
  });
});
