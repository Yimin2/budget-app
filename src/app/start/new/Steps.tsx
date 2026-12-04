'use client';

import type { Dispatch, SetStateAction } from 'react';
import { formatWon, LIVING_ETC_NAME } from '@/domain';
import type { Account, Category, LedgerKind, LivingSpread } from '@/domain/types';
import {
  Banner, Button, Chip, ChipGroup, DateInput, Field, Icon, MoneyInput, SegmentedControl, Select, TextInput, isIconName,
} from '@/ui';
import { PersonPicker, type PersonOption } from '@/app/(app)/_components/PersonPicker';
import {
  BILL_SUGGESTIONS, DAY_OPTIONS, allocationSummary, allowanceAccountName, draftKey, earnerAmounts, fixedTargets, livingDraftFor,
  livingTotal, newEarner,
  type AllocRole, type AllocationSummary, type BillDraft, type DraftErrors, type EarnerDraft,
  type LivingDraft,
} from './wizard';

/* ───────── ① 종류 · 이름 ───────── */

export function StepBasics(props: {
  kind: LedgerKind;
  onKind: (k: LedgerKind) => void;
  name: string;
  onName: (v: string) => void;
  nameError?: string;
  disabled?: boolean;
}) {
  const { kind, onKind, name, onName, nameError, disabled } = props;
  return (
    <>
      <fieldset className="wz-options" disabled={disabled}>
        <legend>누구와 쓸까요?</legend>
        <label className="wz-opt">
          <input type="radio" name="wz-kind" value="shared" checked={kind === 'shared'} onChange={() => onKind('shared')} />
          <span className="txt">
            <strong>공용 가계부</strong>
            <span className="s">가족·연인과 함께 써요. 함께 쓰는 월급·이벤트·저수지 통장과 사람마다 생활비·용돈으로 시작해요.</span>
          </span>
        </label>
        <label className="wz-opt">
          <input type="radio" name="wz-kind" value="personal" checked={kind === 'personal'} onChange={() => onKind('personal')} />
          <span className="txt">
            <strong>개인 가계부</strong>
            <span className="s">혼자 쓰는 용돈 가계부예요. 용돈 통장 하나로 시작해요.</span>
          </span>
        </label>
      </fieldset>

      <Field label="가계부 이름" error={nameError} required>
        <TextInput
          value={name}
          onChange={(e) => onName(e.target.value)}
          maxLength={40}
          autoComplete="off"
          disabled={disabled}
        />
      </Field>

    </>
  );
}

/* ───────── ② 통장 시작 잔액 ───────── */

const ROLE_HINT: Partial<Record<Account['role'], string>> = {
  income: '두 사람 월급이 모두 들어오는 통장. 월급날 여기서 각자 생활비 · 용돈과 이벤트 · 저수지로 보내요',
  fixed: '내 생활비 항목과 내가 내는 고정비가 나가는 돈',
  event: '경조사·여행·명절·큰 구매에 쓰는 통장. 개인 돈으로 낸 돈도 여기서 돌려줘요',
  reservoir: '목돈·비상금·저축',
  allowance: '용돈을 받고 쓰는 통장',
};

export function StepBalances(props: {
  accounts: Account[];
  values: Record<string, number | null>;
  onValue: (id: string, v: number | null) => void;
  date: string;
  onDate: (v: string) => void;
}) {
  const { accounts, values, onValue, date, onDate } = props;
  return (
    <div className="wz-rows">
      {accounts.map((acc) => (
        <Field key={acc.id} label={acc.name} hint={ROLE_HINT[acc.role]}>
          <MoneyInput
            value={acc.id in values ? (values[acc.id] ?? null) : acc.openingBalance || null}
            onChange={(v) => onValue(acc.id, v)}
          />
        </Field>
      ))}
      <Field label="잔액 기준일" hint="이 날짜의 잔액이에요. 이날부터의 기록이 잔액에 더해져요.">
        <DateInput value={date} onChange={onDate} required />
      </Field>
    </div>
  );
}

/* ───────── ③ 매달 배분 (버는 사람마다 수입 계획 · 월급통장 하나) ───────── */

