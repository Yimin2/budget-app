'use client';

import { useMemo, useState } from 'react';
import {
  defaultRecordChoice, recordAccountsFor, recordChoiceAccount, recordChoiceOf, withTopic,
  type Category, type Id, type ISODate, type PersonRef, type RecordAccounts, type RecordChoice,
} from '@/domain';
import { useLedger } from '@/state';

const NONE: RecordAccounts = { living: null, allowance: null, event: null, reservoir: null };

export interface RecordChoiceState {
  /** 쓴 사람 기준으로 고를 수 있는 통장 */
  accounts: RecordAccounts;
  /** 지금 고른 쪽 */
  choice: RecordChoice;
  /** 직접 고르기 (이후로는 카테고리를 바꿔도 그대로) */
  pick: (c: RecordChoice) => void;
  /** 직접 골랐는지 */
  touched: boolean;
  /** 고른 쪽의 통장 (없으면 null) */
  accountId: Id | null;
  /** 아래 안내 */
  hint: string | undefined;
}

/**
 * 지출 기록의 [생활비 · 용돈 · 이벤트] 고르기 (2026-12).
 * 처음엔: 개인 돈(청구) → 이벤트(잠금), 여행 → 이벤트, 이벤트 카테고리 → 이벤트, 쓴 사람의 생활비 항목 → 생활비, 그 밖 → 용돈
 */
export function useRecordChoice(opts: {
  /** '누가 썼나요'의 사람 키 */
  spenderKey: string | null;
  /** 그 사람의 생활비 통장 (spenders 에서 못 찾을 때) */
  livingId: Id | null;
  category: Pick<Category, 'id' | 'name' | 'defaultAccountRole'> | null | undefined;
  date: ISODate;
  /** 개인 돈으로 냈어요 → 이벤트로 잠가요 */
  claim: boolean;
  /** 여행에 묶으면 처음엔 이벤트 */
  trip?: boolean;
  /** 처음부터 정해 둔 통장 (통장 화면에서 열었을 때 등) — 직접 고른 것으로 봐요 */
  startAccountId?: Id | null;
  /** 이 기기에서 지난번에 고른 통장. 카테고리를 고르기 전까지만 써요 */
  rememberedAccountId?: Id | null;
  /** 카테고리가 없을 때 처음 고를 쪽 (사도 돼?에서 '생활비로' 판단했을 때) */
  whenNoCategory?: RecordChoice | null;
}): RecordChoiceState {
  const ledger = useLedger();
  const data = ledger.data;
  const sp = opts.spenderKey ? ledger.spenders.find((s) => s.key === opts.spenderKey) : undefined;
  const person: PersonRef | null = sp
    ? { name: sp.name, email: sp.email, livingAccountId: sp.livingAccountId ?? opts.livingId }
    : opts.livingId
      ? { name: '', email: null, livingAccountId: opts.livingId }
      : null;
  const personKey = `${person?.name}|${person?.email}|${person?.livingAccountId}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const accounts = useMemo(() => (data ? recordAccountsFor(data, person) : NONE), [data, personKey]);
  const [picked, setPicked] = useState<RecordChoice | null>(() => recordChoiceOf(accounts, opts.startAccountId));
  const remembered = recordChoiceOf(accounts, opts.rememberedAccountId);
  const auto: RecordChoice =
    opts.trip && accounts.event
      ? 'event'
      : !opts.category && remembered
        ? remembered
        : !opts.category && opts.whenNoCategory && accounts[opts.whenNoCategory]
          ? opts.whenNoCategory
          : data
          ? defaultRecordChoice(data, accounts, opts.category, opts.date)
          : 'living';
  const choice: RecordChoice = opts.claim && accounts.event ? 'event' : picked && accounts[picked] ? picked : auto;
  const cat = opts.category?.name;
  const hint = opts.claim
    ? '개인 돈으로 낸 돈은 이벤트통장에서 돌려줘요'
    : picked
      ? undefined
      : !opts.category && remembered && choice === remembered && !opts.trip
        ? '이 기기에서 지난번에 고른 쪽이에요'
        : choice === 'event'
        ? opts.trip
          ? '여행은 이벤트통장에서 써요'
          : cat
            ? `${withTopic(cat)} 이벤트 카테고리라 이벤트로 골라 뒀어요`
            : undefined
        : choice === 'living'
          ? cat
            ? `${withTopic(cat)} 생활비 항목이라 생활비로 골라 뒀어요`
            : '생활비로 골라 뒀어요'
          : cat
            ? `${withTopic(cat)} 생활비 항목이 아니라 용돈으로 골라 뒀어요`
            : '생활비 항목을 고르면 생활비로, 아니면 용돈으로 골라 드려요';
  return {
    accounts,
    choice,
    pick: setPicked,
    touched: picked !== null,
    accountId: recordChoiceAccount(accounts, choice),
    hint,
  };
}
