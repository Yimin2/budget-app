'use client';

import { useEffect, useRef, useState } from 'react';
import {
  addMonths, allowanceTargets, directionParticle, formatMan, formatMonthKo, formatWon, monthEndItemKey, monthEndOutcome, monthEndSummaryText,
  monthOf, splitMonthEnd, withTopic, type MonthEndItemMode,
} from '@/domain';
import { useLedger, useSession } from '@/state';
import { Button, Dialog, Icon, isIconName, SegmentedControl, useToast } from '@/ui';
import './screens.css';

/** 보내기로 고른 항목을 보낼 곳 */
type Destination = 'reservoir' | 'allowance';
type Mode = MonthEndItemMode;

const DEST_LABEL: Record<Destination, string> = { reservoir: '저수지', allowance: '개인 지출용' };
const MODE_LABEL: Record<Mode, string> = { carry: '넘기기', send: '보내기', keep: '안 넘기기' };
const toward = (s: string) => `${s}${directionParticle(s)}`;

/**
 * 월말 처리. 지난 달 생활비가 남았고 아직 아무도 고르지 않았으면 저절로 열려요.
 * 고르지 않은 달이 여럿이면 오래된 달부터 차례로 물어요 (한 달을 고르면 다음 달이 이어서 보여요).
 * '나중에 고를게요' 로 닫으면 이번 접속 동안은 다시 열지 않아요 (다음에 열면 다시 물어요).
 * 이월하는 달은 남은 달의 다음 달이에요 — 지난달이면 '이번 달', 더 앞이면 '12월'처럼 달 이름으로 적어요.
 * 남은 항목마다 [넘기기 · 보내기 · 안 넘기기]를 골라요 (처음엔 모두 넘기기):
 * - 넘기기: 다음 달 같은 항목 예산에 더해요
 * - 보내기: 한 번 고른 곳(개인 지출용 = 주인 용돈 통장, 없으면 고를 수 없음 · 저수지)으로 이체해요. 보낼 곳은 보내기 항목이 있을 때만 보여요
 * - 안 넘기기: 이체도 이월도 없이 생활비 통장에 그대로 둬요
 * 고른 것은 저장하지 않아서 다음 달은 다시 모두 넘기기예요. 넘친 항목은 고르지 않고 다음 달 같은 항목 예산에서 저절로 빠져요.
 */
