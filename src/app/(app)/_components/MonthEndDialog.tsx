'use client';

import { useEffect, useRef, useState } from 'react';
import {
  addMonths, allowanceTargets, directionParticle, formatMan, formatMonthKo, formatWon, monthEndItemKey, monthOf, splitMonthEnd, withTopic,
} from '@/domain';
import { useLedger, useSession } from '@/state';
import { Button, Dialog, Icon, isIconName, SegmentedControl, useToast } from '@/ui';
import './screens.css';

/** 뺀 항목(체크 해제)을 보낼 곳 */
type Destination = 'reservoir' | 'allowance';

const DEST_LABEL: Record<Destination, string> = { reservoir: '저수지', allowance: '개인 지출용' };
const toward = (s: string) => `${s}${directionParticle(s)}`;

/**
 * 월말 처리. 지난 달 생활비가 남았고 아직 아무도 고르지 않았으면 저절로 열려요.
 * 고르지 않은 달이 여럿이면 오래된 달부터 차례로 물어요 (한 달을 고르면 다음 달이 이어서 보여요).
 * '나중에 고를게요' 로 닫으면 이번 접속 동안은 다시 열지 않아요 (다음에 열면 다시 물어요).
 * 이월하는 달은 남은 달의 다음 달이에요 — 지난달이면 '이번 달', 더 앞이면 '12월'처럼 달 이름으로 적어요.
 * 남은 항목마다 체크 칸이 있어요 (처음엔 모두 체크 = 모두 다음 달로 넘기기). 체크를 푼 항목은 그달만 넘기지 않고
 * 고른 곳(개인 지출용 = 주인 용돈 통장, 없으면 고를 수 없음 · 저수지)으로 보내요. 체크는 저장하지 않아서 다음 달은 다시 모두 체크예요.
 * 넘친 항목은 체크 없이 다음 달 같은 항목 예산에서 저절로 빠져요.
 */
