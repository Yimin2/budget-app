'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { claimPartText, claimLoanTransferId, claimTransferId, eventBudgetAmount, formatMan, formatShortDate, formatWon, groupByPerson, isClaimSettled, lastBankUpload, localDateOf, monthOf, type PendingClaim } from '@/domain';
import type { Expense, Id, ISODate, LedgerData, YearMonth } from '@/domain/types';
import { useLedger } from '@/state';
import type { RowSnapshot } from '@/state/types';
import { Avatar, Button, Chip, ChipGroup, EmptyState, Icon, Money, SegmentedControl, cx, useToast } from '@/ui';
import type { ReadyLedger } from '../_components/RequireLedger';
import { AccountLine } from '../_components/AccountLine';
import { personTone } from '../_components/personTone';
import { useSettleActions } from '../_components/SettlementCard';
import { CLAIM_PICK_CAP, pickFromBottom } from './claimPick';
import { ExpenseDialog } from '../history/_expenses/ExpenseDialog';
import { BankFilePickLink } from '../history/_import/BankFilePickLink';
import styles from './claimsHome.module.css';
import { InstallmentClaims } from './InstallmentClaims';
import { MeChooser } from './MeChooser';
import { ReservoirLine } from './ReservoirLine';

function monthText(m: YearMonth): string {
  return `${Number(m.slice(0, 4))}년 ${Number(m.slice(5, 7))}월`;
}

/** 사람 카드에 미리 보여 줄 청구 수 (오래된 것부터) */
const PEEK = 3;
/** 지급 완료는 최근 몇 묶음씩 보여 줄지 ([더 보기]) */
const PAID_LIMIT = 20;

/** 청구가 무엇에 쓴 돈인지: 여행 · 일정 이름, 없으면 카테고리 */
function claimTag(data: LedgerData, e: Expense): string {
  if (e.tripId) {
    const t = data.trips.find((x) => x.id === e.tripId);
    if (t) return `✈ ${t.name}`;
  }
  if (e.eventId) {
    const ev = data.events.find((x) => x.id === e.eventId);
    if (ev) return ev.name;
  }
  return data.categories.find((c) => c.id === e.categoryId)?.name ?? '';
}

/** 종류로 고르기: 여행은 여행마다 따로, 나머지는 카테고리 (없으면 기타) */
function claimKind(data: LedgerData, e: Expense): { key: string; label: string; trip: boolean } {
  const trip = e.tripId ? data.trips.find((x) => x.id === e.tripId) : undefined;
  if (trip) return { key: `trip:${trip.id}`, label: `✈ ${trip.name}`, trip: true };
  const label = data.categories.find((c) => c.id === e.categoryId)?.name || '기타';
  return { key: `cat:${label}`, label, trip: false };
}

interface KindSum {
  key: string;
  label: string;
  trip: boolean;
  count: number;
  total: number;
}

const byDateDesc = (a: { date: ISODate }, b: { date: ISODate }) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

/** 어느 돈으로 보냈는지 */
type PaidFrom = 'event' | 'borrowed' | 'reservoir';
const PAID_FROM: Record<PaidFrom, string> = { event: '이벤트통장', borrowed: '저수지에서 빌림', reservoir: '저수지에서 지급' };

/** 보낸 묶음: [보냈어요]를 한 번 누른 것끼리 (같은 날이라도 따로 보냈으면 다른 묶음), 사람마다 */
interface PaidBatch {
  key: string;
  date: ISODate;
  /** 누른 시각 (같은 날 묶음을 가르는 값. 옛 기록은 빈 글일 수 있어요) */
  at: string;
  from: PaidFrom;
  payer: string;
  items: Expense[];
  total: number;
}

/** 누른 시각 '14:05'. 보낸 날과 다른 날에 적은 기록이면 빈 글 */
function paidTime(b: PaidBatch): string {
  const t = new Date(b.at);
  if (!b.at || Number.isNaN(t.getTime()) || localDateOf(b.at) !== b.date) return '';
  return `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`;
}

const batchLabel = (b: PaidBatch) => [formatShortDate(b.date), paidTime(b), PAID_FROM[b.from], b.payer].filter(Boolean).join(' ');

/** 할부 몇 번째 · 저수지에서 줄 청구인지 */
function PlanTags({ e, reservoir = true }: { e: Expense; reservoir?: boolean }) {
  const part = claimPartText(e);
  return (
    <>
      {part ? <span className={styles.partTag}>할부 {part}</span> : null}
      {reservoir && e.fromReservoir ? (
        <span className={styles.partTag} data-kind="reservoir">
          저수지
        </span>
      ) : null}
    </>
  );
}

