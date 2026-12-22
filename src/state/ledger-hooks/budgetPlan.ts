import { useCallback } from 'react';
import { DEFAULT_BUDGET_GROUPS, budgetSentId, newId, prevMonth } from '@/domain';
import type { BudgetGroup, BudgetLine, BudgetSent, LedgerData, Won, YearMonth } from '@/domain/types';
import type { LedgerApi } from '../types';
import type { SettleRecordActionsCtx } from './settleRecords';

type BudgetTable = 'budgetGroups' | 'budgetLines' | 'budgetSent';
type BudgetRow = BudgetGroup | BudgetLine | BudgetSent;

/** 한 달 예산표 (2026-12): 묶음 · 항목 · 보냈어요 체크. 지우기는 삭제됨으로만 (줄을 없애지 않아요) */
export function useBudgetPlanActions(ctx: SettleRecordActionsCtx) {
  const { requireData, mutate, nowIso } = ctx;

  const save = useCallback(
    async <T extends BudgetTable>(table: T, rows: BudgetRow[], failMessage: string) => {
      if (rows.length === 0) return;
      const byId = new Map(rows.map((r) => [r.id, r] as const));
      await mutate(
        (cur: LedgerData) => {
          const list = (cur[table] ?? []) as BudgetRow[];
          const known = new Set(list.map((r) => r.id));
          return { ...cur, [table]: [...list.map((r) => byId.get(r.id) ?? r), ...rows.filter((r) => !known.has(r.id))] };
        },
        (repo) => repo.upsertMany(table, rows as never),
        failMessage,
      );
    },
    [mutate],
  );

  /** 기본 묶음 + 사람마다 월급 줄 (금액 · 월급날은 비워 둬요) */
  const seedBudgetGroups = useCallback<LedgerApi['seedBudgetGroups']>(
    async (people, month) => {
      const have = (requireData().data.budgetGroups ?? []).filter((g) => !g.deleted);
      if (have.length > 0) return;
      const groups: BudgetGroup[] = DEFAULT_BUDGET_GROUPS.map((g) => ({ ...g, payer: null, remainder: g.remainder ?? false, saving: null, accounts: {}, id: newId(), deleted: false }));
      await save('budgetGroups', groups, '예산 묶음을 만들지 못했어요');
      const income = groups.find((g) => g.kind === 'in');
      if (!income) return;
      const lines: BudgetLine[] = people.map((who, order) => ({
        id: newId(), groupId: income.id, section: 'spend', name: '월급', who, due: '', payDay: null, memo: '', amount: 0,
        startMonth: month, endMonth: null, monthAmounts: {}, order, deleted: false,
      }));
      await save('budgetLines', lines, '월급 줄을 만들지 못했어요');
    },
    [requireData, save],
  );

  const saveBudgetGroup = useCallback<LedgerApi['saveBudgetGroup']>(
    async (input) => {
      const name = input.name.trim();
      if (!name && !input.deleted) throw new Error('묶음 이름을 입력해 주세요');
      const groups = requireData().data.budgetGroups ?? [];
      const row: BudgetGroup = {
        id: input.id || newId(),
        name,
        icon: input.icon?.trim() ?? '',
        kind: input.kind,
        day: Math.min(31, Math.max(1, Math.round(input.day || 1))),
        payer: input.kind === 'out' && !input.remainder ? input.payer?.trim() || null : null,
        remainder: input.kind === 'out' ? input.remainder ?? false : false,
        saving: input.kind === 'out' && typeof input.saving === 'boolean' ? input.saving : null,
        accounts: input.accounts ?? groups.find((g) => g.id === input.id)?.accounts ?? {},
        order: input.order ?? groups.reduce((m, g) => Math.max(m, g.order + 1), 0),
        deleted: input.deleted ?? false,
      };
      await save('budgetGroups', [row], '예산 묶음을 저장하지 못했어요');
      return row;
    },
    [requireData, save],
  );

  const saveBudgetLine = useCallback<LedgerApi['saveBudgetLine']>(
    async (input) => {
      const name = input.name.trim();
      if (!name) throw new Error('항목 이름을 입력해 주세요');
      if (!(input.amount >= 0)) throw new Error('금액을 확인해 주세요');
      const lines = requireData().data.budgetLines ?? [];
      const old = input.id ? lines.find((l) => l.id === input.id) : undefined;
      const row: BudgetLine = {
        id: input.id || newId(),
        groupId: input.groupId,
        section: input.section,
        name,
        who: input.who.trim() || '함께',
        due: input.due.trim(),
        payDay: typeof input.payDay === 'number' && input.payDay >= 1 ? Math.min(31, Math.round(input.payDay)) : null,
        memo: input.memo.trim(),
        amount: old ? old.amount : Math.round(input.amount),
        cutTo: input.cutTo === undefined ? old?.cutTo ?? null : input.cutTo === null ? null : Math.max(0, Math.round(input.cutTo)),
        startMonth: old && !input.moveStart ? old.startMonth : input.startMonth,
        endMonth: old ? old.endMonth : null,
        monthAmounts: old ? old.monthAmounts : {},
        order: old ? old.order : lines.filter((l) => l.groupId === input.groupId).reduce((m, l) => Math.max(m, l.order + 1), 0),
        deleted: false,
      };
      await save('budgetLines', [row], '예산 항목을 저장하지 못했어요');
      return row;
    },
    [requireData, save],
  );

  /** 금액 바꾸기: month = 이번 달만, monthly = 그 달부터 매달 (지난 달 금액은 그대로 둬요) */
  const setBudgetLineAmount = useCallback<LedgerApi['setBudgetLineAmount']>(
    async (lineId, amount: Won, month: YearMonth, mode) => {
      if (!(amount >= 0)) throw new Error('금액을 확인해 주세요');
      const value = Math.round(amount);
      const line = (requireData().data.budgetLines ?? []).find((l) => l.id === lineId);
      if (!line) throw new Error('예산 항목을 찾을 수 없어요');
      if (mode === 'month') {
        await save('budgetLines', [{ ...line, monthAmounts: { ...line.monthAmounts, [month]: value } }], '금액을 저장하지 못했어요');
        return;
      }
      const later = Object.fromEntries(Object.entries(line.monthAmounts).filter(([m]) => m > month));
      const earlier = Object.fromEntries(Object.entries(line.monthAmounts).filter(([m]) => m < month));
      if (line.startMonth >= month) {
        await save('budgetLines', [{ ...line, amount: value, monthAmounts: { ...earlier, ...later } }], '금액을 저장하지 못했어요');
        return;
      }
      const ended: BudgetLine = { ...line, endMonth: prevMonth(month), monthAmounts: earlier };
      const next: BudgetLine = { ...line, id: newId(), amount: value, startMonth: month, monthAmounts: later };
      await save('budgetLines', [ended, next], '금액을 저장하지 못했어요');
    },
    [requireData, save],
  );

  /** 항목 지우기: 그 달부터 빼요 (지난 달에 있던 줄은 지난 달에 남아요) */
  const deleteBudgetLine = useCallback<LedgerApi['deleteBudgetLine']>(
    async (lineId, month) => {
      const line = (requireData().data.budgetLines ?? []).find((l) => l.id === lineId);
      if (!line) return;
      const row: BudgetLine = line.startMonth >= month ? { ...line, deleted: true } : { ...line, endMonth: prevMonth(month) };
      await save('budgetLines', [row], '예산 항목을 지우지 못했어요');
    },
    [requireData, save],
  );

  const restoreBudgetLine = useCallback<LedgerApi['restoreBudgetLine']>(
    async (line) => save('budgetLines', [line], '되돌리지 못했어요'),
    [save],
  );

  const setBudgetAccount = useCallback<LedgerApi['setBudgetAccount']>(
    async (groupId, who, text) => {
      const group = (requireData().data.budgetGroups ?? []).find((g) => g.id === groupId);
      if (!group) throw new Error('예산 묶음을 찾을 수 없어요');
      const accounts = { ...group.accounts, [who ?? '']: text.trim() };
      if (!text.trim()) delete accounts[who ?? ''];
      await save('budgetGroups', [{ ...group, accounts }], '받는 통장을 저장하지 못했어요');
    },
    [requireData, save],
  );

  const setBudgetSent = useCallback<LedgerApi['setBudgetSent']>(
    async ({ month, groupId, who, amount, sent }) => {
      const id = budgetSentId(month, groupId, who ?? '');
      const row: BudgetSent = { id, month, groupId, who: who ?? '', amount, sentAt: sent ? nowIso() : null, deleted: !sent };
      await save('budgetSent', [row], sent ? '보냈다고 기록하지 못했어요' : '체크를 풀지 못했어요');
    },
    [nowIso, save],
  );

  return { seedBudgetGroups, saveBudgetGroup, saveBudgetLine, setBudgetLineAmount, deleteBudgetLine, restoreBudgetLine, setBudgetAccount, setBudgetSent };
}