export function MonthEndDialog() {
  const ledger = useLedger();
  const session = useSession();
  const toast = useToast();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 그달 항목마다 고른 것 (넘기기는 적지 않아요. 달이 바뀌면 다시 모두 넘기기)
  const [picked, setPicked] = useState<{ key: string; modes: Record<string, Mode> } | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null);
  // 고른 뒤 실제로 적용된 선택(다른 사람이 먼저 골랐을 수도 있어요)을 알리기 위해 기억해요
  const watching = useRef<{ ledgerId: string; month: string } | null>(null);

  const pending = ledger.status === 'ready' ? ledger.pendingMonthEnd : null;
  const ledgerId = ledger.ref?.id ?? null;
  const key = pending && ledgerId ? `${ledgerId}:${pending.month}` : null;
  const open = key !== null && key !== dismissedKey;

  const data = ledger.data;
  const isShared = data?.settings.kind === 'shared';
  const reservoir = ledger.accountByRole('reservoir');
  const livingAccountName = ledger.living?.livingAccountId
    ? (ledger.activeAccounts.find((a) => a.id === ledger.living?.livingAccountId)?.name ?? null)
    : null;
  const me = session.user?.email.toLowerCase() ?? '';

  useEffect(() => {
    const w = watching.current;
    if (!w || !data || ledgerId !== w.ledgerId) return;
    const row = data.monthEnds.find((m) => m.month === w.month && m.choice !== 'pending');
    if (!row) return;
    watching.current = null;
    const target = targetLabel(w.month, ledger.today);
    const dest = row.choice === 'allowance' ? '용돈 통장' : '저수지';
    const what = monthEndSummaryText(monthEndOutcome(row), target, dest) || '월말 처리를 마쳤어요';
    const byOther = row.decidedBy !== null && row.decidedBy.toLowerCase() !== me;
    if (byOther) toast.show(`${ledger.displayName(row.decidedBy!)}님이 먼저 골랐어요. ${what}`, { tone: 'info' });
    else toast.success(what);
  }, [data, ledgerId, me, ledger, toast]);

  if (!pending || !key) return null;

  const baseYear = Number(ledger.today.slice(0, 4));
  const monthText = formatMonthKo(pending.month, baseYear);
  const isLastMonth = addMonths(monthOf(ledger.today), -1) === pending.month;
  const amountText = formatWon(pending.leftover);
  const target = targetLabel(pending.month, ledger.today);
  const allowance = data ? allowanceTargets(data, pending.month, pending.items) : null;
  const overText = pending.over < 0 ? formatWon(-pending.over) : null;

  // 보낼 곳: 고른 곳이 막혔으면 저수지 → 개인 지출용 순으로. 둘 다 없으면 보낼 수 없어요(넘기기 · 안 넘기기만)
  const usable = (d: Destination) => (d === 'reservoir' ? !!reservoir : !!allowance);
  const dest: Destination | null = destination && usable(destination) ? destination : reservoir ? 'reservoir' : allowance ? 'allowance' : null;
  const destText = dest ? DEST_LABEL[dest] : null;
  const modes = picked?.key === key ? picked.modes : {};
  const positives = pending.items.filter((i) => i.leftover > 0);
  // 보낼 곳이 없으면 보내기는 넘기기로 봐요
  const modeOf = (itemKey: string): Mode => {
    const m = modes[itemKey] ?? 'carry';
    return m === 'send' && !dest ? 'carry' : m;
  };
  const keysOf = (m: Mode) => positives.map(monthEndItemKey).filter((k) => modeOf(k) === m);
  const sendKeys = keysOf('send');
  const keepKeys = keysOf('keep');
  const split = splitMonthEnd(pending.items, sendKeys, keepKeys);
  const allOf = (m: Mode) => positives.length > 0 && positives.every((i) => modeOf(monthEndItemKey(i)) === m);
  const same: Mode | null = allOf('carry') ? 'carry' : allOf('send') ? 'send' : allOf('keep') ? 'keep' : null;

  function setMode(itemKey: string, m: Mode) {
    if (key) setPicked({ key, modes: { ...modes, [itemKey]: m } });
  }
  function setAll(m: Mode) {
    if (key) setPicked({ key, modes: Object.fromEntries(positives.map((i) => [monthEndItemKey(i), m])) });
  }

  async function decide() {
    if (!pending || !ledgerId) return;
    setBusy(true);
    watching.current = { ledgerId, month: pending.month };
    try {
      if (sendKeys.length === 0 && keepKeys.length === 0) await ledger.decideMonthEnd('carryover', null, pending.month);
      else if (sendKeys.length > 0 && dest) await ledger.decideMonthEnd(dest, sendKeys, pending.month, keepKeys);
      else await ledger.decideMonthEnd('keep', [], pending.month, keepKeys);
    } catch (e) {
      watching.current = null;
      toast.error(e instanceof Error && e.message ? e.message : '월말 처리를 저장하지 못했어요');
    } finally {
      setBusy(false);
    }
  }

  const confirmLabel =
    same === 'carry' ? `${toward(target)} 넘기기` : same === 'send' && destText ? `${toward(destText)} 보내기` : same === 'keep' ? '통장에 그대로 두기' : '이대로 정하기';
  const destDetail =
    dest === 'reservoir' && reservoir
      ? ledger.livingViews.length > 1
        ? `보내는 돈은 사람마다 각자의 생활비 통장 → ${reservoir.name} 이체로 기록해요`
        : `보내는 돈은 ${livingAccountName ?? '생활비 통장'} → ${reservoir.name} 이체로 기록해요`
      : dest === 'allowance' && allowance
        ? `보내는 돈은 ${allowance.map((a) => a.to.name).join(' · ')}으로 보내요 (생활비 통장 → 용돈 통장 이체로 기록)`
        : null;
  const intro = `남은 항목마다 넘기기 · 보내기 · 안 넘기기를 골라요. 안 넘긴 돈은 생활비 통장에 그대로 있어요.`;

  return (
    <Dialog
      open={open}
      onClose={() => (busy ? undefined : setDismissedKey(key))}
      dismissible={!busy}
      wide
      title={`${isLastMonth ? '지난달' : monthText} 생활비가 ${amountText} 남았어요`}
      description={overText ? `넘친 항목 ${overText}은 ${target} 같은 항목 예산에서 저절로 빼요. ${intro}` : intro}
      actions={
        <>
          <Button variant="ghost" onClick={() => setDismissedKey(key)} disabled={busy}>
            나중에 고를게요
          </Button>
          <Button onClick={decide} loading={busy} disabled={busy} data-autofocus="">
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="me-amount">
          <span className="lbl">{monthText}에 남은 생활비</span>
          <span className="val">{amountText}</span>
        </div>
        {positives.length > 1 ? (
          <div className="me-all-row" role="group" aria-label="한 번에 고르기">
            <Button variant="ghost" className="me-all" disabled={busy || same === 'carry'} onClick={() => setAll('carry')}>
              모두 넘기기
            </Button>
            {dest ? (
              <Button variant="ghost" className="me-all" disabled={busy || same === 'send'} onClick={() => setAll('send')}>
                모두 보내기
              </Button>
            ) : null}
            <Button variant="ghost" className="me-all" disabled={busy || same === 'keep'} onClick={() => setAll('keep')}>
              모두 안 넘기기
            </Button>
          </div>
        ) : null}
        <ul className="me-items" aria-label="항목별 남은 돈">
          {pending.items.map((i) => {
            const itemKey = monthEndItemKey(i);
            const icon = <Icon name={isIconName(i.icon) ? i.icon : 'dots'} size={16} />;
            if (i.leftover < 0) {
              return (
                <li key={itemKey}>
                  <span className="name">
                    {icon}
                    {i.name}
                  </span>
                  <span className="amt bad">{`${formatWon(-i.leftover)} 넘음 · ${target}에서 빼요`}</span>
                </li>
              );
            }
            const mode = modeOf(itemKey);
            return (
              <li key={itemKey} className="me-mode-row">
                <span className="name">
                  {icon}
                  <span className="txt">{i.name}</span>
                  <span className="amt">{formatMan(i.leftover)}</span>
                </span>
                <SegmentedControl
                  ariaLabel={`${i.name} 남은 돈 ${formatMan(i.leftover)}`}
                  className="me-mode"
                  options={(['carry', 'send', 'keep'] as const).map((m) => ({
                    value: m,
                    label: MODE_LABEL[m],
                    disabled: busy || (m === 'send' && !dest),
                  }))}
                  value={mode}
                  onChange={(m) => setMode(itemKey, m)}
                />
              </li>
            );
          })}
        </ul>
        {!dest ? (
          <p className="me-note">
            <Icon name="piggy-bank" size={16} />
            <span>{`저수지통장 · 용돈 통장이 없어서 보낼 수는 없어요. 넘기거나 통장에 그대로 둘 수 있어요. 설정에서 통장을 추가할 수 있어요.`}</span>
          </p>
        ) : sendKeys.length > 0 && destText ? (
          <div className="me-dest">
            <div className="me-dest-head">
              <span>{`보내기로 고른 ${withTopic(formatMan(split.excludedTotal))}`}</span>
            </div>
            <SegmentedControl
              ariaLabel="보낼 곳"
              block
              options={[
                { value: 'allowance', label: DEST_LABEL.allowance, icon: 'wallet', disabled: !allowance || busy },
                { value: 'reservoir', label: DEST_LABEL.reservoir, icon: 'piggy-bank', disabled: !reservoir || busy },
              ]}
              value={dest}
              onChange={setDestination}
            />
            {destDetail ? <p className="me-dest-note">{destDetail}</p> : null}
          </div>
        ) : null}
        <div className="me-totals" aria-live="polite" aria-label="넘기는 돈 · 보내는 돈 · 안 넘기는 돈">
          <p>
            <Icon name="repeat" size={16} />
            <span>{`넘기는 돈 ${formatMan(split.carriedTotal)} (${split.carried.length}개) → ${target}`}</span>
          </p>
          {destText ? (
            <p>
              <Icon name={dest === 'allowance' ? 'wallet' : 'piggy-bank'} size={16} />
              <span>{`보내는 돈 ${formatMan(split.excludedTotal)} → ${destText}`}</span>
            </p>
          ) : null}
          <p>
            <Icon name="wallet" size={16} />
            <span>{`안 넘기는 돈 ${formatMan(split.keptTotal)} (통장에 그대로)`}</span>
          </p>
        </div>
        {isShared ? (
          <p className="me-note">
            <Icon name="users" size={16} />
            <span>공용 가계부는 먼저 고른 사람의 선택이 적용돼요. 누가 골랐는지 기록에 남아요.</span>
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** 남은 달의 다음 달 이름: 이번 달이면 '이번 달', 아니면 '12월' · '2027년 1월' */
function targetLabel(month: string, today: string): string {
  const target = addMonths(month, 1);
  if (target === monthOf(today)) return '이번 달';
  return formatMonthKo(target, Number(today.slice(0, 4)));
}
