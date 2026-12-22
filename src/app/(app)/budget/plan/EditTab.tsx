'use client';

import { useState, type FormEvent } from 'react';
import { BUDGET_TOGETHER, addMonths, isSavingGroup, budgetGroupDay, budgetGroupSalary, budgetSalaries, firstBudgetMonth, formatMan, formatMonthKo, transferDays } from '@/domain';
import type { BudgetGroupView, BudgetPlanView, BudgetShare, Salary } from '@/domain';
import type { BudgetGroup, BudgetLine, YearMonth } from '@/domain/types';
import { Button, Card, Chip, ChipGroup, Field, MoneyInput, SegmentedControl, Select, TextInput, cx, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';
import { personTone } from '../../_components/personTone';
import { pctText } from './labels';
import styles from './plan.module.css';

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);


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
      <div className={styles.table} role="table" aria-label={`${group.name} 항목`}>
        <div className={cx(styles.tr, styles.th)} role="row">
          <span role="columnheader">항목</span>
          <span role="columnheader">누구</span>
          <span role="columnheader">{group.kind === 'in' ? '들어오는 날' : '나가는 날'}</span>
          <span role="columnheader">메모</span>
          <span role="columnheader" className={styles.r}>
            금액
          </span>
        </div>
        {view.lines.map(({ line, amount, prev }, i) => {
          const sectionRow =
            hasBoth && line.section !== view.lines[i - 1]?.line.section ? (
              <div className={styles.grp} role="row" key={`s-${line.section}`}>
                <span role="cell">{line.section === 'fixed' ? '고정비' : '쓸 돈'}</span>
              </div>
            ) : null;
          return [
            sectionRow,
            editing === line.id ? (
              <div key={line.id} role="row" className={styles.editRow}>
                <div role="cell">
                  <LineForm ledger={ledger} month={month} group={group} people={people} salaries={salaries} line={line} amount={amount} onDone={() => setEditing(null)} />
                </div>
              </div>
            ) : (
              <button
                key={line.id}
                type="button"
                role="row"
                className={cx(styles.tr, styles.rowBtn)}
                aria-label={`${line.name} ${line.who} ${formatMan(amount)} 고치기`}
                onClick={() => setEditing(line.id)}
              >
                <span role="cell" className={styles.name}>
                  {line.name}
                </span>
                <span role="cell">
                  <span className={styles.who} data-person={personTone(line.who, people)}>{line.who}</span>
                </span>
                <span role="cell" className={styles.muted}>
                  {group.kind === 'in' ? (typeof line.payDay === 'number' ? `${line.payDay}일` : '날짜 없음') : line.due}
                </span>
                <span role="cell" className={styles.muted}>
                  {line.memo}
                  {line.monthAmounts[month] !== undefined ? <em className={styles.only}> 이번 달만</em> : null}
                </span>
                <span role="cell" className={styles.r}>
                  <strong>{formatMan(amount)}</strong>
                  {prev !== null && prev !== amount ? <small className={styles.prev}>지난달 {formatMan(prev)}</small> : null}
                </span>
              </button>
            ),
          ];
        })}
        {view.lines.length === 0 && editing !== 'new' ? <p className={styles.muted}>아직 항목이 없어요.</p> : null}
        {editing === 'new' ? (
          <div role="row" className={styles.editRow}>
            <div role="cell">
              <LineForm ledger={ledger} month={month} group={group} people={people} salaries={salaries} onDone={() => setEditing(null)} />
            </div>
          </div>
        ) : null}
      </div>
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
  const [mode, setMode] = useState<'month' | 'monthly'>('monthly');
  // 새 항목: 묶음 이체일(월급날) 전이면 이번 달, 지났으면 다음 달 이체부터 (그 자리에서 바꿀 수 있어요)
  const payday = group.kind === 'in' ? 1 : budgetGroupDay(group, salaries);
  const [start, setStart] = useState<YearMonth>(() => (group.kind === 'in' ? month : firstBudgetMonth(ledger.today, month, payday)));
  const baseYear = Number(ledger.today.slice(0, 4));
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const amountChanged = !!line && amount !== null && amount !== startAmount;
  const whoOptions = people.includes(who) ? people : [...people, who];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return toast.error('항목 이름을 입력해 주세요');
    if (amount === null) return toast.error('금액을 입력해 주세요');
    setBusy(true);
    try {
      await ledger.saveBudgetLine({
        id: line?.id, groupId: group.id, section, name, who, due: group.kind === 'in' ? '' : due, payDay: group.kind === 'in' && payDay ? Number(payDay) : null,
        memo, amount, startMonth: line ? month : start,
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
      toast.success(`${line.name} 지웠어요 (지난 달 기록은 그대로)`);
      onDone();
    } catch (err) {
      toast.error(errText(err, '지우지 못했어요'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={(e) => void submit(e)} aria-label={line ? `${line.name} 고치기` : `${group.name}에 항목 추가`}>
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
      <ChipGroup label="누구 몫">
        {whoOptions.map((p) => (
          <Chip key={p} selected={who === p} onClick={() => setWho(p)}>
            {p}
          </Chip>
        ))}
      </ChipGroup>
      {group.kind === 'out' ? (
        <ChipGroup label="구분">
          <Chip selected={section === 'fixed'} onClick={() => setSection('fixed')}>
            고정비
          </Chip>
          <Chip selected={section === 'spend'} onClick={() => setSection('spend')}>
            쓸 돈
          </Chip>
        </ChipGroup>
      ) : null}
      {!line && group.kind === 'out' ? (
        <SegmentedControl<YearMonth>
          ariaLabel="언제 이체부터"
          value={start}
          onChange={setStart}
          options={[
            { value: month, label: `${formatMonthKo(month, baseYear)} ${payday}일 이체부터` },
            { value: addMonths(month, 1), label: `${formatMonthKo(addMonths(month, 1), baseYear)} ${payday}일 이체부터` },
          ]}
        />
      ) : null}
      {amountChanged ? (
        <SegmentedControl<'month' | 'monthly'>
          ariaLabel="바꾼 금액을 언제까지"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'month', label: '이번 달만' },
            { value: 'monthly', label: '이 달부터 매달' },
          ]}
        />
      ) : null}
      <div className={styles.formActions}>
        <Button type="submit" icon="check" loading={busy}>
          저장
        </Button>
        <Button type="button" variant="ghost" onClick={onDone} disabled={busy}>
          취소
        </Button>
        {line ? (
          confirmDelete ? (
            <Button type="button" variant="ghost" className={styles.del} onClick={() => void remove()} disabled={busy}>
              정말 지우기
            </Button>
          ) : (
            <Button type="button" variant="ghost" className={styles.del} onClick={() => setConfirmDelete(true)} disabled={busy}>
              지우기
            </Button>
          )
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
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function save(deleted = false) {
    setBusy(true);
    try {
      await ledger.saveBudgetGroup({ id: group?.id, order: group?.order, name, icon, kind, day: Number(day) || 1, payer: payer || null, remainder, saving, deleted });
      toast.success(deleted ? `${group?.name ?? '묶음'} 지웠어요` : group ? '묶음을 고쳤어요' : '묶음을 추가했어요');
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
        <ChipGroup label="지출 · 저축">
          <Chip selected={!saving} onClick={() => setSaving(false)}>
            지출
          </Chip>
          <Chip selected={saving} onClick={() => setSaving(true)}>
            저축
          </Chip>
        </ChipGroup>
      ) : null}
      {kind === 'out' ? (
        <ChipGroup label="남는 돈">
          <Chip selected={!remainder} onClick={() => setRemainder(false)}>
            항목대로 보내요
          </Chip>
          <Chip selected={remainder} onClick={() => setRemainder(true)}>
            월급마다 남는 돈을 받아요
          </Chip>
        </ChipGroup>
      ) : null}
      {kind === 'out' && !remainder ? (
        <ChipGroup label="어느 월급에서 보내요">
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
        </ChipGroup>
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
          confirmDelete ? (
            <Button type="button" variant="ghost" className={styles.del} onClick={() => void save(true)} disabled={busy}>
              정말 지우기 (항목도 안 보여요)
            </Button>
          ) : (
            <Button type="button" variant="ghost" className={styles.del} onClick={() => setConfirmDelete(true)} disabled={busy}>
              묶음 지우기
            </Button>
          )
        ) : null}
      </div>
    </form>
  );
}