export function MonthEndDialog() {
  const ledger = useLedger();
  const session = useSession();
  const toast = useToast();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 그달 체크를 푼 항목 키 (달이 바뀌면 다시 모두 체크)
  const [excluded, setExcluded] = useState<{ key: string; keys: string[] } | null>(null);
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
    const target = toward(targetLabel(w.month, ledger.today));
    const carried = row.choice === 'carryover' ? 0 : (row.carried ?? []).reduce((s, i) => s + Math.max(0, i.leftover), 0);
    const sent = formatWon(row.leftover - carried);
    const sentTo =
      row.choice === 'reservoir' ? `저수지로 ${sent}을 보냈어요` : row.choice === 'allowance' ? `용돈 통장으로 ${sent}을 보냈어요` : '';
    const what =
      row.choice === 'carryover'
        ? `${formatWon(row.leftover)}을 ${target} 생활비로 넘겼어요`
        : carried > 0
          ? `${formatWon(carried)}은 ${target} 넘기고, ${sentTo}`
          : sentTo;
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

  // 뺀 항목을 보낼 곳: 고른 곳이 막혔으면 저수지 → 개인 지출용 순으로. 둘 다 없으면 뺄 수 없어요(모두 넘기기)
  const usable = (d: Destination) => (d === 'reservoir' ? !!reservoir : !!allowance);
  const dest: Destination | null = destination && usable(destination) ? destination : reservoir ? 'reservoir' : allowance ? 'allowance' : null;
  const destText = dest ? DEST_LABEL[dest] : null;
  const excludedKeys = dest && excluded?.key === key ? excluded.keys : [];
  const split = splitMonthEnd(pending.items, excludedKeys);
  const positives = pending.items.filter((i) => i.leftover > 0);
  const allCarried = split.excluded.length === 0;
  const noneCarried = split.carried.length === 0;

  function setKeys(keys: string[]) {
    if (key) setExcluded({ key, keys });
  }
  function toggle(itemKey: string, carry: boolean) {
    const rest = excludedKeys.filter((k) => k !== itemKey);
    setKeys(carry ? rest : [...rest, itemKey]);
  }

  async function decide() {
    if (!pending || !ledgerId) return;
    setBusy(true);
    watching.current = { ledgerId, month: pending.month };
    try {
      if (allCarried || !dest) await ledger.decideMonthEnd('carryover', null, pending.month);
      else await ledger.decideMonthEnd(dest, split.excluded.map(monthEndItemKey), pending.month);
    } catch (e) {
      watching.current = null;
      toast.error(e instanceof Error && e.message ? e.message : '월말 처리를 저장하지 못했어요');
    } finally {
      setBusy(false);
    }
  }

  const confirmLabel = allCarried || !destText ? `${toward(target)} 넘기기` : noneCarried ? `${toward(destText)} 보내기` : '이대로 정하기';
  const destDetail =
    dest === 'reservoir' && reservoir
      ? ledger.livingViews.length > 1
        ? `뺀 돈은 사람마다 각자의 생활비 통장 → ${reservoir.name} 이체로 기록해요`
        : `뺀 돈은 ${livingAccountName ?? '생활비 통장'} → ${reservoir.name} 이체로 기록해요`
      : dest === 'allowance' && allowance
        ? `뺀 돈은 ${allowance.map((a) => a.to.name).join(' · ')}으로 보내요 (생활비 통장 → 용돈 통장 이체로 기록)`
        : null;

  return (
    <Dialog
      open={open}
      onClose={() => (busy ? undefined : setDismissedKey(key))}
      dismissible={!busy}
      wide
      title={`${isLastMonth ? '지난달' : monthText} 생활비가 ${amountText} 남았어요`}
      description={
        overText
          ? `넘친 항목 ${overText}은 ${target} 같은 항목 예산에서 저절로 빼요. 남은 항목은 체크한 것만 ${toward(target)} 넘겨요.`
          : `남은 항목은 체크한 것만 ${toward(target)} 넘겨요. 체크를 풀면 그 돈은 이번에만 다른 곳으로 보내요.`
      }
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
            const on = !excludedKeys.includes(itemKey);
            return (
              <li key={itemKey} className="me-check-row">
                <label className="me-check">
                  <input type="checkbox" checked={on} disabled={busy || !dest} onChange={(e) => toggle(itemKey, e.target.checked)} />
                  {icon}
                  <span className="txt">
                    {`${i.name} 남은 돈 ${formatMan(i.leftover)} `}
                    <span className={on ? 'to' : 'to off'}>{on ? `→ ${toward(target)} 넘기기` : `→ ${toward(destText ?? '')} 보내기`}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {dest && destText ? (
          <div className="me-dest">
            <div className="me-dest-head">
              <span>{`넘길 항목은 ${toward(target)} · 뺀 항목 ${withTopic(formatMan(split.excludedTotal))}`}</span>
              {positives.length > 1 ? (
                <Button variant="ghost" className="me-all" disabled={busy} onClick={() => setKeys(noneCarried ? [] : positives.map(monthEndItemKey))}>
                  {noneCarried ? '모두 넘기기' : '모두 빼기'}
                </Button>
              ) : null}
            </div>
            <SegmentedControl
              ariaLabel="뺀 항목을 보낼 곳"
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
        ) : (
          <p className="me-note">
            <Icon name="piggy-bank" size={16} />
            <span>{`저수지통장 · 용돈 통장이 없어서 남은 돈은 모두 ${toward(target)} 넘겨요. 설정에서 통장을 추가할 수 있어요.`}</span>
          </p>
        )}
        <div className="me-totals" aria-live="polite" aria-label="넘기는 돈 · 빼는 돈">
          <p>
            <Icon name="repeat" size={16} />
            <span>{`넘기는 돈 ${formatMan(split.carriedTotal)} (${split.carried.length}개 항목)`}</span>
          </p>
          {destText ? (
            <p>
              <Icon name={dest === 'allowance' ? 'wallet' : 'piggy-bank'} size={16} />
              <span>{`빼는 돈 ${formatMan(split.excludedTotal)} → ${destText}`}</span>
            </p>
          ) : null}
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
