'use client';

import { useId, useState } from 'react';
import { BUDGET_TOGETHER, budgetGroupView, budgetMonthPlan, budgetSalaries, formatMan, monthOf } from '@/domain';
import type { TransferDay, TransferRow } from '@/domain';
import type { YearMonth } from '@/domain/types';
import { Button, Card, EmptyState, Field, Icon, ProgressBar, Select, TextInput, cx, useToast } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';
import { personTone } from './labels';
import styles from './plan.module.css';

/** [이체하기]: 월급날마다 그 월급에서 보낼 돈, 남는 돈은 저수지로. 금액은 [예산 정하기]의 항목 합이고, 여기서는 보냈는지만 체크해요 */
export function SendTab({ ledger, month, days, onEdit }: { ledger: ReadyLedger; month: YearMonth; days: TransferDay[]; onEdit: () => void }) {
  if (days.length === 0) {
    return (
      <EmptyState
        icon="wallet"
        title="보낼 돈이 아직 없어요"
        description="[예산 정하기]에서 묶음마다 항목과 금액을 적으면 이체일별로 모여요."
        action={<Button onClick={onEdit}>예산 정하기</Button>}
      />
    );
  }
  return (
    <>
    <PayDaysCard ledger={ledger} month={month} />
    <div className={styles.days}>
      {days.map((d) => (
        <DayCard key={d.key} ledger={ledger} month={month} day={d} />
      ))}
    </div>
    </>
  );
}

const PAY_DAYS = [{ value: '', label: '골라 주세요' }, ...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `매달 ${i + 1}일` }))];

/**
 * 월급날을 아직 안 적은 월급이 있으면 맨 위에서 바로 골라요. 월급날을 고르면 같은 날 이체하는 묶음이
 * 그 월급에 묶이고, 월급에서 보낼 돈을 빼고 남는 돈이 저수지로 가요
 */
