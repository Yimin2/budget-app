import { useCallback, useRef } from 'react';
import {
  CLAIM_ACCOUNT_ERROR, canClaimOnAccount, claimAccountFor, claimTransferId,
  claimLoanTransferId, expenseLoanTransferId, followLoanTransfers, computeClaimDue,
  isClaimExpense, isClaimSettled, newId, isTripItem,
} from '@/domain';
import type { Expense, Id, Transfer } from '@/domain/types';
import type { LedgerApi, NewExpense } from '../types';
import { upsertIn } from './helpers';
import type { LedgerDerivedCtx } from './derived';

/** 지출 기록 · 고치기 · 지우기 */
export function useExpenseActions(ctx: LedgerDerivedCtx) {
  const {
    todayRef, nowIso, requireData, mutate, upsertRow, insertRows, stamp,
  } = ctx;
  /* ---------- 지출 ---------- */

  /**
   * 저장에 실패한 지출의 id. 같은 내용으로 다시 누르면 그 id 를 다시 써요 — 응답만 끊기고 시트에는 이미 적힌 경우
   * 같은 지출이 두 번 들어가지 않게 (insert 는 시트에 있는 id 를 건너뛰어요)
   */
  const failedAdd = useRef<{ sig: string; id: Id } | null>(null);

  /** 지출의 여행 칸. 여행 id 가 있으면 지우지 않은 여행인지 확인해요 (지금 묶인 여행은 지웠어도 그대로) */
  const tripFields = useCallback(
    (tripId: Id | null | undefined, tripItem: unknown, keep?: Id | null): Pick<Expense, 'tripId' | 'tripItem'> => {
      const id = tripId?.trim() || null;
      if (!id) return {};
      const t = requireData().data.trips.find((x) => x.id === id);
      if (!t || (t.deleted && id !== keep)) throw new Error('여행을 찾을 수 없어요. 여행을 다시 골라 주세요');
      return { tripId: id, tripItem: isTripItem(tripItem) ? tripItem : null };
    },
    [requireData],
  );

  const addExpense = useCallback(
    async (input: NewExpense): Promise<Expense> => {
      if (!(input.amount > 0)) throw new Error('금액을 입력해 주세요');
      const amount = Math.round(input.amount);
      const payer = input.paidBy?.trim() || null;
      let claim: Pick<Expense, 'paidBy' | 'claimAccountId' | 'claimDue'> = {};
      if (payer) {
        const { data: d } = requireData();
        if (!canClaimOnAccount(d, input.accountId)) throw new Error(CLAIM_ACCOUNT_ERROR);
        claim = {
          paidBy: payer,
          claimAccountId: claimAccountFor(d, payer),
          claimDue: computeClaimDue(d, { accountId: input.accountId, amount }, todayRef.current),
        };
      }
      const trip = tripFields(input.tripId, input.tripItem);
      // 일정과 여행은 하나만 (둘 다 묶으면 일정 남은 금액과 여행 남은 예산에서 두 번 빠진다)
      if (trip.tripId && input.eventId) throw new Error('일정과 여행 중 하나만 연결해 주세요');
      const sig = JSON.stringify(input);
      const id = failedAdd.current?.sig === sig ? failedAdd.current.id : newId();
      const row: Expense = {
        id,
        date: input.date,
        amount,
        accountId: input.accountId,
        categoryId: input.categoryId,
        memo: input.memo ?? '',
        eventId: input.eventId ?? null,
        fixedExpenseId: null,
        ...stamp(),
        ...claim,
        ...trip,
        ...(input.excluded ? { excluded: true } : {}),
        ...(input.subcategory?.trim() ? { subcategory: input.subcategory.trim() } : {}),
        ...(payer && input.fromReservoir ? { fromReservoir: true } : {}),
        ...(payer && input.installmentNo ? { installmentNo: input.installmentNo, installmentCount: input.installmentCount } : {}),
      };
      try {
        await insertRows('expenses', [row], '지출을 기록하지 못했어요');
      } catch (err) {
        failedAdd.current = { sig, id };
        throw err;
      }
      failedAdd.current = null;
      return row;
    },
    [tripFields, stamp, insertRows, requireData, todayRef],
  );

  /**
   * 여러 건을 한 번에 기록 (붙여넣어 기록). 행마다 부르는 쪽이 정한 id 를 써서, 다시 눌러도(재시도 · 두 번 누름) 이미 저장된 id 는
   * 건너뛰어요 — 일부만 두 번 들어가지 않아요. 저장은 한 번의 추가(append)예요.
   * 청구(낸 사람)는 addExpense 와 같은 규칙. 정산일은 앞 줄부터 차례로 셈해 같은 묶음의 앞 청구도 '다른 청구'로 쳐요
   */
  const addExpenses = useCallback<LedgerApi['addExpenses']>(
    async (inputs) => {
      if (inputs.length === 0) return [];
      const { data: d } = requireData();
      const ids = new Set<string>();
      const s = stamp();
      const rows: Expense[] = [];
      let work = d;
      for (const input of inputs) {
        const id = input.id.trim();
        if (!id || ids.has(id)) throw new Error('같은 기록이 두 번 들어 있어요');
        ids.add(id);
        if (!(input.amount > 0)) throw new Error('금액을 입력해 주세요');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('날짜를 확인해 주세요');
        const amount = Math.round(input.amount);
        const payer = input.paidBy?.trim() || null;
        let claim: Pick<Expense, 'paidBy' | 'claimAccountId' | 'claimDue'> = {};
        if (payer) {
          if (!canClaimOnAccount(d, input.accountId)) throw new Error(CLAIM_ACCOUNT_ERROR);
          claim = {
            paidBy: payer,
            claimAccountId: claimAccountFor(d, payer),
            claimDue: computeClaimDue(work, { accountId: input.accountId, amount }, todayRef.current),
          };
        }
        const trip = tripFields(input.tripId, input.tripItem);
        if (trip.tripId && input.eventId) throw new Error('일정과 여행 중 하나만 연결해 주세요');
        const row: Expense = {
          id,
          date: input.date,
          amount,
          accountId: input.accountId,
          categoryId: input.categoryId,
          memo: input.memo ?? '',
          eventId: input.eventId ?? null,
          fixedExpenseId: null,
          ...s,
          ...claim,
          ...trip,
          ...(input.excluded ? { excluded: true } : {}),
          ...(input.subcategory?.trim() ? { subcategory: input.subcategory.trim() } : {}),
          ...(payer && input.fromReservoir ? { fromReservoir: true } : {}),
          ...(payer && input.installmentNo ? { installmentNo: input.installmentNo, installmentCount: input.installmentCount } : {}),
        };
        rows.push(row);
        if (payer) work = { ...work, expenses: [...work.expenses, row] };
      }
      // 이미 저장된 id 는 건너뛰어요 (repository.insert 와 같은 규칙)
      const fresh = rows.filter((r) => !d.expenses.some((e) => e.id === r.id));
      if (fresh.length > 0) await insertRows('expenses', fresh, '지출을 기록하지 못했어요');
      return rows;
    },
    [requireData, stamp, tripFields, insertRows, todayRef],
  );

  const setExpenseExclusions = useCallback<LedgerApi['setExpenseExclusions']>(
    async (changes) => {
      const { data: d } = requireData();
      const at = nowIso();
      const rows: Expense[] = [];
      for (const c of changes) {
        const prev = d.expenses.find((e) => e.id === c.id && !e.deleted);
        if (!prev || (prev.excluded === true) === c.excluded) continue;
        const { excluded: _old, ...rest } = prev;
        rows.push({ ...rest, ...(c.excluded ? { excluded: true } : {}), updatedAt: at });
      }
      if (rows.length === 0) return 0;
      const byId = new Map(rows.map((r) => [r.id, r]));
      // 화면에 먼저 반영하고, 바뀐 행만 한 번에 저장해요. 실패하면 되돌려요
      await mutate(
        (cur) => ({ ...cur, expenses: cur.expenses.map((e) => byId.get(e.id) ?? e) }),
        (repo) => repo.upsertMany('expenses', rows),
        '예외 표시를 저장하지 못했어요',
      );
      return rows.length;
    },
    [requireData, mutate, nowIso],
  );

  /** 지출과 그 지출에 딸린 이체(돌려준 이체 claim:<지출id> · 빌린 이체 loan:…)를 함께 쓴다. 이체 먼저: 끊기면 다시 읽어 맞춘다 */
  const writeExpenseWith = useCallback(
    (expense: Expense, linked: Transfer[], failMessage: string) =>
      linked.length === 0
        ? upsertRow('expenses', expense, failMessage)
        : mutate(
            (x) => ({
              ...x,
              expenses: upsertIn(x.expenses, expense),
              transfers: linked.reduce((list, t) => upsertIn(list, t), x.transfers),
            }),
            async (repo) => {
              for (const t of linked) await repo.upsert('transfers', t);
              await repo.upsert('expenses', expense);
            },
            failMessage,
            { multiStep: true },
          ),
    [mutate, upsertRow],
  );

  /**
   * 고치기. 아직 돌려주지 않은 청구는 낸 사람 · 통장 · 금액이 바뀌면 돌려받을 통장과 정산일을 다시 정해요.
   * 낸 사람을 비우면 보통 지출이 돼요. 이미 돌려준 청구는 청구 칸을 그대로 둬요.
   * 저수지에서 빌린 이체(loan:<지출id> · loan:claim:<지출id>)는 금액 · 날짜를 따라 고치고, 지출을 지우거나 이벤트통장 밖으로 옮기면 지워요
   */
  const updateExpense = useCallback(
    async (expense: Expense) => {
      const { data: d } = requireData();
      const prev = d.expenses.find((e) => e.id === expense.id);
      let next: Expense = { ...expense, updatedAt: nowIso() };
      if (expense.tripId !== undefined || prev?.tripId) {
        const trip = tripFields(expense.tripId, expense.tripItem, prev?.tripId ?? null);
        next = { ...next, tripId: trip.tripId ?? null, tripItem: trip.tripItem ?? null };
      }
      // 일정과 여행은 하나만: 여행에 묶이면 일정 연결은 푼다 (예전 기록이 둘 다 가졌어도)
      if (next.tripId && next.eventId) next = { ...next, eventId: null };
      // 지웠던 지출을 되살리면, 함께 지웠던 이체(돌려준 이체 · 빌린 이체)도 되살린다 (deleteExpense 가 같은 시각으로 지운 것만)
      if (prev && prev.deleted && !next.deleted) {
        const ids = new Set([claimTransferId(prev.id), claimLoanTransferId(prev.id), expenseLoanTransferId(prev.id)]);
        const revived = d.transfers
          .filter((t) => ids.has(t.id) && t.deleted && t.updatedAt === prev.updatedAt)
          .map((t) => ({ ...t, deleted: false, updatedAt: next.updatedAt }));
        if (revived.length > 0) {
          if (isClaimExpense(prev)) {
            next = { ...next, paidBy: prev.paidBy, claimAccountId: prev.claimAccountId ?? null, claimDue: prev.claimDue ?? null };
          }
          await writeExpenseWith(next, revived, '지출을 고치지 못했어요');
          return;
        }
      }
      const linked: Transfer[] = [];
      const settle = prev ? d.transfers.find((t) => t.id === claimTransferId(prev.id)) : undefined;
      if (prev && isClaimExpense(prev) && isClaimSettled(d, prev.id)) {
        next = { ...next, paidBy: prev.paidBy, claimAccountId: prev.claimAccountId ?? null, claimDue: prev.claimDue ?? null };
        // 이미 돌려준 청구는 이벤트통장으로만 옮길 수 있어요 (예전 청구는 지금 통장 그대로 둬도 돼요)
        if (!next.deleted && !canClaimOnAccount(d, next.accountId, prev.accountId)) {
          throw new Error('이미 돌려준 개인 돈 지출은 이벤트통장으로만 옮길 수 있어요');
        }
        // 금액을 바꾸거나 지우면 돌려준 이체도 같이 고친다 (낸 사람 통장 · 이벤트통장 잔액이 어긋나지 않게). 돌려준 통장은 그대로
        if (settle && (next.amount !== settle.amount || next.deleted)) {
          linked.push(
            next.deleted
              ? { ...settle, deleted: true, updatedAt: next.updatedAt }
              : { ...settle, amount: next.amount, updatedAt: next.updatedAt },
          );
        }
      } else if (isClaimExpense(next)) {
        const payer = next.paidBy!.trim();
        const changed =
          !prev || !isClaimExpense(prev) || prev.paidBy?.trim() !== payer || prev.accountId !== next.accountId || prev.amount !== next.amount;
        if (changed) {
          // 예전 청구(생활비 · 저수지)는 그 통장 그대로 고칠 수 있어요. 새로 청구로 바꾸는 지출은 이벤트통장만
          if (!canClaimOnAccount(d, next.accountId, prev && isClaimExpense(prev) ? prev.accountId : null)) throw new Error(CLAIM_ACCOUNT_ERROR);
          next = {
            ...next,
            paidBy: payer,
            claimAccountId: claimAccountFor(d, payer),
            claimDue: computeClaimDue(d, { accountId: next.accountId, amount: next.amount, expenseId: next.id }, todayRef.current),
          };
        }
      } else if (prev && isClaimExpense(prev)) {
        next = { ...next, paidBy: null, claimAccountId: null, claimDue: null };
      }
      if (prev) linked.push(...followLoanTransfers(d, next));
      await writeExpenseWith(next, linked, '지출을 고치지 못했어요');
    },
    [requireData, nowIso, writeExpenseWith, tripFields, todayRef],
  );

  return {
    tripFields, addExpense, addExpenses, setExpenseExclusions, writeExpenseWith, updateExpense,
  };
}

export type ExpenseActionsCtx = LedgerDerivedCtx & ReturnType<typeof useExpenseActions>;
