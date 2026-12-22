// @vitest-environment jsdom
/* 한 달 예산표 (2026-12): [이체하기] 보냈어요 체크 · [예산 정하기] 항목 고치기 (이번 달만 · 매달) */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { current, renderApp, startDemo } from '../_components/__tests__/harness';

const nav = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => nav.router, usePathname: () => '/budget' }));

import { addMonths, budgetMonthPlan, monthOf } from '@/domain';
import BudgetPage from './page';

afterEach(cleanup);

describe('예산 — 한 달 예산표', () => {
  it('[이체하기]: 월급날마다 고른 묶음과 남는 돈(저수지), 체크하면 보냈어요로 남아요', async () => {
    const h = renderApp(<BudgetPage />, { couple: true });
    await startDemo(h);
    const day21 = screen.getByRole('region', { name: /^21일\s*민지 월급날/ });
    expect(day21.textContent).toContain('320만');
    expect(within(day21).getByRole('checkbox', { name: '저수지 남는 돈 92만 보냈어요' })).toBeTruthy();
    const day25 = screen.getByRole('region', { name: /^25일\s*준호 월급날/ });
    expect(within(day25).getByRole('checkbox', { name: '저수지 남는 돈 113만 보냈어요' })).toBeTruthy();
    const box = within(day21).getByRole('checkbox', { name: '생활비 민지 43만 보냈어요' });
    fireEvent.click(box);
    await waitFor(() => expect((box as HTMLInputElement).checked).toBe(true));
    const month = monthOf(current(h).ledger.today);
    expect(current(h).ledger.data!.budgetSent!.find((s) => s.id === `sent:${month}:demo-bg-living:민지`)?.deleted).toBe(false);
    expect(within(day21).getByText(/5개 중 1개 보냈어요/)).toBeTruthy();
    fireEvent.click(within(day21).getByRole('button', { name: '생활비 민지 항목 보기' }));
    expect(within(day21).getByText('이 중 고정비 23만 · 쓸 수 있는 돈 20만')).toBeTruthy();
  });

  it('[이체하기]: 받는 통장을 누르면 고치고, 묶음을 고쳐도 남아요. 저수지는 두 월급날에 같이 나와요', async () => {
    const h = renderApp(<BudgetPage />, { couple: true });
    await startDemo(h);
    const day21 = screen.getByRole('region', { name: /^21일\s*민지 월급날/ });
    const day25 = screen.getByRole('region', { name: /^25일\s*준호 월급날/ });
    fireEvent.click(within(day21).getByRole('button', { name: '생활비 민지 받는 통장 예시은행 000-000-000001 고치기' }));
    const form = within(day21).getByRole('form', { name: '생활비 민지 받는 통장' });
    fireEvent.change(within(form).getByLabelText('은행 · 계좌번호'), { target: { value: ' 예시은행 0099 ' } });
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    await within(day21).findByText('예시은행 0099');
    expect(within(day21).getByText('예시은행 000-000-000002')).toBeTruthy();

    fireEvent.click(within(day25).getByRole('button', { name: /^저수지 남는 돈 받는 통장/ }));
    const f2 = within(day25).getByRole('form', { name: '저수지 남는 돈 받는 통장' });
    fireEvent.change(within(f2).getByLabelText('은행 · 계좌번호'), { target: { value: '예시증권 77' } });
    fireEvent.click(within(f2).getByRole('button', { name: '저장' }));
    await within(day21).findByText('예시증권 77');

    fireEvent.click(screen.getByRole('radio', { name: '예산 정하기' }));
    fireEvent.click(screen.getByRole('button', { name: '생활비 묶음 고치기' }));
    fireEvent.click(within(screen.getByRole('form', { name: '생활비 묶음 고치기' })).getByRole('button', { name: '저장' }));
    await screen.findByText('묶음을 고쳤어요');
    expect(current(h).ledger.data!.budgetGroups!.find((g) => g.id === 'demo-bg-living')?.accounts).toEqual({ 민지: '예시은행 0099', 준호: '예시은행 000-000-000002' });
  });

  it('[이체하기]: [복사]는 계좌번호만 복사하고, 월급날이 지났는데 안 보낸 돈은 며칠 지났는지 알려요', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const h = renderApp(<BudgetPage />, { couple: true, now: new Date(2026, 10, 22, 10, 0, 0) });
    await startDemo(h);
    const day21 = screen.getByRole('region', { name: /^21일\s*민지 월급날/ });
    fireEvent.click(within(day21).getByRole('button', { name: '생활비 민지 계좌번호 복사' }));
    await screen.findByText('계좌번호를 복사했어요');
    expect(writeText).toHaveBeenCalledWith('000-000-000001');
    expect(within(day21).getByText('하루 지났어요 · 5개 남았어요')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: /^25일/ })).getByText(/3일 남았어요/)).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('[이번 달로]는 다른 달에서만 보이고, 누르면 이번 달로 돌아와요', async () => {
    const h = renderApp(<BudgetPage />, { couple: true });
    await startDemo(h);
    expect(screen.queryByRole('button', { name: '이번 달로' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '이전 달' }));
    fireEvent.click(screen.getByRole('button', { name: '이번 달로' }));
    expect(screen.queryByRole('button', { name: '이번 달로' })).toBeNull();
  });

  it('[예산 정하기]: 이번 달만 바꾸면 다음 달은 그대로, 매달 바꾸면 지난달은 그대로', async () => {
    const h = renderApp(<BudgetPage />, { couple: true });
    await startDemo(h);
    fireEvent.click(screen.getByRole('radio', { name: '예산 정하기' }));
    const invest = screen.getByRole('region', { name: /투자/ });
    fireEvent.click(within(invest).getByRole('button', { name: '주식 함께 70만 고치기' }));
    const form = within(invest).getByRole('form', { name: '주식 고치기' });
    fireEvent.change(within(form).getByLabelText('금액'), { target: { value: '500000' } });
    fireEvent.click(within(form).getByRole('radio', { name: '이번 달만' }));
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    await screen.findByText('주식 고쳤어요');
    const month = monthOf(current(h).ledger.today);
    const total = (m: string) => budgetMonthPlan(current(h).ledger.data!, m).outs.find((g) => g.group.id === 'demo-bg-invest')!.total;
    expect(total(month)).toBe(600_000);
    expect(total(addMonths(month, 1))).toBe(800_000);

    fireEvent.click(within(invest).getByRole('button', { name: '주택청약 함께 10만 고치기' }));
    const form2 = within(invest).getByRole('form', { name: '주택청약 고치기' });
    fireEvent.change(within(form2).getByLabelText('금액'), { target: { value: '200000' } });
    fireEvent.click(within(form2).getByRole('button', { name: '저장' }));
    await screen.findByText('주택청약 고쳤어요');
    expect(total(month)).toBe(700_000);
    expect(total(addMonths(month, 1))).toBe(900_000);
    expect(total(addMonths(month, -1))).toBe(800_000);
  });

  it('[예산 정하기]: 항목 추가 · 지우기 (지난 달에는 남아요)', async () => {
    const h = renderApp(<BudgetPage />, { couple: true });
    await startDemo(h);
    fireEvent.click(screen.getByRole('radio', { name: '예산 정하기' }));
    const event = screen.getByRole('region', { name: /이벤트/ });
    fireEvent.click(within(event).getByRole('button', { name: '항목 추가' }));
    const form = within(event).getByRole('form', { name: '이벤트에 항목 추가' });
    fireEvent.change(within(form).getByLabelText('항목'), { target: { value: '연말 모임' } });
    fireEvent.change(within(form).getByLabelText('금액'), { target: { value: '200000' } });
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    await screen.findByText('연말 모임 추가했어요');
    expect(event.textContent).toContain('80만');

    fireEvent.click(within(event).getByRole('button', { name: '매달 적립 함께 60만 고치기' }));
    const f2 = within(event).getByRole('form', { name: '매달 적립 고치기' });
    fireEvent.click(within(f2).getByRole('button', { name: '지우기' }));
    await screen.findByText(/매달 적립 지웠어요/);
    const month = monthOf(current(h).ledger.today);
    const ev = (m: string) => budgetMonthPlan(current(h).ledger.data!, m).outs.find((g) => g.group.id === 'demo-bg-event')!.total;
    expect(ev(month)).toBe(200_000);
    expect(ev(addMonths(month, -1))).toBe(600_000);
    // 잘못 지웠으면 알림의 [되돌리기]
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await waitFor(() => expect(ev(month)).toBe(800_000));

    fireEvent.click(screen.getByRole('button', { name: '이벤트 묶음 고치기' }));
    fireEvent.click(screen.getByRole('button', { name: '묶음 지우기' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: /이벤트/ })).toBeNull());
    fireEvent.click(screen.getAllByRole('button', { name: '되돌리기' }).at(-1)!);
    await waitFor(() => expect(ev(month)).toBe(800_000));
  });

  it('[예산 정하기]: 같은 항목은 한 줄에 사람마다 한 칸, 이름을 누르면 누구 것을 고칠지 골라요', async () => {
    const h = renderApp(<BudgetPage />, { couple: true });
    await startDemo(h);
    fireEvent.click(screen.getByRole('radio', { name: '예산 정하기' }));
    const table = screen.getByRole('table', { name: '생활비 항목' });
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['항목', '민지', '준호', '함께', '합계', '줄일 수 있는 돈']);
    const row = within(table).getAllByRole('button', { name: '통신비 고치기' });
    expect(row).toHaveLength(1);
    expect(within(row[0]!.closest('[role=row]') as HTMLElement).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      '통신비', '9만25일−3만', '8만25일−2만', '-', '17만', '−5만12만까지',
    ]);
    fireEvent.click(row[0]!);
    fireEvent.click(within(table).getByRole('button', { name: '준호 8만' }));
    // 소계(고정비 + 쓸 돈)를 더하면 맨 아래 합계와 같아요. 사람마다도 같아요
    const cells = (name: RegExp) =>
      within(within(table).getByRole('row', { name })).getAllByRole('cell').slice(1).map((c) => Number(c.textContent!.replace(/[^\d.]/g, '') || 0));
    const [fixed, spend, total] = [cells(/^고정비 /), cells(/^쓸 돈 /), cells(/^합계 /)];
    expect(total).toEqual(fixed.map((n, k) => n + spend[k]!));
    expect(total[3]).toBe(total[0]! + total[1]! + total[2]!);
    expect((within(screen.getByRole('form', { name: '통신비 고치기' })).getByLabelText('금액') as HTMLInputElement).value).toBe('80,000');
  });

  it('[예산 정하기]: 얼마까지 줄일 수 있는지 적으면 줄일 돈이 모이고 예산 금액은 그대로예요', async () => {
    const h = renderApp(<BudgetPage />, { couple: true });
    await startDemo(h);
    fireEvent.click(screen.getByRole('radio', { name: '예산 정하기' }));
    const card = screen.getByRole('region', { name: '더 줄일 수 있는 돈' });
    expect(card.textContent).toContain('한 달 20만');
    expect(card.textContent).toContain('1년이면 240만');
    fireEvent.click(screen.getByRole('button', { name: '교통 민지 20만 고치기' }));
    const form = screen.getByRole('form', { name: '교통 고치기' });
    fireEvent.click(within(form).getByRole('button', { name: '줄일 수 있어요' }));
    fireEvent.change(within(form).getByLabelText('얼마까지 줄일 수 있어요?'), { target: { value: '250000' } });
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    await screen.findByText('지금 금액보다 적게 입력해 주세요');
    fireEvent.change(within(form).getByLabelText('얼마까지 줄일 수 있어요?'), { target: { value: '150000' } });
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    await screen.findByText('교통 고쳤어요');
    expect(card.textContent).toContain('한 달 25만');
    const plan = budgetMonthPlan(current(h).ledger.data!, monthOf(current(h).ledger.today));
    expect(plan.outs.find((g) => g.group.id === 'demo-bg-living')!.total).toBe(1_680_000);
  });

  it('[예산 정하기]: 다음 달부터 들어가는 항목도 표 아래에 바로 보이고, 이번 달로 당길 수 있어요', async () => {
    const h = renderApp(<BudgetPage />, { couple: true });
    await startDemo(h);
    fireEvent.click(screen.getByRole('radio', { name: '예산 정하기' }));
    const living = screen.getByRole('region', { name: /생활비/ });
    fireEvent.click(within(living).getByRole('button', { name: '항목 추가' }));
    const form = within(living).getByRole('form', { name: '생활비에 항목 추가' });
    fireEvent.change(within(form).getByLabelText('항목'), { target: { value: '구독료' } });
    fireEvent.change(within(form).getByLabelText('금액'), { target: { value: '3' } });
    // 3 이라고 적으면 3원인지 3만원인지 물어요
    fireEvent.click(within(form).getByRole('button', { name: '3만원으로 바꾸기' }));
    fireEvent.click(within(form).getAllByRole('radio')[1]!);
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    const next = await within(living).findByRole('region', { name: '생활비 다음에 들어갈 항목' });
    expect(next.textContent).toContain('구독료');
    const total = () => budgetMonthPlan(current(h).ledger.data!, monthOf(current(h).ledger.today)).outs.find((g) => g.group.id === 'demo-bg-living')!.total;
    expect(total()).toBe(1_680_000);
    fireEvent.click(within(next).getByRole('button', { name: /^구독료 .*부터 넣기$/ }));
    await waitFor(() => expect(total()).toBe(1_710_000));
    expect(within(living).queryByRole('region', { name: '생활비 다음에 들어갈 항목' })).toBeNull();
    expect(within(living).getByRole('table').textContent).toContain('구독료');
  });

  it('묶음이 없으면 [예산표 만들기]로 기본 묶음을 만들어요', async () => {
    const h = renderApp(<BudgetPage />);
    await startDemo(h);
    fireEvent.click(screen.getByRole('button', { name: '예산표 만들기' }));
    await screen.findByRole('radio', { name: '예산 정하기' });
    await waitFor(() => expect(current(h).ledger.data!.budgetLines!.length).toBeGreaterThan(0));
    const data = current(h).ledger.data!;
    expect(data.budgetGroups!.map((g) => g.name)).toEqual(['월급', '생활비', '이벤트', '용돈 · 헌금', '투자', '저수지']);
    expect(data.budgetGroups!.find((g) => g.name === '저수지')?.remainder).toBe(true);
    // 사람마다 월급 줄 (금액 · 월급날은 비워 둬요)
    expect(data.budgetLines!.every((l) => l.name === '월급' && l.amount === 0 && l.payDay === null)).toBe(true);
  });
});