function PayDaysCard({ ledger, month }: { ledger: ReadyLedger; month: YearMonth }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const missing = budgetSalaries(ledger.data, month).filter((s) => s.day === null);
  if (missing.length === 0) return null;
  const incomeLines = budgetMonthPlan(ledger.data, month).incomes.flatMap((g) => g.lines.map((l) => l.line));

  async function pick(who: string, value: string) {
    const line = incomeLines.find((l) => l.who === who);
    if (!line || !value) return;
    setBusy(true);
    try {
      await ledger.saveBudgetLine({
        id: line.id, groupId: line.groupId, section: line.section, name: line.name, who: line.who, due: line.due,
        payDay: Number(value), memo: line.memo, amount: line.amount, startMonth: line.startMonth,
      });
      toast.success(`${who} 월급날을 매달 ${value}일로 정했어요`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '저장하지 못했어요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card as="section" className={styles.card} aria-label="월급날 정하기">
      <h2 className="card-title">월급날을 골라 주세요</h2>
      <p className={styles.muted}>
        월급날을 고르면 그날 이체하는 묶음이 그 월급에서 나가고, 남는 돈은 저수지로 보내는 줄이 생겨요.
      </p>
      <div className={styles.payDays}>
        {missing.map((s) => (
          <Field key={s.who} label={`${s.who} 월급 (${formatMan(s.amount)})`}>
            <Select value="" disabled={busy} onChange={(v) => void pick(s.who, v)} options={PAY_DAYS} />
          </Field>
        ))}
      </div>
    </Card>
  );
}

function rowLabel(r: TransferRow): string {
  return r.who ? `${r.group.name} ${r.who}` : r.group.name;
}

function DayCard({ ledger, month, day }: { ledger: ReadyLedger; month: YearMonth; day: TransferDay }) {
  const today = ledger.today;
  const isThisMonth = monthOf(today) === month;
  const todayDay = Number(today.slice(8, 10));
  const left = isThisMonth && day.day !== null ? day.day - todayDay : null;
  const when = left === null ? '' : left > 0 ? ` · ${left}일 남았어요` : left === 0 ? ' · 오늘 보내요' : '';
  const titleId = useId();
  const title = day.day === null ? '월급날 미정' : day.salary ? `${day.day}일` : `${day.day}일 이체`;
  const salary = day.salary;
  return (
    <Card as="section" className={styles.card} aria-labelledby={titleId}>
      <div className={styles.cardHead}>
        <h2 id={titleId} className="card-title">
          {title}
          {salary ? <span className={styles.payOf}> {salary.who} 월급날</span> : null}
        </h2>
        {salary ? null : <strong className={styles.cardTotal}>{formatMan(day.total)}</strong>}
      </div>
      {salary ? (
        <div className={styles.payBox}>
          <span>
            <span aria-hidden>💵 </span>
            {salary.who} 월급 들어와요
          </span>
          <strong>{salary.amount > 0 ? formatMan(salary.amount) : '금액 미정'}</strong>
        </div>
      ) : null}
      <ProgressBar
        value={day.sentCount}
        max={day.count}
        track="subtle"
        label={`${title} 보낸 정도`}
        valueText={`${day.count}개 중 ${day.sentCount}개 보냈어요`}
      />
      <p className={styles.muted}>
        {day.count}개 중 {day.sentCount}개 보냈어요{when}
      </p>
      <ul className={styles.sendList}>
        {day.rows.map((r) => (
          <li key={`${r.groupId}:${r.who ?? ''}`}>
            <SendRow ledger={ledger} month={month} row={r} />
          </li>
        ))}
      </ul>
      {salary && salary.amount > 0 ? (
        <p className={styles.minus}>
          {formatMan(salary.amount)} − 보낼 돈 {formatMan(day.total)} = {day.over > 0 ? `${formatMan(day.over)} 모자라요 (월급보다 많이 정했어요)` : ''}
        </p>
      ) : null}
      {day.remainder ? (
        <div className={styles.leftRow}>
          <SendRow ledger={ledger} month={month} row={day.remainder} remainder />
        </div>
      ) : null}
    </Card>
  );
}

function SendRow({ ledger, month, row, remainder = false }: { ledger: ReadyLedger; month: YearMonth; row: TransferRow; remainder?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const label = remainder ? `${row.group.name} 남는 돈` : rowLabel(row);
  const sent = !!row.sent;
  const view = open ? budgetGroupView(ledger.data, row.group, month) : null;
  const lines = view ? view.lines.filter((l) => row.who === null || l.line.who === row.who) : [];
  const link = row.group.name.includes('이벤트') ? { href: '/', text: '청구' } : row.group.name.includes('저수지') ? { href: '/', text: '갚을 돈' } : null;
  const listId = `send-lines-${row.groupId}-${row.who ?? 'all'}`;

  async function toggle() {
    setBusy(true);
    try {
      await ledger.setBudgetSent({ month, groupId: row.groupId, who: row.who, amount: row.amount, sent: !sent });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '저장하지 못했어요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cx(styles.sendRow, sent && styles.sent)}>
      <div className={styles.sendTop}>
        <input
          type="checkbox"
          className={styles.check}
          checked={sent}
          disabled={busy}
          onChange={() => void toggle()}
          aria-label={`${label} ${formatMan(row.amount)} 보냈어요`}
        />
        <span className={styles.sendName}>
          {row.group.icon ? <span aria-hidden>{row.group.icon} </span> : null}
          {row.group.name}
          {remainder ? <span className={styles.leftTag}>남는 돈 자동</span> : row.who ? <span className={styles.who} data-person={personTone(row.who, ledger.claimPayers)}>{row.who === BUDGET_TOGETHER ? '함께' : row.who}</span> : null}
        </span>
        <span className={styles.sendAmt}>
          <strong>{formatMan(row.amount)}</strong>
          {row.prevAmount !== null && row.prevAmount !== row.amount ? <small>지난달 {formatMan(row.prevAmount)}</small> : null}
        </span>
        {remainder ? null : (
        <button
          type="button"
          className={styles.expand}
          aria-expanded={open}
          aria-controls={listId}
          aria-label={`${label} 항목 ${open ? '접기' : '보기'}`}
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} />
        </button>
        )}
      </div>
      <AccountLine ledger={ledger} groupId={row.groupId} who={remainder ? null : row.who} text={row.group.accounts?.[remainder ? '' : (row.who ?? '')] ?? ''} label={label} />
      {open ? (
        <div id={listId} className={styles.inner}>
          {lines.map(({ line, amount }) => (
            <div key={line.id} className={styles.innerRow}>
              <span>
                {line.name}
                {line.due ? <span className={styles.muted}> · {line.due}</span> : null}
              </span>
              <span>{formatMan(amount)}</span>
            </div>
          ))}
          {row.fixed > 0 ? (
            <div className={cx(styles.innerRow, styles.muted)}>
              <span>
                이 중 고정비 {formatMan(row.fixed)} · 쓸 수 있는 돈 {formatMan(row.amount - row.fixed)}
              </span>
            </div>
          ) : null}
          {link ? (
            <div className={styles.innerRow}>
              <Button variant="ghost" href={link.href} iconRight="chevron-right">
                {link.text} 화면으로
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** 받는 통장 (은행 · 계좌번호): 누르면 그 자리에서 고쳐요 */
function AccountLine({ ledger, groupId, who, text, label }: { ledger: ReadyLedger; groupId: string; who: string | null; text: string; label: string }) {
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (draft === null) {
    return (
      <button
        type="button"
        className={cx(styles.account, !text && styles.accountEmpty)}
        aria-label={text ? `${label} 받는 통장 ${text} 고치기` : `${label} 받는 통장 적기`}
        onClick={() => setDraft(text)}
      >
        {text || '+ 계좌번호 적기'}
      </button>
    );
  }

  async function save(value: string) {
    setBusy(true);
    try {
      await ledger.setBudgetAccount(groupId, who, value);
      toast.success(value.trim() ? '받는 통장을 저장했어요' : '받는 통장을 지웠어요');
      setDraft(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '저장하지 못했어요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={styles.accountForm}
      aria-label={`${label} 받는 통장`}
      onSubmit={(e) => {
        e.preventDefault();
        void save(draft);
      }}
    >
      <Field label="은행 · 계좌번호">
        <TextInput value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={60} placeholder="예: ○○은행 123-456-7890" autoComplete="off" autoFocus />
      </Field>
      <div className={styles.formActions}>
        <Button type="submit" icon="check" loading={busy}>
          저장
        </Button>
        <Button type="button" variant="ghost" onClick={() => setDraft(null)} disabled={busy}>
          취소
        </Button>
      </div>
    </form>
  );
}