/** 어느 돈으로 보냈는지. asked = 기록할 때 청구마다 고른 대로 */
type Source = 'event' | 'reservoir' | 'asked';
type Tab = 'open' | 'paid';

/**
 * 홈 '/' = 이벤트 청구 (PLAN 0장, 2026-12-13 시안). 앱의 중심이에요.
 * 맨 위: 이벤트통장에서 줄 돈 합계 + 사람 카드 → 사람 카드를 누르면 정산 칸(넓은 화면은 오른쪽, 폰은 카드 아래)이 열리고
 * 그 사람 청구를 오래된 것부터 예산의 이벤트 금액까지 골라 둬요 → 은행 앱에서 보내고 [보냈어요].
 * 표 위의 종류(여행 · 카테고리)를 누르면 그 종류만 골라 보내요. 저수지 돈으로 보냈으면 정산 칸에서 [저수지]를 골라요.
 * 아래: [미지급 · 지급 완료] 두 칸. 미지급은 달별 표(고르기 · 전체 고르기), 지급 완료는 한 번에 보낸 것끼리 사람별 묶음([통째로 취소] · 줄마다 [취소]).
 * 이벤트통장 잔액은 앱이 계산하지 않아요. 보냈는지는 우리가 보고 체크해요
 */
export function ClaimsHome() {
  const ledger = useLedger();
  const toast = useToast();
  const summaryId = useId();
  const data = ledger.data!;
  const { busy, run } = useSettleActions();
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<Tab>('open');
  const [editing, setEditing] = useState<Expense | null>(null);

  const pending = useMemo(() => [...(ledger.claims?.pending ?? [])].sort((a, b) => byDateDesc(a.expense, b.expense)), [ledger.claims]);
  const people = useMemo(() => groupByPerson(pending).sort((a, b) => b.amount - a.amount), [pending]);
  const total = pending.reduce((s, c) => s + c.amount, 0);
  const oldest = pending[pending.length - 1]?.expense.date;
  const upload = lastBankUpload(data, ledger.mySpenderKey) ?? lastBankUpload(data);

  // 지급 완료: 한 번에 보낸 것끼리 (최근 것부터)
  const paid = useMemo<PaidBatch[]>(() => {
    const done = new Map(data.transfers.filter((t) => !t.deleted && t.status === 'done').map((t) => [t.id, t]));
    const reservoirs = new Set(data.accounts.filter((a) => a.role === 'reservoir').map((a) => a.id));
    const map = new Map<string, PaidBatch>();
    for (const e of data.expenses) {
      if (e.deleted || !e.paidBy || !isClaimSettled(data, e.id)) continue;
      const t = done.get(claimTransferId(e.id));
      const date = t?.date ?? e.date;
      const at = t?.createdAt ?? '';
      const from: PaidFrom = done.has(claimLoanTransferId(e.id)) ? 'borrowed' : t?.fromAccountId && reservoirs.has(t.fromAccountId) ? 'reservoir' : 'event';
      const key = `${date}|${at}|${from}|${e.paidBy}`;
      const b = map.get(key) ?? { key, date, at, from, payer: e.paidBy, items: [], total: 0 };
      b.items.push(e);
      b.total += e.amount;
      map.set(key, b);
    }
    const out = [...map.values()].sort((a, b) => byDateDesc(a, b) || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    for (const b of out) b.items.sort((x, y) => -byDateDesc(x, y));
    return out;
  }, [data]);
  const paidCount = paid.reduce((s, b) => s + b.items.length, 0);

  // 낸 사람 거르기 · 달별로 묶기 (최근 달부터)
  const [person, setPerson] = useState<string | null>(null);
  const payers = useMemo(() => [...new Set(pending.map((c) => c.payer))].sort(), [pending]);
  const ofPerson = useMemo(() => (person ? pending.filter((c) => c.payer === person) : pending), [pending, person]);
  // 종류(여행 · 카테고리) 거르기: 여행 먼저, 그다음 금액이 큰 것부터
  const [kind, setKind] = useState<string | null>(null);
  const kinds = useMemo<KindSum[]>(() => {
    const map = new Map<string, KindSum>();
    for (const c of ofPerson) {
      const k = claimKind(data, c.expense);
      const g = map.get(k.key) ?? { ...k, count: 0, total: 0 };
      g.count += 1;
      g.total += c.amount;
      map.set(k.key, g);
    }
    return [...map.values()].sort((a, b) => Number(b.trip) - Number(a.trip) || b.total - a.total);
  }, [data, ofPerson]);
  /** 다 보내서 없어진 종류면 전체로 */
  const activeKind = kinds.find((k) => k.key === kind) ?? null;
  const activeKey = activeKind?.key ?? null;
  const visible = useMemo(
    () => (activeKey ? ofPerson.filter((c) => claimKind(data, c.expense).key === activeKey) : ofPerson),
    [data, ofPerson, activeKey],
  );
  const months = useMemo(() => {
    const out: { month: YearMonth; total: number; claims: PendingClaim[] }[] = [];
    for (const c of visible) {
      const m = monthOf(c.expense.date);
      let g = out.find((x) => x.month === m);
      if (!g) out.push((g = { month: m, total: 0, claims: [] }));
      g.total += c.amount;
      g.claims.push(c);
    }
    return out;
  }, [visible]);
  const [paidLimit, setPaidLimit] = useState(PAID_LIMIT);
  const paidAll = person ? paid.filter((b) => b.payer === person) : paid;
  const paidShown = paidAll.slice(0, paidLimit);

  // 한 번에 보낼 한도 = 예산 화면의 이벤트 금액 (예산을 고치면 같이 바뀌어요)
  const eventBudget = useMemo(() => eventBudgetAmount(data, monthOf(ledger.today)), [data, ledger.today]);
  const cap = eventBudget ?? CLAIM_PICK_CAP;
  const capName = eventBudget === null ? '한 번에' : '이벤트 예산';

  // 고르기: 표의 체크와 정산 칸은 같이 움직여요
  const [picked, setPicked] = useState<Set<Id>>(() => new Set());
  /** 사람 카드로 연 정산 칸 (그 사람 청구를 모두 보여 주고 체크로 넣고 빼요) */
  const [settling, setSettling] = useState<string | null>(null);
  /** 어느 돈으로 보냈는지 (저수지면 '저수지에 갚을 돈'에 쌓여요). 안 골랐으면 기록할 때 고른 대로예요 */
  const [pickedSource, setSource] = useState<Source | null>(null);
  /** 방금 보낸 것 (정산 칸에 사람마다 보낸 금액) */
  const [sent, setSent] = useState<{ people: { name: string; amount: number }[]; borrowed: number } | null>(null);
  // 폰: 사람 카드를 누르면 정산 칸이 카드 아래에 열려 안 보일 수 있어요 → 그 칸으로 화면을 옮겨요
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (settling && window.matchMedia?.('(max-width: 1023px)').matches) panelRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [settling]);
  const pickMany = (ids: Id[], on: boolean) => {
    setSent(null);
    setPicked((s) => {
      const n = new Set(s);
      for (const id of ids) {
        if (on) n.add(id);
        else n.delete(id);
      }
      return n;
    });
  };
  const chosen = pending.filter((c) => picked.has(c.expense.id));
  const chosenTotal = chosen.reduce((s, c) => s + c.amount, 0);
  // 어느 돈으로: 기록할 때 저수지로 적은 청구가 섞여 있으면 '적은 대로'가 먼저예요
  const settlement = ledger.settlement;
  const hasReservoir = !!settlement?.reservoirAccountId;
  const asked = chosen.filter((c) => c.expense.fromReservoir);
  const askedTotal = asked.reduce((s, c) => s + c.amount, 0);
  const mixed = hasReservoir && asked.length > 0 && asked.length < chosen.length;
  const autoSource: Source = !hasReservoir || asked.length === 0 ? 'event' : mixed ? 'asked' : 'reservoir';
  const source: Source = pickedSource && (pickedSource !== 'asked' || mixed) ? pickedSource : autoSource;
  const borrowList = !hasReservoir || source === 'event' ? [] : source === 'reservoir' ? chosen : asked;
  /** 이벤트 예산 한도로 세는 금액 (저수지에서 주기로 적은 청구는 빼요) */
  const capTotal = source === 'event' ? chosenTotal : chosenTotal - askedTotal;
  const sources: { value: Source; name: string; hint: string }[] = [
    ...(mixed ? [{ value: 'asked' as const, name: '적은 대로', hint: `이벤트통장 ${formatWon(chosenTotal - askedTotal)} · 저수지 ${formatWon(askedTotal)}` }] : []),
    { value: 'event', name: '이벤트통장', hint: '그냥 지급해요' },
    { value: 'reservoir', name: '저수지', hint: '갚을 돈에 쌓여요' },
  ];
  const chosenPeople = groupByPerson(chosen).sort((a, b) => b.amount - a.amount);
  /** 전체 · 달 · 사람 고르기: 밑(오래된 것)부터 예산의 이벤트 금액까지 */
  const pickBottomUp = (list: PendingClaim[], from: ReadonlySet<Id>, fromTotal: number) => {
    const next = pickFromBottom(list, from, fromTotal, cap);
    if (next.size === from.size && list.some((c) => !from.has(c.expense.id))) {
      toast.show(`${capName} ${formatWon(cap)}까지만 골라요. 더 큰 건은 한 건씩 골라 주세요`);
    }
    setSent(null);
    setPicked(next);
  };
  const startSettle = (name: string) => {
    if (settling === name) {
      closePanel();
      return;
    }
    setSettling(name);
    setKind(null);
    setTab('open');
    pickBottomUp(
      pending.filter((c) => c.payer === name),
      new Set(),
      0,
    );
  };
  /** 종류 · 낸 사람 고르기: 그 종류만 보이고, 오래된 것부터 한 번에 보낼 만큼 골라 둬요 */
  const choose = (nextKind: string | null, nextPerson: string | null) => {
    const mine = pending.filter((c) => !nextPerson || c.payer === nextPerson);
    const list = nextKind ? mine.filter((c) => claimKind(data, c.expense).key === nextKind) : [];
    const next = pickFromBottom(list, new Set(), 0, cap);
    setPerson(nextPerson);
    setKind(list.length > 0 ? nextKind : null);
    setSettling(null);
    setSent(null);
    setPicked(next);
    if (next.size < list.length) {
      toast.show(`${capName} ${formatWon(cap)}까지라 ${list.length}건 중 ${next.size}건을 골랐어요`);
    }
  };
  const closePanel = () => {
    setSettling(null);
    setSource(null);
    setPicked(new Set());
    setSent(null);
  };

  const send = () => {
    const list = chosen;
    if (list.length === 0) return;
    const ids = list.map((c) => c.expense.id);
    const who = groupByPerson(list)
      .map((g) => `${g.name}에게 ${formatWon(g.amount)}`)
      .join(' · ');
    const text = `${who} 보냈어요`;
    void run(
      'send',
      async () => {
        await ledger.settleClaims(ids, ledger.today);
        setPicked(new Set());
        setSettling(null);
        setSource(null);
        setSent({ people: groupByPerson(list), borrowed: 0 });
      },
      () => ledger.unsettleClaims(ids),
      text,
    );
  };
  // 저수지에서 빌려 지급: 이벤트통장 청구는 빌린 이체 + 돌려준 이체, 저수지통장의 이벤트 청구는 이벤트통장으로 옮겨 빌려 지급,
  // 저수지통장의 이벤트 아닌 청구는 빌린 돈이 아니라 그냥 지급해요
  // 통장 잔액은 앱이 모르니(PLAN 0장) '얼마 모자라요' 같은 잔액 안내는 하지 않아요. 어느 돈으로 보냈는지는 사람이 골라요
  const borrowPay = () => {
    const list = chosen;
    if (list.length === 0 || !settlement) return;
    const reservoirLoanIds = new Set(settlement.reservoirLoan.flatMap((g) => g.claims.map((c) => c.expense.id)));
    const lend = new Set(borrowList.map((c) => c.expense.id));
    const borrowed = borrowList.reduce((s, c) => s + c.amount, 0);
    const fromEvent = list.filter((c) => lend.has(c.expense.id) && c.accountId === settlement.eventAccountId).map((c) => c.expense.id);
    const moveIn = list.filter((c) => lend.has(c.expense.id) && reservoirLoanIds.has(c.expense.id)).map((c) => c.expense.id);
    const plain = list.filter((c) => !fromEvent.includes(c.expense.id) && !moveIn.includes(c.expense.id)).map((c) => c.expense.id);
    const who = groupByPerson(list)
      .map((g) => `${g.name}에게 ${formatWon(g.amount)}`)
      .join(' · ');
    const text = `${who} 보냈어요 (${borrowList.length === list.length ? '저수지에서 빌림' : `${formatWon(borrowed)}은 저수지에서 빌림`})`;
    void run(
      'borrow',
      async () => {
        if (fromEvent.length > 0) await ledger.borrowAndSettleClaims(fromEvent);
        if (moveIn.length > 0) await ledger.borrowReservoirClaims(moveIn);
        if (plain.length > 0) await ledger.settleClaims(plain, ledger.today);
        setPicked(new Set());
        setSettling(null);
        setSource(null);
        setSent({ people: groupByPerson(list), borrowed });
      },
      async () => {
        if (moveIn.length > 0) await ledger.undoReservoirClaims(moveIn, 'borrowed');
        const rest = [...fromEvent, ...plain];
        if (rest.length > 0) await ledger.unsettleClaims(rest);
      },
      text,
    );
  };
  const pay = borrowList.length > 0 ? borrowPay : send;
  const paying = busy === 'send' || busy === 'borrow';
  const payLabel = source === 'reservoir' ? '저수지 돈으로 보냈어요' : '보냈어요';
  // 취소: 빌려 보낸 것은 빌린 기록도 함께 취소하고, 되돌리면 취소하기 전 기록(누른 시각 · 빌린 돈) 그대로 돌아와요
  const unsettle = (items: Expense[], message: string) => {
    let before: RowSnapshot | null = null;
    void run(
      `undo:${items[0]?.id ?? ''}`,
      async () => {
        before = await ledger.undoClaimPayments(items.map((e) => e.id));
      },
      async () => {
        if (before) await ledger.restoreRows(before);
      },
      message,
    );
  };

  // 정산 칸에 보일 줄: 사람 카드로 열었으면 그 사람 청구 모두(오래된 것부터), 아니면 고른 것
  const panelRows = (settling ? pending.filter((c) => c.payer === settling) : chosen).slice().reverse();
  const panelOpen = settling !== null || chosen.length > 0;
  const panelTitle =
    chosenPeople.length === 1 ? `${chosenPeople[0]!.name}에게 보낼 돈` : settling ? `${settling}에게 보낼 돈` : '보낼 돈';
  const overCap = capTotal > cap;
  // 할부의 남은 몫을 한 번에 주는 청구로
  const merge = (baseId: Id, name: string) => {
    let before: RowSnapshot | null = null;
    void run(
      `merge:${baseId}`,
      async () => {
        before = await ledger.mergeClaim(baseId);
      },
      async () => {
        if (before) await ledger.restoreRows(before);
      },
      `${name}의 남은 금액을 한 번에 줄 돈으로 바꿨어요`,
    );
  };

  const panel = (
    <section ref={panelRef} className={styles.panel} aria-label="정산" data-open={panelOpen ? 'true' : 'false'}>
      {sent && !panelOpen ? (
        <>
          <div className={styles.panelHead}>
            <h2 className={cx(styles.panelTitle, styles.sentTitle)} role="status">
              <Icon name="check" size={20} /> 보냈다고 기록했어요
            </h2>
            <Button variant="ghost" plain icon="x" onClick={closePanel} aria-label="정산 닫기">
              닫기
            </Button>
          </div>
          <ul className={styles.sentList}>
            {sent.people.map((g) => (
              <li key={g.name}>
                <span className={styles.whoTag} data-person={personTone(g.name, ledger.claimPayers)}>
                  {g.name}
                </span>
                <strong className={styles.amount}>{formatWon(g.amount)}</strong>
              </li>
            ))}
          </ul>
          <p className={styles.small}>{sent.borrowed === 0 ? '' : sent.borrowed === sent.people.reduce((s, g) => s + g.amount, 0) ? '저수지에서 빌려 보냈어요. ' : `${formatWon(sent.borrowed)}은 저수지에서 빌렸어요. `}[지급 완료]에서 보거나 취소할 수 있어요</p>
        </>
      ) : null}
      {panelOpen ? (
        <>
          <div className={styles.panelHead}>
            <h2 className={styles.panelTitle}>{panelTitle}</h2>
            <Button variant="ghost" plain icon="x" onClick={closePanel} aria-label="정산 닫기">
              닫기
            </Button>
          </div>
          <div className={styles.sum}>
            <div>
              <strong className={styles.sumAmt} data-testid="settle-total">
                {formatWon(chosenTotal)}
              </strong>
              <span className={styles.small}>
                {activeKind && !settling ? `${activeKind.label} · ` : ''}
                {chosen.length}건 · 오래된 것부터
              </span>
            </div>
            <span className={cx(styles.cap, overCap && styles.capOver)}>
              {overCap ? `${capName} ${formatWon(cap)}이 넘어요` : `${capName} ${formatWon(cap)}까지`}
            </span>
          </div>
          {chosenPeople.map((g) => (
            <div key={g.name} className={styles.payAccount}>
              {chosenPeople.length > 1 ? (
                <strong className={styles.payTo}>
                  {g.name}에게 {formatWon(g.amount)}
                </strong>
              ) : null}
              <AccountLine text={data.settings.claimAccounts?.[g.name] ?? ''} label={g.name} onSave={(v) => ledger.saveClaimAccount(g.name, v)} />
            </div>
          ))}
          <ul className={styles.panelRows} aria-label="보낼 청구">
            {panelRows.map((c) => {
              const on = picked.has(c.expense.id);
              const name = c.expense.memo || '청구';
              return (
                <li key={c.expense.id} className={cx(styles.panelRow, !on && styles.off)}>
                  <input
                    type="checkbox"
                    className={styles.pick}
                    checked={on}
                    onChange={(e) => pickMany([c.expense.id], e.target.checked)}
                    aria-label={`${name} 넣기`}
                  />
                  <span className={styles.panelMemo}>
                    {formatShortDate(c.expense.date)} {c.expense.memo || '(내용 없음)'}
                    <PlanTags e={c.expense} />
                  </span>
                  <span className={styles.amount}>{formatWon(c.amount)}</span>
                </li>
              );
            })}
          </ul>
          <div className={styles.panelFoot}>
          {hasReservoir ? (
            <fieldset className={styles.source} data-three={mixed ? '' : undefined}>
              <legend>어느 돈으로 보내요?</legend>
              {sources.map(({ value, name, hint }) => (
                <label key={value} className={styles.sourceOpt}>
                  <input
                    type="radio"
                    name="claim-source"
                    checked={source === value}
                    disabled={!!busy}
                    onChange={() => setSource(value)}
                    aria-label={value === 'asked' ? '적은 대로 보내기' : `${name}에서 보내기`}
                  />
                  <span>
                    <strong>{name}</strong>
                    <span className={styles.small}>{hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          <div className={styles.panelPay}>
            <Button block icon="check" loading={paying} disabled={chosen.length === 0 || !!busy} onClick={pay}>
              {payLabel}
            </Button>
          </div>
          <p className={styles.small}>은행 앱에서 보낸 다음 눌러요</p>
          </div>
        </>
      ) : sent ? null : (
        <p className={styles.panelEmpty}>사람 카드를 누르거나 표에서 청구를 고르면 여기서 정산해요</p>
      )}
    </section>
  );

  return (
    <div className={styles.page}>
      {/* 누가 나인지 모르면 먼저 골라요 (청구의 낸 사람 = 나) */}
      {ledger.meChoices.length > 0 ? <MeChooser names={ledger.meChoices} /> : null}

      <div className={styles.layout}>
        <div className={styles.top}>
          <section className={styles.summary} aria-labelledby={summaryId}>
            <h2 className={styles.heroLabel} id={summaryId}>
              이벤트통장에서 줄 돈
            </h2>
            <p className={styles.heroTotal}>
              <Money amount={total} />
            </p>
            <p className={styles.small}>
              {pending.length > 0 ? `미지급 ${pending.length}건${oldest ? ` · 가장 오래된 것 ${formatShortDate(oldest)}` : ''}` : '줄 돈이 없어요'}
            </p>
            <div className={styles.actions}>
              <Button icon="plus" onClick={() => setAdding(true)}>
                청구 기록
              </Button>
              <BankFilePickLink className={styles.uploadBtn}>엑셀 올리기</BankFilePickLink>
            </div>
            <p className={styles.small} data-testid="claims-upload-line">
              {upload
                ? `뱅크샐러드 ${upload.to ? `${formatShortDate(upload.to)}까지 · ` : ''}${formatShortDate(upload.at)}에 올렸어요. 메모에 #청구 를 남긴 줄이 청구로 들어와요`
                : '뱅크샐러드 지출 메모에 #청구 를 남기고 엑셀을 올리면 청구로 들어와요'}
            </p>
          </section>
          {people.length > 0 ? (
            <ul className={styles.people} aria-label="사람마다 줄 돈">
              {people.map((g) => {
                const old = [...g.claims].sort((a, b) => (a.expense.date < b.expense.date ? -1 : a.expense.date > b.expense.date ? 1 : 0));
                const first = old[0]?.expense.date;
                const act = settling === g.name ? '정산하는 중' : '정산하기';
                return (
                  <li key={g.name}>
                    <button
                      type="button"
                      className={styles.personCard}
                      aria-pressed={settling === g.name}
                      onClick={() => startSettle(g.name)}
                      aria-label={`${g.name}에게 ${formatWon(g.amount)} 정산하기`}
                    >
                      <span className={styles.personHead}>
                        <Avatar name={g.name} size="sm" person={personTone(g.name, ledger.claimPayers)} />
                        <span>{g.name}에게</span>
                      </span>
                      <strong className={styles.personAmt}>{formatWon(g.amount)}</strong>
                      <span className={styles.small}>
                        {g.claims.length}건{first ? ` · ${formatShortDate(first)}부터` : ''}
                        <span className={styles.personActText}> · {act}</span>
                      </span>
                      {/* 넓은 화면: 줄 돈 카드 옆 빈 자리에 오래된 청구부터 */}
                      <span className={styles.personPeek}>
                        {old.slice(0, PEEK).map((c) => (
                          <span key={c.expense.id} className={styles.peekRow}>
                            <span className={styles.meta}>{formatShortDate(c.expense.date)}</span>
                            <span className={styles.peekMemo}>{c.expense.memo || '(내용 없음)'}</span>
                            <span>{formatWon(c.amount)}</span>
                          </span>
                        ))}
                        {old.length > PEEK ? <span className={styles.small}>외 {old.length - PEEK}건</span> : null}
                      </span>
                      <span className={styles.personAct}>{act}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <ReservoirLine />
        </div>

        <div className={styles.side}>{panel}</div>

        <div className={styles.listArea}>
          <div className={styles.tools}>
            <SegmentedControl<Tab>
              ariaLabel="청구 보기"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'open', label: `미지급 ${pending.length}` },
                { value: 'paid', label: `지급 완료 ${paidCount}` },
              ]}
            />
            {payers.length > 1 ? (
              <ChipGroup label="낸 사람">
                <Chip selected={person === null} onClick={() => (activeKey ? choose(activeKey, null) : setPerson(null))}>
                  전체
                </Chip>
                {payers.map((n) => (
                  <Chip key={n} selected={person === n} onClick={() => (activeKey ? choose(activeKey, n) : setPerson(n))}>
                    {n}
                  </Chip>
                ))}
              </ChipGroup>
            ) : null}
          </div>

          {tab === 'open' && kinds.length > 1 ? (
            <ChipGroup label="무엇에 쓴 돈">
              <Chip selected={activeKey === null} onClick={() => choose(null, person)}>
                전체
              </Chip>
              {kinds.map((k) => (
                <Chip key={k.key} selected={activeKey === k.key} onClick={() => choose(k.key, settling ?? person)}>
                  {k.label}{' '}
                  <span className={styles.kindSum}>
                    {k.count}건 · {formatMan(k.total)}
                  </span>
                </Chip>
              ))}
            </ChipGroup>
          ) : null}

          {tab === 'open' ? (
            <section className={styles.list} aria-label="청구할 것">
              <div className={styles.listHead}>
                <span className={styles.count}>
                  {visible.length}건 · {formatWon(visible.reduce((s, c) => s + c.amount, 0))}
                </span>
                {visible.length > 0 ? (
                  picked.size > 0 ? (
                    <button type="button" className={styles.pickAll} onClick={closePanel}>
                      고르기 풀기
                    </button>
                  ) : (
                    <button type="button" className={styles.pickAll} onClick={() => pickBottomUp(visible, new Set(), 0)}>
                      전체 고르기
                    </button>
                  )
                ) : null}
              </div>
              {visible.length === 0 ? (
                <EmptyState icon="check" title="줄 청구가 없어요" description="개인 돈으로 낸 이벤트 비용을 기록하면 여기에 모여요" />
              ) : (
                <div className={styles.table}>
                  <div className={styles.colHead} aria-hidden>
                    <span />
                    <span>날짜</span>
                    <span>내용</span>
                    <span>낸 사람</span>
                    <span>이벤트</span>
                    <span>금액</span>
                  </div>
                  {months.map((g) => {
                    const allOn = g.claims.every((c) => picked.has(c.expense.id));
                    return (
                      <div key={g.month} className={styles.month} data-testid="claim-month">
                        <div className={styles.monthHead}>
                          <label className={styles.check}>
                            <input
                              type="checkbox"
                              checked={allOn}
                              onChange={(e) =>
                                e.target.checked ? pickBottomUp(g.claims, picked, chosenTotal - askedTotal) : pickMany(g.claims.map((c) => c.expense.id), false)
                              }
                              aria-label={`${monthText(g.month)} 모두 고르기`}
                            />
                            {monthText(g.month)}
                          </label>
                          <span className={styles.monthSum}>
                            {g.claims.length}건 · {formatWon(g.total)}
                          </span>
                        </div>
                        <ul className={styles.rows} aria-label={`${monthText(g.month)} 청구`}>
                          {g.claims.map((c) => {
                            const name = c.expense.memo || '청구';
                            const tag = claimTag(data, c.expense);
                            return (
                              <li key={c.expense.id} className={styles.row} data-testid="claim-row">
                                <input
                                  type="checkbox"
                                  className={styles.pick}
                                  checked={picked.has(c.expense.id)}
                                  onChange={(e) => pickMany([c.expense.id], e.target.checked)}
                                  aria-label={`${name} 고르기`}
                                />
                                <span className={styles.cDate}>{formatShortDate(c.expense.date)}</span>
                                <button type="button" className={styles.cMemo} onClick={() => setEditing(c.expense)}>
                                  <span>
                                    {c.expense.memo || '(내용 없음)'}
                                    <PlanTags e={c.expense} />
                                  </span>
                                  <span className={styles.meta}>
                                    {formatShortDate(c.expense.date)} · {c.payer}
                                    {tag ? ` · ${tag}` : ''}
                                  </span>
                                </button>
                                <span className={styles.cWho}>
                                  <span className={styles.whoTag} data-person={personTone(c.payer, ledger.claimPayers)}>
                                    {c.payer}
                                  </span>
                                </span>
                                <span className={styles.cTag}>{tag ? <span className={styles.tag}>{tag}</span> : null}</span>
                                <span className={styles.amount}>{formatWon(c.amount)}</span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
              <InstallmentClaims ledger={ledger as ReadyLedger} busy={!!busy} onMerge={merge} />
            </section>
          ) : (
            <section className={styles.list} aria-label="지급 완료">
              {paidShown.length === 0 ? (
                <EmptyState icon="receipt" title="아직 보낸 청구가 없어요" description="[보냈어요]를 누르면 보낸 날짜별로 여기에 쌓여요" />
              ) : (
                <div className={styles.table}>
                  {paidShown.map((b) => (
                    <div key={b.key} className={styles.month} data-testid="paid-batch">
                      <div className={styles.monthHead}>
                        <span className={styles.batchName}>
                          {[formatShortDate(b.date), paidTime(b)].filter(Boolean).join(' ')} · {b.payer} · {b.items.length}건
                          <span className={styles.fromTag} data-from={b.from}>
                            {PAID_FROM[b.from]}
                          </span>
                        </span>
                        <span className={styles.batchEnd}>
                          <span className={styles.monthSum}>{formatWon(b.total)}</span>
                          <button
                            type="button"
                            className={styles.linkBtn}
                            disabled={!!busy}
                            onClick={() => unsettle(b.items, `${b.payer}에게 보낸 ${b.items.length}건을 미지급으로 돌렸어요`)}
                            aria-label={`${batchLabel(b)} ${b.items.length}건 통째로 취소`}
                          >
                            통째로 취소
                          </button>
                        </span>
                      </div>
                      <ul className={styles.rows} aria-label={`${batchLabel(b)}에게 보낸 청구`}>
                        {b.items.map((e) => (
                          <li key={e.id} className={cx(styles.row, styles.paidRow)} data-testid="claim-done-row">
                            <span className={styles.cMemoText}>
                              {e.memo || '(내용 없음)'} <PlanTags e={e} reservoir={false} /> <span className={styles.meta}>({formatShortDate(e.date)})</span>
                            </span>
                            <span className={styles.amount}>{formatWon(e.amount)}</span>
                            <button
                              type="button"
                              className={styles.linkBtn}
                              disabled={!!busy}
                              onClick={() => unsettle([e], '미지급으로 돌렸어요')}
                              aria-label={`${e.memo || '청구'} 보낸 것 취소`}
                            >
                              취소
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              {paidAll.length > paidShown.length ? (
                <Button variant="ghost" onClick={() => setPaidLimit((n) => n + PAID_LIMIT)}>
                  이전 묶음 더 보기 ({paidAll.length - paidShown.length}개)
                </Button>
              ) : null}
            </section>
          )}
        </div>
      </div>

      {/* 폰: 어느 돈인지 고르기와 [보냈어요]는 아래 막대 한 곳에 (넓은 화면은 오른쪽 정산 칸) */}
      {chosen.length > 0 ? (
        <>
          <div className={styles.barSpace} aria-hidden />
          <div className={styles.bar} role="region" aria-label="고른 청구" data-bottom-bar>
            {hasReservoir ? (
              <div className={styles.barSource}>
                <SegmentedControl<Source>
                  ariaLabel="어느 돈으로 보내요"
                  value={source}
                  onChange={setSource}
                  options={sources.map((x) => ({ value: x.value, label: x.name }))}
                />
              </div>
            ) : null}
            <div className={styles.barInner}>
              <div className={styles.barText}>
                <strong>
                  {chosen.length}건 · {formatWon(chosenTotal)}
                </strong>
                <span>
                  {chosenPeople.length === 1 ? `${chosenPeople[0]!.name}에게` : chosenPeople.map((g) => `${g.name}에게 ${formatWon(g.amount)}`).join(' · ')}
                </span>
              </div>
              <Button icon="check" loading={paying} disabled={!!busy} onClick={pay} aria-label={payLabel}>
                보냈어요
              </Button>
            </div>
          </div>
        </>
      ) : null}
      {adding ? <ExpenseDialog onClose={() => setAdding(false)} /> : null}
      {editing ? <ExpenseDialog expense={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
