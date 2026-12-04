// @vitest-environment jsdom
/** 엑셀 내역 올리기 — 상태 계층 (기억할 것 · 수입 · 자산현황). 가짜 데이터만 */
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { latestAssetSnapshot, lastBankUpload, type AssetItem } from '@/domain';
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

const items: AssetItem[] = [
  { group: '자산', kind: '자유입출금', name: '가짜 통장', amount: 1_000_000, principal: null, rate: null, interest: null },
  { group: '부채', kind: '신용대출', name: '모의 대출', amount: 300_000, principal: 500_000, rate: null, interest: 4.2 },
];

describe('엑셀 내역 올리기 상태', () => {
  it('기억할 것(짝 · 규칙 · 뺀 줄 · 마지막으로 올린 날)을 설정에 저장해요', async () => {
    const r = setup();
    await startDemo(r);
    const prefs = {
      map: { 식비: 'x' },
      last: '2026-11-19',
      skipped: ['2026-11-02T12:00:00:-1000:abcdefg'],
      rules: [{ kind: 'content' as const, value: '하이패스' }],
      uploads: { 'a@b.c': { at: '2026-11-20', from: '2026-11-01', to: '2026-11-19' } },
    };
    await act(async () => {
      await r.result.current.ledger.saveBankImportPrefs(prefs);
    });
    expect((await stored(r)).settings.bankImport).toEqual(prefs);
    expect(lastBankUpload(r.result.current.ledger.data!, 'a@b.c')!.at).toBe('2026-11-20');
  });

  it('수입은 정한 id 로 한 번만 · 되돌리면 지우고 · 다시 올리면 되살려요', async () => {
    const r = setup();
    await startDemo(r);
    const income = r.result.current.ledger.accountByRole('income')!.id;
    const input = [{ id: 'imp:banksalad:2026-11-05T09:00:00:50000:abcdefg', date: '2026-11-05', amount: 50_000, accountId: income, memo: '중고 판매' }];
    let ids: string[] = [];
    await act(async () => {
      ids = await r.result.current.ledger.addImportedIncomes(input);
    });
    expect(ids).toEqual([input[0]!.id]);
    await act(async () => {
      ids = await r.result.current.ledger.addImportedIncomes(input);
    });
    expect(ids).toEqual([]);
    let t = (await stored(r)).transfers.filter((x) => x.id === input[0]!.id);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ kind: 'income', toAccountId: income, amount: 50_000, deleted: false });
    await act(async () => {
      expect(await r.result.current.ledger.deleteImportedIncomes(ids.length ? ids : [input[0]!.id])).toBe(1);
    });
    expect((await stored(r)).transfers.find((x) => x.id === input[0]!.id)!.deleted).toBe(true);
    await act(async () => {
      await r.result.current.ledger.addImportedIncomes(input);
    });
    t = (await stored(r)).transfers.filter((x) => x.id === input[0]!.id);
    expect(t).toHaveLength(1);
    expect(t[0]!.deleted).toBe(false);
  });

  it('자산현황: 같은 기준일은 덮어쓰고, 그날 빠진 줄은 지워요', async () => {
    const r = setup();
    await startDemo(r);
    await act(async () => {
      expect(await r.result.current.ledger.saveAssetSnapshot(items, '2026-11-20')).toBe(2);
    });
    await act(async () => {
      await r.result.current.ledger.saveAssetSnapshot([{ ...items[0]!, amount: 2_000_000 }], '2026-11-20');
    });
    const saved = (await stored(r)).assets!;
    expect(saved).toHaveLength(2);
    expect(saved.find((a) => a.group === '자산')).toMatchObject({ amount: 2_000_000, deleted: false });
    expect(saved.find((a) => a.group === '부채')!.deleted).toBe(true);
    expect(latestAssetSnapshot(r.result.current.ledger.data!)).toMatchObject({ date: '2026-11-20', assets: 2_000_000, debts: 0 });
  });
});
