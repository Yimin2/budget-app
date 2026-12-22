'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { addMonths, compareMonth, formatDateKo, formatWon, monthOf, withSubject, type ExpenseSpender } from '@/domain';
import type { Account, Category, Expense, Id, YearMonth } from '@/domain/types';
import {
  Avatar, Badge, Button, Card, Chip, ChipGroup, EmptyState, Icon, Money, PageHeader, Skeleton, cx, presenceClass, useChanged, useMediaQuery, usePresence,
} from '@/ui';
import { useLedger } from '@/state';
import { RequireLedger, isLedgerReady, type ReadyLedger } from '../../_components/RequireLedger';
import { CategoryIcon, ExpenseDialog, categoryIcon } from './ExpenseDialog';
import {
  activeFilterCount, applyFilter, EMPTY_FILTER, expenseBadgeReader, groupByDate, matchesText, monthBounds, monthExpenses, monthLabel,
  parseMonthParam, SPLIT_KEYS, SPLIT_LABEL, spenderFilterOptions, spendersById, splitTotals,
  type ExpenseBadge, type ExpenseFilter, type SplitKey,
} from './selectors';
import { personTone } from '../../_components/personTone';
import styles from './expenses.module.css';
import { ownerLabel } from '../../settings/helpers';
import { BankImportPanel } from '../_import/BankImportPanel';
import { BulkBar } from './BulkBar';
import { isLockedClaim } from './bulkEdit';
import { clearPendingBankFile, peekPendingBankFile, pickXlsx } from '../_import/pendingFile';

type DialogState = { mode: 'add' } | { mode: 'edit'; expense: Expense } | null;

/**
 * '/history' 내역의 지출 (기본 탭). 주소로 미리 정할 수 있어요:
 * ?month=2026-11 (볼 달) · ?account=<통장 id> (통장 필터) · ?category=<카테고리 id | none> (카테고리 필터) · ?new=1 (열자마자 지출 기록 창)
 */
/** 한 번에 그리는 줄 수 (날짜 묶음 단위로 끊어요) */
const PAGE_ROWS = 150;

export function ExpensesScreen({ switcher }: { switcher?: ReactNode } = {}) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? '/history';
  const ready = isLedgerReady(useLedger());
  const initialMonth = parseMonthParam(params?.get('month'));
  const initialAccount = params?.get('account') || null;
  const initialCategory = params?.get('category') || null;
  const openNew = params?.get('new') === '1';
  const [dialog, setDialog] = useState<DialogState>(openNew ? { mode: 'add' } : null);
  // 엑셀 내역 올리기 (?import=banksalad 로 바로 열어요 — 설정 › 가져오기에서 와요)
  // 홈에서 고른 파일 · 이 화면에 끌어다 놓은 파일 → 올리기 판이 곧바로 읽어요
  const [bankFile, setBankFile] = useState<File | null>(peekPendingBankFile);
  const [importOpen, setImportOpen] = useState(params?.get('import') === 'banksalad' || bankFile !== null);
  useEffect(() => {
    if (bankFile) clearPendingBankFile(bankFile);
  }, [bankFile]);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const dropProps = ready
    ? {
        onDragEnter: (e: DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        },
        onDragOver: (e: DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        },
        onDragLeave: (e: DragEvent) => {
          if (!hasFiles(e)) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        },
        onDrop: (e: DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          const f = pickXlsx(e.dataTransfer.files);
          if (!f) return;
          setBankFile(f);
          setImportOpen(true);
        },
      }
    : {};

  // ?new=1 은 한 번만 쓰고 주소에서 지워요 (새로고침해도 다시 열리지 않게)
  useEffect(() => {
    if (!openNew || !params) return;
    const next = new URLSearchParams(params.toString());
    next.delete('new');
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [openNew, params, pathname, router]);

  return (
    <div className={styles.page} {...dropProps} data-testid="expenses-drop">
      {dragging ? (
        <div className={styles.dropHint} role="status" data-testid="bank-drop-hint">
          <Icon name="upload" size={24} />
          뱅크샐러드 엑셀을 여기에 놓으면 바로 미리보기를 보여 줘요
        </div>
      ) : null}
      <PageHeader
        title="내역"
        subtitle="지출을 날짜별로 모아 보고, 눌러서 고칠 수 있어요"
        actions={
          <>
            <Button variant="outline" icon="upload" disabled={!ready} aria-expanded={importOpen} onClick={() => setImportOpen((v) => !v)}>
              엑셀 올리기
            </Button>
            {/* 좁은 화면은 오른쪽 아래 [+] 버튼이 있어서 넓은 화면에서만 보여요 */}
            <Button icon="plus" disabled={!ready} onClick={() => setDialog({ mode: 'add' })} className="show-wide">
              청구 기록
            </Button>
          </>
        }
      />
      {switcher}
      <RequireLedger skeleton={<ExpensesSkeleton />}>
        {(ledger) => (
          <>
          {importOpen ? <BankImportPanel
                ledger={ledger}
                file={bankFile}
                onClose={() => {
                  setImportOpen(false);
                  setBankFile(null);
                }}
              /> : null}
          <ExpensesView
            ledger={ledger}
            initialMonth={initialMonth}
            initialAccount={initialAccount}
            initialCategory={initialCategory}
            dialog={dialog}
            setDialog={setDialog}
          />
          </>
        )}
      </RequireLedger>
    </div>
  );
}

