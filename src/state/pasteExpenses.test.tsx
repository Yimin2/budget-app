// @vitest-environment jsdom
/** 여러 건 한 번에 기록 (붙여넣어 기록) — 상태 계층 addExpenses · deleteExpenses */
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { DEMO_TRIP_ID } from '@/domain';
import type { LedgerData } from '@/domain/types';
import { createMemoryStorage, LocalBackend } from '@/storage';
import type { LedgerBackend } from '@/storage/types';
import { AppProviders } from './Providers';
import { useLedger } from './ledger';
import { useSession, type GoogleDeps, type StateDeps } from './session';

function fakeGoogle(): GoogleDeps {
  return {
    isGoogleConfigured: () => false,
    signIn: async () => ({ email: 'a@b.c', name: 'A', picture: null }),
    signOut: () => {},
    restoreSession: () => new Promise(() => {}),
    pickSpreadsheet: async () => null,
    getAccessToken: async () => 'token',
  };
}

function setup() {
  const local = new LocalBackend(createMemoryStorage());
  const deps: Partial<StateDeps> = {
    google: fakeGoogle(),
    local,
    sheets: {} as LedgerBackend,
    now: () => new Date(2026, 10, 20, 10, 0, 0),
    storage: createMemoryStorage(),
    restoreTimeoutMs: 50,
    demoCouple: false,
    demoHistory: false,
  };
  const wrapper = ({ children }: { children: ReactNode }) => <AppProviders deps={deps}>{children}</AppProviders>;
  const hook = renderHook(() => ({ session: useSession(), ledger: useLedger() }), { wrapper });
  return { ...hook, local };
}

async function startDemo(r: ReturnType<typeof setup>) {
  await waitFor(() => expect(r.result.current.session.status).toBe('signedOut'));
  await act(async () => {
    await r.result.current.session.startDemo();
  });
  await waitFor(() => expect(r.result.current.ledger.status).toBe('ready'));
}

const stored = (r: ReturnType<typeof setup>): Promise<LedgerData> => r.local.open(r.result.current.ledger.ref!).load();
const pastePending = (r: ReturnType<typeof setup>) => (r.result.current.ledger.claims?.pending ?? []).filter((c) => c.expense.id.startsWith('paste-'));

describe('addExpenses · deleteExpenses', () => {
  it('정한 id 로 한 번에 기록하고, 같은 id 로 다시 불러도 두 번 들어가지 않아요. deleteExpenses 로 묶음을 지워요', async () => {
    const r = setup();
    await startDemo(r);
    const l = r.result.current.ledger;
    const event = l.accountByRole('event')!.id;
    const payer = l.claimPayers[0]!;
    const inputs = [
      { id: 'paste-a', date: '2027-02-21', amount: 13_900, accountId: event, categoryId: null, memo: '롯데리아', paidBy: payer, tripId: DEMO_TRIP_ID },
      { id: 'paste-b', date: '2027-02-21', amount: 3_400, accountId: event, categoryId: null, memo: '팝콘 (400엔)', paidBy: payer, tripId: DEMO_TRIP_ID },
    ];
    const before = (await stored(r)).expenses.length;
    await act(async () => {
      await r.result.current.ledger.addExpenses(inputs);
    });
    // 재시도 (끊긴 뒤 다시 누름)
    await act(async () => {
      await r.result.current.ledger.addExpenses(inputs);
    });
    let saved = await stored(r);
    expect(saved.expenses.length).toBe(before + 2);
    const a = saved.expenses.find((e) => e.id === 'paste-a')!;
    expect(a).toMatchObject({ paidBy: payer, tripId: DEMO_TRIP_ID, amount: 13_900, accountId: event });
    expect(a.claimDue).toBeTruthy();
    expect(pastePending(r)).toHaveLength(2);

    let n = 0;
    await act(async () => {
      n = await r.result.current.ledger.deleteExpenses(['paste-a', 'paste-b']);
    });
    expect(n).toBe(2);
    saved = await stored(r);
    expect(saved.expenses.filter((e) => e.id.startsWith('paste-')).every((e) => e.deleted)).toBe(true);
    expect(pastePending(r)).toHaveLength(0);
  });

  it('같은 묶음 안에 같은 id 가 두 번이면 아무것도 쓰지 않아요', async () => {
    const r = setup();
    await startDemo(r);
    const event = r.result.current.ledger.accountByRole('event')!.id;
    const row = { id: 'paste-x', date: '2027-02-21', amount: 1000, accountId: event, categoryId: null };
    await expect(r.result.current.ledger.addExpenses([row, row])).rejects.toThrow('같은 기록이 두 번 들어 있어요');
    expect((await stored(r)).expenses.some((e) => e.id === 'paste-x')).toBe(false);
  });
});
