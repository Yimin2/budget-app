import { useCallback } from 'react';
import { assetSnapshotRows } from '@/domain';
import type { AssetSnapshotRow, Transfer } from '@/domain/types';
import type { LedgerApi } from '../types';
import type { ImportActionsCtx } from './importFile';

/** 엑셀 내역 올리기 (PLAN 4-16): 기억할 것 저장 · 수입 기록 · 되돌리기 · 자산현황 저장. 지출은 addExpenses 로 써요 */
export function useBankImportActions(ctx: ImportActionsCtx) {
  const { requireData, mutate, stamp, nowIso } = ctx;

  const saveBankImportPrefs = useCallback<LedgerApi['saveBankImportPrefs']>(
    async (prefs, merchants) => {
      const patch = { bankImport: prefs, ...(merchants ? { bankMerchants: merchants } : {}) };
      await mutate(
        (d) => ({ ...d, settings: { ...d.settings, ...patch } }),
        (r) => r.updateSettings(patch),
        '엑셀 올리기 설정을 저장하지 못했어요',
      );
    },
    [mutate],
  );

  /** 수입 줄: 정한 id 의 수입 이체. 이미 있는(지우지 않은) id 는 건너뛰고, 되돌려 지운 id 는 되살려요 */
  const addImportedIncomes = useCallback<LedgerApi['addImportedIncomes']>(
    async (inputs) => {
      if (inputs.length === 0) return [];
      const { data: d } = requireData();
      const byId = new Map(d.transfers.map((t) => [t.id, t] as const));
      const s = stamp();
      const rows: Transfer[] = [];
      for (const input of inputs) {
        const old = byId.get(input.id);
        if (old && !old.deleted) continue;
        if (!(input.amount > 0)) throw new Error('금액을 확인해 주세요');
        rows.push({
          id: input.id,
          date: input.date,
          kind: 'income',
          fromAccountId: null,
          toAccountId: input.accountId,
          amount: Math.round(input.amount),
          status: 'done',
          ruleId: null,
          memo: input.memo,
          ...s,
          ...(old ? { createdAt: old.createdAt } : {}),
        });
      }
      if (rows.length === 0) return [];
      const next = new Map(rows.map((r) => [r.id, r] as const));
      await mutate(
        (cur) => ({
          ...cur,
          transfers: [...cur.transfers.map((t) => next.get(t.id) ?? t), ...rows.filter((r) => !byId.has(r.id))],
        }),
        (repo) => repo.upsertMany('transfers', rows),
        '수입을 기록하지 못했어요',
      );
      return rows.map((r) => r.id);
    },
    [requireData, stamp, mutate],
  );

  const deleteImportedIncomes = useCallback<LedgerApi['deleteImportedIncomes']>(
    async (ids) => {
      const want = new Set(ids);
      const updatedAt = nowIso();
      const rows = requireData().data.transfers.filter((t) => want.has(t.id) && !t.deleted).map((t) => ({ ...t, deleted: true, updatedAt }));
      if (rows.length === 0) return 0;
      const byId = new Map(rows.map((r) => [r.id, r] as const));
      await mutate(
        (cur) => ({ ...cur, transfers: cur.transfers.map((t) => byId.get(t.id) ?? t) }),
        (repo) => repo.upsertMany('transfers', rows),
        '수입을 지우지 못했어요',
      );
      return rows.length;
    },
    [requireData, nowIso, mutate],
  );

  /** 자산현황 저장: 같은 기준일 줄은 덮어쓰고, 그날 줄 중 이번에 없는 것은 지워요 (같은 날 다시 올려도 늘지 않게) */
  const saveAssetSnapshot = useCallback<LedgerApi['saveAssetSnapshot']>(
    async (items, date) => {
      const rows = assetSnapshotRows(items, date);
      const ids = new Set(rows.map((r) => r.id));
      const stale = (requireData().data.assets ?? [])
        .filter((a) => a.date === date && !a.deleted && !ids.has(a.id))
        .map((a) => ({ ...a, deleted: true }));
      const all: AssetSnapshotRow[] = [...rows, ...stale];
      if (all.length === 0) return 0;
      const byId = new Map(all.map((r) => [r.id, r] as const));
      await mutate(
        (cur) => {
          const list = cur.assets ?? [];
          const known = new Set(list.map((a) => a.id));
          return { ...cur, assets: [...list.map((a) => byId.get(a.id) ?? a), ...all.filter((r) => !known.has(r.id))] };
        },
        (repo) => repo.upsertMany('assets', all),
        '자산 현황을 저장하지 못했어요',
      );
      return rows.length;
    },
    [requireData, mutate],
  );

  return { saveBankImportPrefs, addImportedIncomes, deleteImportedIncomes, saveAssetSnapshot };
}