interface ViewProps {
  ledger: ReadyLedger;
  initialMonth: YearMonth | null;
  initialAccount: Id | null;
  initialCategory: string | null;
  dialog: DialogState;
  setDialog: (d: DialogState) => void;
}

function ExpensesView({ ledger, initialMonth, initialAccount, initialCategory, dialog, setDialog }: ViewProps) {
  const { data, today } = ledger;
  const thisMonth = monthOf(today);
  const [month, setMonth] = useState<YearMonth>(initialMonth ?? thisMonth);
  const [filter, setFilter] = useState<ExpenseFilter>(() => ({
    ...EMPTY_FILTER,
    accountId: initialAccount && data.accounts.some((a) => a.id === initialAccount) ? initialAccount : null,
    categoryId:
      initialCategory === 'none' || (initialCategory && data.categories.some((c) => c.id === initialCategory)) ? initialCategory : null,
  }));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const phone = useMediaQuery('(max-width: 767px)');
  const [allCategories, setAllCategories] = useState(false);
  const panelId = `xf${useId().replace(/:/g, '')}`;

  const bounds = useMemo(() => monthBounds(data, today), [data, today]);
  const min = compareMonth(month, bounds.min) < 0 ? month : bounds.min;
  const max = compareMonth(month, bounds.max) > 0 ? month : bounds.max;
  const all = useMemo(() => monthExpenses(data, month), [data, month]);
  // 실제로 쓴 사람 (청구의 낸 사람 → 개인 통장 주인 → 기록한 사람)
  const spenders = useMemo(() => spendersById(data, all), [data, all]);
  const categoriesById = useMemo(() => new Map(data.categories.map((c) => [c.id, c] as const)), [data.categories]);
  const list = useMemo(
    () =>
      applyFilter(all, filter, (e) => spenders.get(e.id)?.key ?? e.author.toLowerCase()).filter((e) =>
        matchesText(e, e.categoryId ? categoriesById.get(e.categoryId)?.name : undefined, query),
      ),
    [all, filter, spenders, categoriesById, query],
  );
  const badgesOf = useMemo(() => expenseBadgeReader(data), [data]);
  const totals = useMemo(() => splitTotals(data, list, month), [data, list, month]);
  const allGroups = useMemo(() => groupByDate(list), [list]);
  // 긴 달은 나눠 그려요 (한 달에 수백 건이면 한꺼번에 그리느라 느려요). 달 · 필터가 바뀌면 처음부터
  const pageKey = `${month}|${filter.accountId ?? ''}|${filter.categoryId ?? ''}|${filter.spender ?? ''}|${query.trim()}`;
  const [page, setPage] = useState({ key: pageKey, rows: PAGE_ROWS });
  const rowLimit = page.key === pageKey ? page.rows : PAGE_ROWS;
  const groups = useMemo(() => {
    const out: typeof allGroups = [];
    let n = 0;
    for (const g of allGroups) {
      if (n >= rowLimit) break;
      out.push(g);
      n += g.items.length;
    }
    return out;
  }, [allGroups, rowLimit]);
  const hiddenRows = list.length - groups.reduce((n, g) => n + g.items.length, 0);
  const visibleIds = useMemo(() => groups.flatMap((g) => g.items.map((e) => e.id)), [groups]);
  const filterCount = activeFilterCount(filter);

  // 여러 건 고르기: 달 · 필터가 바뀌면 풀어요. 이미 보낸 청구는 고를 수 없어요
  const [pick, setPick] = useState<{ key: string; ids: Set<Id> }>({ key: pageKey, ids: new Set() });
  const pickedIds = useMemo(() => (pick.key === pageKey ? pick.ids : new Set<Id>()), [pick, pageKey]);
  const selected = useMemo(() => list.filter((e) => pickedIds.has(e.id)), [list, pickedIds]);
  const isLocked = (e: Expense) => isLockedClaim(data, e);
  function togglePick(ids: Id[], on: boolean) {
    const next = new Set(pickedIds);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setPick({ key: pageKey, ids: next });
  }
  const clearPick = () => setPick({ key: pageKey, ids: new Set() });
  const spenderOf = (e: Expense) => spenders.get(e.id)?.name ?? ledger.displayName(e.author);

  const accountsById = useMemo(() => new Map(data.accounts.map((a) => [a.id, a] as const)), [data.accounts]);

  // 필터에 보일 선택지: 지금 쓰는 통장·카테고리 + 이달 지출에 쓰인 것 (지운 것 포함)
  const accountOptions = useMemo(() => {
    const used = new Set(all.map((e) => e.accountId));
    if (filter.accountId) used.add(filter.accountId);
    return data.accounts
      .filter((a) => (!a.deleted || used.has(a.id)))
      .sort((a, b) => a.order - b.order);
  }, [data.accounts, all, filter.accountId]);
  const categoryOptions = useMemo(() => {
    const used = new Set(all.map((e) => e.categoryId));
    return data.categories.filter((c) => !c.deleted || used.has(c.id)).sort((a, b) => a.order - b.order);
  }, [data.categories, all]);
  // 폰: 필터가 화면을 채우지 않게 이번 달에 쓴 카테고리만 먼저 (나머지는 [더 보기])
  const shownCategories = useMemo(() => {
    if (!phone || allCategories) return categoryOptions;
    const used = new Set(all.map((e) => e.categoryId));
    return categoryOptions.filter((c) => used.has(c.id) || c.id === filter.categoryId);
  }, [phone, allCategories, categoryOptions, all, filter.categoryId]);
  const hiddenCategories = categoryOptions.length - shownCategories.length;
  const hasUncategorized = all.some((e) => e.categoryId === null) || filter.categoryId === 'none';
  const spenderOptions = useMemo(() => spenderFilterOptions(data, spenders.values()), [data, spenders]);
  const showSpenders = data.settings.kind === 'shared' || spenderOptions.length > 1;
  const spenderName = (key: string) => spenderOptions.find((o) => o.key === key)?.name ?? key.replace(/^name:/, '');

  function onDone(expense: Expense, action: 'added' | 'updated' | 'deleted') {
    if (action === 'deleted') return;
    const m = monthOf(expense.date);
    if (m !== month) setMonth(m);
  }

  const splitKeys = SPLIT_KEYS.filter((k) => (k !== 'other' && k !== 'allowance') || totals[k] > 0);
  const label = monthLabel(month);

  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.monthBar}>
          <Button
            variant="ghost"
            plain
            iconOnly
            icon="chevron-left"
            aria-label="이전 달"
            onClick={() => setMonth(addMonths(month, -1))}
            disabled={compareMonth(month, min) <= 0}
          />
          <h2 className={styles.monthTitle} aria-live="polite">
            {label}
          </h2>
          <Button
            variant="ghost"
            plain
            iconOnly
            icon="chevron-right"
            aria-label="다음 달"
            onClick={() => setMonth(addMonths(month, 1))}
            disabled={compareMonth(month, max) >= 0}
          />
          {month !== thisMonth ? (
            <Button variant="ghost" onClick={() => setMonth(thisMonth)}>
              이번 달
            </Button>
          ) : null}
        </div>
        <Button
          variant={filterCount > 0 ? 'secondary' : 'outline'}
          icon="sliders"
          iconRight="chevron-down"
          className={styles.filterToggle}
          aria-expanded={filtersOpen}
          aria-controls={filtersOpen ? panelId : undefined}
          onClick={() => setFiltersOpen((v) => !v)}
        >
          {filterCount > 0 ? `필터 ${filterCount}` : '필터'}
        </Button>
      </div>

      <div className={styles.search}>
        <Icon name="search" size={20} />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`${Number(month.slice(5))}월 지출에서 찾기 (예: 마트)`}
          aria-label="지출 찾기"
          autoComplete="off"
          enterKeyHint="search"
        />
        {query ? (
          <button type="button" aria-label="찾는 글 지우기" onClick={() => setQuery('')}>
            <Icon name="x" size={18} />
          </button>
        ) : null}
      </div>

      {filtersOpen ? (
        <Card as="section" padding="sm" id={panelId} className={styles.filters} aria-label="필터">
          {/* 통장 필터는 통장 관리를 빼면서 감췄어요 (PLAN 0장, 2026-12-12) */}
          <FilterGroup
            label="카테고리"
            value={filter.categoryId}
            onChange={(v) => setFilter({ ...filter, categoryId: v })}
            options={[
              ...shownCategories.map((c) => ({ value: c.id, label: c.name, icon: categoryIcon(c) })),
              ...(hasUncategorized ? [{ value: 'none', label: '카테고리 없음' }] : []),
            ]}
            more={
              hiddenCategories > 0 ? (
                <Button variant="ghost" iconRight="chevron-down" onClick={() => setAllCategories(true)}>
                  {hiddenCategories}개 더 보기
                </Button>
              ) : null
            }
          />
          {showSpenders ? (
            <FilterGroup
              label="쓴 사람"
              value={filter.spender}
              onChange={(v) => setFilter({ ...filter, spender: v })}
              options={spenderOptions.map((o) => ({ value: o.key, label: o.name }))}
            />
          ) : null}
          {filterCount > 0 ? (
            <div className={styles.filterFoot}>
              <Button variant="ghost" icon="x" onClick={() => setFilter(EMPTY_FILTER)}>
                필터 모두 지우기
              </Button>
            </div>
          ) : null}
        </Card>
      ) : filterCount > 0 ? (
        <ChipGroup label="적용한 필터">
          {filter.accountId ? (
            <Chip selected onRemove={() => setFilter({ ...filter, accountId: null })} removeLabel="통장 필터 지우기">
              {accountsById.get(filter.accountId)?.name ?? '지운 통장'}
            </Chip>
          ) : null}
          {filter.categoryId ? (
            <Chip selected onRemove={() => setFilter({ ...filter, categoryId: null })} removeLabel="카테고리 필터 지우기">
              {filter.categoryId === 'none' ? '카테고리 없음' : (categoriesById.get(filter.categoryId)?.name ?? '지운 카테고리')}
            </Chip>
          ) : null}
          {filter.spender ? (
            <Chip selected onRemove={() => setFilter({ ...filter, spender: null })} removeLabel="쓴 사람 필터 지우기">
              {spenderName(filter.spender)}
            </Chip>
          ) : null}
        </ChipGroup>
      ) : null}

      <Card as="section" className={styles.totalCard} aria-label={`${label} 지출 합계`}>
        <div className={styles.totalMain}>
          <span className={styles.totalLabel}>{searching ? `${label} ‘${query.trim()}’ 지출` : filterCount > 0 ? `${label} 지출 (필터 적용)` : `${label} 지출`}</span>
          <div className={styles.totalLine}>
            <Money amount={totals.total} className={styles.totalValue} />
            <span className={styles.count}>{totals.count}건</span>
          </div>
        </div>
        {/* 생활비 · 용돈 · 이벤트 나눔 막대는 통장 관리를 빼면서 감췄어요 (PLAN 0장, 2026-12-12) */}
      </Card>

      {selected.length > 0 ? <BulkBar ledger={ledger} selected={selected} spenderName={spenderOf} onClear={clearPick} /> : null}

      <Card padding="none" className={styles.listCard} aria-label={`${label} 지출 목록`} role="region">
        {groups.length === 0 ? (
          <div className={styles.empty}>
            {all.length === 0 ? (
              <EmptyState
                icon="receipt"
                headingLevel={3}
                title={`${label}에 기록한 지출이 없어요`}
                description="위의 [엑셀 올리기]로 뱅크샐러드 내역을 올리면 날짜별로 모아 보여 드려요."
              />
            ) : (
              <EmptyState
                icon="search"
                headingLevel={3}
                title="조건에 맞는 지출이 없어요"
                description={searching ? '찾는 글을 바꾸거나 다른 달을 골라 보세요.' : '필터를 바꾸거나 지워 보세요.'}
                action={
                  <Button
                    variant="outline"
                    onClick={() => {
                      setFilter(EMPTY_FILTER);
                      setQuery('');
                    }}
                  >
                    {searching ? '찾기 지우기' : '필터 지우기'}
                  </Button>
                }
              />
            )}
          </div>
        ) : (
          <>
            <div className={styles.colHead} aria-hidden>
              <span />
              <span>카테고리</span>
              <span>내용</span>
              <span>쓴 사람</span>
              <span>금액</span>
            </div>
            {groups.map((g) => {
              const headId = `${panelId}-${g.date}`;
              const pickable = g.items.filter((e) => !isLocked(e)).map((e) => e.id);
              const dayAll = pickable.length > 0 && pickable.every((id) => pickedIds.has(id));
              return (
                <section key={g.date} className={styles.day} aria-labelledby={headId}>
                  <div className={styles.dayHead}>
                    <input
                      type="checkbox"
                      className={styles.pick}
                      aria-label={`${formatDateKo(g.date)} 모두 고르기`}
                      checked={dayAll}
                      disabled={pickable.length === 0}
                      onChange={(ev) => togglePick(pickable, ev.target.checked)}
                    />
                    <h3 id={headId}>
                      {formatDateKo(g.date)}
                      {g.date === today ? (
                        <Badge size="sm" tone="brand" dot={false}>
                          오늘
                        </Badge>
                      ) : null}
                    </h3>
                    <span className={styles.dayTotal}>
                      <span className="sr-only">하루 합계 </span>
                      {formatWon(g.total)}
                    </span>
                  </div>
                  <PresenceRows className={styles.rows} items={g.items}>
                    {(e) => (
                      <div className={cx(styles.pickRow, pickedIds.has(e.id) && styles.picked)}>
                        <input
                          type="checkbox"
                          className={styles.pick}
                          aria-label={`${e.memo.trim() || formatWon(e.amount)} 고르기`}
                          checked={pickedIds.has(e.id)}
                          disabled={isLocked(e)}
                          title={isLocked(e) ? '이미 보낸 청구는 고를 수 없어요' : undefined}
                          onChange={(ev) => togglePick([e.id], ev.target.checked)}
                        />
                        <ExpenseRow
                          expense={e}
                          category={e.categoryId ? categoriesById.get(e.categoryId) : undefined}
                          spender={spenders.get(e.id) ?? fallbackSpender(e.author, ledger.displayName(e.author))}
                          spenderTone={personTone(spenderOf(e), ledger.claimPayers)}
                          badges={badgesOf(e)}
                          onOpen={() => setDialog({ mode: 'edit', expense: e })}
                        />
                      </div>
                    )}
                  </PresenceRows>
                </section>
              );
            })}
            {hiddenRows > 0 ? (
              <Button variant="outline" block onClick={() => setPage({ key: pageKey, rows: rowLimit + PAGE_ROWS })}>
                {Math.min(hiddenRows, PAGE_ROWS)}건 더 보기 (남은 {hiddenRows}건)
              </Button>
            ) : null}
          </>
        )}
      </Card>

      {dialog ? (
        <ExpenseDialog
          expense={dialog.mode === 'edit' ? dialog.expense : null}
          initial={dialog.mode === 'add' && filter.accountId ? { accountId: filter.accountId } : undefined}
          onClose={() => setDialog(null)}
          onDone={onDone}
          returnFocus={dialog.mode === 'edit' ? () => neighborRow(visibleIds, dialog.expense.id) : undefined}
        />
      ) : null}
    </>
  );
}

