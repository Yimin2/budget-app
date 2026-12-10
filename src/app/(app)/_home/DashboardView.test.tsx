// @vitest-environment jsdom
/* 홈 대시보드 (2026-12): 항목별 생활비 · 숫자 세 칸 · 챙길 것 · 돈 흐름 · 12개월 · 자산 · 대출 — 체험 가계부(지어낸 예시)로 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatManShort, latestAssetSnapshot, monthSpentSummary } from '@/domain';
import { HomeView } from './HomeView';
import { makeHarness } from './testUtils';
import { peekPendingBankFile, setPendingBankFile } from '../history/_import/pendingFile';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

afterEach(cleanup);

async function renderHome(opts: { couple?: boolean; history?: boolean } = {}) {
  const h = makeHarness(opts);
  await act(async () => {
    render(<HomeView />, { wrapper: h.Wrapper });
  });
  return h;
}

describe('홈 대시보드 (부부 예시 · 지난 기록)', () => {
  it('숫자 세 칸: 이번 달 쓴 돈(둘이) · 남을 돈 예상 · 순자산, 맨 위에 마지막으로 올린 날', async () => {
    const h = await renderHome({ couple: true, history: true });
    await screen.findByRole('region', { name: '항목별 생활비 · 민지' });
    expect(screen.getByTestId('home-source').textContent).toMatch(/11\/19/);
    const data = h.probe.ledger!.data!;
    const spent = screen.getByRole('region', { name: '이번 달 쓴 돈 (둘이)' });
    expect(within(spent).getByText(formatManShort(monthSpentSummary(data, h.probe.ledger!.today).total))).toBeTruthy();
    const left = screen.getByRole('region', { name: '이번 달 남을 돈 (예상)' });
    expect(within(left).getByText(/들어올 돈 600만 − 쓴 돈 · 예정/)).toBeTruthy();
    const net = screen.getByRole('region', { name: '순자산' });
    const snap = latestAssetSnapshot(data)!;
    expect(within(net).getByText(formatManShort(snap.net))).toBeTruthy();
  });

  it('항목별 생활비가 맨 앞, 그 뒤에 숫자 칸 · 챙길 것 · 돈 흐름 · 12개월 · 자산 · 대출 (보이는 순서 = 읽는 순서)', async () => {
    await renderHome({ couple: true, history: true });
    await screen.findByRole('region', { name: '항목별 생활비 · 민지' });
    const names = screen.getAllByRole('region').map((r) => r.getAttribute('aria-labelledby') && document.getElementById(r.getAttribute('aria-labelledby')!)?.textContent);
    const order = ['항목별 생활비 · 민지', '이번 달 쓴 돈 (둘이)', '순자산', '챙길 것', '이번 달 돈 흐름', '12개월 들어온 돈 · 나간 돈', '자산 · 대출'];
    const idx = order.map((n) => names.indexOf(n));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });

  it('챙길 것: 줄마다 그 화면으로 가고, 마지막으로 엑셀 올린 날을 보여 줘요', async () => {
    await renderHome({ couple: true, history: true });
    const todo = await screen.findByRole('region', { name: '챙길 것' });
    const upload = within(todo).getByRole('link', { name: /엑셀 내역 올리기/ });
    expect(upload.getAttribute('href')).toBe('/history?import=banksalad');
    expect(upload.textContent).toMatch(/마지막으로 올린 날 11\/19/);
    expect(within(todo).getByRole('link', { name: /정산 · 줄 돈/ }).getAttribute('href')).toBe('/plan/settle');
  });

  it('돈 흐름: 월급 → 통장 묶음 → 쓴 곳, 금액은 만 단위', async () => {
    await renderHome({ couple: true, history: true });
    const flow = await screen.findByRole('region', { name: '이번 달 돈 흐름' });
    const income = within(flow).getByRole('list', { name: '들어온 돈' });
    expect(within(income).getByRole('listitem').getAttribute('aria-label')).toMatch(/^월급 600만 \(민지 월급 320만 예정, 준호 월급 280만 예정\)$/);
    const groups = within(within(flow).getByRole('list', { name: '통장' })).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'));
    expect(groups[0]).toMatch(/^생활비 들어온 돈 200만 쓴 돈 /);
    expect(within(flow).getByRole('list', { name: '쓴 곳' })).toBeTruthy();
  });

  it('자산 · 대출: 엑셀 기준일 · 종류별 · 순자산', async () => {
    await renderHome({ couple: true, history: true });
    const card = await screen.findByRole('region', { name: '자산 · 대출' });
    expect(within(card).getByText('엑셀 11/19 기준')).toBeTruthy();
    expect(within(card).getByText('학자금대출')).toBeTruthy();
    expect(within(card).getByText('순자산')).toBeTruthy();
  });
});

describe('홈 대시보드 — 엑셀을 안 올렸을 때', () => {
  it('순자산 · 자산 카드는 "엑셀 올리면 보여요"로 올리기 화면에 가요', async () => {
    await renderHome();
    await screen.findByRole('region', { name: '항목별 생활비' });
    const net = screen.getByRole('region', { name: '순자산' });
    // 누르면 곧바로 파일 고르기 → 고르면 파일을 들고 올리기 화면으로 가요
    const input = within(net).getByLabelText('뱅크샐러드 엑셀 파일 고르기');
    const file = new File(['x'], '뱅샐.xlsx');
    fireEvent.change(input, { target: { files: [file] } });
    expect(push).toHaveBeenCalledWith('/history?import=banksalad');
    expect(peekPendingBankFile()).toBe(file);
    setPendingBankFile(null);
    const card = screen.getByRole('region', { name: '자산 · 대출' });
    expect(within(card).getByText(/엑셀 올리면 보여요/)).toBeTruthy();
    expect(within(card).getByRole('link', { name: '엑셀 내역 올리기' }).getAttribute('href')).toBe('/history?import=banksalad');
    const todo = screen.getByRole('region', { name: '챙길 것' });
    expect(within(todo).getByRole('link', { name: /엑셀 내역 올리기/ }).textContent).toMatch(/뱅크샐러드 엑셀로 올려요/);
  });
});
