// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatManShort, formatNumber, formatWon, livingForMonth, livingItemExpenses } from '@/domain';
import { HomeView } from './HomeView';
import { makeHarness } from './testUtils';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

afterEach(cleanup);

/** 항목별 생활비 카드의 펼치기 버튼: 글이 그 항목 이름으로 시작해요 */
function itemToggle(card: HTMLElement, name: string): HTMLElement {
  const btn = within(card)
    .getAllByRole('button')
    .find((b) => b.hasAttribute('aria-expanded') && (b.textContent ?? '').startsWith(name));
  if (!btn) throw new Error(`항목 없음: ${name}`);
  return btn;
}
/** 항목별 생활비 카드의 항목 한 줄(li) */
const itemRow = (card: HTMLElement, name: string) => itemToggle(card, name).closest('li') as HTMLElement;

async function renderHome(opts: { autoStart?: boolean } = {}) {
  const h = makeHarness(opts);
  // 체험 모드 시작(비동기)까지 act 안에서 끝내야 React 가 경고하지 않아요
  await act(async () => {
    render(<HomeView />, { wrapper: h.Wrapper });
  });
  return h;
}

describe('HomeView — 체험 가계부', () => {
  it('불러오는 동안 뼈대를 보여 주고, 다 불러오면 올린 날 · 항목별 생활비 · 숫자 세 칸. 오늘 써도 되는 돈 · 자주 쓰는 지출은 없어요', async () => {
    await renderHome();
    expect(screen.getByText('11월 20일 금요일')).toBeTruthy();
    await screen.findByRole('region', { name: '항목별 생활비' });
    expect(screen.queryByRole('region', { name: /써도 되는 돈/ })).toBeNull();
    expect(screen.queryByRole('region', { name: '자주 쓰는 지출' })).toBeNull();
    const source = screen.getByTestId('home-source');
    expect(source.textContent).toContain('아직 뱅크샐러드 엑셀을 올리지 않았어요');
    // 누르면 곧바로 파일 고르기가 떠요 (아이폰에서도 한 번에)
    expect(within(source).getByTestId('bank-file-pick').textContent).toContain('엑셀 올리기');
    expect(within(source).getByLabelText('뱅크샐러드 엑셀 파일 고르기').getAttribute('type')).toBe('file');
  });

  it('항목별 생활비: 항목마다 막대 · 이번 달 남은 돈 (넘으면 넘은 돈을 경고 색으로)', async () => {
    const h = await renderHome();
    const card = await screen.findByRole('region', { name: '항목별 생활비' });
    const living = h.probe.ledger!.living!;
    const rows = within(card).getAllByRole('listitem');
    // 생활비 항목 + 맨 아래 '이벤트' 한 줄 (이번 달 이벤트통장 쓴 돈 / 적립액, 누르면 이벤트 화면)
    expect(rows).toHaveLength(living.items.length + 1);
    const ev = within(card).getByTestId('living-event');
    expect(ev.textContent).toContain('이벤트');
    // 항목 한 줄 = 펼치기 버튼 (막대는 버튼 글과 같은 숫자라 화면 읽기에서 숨겨요)
    expect(within(card).getAllByRole('button').filter((b) => b.getAttribute('aria-expanded') === 'false')).toHaveLength(living.items.length + 1);
    expect(card.querySelectorAll('.bar')).toHaveLength(living.items.length + 1);
    const food = living.items.find((i) => i.name === '식비')!;
    expect(within(itemRow(card, '식비')).getByText(`남은 돈 ${formatManShort(food.monthBudget - food.spent)}`)).toBeTruthy();
    expect(itemRow(card, '식비').textContent).not.toContain('오늘 써도 되는 돈');
    // 머리 링크는 예산이 아니라 이번 달 생활비 통장 내역 (예산 바꾸기는 예산 탭에서)
    expect(within(card).queryByRole('link', { name: /예산 바꾸기/ })).toBeNull();
    expect(within(card).getByRole('link', { name: /내역 보기/ }).getAttribute('href')).toBe(
      `/history?month=2026-11&account=${living.livingAccountId}`,
    );

    // 넘으면 '○ 넘었어요' (경고 색)
    await act(async () => {
      await h.probe.ledger!.addExpense({ date: '2026-11-20', amount: 900_000, accountId: living.livingAccountId!, categoryId: food.categoryId });
    });
    const over = h.probe.ledger!.living!.items.find((i) => i.name === '식비')!;
    const warn = within(itemRow(screen.getByRole('region', { name: '항목별 생활비' }), '식비')).getByText(`${formatManShort(over.spent - over.monthBudget)} 넘었어요`);
    expect(warn.className).toMatch(/warn/);
  });
});

