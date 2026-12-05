'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  addMonths, allowanceFillSources, allowanceTargets, directionParticle, formatMan, formatMonthKo, formatWon, monthEndItemKey, monthEndOutcome,
  monthEndOverOutcome, monthEndSummaryText, monthOf, splitMonthEnd, splitMonthEndOver, withTopic, type MonthEndFillSource, type MonthEndItemMode,
  type MonthEndOverMode,
} from '@/domain';
import { useLedger, useSession } from '@/state';
import { Button, Dialog, Icon, isIconName, SegmentedControl, useToast } from '@/ui';
import './screens.css';

/** 보내기로 고른 항목을 보낼 곳 */
type Destination = 'reservoir' | 'allowance';
type Mode = MonthEndItemMode;
type OverMode = MonthEndOverMode;

const DEST_LABEL: Record<Destination, string> = { reservoir: '저수지', allowance: '개인 지출용' };
const MODE_LABEL: Record<Mode, string> = { carry: '넘기기', send: '보내기', keep: '안 넘기기' };
const FILL_LABEL: Record<MonthEndFillSource, string> = { reservoir: '저수지', allowance: '개인 용돈' };
const OVER_LABEL: Record<OverMode, string> = { subtract: '다음 달에서 빼기', fill: '채우기', keep: '안 빼기' };
const toward = (s: string) => `${s}${directionParticle(s)}`;

/** 홈 '챙길 것'에서 월말 창을 다시 열 때 보내는 신호 */
const MONTH_END_OPEN = 'budget:month-end-open';

/** '나중에 고를게요'로 닫은 월말 창을 다시 열어요 (고를 달이 없으면 아무 일도 없어요) */
export function openMonthEnd() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(MONTH_END_OPEN));
}

/**
 * 월말 처리. 지난 달 생활비가 남았고 아직 아무도 고르지 않았으면 저절로 열려요.
 * 고르지 않은 달이 여럿이면 오래된 달부터 차례로 물어요 (한 달을 고르면 다음 달이 이어서 보여요).
 * '나중에 고를게요' 로 닫으면 이번 접속 동안은 저절로 다시 열지 않아요 (다음에 열면 다시 물어요. 홈 '챙길 것'의 월말 줄로 바로 다시 열어요).
 * 이월하는 달은 남은 달의 다음 달이에요 — 지난달이면 '이번 달', 더 앞이면 '12월'처럼 달 이름으로 적어요.
 * 남은 항목마다 [넘기기 · 보내기 · 안 넘기기]를 골라요 (처음엔 모두 넘기기):
 * - 넘기기: 다음 달 같은 항목 예산에 더해요
 * - 보내기: 한 번 고른 곳(개인 지출용 = 주인 용돈 통장, 없으면 고를 수 없음 · 저수지)으로 이체해요. 보낼 곳은 보내기 항목이 있을 때만 보여요
 * - 안 넘기기: 이체도 이월도 없이 생활비 통장에 그대로 둬요
 * 넘친 항목마다 [다음 달에서 빼기 · 채우기 · 안 빼기]를 골라요 (처음엔 모두 빼기). 넘친 돈만 있는 달도 물어요:
 * - 다음 달에서 빼기: 다음 달 같은 항목 예산에서 빼요
 * - 채우기: 한 번 고른 곳(저수지 · 개인 용돈 = 주인 용돈 통장)에서 생활비 통장으로 이체해 메워요. 채울 곳은 채우기 항목이 있을 때만 보여요
 * - 안 빼기: 빼지도 채우지도 않아요. 생활비 통장에 마이너스로 남아요
 * 고른 것은 저장하지 않아서 다음 달은 다시 모두 넘기기 · 빼기예요.
 */