function splitAria(totals: Record<SplitKey, number> & { total: number }, keys: SplitKey[]): string {
  return keys
    .filter((k) => totals[k] > 0)
    .map((k) => `${SPLIT_LABEL[k]} ${Math.round((totals[k] / totals.total) * 100)}%`)
    .join(', ');
}

interface FilterOption {
  value: string;
  label: string;
  icon?: ReturnType<typeof categoryIcon>;
}

function FilterGroup({
  label, value, options, onChange, more,
}: { label: string; value: string | null; options: FilterOption[]; onChange: (v: string | null) => void; more?: ReactNode }) {
  const id = `fg${useId().replace(/:/g, '')}`;
  return (
    <div className={styles.filterGroup} role="group" aria-labelledby={id}>
      <span id={id} className={styles.filterLabel}>
        {label}
      </span>
      <ChipGroup>
        <Chip selected={value === null} onClick={() => onChange(null)}>
          전체
        </Chip>
        {options.map((o) => (
          <Chip key={o.value} icon={o.icon} selected={value === o.value} onClick={() => onChange(value === o.value ? null : o.value)}>
            {o.label}
          </Chip>
        ))}
        {more}
      </ChipGroup>
    </div>
  );
}

interface RowProps {
  expense: Expense;
  category: Category | undefined;
  /** 실제로 쓴 사람 (기록한 사람이 다르면 '○○가 기록') */
  spender: ExpenseSpender;
  /** 사람 색 (예산 · 청구와 같은 색) */
  spenderTone: '0' | '1' | undefined;
  /** 청구 상태 · 예외 · 자동 · 일정 (expenseBadges) */
  badges: ExpenseBadge[];
  onOpen: () => void;
}

