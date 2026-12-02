// @vitest-environment jsdom
/**
 * 통장 구성 자동 정리 (2026-12): 예전 5통장 시트를 열면 고정지출통장의 고정비 · 생활비 항목을 각자 생활비로 옮기고 닫아요.
 * 저축투자통장도 닫고 그 배분은 저수지로. 행은 지우지 않고, 한 번 알리고, 다시 열면 쓰지 않아요
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useLayoutEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoLedger } from '@/domain';
import type { LedgerData } from '@/domain/types';
import { AppProviders, useLedger, type GoogleDeps, type LedgerApi, type StateDeps } from '@/state';
import { SESSION_KEY } from '@/state/storageKeys';
import { createMemoryStorage, LocalBackend } from '@/storage';
import type { LedgerBackend, LedgerRef } from '@/storage/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

afterEach(cleanup);

const ME = { email: 'minji@demo', name: '민지', picture: null };

function fakeGoogle(): GoogleDeps {
  return {
    isGoogleConfigured: () => true,
    signIn: async () => ME,
    signOut: () => {},
    restoreSession: () => new Promise(() => {}),
    pickSpreadsheet: async () => null,
    getAccessToken: async () => 'token',
  };
}

const box: { ledger: LedgerApi | null } = { ledger: null };
function Probe() {
  const ledger = useLedger();
  useLayoutEffect(() => {
    box.ledger = ledger;
  });
  return null;
}

async function setup(data: LedgerData) {
  const inner = new LocalBackend(createMemoryStorage());
  const created = await inner.create(data);
  const ref: LedgerRef = { ...created, source: 'sheets' };
  const writes: string[] = [];
  const sheets: LedgerBackend = {
    source: 'sheets',
    create: async () => ref,
    open: (r) => {
      const repo = inner.open({ ...r, source: 'local' });
      return {
        ref: r,
        load: () => repo.load(),
        insert: (t, rows) => repo.insert(t, rows),
        upsert: (t, row) => repo.upsert(t, row),
        upsertMany: async (t, rows) => {
          writes.push(`${t}:${rows.map((x) => (x as { id?: string }).id ?? '').join(',')}`);
          await repo.upsertMany(t, rows);
        },
        updateSettings: (patch) => repo.updateSettings(patch),
      };
    },
    share: async () => {},
    describe: async () => ref,
    listSharing: async () => ({ users: [], complete: false }),
  };
  const storage = createMemoryStorage();
  storage.setItem(SESSION_KEY, JSON.stringify({ mode: 'google', user: ME, recentLedgers: [ref], activeLedgerId: ref.id }));
  const deps: Partial<StateDeps> = {
    google: fakeGoogle(),
    local: new LocalBackend(createMemoryStorage()),
    sheets,
    now: () => new Date(2026, 10, 20, 10),
    storage,
    restoreTimeoutMs: 10,
    demoCouple: false,
    demoHistory: false,
  };
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <AppProviders deps={deps}>
      <Probe />
      {children}
    </AppProviders>
  );
  await act(async () => {
    render(<div />, { wrapper: Wrapper });
  });
  await waitFor(() => expect(box.ledger?.status).toBe('ready'));
  return { writes, stored: () => inner.open({ ...ref, source: 'local' }).load() };
}

describe('통장 구성 자동 정리', () => {
  it('예전 5통장 시트: 고정비를 각자 생활비로 옮기고 고정지출 · 저축투자통장을 닫고 한 번 알려요. 다시 열면 쓰지 않아요', async () => {
    const sheet = createDemoLedger('2026-11-20', '2026-11-20T01:00:00.000Z', { claims: true });
    const s = await setup(sheet);
    await waitFor(() => expect(box.ledger!.notice).toMatch(/^고정지출통장을 정리했어요: 고정비 4건을 민지 생활비로, 1건을 준호 생활비로 옮겼어요/));
    expect(box.ledger!.notice).toContain('저축투자통장은 닫고, 매달 보내던 돈은 이제 저수지로 가요');

    const stored = await s.stored();
    const acc = (id: string) => stored.accounts.find((a) => a.id === id)!;
    expect(acc('demo-acc-fixed').deleted).toBe(true);
    expect(acc('demo-acc-savings').deleted).toBe(true);
    expect(acc('living:minji@demo')).toMatchObject({ name: '민지 생활비', role: 'fixed', deleted: false });
    // 행은 지우지 않아요: 원래 행이 모두 남아 있고, 지난 지출 · 이체는 그대로
    for (const table of ['accounts', 'fixedExpenses', 'rules', 'expenses', 'transfers'] as const) {
      const ids = new Set(stored[table].map((r) => r.id));
      expect(sheet[table].every((r) => ids.has(r.id))).toBe(true);
    }
    expect(stored.fixedExpenses.filter((f) => !f.deleted && f.accountId === 'demo-acc-fixed')).toEqual([]);
    expect(stored.rules.filter((r) => !r.deleted && (r.toAccountId === 'demo-acc-savings' || r.toAccountId === 'demo-acc-fixed'))).toEqual([]);
    // 화면에서도 닫은 통장은 빠지고 사람마다 생활비가 보여요
    expect(box.ledger!.activeAccounts.some((a) => a.role === 'savings' || a.id === 'demo-acc-fixed')).toBe(false);
    expect(box.ledger!.spenders.map((x) => [x.name, x.livingAccountId])).toEqual([
      ['민지', 'living:minji@demo'],
      ['준호', 'living:junho@demo'],
    ]);

    // 다시 열어도 정리할 게 없어요 (쓰지 않음)
    const before = s.writes.filter((w) => w.startsWith('accounts:') || w.startsWith('fixedExpenses:')).length;
    await act(async () => {
      await box.ledger!.reload();
    });
    expect(s.writes.filter((w) => w.startsWith('accounts:') || w.startsWith('fixedExpenses:')).length).toBe(before);
  });
});
