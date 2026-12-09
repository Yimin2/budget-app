// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { current, renderApp, startDemo } from '../../_components/__tests__/harness';
import { listedAccounts, pickAccount } from '../../_components/__tests__/pickAccount';

const nav = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  usePathname: () => '/history',
  useSearchParams: () => nav.params,
}));

import { expenseSpender } from '@/domain';
import { ExpensesScreen } from './ExpensesScreen';

beforeEach(() => {
  nav.params = new URLSearchParams();
  nav.router.replace.mockClear();
});
afterEach(cleanup);

async function open(params = '') {
  nav.params = new URLSearchParams(params);
  const h = renderApp(<ExpensesScreen />);
  expect(screen.getByText('지출을 불러오는 중이에요')).toBeTruthy();
  await startDemo(h);
  await screen.findByRole('region', { name: '2026년 11월 지출 목록' });
  return h;
}

function list() {
  return screen.getByRole('region', { name: '2026년 11월 지출 목록' });
}

/** 새 기록은 한 줄 입력만 보여요 — 날짜 · 통장 · 금액 · 내용 · 개인 돈 칸은 [더 보기] 안에 있어요 */
function openDetails(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole('button', { name: '더 보기' }));
}

/** 어느 돈으로 썼나요 [생활비 · 용돈 · 이벤트] 에서 골라 둔 쪽 */
function choiceOf(dialog: HTMLElement): string {
  const group = within(dialog).getByRole('radiogroup', { name: '어느 돈으로 썼나요' });
  return within(group).getByRole('radio', { checked: true }).textContent ?? '';
}

function choose(dialog: HTMLElement, name: string) {
  fireEvent.click(within(within(dialog).getByRole('radiogroup', { name: '어느 돈으로 썼나요' })).getByRole('radio', { name }));
}

/** 일정 · 여행 칸은 접혀 있어요 — 펼치기 버튼을 눌러요 (개인 돈은 늘 보여요) */
function openMore(dialog: HTMLElement) {
  if (within(dialog).queryByRole('button', { name: '더 보기' })) openDetails(dialog);
  const more = within(dialog).queryByRole('button', { name: /^(일정|여행|일정 · 여행) \(선택\)$/ });
  if (more) fireEvent.click(more);
}

