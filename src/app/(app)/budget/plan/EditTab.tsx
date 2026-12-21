'use client';

import { useState, type FormEvent } from 'react';
import { BUDGET_TOGETHER, formatMan } from '@/domain';
import type { BudgetGroupView, BudgetPlanView } from '@/domain';
import type { BudgetGroup, BudgetLine, YearMonth } from '@/domain/types';
import { Button, Card, Chip, ChipGroup, Field, MoneyInput, SegmentedControl, TextInput, cx, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';
import styles from './plan.module.css';

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** [예산 정하기]: 노션처럼 묶음마다 항목을 쭉. 줄을 누르면 그 자리에서 고쳐요 */
export function EditTab({ ledger, month, plan }: { ledger: ReadyLedger; month: YearMonth; plan: BudgetPlanView }) {
  const [adding, setAdding] = useState(false);
  const people = [...new Set([...(ledger.claimPayers ?? []), BUDGET_TOGETHER])];
  const all = [...plan.outs, ...plan.incomes];
  const wide = all.filter(isWide);
  const rest = all.filter((v) => !isWide(v));
  return (
    <div className={styles.groups}>
      {wide.map((g) => (
        <GroupCard key={g.group.id} ledger={ledger} month={month} view={g} people={people} />
      ))}
      {rest.length > 0 ? (
        <div className={styles.halves}>
          {rest.map((g) => (
            <GroupCard key={g.group.id} ledger={ledger} month={month} view={g} people={people} />
          ))}
        </div>
      ) : null}
      {adding ? (
        <Card className={styles.card}>
          <GroupForm ledger={ledger} onDone={() => setAdding(false)} />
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

function groupDayText(g: BudgetGroup): string {
  return g.kind === 'in' ? `${g.day}일 들어와요` : `${g.day}일 이체`;
}

function GroupCard({ ledger, month, view, people }: { ledger: ReadyLedger; month: YearMonth; view: BudgetGroupView; people: string[] }) {
  const { group } = view;
  const [editingGroup, setEditingGroup] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const titleId = `plan-group-${group.id}`;
  const hasBoth = isWide(view);
  const fixedWho = view.byWho.filter((w) => w.fixed > 0);
  return (
    <Card as="section" className={styles.card} aria-labelledby={titleId}>
      {editingGroup ? (
        <GroupForm ledger={ledger} group={group} onDone={() => setEditingGroup(false)} />
      ) : (
        <div className={styles.groupHead}>
          <h2 id={titleId} className="card-title">
            {group.icon ? <span aria-hidden>{group.icon} </span> : null}
            {group.name}
          </h2>
          <span className={styles.pill}>{groupDayText(group)}</span>
          <strong className={styles.cardTotal}>{formatMan(view.total)}</strong>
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
                  <LineForm ledger={ledger} month={month} group={group} people={people} line={line} amount={amount} onDone={() => setEditing(null)} />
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
                  <span className={styles.who}>{line.who}</span>
                </span>
                <span role="cell" className={styles.muted}>
                  {line.due}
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
              <LineForm ledger={ledger} month={month} group={group} people={people} onDone={() => setEditing(null)} />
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
    </Card>
  );
}

function LineForm({
  ledger, month, group, people, line, amount: startAmount, onDone,
}: {
  ledger: ReadyLedger;
  month: YearMonth;
  group: BudgetGroup;
  people: string[];
  line?: BudgetLine;
  amount?: number;
  onDone: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(line?.name ?? '');
  const [who, setWho] = useState(line?.who ?? BUDGET_TOGETHER);
  const [section, setSection] = useState<BudgetLine['section']>(line?.section ?? 'spend');
  const [due, setDue] = useState(line?.due ?? (group.kind === 'out' ? '' : `${group.day}일`));
  const [memo, setMemo] = useState(line?.memo ?? '');
  const [amount, setAmount] = useState<number | null>(startAmount ?? null);
  const [mode, setMode] = useState<'month' | 'monthly'>('monthly');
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
      await ledger.saveBudgetLine({ id: line?.id, groupId: group.id, section, name, who, due, memo, amount, startMonth: month });
      if (line && amountChanged) await ledger.setBudgetLineAmount(line.id, amount, month, mode);
      toast.success(line ? `${name.trim()} 고쳤어요` : `${name.trim()} 추가했어요`);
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
        <Field label={group.kind === 'in' ? '들어오는 날' : '나가는 날'} optional>
          <TextInput value={due} onChange={(e) => setDue(e.target.value)} maxLength={20} placeholder="예: 25일, 말일" />
        </Field>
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
            <Button type="button" variant="ghost" className={styles.danger} onClick={() => void remove()} disabled={busy}>
              정말 지우기
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setConfirmDelete(true)} disabled={busy}>
              지우기
            </Button>
          )
        ) : null}
      </div>
    </form>
  );
}

function GroupForm({ ledger, group, onDone }: { ledger: ReadyLedger; group?: BudgetGroup; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(group?.name ?? '');
  const [icon, setIcon] = useState(group?.icon ?? '');
  const [day, setDay] = useState(String(group?.day ?? 25));
  const [kind, setKind] = useState<BudgetGroup['kind']>(group?.kind ?? 'out');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function save(deleted = false) {
    setBusy(true);
    try {
      await ledger.saveBudgetGroup({ id: group?.id, order: group?.order, name, icon, kind, day: Number(day) || 1, deleted });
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
        <Field label={kind === 'in' ? '들어오는 날 (매달)' : '이체일 (매달)'}>
          <TextInput value={day} onChange={(e) => setDay(e.target.value.replace(/\D/g, ''))} inputMode="numeric" maxLength={2} />
        </Field>
      </div>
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
            <Button type="button" variant="ghost" className={styles.danger} onClick={() => void save(true)} disabled={busy}>
              정말 지우기 (항목도 안 보여요)
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setConfirmDelete(true)} disabled={busy}>
              묶음 지우기
            </Button>
          )
        ) : null}
      </div>
    </form>
  );
}
