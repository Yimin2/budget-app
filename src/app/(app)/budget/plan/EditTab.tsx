'use client';

import { Fragment, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { BUDGET_TOGETHER, addMonths, budgetItemRows, lineAmount, lineCut, monthOf, upcomingLines, isSavingGroup, budgetGroupDay, budgetGroupSalary, budgetSalaries, firstBudgetMonth, formatMan, formatMonthKo, transferDays } from '@/domain';
import type { BudgetItemRow, BudgetGroupView, BudgetPlanView, BudgetShare, Salary } from '@/domain';
import type { BudgetGroup, BudgetLine, YearMonth } from '@/domain/types';
import { Button, Card, Chip, ChipGroup, Field, MoneyInput, SegmentedControl, Select, TextInput, cx, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';
import { personTone } from '../../_components/personTone';
import { pctText } from './labels';
import styles from './plan.module.css';

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** 지운 뒤 알림의 [되돌리기] (지우기 전에 묻지 않고, 잘못 눌렀으면 되돌려요) */
function undoAction(toast: ReturnType<typeof useToast>, undo: () => Promise<unknown>, done: string) {
  return {
    label: '되돌리기',
    onClick: () => {
      undo().then(
        () => toast.show(done),
        (e: unknown) => toast.error(errText(e, '되돌리지 못했어요')),
      );
    },
  };
}


/** 고르기 한 묶음: 제목을 눈에 보이게 붙여 무엇을 고르는지 알 수 있어요 */
function Options({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.opt}>
      <span className={styles.optLabel} aria-hidden>
        {label}
      </span>
      <ChipGroup label={label}>{children}</ChipGroup>
    </div>
  );
}

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
/** 나가는 날 고르기: 정하지 않음 · 1~31일 · 말일 (예전에 글로 적은 값이 있으면 그대로 남겨 둬요) */
function dueOptions(current: string) {
  const base = [{ value: '', label: '정하지 않음' }, ...DAYS.map((d) => ({ value: `${d}일`, label: `매달 ${d}일` })), { value: '말일', label: '매달 말일' }];
  return current && !base.some((o) => o.value === current) ? [...base, { value: current, label: current }] : base;
}
const PAY_DAY_OPTIONS = [{ value: '', label: '정하지 않음' }, ...DAYS.map((d) => ({ value: String(d), label: `매달 ${d}일` }))];

/** [예산 정하기]: 노션처럼 묶음마다 항목을 쭉. 줄을 누르면 그 자리에서 고쳐요 */
export function EditTab({ ledger, month, plan }: { ledger: ReadyLedger; month: YearMonth; plan: BudgetPlanView }) {
  const [adding, setAdding] = useState(false);
  const people = [...new Set([...(ledger.claimPayers ?? []), BUDGET_TOGETHER])];
  const salaries = budgetSalaries(ledger.data, month);
  const shareOf = (id: string) => plan.shares.find((x) => x.group.id === id);
  const all = [...plan.outs, ...plan.incomes];
  const wide = all.filter(isWide);
  const rest = all.filter((v) => !isWide(v));
  return (
    <div className={styles.groups}>
      {plan.cutTotal > 0 ? <CutCard plan={plan} /> : null}
      {wide.map((g) => (
        <GroupCard key={g.group.id} ledger={ledger} month={month} view={g} people={people} salaries={salaries} share={shareOf(g.group.id)} />
      ))}
      {rest.length > 0 ? (
        <div className={styles.halves}>
          {rest.map((g) => (
            <GroupCard key={g.group.id} ledger={ledger} month={month} view={g} people={people} salaries={salaries} share={shareOf(g.group.id)} />
          ))}
        </div>
      ) : null}
      {adding ? (
        <Card className={styles.card}>
          <GroupForm ledger={ledger} salaries={salaries} onDone={() => setAdding(false)} />
        </Card>
      ) : (
        <div>
          <Button variant="outline" icon="plus" onClick={() => setAdding(true)}>
            묶음 추가
          </Button>
        </div>
      )}
    </div>
  );
}

/** 줄일 수 있다고 적은 항목을 모두 줄이면 얼마인지 (예산 금액은 바꾸지 않아요) */
function CutCard({ plan }: { plan: BudgetPlanView }) {
  return (
    <section className={cx(styles.stat, styles.cutCard)} aria-labelledby="plan-cut">
      <h2 id="plan-cut" className={styles.muted}>
        더 줄일 수 있는 돈
      </h2>
      <strong>한 달 {formatMan(plan.cutTotal)}</strong>
      <p className={styles.muted}>
        1년이면 {formatMan(plan.cutTotal * 12)}
        {plan.remainder && plan.left >= 0 ? (
          <>
            {' '}· 다 줄이면 {plan.remainder.name}로 가는 돈이{' '}
            <span className={styles.nowrap}>
              {formatMan(plan.left)} → <b>{formatMan(plan.left + plan.cutTotal)}</b>
            </span>
          </>
        ) : null}
      </p>
    </section>
  );
}

const isWide = (v: BudgetGroupView) => v.lines.some((l) => l.line.section === 'fixed') && v.lines.some((l) => l.line.section === 'spend');

function groupDayText(v: BudgetGroupView, salaries: Salary[]): string {
  const g = v.group;
  if (g.kind === 'in') {
    const days = [...new Set(v.lines.map((l) => l.line.payDay).filter((d): d is number => typeof d === 'number'))].sort((a, b) => a - b);
    return days.length > 0 ? `${days.map((d) => `${d}일`).join(' · ')} 들어와요` : '월급날을 적어 주세요';
  }
  if (g.remainder) return '월급마다 남는 돈';
  const salary = budgetGroupSalary(g, salaries);
  return salary?.day ? `${salary.who} 월급날 · ${salary.day}일` : `${g.day}일 이체`;
}

function GroupCard({
  ledger, month, view, people, salaries, share,
}: { ledger: ReadyLedger; month: YearMonth; view: BudgetGroupView; people: string[]; salaries: Salary[]; share?: BudgetShare }) {
  const { group } = view;
  const [editingGroup, setEditingGroup] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const titleId = `plan-group-${group.id}`;
  const hasBoth = isWide(view);
  const rows = budgetItemRows(view);
  // 이 묶음에 나오는 사람만 열로 (가계부 사람 순서, 함께는 마지막)
  const cols = [...new Set([...people, ...view.byWho.map((w) => w.who)])].filter((who) => view.byWho.some((w) => w.who === who));
  // 다음 달부터 들어가는 항목: 이달 합계에는 없지만, 추가했는데 안 보이면 헷갈리니 표 아래에 보여요
  const upcoming = month >= monthOf(ledger.today) ? upcomingLines(ledger.data, group.id, month) : [];
  const showSum = cols.length > 1;
  // 저축 묶음은 줄일 돈을 세지 않아요 (줄여도 저축끼리 옮기는 것이라서요)
  const saving = isSavingGroup(group);
  const showCut = group.kind === 'out' && !saving && rows.some((r) => r.cut > 0);
  const fixedWho = view.byWho.filter((w) => w.fixed > 0);
  const payerTotal = (who: string) =>
    transferDays(ledger.data, month).find((d) => d.salary?.who === who)?.total ?? 0;
  return (
    <Card as="section" className={styles.card} aria-labelledby={titleId}>
      {editingGroup ? (
        <GroupForm ledger={ledger} group={group} salaries={salaries} onDone={() => setEditingGroup(false)} />
      ) : (
        <div className={styles.groupHead}>
          <h2 id={titleId} className="card-title">
            {group.icon ? <span aria-hidden>{group.icon} </span> : null}
            {group.name}
          </h2>
          <span className={styles.pill}>{groupDayText(view, salaries)}</span>
          <strong className={styles.cardTotal}>{formatMan(group.remainder ? (share?.amount ?? 0) : view.total)}</strong>
          {share ? (
            <span className={styles.pct} data-kind={share.saving ? 'save' : 'spend'} title={share.saving ? '저축' : '지출'}>
              {pctText(share.pct)}
            </span>
          ) : null}
          <Button variant="ghost" aria-label={`${group.name} 묶음 고치기`} icon="dots" onClick={() => setEditingGroup(true)} />
        </div>
      )}
      {view.fixedTotal > 0 || (view.prevTotal !== null && view.prevTotal !== view.total) ? (
        <p className={styles.muted}>
          {[
            view.fixedTotal > 0
              ? `고정비 ${formatMan(view.fixedTotal)}${fixedWho.length > 1 ? ` (${fixedWho.map((w) => `${w.who} ${formatMan(w.fixed)}`).join(' · ')})` : ''}`
              : null,
            view.fixedTotal > 0 && group.kind === 'out' ? `쓸 수 있는 돈 ${formatMan(view.total - view.fixedTotal)}` : null,
            view.prevTotal !== null && view.prevTotal !== view.total ? `지난달 ${formatMan(view.prevTotal)}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      ) : null}

      {group.remainder ? (
        <p className={styles.muted}>
          항목을 적지 않아요. 월급마다 보낼 돈을 빼고 남는 돈이 여기로 가요
          {salaries.length > 0 ? ` (${salaries.map((s) => `${s.who} 월급 ${formatMan(Math.max(0, s.amount - payerTotal(s.who)))}`).join(' · ')})` : ''}.
        </p>
      ) : (
      <>
      <div className={styles.table} role="table" aria-label={`${group.name} 항목`} style={{ '--cols': cols.length } as CSSProperties} data-cut={showCut ? '' : undefined} data-sum={showSum ? '' : undefined}>
        {rows.length > 0 ? (
          <div className={cx(styles.tr, styles.th)} role="row">
            <span role="columnheader">항목</span>
            {cols.map((who) => (
              <span key={who} role="columnheader" className={styles.r}>
                <span className={styles.who} data-person={personTone(who, people)}>{who}</span>
              </span>
            ))}
            {showSum ? (
              <span role="columnheader" className={styles.r}>
                합계
              </span>
            ) : null}
            {showCut ? (
              <span role="columnheader" className={cx(styles.r, styles.cutCol)}>
                줄일 수 있는 돈
              </span>
            ) : null}
          </div>
        ) : null}
        {rows.map((row, i) => {
          const open = row.lines.find((l) => l.line.id === editing);
          const memo = row.lines
            .filter((l) => l.line.memo)
            .map((l) => (row.lines.length > 1 ? `${l.line.who}: ${l.line.memo}` : l.line.memo))
            .join(' · ');
          return (
            <Fragment key={row.key}>
              {hasBoth && row.section !== rows[i - 1]?.section ? (
                <SumRow
                  label={row.section === 'fixed' ? '고정비' : '쓸 돈'}
                  rows={rows.filter((x) => x.section === row.section)}
                  cols={cols}
                  showSum={showSum}
                  showCut={showCut}
                />
              ) : null}
              <div role="row" className={cx(styles.tr, styles.itemRow)} data-open={open ? '' : undefined}>
                <span role="cell" className={styles.name}>
                  <button type="button" className={styles.cellBtn} aria-label={`${row.name} 고치기`} onClick={() => setEditing(open ? null : row.lines[0]!.line.id)}>
                    {row.name}
                    {memo ? <small className={styles.sub}>{memo}</small> : null}
                  </button>
                </span>
                {cols.map((who) => {
                  const mine = row.lines.filter((l) => l.line.who === who);
                  return (
                    <span key={who} role="cell" className={styles.r}>
                      {mine.length === 0 ? <span className={styles.none}>-</span> : null}
                      {mine.map((l) => (
                        <LineCell key={l.line.id} item={l} month={month} income={group.kind === 'in'} saving={saving} onClick={() => setEditing(l.line.id)} />
                      ))}
                    </span>
                  );
                })}
                {showSum ? (
                  <span role="cell" className={styles.r}>
                    <strong>{formatMan(row.total)}</strong>
                  </span>
                ) : null}
                {showCut ? (
                  <span role="cell" className={cx(styles.r, styles.cutCol)}>
                    {row.cut > 0 ? (
                      <>
                        <strong className={styles.good}>−{formatMan(row.cut)}</strong>
                        <small className={styles.sub}>{formatMan(row.total - row.cut)}까지</small>
                      </>
                    ) : (
                      <span className={styles.none}>-</span>
                    )}
                  </span>
                ) : null}
              </div>
              {open ? (
                <div role="row" className={styles.editRow}>
                  <div role="cell">
                    {row.lines.length > 1 ? (
                      <div className={styles.pickLine}>
                        <Options label="누구 것을 고칠까요">
                          {row.lines.map((l) => (
                            <Chip key={l.line.id} selected={l.line.id === editing} onClick={() => setEditing(l.line.id)}>
                              {l.line.who} {formatMan(l.amount)}
                            </Chip>
                          ))}
                        </Options>
                      </div>
                    ) : null}
                    <LineForm key={open.line.id} ledger={ledger} month={month} group={group} people={people} salaries={salaries} line={open.line} amount={open.amount} onDone={() => setEditing(null)} />
                  </div>
                </div>
              ) : null}
            </Fragment>
          );
        })}
        {rows.length > 1 ? <SumRow label="합계" total rows={rows} cols={cols} showSum={showSum} showCut={showCut} /> : null}
        {view.lines.length === 0 && upcoming.length === 0 && editing !== 'new' ? <p className={styles.muted}>아직 항목이 없어요.</p> : null}
        {editing === 'new' ? (
          <div role="row" className={styles.editRow}>
            <div role="cell">
              <LineForm ledger={ledger} month={month} group={group} people={people} salaries={salaries} onDone={() => setEditing(null)} />
            </div>
          </div>
        ) : null}
      </div>
      {upcoming.length > 0 ? (
        <section className={styles.upcoming} aria-label={`${group.name} 다음에 들어갈 항목`}>
          <h3>다음에 들어갈 항목 · {formatMonthKo(month, Number(ledger.today.slice(0, 4)))} 합계에는 없어요</h3>
          {upcoming.map((line) =>
            editing === line.id ? (
              <div key={line.id} className={styles.editRow}>
                <LineForm ledger={ledger} month={line.startMonth} group={group} people={people} salaries={salaries} line={line} amount={lineAmount(line, line.startMonth)} onDone={() => setEditing(null)} />
              </div>
            ) : (
              <UpcomingRow key={line.id} ledger={ledger} month={month} line={line} people={people} onEdit={() => setEditing(line.id)} />
            ),
          )}
        </section>
      ) : null}
      {editing !== 'new' ? (
        <div>
          <Button variant="ghost" icon="plus" onClick={() => setEditing('new')}>
            항목 추가
          </Button>
        </div>
      ) : null}
      </>
      )}
    </Card>
  );
}

/** 다음 달부터 들어가는 항목 한 줄. [이번 달부터]를 누르면 보고 있는 달로 당겨요 */
function UpcomingRow({ ledger, month, line, people, onEdit }: { ledger: ReadyLedger; month: YearMonth; line: BudgetLine; people: string[]; onEdit: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const baseYear = Number(ledger.today.slice(0, 4));
  const amount = lineAmount(line, line.startMonth);
  async function pull() {
    setBusy(true);
    try {
      await ledger.saveBudgetLine({
        id: line.id, groupId: line.groupId, section: line.section, name: line.name, who: line.who, due: line.due, payDay: line.payDay, memo: line.memo,
        amount: line.amount, startMonth: month, moveStart: true,
      });
      toast.success(`${line.name} ${formatMonthKo(month, baseYear)}부터 넣었어요`);
    } catch (err) {
      toast.error(errText(err, '저장하지 못했어요'));
      setBusy(false);
    }
  }
  return (
    <div className={styles.upcomingRow}>
      <button type="button" className={styles.cellBtn} aria-label={`${line.name} ${line.who} ${formatMan(amount)} 고치기`} onClick={onEdit}>
        <span>
          {line.name}
          <span className={styles.who} data-person={personTone(line.who, people)}>{line.who}</span>
        </span>
        <small className={styles.sub}>
          {formatMonthKo(line.startMonth, baseYear)}부터 {formatMan(amount)}
        </small>
      </button>
      <Button variant="secondary" loading={busy} onClick={() => void pull()} aria-label={`${line.name} ${formatMonthKo(month, baseYear)}부터 넣기`}>
        {formatMonthKo(month, baseYear)}부터 넣기
      </Button>
    </div>
  );
}

/** 합계 줄: 고정비 · 쓸 돈 소계(회색 줄)와 맨 아래 전체 합계. 사람마다 얼마인지 같은 열에 보여요 */
function SumRow({ label, rows, cols, showSum, showCut, total }: { label: string; rows: BudgetItemRow[]; cols: string[]; showSum: boolean; showCut: boolean; total?: boolean }) {
  const add = (ns: number[]) => ns.reduce((a, n) => a + n, 0);
  const all = add(rows.map((r) => r.total));
  const cut = add(rows.map((r) => r.cut));
  return (
    <div className={cx(styles.tr, total ? styles.totalRow : styles.grp)} role="row" aria-label={`${label} ${formatMan(all)}`}>
      <span role="cell">{label}</span>
      {cols.map((who) => {
        const n = add(rows.flatMap((r) => r.lines.filter((l) => l.line.who === who).map((l) => l.amount)));
        return (
          <span key={who} role="cell" className={styles.r}>
            {n > 0 ? formatMan(n) : <span className={styles.none}>-</span>}
          </span>
        );
      })}
      {showSum ? (
        <span role="cell" className={styles.r}>
          <strong>{formatMan(all)}</strong>
        </span>
      ) : null}
      {showCut ? (
        <span role="cell" className={cx(styles.r, styles.cutCol)}>
          {cut > 0 ? <strong className={styles.good}>−{formatMan(cut)}</strong> : <span className={styles.none}>-</span>}
        </span>
      ) : null}
    </div>
  );
}

/** 표 한 칸: 그 사람 금액 · 나가는 날 · 더 줄일 수 있는 돈. 누르면 고쳐요 */
function LineCell({
  item: { line, amount, prev }, month, income, saving, onClick,
}: { item: BudgetGroupView['lines'][number]; month: YearMonth; income: boolean; saving: boolean; onClick: () => void }) {
  const day = income ? (typeof line.payDay === 'number' ? `${line.payDay}일` : '날짜 없음') : line.due;
  const cut = income || saving ? 0 : lineCut(line, amount);
  return (
    <button type="button" className={styles.cellBtn} aria-label={`${line.name} ${line.who} ${formatMan(amount)} 고치기`} onClick={onClick}>
      <span>{formatMan(amount)}</span>
      {day ? <small className={styles.sub}>{day}</small> : null}
      {line.monthAmounts[month] !== undefined ? <small className={styles.only}>이번 달만</small> : null}
      {prev !== null && prev !== amount ? <small className={styles.prev}>지난달 {formatMan(prev)}</small> : null}
      {cut > 0 ? <small className={styles.cut}>−{formatMan(cut)}</small> : null}
    </button>
  );
}

function LineForm({
  ledger, month, group, people, salaries, line, amount: startAmount, onDone,
}: {
  ledger: ReadyLedger;
  month: YearMonth;
  group: BudgetGroup;
  people: string[];
  salaries: Salary[];
  line?: BudgetLine;
  amount?: number;
  onDone: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(line?.name ?? '');
  const [who, setWho] = useState(line?.who ?? BUDGET_TOGETHER);
  const [section, setSection] = useState<BudgetLine['section']>(line?.section ?? 'spend');
  const [due, setDue] = useState(line?.due ?? '');
  const [payDay, setPayDay] = useState(typeof line?.payDay === 'number' ? String(line.payDay) : '');
  const [memo, setMemo] = useState(line?.memo ?? '');
  const [amount, setAmount] = useState<number | null>(startAmount ?? null);
  const canCut = group.kind === 'out' && !isSavingGroup(group);
  const [cuttable, setCuttable] = useState(typeof line?.cutTo === 'number');
  const [cutTo, setCutTo] = useState<number | null>(line?.cutTo ?? null);
  const cutGap = amount !== null && cutTo !== null ? amount - cutTo : 0;
  // 만원 단위로 잘못 적기 쉬워요 (20 → 20원)
  const tiny = amount !== null && amount > 0 && amount < 1000;
  const [mode, setMode] = useState<'month' | 'monthly'>('monthly');
  // 새 항목: 묶음 이체일(월급날) 전이면 이번 달, 지났으면 다음 달 이체부터 (그 자리에서 바꿀 수 있어요)
  const payday = group.kind === 'in' ? 1 : budgetGroupDay(group, salaries);
  const [start, setStart] = useState<YearMonth>(() => (group.kind === 'in' ? month : firstBudgetMonth(ledger.today, month, payday)));
  const baseYear = Number(ledger.today.slice(0, 4));
  const [busy, setBusy] = useState(false);
  const amountChanged = !!line && amount !== null && amount !== startAmount;
  const whoOptions = people.includes(who) ? people : [...people, who];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return toast.error('항목 이름을 입력해 주세요');
    if (amount === null) return toast.error('금액을 입력해 주세요');
    if (canCut && cuttable && cutTo === null) return toast.error('얼마까지 줄일 수 있는지 입력해 주세요');
    // 이미 적어 둔 값은 예산을 그만큼 줄인 뒤에도 그대로 둬요
    if (canCut && cuttable && cutTo !== line?.cutTo && cutGap <= 0) return toast.error('지금 금액보다 적게 입력해 주세요');
    setBusy(true);
    try {
      await ledger.saveBudgetLine({
        id: line?.id, groupId: group.id, section, name, who, due: group.kind === 'in' ? '' : due, payDay: group.kind === 'in' && payDay ? Number(payDay) : null,
        memo, amount, startMonth: line ? month : start, ...(canCut ? { cutTo: cuttable ? cutTo : null } : {}),
      });
      if (line && amountChanged) await ledger.setBudgetLineAmount(line.id, amount, month, mode);
      toast.success(
        line
          ? `${name.trim()} 고쳤어요`
          : start === month
            ? `${name.trim()} 추가했어요`
            : `${name.trim()} 추가했어요 · ${formatMonthKo(start, baseYear)} ${payday}일 이체부터 들어가요`,
      );
      onDone();
    } catch (err) {
      toast.error(errText(err, '저장하지 못했어요'));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!line) return;
    setBusy(true);
    try {
      await ledger.deleteBudgetLine(line.id, month);
      toast.success(`${line.name} 지웠어요 (지난 달 기록은 그대로)`, {
        action: undoAction(toast, () => ledger.restoreBudgetLine(line), `${line.name} 되돌렸어요`),
      });
      onDone();
    } catch (err) {
      toast.error(errText(err, '지우지 못했어요'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={(e) => void submit(e)} aria-label={line ? `${line.name} 고치기` : `${group.name}에 항목 추가`}>
      <h3 className={styles.formTitle}>{line ? `${line.name} 고치기` : '새 항목'}</h3>
      <div className={styles.formGrid}>
        <Field label="항목">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="예: 통신비" autoFocus />
        </Field>
        <Field label="금액">
          <MoneyInput value={amount} onChange={setAmount} />
        </Field>
        {group.kind === 'in' ? (
          <Field label="들어오는 날 (월급날)" hint="이 날에 이 월급에서 보낼 돈이 모여요">
            <Select value={payDay} onChange={setPayDay} options={PAY_DAY_OPTIONS} />
          </Field>
        ) : (
          <Field label="나가는 날" optional>
            <Select value={due} onChange={setDue} options={dueOptions(due)} />
          </Field>
        )}
        <Field label="메모" optional>
          <TextInput value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={60} />
        </Field>
      </div>
      {tiny ? (
        <p className={styles.tiny}>
          지금은 {amount}원이에요. {amount}만원인가요?
          <Button type="button" variant="secondary" onClick={() => setAmount(amount! * 10_000)}>
            {amount}만원으로 바꾸기
          </Button>
        </p>
      ) : null}
      <div className={styles.opts}>
      <Options label="누구 몫">
        {whoOptions.map((p) => (
          <Chip key={p} selected={who === p} onClick={() => setWho(p)}>
            {p}
          </Chip>
        ))}
      </Options>
      {group.kind === 'out' ? (
        <Options label="구분">
          <Chip selected={section === 'fixed'} onClick={() => setSection('fixed')}>
            고정비
          </Chip>
          <Chip selected={section === 'spend'} onClick={() => setSection('spend')}>
            쓸 돈
          </Chip>
        </Options>
      ) : null}
      {canCut ? (
        <Options label="줄일 수 있어요?">
          <Chip selected={!cuttable} onClick={() => setCuttable(false)}>
            꼭 나가요
          </Chip>
          <Chip selected={cuttable} onClick={() => setCuttable(true)}>
            줄일 수 있어요
          </Chip>
        </Options>
      ) : null}
      </div>
      {canCut && cuttable ? (
        <div className={styles.formGrid}>
          <Field label="얼마까지 줄일 수 있어요?" hint={cutGap > 0 ? `한 달 ${formatMan(cutGap)} · 1년 ${formatMan(cutGap * 12)} 줄어요` : '지금 금액보다 적게 적어요'}>
            <MoneyInput value={cutTo} onChange={setCutTo} />
          </Field>
        </div>
      ) : null}
      {!line && group.kind === 'out' ? (
        <div className={styles.opt}>
        <span className={styles.optLabel} aria-hidden>언제부터 넣을까요</span>
        <SegmentedControl<YearMonth>
          ariaLabel="언제 이체부터"
          value={start}
          onChange={setStart}
          options={[
            { value: month, label: `${formatMonthKo(month, baseYear)} ${payday}일 이체부터` },
            { value: addMonths(month, 1), label: `${formatMonthKo(addMonths(month, 1), baseYear)} ${payday}일 이체부터` },
          ]}
        />
        </div>
      ) : null}
      {amountChanged ? (
        <div className={styles.opt}>
        <span className={styles.optLabel} aria-hidden>바꾼 금액은 언제까지 쓸까요</span>
        <SegmentedControl<'month' | 'monthly'>
          ariaLabel="바꾼 금액을 언제까지"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'month', label: '이번 달만' },
            { value: 'monthly', label: '이 달부터 매달' },
          ]}
        />
        </div>
      ) : null}
      <div className={styles.formActions}>
        <Button type="submit" icon="check" loading={busy}>
          저장
        </Button>
        <Button type="button" variant="ghost" onClick={onDone} disabled={busy}>
          취소
        </Button>
        {line ? (
          <Button type="button" variant="ghost" className={styles.del} onClick={() => void remove()} disabled={busy}>
            지우기
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function GroupForm({ ledger, group, salaries, onDone }: { ledger: ReadyLedger; group?: BudgetGroup; salaries: Salary[]; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(group?.name ?? '');
  const [icon, setIcon] = useState(group?.icon ?? '');
  const [day, setDay] = useState(String(group?.day ?? 25));
  const [kind, setKind] = useState<BudgetGroup['kind']>(group?.kind ?? 'out');
  const [payer, setPayer] = useState<string>(group?.payer ?? '');
  const [remainder, setRemainder] = useState(group?.remainder ?? false);
  const [saving, setSaving] = useState(group ? isSavingGroup(group) : false);
  const payerOptions = payer && !salaries.some((s) => s.who === payer) ? [...salaries.map((s) => s.who), payer] : salaries.map((s) => s.who);
  const [busy, setBusy] = useState(false);

  async function save(deleted = false) {
    setBusy(true);
    try {
      await ledger.saveBudgetGroup({ id: group?.id, order: group?.order, name, icon, kind, day: Number(day) || 1, payer: payer || null, remainder, saving, deleted });
      if (deleted && group) {
        toast.success(`${group.name} 묶음을 지웠어요 (안의 항목도 안 보여요)`, {
          action: undoAction(toast, () => ledger.saveBudgetGroup({ ...group, deleted: false }), `${group.name} 묶음을 되돌렸어요`),
        });
      } else toast.success(group ? '묶음을 고쳤어요' : '묶음을 추가했어요');
      onDone();
    } catch (err) {
      toast.error(errText(err, '저장하지 못했어요'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={styles.form}
      aria-label={group ? `${group.name} 묶음 고치기` : '묶음 추가'}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className={styles.formGrid}>
        <Field label="묶음 이름">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="예: 생활비" autoFocus />
        </Field>
        <Field label="아이콘" optional hint="이모지 하나">
          <TextInput value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={4} />
        </Field>
        {kind === 'out' && !remainder && !payer ? (
          <Field label="이체일">
            <Select value={day} onChange={setDay} options={DAYS.map((d) => ({ value: String(d), label: `매달 ${d}일` }))} />
          </Field>
        ) : null}
      </div>
      {kind === 'out' ? (
        <Options label="지출 · 저축">
          <Chip selected={!saving} onClick={() => setSaving(false)}>
            지출
          </Chip>
          <Chip selected={saving} onClick={() => setSaving(true)}>
            저축
          </Chip>
        </Options>
      ) : null}
      {kind === 'out' ? (
        <Options label="남는 돈">
          <Chip selected={!remainder} onClick={() => setRemainder(false)}>
            항목대로 보내요
          </Chip>
          <Chip selected={remainder} onClick={() => setRemainder(true)}>
            월급마다 남는 돈을 받아요
          </Chip>
        </Options>
      ) : null}
      {kind === 'out' && !remainder ? (
        <Options label="어느 월급에서 보내요">
          {payerOptions.map((w) => {
            const d = salaries.find((s) => s.who === w)?.day;
            return (
              <Chip key={w} selected={payer === w} onClick={() => setPayer(w)}>
                {w} 월급{d ? ` (${d}일)` : ''}
              </Chip>
            );
          })}
          <Chip selected={!payer} onClick={() => setPayer('')}>
            날짜로 정하기
          </Chip>
        </Options>
      ) : null}
      <SegmentedControl<BudgetGroup['kind']>
        ariaLabel="묶음 종류"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'out', label: '보내는 돈' },
          { value: 'in', label: '들어오는 돈' },
        ]}
      />
      <div className={styles.formActions}>
        <Button type="submit" icon="check" loading={busy}>
          저장
        </Button>
        <Button type="button" variant="ghost" onClick={onDone} disabled={busy}>
          취소
        </Button>
        {group ? (
          <Button type="button" variant="ghost" className={styles.del} onClick={() => void save(true)} disabled={busy}>
            묶음 지우기
          </Button>
        ) : null}
      </div>
    </form>
  );
}
