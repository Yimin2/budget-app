// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { current, renderApp, startDemo } from '@/app/(app)/_components/__tests__/harness';
import { isAllowanceRuleId } from '@/domain';

const nav = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => nav.router, usePathname: () => '/start/new' }));

import NewLedgerPage from './page';

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

function typeMoney(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('새 가계부 만들기 마법사', () => {
  it('공용: 만들기 → 시작 잔액 → 매달 배분(월급통장 하나 · 사람별 수입 계획) → 고정 지출 → 생활비 → 홈', async () => {
    const h = renderApp(<NewLedgerPage />);
    await startDemo(h);

    // ① 종류 · 이름
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('새 가계부 만들기');
    expect(screen.getByRole('list', { name: '5단계 중 1단계' })).toBeTruthy();
    const nameInput = screen.getByLabelText(/가계부 이름/) as HTMLInputElement;
    expect(nameInput.value).toBe('우리 집 가계부');
    fireEvent.change(nameInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '가계부 만들기' }));
    expect(await screen.findByText('가계부 이름을 입력해 주세요')).toBeTruthy();
    fireEvent.change(nameInput, { target: { value: '테스트 가계부' } });
    fireEvent.click(screen.getByRole('button', { name: '가계부 만들기' }));

    // ② 시작 잔액
    await screen.findByRole('heading', { level: 1, name: '통장 시작 잔액' });
    // 잔액은 함께 쓰는 월급 · 이벤트 · 저수지만 (각자 생활비 · 용돈은 보낼 곳이라 잔액을 묻지 않아요)
    await screen.findByLabelText('월급통장');
    expect(screen.queryByLabelText(/생활비/)).toBeNull();
    expect(screen.queryByLabelText(/저축투자/)).toBeNull();
    expect(current(h).ledger.data?.settings.name).toBe('테스트 가계부');
    typeMoney('월급통장', '1,000,000');
    typeMoney('이벤트통장', '600000');
    fireEvent.click(screen.getByRole('button', { name: /다음/ }));

    // ③ 매달 배분: 만든 사람(민지)이 먼저 있고, 사람을 더할 수 있어요. 월급은 모두 월급통장으로
    await screen.findByRole('heading', { level: 1, name: '매달 배분' });
    const minji = screen.getByRole('group', { name: '민지' });
    // 첫 사람은 만드는 나: 고르기 목록에서 골라져 있어요 (이름 · 이메일이 함께 채워짐)
    expect((within(minji).getByRole('combobox', { name: /누구 월급인가요/ }) as HTMLSelectElement).value).toBe('minji@demo');
    // 남은 돈은 저수지로 보내기가 기본이라 저수지 금액 칸은 없어요
    expect((within(minji).getByLabelText('남은 돈 전부 저수지통장으로 보내기') as HTMLInputElement).checked).toBe(true);
    expect(within(minji).queryByLabelText('저수지통장')).toBeNull();
    const money = (group: HTMLElement, label: string, value: string) =>
      fireEvent.change(within(group).getByLabelText(label), { target: { value } });
    money(minji, '한 달 월급', '3000000');
    // 저축투자통장은 없어요 (2026-12): 생활비 · 이벤트 · 용돈 (+ 남은 돈은 저수지)
    expect(within(minji).queryByLabelText(/저축투자/)).toBeNull();
    money(minji, '생활비', '2000000');
    money(minji, '이벤트통장', '1500000');
    expect(within(minji).getByText(/배분 합계가 월급보다 500,000원 많아요/)).toBeTruthy();
    money(minji, '이벤트통장', '300000');
    expect(within(minji).queryByText(/월급보다/)).toBeNull();
    expect(within(minji).getByText('남은 돈 전부 → 저수지통장').parentElement!.textContent).toContain('700,000원');
    // 용돈: '민지 용돈' 통장을 만들어 월급날 보내요 (배분 합계에 들어가요)
    money(minji, '용돈', '300000');
    expect(within(minji).getByText('남은 돈 전부 → 저수지통장').parentElement!.textContent).toContain('400,000원');

    fireEvent.click(screen.getByRole('button', { name: '사람 추가' }));
    const second = screen.getByRole('group', { name: '2번째 사람' });
    money(second, '한 달 월급', '2000000');
    // 이름 없이 금액만 있으면 멈춰요
    fireEvent.click(screen.getByRole('button', { name: /다음/ }));
    expect(await within(second).findByText('이름을 입력해 주세요')).toBeTruthy();
    // 아직 가계부에 없는 사람은 '직접 입력'으로 이름을 적어요
    const who = within(second).getByRole('combobox', { name: /누구 월급인가요/ }) as HTMLSelectElement;
    expect([...who.options].filter((o) => o.value).map((o) => o.text)).toEqual(['민지 · minji@demo', '직접 입력']);
    fireEvent.change(who, { target: { value: '__manual__' } });
    fireEvent.change(within(second).getByLabelText('이름'), { target: { value: '준호' } });
    const junho = screen.getByRole('group', { name: '준호' });
    fireEvent.change(within(junho).getByLabelText('월급날'), { target: { value: '21' } });
    money(junho, '생활비', '800000');
    // 남은 돈을 저수지로 모두 보내지 않으면 저수지에 보낼 금액을 정해요
    fireEvent.click(within(junho).getByLabelText('남은 돈 전부 저수지통장으로 보내기'));
    money(junho, '저수지통장', '1500000');
    expect(within(junho).getByText(/배분 합계가 월급보다 300,000원 많아요/)).toBeTruthy();
    money(junho, '저수지통장', '1200000');
    expect(within(junho).getByText('월급을 남김없이 나눴어요')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /다음/ }));

    // ④ 고정 지출: 용돈 칸은 없어요 (용돈은 ③에서 배분으로)
    await screen.findByRole('heading', { level: 1, name: '고정 지출' });
    expect(screen.queryByRole('button', { name: '용돈 추가' })).toBeNull();
    expect(screen.queryByRole('heading', { name: '용돈' })).toBeNull();
    fireEvent.click(within(screen.getByRole('group', { name: '고정 지출 추가' })).getByRole('button', { name: '월세' }));
    fireEvent.click(screen.getByRole('button', { name: /다음/ }));
    // 월세 금액이 없어서 멈춰요
    expect(await screen.findByText('금액을 입력해 주세요')).toBeTruthy();
    const rent = screen.getByRole('group', { name: '월세' });
    fireEvent.change(within(rent).getByLabelText('금액'), { target: { value: '800000' } });
    // 두 사람이면 누가 내는지 골라요 (그 사람 생활비에서 나가요)
    const payer = within(rent).getByLabelText('누가 내나요?') as HTMLSelectElement;
    expect([...payer.options].map((o) => o.text)).toEqual(['민지 생활비', '준호 생활비']);
    fireEvent.change(payer, { target: { value: [...payer.options].find((o) => o.text === '준호 생활비')!.value } });
    fireEvent.click(screen.getByRole('button', { name: /다음/ }));

    // ⑤ 생활비: 기본 항목이 비어 있는 금액으로 있어요
    await screen.findByRole('heading', { level: 1, name: '생활비 예산' });
    // 누구 생활비인지 골라요 (처음엔 첫 사람)
    const owner = screen.getByRole('group', { name: '누구 생활비인가요' });
    expect(within(owner).getByRole('button', { name: '민지' }).getAttribute('aria-pressed')).toBe('true');
    for (const n of ['식비', '카페/간식', '교통', '생활', '패션/쇼핑', '의료/건강', '문화/여가']) expect(screen.getByRole('group', { name: n })).toBeTruthy();
    money(screen.getByRole('group', { name: '식비' }), '한 달 예산', '300000');
    money(screen.getByRole('group', { name: '패션/쇼핑' }), '한 달 예산', '50000');
    fireEvent.click(within(screen.getByRole('group', { name: '교통' })).getByRole('button', { name: '교통 빼기' }));
    expect(screen.queryByRole('group', { name: '교통' })).toBeNull();
    // 카페는 한 달 한도로 바꿔요
    fireEvent.click(within(screen.getByRole('radiogroup', { name: '카페/간식 쓰는 방식' })).getByRole('radio', { name: '한 달 한도만' }));
    money(screen.getByRole('group', { name: '카페/간식' }), '한 달 예산', '40000');
    expect(screen.getByText('한 달 생활비 합계').parentElement!.textContent).toContain('390,000원');
    fireEvent.click(screen.getByRole('button', { name: '완료' }));
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith('/'));

    const data = current(h).ledger.data!;
    const byRole = (role: string) => data.accounts.find((a) => !a.deleted && a.role === role)!;
    const incomes = data.accounts.filter((a) => !a.deleted && a.role === 'income');
    // 사람마다 생활비 · 용돈 (2026-12). 함께 쓰는 고정지출 · 저축투자통장은 없어요
    const own = (role: string) => data.accounts.filter((a) => !a.deleted && a.role === role).map((a) => [a.name, a.ownerName, a.ownerEmail]);
    expect(own('fixed')).toEqual([['민지 생활비', '민지', 'minji@demo'], ['준호 생활비', '준호', null]]);
    expect(data.accounts.some((a) => !a.deleted && a.role === 'savings')).toBe(false);
    const livingOf = (name: string) => data.accounts.find((a) => !a.deleted && a.role === 'fixed' && a.ownerName === name)!.id;
    expect(incomes.map((a) => [a.name, a.ownerName, a.ownerEmail])).toEqual([['월급통장', null, null]]);
    expect(incomes[0]!.openingBalance).toBe(1_000_000);
    expect(byRole('event').openingBalance).toBe(600_000);
    const plans = data.incomePlans.filter((p) => !p.deleted);
    expect(plans.map((p) => [p.personName, p.personEmail, p.amount, p.dayOfMonth, p.accountId])).toEqual([
      ['민지', 'minji@demo', 3_000_000, 25, incomes[0]!.id],
      ['준호', null, 2_000_000, 21, incomes[0]!.id],
    ]);
    const rules = data.rules.filter((r) => !r.deleted);
    const wallets = data.accounts.filter((a) => !a.deleted && a.role === 'allowance');
    expect(wallets.map((a) => [a.name, a.ownerName, a.ownerEmail])).toEqual([['민지 용돈', '민지', 'minji@demo'], ['준호 용돈', '준호', null]]);
    expect(rules.map((r) => [r.fromAccountId, r.toAccountId, r.kind ?? 'fixed', r.amount, r.dayOfMonth])).toEqual([
      [incomes[0]!.id, livingOf('민지'), 'fixed', 2_000_000, 25],
      [incomes[0]!.id, byRole('event').id, 'fixed', 300_000, 25],
      [incomes[0]!.id, livingOf('준호'), 'fixed', 800_000, 21],
      [incomes[0]!.id, byRole('reservoir').id, 'fixed', 1_200_000, 21],
      [incomes[0]!.id, wallets[0]!.id, 'fixed', 300_000, 25],
      [incomes[0]!.id, byRole('reservoir').id, 'remainder', 0, 25],
    ]);
    expect(rules.every((r) => r.startMonth === '2026-11')).toBe(true);
    // 용돈 배분은 '알아서 맞추기'로 바뀌지 않게 표시한 id
    expect(isAllowanceRuleId(rules.find((r) => r.toAccountId === wallets[0]!.id)!.id)).toBe(true);
    // 용돈 종류의 고정지출 행은 만들지 않아요
    expect(data.fixedExpenses.some((f) => f.kind === 'allowance')).toBe(false);
    const fixed = data.fixedExpenses.filter((f) => !f.deleted);
    expect(fixed.map((f) => [f.kind, f.name, f.amount, f.kind === 'living' ? f.spread : '-'])).toEqual([
      ['bill', '월세', 800_000, '-'],
      ['living', '식비', 300_000, 'daily'],
      ['living', '카페/간식', 40_000, 'monthly'],
      ['living', '패션/쇼핑', 50_000, 'monthly'],
    ]);
    const cat = (n: string) => data.categories.find((c) => c.name === n)!.id;
    expect(fixed.filter((f) => f.kind === 'living').map((f) => f.categoryId)).toEqual([cat('식비'), cat('카페/간식'), cat('패션/쇼핑')]);
    // 월세는 준호 생활비에서, 생활비 항목은 민지 생활비에서
    expect(fixed.find((f) => f.name === '월세')!.accountId).toBe(livingOf('준호'));
    expect(fixed.filter((f) => f.kind === 'living').every((f) => f.accountId === livingOf('민지'))).toBe(true);
  });

  it('이전 단계로 돌아가 다시 저장해도 배분 규칙 · 수입 계획이 중복되지 않고, 뺀 사람의 계획은 지워요', async () => {
    const h = renderApp(<NewLedgerPage />);
    await startDemo(h);
    fireEvent.click(screen.getByRole('button', { name: '가계부 만들기' }));
    await screen.findByLabelText('월급통장');
    fireEvent.click(screen.getByRole('button', { name: '건너뛰기' }));
    await screen.findByRole('heading', { level: 1, name: '매달 배분' });
    fireEvent.change(within(screen.getByRole('group', { name: '민지' })).getByLabelText('이벤트통장'), {
      target: { value: '1000000' },
    });
    fireEvent.change(within(screen.getByRole('group', { name: '민지' })).getByLabelText('용돈'), { target: { value: '200000' } });
    fireEvent.click(screen.getByRole('button', { name: '사람 추가' }));
    const second = screen.getByRole('group', { name: '2번째 사람' });
    fireEvent.change(within(second).getByRole('combobox', { name: /누구 월급인가요/ }), { target: { value: '__manual__' } });
    fireEvent.change(within(second).getByLabelText('이름'), { target: { value: '준호' } });
    fireEvent.change(within(screen.getByRole('group', { name: '준호' })).getByLabelText('한 달 월급'), { target: { value: '2000000' } });
    fireEvent.click(screen.getByRole('button', { name: /다음/ }));
    await screen.findByRole('heading', { level: 1, name: '고정 지출' });
    const incomes = () => current(h).ledger.data!.accounts.filter((a) => !a.deleted && a.role === 'income');
    const plans = () => current(h).ledger.data!.incomePlans.filter((p) => !p.deleted);
    expect(incomes().map((a) => a.name)).toEqual(['월급통장']);
    expect(plans().map((p) => p.personName)).toEqual(['준호']);
    const wallets = () => current(h).ledger.data!.accounts.filter((a) => !a.deleted && a.role === 'allowance');
    // 사람마다 생활비 · 용돈 통장 (민지 것은 가계부를 만들 때 생겼어요)
    expect(wallets().map((a) => a.name)).toEqual(['민지 용돈', '준호 용돈']);
    const livings = () => current(h).ledger.data!.accounts.filter((a) => !a.deleted && a.role === 'fixed');
    expect(livings().map((a) => a.name)).toEqual(['민지 생활비', '준호 생활비']);

    fireEvent.click(screen.getByRole('button', { name: /이전/ }));
    await screen.findByRole('heading', { level: 1, name: '매달 배분' });
    fireEvent.change(within(screen.getByRole('group', { name: '민지' })).getByLabelText('이벤트통장'), {
      target: { value: '1200000' },
    });
    // 용돈을 비우면 배분을 빼요. 뺀 사람(준호)의 생활비 · 용돈 통장은 지움 표시
    fireEvent.change(within(screen.getByRole('group', { name: '민지' })).getByLabelText('용돈'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '준호 빼기' }));
    fireEvent.click(screen.getByRole('button', { name: /다음/ }));
    await screen.findByRole('heading', { level: 1, name: '고정 지출' });
    const rules = current(h).ledger.data!.rules.filter((r) => !r.deleted);
    expect(rules.map((r) => [r.kind ?? 'fixed', r.amount])).toEqual([
      ['fixed', 1_200_000],
      ['remainder', 0],
    ]);
    expect(incomes().map((a) => a.name)).toEqual(['월급통장']);
    expect(plans()).toEqual([]);
    expect(wallets().map((a) => a.name)).toEqual(['민지 용돈']);
    expect(livings().map((a) => a.name)).toEqual(['민지 생활비']);
    fireEvent.click(screen.getByRole('button', { name: '건너뛰기' }));
    await screen.findByRole('heading', { level: 1, name: '생활비 예산' });
    fireEvent.click(screen.getByRole('button', { name: '나중에 할게요' }));
    expect(nav.router.replace).toHaveBeenCalledWith('/');
  });

  it('개인: 이름 → 용돈 통장 시작 잔액 → 홈 (공용 가계부 연결은 묻지 않아요)', async () => {
    const h = renderApp(<NewLedgerPage />);
    await startDemo(h);
    fireEvent.click(screen.getByRole('radio', { name: /개인 가계부/ }));
    expect((screen.getByLabelText(/가계부 이름/) as HTMLInputElement).value).toBe('내 용돈 가계부');
    expect(screen.getByRole('list', { name: '2단계 중 1단계' })).toBeTruthy();
    expect(screen.queryByLabelText(/공용 가계부 연결/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '가계부 만들기' }));
    await screen.findByLabelText('용돈');
    const settings = current(h).ledger.data!.settings;
    expect(settings.kind).toBe('personal');
    expect(settings.sharedLedgerId).toBeNull();
    typeMoney('용돈', '50000');
    fireEvent.click(screen.getByRole('button', { name: '완료' }));
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith('/'));
    expect(current(h).ledger.data!.accounts[0]!.openingBalance).toBe(50_000);
  });
});