describe('지출 화면', () => {
  it('이달 합계(생활비/이벤트/고정비)와 날짜별 목록', async () => {
    const h = await open();
    const data = current(h).ledger.data!;
    const nov = data.expenses.filter((e) => !e.deleted && e.date.startsWith('2026-11'));
    const total = nov.reduce((s, e) => s + e.amount, 0);
    const summary = screen.getByRole('region', { name: '2026년 11월 지출 합계' });
    expect(within(summary).getByText(`${total.toLocaleString('en-US')}원`)).toBeTruthy();
    expect(within(summary).getByText(`${nov.length}건`)).toBeTruthy();
    for (const label of ['생활비', '이벤트', '고정비']) expect(within(summary).getByText(label)).toBeTruthy();
    expect(within(summary).getByText('1,500,000원')).toBeTruthy(); // 고정비 (월세·통신비·보험·용돈 1,400,000 + TV 할부 16회차 100,000)

    // 오늘(11/20) 묶음이 맨 위, 오늘 표시
    const days = within(list()).getAllByRole('heading', { level: 3 });
    expect(days[0]!.textContent).toBe('11월 20일 금요일오늘');
    expect(days[days.length - 1]!.textContent).toContain('11월 1일');
    // 고정 지출 자동 기록 표시
    expect(within(list()).getAllByText('자동').length).toBeGreaterThan(0);
    // 다른 달이 없으니 이전/다음 달은 못 눌러요
    expect((screen.getByRole('button', { name: '이전 달' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '다음 달' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('지출 추가: 카테고리를 고르면 [생활비 · 용돈 · 이벤트]가 따라 바뀌고, 기록하면 목록에 보여요', async () => {
    const h = await open();
    fireEvent.click(screen.getAllByRole('button', { name: '지출 추가' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: '지출 기록' });

    // 금액 없이 기록하면 오류
    fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));
    expect(await within(dialog).findByText('금액을 입력해 주세요')).toBeTruthy();

    // 새 기록은 통장 목록 대신 어느 돈으로 썼는지 골라요 (예전 예시는 용돈 통장이 없어 생활비 · 이벤트, 저수지는 [더 보기] 안에서만)
    const group = within(dialog).getByRole('radiogroup', { name: '어느 돈으로 썼나요' });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['생활비', '이벤트']);
    expect(choiceOf(dialog)).toBe('생활비');
    openDetails(dialog);
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['생활비', '이벤트', '저수지']);
    expect(within(dialog).queryByLabelText(/^통장/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/금액/), { target: { value: '230000' } });
    // 생활비 통장이면 생활비 카테고리가 먼저(새 기록은 3개), 이벤트 카테고리는 [더 보기 (N)] 안에
    expect(within(dialog).queryByRole('button', { name: '여행/숙박' })).toBeNull();
    const more = within(dialog).getByRole('button', { name: /더 보기 \(/ });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(within(dialog).getByRole('button', { name: '여행/숙박' }));
    expect(choiceOf(dialog)).toBe('이벤트');
    expect(within(dialog).getByText('여행/숙박은 이벤트 카테고리라 이벤트로 골라 뒀어요')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/내용/), { target: { value: '숙소 예약' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));

    await screen.findByText('숙소 예약 230,000원 기록했어요');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const added = current(h).ledger.data!.expenses.find((e) => e.memo === '숙소 예약')!;
    expect(added).toMatchObject({ amount: 230_000, accountId: 'demo-acc-event', categoryId: 'demo-cat-travel', date: '2026-11-20' });
    // 모바일 제목 · 데스크톱 내용 열 (화면 크기에 따라 하나만 보여요)
    expect(within(list()).getAllByText('숙소 예약').length).toBeGreaterThan(0);
    // 이벤트 합계에 들어가요 (체험 예시의 이벤트통장 지출 — 개인 돈으로 낸 제주 항공권 · 제주 숙소 예약금 — 과 함께)
    const eventTotal = current(h)
      .ledger.data!.expenses.filter((e) => !e.deleted && e.date.startsWith('2026-11') && e.accountId === 'demo-acc-event')
      .reduce((s, e) => s + e.amount, 0);
    expect(eventTotal).toBe(680_000);
    const summary = screen.getByRole('region', { name: '2026년 11월 지출 합계' });
    expect(within(summary).getByText('680,000원')).toBeTruthy();
  });

  it('개인 돈으로 냈어요: 이벤트로 잠기고 이벤트통장에서 돌려받아요, 목록에 표시돼요', async () => {
    const h = await open();
    fireEvent.click(screen.getAllByRole('button', { name: '지출 추가' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: '지출 기록' });
    openDetails(dialog);
    fireEvent.change(within(dialog).getByLabelText(/금액/), { target: { value: '18000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '식비' }));
    fireEvent.change(within(dialog).getByLabelText(/내용/), { target: { value: '반찬' } });
    // 개인 돈은 접지 않고 늘 보여요
    expect(choiceOf(dialog)).toBe('생활비');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /개인 돈으로 냈어요/ }));
    // 개인 돈으로 냈어요 = 이벤트 (다른 쪽은 고를 수 없어요)
    expect(choiceOf(dialog)).toBe('이벤트');
    const group = within(dialog).getByRole('radiogroup', { name: '어느 돈으로 썼나요' });
    expect((within(group).getByRole('radio', { name: '생활비' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByText('개인 돈으로 낸 돈은 이벤트통장에서 돌려줘요')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/누가 냈나요/), { target: { value: '준호' } });
    // 이벤트통장 잔액(750,000) − 다른 청구(324,000)가 넉넉해 오늘 돌려줘요
    expect(within(dialog).getByText('준호에게 18,000원, 오늘 돌려주세요')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));
    await screen.findByText('반찬 18,000원 기록했어요 · 준호에게 18,000원, 오늘 돌려주세요');
    const added = current(h).ledger.data!.expenses.find((e) => e.memo === '반찬')!;
    expect(added).toMatchObject({ accountId: 'demo-acc-event', paidBy: '준호', claimDue: '2026-11-20' });
    // 실제로 쓴 사람은 낸 사람(준호), 기록한 사람이 다르면 'OO가 기록', 아직 안 돌려준 청구는 '돌려줄 돈'
    const row = within(list()).getAllByText('반찬')[0]!.closest('li') as HTMLElement;
    expect(within(row).getByText(/^준호 · 식비/)).toBeTruthy();
    const recorder = current(h).ledger.displayName(added.author);
    expect(recorder).not.toBe('준호');
    expect(within(row).getAllByText(new RegExp(`${recorder}[이가] 기록`)).length).toBeGreaterThan(0);
    expect(within(row).getAllByText('돌려줄 돈').length).toBeGreaterThan(0);
    expect(within(row).getAllByText('돌려줄 돈')[0]!.className).toContain('warning');
  });

  it('낸 사람은 멤버만 고를 수 있고, 예전 청구에 적힌 다른 이름은 그 지출을 고칠 때 보여요', async () => {
    const h = await open();
    await act(async () => {
      await current(h).ledger.addExpense({
        date: '2026-11-20', amount: 9_000, accountId: 'demo-acc-event', categoryId: null, memo: '예전 청구', paidBy: '가온',
      });
    });
    expect(current(h).ledger.claimPayers).toEqual(['민지', '준호']);
    const row = within(list()).getAllByText('예전 청구')[0]!.closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button'));
    const dialog = await screen.findByRole('dialog', { name: '지출 고치기' });
    const payer = within(dialog).getByLabelText(/누가 냈나요/) as HTMLSelectElement;
    expect(payer.value).toBe('가온');
    const names = () => [...payer.options].filter((o) => !o.disabled).map((o) => o.value);
    expect(names()).toEqual(['민지', '준호', '가온']);
    // 다른 사람으로 바꿔도 원래 이름은 목록에 남아 되돌릴 수 있어요
    fireEvent.change(payer, { target: { value: '준호' } });
    expect(names()).toEqual(['민지', '준호', '가온']);
  });

  it('개인 돈으로 냈어요를 끄면 다시 고를 수 있고, 고칠 때 켜면 통장이 이벤트통장으로 바뀌어요', async () => {
    const h = await open();
    fireEvent.click(screen.getAllByRole('button', { name: '지출 추가' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: '지출 기록' });
    openDetails(dialog);
    fireEvent.change(within(dialog).getByLabelText(/금액/), { target: { value: '18000' } });
    fireEvent.change(within(dialog).getByLabelText(/내용/), { target: { value: '장보기' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '식비' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /개인 돈으로 냈어요/ }));
    expect(choiceOf(dialog)).toBe('이벤트');
    // 끄면 카테고리에 맞춘 쪽(생활비)으로 돌아가고 보통 지출로 기록해요
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /개인 돈으로 냈어요/ }));
    expect(choiceOf(dialog)).toBe('생활비');
    fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const added = current(h).ledger.data!.expenses.find((e) => e.memo === '장보기' && e.amount === 18_000)!;
    expect(added.accountId).toBe('demo-acc-fixed');
    expect(added.paidBy ?? null).toBeNull();

    // 고칠 때는 실제 통장이 보이고(통장 고르기), 개인 돈으로 냈어요를 켜면 이벤트통장으로 바뀌어요
    const row = within(list()).getAllByText('장보기').map((el) => el.closest('li') as HTMLElement).find((li) => within(li).queryByText(/18,000/))!;
    fireEvent.click(within(row).getByRole('button'));
    const edit = await screen.findByRole('dialog', { name: '지출 고치기' });
    const account = within(edit).getByLabelText(/^통장/) as HTMLSelectElement;
    expect(account.value).toBe('demo-acc-fixed');
    fireEvent.click(within(edit).getByRole('checkbox', { name: /개인 돈으로 냈어요/ }));
    expect(account.value).toBe('demo-acc-event');
    fireEvent.click(within(edit).getByRole('button', { name: '저장하기' }));
    await screen.findByText('지출을 고쳤어요');
    expect(current(h).ledger.data!.expenses.find((e) => e.id === added.id)).toMatchObject({ accountId: 'demo-acc-event', paidBy: '민지' });
  });

  it('일정과 여행은 하나만 연결해요', async () => {
    const h = await open();
    fireEvent.click(screen.getAllByRole('button', { name: '지출 추가' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: '지출 기록' });
    openMore(dialog);
    fireEvent.change(within(dialog).getByLabelText(/이벤트 일정 연결/), { target: { value: 'demo-event-holiday' } });
    fireEvent.change(within(dialog).getByLabelText(/^여행/), { target: { value: 'demo-trip-jeju' } });
    expect((within(dialog).getByLabelText(/이벤트 일정 연결/) as HTMLSelectElement).value).toBe('');
    fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const added = current(h).ledger.data!.expenses.find((e) => e.memo === '명절 부모님 용돈')!;
    expect(added).toMatchObject({ tripId: 'demo-trip-jeju', eventId: null });
    expect(current(h).ledger.data!.events.find((e) => e.id === 'demo-event-holiday')!.status).toBe('planned');
  });

  it('일정을 연결하면 금액·내용을 채우고, 일정을 완료로 바꿔요', async () => {
    const h = await open();
    fireEvent.click(screen.getAllByRole('button', { name: '지출 추가' })[0]!);
    const dialog = await screen.findByRole('dialog', { name: '지출 기록' });
    openMore(dialog);
    fireEvent.change(within(dialog).getByLabelText(/이벤트 일정 연결/), { target: { value: 'demo-event-holiday' } });
    expect((within(dialog).getByLabelText(/금액/) as HTMLInputElement).value).toBe('400,000');
    expect((within(dialog).getByLabelText(/내용/) as HTMLInputElement).value).toBe('명절 부모님 용돈');
    expect(choiceOf(dialog)).toBe('이벤트');
    expect((within(dialog).getByRole('checkbox', { name: /완료로 바꿔요/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));
    await screen.findByText('명절 부모님 용돈 400,000원 기록하고 일정을 완료했어요');
    const data = current(h).ledger.data!;
    expect(data.events.find((e) => e.id === 'demo-event-holiday')!.status).toBe('done');
    expect(data.expenses.find((e) => e.eventId === 'demo-event-holiday')!.amount).toBe(400_000);
  });

  it('예외 (평소 지출 아님): 이벤트통장 지출에서 켜고 끌 수 있고, 목록에 표시돼요', async () => {
    const h = await open();
    fireEvent.click(screen.getAllByRole('button', { name: '지출 추가' })[0]!);
    let dialog = await screen.findByRole('dialog', { name: '지출 기록' });
    openDetails(dialog);
    fireEvent.change(within(dialog).getByLabelText(/금액/), { target: { value: '500000' } });
    // 생활비 통장 지출에는 보이지 않아요
    expect(within(dialog).queryByRole('checkbox', { name: /예외 \(평소 지출 아님\)/ })).toBeNull();
    choose(dialog, '이벤트');
    fireEvent.change(within(dialog).getByLabelText(/내용/), { target: { value: '친구 결혼식' } });
    const toggle = within(dialog).getByRole('checkbox', { name: /예외 \(평소 지출 아님\)/ }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    fireEvent.click(within(dialog).getByRole('button', { name: '기록하기' }));
    await screen.findByText('친구 결혼식 500,000원 기록했어요');
    const added = current(h).ledger.data!.expenses.find((e) => e.memo === '친구 결혼식')!;
    expect(added).toMatchObject({ accountId: 'demo-acc-event', excluded: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(list()).getAllByText('예외').length).toBeGreaterThan(0);

    // 고칠 때 끄면 평소 지출로 돌아가요
    const row = within(list()).getAllByText('친구 결혼식')[0]!.closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button'));
    dialog = await screen.findByRole('dialog', { name: '지출 고치기' });
    const again = within(dialog).getByRole('checkbox', { name: /예외 \(평소 지출 아님\)/ }) as HTMLInputElement;
    expect(again.checked).toBe(true);
    fireEvent.click(again);
    fireEvent.click(within(dialog).getByRole('button', { name: '저장하기' }));
    await screen.findByText('지출을 고쳤어요');
    expect(current(h).ledger.data!.expenses.find((e) => e.id === added.id)!.excluded).toBeUndefined();
  });

  it('쓴 사람 필터 · 필터 지우기 · 조건에 맞는 지출이 없을 때', async () => {
    const h = await open();
    // 민지가 기록했지만 준호가 개인 돈으로 낸 청구 → 준호로 걸러져요
    await act(async () => {
      await current(h).ledger.addExpense({
        date: '2026-11-20', amount: 7_000, accountId: 'demo-acc-event', categoryId: null, memo: '준호가 낸 것', paidBy: '준호',
      });
    });
    fireEvent.click(screen.getByRole('button', { name: '필터' }));
    const group = screen.getByRole('group', { name: '쓴 사람' });
    fireEvent.click(within(group).getByRole('button', { name: '준호' }));
    const data = current(h).ledger.data!;
    const junho = data.expenses.filter(
      (e) => !e.deleted && e.date.startsWith('2026-11') && expenseSpender(data, e).key === 'junho@demo',
    );
    expect(junho.some((e) => e.memo === '준호가 낸 것' && e.author !== 'junho@demo')).toBe(true);
    expect(within(list()).getAllByRole('listitem')).toHaveLength(junho.length);
    expect(within(list()).getAllByText('준호가 낸 것').length).toBeGreaterThan(0);
    expect(screen.getByText('2026년 11월 지출 (필터 적용)')).toBeTruthy();

    // 저수지통장 + 준호 → 없음
    fireEvent.click(within(screen.getByRole('group', { name: '통장' })).getByRole('button', { name: '저수지통장' }));
    expect(await screen.findByText('조건에 맞는 지출이 없어요')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '필터 지우기' }));
    expect(screen.queryByText('조건에 맞는 지출이 없어요')).toBeNull();
    expect(screen.getByRole('button', { name: '필터' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('누르면 고치고, 지우기는 한 번 더 확인해요', async () => {
    const h = await open();
    const firstRow = within(list()).getAllByRole('listitem')[0]!;
    const target = current(h).ledger.data!.expenses
      .filter((e) => !e.deleted && e.date === '2026-11-20')
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1))[0]!;
    fireEvent.click(within(firstRow).getByRole('button'));
    let dialog = await screen.findByRole('dialog', { name: '지출 고치기' });
    const amount = within(dialog).getByLabelText(/금액/) as HTMLInputElement;
    expect(amount.value).toBe(target.amount.toLocaleString('en-US'));

    fireEvent.change(amount, { target: { value: '12345' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장하기' }));
    await screen.findByText('지출을 고쳤어요');
    expect(current(h).ledger.data!.expenses.find((e) => e.id === target.id)!.amount).toBe(12_345);

    fireEvent.click(within(within(list()).getAllByRole('listitem')[0]!).getByRole('button'));
    dialog = await screen.findByRole('dialog', { name: '지출 고치기' });
    fireEvent.click(within(dialog).getByRole('button', { name: '지우기' }));
    dialog = await screen.findByRole('dialog', { name: '이 지출을 지울까요?' });
    expect(document.activeElement?.textContent).toBe('취소');
    fireEvent.click(within(dialog).getByRole('button', { name: '지우기' }));
    await screen.findByText('지출을 지웠어요');
    expect(current(h).ledger.data!.expenses.find((e) => e.id === target.id)!.deleted).toBe(true);

    // 되돌리기
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }));
    await screen.findByText('지출을 되살렸어요');
    expect(current(h).ledger.data!.expenses.find((e) => e.id === target.id)!.deleted).toBe(false);
  });

  it('?account= · ?category= 로 통장 · 카테고리 필터를 미리 걸어요 (홈 항목별 생활비에서 와요), 모르는 카테고리는 무시해요', async () => {
    const h = await open('month=2026-11&account=demo-acc-fixed&category=demo-cat-food');
    const data = current(h).ledger.data!;
    expect(current(h).ledger.living!.livingAccountId).toBe('demo-acc-fixed');
    const food = data.expenses.filter(
      (e) => !e.deleted && e.date.startsWith('2026-11') && e.accountId === 'demo-acc-fixed' && e.categoryId === 'demo-cat-food',
    );
    expect(food.length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '필터 2' })).toBeTruthy();
    expect(within(list()).getAllByRole('listitem')).toHaveLength(food.length);
    cleanup();

    await open('account=demo-acc-fixed&category=nope');
    expect(screen.getByRole('button', { name: '필터 1' })).toBeTruthy();
  });

  it('?month= 로 다른 달을 열면 빈 상태, ?new=1 이면 기록 창을 열고 주소에서 지워요', async () => {
    nav.params = new URLSearchParams('month=2026-10&new=1');
    const h = renderApp(<ExpensesScreen />);
    await startDemo(h);
    expect(await screen.findByText('2026년 10월에 기록한 지출이 없어요')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: '지출 기록' })).toBeTruthy();
    expect(nav.router.replace).toHaveBeenCalledWith('/history?month=2026-10', { scroll: false });
    // 10월에서는 다음 달(11월)로 갈 수 있어요
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('button', { name: '다음 달' }));
    expect(await screen.findByRole('region', { name: '2026년 11월 지출 목록' })).toBeTruthy();
  });
  it('긴 달은 나눠 보여요: 150건쯤 먼저, [더 보기] 로 나머지', async () => {
    const h = await open();
    const fixed = current(h).ledger.accountByRole('fixed')!.id;
    const before = within(list()).getAllByRole('listitem').length;
    // 하루 20건씩 10일 = 200건
    const inputs = Array.from({ length: 200 }, (_, i) => ({
      id: `long-${i}`,
      date: `2026-11-${String(1 + Math.floor(i / 20)).padStart(2, '0')}`,
      amount: 1_000 + i,
      accountId: fixed,
      categoryId: null,
      memo: `긴달 ${i}`,
    }));
    await act(async () => {
      await current(h).ledger.addExpenses(inputs);
    });
    const more = await screen.findByRole('button', { name: /더 보기 \(남은 \d+건\)/ });
    const shown = within(list()).getAllByRole('listitem').length;
    expect(shown).toBeLessThan(before + 200);
    fireEvent.click(more);
    await waitFor(() => expect(screen.queryByRole('button', { name: /더 보기 \(남은/ })).toBeNull());
    expect(within(list()).getAllByRole('listitem').length).toBe(before + 200);
  });
});
