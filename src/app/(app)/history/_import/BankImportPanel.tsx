'use client';

import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  BANK_UNKNOWN_FORMAT, MAX_BANK_FILE_BYTES, bankCount, bankGroup, bankGroupCounts, bankKind, bankKnownMerchants,
  bankMerchantKey, bankMonthCounts, bankRowIncluded, bankRuleLabel, bankUploadLine, buildBankPlan, defaultBankPeriod, formatDateKo, formatWon,
  inBankPeriod, lastBankUpload, linkableTrips, monthOf, nextBankPrefs, parseBanksalad, recordAccountsFor, sameBankRule,
  TRIP_ITEMS, TRIP_ITEM_LABELS,
  type BankFilter, type BankMatch, type BankOverlap, type BankParseResult, type BankPeriod, type BankPeriodReason, type BankPlanRow, type BankRule, type Id,
  type PersonRef, type TripItem, type YearMonth,
  objectParticle,
} from '@/domain';
import { useSession } from '@/state';
import { Badge, Button, Chip, ChipGroup, Field, Icon, MoneyInput, ProgressBar, SegmentedControl, Select, cx, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';
import { readWorkbook } from './readWorkbook';
import { BANK_FILE_ACCEPT } from './pendingFile';
import styles from './bankImport.module.css';

/** 미리보기 한 쪽에 보일 줄 수 (2,500줄이어도 폰이 멈추지 않게) */
export const BANK_PAGE_SIZE = 50;
/** 한 번에 쓰는 지출 수 (진행 막대가 움직이게 나눠 써요) */
const CHUNK = 200;

type Parsed = Extract<BankParseResult, { ok: true }> & { fileName: string };
interface RuleState {
  rule: BankRule;
  /** 앞으로도 늘 빼기 (설정에 저장) */
  remember: boolean;
}

function monthText(m: YearMonth): string {
  return `${Number(m.slice(0, 4))}년 ${Number(m.slice(5, 7))}월`;
}

function shortDate(date: string, time: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} ${time.slice(0, 5)}`;
}

function toggled<T>(set: ReadonlySet<T>, v: T, on?: boolean): Set<T> {
  const next = new Set(set);
  if (on ?? !next.has(v)) next.add(v);
  else next.delete(v);
  return next;
}

export interface BankImportPanelProps {
  ledger: ReadyLedger;
  onClose: () => void;
  /** 홈에서 고르거나 내역 화면에 끌어다 놓은 파일. 받으면 곧바로 읽어 미리보기를 보여 줘요 */
  file?: File | null;
}

/**
 * 엑셀 내역 올리기 (PLAN 4-16): 뱅크샐러드 엑셀 파일을 골라 → 무엇을 · 언제 것을 올릴지 고르고 → 미리보기에서 줄마다 카테고리 ·
 * 통장 · 개인 돈(이벤트 청구)을 고친 뒤 [N건 기록하기]. 창을 띄우지 않고 내역 화면 안에서 펼쳐요.
 * 카테고리 짝 · 늘 빼는 규칙 · 뺀 줄 · 마지막으로 올린 날은 가계부 설정 탭에 저장해 함께 쓰는 사람도 같이 써요
 */
export function BankImportPanel({ ledger, onClose, file: handedFile = null }: BankImportPanelProps) {
  const toast = useToast();
  const uid = useId().replace(/:/g, '');
  const { data, today } = ledger;
  const prefs = data.settings.bankImport ?? null;
  const categories = ledger.pickableCategories;

  const [spenderKey, setSpenderKey] = useState<string>(() => ledger.mySpenderKey ?? ledger.spenders[0]?.key ?? '');
  const spender = ledger.spenders.find((s) => s.key === spenderKey) ?? null;
  const person: PersonRef | null = spender ? { name: spender.name, email: spender.email, livingAccountId: spender.livingAccountId } : null;
  const accounts = useMemo(() => recordAccountsFor(data, person), [data, person?.name, person?.email, person?.livingAccountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const incomeAccountId = ledger.accountByRole('income')?.id ?? null;
  const payer = spender?.name ?? '';
  const uploadLine = bankUploadLine(lastBankUpload(data, spenderKey || null), today);

  const inputRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);

  const [groups, setGroups] = useState<Set<string>>(new Set());
  const [includeIncome, setIncludeIncome] = useState(false);
  const [includeSimilar, setIncludeSimilar] = useState(false);
  const [keepBoth, setKeepBoth] = useState<Set<Id>>(new Set());
  const [mergeAmount, setMergeAmount] = useState<Set<Id>>(new Set());
  const [showOverlaps, setShowOverlaps] = useState(false);
  /** 미리보기: 확인할 줄만 (null = 아직 안 골랐어요 → 확인할 줄이 있으면 그것만) */
  const [reviewOnly, setReviewOnly] = useState<boolean | null>(null);
  const [period, setPeriod] = useState<BankPeriod>({ from: null, to: null, since: null });
  const [periodReason, setPeriodReason] = useState<BankPeriodReason>('all');
  const [unclaimed, setUnclaimed] = useState<Set<Id>>(new Set());
  const [claims, setClaims] = useState<Map<Id, Id | null>>(new Map());
  /** 줄마다 묶을 여행 · 항목 (청구가 아니어도 돼요) */
  const [tripLinks, setTripLinks] = useState<Map<Id, { tripId: Id; item: TripItem | null }>>(new Map());
  /** 금액을 고친 줄 → 고친 금액 */
  const [amounts, setAmounts] = useState<Map<Id, number>>(new Map());
  const [excluded, setExcluded] = useState<Set<Id>>(new Set());
  const [reincluded, setReincluded] = useState<Set<Id>>(new Set());
  const [rules, setRules] = useState<RuleState[]>(() => (prefs?.rules ?? []).map((rule) => ({ rule, remember: true })));
  const [page, setPage] = useState(0);
  const [showRemembered, setShowRemembered] = useState(false);
  const [saveAssets, setSaveAssets] = useState(true);
  /** 뱅크샐러드에서 없어진 기록을 지울지 (기본 지움, PLAN 0장) */
  const [dropGone, setDropGone] = useState(true);
  const session = useSession();
  const author = session.user?.email ?? 'demo';
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);

  const trips = useMemo(() => linkableTrips(data, today), [data, today]);
  const tripOptions = [{ value: '', label: '여행 없이' }, ...trips.map((t) => ({ value: t.id, label: t.name }))];

  const filter: BankFilter = useMemo(() => ({ groups, includeIncome }), [groups, includeIncome]);
  const rows = useMemo(() => parsed?.rows ?? [], [parsed]);
  const filtered = useMemo(() => rows.filter((r) => bankRowIncluded(r, filter)), [rows, filter]);
  const months = useMemo(() => bankMonthCounts(filtered), [filtered]);
  const inView = useMemo(() => filtered.filter((r) => inBankPeriod(r, period)), [filtered, period]);
  const activeRules = useMemo(() => rules.map((r) => r.rule), [rules]);
  const knownMerchants = useMemo(() => bankKnownMerchants(data), [data]);

  const plan = useMemo(
    () =>
      parsed
        ? buildBankPlan({
            rows,
            author,
            data,
            filter,
            period,
            includeSimilar,
            keepBoth,
            mergeAmount,
            knownMerchants,
            accounts,
            unclaimed,
            claims,
            trips: tripLinks,
            amounts,
            incomeAccountId,
            excluded,
            reincluded,
            rules: activeRules,
            skipped: prefs?.skipped ?? [],
          })
        : null,
    [parsed, rows, author, data, filter, period, includeSimilar, keepBoth, mergeAmount, knownMerchants, accounts, unclaimed, claims, tripLinks, amounts, incomeAccountId, excluded, reincluded, activeRules, prefs],
  );

  const allRows = useMemo(() => (plan ? plan.rows.filter((p) => p.excludedBy === null || p.excludedBy === 'manual') : []), [plan]);
  const reviewRows = useMemo(() => allRows.filter((p) => p.excludedBy === null && p.review !== null), [allRows]);
  const onlyReview = (reviewOnly ?? true) && reviewRows.length > 0 && reviewRows.length < allRows.length;
  const mainRows = onlyReview ? reviewRows : allRows;
  // 여행 기간에 쓴 줄을 한꺼번에 묶어요 (줄마다 고르지 않아도 돼요)
  const tripBulk = useMemo(
    () =>
      trips
        .map((trip) => {
          const end = trip.endDate < trip.startDate ? trip.startDate : trip.endDate;
          const inTrip = allRows.filter((p) => p.kind === 'expense' && p.excludedBy === null && p.row.date >= trip.startDate && p.row.date <= end);
          return { trip, ids: inTrip.map((p) => p.row.id), linked: inTrip.filter((p) => p.tripId === trip.id).length };
        })
        .filter((t) => t.ids.length > 0),
    [trips, allRows],
  );
  const pages = Math.max(1, Math.ceil(mainRows.length / BANK_PAGE_SIZE));
  const curPage = Math.min(page, pages - 1);
  const pageRows = mainRows.slice(curPage * BANK_PAGE_SIZE, (curPage + 1) * BANK_PAGE_SIZE);
  const pageMonths = [...new Set(pageRows.map((p) => monthOf(p.row.date)))];
  const remembered = plan ? plan.rows.filter((p) => p.excludedBy === 'remembered') : [];
  const ruleCount = (rule: BankRule) => (plan ? plan.rows.filter((p) => p.excludedBy === 'rule' && p.rule && sameBankRule(p.rule, rule)).length : 0);
  const excludedTotal = plan ? plan.excludedCount.manual + plan.excludedCount.remembered + plan.excludedCount.rule : 0;
  const groupCounts = useMemo(() => bankGroupCounts(rows), [rows]);
  const refunds = useMemo(() => rows.filter((r) => bankKind(r) === 'refund').length, [rows]);
  const incomeRows = useMemo(() => rows.filter((r) => bankKind(r) === 'income' && !bankGroup(r)).length, [rows]);

  function reset() {
    setDropGone(true);
    setGroups(new Set());
    setIncludeIncome(false);
    setIncludeSimilar(false);
    setKeepBoth(new Set());
    setMergeAmount(new Set());
    setShowOverlaps(false);
    setReviewOnly(null);
    setUnclaimed(new Set());
    setClaims(new Map());
    setTripLinks(new Map());
    setAmounts(new Map());
    setExcluded(new Set());
    setReincluded(new Set());
    setPage(0);
    setShowRemembered(false);
    setSaveError(null);
  }

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) await loadFile(file);
  }

  async function loadFile(file: File) {
    setError(null);
    setParsed(null);
    if (file.size > MAX_BANK_FILE_BYTES) {
      setError('파일이 너무 커요. 10MB 까지 올릴 수 있어요');
      return;
    }
    setReading(true);
    try {
      const sheets = await readWorkbook(file);
      const r = parseBanksalad(sheets, { fileName: file.name });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      reset();
      const d = defaultBankPeriod(data, prefs);
      setPeriod(d.period);
      setPeriodReason(d.reason);
      setSaveAssets(r.assets.length > 0);
      setParsed({ ...r, fileName: file.name });
    } catch {
      setError(`엑셀 파일을 읽지 못했어요. ${BANK_UNKNOWN_FORMAT}`);
    } finally {
      setReading(false);
    }
  }

  // 받은 파일은 한 번만 읽어요 (같은 파일 객체로 다시 그려져도 또 읽지 않게)
  const loadedHanded = useRef<File | null>(null);
  useEffect(() => {
    if (!handedFile || loadedHanded.current === handedFile) return;
    loadedHanded.current = handedFile;
    void loadFile(handedFile);
  });

  /* ---------- 줄 고치기 ---------- */

  const exclude = (id: Id, on: boolean) => {
    setExcluded((s) => toggled(s, id, on));
    if (!on) setReincluded((s) => toggled(s, id, true));
  };
  const reinclude = (id: Id) => {
    setExcluded((s) => toggled(s, id, false));
    setReincluded((s) => toggled(s, id, true));
  };
  const setClaim = (id: Id, on: boolean) => {
    setClaims((m) => {
      const next = new Map(m);
      if (on) next.set(id, null);
      else next.delete(id);
      return next;
    });
    setUnclaimed((s) => toggled(s, id, !on));
  };
  const setTrip = (id: Id, tripId: Id | null, item: TripItem | null = null) =>
    setTripLinks((m) => {
      const next = new Map(m);
      if (tripId) next.set(id, { tripId, item });
      else next.delete(id);
      return next;
    });
  const setAmount = (id: Id, amount: number | null) =>
    setAmounts((m) => {
      const next = new Map(m);
      if (amount && amount > 0) next.set(id, amount);
      else next.delete(id);
      return next;
    });
  /** 여행 기간 안의 줄을 한꺼번에 묶거나(on) 풀어요(all 중 on 에 없는 것) */
  const linkTrip = (tripId: Id, on: readonly Id[], all: readonly Id[]) =>
    setTripLinks((m) => {
      const next = new Map(m);
      for (const id of all) {
        if (on.includes(id)) {
          if (next.get(id)?.tripId !== tripId) next.set(id, { tripId, item: null });
        } else if (next.get(id)?.tripId === tripId) next.delete(id);
      }
      return next;
    });
  const addRule = (rule: BankRule) => {
    if (rules.some((r) => sameBankRule(r.rule, rule))) return;
    setRules((list) => [...list, { rule, remember: false }]);
  };
  const removeRule = (rule: BankRule) => setRules((list) => list.filter((r) => !sameBankRule(r.rule, rule)));
  const rememberRule = (rule: BankRule, remember: boolean) =>
    setRules((list) => list.map((r) => (sameBankRule(r.rule, rule) ? { ...r, remember } : r)));

  /* ---------- 기록하기 ---------- */

  async function record() {
    if (!plan || !parsed || savingRef.current) return;
    const list = plan.toRecord;
    const gone = dropGone ? plan.gone : [];
    if (list.length === 0 && plan.fixes.length === 0 && plan.updates.length === 0 && gone.length === 0) return;
    if (list.some((p) => !p.accountId)) {
      setSaveError(
        list.some((p) => p.kind === 'income' && !p.accountId)
          ? '수입을 넣을 월급통장이 없어요. 예산에서 월급통장을 만들어 주세요'
          : '기록할 통장이 없는 줄이 있어요. 쓴 사람이나 통장을 확인해 주세요',
      );
      return;
    }
    if (list.some((p) => p.claim) && !payer) {
      setSaveError('이벤트 청구를 낸 사람(쓴 사람)을 골라 주세요');
      return;
    }
    savingRef.current = true;
    setSaveError(null);
    const expenses = list.filter((p) => p.kind === 'expense');
    const incomes = list.filter((p) => p.kind === 'income');
    const total = list.length;
    setProgress({ done: 0, total });
    const deletedBefore = new Map(data.expenses.filter((e) => e.deleted && e.id.startsWith('imp:')).map((e) => [e.id, e] as const));
    const written: Id[] = [];
    let incomeIds: Id[] = [];
    try {
      // 뱅크샐러드에서 새로 생긴 분류는 카테고리로 먼저 더해요 (정해진 id 라 다시 해도 하나예요)
      for (const c of plan.newCategories) await ledger.saveCategory(c);
      for (let i = 0; i < expenses.length; i += CHUNK) {
        const chunk = expenses.slice(i, i + CHUNK).map((p) => {
          return {
            id: p.row.id,
            date: p.row.date,
            amount: p.amount,
            accountId: p.accountId!,
            categoryId: p.categoryId,
            subcategory: p.kind === 'expense' ? p.row.minor : undefined,
            memo: p.memo,
            paidBy: p.claim ? payer : null,
            tripId: p.tripId,
            tripItem: p.tripId ? p.tripItem : null,
          };
        });
        const saved = await ledger.addExpenses(chunk);
        // 지난번에 되돌려 지운 줄은 addExpenses 가 건너뛰어요 — 새 내용으로 되살려요
        const revive = saved.filter((e) => deletedBefore.has(e.id)).map((e) => ({ ...e, createdAt: deletedBefore.get(e.id)!.createdAt, deleted: false }));
        if (revive.length > 0) await ledger.restoreRows({ expenses: revive, transfers: [] });
        written.push(...saved.map((e) => e.id));
        setProgress({ done: Math.min(total, i + chunk.length), total });
      }
      if (incomes.length > 0) {
        incomeIds = await ledger.addImportedIncomes(
          incomes.map((p) => ({ id: p.row.id, date: p.row.date, amount: p.amount, accountId: p.accountId!, memo: p.memo })),
        );
      }
      setProgress({ done: total, total });
      // 뱅크샐러드가 원본 (PLAN 0장): 전에 올린 줄이 바뀌었으면 엑셀 값으로 고치고, 없어진 줄은 지워요
      for (const u of plan.updates) {
        const old = data.expenses.find((e) => e.id === u.id && !e.deleted);
        if (old) {
          const { subcategory: _was, ...rest } = old;
          await ledger.updateExpense({ ...rest, date: u.date, amount: u.amount, categoryId: u.categoryId, memo: u.memo, ...(u.subcategory ? { subcategory: u.subcategory } : {}) });
        }
      }
      const goneCount = gone.length > 0 ? await ledger.deleteExpenses(gone.map((e) => e.id)) : 0;
      // 금액만 달랐던 고정비 · 할부: 가계부 기록의 금액을 엑셀 금액으로 고쳐요
      for (const f of plan.fixes) {
        const old = data.expenses.find((e) => e.id === f.id && !e.deleted);
        if (old && old.amount !== f.amount) await ledger.updateExpense({ ...old, amount: f.amount });
      }
      let assetCount = 0;
      if (saveAssets && parsed.assets.length > 0) {
        assetCount = await ledger.saveAssetSnapshot(parsed.assets, parsed.baseDate ?? today);
      }
      await ledger.saveBankImportPrefs(
        nextBankPrefs(prefs, {
          map: {},
          plan,
          rules: rules.filter((r) => r.remember).map((r) => r.rule),
          personKey: spenderKey || null,
          today,
        }),
      );
      const expenseIds = written;
      // '2건을 기록하고 1건을 고치고 1건을 지웠어요'
      const verbs = [
        list.length > 0 ? [`${bankCount(list.length)}을 기록`, '했어요'] : null,
        plan.updates.length > 0 ? [`${bankCount(plan.updates.length)}을 고`, '쳤어요'] : null,
        goneCount > 0 ? [`${bankCount(goneCount)}을 지`, '웠어요'] : null,
      ].filter((v): v is string[] => v !== null);
      const sentence =
        verbs.length === 0
          ? '금액을 고쳤어요'
          : verbs.map(([stem, end], i) => (i === verbs.length - 1 ? `${stem}${end}` : `${stem}${end === '했어요' ? '하고' : end === '쳤어요' ? '치고' : '우고'}`)).join(' ');
      toast.success(`${sentence}${assetCount > 0 ? ` · 자산 현황 ${assetCount}개 저장` : ''}`, {
        action: {
          label: '되돌리기',
          onClick: () => {
            Promise.all([ledger.deleteExpenses(expenseIds), incomeIds.length > 0 ? ledger.deleteImportedIncomes(incomeIds) : Promise.resolve(0)])
              .then(([a, b]) => toast.show(`${bankCount(a + b)}을 지웠어요`))
              .catch((e: unknown) => toast.error(e instanceof Error ? e.message : '되돌리지 못했어요'));
          },
        },
      });
      setParsed(null);
      reset();
      onClose();
    } catch (e) {
      setSaveError(
        `${e instanceof Error ? e.message : '기록하지 못했어요'}${written.length > 0 ? ` (${bankCount(written.length)}은 기록됐어요. 다시 눌러도 두 번 들어가지 않아요)` : ''}`,
      );
    } finally {
      savingRef.current = false;
      setProgress(null);
    }
  }

  /* ---------- 화면 ---------- */

  const periodHint =
    periodReason === 'last' && period.since
      ? `지난번 올린 뒤부터 (${formatDateKo(period.since)}부터)`
      : periodReason === 'start' && period.since
        ? `가계부를 시작한 ${formatDateKo(period.since)}부터`
        : '가계부에 기록이 없어 내역 전부';
  const assetCounts = parsed
    ? (['자산', '부채', '투자'] as const).map((g) => `${g} ${parsed.assets.filter((a) => a.group === g).length}개`).join(' · ')
    : '';

  return (
    <div className={styles.panel} role="group" aria-labelledby={`${uid}-title`}>
      <div className={styles.head}>
        <h2 id={`${uid}-title`} className={styles.title}>
          엑셀 내역 올리기
        </h2>
        <Button variant="ghost" plain icon="x" onClick={onClose} aria-label="엑셀 내역 올리기 닫기">
          닫기
        </Button>
      </div>
      <p className={styles.upload} data-testid="bank-last-upload">
        <Icon name="clock" size={16} />
        {uploadLine ?? '아직 올린 적이 없어요'}
      </p>

      <div className={styles.pick}>
        <p className={styles.muted}>
          뱅크샐러드에서 내보낸 엑셀(.xlsx)을 골라요. 컴퓨터에서는 이 화면에 파일을 끌어다 놓아도 돼요. 파일은 이 기기에서만 읽고,
          고른 줄만 가계부에 기록해요. 같은 파일을 다시 올려도 두 번
          들어가지 않아요.
        </p>
        <input
          ref={inputRef}
          type="file"
          accept={BANK_FILE_ACCEPT}
          className={styles.file}
          aria-label="엑셀 파일"
          onChange={(e) => void onPick(e)}
        />
        <Button variant={parsed ? 'outline' : 'primary'} icon="upload" loading={reading} onClick={() => inputRef.current?.click()}>
          {parsed ? '다른 파일 고르기' : '엑셀 파일 고르기'}
        </Button>
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {parsed && plan ? (
        <>
          <p className={styles.fileLine}>
            ‘{parsed.fileName}’ · 내역 {bankCount(parsed.rows.length)}
            {parsed.problems.length > 0 ? ` · 읽지 못한 줄 ${bankCount(parsed.problems.length)}` : ''}
            {parsed.foreign > 0 ? ` · 원화가 아닌 줄 ${bankCount(parsed.foreign)} (기록하지 않아요)` : ''}
          </p>

          <section className={styles.section} aria-labelledby={`${uid}-what`}>
            <h3 id={`${uid}-what`} className={styles.sectionTitle}>
              무엇을 올릴까요
            </h3>
            <p className={styles.muted}>지출만 올려요. 아래 묶음은 빼 뒀어요 — 눌러서 같이 올릴 수 있어요.</p>
            <ChipGroup label="같이 올릴 묶음">
              {groupCounts.map((g) => (
                <Chip key={g.group} selected={groups.has(g.group)} onClick={() => setGroups((s) => toggled(s, g.group))}>
                  {g.group} {bankCount(g.count)}
                </Chip>
              ))}
              <Chip selected={includeIncome} onClick={() => setIncludeIncome((v) => !v)} disabled={!incomeAccountId}>
                수입도 기록 (월급통장)
              </Chip>
            </ChipGroup>
            <p className={styles.note}>
              {includeIncome ? '수입은 월급통장에 들어온 돈으로 적어요. 수입 계획의 월급과 겹치지 않는지 확인해 주세요.' : `수입 ${bankCount(incomeRows)}은 수입 계획에서 들어와서 빼 뒀어요.`}
              {refunds > 0 ? ` 취소 · 환불 ${bankCount(refunds)}은 기록하지 않아요.` : ''}
            </p>
          </section>

          <section className={styles.section} aria-labelledby={`${uid}-when`}>
            <h3 id={`${uid}-when`} className={styles.sectionTitle}>
              언제 것을 올릴까요
            </h3>
            <div className={styles.grid}>
              <Field label="처음 달">
                <Select
                  value={period.from ?? ''}
                  onChange={(v) => {
                    setPeriod((p) => ({ ...p, from: v || null, since: null }));
                    setPage(0);
                  }}
                  options={[{ value: '', label: '처음부터' }, ...months.map((m) => ({ value: m.month, label: `${monthText(m.month)} (${bankCount(m.count)})` }))]}
                />
              </Field>
              <Field label="마지막 달">
                <Select
                  value={period.to ?? ''}
                  onChange={(v) => {
                    setPeriod((p) => ({ ...p, to: v || null }));
                    setPage(0);
                  }}
                  options={[{ value: '', label: '끝까지' }, ...months.map((m) => ({ value: m.month, label: `${monthText(m.month)} (${bankCount(m.count)})` }))]}
                />
              </Field>
              <Field label="쓴 사람" hint="이 사람의 생활비 · 용돈으로 기록하고, 이벤트 청구는 이 사람이 낸 돈으로 돌려받아요">
                <Select value={spenderKey} onChange={setSpenderKey} options={ledger.spenders.map((s) => ({ value: s.key, label: s.name }))} />
              </Field>
            </div>
            {period.since ? <p className={styles.note}>{periodHint}</p> : null}
          </section>

          {plan.newCategories.length > 0 ? (
            <p className={styles.note} data-testid="bank-new-categories">
              새 분류 {plan.newCategories.map((c) => `‘${c.name}’`).join(' · ')}{objectParticle(plan.newCategories.at(-1)!.name)} 가계부 카테고리로 더해요
            </p>
          ) : null}

          <section className={styles.section} aria-label="건너뛰는 줄">
            {plan.existing > 0 ? (
              <p className={styles.skipLine}>
                <Badge tone="neutral">이미 있음</Badge> {bankCount(plan.existing - plan.updates.length)} · 지난번에 올린 그대로라 건너뛰어요
              </p>
            ) : null}
            {plan.updates.length > 0 ? (
              <p className={styles.skipLine}>
                <Badge tone="info">바뀐 줄</Badge> {bankCount(plan.updates.length)} · 뱅크샐러드에서 바뀐 금액 · 분류 · 내용으로 고쳐요
              </p>
            ) : null}
            {plan.gone.length > 0 ? (
              <div className={styles.skipLine}>
                <Badge tone="warning">없어진 기록</Badge> {bankCount(plan.gone.length)} · 전에 올렸는데 이번 파일에 없어요 (뱅크샐러드에서 지운 줄)
                <Chip selected={dropGone} onClick={() => setDropGone((v) => !v)}>
                  {dropGone ? '지울게요' : '그대로 둘게요'}
                </Chip>
              </div>
            ) : null}
            {plan.similar > 0 ? (
              <div className={styles.rules} data-testid="bank-overlaps">
                <p className={styles.skipLine}>
                  <Badge tone="warning">겹치는 기록</Badge> {bankCount(plan.similar)} · 가계부에 이미 있는 기록과 같아 보여서 건너뛰어요
                </p>
                <div className={styles.mapActions}>
                  <Button variant="ghost" plain icon={showOverlaps ? 'chevron-up' : 'chevron-down'} aria-expanded={showOverlaps} onClick={() => setShowOverlaps((v) => !v)}>
                    {showOverlaps ? '접기' : '어떤 기록인지 보기'}
                  </Button>
                  <Chip selected={includeSimilar} onClick={() => setIncludeSimilar((v) => !v)}>
                    {includeSimilar ? '모두 따로 기록해요' : '모두 따로 기록'}
                  </Chip>
                </div>
                {showOverlaps ? (
                  <ul className={styles.ruleList} aria-label="겹치는 기록">
                    {plan.overlaps.map((o) => (
                      <OverlapRow
                        key={o.row.id}
                        o={o}
                        label="따로 기록"
                        disabled={includeSimilar}
                        onToggle={() => setKeepBoth((s) => toggled(s, o.row.id))}
                      />
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            {plan.amountDiffs.length > 0 ? (
              <div className={styles.rules} data-testid="bank-amount-diffs">
                <p className={styles.skipLine}>
                  <Badge tone="warning">금액이 다른 고정비</Badge> {bankCount(plan.amountDiffs.length)} · 자동으로 적힌 고정비 · 할부와 이름이 비슷해요.
                  같은 결제면 가계부 금액을 엑셀 금액으로 고쳐요
                </p>
                <ul className={styles.ruleList} aria-label="금액이 다른 고정비">
                  {plan.amountDiffs.map((o) => (
                    <OverlapRow key={o.row.id} o={o} label="같은 결제예요 (금액 고치기)" onToggle={() => setMergeAmount((s) => toggled(s, o.row.id))} />
                  ))}
                </ul>
              </div>
            ) : null}
            <p className={styles.skipLine} data-testid="bank-excluded-count">
              뺀 것 {bankCount(excludedTotal)}
            </p>
            {rules.length > 0 ? (
              <div className={styles.rules}>
                <p className={styles.rulesTitle}>늘 빼는 것 · 이번에 뺀 묶음</p>
                <ul className={styles.ruleList} aria-label="늘 빼는 것">
                  {rules.map(({ rule, remember }) => (
                    <li key={`${rule.kind}:${rule.value}`} className={styles.ruleRow}>
                      <span>
                        {bankRuleLabel(rule)} <span className={styles.count}>{bankCount(ruleCount(rule))}</span>
                      </span>
                      <label className={styles.check}>
                        <input type="checkbox" checked={remember} onChange={(e) => rememberRule(rule, e.target.checked)} />
                        앞으로도 늘 빼기
                      </label>
                      <Button variant="ghost" plain icon="x" onClick={() => removeRule(rule)} aria-label={`${bankRuleLabel(rule)} 다시 넣기`}>
                        다시 넣기
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {remembered.length > 0 ? (
              <div className={styles.rules}>
                <Button
                  variant="ghost"
                  plain
                 
                  icon={showRemembered ? 'chevron-up' : 'chevron-down'}
                  aria-expanded={showRemembered}
                  onClick={() => setShowRemembered((v) => !v)}
                >
                  지난번에 뺀 것 {bankCount(remembered.length)}
                </Button>
                {showRemembered ? (
                  <ul className={styles.ruleList} aria-label="지난번에 뺀 것">
                    {remembered.map((p) => (
                      <li key={p.row.id} className={styles.ruleRow}>
                        <span>
                          {shortDate(p.row.date, p.row.time)} {p.row.content || '(내용 없음)'} · {formatWon(p.amount)}
                        </span>
                        <Button variant="ghost" plain onClick={() => reinclude(p.row.id)} aria-label={`${p.row.content} 다시 넣기`}>
                          다시 넣기
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className={styles.preview} aria-label="미리보기">
            <p className={styles.summary} data-testid="bank-summary">
              {bankCount(plan.toRecord.length)} · 지출 {formatWon(plan.total)}
              {plan.incomeTotal > 0 ? ` · 수입 ${formatWon(plan.incomeTotal)}` : ''}
            </p>
            {reviewRows.length > 0 && reviewRows.length < allRows.length ? (
              <div className={styles.reviewBar}>
                <SegmentedControl
                  ariaLabel="미리보기에 보일 줄"
                  options={[
                    { value: 'review', label: `확인할 줄 ${bankCount(reviewRows.length)}` },
                    { value: 'all', label: `전체 ${bankCount(allRows.length)}` },
                  ]}
                  value={onlyReview ? 'review' : 'all'}
                  onChange={(v) => {
                    setReviewOnly(v === 'review');
                    setPage(0);
                  }}
                />
                <span className={styles.note}>카테고리가 없거나 처음 보는 가게만 모았어요. 나머지는 지난번과 같은 분류로 기록해요.</span>
              </div>
            ) : null}
            {mainRows.length === 0 ? (
              <p className={styles.muted}>{plan.fixes.length > 0 ? '새로 올릴 줄은 없어요. 고른 고정비 금액만 고쳐요.' : '올릴 줄이 없어요. 기간이나 묶음을 바꿔 보세요.'}</p>
            ) : (
              <>
                {tripBulk.length > 0 ? (
                  <div className={styles.tripBulk} data-testid="bank-trip-bulk">
                    {tripBulk.map(({ trip, ids, linked }) => (
                      <Button
                        key={trip.id}
                        variant="outline"
                        icon="plane"
                        onClick={() => linkTrip(trip.id, linked === ids.length ? [] : ids, ids)}
                      >
                        {linked === ids.length
                          ? `‘${trip.name}’ 묶음 풀기 (${bankCount(ids.length)})`
                          : `‘${trip.name}’ 기간 ${bankCount(ids.length)} 여행에 묶기`}
                      </Button>
                    ))}
                  </div>
                ) : null}
                {pageMonths.map((m) => {
                  const sum = plan.byMonth.find((b) => b.month === m);
                  return (
                    <div key={m} className={styles.group}>
                      <p className={styles.groupHead}>
                        <span>{monthText(m)}</span>
                        <span className={styles.groupSum}>
                          {bankCount(sum?.count ?? 0)} · {formatWon(sum?.total ?? 0)}
                          {sum && sum.income > 0 ? ` · 수입 ${formatWon(sum.income)}` : ''}
                        </span>
                      </p>
                      <ul className={styles.rows} aria-label={`${monthText(m)} 내역`}>
                        {pageRows
                          .filter((p) => monthOf(p.row.date) === m)
                          .map((p) => (
                            <PreviewRow
                              key={p.row.id}
                              p={p}
                              tripOptions={tripOptions}
                              canClaim={!!accounts.event}
                              onClaim={(on) => setClaim(p.row.id, on)}
                              onTrip={(tripId, item) => setTrip(p.row.id, tripId, item)}
                              onAmount={(a) => setAmount(p.row.id, a)}
                              onExclude={(on) => exclude(p.row.id, on)}
                              onRule={addRule}
                            />
                          ))}
                      </ul>
                    </div>
                  );
                })}
                {pages > 1 ? (
                  <div className={styles.pager}>
                    <Button variant="outline" icon="chevron-left" disabled={curPage === 0} onClick={() => setPage(curPage - 1)}>
                      이전
                    </Button>
                    <span aria-live="polite">
                      {curPage + 1} / {pages}쪽
                    </span>
                    <Button variant="outline" iconRight="chevron-right" disabled={curPage >= pages - 1} onClick={() => setPage(curPage + 1)}>
                      다음
                    </Button>
                  </div>
                ) : null}
              </>
            )}

            {parsed.assets.length > 0 ? (
              <label className={cx(styles.check, styles.assets)}>
                <input type="checkbox" checked={saveAssets} onChange={(e) => setSaveAssets(e.target.checked)} />
                <span>
                  <strong>자산 · 대출 현황도 저장할까요?</strong>
                  <span className={styles.note}>
                    {assetCounts}
                    {parsed.baseDate ? ` · ${formatDateKo(parsed.baseDate)} 기준` : ''} · ‘자산현황’ 탭에 저장해요
                  </span>
                </span>
              </label>
            ) : null}

            {progress ? (
              <ProgressBar value={progress.done} max={progress.total} label="기록하는 중" valueText={`${progress.total}건 중 ${progress.done}건`} />
            ) : null}
            {saveError ? (
              <p className={styles.error} role="alert">
                {saveError}
              </p>
            ) : null}
            <div className={styles.saveBar}>
              <span className={styles.note}>
                {spender ? `${spender.name} · ` : ''}
                {plan.toRecord.filter((p) => p.claim).length > 0 ? `이벤트 청구 ${bankCount(plan.toRecord.filter((p) => p.claim).length)} · ` : ''}
                되돌릴 수 있어요
              </span>
              <Button icon="check" onClick={() => void record()} loading={!!progress} disabled={!!progress || (plan.toRecord.length === 0 && plan.fixes.length === 0 && plan.updates.length === 0 && (!dropGone || plan.gone.length === 0))}>
                {plan.toRecord.length > 0
                  ? `${bankCount(plan.toRecord.length)} 기록하기`
                  : plan.updates.length + (dropGone ? plan.gone.length : 0) > 0
                    ? `${bankCount(plan.updates.length + (dropGone ? plan.gone.length : 0))} 맞추기`
                    : `금액 ${bankCount(plan.fixes.length)} 고치기`}
              </Button>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

const MATCH_TEXT: Record<BankMatch['kind'], string> = {
  memo: '직접 적은 지출',
  amount: '직접 적은 지출 · 내용은 달라요',
  fixed: '자동으로 적힌 고정비',
  fixedAmount: '자동으로 적힌 고정비',
};

/** 겹치는 기록 한 줄: 엑셀 줄 ↔ 가계부 기록, 고르는 칩 하나 */
function OverlapRow({ o, label, disabled, onToggle }: { o: BankOverlap; label: string; disabled?: boolean; onToggle: () => void }) {
  const day = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  return (
    <li className={styles.ruleRow} data-testid="bank-overlap-row">
      <span className={styles.overlapText}>
        <span>
          {day(o.row.date)} {o.row.content || '(내용 없음)'} · {formatWon(Math.abs(o.row.amount))}
        </span>
        <span className={styles.note}>
          가계부 {day(o.match.date)} {o.match.memo || '(내용 없음)'} · {formatWon(o.match.amount)} ({MATCH_TEXT[o.match.kind]})
        </span>
      </span>
      <Chip selected={o.on} disabled={disabled} onClick={onToggle}>
        {label}
      </Chip>
    </li>
  );
}

interface PreviewRowProps {
  p: BankPlanRow;
  tripOptions: { value: string; label: string }[];
  canClaim: boolean;
  onClaim: (on: boolean) => void;
  onTrip: (tripId: Id | null, item: TripItem | null) => void;
  onAmount: (amount: number | null) => void;
  onExclude: (on: boolean) => void;
  onRule: (rule: BankRule) => void;
}

/** 미리보기 한 줄: 날짜 · 내용 · 금액 · 분류 · 이벤트 청구 · 빼기 */
function PreviewRow({
  p, tripOptions, canClaim, onClaim, onTrip, onAmount, onExclude, onRule,
}: PreviewRowProps) {
  const r = p.row;
  const name = r.content || '(내용 없음)';
  const out = p.excludedBy === 'manual';
  const [more, setMore] = useState(false);
  const [editAmount, setEditAmount] = useState(false);
  const [draft, setDraft] = useState<number | null>(p.amount);
  return (
    <li className={cx(styles.row, out && styles.rowOut)} data-testid="bank-row">
      <div className={styles.cMain}>
        <span className={styles.content}>
          {name}
          {p.status === 'similar' ? <Badge tone="warning">겹치는 기록 있음</Badge> : null}
          {p.review === 'new' ? <Badge tone="info">처음 보는 가게</Badge> : null}
          {p.review === 'category' ? <Badge tone="warning">분류 없음</Badge> : null}
          {p.kind === 'income' ? <Badge tone="success">수입</Badge> : null}
          {out ? <Badge tone="neutral">뺐어요</Badge> : null}
        </span>
        <span className={styles.meta}>
          {shortDate(r.date, r.time)} · {r.minor ? `${r.major}/${r.minor}` : r.major}
          {r.payment ? ` · ${r.payment}` : ''}
        </span>
      </div>
      {p.kind === 'expense' && !out ? (
        <span className={styles.cAmount}>
          {editAmount ? (
            <span className={styles.amountEdit}>
              <MoneyInput value={draft} onChange={setDraft} aria-label={`${name} 금액`} autoFocus />
              <Button
                variant="outline"
                onClick={() => {
                  onAmount(draft);
                  setEditAmount(false);
                }}
                disabled={!draft || draft <= 0}
              >
                확인
              </Button>
            </span>
          ) : (
            <button
              type="button"
              className={styles.amountBtn}
              aria-label={`${name} 금액 ${formatWon(p.amount)} 고치기`}
              onClick={() => {
                setDraft(p.amount);
                setEditAmount(true);
              }}
            >
              {formatWon(p.amount)}
              <Icon name="edit" size={14} />
            </button>
          )}
          {p.bankAmount !== undefined && !editAmount ? (
            <span className={styles.amountWas}>
              엑셀 {formatWon(p.bankAmount)}{' '}
              <button type="button" className={styles.linkBtn} onClick={() => onAmount(null)} aria-label={`${name} 엑셀 금액으로 되돌리기`}>
                되돌리기
              </button>
            </span>
          ) : null}
        </span>
      ) : (
        <span className={cx(styles.cAmount, p.kind === 'income' && styles.income)}>{formatWon(p.amount)}</span>
      )}
      {out ? (
        <div className={styles.cEdit}>
          <Button variant="outline" onClick={() => onExclude(false)} aria-label={`${name} 다시 넣기`}>
            다시 넣기
          </Button>
        </div>
      ) : (
        <div className={styles.cEdit}>
          {p.kind === 'expense' ? (
            <>
              {canClaim ? (
                <label className={styles.check}>
                  <input type="checkbox" checked={p.claim} onChange={(e) => onClaim(e.target.checked)} aria-label={`${name} 이벤트 청구`} />
                  이벤트 청구
                </label>
              ) : null}
              {p.claim ? <span className={styles.claimNote}>내 돈으로 냈어요 · 돌려받아요</span> : null}
              {tripOptions.length > 1 ? (
                <Select value={p.tripId ?? ''} onChange={(v) => onTrip(v || null, null)} options={tripOptions} aria-label={`${name} 여행`} className={styles.cCat} />
              ) : null}
              {p.tripId ? (
                <Select
                  value={p.tripItem ?? ''}
                  onChange={(v) => onTrip(p.tripId, (v || null) as TripItem | null)}
                  options={[{ value: '', label: '항목 없이' }, ...TRIP_ITEMS.map((k) => ({ value: k, label: TRIP_ITEM_LABELS[k] }))]}
                  aria-label={`${name} 여행 항목`}
                  className={styles.cCat}
                />
              ) : null}
            </>
          ) : (
            <span className={styles.claimNote}>월급통장</span>
          )}
          <Button variant="ghost" onClick={() => onExclude(true)} aria-label={`${name} 빼기`}>
            빼기
          </Button>
          <Button variant="ghost" plain icon="more-horizontal" iconOnly aria-label={`${name} 더 빼기`} aria-expanded={more} onClick={() => setMore((v) => !v)} />
        </div>
      )}
      {more && !out ? (
        <div className={styles.moreRow}>
          {r.content ? (
            <Button variant="outline" onClick={() => onRule({ kind: 'content', value: r.content })}>
              ‘{r.content}’ 전부 빼기
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => onRule({ kind: 'category', value: r.major })}>
            ‘{r.major}’ 전부 빼기
          </Button>
          {r.minor ? (
            <Button variant="outline" onClick={() => onRule({ kind: 'category', value: `${r.major}/${r.minor}` })}>
              ‘{r.major}/{r.minor}’ 전부 빼기
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