export function MonthEndDialog() {
  const ledger = useLedger();
  const session = useSession();
  const toast = useToast();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const uid = useId();
  // 그달 항목마다 고른 것 (넘기기는 적지 않아요. 달이 바뀌면 다시 모두 넘기기)
  const [picked, setPicked] = useState<{ key: string; modes: Record<string, Mode> } | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null);
  // 넘친 항목마다 고른 것 (빼기는 적지 않아요) · 채울 곳
  const [overPicked, setOverPicked] = useState<{ key: string; modes: Record<string, OverMode> } | null>(null);
  const [fillSource, setFillSource] = useState<MonthEndFillSource | null>(null);
  // 고른 뒤 실제로 적용된 선택(다른 사람이 먼저 골랐을 수도 있어요)을 알리기 위해 기억해요
  const watching = useRef<{ ledgerId: string; month: string } | null>(null);

  useEffect(() => {
    const reopen = () => setDismissedKey(null);
    window.addEventListener(MONTH_END_OPEN, reopen);
    return () => window.removeEventListener(MONTH_END_OPEN, reopen);
  }, []);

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
    const over = { ...monthEndOverOutcome(row), from: row.fillFrom === 'allowance' ? '개인 용돈' : '저수지' };
    const what = monthEndSummaryText(monthEndOutcome(row), target, dest, over) || '월말 처리를 마쳤어요';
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
  const overText = formatWon(-pending.over);
  const hasLeftover = pending.leftover > 0;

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


  // 넘친 항목: 채울 곳이 막혔으면 저수지 → 개인 용돈 순으로. 둘 다 없으면 채울 수 없어요(빼기 · 안 빼기만)
  const negatives = pending.items.filter((i) => i.leftover < 0);
  const allowanceFill = data && negatives.length > 0 ? allowanceFillSources(data, pending.month, pending.items) : null;
  const usableFill = (f: MonthEndFillSource) => (f === 'reservoir' ? !!reservoir : !!allowanceFill);
  const fill: MonthEndFillSource | null =
    fillSource && usableFill(fillSource) ? fillSource : reservoir ? 'reservoir' : allowanceFill ? 'allowance' : null;
  const fillText = fill ? FILL_LABEL[fill] : null;
  const overModes = overPicked?.key === key ? overPicked.modes : {};
  const overModeOf = (itemKey: string): OverMode => {
    const m = overModes[itemKey] ?? 'subtract';
    return m === 'fill' && !fill ? 'subtract' : m;
  };
  const overKeysOf = (m: OverMode) => negatives.map(monthEndItemKey).filter((k) => overModeOf(k) === m);
  const fillKeys = overKeysOf('fill');
  const overKeepKeys = overKeysOf('keep');
  const overSplit = splitMonthEndOver(pending.items, fillKeys, overKeepKeys);
  const overAllOf = (m: OverMode) => negatives.length > 0 && negatives.every((i) => overModeOf(monthEndItemKey(i)) === m);
  const overSame: OverMode | null = overAllOf('subtract') ? 'subtract' : overAllOf('fill') ? 'fill' : overAllOf('keep') ? 'keep' : null;

  function setMode(itemKey: string, m: Mode) {
    if (key) setPicked({ key, modes: { ...modes, [itemKey]: m } });
  }
  function setAll(m: Mode) {
    if (key) setPicked({ key, modes: Object.fromEntries(positives.map((i) => [monthEndItemKey(i), m])) });
  }
  function setOverMode(itemKey: string, m: OverMode) {
    if (key) setOverPicked({ key, modes: { ...overModes, [itemKey]: m } });
  }
  function setOverAll(m: OverMode) {
    if (key) setOverPicked({ key, modes: Object.fromEntries(negatives.map((i) => [monthEndItemKey(i), m])) });
  }

  async function decide() {
    if (!pending || !ledgerId) return;
    setBusy(true);
    watching.current = { ledgerId, month: pending.month };
    // 넘친 항목을 고쳐 골랐을 때만 (모두 빼기면 예전처럼 적어요)
    const overflow = fillKeys.length > 0 || overKeepKeys.length > 0 ? { fillKeys, keptKeys: overKeepKeys, fillFrom: fill } : null;
    try {
      if (sendKeys.length === 0 && keepKeys.length === 0) await ledger.decideMonthEnd('carryover', null, pending.month, null, overflow);
      else if (sendKeys.length > 0 && dest) await ledger.decideMonthEnd(dest, sendKeys, pending.month, keepKeys, overflow);
      else await ledger.decideMonthEnd('keep', [], pending.month, keepKeys, overflow);
    } catch (e) {
      watching.current = null;
      toast.error(e instanceof Error && e.message ? e.message : '월말 처리를 저장하지 못했어요');
    } finally {
      setBusy(false);
    }
  }

  // 확인 버튼: 남은 항목 · 넘친 항목이 한 가지씩이면 그 일을, 섞였으면 '이대로 정하기'.
  // 넘친 항목이 모두 빼기(처음 그대로)면 남은 항목 일만 적어요
  const leftLabel = !hasLeftover
    ? ''
    : same === 'carry'
      ? `${toward(target)} 넘기기`
      : same === 'send' && destText
        ? `${toward(destText)} 보내기`
        : same === 'keep'
          ? '통장에 그대로 두기'
          : null;
  const leftStem = !hasLeftover
    ? ''
    : same === 'carry'
      ? `${toward(target)} 넘기고`
      : same === 'send' && destText
        ? `${toward(destText)} 보내고`
        : same === 'keep'
          ? '그대로 두고'
          : null;
  const overLabel =
    negatives.length === 0 ? '' : overSame === 'subtract' ? '' : overSame === 'fill' && fillText ? `${fillText}에서 채우기` : overSame === 'keep' ? '넘친 돈은 안 빼기' : null;
  const confirmLabel =
    leftLabel === null || leftStem === null || overLabel === null
      ? '이대로 정하기'
      : !hasLeftover
        ? overLabel || `${target}에서 빼기`
        : overLabel
          ? `${leftStem} ${overLabel}`
          : leftLabel;
  const destDetail =
    dest === 'reservoir' && reservoir
      ? ledger.livingViews.length > 1
        ? `보내는 돈은 사람마다 각자의 생활비 통장 → ${reservoir.name} 이체로 기록해요`
        : `보내는 돈은 ${livingAccountName ?? '생활비 통장'} → ${reservoir.name} 이체로 기록해요`
      : dest === 'allowance' && allowance
        ? `보내는 돈은 ${allowance.map((a) => a.to.name).join(' · ')}으로 보내요 (생활비 통장 → 용돈 통장 이체로 기록)`
        : null;
  const fillDetail =
    fill === 'reservoir' && reservoir
      ? `채우는 돈은 ${reservoir.name} → ${ledger.livingViews.length > 1 ? '각자의 생활비 통장' : (livingAccountName ?? '생활비 통장')} 이체로 기록해요`
      : fill === 'allowance' && allowanceFill
        ? `채우는 돈은 ${allowanceFill.map((a) => a.from.name).join(' · ')}에서 생활비 통장으로 옮겨요 (이체로 기록)`
        : null;
  const intro = [
    hasLeftover ? '남은 항목마다 넘기기 · 보내기 · 안 넘기기를 골라요. 안 넘긴 돈은 생활비 통장에 그대로 있어요.' : null,
    negatives.length > 0 ? '넘친 항목마다 다음 달에서 빼기 · 채우기 · 안 빼기를 골라요. 안 뺀 돈은 통장에 마이너스로 남아요.' : null,
  ]
    .filter(Boolean)
    .join(' ');
  const title = hasLeftover
    ? `${isLastMonth ? '지난달' : monthText} 생활비가 ${amountText} 남았어요`
    : `${isLastMonth ? '지난달' : monthText} 생활비가 ${overText} 넘쳤어요`;

  return (
    <Dialog
      open={open}
      onClose={() => (busy ? undefined : setDismissedKey(key))}
      dismissible={!busy}
      wide
      title={title}
      description={intro}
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
          <span className="lbl">{hasLeftover ? `${monthText}에 남은 생활비` : `${monthText}에 넘친 생활비`}</span>
          <span className="val">{hasLeftover ? amountText : overText}</span>
        </div>
        {hasLeftover ? (
          <section className="me-section" aria-labelledby={`${uid}-left`}>
            <h3 className="me-section-head" id={`${uid}-left`}>
              남은 항목
            </h3>
            {positives.length > 1 ? (
              <div className="me-all-row" role="group" aria-label="남은 항목 한 번에 고르기">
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
              {positives.map((i) => {
                const itemKey = monthEndItemKey(i);
                return (
                  <li key={itemKey} className="me-mode-row">
                    <span className="name">
                      <Icon name={isIconName(i.icon) ? i.icon : 'dots'} size={16} />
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
                      value={modeOf(itemKey)}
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
          </section>
        ) : null}
        {negatives.length > 0 ? (
          <section className="me-section" aria-labelledby={`${uid}-over`}>
            <h3 className="me-section-head" id={`${uid}-over`}>
              {`넘친 항목 ${overText}`}
            </h3>
            {negatives.length > 1 ? (
              <div className="me-all-row" role="group" aria-label="넘친 항목 한 번에 고르기">
                <Button variant="ghost" className="me-all" disabled={busy || overSame === 'subtract'} onClick={() => setOverAll('subtract')}>
                  모두 다음 달에서 빼기
                </Button>
                {fill ? (
                  <Button variant="ghost" className="me-all" disabled={busy || overSame === 'fill'} onClick={() => setOverAll('fill')}>
                    모두 채우기
                  </Button>
                ) : null}
                <Button variant="ghost" className="me-all" disabled={busy || overSame === 'keep'} onClick={() => setOverAll('keep')}>
                  모두 안 빼기
                </Button>
              </div>
            ) : null}
            <ul className="me-items" aria-label="넘친 항목">
              {negatives.map((i) => {
                const itemKey = monthEndItemKey(i);
                return (
                  <li key={itemKey} className="me-mode-row">
                    <span className="name">
                      <Icon name={isIconName(i.icon) ? i.icon : 'dots'} size={16} />
                      <span className="txt">{i.name}</span>
                      <span className="amt bad">{`${formatMan(-i.leftover)} 넘음`}</span>
                    </span>
                    <SegmentedControl
                      ariaLabel={`${i.name} 넘친 돈 ${formatMan(-i.leftover)}`}
                      className="me-mode me-over"
                      options={(['subtract', 'fill', 'keep'] as const).map((m) => ({
                        value: m,
                        label: OVER_LABEL[m],
                        disabled: busy || (m === 'fill' && !fill),
                      }))}
                      value={overModeOf(itemKey)}
                      onChange={(m) => setOverMode(itemKey, m)}
                    />
                  </li>
                );
              })}
            </ul>
            {!fill ? (
              <p className="me-note">
                <Icon name="piggy-bank" size={16} />
                <span>{`저수지통장 · 용돈 통장이 없어서 채울 수는 없어요. 다음 달에서 빼거나 안 뺄 수 있어요.`}</span>
              </p>
            ) : fillKeys.length > 0 && fillText ? (
              <div className="me-dest">
                <div className="me-dest-head">
                  <span>{`채우기로 고른 ${withTopic(formatMan(overSplit.filledTotal))} 어디서 채울까요`}</span>
                </div>
                <SegmentedControl
                  ariaLabel="채울 곳"
                  block
                  options={[
                    { value: 'reservoir', label: FILL_LABEL.reservoir, icon: 'piggy-bank', disabled: !reservoir || busy },
                    { value: 'allowance', label: FILL_LABEL.allowance, icon: 'wallet', disabled: !allowanceFill || busy },
                  ]}
                  value={fill}
                  onChange={setFillSource}
                />
                {fillDetail ? <p className="me-dest-note">{fillDetail}</p> : null}
              </div>
            ) : null}
            <div className="me-totals" aria-live="polite" aria-label="빼는 돈 · 채우는 돈 · 안 빼는 돈">
              <p>
                <Icon name="minus" size={16} />
                <span>
                  {[
                    `다음 달에서 빼는 돈 ${formatMan(overSplit.subtractedTotal)}`,
                    fillText ? `채우는 돈 ${formatMan(overSplit.filledTotal)} ← ${fillText}` : null,
                    `안 빼는 돈 ${formatMan(overSplit.keptTotal)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </p>
            </div>
          </section>
        ) : null}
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