describe('HomeView — 새 가계부', () => {
  it('생활비를 안 정했으면 설정으로 안내하고, 빈 목록 문구를 보여 줘요', async () => {
    const h = await renderHome();
    await screen.findByRole('region', { name: '항목별 생활비' });
    await act(async () => {
      await h.probe.session!.createLedger({ kind: 'shared', name: '새 가계부' });
    });
    const setup = await screen.findByRole('region', { name: '생활비 예산을 정해 주세요' });
    expect(within(setup).getByRole('link', { name: '생활비 정하기' }).getAttribute('href')).toBe('/budget#st-living');
    expect(screen.queryByRole('region', { name: '항목별 생활비' })).toBeNull();
    expect(screen.queryByText(/이벤트통장이 .*모자라요/)).toBeNull();
  });

  it('가계부를 고르지 않았으면 고르기로 안내해요', async () => {
    await renderHome({ autoStart: false });
    expect(await screen.findByRole('heading', { name: '가계부를 골라 주세요' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '가계부 고르기' }).getAttribute('href')).toBe('/start');
  });
});

describe('HomeView — 항목별 생활비 펼쳐 보기 (부부 예시)', () => {
  const MINJI = 'demo-acc-living-minji';
  const amountOf = (b: HTMLElement) => Number((b.getAttribute('aria-label') ?? '').match(/([\d,]+)원 고치기$/)![1]!.replace(/,/g, ''));

  async function renderCouple() {
    const h = makeHarness({ couple: true });
    await act(async () => {
      render(<HomeView />, { wrapper: h.Wrapper });
    });
    const card = await screen.findByRole('region', { name: '항목별 생활비 · 민지' });
    return { h, card };
  }

  it('머리 링크는 민지 생활비 통장의 이번 달 내역, 예산 바꾸기는 없어요', async () => {
    const { card } = await renderCouple();
    expect(within(card).queryByRole('link', { name: /예산/ })).toBeNull();
    expect(within(card).getByRole('link', { name: /내역 보기/ }).getAttribute('href')).toBe(`/history?month=2026-11&account=${MINJI}`);
  });

  it('항목을 누르면 창 없이 그 아래로 이번 달 최근 지출 5건(새것부터)이 펼쳐지고, 더 있으면 전체 N건 보기. 여러 개를 함께 펼치고 다시 누르면 접혀요', async () => {
    const { h, card } = await renderCouple();
    const view = h.probe.ledger!.livingViews.find((v) => v.accountId === MINJI)!;
    const food = view.status.items.find((i) => i.name === '식비')!;
    const cafe = view.status.items.find((i) => i.name === '카페/간식')!;
    const foodBtn = itemToggle(card, '식비');
    expect(foodBtn.tagName).toBe('BUTTON');
    expect(foodBtn.getAttribute('aria-expanded')).toBe('false');
    expect(foodBtn.hasAttribute('aria-controls')).toBe(false);

    fireEvent.click(foodBtn);
    expect(foodBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
    const panel = document.getElementById(foodBtn.getAttribute('aria-controls')!)!;
    expect(panel.getAttribute('aria-label')).toBe('이번 달 식비 지출');
    const expected = livingItemExpenses(h.probe.ledger!.data!, view.status, food);
    expect(expected.length).toBeGreaterThan(0);
    const rows = within(panel).getAllByRole('button', { name: /고치기$/ });
    expect(rows).toHaveLength(Math.min(5, expected.length));
    // 보이는 5건 = 최근 5건, 전체 합은 카드에 보이는 식비 쓴 돈
    expect(rows.reduce((s, b) => s + amountOf(b), 0)).toBe(expected.slice(0, 5).reduce((s, e) => s + e.amount, 0));
    expect(expected.reduce((s, e) => s + e.amount, 0)).toBe(food.spent);
    expect(itemRow(card, '식비').textContent).toContain(`${formatManShort(food.spent)} / `);
    // 새것부터
    expect(rows[0]!.getAttribute('aria-label')).toContain(expected[0]!.amount.toLocaleString('ko-KR'));
    expect(expected.map((e) => e.date)).toEqual([...expected.map((e) => e.date)].sort().reverse());
    // 더 있으면 '식비 전체 N건 보기' (없으면 '식비 내역 보기')
    const more = expected.length > 5 ? `식비 전체 ${expected.length}건 보기` : '식비 내역 보기';
    expect(within(panel).getByRole('link', { name: more }).getAttribute('href')).toBe(
      `/history?month=2026-11&account=${MINJI}&category=${food.categoryId}`,
    );

    // 카페도 함께 펼쳐요
    const cafeBtn = itemToggle(card, '카페/간식');
    fireEvent.click(cafeBtn);
    expect(foodBtn.getAttribute('aria-expanded')).toBe('true');
    expect(cafeBtn.getAttribute('aria-expanded')).toBe('true');
    const cafePanel = document.getElementById(cafeBtn.getAttribute('aria-controls')!)!;
    const cafeRows = within(cafePanel).queryAllByRole('button', { name: /고치기$/ });
    const cafeExpected = livingItemExpenses(h.probe.ledger!.data!, view.status, cafe);
    expect(cafeRows.reduce((s, b) => s + amountOf(b), 0)).toBe(cafeExpected.slice(0, 5).reduce((s, e) => s + e.amount, 0));

    // 다시 누르면 접혀요
    fireEvent.click(foodBtn);
    expect(foodBtn.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(panel.id)).toBeNull();
    expect(cafeBtn.getAttribute('aria-expanded')).toBe('true');
  });

  it('펼친 지출을 누르면 내역과 같은 지출 고치기 창이 그 지출로 열려요', async () => {
    const { h, card } = await renderCouple();
    const view = h.probe.ledger!.livingViews.find((v) => v.accountId === MINJI)!;
    const food = view.status.items.find((i) => i.name === '식비')!;
    const first = livingItemExpenses(h.probe.ledger!.data!, view.status, food)[0]!;
    fireEvent.click(itemToggle(card, '식비'));
    const row = within(card).getAllByRole('button', { name: /고치기$/ })[0]!;
    fireEvent.click(row);
    const dialog = await screen.findByRole('dialog', { name: '지출 고치기' });
    expect((within(dialog).getByLabelText(/^금액/) as HTMLInputElement).value.replace(/,/g, '')).toBe(String(first.amount));
    expect((within(dialog).getByLabelText(/^통장/) as HTMLSelectElement).value).toBe(MINJI);
  });
});

describe('HomeView — 항목별 생활비의 이벤트 줄', () => {
  it('누르면 이번 달 이벤트통장 지출(여행 포함)이 펼쳐지고, 여행 지출에는 여행 표시가 붙어요', async () => {
    const h = await renderHome();
    const card = await screen.findByRole('region', { name: '항목별 생활비' });
    const ev = within(card).getByTestId('living-event');
    const toggle = within(ev).getAllByRole('button')[0]!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const panel = within(ev).getByRole('group', { name: '이번 달 이벤트통장 지출' });
    const d = h.probe.ledger!.data!;
    const acc = d.accounts.find((a) => a.role === 'event')!;
    const month = h.probe.ledger!.today.slice(0, 7);
    const mine = d.expenses.filter((e) => !e.deleted && e.accountId === acc.id && e.date.startsWith(month) && e.date <= h.probe.ledger!.today);
    if (mine.length === 0) expect(within(panel).getByText('이번 달 이벤트통장 지출이 없어요.')).toBeTruthy();
    else expect(within(panel).getAllByRole('button', { name: /고치기$/ }).length).toBe(mine.length);
    if (mine.some((e) => e.tripId)) expect(within(panel).getAllByRole('button', { name: /\(여행 .+\)/ }).length).toBeGreaterThan(0);
    expect(within(panel).getByRole('link', { name: /이벤트 화면 보기/ }).getAttribute('href')).toBe('/plan');
  });

  it('이번 달 일정에 넣어 둔 것도 맨 위에 예정으로 보여 주고, 남은 돈에서 미리 빼요', async () => {
    const h = await renderHome();
    await screen.findByRole('region', { name: '항목별 생활비' });
    await act(async () => {
      await h.probe.ledger!.addEvent({ date: '2026-11-28', name: '친구 돌잔치', amount: 100_000 });
    });
    const ev = screen.getByTestId('living-event');
    const before = h.probe.ledger!;
    expect(ev.textContent).toContain('예정 10만 포함');
    fireEvent.click(within(ev).getAllByRole('button')[0]!);
    const list = within(ev).getByRole('list', { name: '이번 달 예정 일정' });
    const row = within(list).getByRole('link', { name: /친구 돌잔치 100,000원 예정/ });
    expect(row.getAttribute('href')).toBe('/plan');
    expect(before.today.slice(0, 7)).toBe('2026-11');
  });
});

describe('HomeView — 항목별 생활비 달 넘겨 보기 (부부 예시 · 지난 기록)', () => {
  const MINJI = 'demo-acc-living-minji';
  const amountOf = (b: HTMLElement) => Number((b.getAttribute('aria-label') ?? '').match(/([\d,]+)원 고치기$/)![1]!.replace(/,/g, ''));

  async function renderHistory(opts: { history?: boolean } = {}) {
    const h = makeHarness({ couple: true, history: opts.history ?? true });
    await act(async () => {
      render(<HomeView />, { wrapper: h.Wrapper });
    });
    const card = await screen.findByRole('region', { name: '항목별 생활비 · 민지' });
    const monthLabel = () => within(card).getByTestId('items-month');
    return { h, card, monthLabel };
  }

  it('처음은 이번 달, 이전 달을 누르면 그달 항목의 쓴 돈 / 예산과 월말 남은 돈을 보여 줘요', async () => {
    const { h, card, monthLabel } = await renderHistory();
    expect(monthLabel().textContent).toBe('11월');
    expect(monthLabel().getAttribute('aria-live')).toBe('polite');
    expect(within(card).queryByRole('button', { name: '이번 달' })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: '이전 달' }));
    expect(monthLabel().textContent).toBe('10월');
    const oct = livingForMonth(h.probe.ledger!.data!, h.probe.ledger!.today, '2026-10', MINJI);
    expect(oct.month).toBe('2026-10');
    expect(oct.spent).toBeGreaterThan(0);
    const food = oct.items.find((i) => i.name === '식비')!;
    expect(within(itemRow(card, '식비')).getByText(`${formatManShort(food.spent)} / ${formatManShort(food.monthBudget)}`)).toBeTruthy();
    // 이번 달 식비 숫자와 달라요 (그달 지출만 세요)
    const nov = h.probe.ledger!.livingViews.find((v) => v.accountId === MINJI)!.status.items.find((i) => i.name === '식비')!;
    expect(food.spent).not.toBe(nov.spent);
    expect(within(card).getByText(`10월 말 기준 · ${formatManShort(oct.spent)} / ${formatManShort(oct.monthBudget)} 썼어요`, { exact: false })).toBeTruthy();
    // 이번 달로 돌아와요
    fireEvent.click(within(card).getByRole('button', { name: '이번 달' }));
    expect(monthLabel().textContent).toBe('11월');
  });

  it('지난 달은 하루 예산 · 남은 일수 줄을 숨기고, 펼친 지출 = 그달 그 항목 지출', async () => {
    const { h, card } = await renderHistory();
    fireEvent.click(within(card).getByRole('button', { name: '이전 달' }));
    const oct = livingForMonth(h.probe.ledger!.data!, h.probe.ledger!.today, '2026-10', MINJI);
    expect(within(card).queryByText(/써도 되는 돈/)).toBeNull();
    expect(within(card).queryByText(/쓰는 날이|이번 주 남은|일 남음/)).toBeNull();
    const foodBtn = itemToggle(card, '식비');
    fireEvent.click(foodBtn);
    const panel = document.getElementById(foodBtn.getAttribute('aria-controls')!)!;
    expect(panel.getAttribute('aria-label')).toBe('10월 식비 지출');
    const food = oct.items.find((i) => i.name === '식비')!;
    const expected = livingItemExpenses(h.probe.ledger!.data!, oct, food);
    expect(expected.every((e) => e.date.startsWith('2026-10'))).toBe(true);
    expect(expected.reduce((s, e) => s + e.amount, 0)).toBe(food.spent);
    const rows = within(panel).getAllByRole('button', { name: /고치기$/ });
    expect(rows.reduce((s, b) => s + amountOf(b), 0)).toBe(expected.slice(0, 5).reduce((s, e) => s + e.amount, 0));
    // 남은 돈 / 넘은 돈은 월말 기준
    const left = within(itemRow(card, '식비')).getByText(food.remaining < 0 ? `${formatWon(-food.remaining)} 넘음` : '남은 돈');
    expect(left).toBeTruthy();
  });

  it('내역 보기 · 항목 내역 링크는 고른 달(?month=)을 따라가요', async () => {
    const { card } = await renderHistory();
    fireEvent.click(within(card).getByRole('button', { name: '이전 달' }));
    expect(within(card).getByRole('link', { name: /^내역 보기/ }).getAttribute('href')).toBe(`/history?month=2026-10&account=${MINJI}`);
    fireEvent.click(itemToggle(card, '식비'));
    const all = within(card).getByRole('link', { name: /^식비 (전체 \d+건 보기|내역 보기)/ }).getAttribute('href')!;
    expect(all).toContain('month=2026-10');
    expect(all).toContain(`account=${MINJI}`);
  });

  it('이벤트 줄도 고른 달을 따라가요 (지난 달 = 그달 이벤트통장 지출)', async () => {
    const { h, card } = await renderHistory();
    fireEvent.click(within(card).getByRole('button', { name: '이전 달' }));
    const ev = within(card).getByTestId('living-event');
    fireEvent.click(within(ev).getAllByRole('button')[0]!);
    const panel = within(ev).getByRole('group', { name: '10월 이벤트통장 지출' });
    const d = h.probe.ledger!.data!;
    const acc = d.accounts.find((a) => a.role === 'event')!;
    const oct = d.expenses.filter((e) => !e.deleted && e.accountId === acc.id && e.date.startsWith('2026-10'));
    if (oct.length === 0) expect(within(panel).getByText('10월 이벤트통장 지출이 없어요.')).toBeTruthy();
    else expect(within(panel).getAllByRole('button', { name: /고치기$/ }).length).toBe(Math.min(5, oct.length));
    expect(within(panel).queryByText(/예정/)).toBeNull();
  });

  it('다음 달까지만: 다음 달은 예산만(막대 없음), 다음 달 단추는 꺼져요', async () => {
    const { h, card, monthLabel } = await renderHistory();
    fireEvent.click(within(card).getByRole('button', { name: '다음 달' }));
    expect(monthLabel().textContent).toBe('12월');
    expect((within(card).getByRole('button', { name: '다음 달' }) as HTMLButtonElement).disabled).toBe(true);
    const dec = livingForMonth(h.probe.ledger!.data!, h.probe.ledger!.today, '2026-12', MINJI);
    expect(dec.spent).toBe(0);
    expect(within(card).queryAllByRole('progressbar')).toHaveLength(0);
    expect(card.querySelectorAll('[role="progressbar"], progress')).toHaveLength(0);
    const food = dec.items.find((i) => i.name === '식비')!;
    expect(within(itemRow(card, '식비')).getByText('예산')).toBeTruthy();
    expect(within(itemRow(card, '식비')).getAllByText(formatManShort(food.monthBudget)).length).toBeGreaterThan(0);
    expect(within(card).getByRole('link', { name: /^내역 보기/ }).getAttribute('href')).toContain('month=2026-12');
    // 나머지 홈은 오늘 그대로예요
    expect(screen.getByTestId('home-source')).toBeTruthy();
  });

  it('지난 기록이 없으면 가계부를 만든 이번 달이 가장 앞이라 이전 달 단추가 꺼져요', async () => {
    const { card } = await renderHistory({ history: false });
    expect((within(card).getByRole('button', { name: '이전 달' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('항목별 생활비 카드에는 배분 요약이 없어요', async () => {
    const { card } = await renderHistory();
    expect(within(card).queryByRole('group', { name: /배분$/ })).toBeNull();
    expect(card.querySelector('[data-testid="items-allocation"]')).toBeNull();
  });

  it('사람을 바꾸면 이번 달로 돌아와요', async () => {
    const { card, monthLabel } = await renderHistory();
    fireEvent.click(within(card).getByRole('button', { name: '이전 달' }));
    expect(monthLabel().textContent).toBe('10월');
    fireEvent.click(screen.getByRole('radio', { name: '준호' }));
    const junho = await screen.findByRole('region', { name: '항목별 생활비 · 준호' });
    expect(within(junho).getByTestId('items-month').textContent).toBe('11월');
  });
});