export function StepAllocation(props: {
  earners: EarnerDraft[];
  setEarners: Dispatch<SetStateAction<EarnerDraft[]>>;
  errors: DraftErrors;
  accountName: (role: AllocRole) => string | null;
  /** 월급이 모두 들어오는 통장 이름 */
  salaryAccountName: string;
  /** 고를 수 있는 사람 (나 + 이 가계부 멤버) */
  people: PersonOption[];
}) {
  const { earners, setEarners, errors, accountName, salaryAccountName, people } = props;
  const patch = (key: string, p: Partial<EarnerDraft>) =>
    setEarners((list) => list.map((e) => (e.key === key ? { ...e, ...p } : e)));
  const reservoirName = accountName('reservoir');
  const grand = allocationSummary(
    earners.reduce<number | null>((s, e) => (e.salary && e.salary > 0 ? (s ?? 0) + e.salary : s), null),
    earners.flatMap(earnerAmounts),
  );

  return (
    <>
      <p className="sp-note">
        <Icon name="info" size={16} />
        <span>
          월급은 모두 {salaryAccountName}으로 들어와요. 월급날이 되면 월급이 수입으로 기록되고, 아래 금액이 각 통장으로 보내져요.
        </span>
      </p>
      <ul className="wz-items">
        {earners.map((e, i) => {
          const err = errors[e.key];
          const targets = fixedTargets(e);
          const summary = allocationSummary(e.salary, earnerAmounts(e));
          const groupName = e.name.trim() || `${i + 1}번째 사람`;
          const restOn = e.rest && !!reservoirName;
          return (
            <li key={e.key}>
              <div className="wz-item" role="group" aria-label={groupName}>
                <div className="top">
                  <div className="wz-person">
                    <PersonPicker
                      label="누구 월급인가요?"
                      people={people}
                      value={{ name: e.name, email: e.email }}
                      onChange={(v) => patch(e.key, { name: v.name, email: v.email })}
                      error={err?.name}
                      nameError={err?.name}
                      emailError={err?.email}
                      emailHint="가계부를 함께 쓰는 사람이면 적어 두세요. 나중에 넣어도 돼요."
                    />
                  </div>
                  {i > 0 ? (
                    <Button
                      variant="ghost"
                      plain
                      iconOnly
                      icon="trash"
                      aria-label={`${e.name.trim() || `${i + 1}번째 사람`} 빼기`}
                      onClick={() => setEarners((list) => list.filter((x) => x.key !== e.key))}
                    />
                  ) : null}
                </div>
                <div className="pair">
                  <Field label="한 달 월급" hint={`월급날 ${salaryAccountName} 수입으로 기록해요`}>
                    <MoneyInput value={e.salary} onChange={(v) => patch(e.key, { salary: v })} />
                  </Field>
                  <Field label="월급날" hint="이날 아래 금액을 보내요">
                    <Select value={String(e.day)} onChange={(v) => patch(e.key, { day: Number(v) })} options={DAY_OPTIONS} />
                  </Field>
                </div>
                <h3 className="wz-sub">월급날 {salaryAccountName}에서 보낼 금액</h3>
                <div className="wz-rows">
                  {targets.map((t) => {
                    const name = accountName(t.role);
                    return (
                      <Field key={t.role} label={name ?? t.label} hint={name ? t.hint : `${t.label}이 없어서 건너뛰어요`}>
                        <MoneyInput
                          value={e.alloc[t.role]}
                          onChange={(v) => patch(e.key, { alloc: { ...e.alloc, [t.role]: v } })}
                          disabled={!name}
                        />
                      </Field>
                    );
                  })}
                  <Field label="용돈" hint={`'${allowanceAccountName(e.name)}'로 월급날 보내요. 내 마음대로 쓰는 돈이에요`}>
                    <MoneyInput value={e.allowance} onChange={(v) => patch(e.key, { allowance: v })} />
                  </Field>
                </div>
                {reservoirName ? (
                  <label className="wz-check">
                    <input type="checkbox" checked={e.rest} onChange={(ev) => patch(e.key, { rest: ev.target.checked })} />
                    <span>남은 돈 전부 {reservoirName}으로 보내기</span>
                  </label>
                ) : null}
                <AllocationTotal
                  summary={summary}
                  accountName={salaryAccountName}
                  restTo={restOn ? reservoirName : null}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <div>
        <Button variant="outline" icon="plus" onClick={() => setEarners((list) => [...list, newEarner()])}>
          사람 추가
        </Button>
      </div>
      {earners.length > 1 ? (
        <div className="wz-total" aria-live="polite">
          <div className="line">
            <span>모두 합친 배분</span>
            <strong>{formatWon(grand.total)}</strong>
          </div>
          {grand.salary !== null ? (
            <div className="line">
              <span>모두 합친 월급</span>
              <strong>{formatWon(grand.salary)}</strong>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** 한 사람의 배분 합계 · 월급 비교. restTo 가 있으면 남은 돈은 그 통장으로 모두 가요 */
function AllocationTotal({ summary, accountName, restTo }: { summary: AllocationSummary; accountName: string; restTo: string | null }) {
  return (
    <>
      <div className="wz-total" aria-live="polite">
        <div className="line">
          <span>배분 합계</span>
          <strong>{formatWon(summary.total)}</strong>
        </div>
        {summary.salary !== null ? (
          <div className="line">
            <span>월급</span>
            <strong>{formatWon(summary.salary)}</strong>
          </div>
        ) : null}
        {summary.state === 'under' && summary.left !== null ? (
          <div className="line">
            <span>{restTo ? `남은 돈 전부 → ${restTo}` : `${accountName}에 남는 돈`}</span>
            <strong>{formatWon(summary.left)}</strong>
          </div>
        ) : null}
      </div>
      {summary.state === 'over' && summary.left !== null ? (
        <Banner tone="warning" title={`배분 합계가 월급보다 ${formatWon(-summary.left)} 많아요`}>
          이대로면 {accountName} 잔액이 모자라요. 금액을 줄이거나 월급을 다시 확인해 주세요.
        </Banner>
      ) : null}
      {summary.state === 'even' ? <Banner tone="success" title="월급을 남김없이 나눴어요" /> : null}
    </>
  );
}

/* ───────── ⑤ 생활비 항목 ───────── */

const SPREAD_OPTIONS: { value: LivingSpread; label: string }[] = [
  { value: 'daily', label: '하루에 나눠 쓰기' },
  { value: 'monthly', label: '한 달 한도만' },
];

export function StepLiving(props: {
  rows: LivingDraft[];
  setRows: (update: (rows: LivingDraft[]) => LivingDraft[]) => void;
  categories: Category[];
  accountName: string | null;
  /** 생활비가 있는 사람들 (둘 이상이면 누구 생활비인지 골라요) */
  owners?: { key: string; name: string }[];
  owner?: string;
  onOwner?: (key: string) => void;
}) {
  const { rows, setRows, categories, accountName, owners = [], owner, onOwner } = props;
  const used = new Set(rows.map((r) => r.categoryId));
  const addable = categories.filter((c) => !used.has(c.id) && c.defaultAccountRole !== 'event');
  const patch = (key: string, p: Partial<LivingDraft>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const total = livingTotal(rows);
  const daily = livingTotal(rows.filter((r) => r.spread === 'daily'));

  return (
    <>
      {owners.length > 1 && onOwner ? (
        <ChipGroup label="누구 생활비인가요">
          {owners.map((o) => (
            <Chip key={o.key} selected={o.key === owner} onClick={() => onOwner(o.key)}>
              {o.name}
            </Chip>
          ))}
        </ChipGroup>
      ) : null}
      <p className="sp-note">
        <Icon name="info" size={16} />
        <span>
          {accountName ?? '내 생활비'}에서 써요. 하루에 나눠 쓰는 항목은 홈에 &lsquo;오늘 써도 되는 돈&rsquo;으로, 한 달 한도만 보는 항목은
          이번 달 남은 돈으로 보여요. 평일에만 쓰는 식비나 주 2회 외식은 시작한 뒤 예산에서 쓰는 날을 정할 수 있어요.
        </span>
      </p>
      {rows.length > 0 ? (
        <ul className="wz-items">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="wz-item" role="group" aria-label={r.name}>
                <div className="wz-living-head">
                  <span className="wz-living-name">
                    <Icon name={isIconName(r.icon) ? r.icon : 'dots'} size={20} />
                    {r.name}
                  </span>
                  <Button
                    variant="ghost"
                    plain
                    iconOnly
                    icon="trash"
                    aria-label={`${r.name} 빼기`}
                    onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}
                  />
                </div>
                <Field label="한 달 예산">
                  <MoneyInput value={r.amount} onChange={(v) => patch(r.key, { amount: v })} />
                </Field>
                <SegmentedControl<LivingSpread>
                  ariaLabel={`${r.name} 쓰는 방식`}
                  block
                  value={r.spread}
                  onChange={(spread) => patch(r.key, { spread })}
                  options={SPREAD_OPTIONS}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {addable.length > 0 ? (
        <ChipGroup label="생활비 항목 추가">
          {addable.map((c) => (
            <Chip key={c.id} icon="plus" onClick={() => setRows((list) => [...list, livingDraftFor(c, owner)])}>
              {c.name}
            </Chip>
          ))}
        </ChipGroup>
      ) : null}
      <div className="wz-total" aria-live="polite">
        <div className="line">
          <span>한 달 생활비 합계</span>
          <strong>{formatWon(total)}</strong>
        </div>
        <div className="line">
          <span>하루에 나눠 쓰는 항목</span>
          <strong>{formatWon(daily)}</strong>
        </div>
        <div className="line">
          <span>한 달 한도만 보는 항목</span>
          <strong>{formatWon(total - daily)}</strong>
        </div>
      </div>
      <p className="sp-note">
        <Icon name="info" size={16} />
        <span>예산을 정하지 않은 카테고리 지출은 &lsquo;{LIVING_ETC_NAME}&rsquo;으로 모아 보여 드려요.</span>
      </p>
    </>
  );
}

/* ───────── ④ 고정 지출 (용돈은 ③ 매달 배분에서) ───────── */

export function StepFixed(props: {
  bills: BillDraft[];
  setBills: Dispatch<SetStateAction<BillDraft[]>>;
  billErrors: DraftErrors;
  /** 내는 사람으로 고를 수 있는 사람 (둘 이상일 때만 고르기를 보여요) */
  owners?: { key: string; name: string }[];
}) {
  const { bills, setBills, billErrors, owners = [] } = props;
  const used = new Set(bills.map((b) => b.name.trim()));
  const suggestions = BILL_SUGGESTIONS.filter((s) => !used.has(s));

  const patchBill = (key: string, patch: Partial<BillDraft>) =>
    setBills((list) => list.map((b) => (b.key === key ? { ...b, ...patch } : b)));

  return (
    <>
      <section className="wz-section" aria-labelledby="wz-bills-title">
        <h2 id="wz-bills-title">고정 지출</h2>
        <p>월세·통신비·보험·구독처럼 매달 나가는 돈이에요. 결제일에 내는 사람의 생활비에서 나간 걸로 자동 기록돼요.</p>
        {bills.length > 0 ? (
          <ul className="wz-items">
            {bills.map((b, i) => {
              const err = billErrors[b.key];
              return (
                <li key={b.key}>
                  <div className="wz-item" role="group" aria-label={b.name.trim() || `고정 지출 ${i + 1}`}>
                    <div className="top">
                      <Field label="이름" error={err?.name}>
                        <TextInput value={b.name} onChange={(e) => patchBill(b.key, { name: e.target.value })} maxLength={30} />
                      </Field>
                      <Button
                        variant="ghost"
                        plain
                        iconOnly
                        icon="trash"
                        aria-label={`${b.name || '고정 지출'} 빼기`}
                        onClick={() => setBills((list) => list.filter((x) => x.key !== b.key))}
                      />
                    </div>
                    <div className="pair">
                      <Field label="금액" error={err?.amount}>
                        <MoneyInput value={b.amount} onChange={(v) => patchBill(b.key, { amount: v })} />
                      </Field>
                      <Field label="결제일">
                        <Select value={String(b.day)} onChange={(v) => patchBill(b.key, { day: Number(v) })} options={DAY_OPTIONS} />
                      </Field>
                    </div>
                    {owners.length > 1 ? (
                      <Field label="누가 내나요?" hint="그 사람 생활비에서 나가요">
                        <Select
                          value={b.owner && owners.some((o) => o.key === b.owner) ? b.owner : owners[0]!.key}
                          onChange={(v) => patchBill(b.key, { owner: v })}
                          options={owners.map((o) => ({ value: o.key, label: `${o.name} 생활비` }))}
                        />
                      </Field>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
        <ChipGroup label="고정 지출 추가">
          {suggestions.map((s) => (
            <Chip
              key={s}
              icon="plus"
              onClick={() => setBills((list) => [...list, { key: draftKey('bill'), name: s, amount: null, day: 1 }])}
            >
              {s}
            </Chip>
          ))}
          <Chip icon="plus" onClick={() => setBills((list) => [...list, { key: draftKey('bill'), name: '', amount: null, day: 1 }])}>
            직접 추가
          </Chip>
        </ChipGroup>
      </section>

    </>
  );
}

/** 단계 아래 안내 한 줄 */
export function StepNote({ children }: { children: string }) {
  return (
    <p className="sp-note">
      <Icon name="info" size={16} />
      <span>{children}</span>
    </p>
  );
}