/** 하루 목록: 새 지출은 옆에서 들어오고, 지운 지출은 접히며 빠져요 */
function PresenceRows({ items, className, children }: { items: Expense[]; className?: string; children: (e: Expense) => ReactNode }) {
  const presence = usePresence(items, (e) => e.id);
  return (
    <ul className={className}>
      {presence.map(({ item, key, state }) => (
        <li key={key} className={presenceClass(state)} inert={state === 'leave' || undefined}>
          {children(item)}
        </li>
      ))}
    </ul>
  );
}

function fallbackSpender(author: string, name: string): ExpenseSpender {
  const key = author.toLowerCase();
  return { key, name, source: 'recorder', recorderKey: key, recorderName: name, recordedByOther: false };
}

/** 청구 상태 배지만 바뀔 때 제자리에 놓이듯 나타나요 */
const CLAIM_KINDS = new Set<ExpenseBadge['kind']>(['claim-pending', 'claim-settled', 'claim-reservoir']);

function ExpenseRow({ expense, category, spender, spenderTone, badges, onOpen }: RowProps) {
  const claimKind = badges.find((b) => CLAIM_KINDS.has(b.kind))?.kind ?? null;
  const claimChanged = useChanged(claimKind);
  const memo = expense.memo.trim();
  // 뱅크샐러드처럼 '대분류 › 소분류'
  const catName = category ? (expense.subcategory ? `${category.name} › ${expense.subcategory}` : category.name) : null;
  const title = memo || catName || '지출';
  // 통장 이름은 보여 주지 않아요 — 통장은 앱에서 관리하지 않아요 (PLAN 0장, 2026-12-12)
  const sub = [spender.name, memo ? catName : null].filter(Boolean).join(' · ');
  const recorded = spender.recordedByOther && spender.recorderName ? `${withSubject(spender.recorderName)} 기록` : null;
  const badgeList: ReactNode =
    badges.length > 0 ? (
      <span className={styles.badges}>
        {badges.map((b) => (
          <Badge
            key={b.kind}
            size="sm"
            variant="soft"
            tone={b.tone}
            dot={false}
            className={CLAIM_KINDS.has(b.kind) && claimChanged ? 'mo-settle' : undefined}
          >
            {b.label}
          </Badge>
        ))}
      </span>
    ) : null;
  return (
    <button type="button" className={styles.row} onClick={onOpen} data-expense-id={expense.id}>
      <CategoryIcon category={category} className={styles.rowIcon} />
      <span className={styles.rowMain}>
        <span className={styles.rowTitle}>{title}</span>
        <span className={styles.rowSub}>
          <span className={styles.ellipsis}>{sub}</span>
          {recorded ? <span className={styles.recorded}>· {recorded}</span> : null}
        </span>
        {badgeList}
      </span>
      <span className={styles.cCat}>
        <span className={styles.ellipsis}>{catName ?? (expense.fixedExpenseId ? '고정 지출' : '카테고리 없음')}</span>
      </span>
      <span className={styles.cMemo}>
        {memo ? <span className={styles.ellipsis}>{memo}</span> : <span className="muted" aria-hidden>-</span>}
        {badgeList}
      </span>
      <span className={styles.cWho}>
        <Avatar name={spender.name} size="sm" person={spenderTone} />
        <span className={styles.whoText}>
          <span className={styles.whoName} aria-hidden>
            {spender.name}
          </span>
          {recorded ? <span className={styles.whoNote}>{recorded}</span> : null}
        </span>
      </span>
      <span className={styles.cAmt}>
        <Money amount={expense.amount} />
      </span>
      <Icon name="chevron-right" size={20} className={styles.chev} />
    </button>
  );
}

function ExpensesSkeleton() {
  return (
    <div className={styles.skel} role="status" aria-live="polite">
      <span className="sr-only">지출을 불러오는 중이에요</span>
      <Skeleton width={240} height={44} />
      <Skeleton height={168} radius="lg" />
      <div className={styles.skelRows}>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} height={56} radius="md" />
        ))}
      </div>
    </div>
  );
}

/** 지운 행 대신 포커스할 행: 바로 아래 행, 없으면 바로 위 행 (목록이 비면 null → 본문) */
function neighborRow(ids: string[], removedId: string): HTMLElement | null {
  const i = ids.indexOf(removedId);
  const order = i < 0 ? [] : [...ids.slice(i + 1), ...ids.slice(0, i).reverse()];
  const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-expense-id]'));
  for (const id of order) {
    const el = rows.find((r) => r.dataset.expenseId === id);
    if (el) return el;
  }
  return null;
}
