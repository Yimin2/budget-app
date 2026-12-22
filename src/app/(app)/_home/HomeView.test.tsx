// @vitest-environment jsdom
/** 홈 = 이벤트 청구 (PLAN 0장, 2026-12-13 시안): 줄 돈 · 사람 카드 → 정산 칸 → [보냈어요] · 미지급 / 지급 완료 · [청구 기록] */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatWon } from '@/domain';
import { HomeView } from './HomeView';
import { makeHarness } from './testUtils';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

afterEach(cleanup);

async function renderHome() {
  const h = makeHarness({ couple: true });
  await act(async () => {
    render(<HomeView />, { wrapper: h.Wrapper });
  });
  await screen.findByRole('region', { name: '청구할 것' });
  return h;
}

async function addClaim(h: ReturnType<typeof makeHarness>, memo: string, amount: number) {
  const ledger = h.probe.ledger!;
  const event = ledger.accountByRole('event')!;
  const me = ledger.spenders.find((s) => s.key === ledger.mySpenderKey) ?? ledger.spenders[0]!;
  await act(async () => {
    await ledger.addExpense({ date: '2026-11-18', amount, accountId: event.id, categoryId: null, memo, paidBy: me.name });
  });
  return me.name;
}

describe('홈 — 이벤트 청구', () => {
  it('줄 돈 합계 · 사람 카드 · 미지급 목록을 보여 주고, 생활비 항목은 없어요', async () => {
    const h = await renderHome();
    const payer = await addClaim(h, '가짜 케이크', 35_000);
    const summary = screen.getByRole('region', { name: '이벤트통장에서 줄 돈' });
    expect(summary.textContent).toContain('미지급');
    await waitFor(() => expect(screen.getByRole('list', { name: '사람마다 줄 돈' }).textContent).toContain(payer));
    const list = screen.getByRole('region', { name: '청구할 것' });
    const row = within(list).getAllByTestId('claim-row').find((r) => r.textContent?.includes('가짜 케이크'))!;
    expect(row.textContent).toContain(formatWon(35_000));
    expect(row.textContent).toContain(payer);
    expect(screen.queryByRole('region', { name: '항목별 생활비' })).toBeNull();
    expect(screen.getByTestId('claims-upload-line').textContent).toContain('#청구');
  });

  it('사람 카드를 누르면 정산 칸이 열리고, [보냈어요] → 지급 완료로 옮기고 [취소]로 되돌려요', async () => {
    const h = await renderHome();
    const payer = await addClaim(h, '가짜 꽃다발', 20_000);
    const card = await screen.findByRole('button', { name: new RegExp(`^${payer}에게 .+ 정산하기$`) });
    // 카드에서 무엇을 줄 돈인지 바로 보여요
    expect(card.textContent).toContain('가짜 꽃다발');
    fireEvent.click(card);
    expect(card.getAttribute('aria-pressed')).toBe('true');
    const panel = screen.getByRole('region', { name: '정산' });
    expect(within(panel).getByRole('heading', { name: `${payer}에게 보낼 돈` })).toBeTruthy();
    expect(within(panel).getByRole('checkbox', { name: '가짜 꽃다발 넣기' })).toHaveProperty('checked', true);
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '보냈어요' }));
    });
    const list = screen.getByRole('region', { name: '청구할 것' });
    await waitFor(() => expect(within(list).queryByText('가짜 꽃다발')).toBeNull());
    expect(within(panel).getByRole('status').textContent).toContain('보냈다고 기록했어요');

    fireEvent.click(screen.getByRole('radio', { name: /^지급 완료/ }));
    const paid = screen.getByRole('region', { name: '지급 완료' });
    await act(async () => {
      fireEvent.click(within(paid).getByRole('button', { name: '가짜 꽃다발 보낸 것 취소' }));
    });
    fireEvent.click(screen.getByRole('radio', { name: /^미지급/ }));
    await waitFor(() => expect(within(screen.getByRole('region', { name: '청구할 것' })).getByText('가짜 꽃다발')).toBeTruthy());
  });

  it('[청구 기록]은 그 자리에서 이벤트 청구 기록 창을 열어요', async () => {
    await renderHome();
    fireEvent.click(screen.getByRole('button', { name: '청구 기록' }));
    expect(await screen.findByRole('dialog', { name: '이벤트 청구 기록' })).toBeTruthy();
  });

  it('청구는 달마다 묶이고, 표에서 여러 줄을 고르면 정산 칸에 합계가 모여 한 번에 보내요', async () => {
    const h = await renderHome();
    await addClaim(h, '가짜 풍선', 10_000);
    await addClaim(h, '가짜 초', 5_000);
    const list = screen.getByRole('region', { name: '청구할 것' });
    const month = within(list).getAllByTestId('claim-month').find((m) => m.textContent?.includes('2026년 11월'))!;
    expect(within(month).getByText('가짜 풍선')).toBeTruthy();
    fireEvent.click(within(list).getByRole('checkbox', { name: '가짜 풍선 고르기' }));
    fireEvent.click(within(list).getByRole('checkbox', { name: '가짜 초 고르기' }));
    const panel = screen.getByRole('region', { name: '정산' });
    expect(within(panel).getByTestId('settle-total').textContent).toBe(formatWon(15_000));
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '보냈어요' }));
    });
    await waitFor(() => expect(within(list).queryByText('가짜 풍선')).toBeNull());
    expect(within(list).queryByText('가짜 초')).toBeNull();
    expect(screen.queryByRole('region', { name: '고른 청구' })).toBeNull();
  });

  it('[전체 고르기]는 밑(오래된 것)부터 예산의 이벤트 금액(60만)이 넘지 않게 골라요', async () => {
    const h = await renderHome();
    await addClaim(h, '가짜 큰 선물', 650_000);
    await addClaim(h, '가짜 작은 선물', 40_000);
    const list = screen.getByRole('region', { name: '청구할 것' });
    fireEvent.click(within(list).getByRole('button', { name: '전체 고르기' }));
    const total = Number(within(screen.getByRole('region', { name: '정산' })).getByTestId('settle-total').textContent!.replace(/[^0-9]/g, ''));
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(600_000);
    fireEvent.click(within(list).getByRole('button', { name: '고르기 풀기' }));
    expect(screen.queryByRole('region', { name: '고른 청구' })).toBeNull();
  });

  it('한도는 예산의 이벤트 금액이고, 예산을 고치면 같이 바뀌어요. 다 골라 보내도 막지 않아요', async () => {
    const h = await renderHome();
    await addClaim(h, '가짜 큰 선물', 550_000);
    await addClaim(h, '가짜 작은 선물', 40_000);
    const line = h.probe.ledger!.data!.budgetLines!.find((l) => l.groupId === 'demo-bg-event')!;
    const list = screen.getByRole('region', { name: '청구할 것' });
    const panel = () => screen.getByRole('region', { name: '정산' });
    fireEvent.click(within(list).getByRole('button', { name: '전체 고르기' }));
    expect(panel().textContent).toContain('이벤트 예산 600,000원까지');
    fireEvent.click(within(list).getByRole('button', { name: '고르기 풀기' }));
    await act(async () => {
      await h.probe.ledger!.setBudgetLineAmount(line.id, 2_000_000, h.probe.ledger!.today.slice(0, 7), 'monthly');
    });
    const count = h.probe.ledger!.claims!.pending.length;
    fireEvent.click(within(list).getByRole('button', { name: '전체 고르기' }));
    expect(panel().textContent).toContain('이벤트 예산 2,000,000원까지');
    expect(panel().textContent).toContain(`${count}건`);
    fireEvent.click(within(panel()).getByRole('button', { name: '보냈어요' }));
    await waitFor(() => expect(h.probe.ledger!.claims!.pending).toHaveLength(0));
  });

  it('종류를 고르면 그 종류만 보이고 골라져요. 보내면 나머지는 미지급에 남아요', async () => {
    const h = await renderHome();
    const ledger = h.probe.ledger!;
    const event = ledger.accountByRole('event')!;
    const me = ledger.spenders.find((s) => s.key === ledger.mySpenderKey) ?? ledger.spenders[0]!;
    await act(async () => {
      await ledger.addTrip({ name: '가짜 섬', startDate: '2026-12-01', endDate: '2026-12-03', budget: 500_000, items: {}, memo: '' });
    });
    const trip = h.probe.ledger!.data!.trips.find((t) => t.name === '가짜 섬')!;
    await act(async () => {
      await h.probe.ledger!.addExpense({ date: '2026-11-18', amount: 90_000, accountId: event.id, categoryId: null, memo: '가짜 배표', paidBy: me.name, tripId: trip.id });
    });
    await addClaim(h, '가짜 케이크', 35_000);
    const kinds = screen.getByRole('group', { name: '무엇에 쓴 돈' });
    fireEvent.click(within(kinds).getByRole('button', { name: /가짜 섬/ }));
    const list = screen.getByRole('region', { name: '청구할 것' });
    expect(within(list).getAllByTestId('claim-row')).toHaveLength(1);
    const panel = screen.getByRole('region', { name: '정산' });
    expect(within(panel).getByTestId('settle-total').textContent).toBe(formatWon(90_000));
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '보냈어요' }));
    });
    await waitFor(() => expect(within(list).getByText('가짜 케이크')).toBeTruthy());
    expect(within(list).queryByText('가짜 배표')).toBeNull();
    expect(within(kinds).queryByRole('button', { name: /가짜 섬/ })).toBeNull();
  });

  it('보낼 돈 아래에 그 사람의 받는 계좌를 적어 두면 계속 보이고 [복사]가 생겨요', async () => {
    const h = await renderHome();
    const payer = await addClaim(h, '가짜 꽃', 20_000);
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${payer}에게 .+ 정산하기$`) }));
    const panel = screen.getByRole('region', { name: '정산' });
    fireEvent.click(within(panel).getByRole('button', { name: `${payer} 받는 통장 적기` }));
    fireEvent.change(within(panel).getByLabelText('은행 · 계좌번호'), { target: { value: '예시은행 000-11-2222' } });
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '저장' }));
    });
    expect(await within(panel).findByRole('button', { name: `${payer} 계좌번호 복사` })).toBeTruthy();
    expect(h.probe.ledger!.data!.settings.claimAccounts).toEqual({ [payer]: '예시은행 000-11-2222' });
  });

  it('같은 날 따로 보낸 것은 지급 완료에서 다른 묶음이에요. 저수지에서 빌린 묶음만 취소하고 되돌릴 수 있어요', async () => {
    const h = await renderHome();
    const L = () => h.probe.ledger!;
    await addClaim(h, '가짜 빌린 선물', 50_000);
    await act(async () => {
      await L().borrowAndSettleClaims(L().claims!.pending.filter((c) => c.expense.memo === '가짜 빌린 선물').map((c) => c.expense.id));
    });
    await addClaim(h, '가짜 그냥 선물', 40_000);
    await act(async () => {
      await L().settleClaims(L().claims!.pending.filter((c) => c.expense.memo === '가짜 그냥 선물').map((c) => c.expense.id), L().today);
    });
    fireEvent.click(screen.getByRole('radio', { name: /^지급 완료/ }));
    const batch = (memo: string) => screen.getAllByTestId('paid-batch').find((b) => b.textContent!.includes(memo));
    expect(batch('가짜 빌린 선물')!.textContent).toContain('저수지에서 빌림');
    expect(batch('가짜 그냥 선물')!.textContent).toContain('이벤트통장');
    expect(batch('가짜 그냥 선물')).not.toBe(batch('가짜 빌린 선물'));
    const loan = L().settlement!.loan.balance;

    fireEvent.click(within(batch('가짜 빌린 선물')!).getByRole('button', { name: /통째로 취소$/ }));
    await waitFor(() => expect(batch('가짜 빌린 선물')).toBeUndefined());
    expect(batch('가짜 그냥 선물')).toBeTruthy();
    expect(L().settlement!.loan.balance).toBe(loan - 50_000);

    fireEvent.click(await screen.findByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(batch('가짜 빌린 선물')?.textContent).toContain('저수지에서 빌림'));
    expect(L().settlement!.loan.balance).toBe(loan);
  });

  it('저수지를 고르고 보내면 지급 완료로 넘어가고 저수지에 갚을 돈 줄에 쌓여요', async () => {
    const h = await renderHome();
    expect(h.probe.ledger!.settlement?.reservoirAccountId).toBeTruthy();
    const payer = await addClaim(h, '가짜 축의금', 50_000);
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${payer}에게 .+ 정산하기$`) }));
    const panel = screen.getByRole('region', { name: '정산' });
    expect(within(panel).queryByRole('button', { name: /복사$/ })).toBeNull();
    // 통장 잔액은 앱이 모르니 '얼마 모자라요' 안내도 없어요
    expect(panel.textContent).not.toContain('모자라');
    await act(async () => {
      fireEvent.click(within(panel).getByRole('radio', { name: '저수지에서 보내기' }));
    });
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: '저수지 돈으로 보냈어요' }));
    });
    await waitFor(() => expect(panel.textContent).toContain('저수지에서 빌려 보냈어요'));
    const line = await screen.findByRole('region', { name: '저수지에 갚을 돈' });
    expect(Number(within(line).getByTestId('loan-balance').textContent!.replace(/\D/g, ''))).toBeGreaterThanOrEqual(50_000);

    // 갚은 금액은 직접 적어요 (앱이 잔액으로 정하지 않아요)
    fireEvent.click(within(line).getByRole('button', { name: '이번 달 갚았어요' }));
    fireEvent.change(within(line).getByRole('textbox', { name: '이번 달 저수지에 갚은 금액' }), { target: { value: '20000' } });
    await act(async () => {
      fireEvent.click(within(line).getByRole('button', { name: '저장' }));
    });
    await waitFor(() => expect(within(line).getByRole('button', { name: /^이번 달 20,000원 갚은 기록 되돌리기$/ })).toBeTruthy());
  });
});
