/**
 * 통장 구성 (2026-12, 사용자 결정 · PLAN 1~2장).
 * - 사람마다 통장 두 개: 생활비(역할 fixed — 그 사람 생활비 항목 · 그 사람 고정비가 나가요) · 용돈(역할 allowance — 개인 지출)
 * - 함께 쓰는 통장 세 개: 월급(income, 두 사람 월급이 모두 들어오는 하나) · 이벤트(event) · 저수지(reservoir)
 * - 함께 쓰는 고정지출통장 · 저축투자통장은 없어요. 예전 시트는 열 때 저절로 정리해요 (migrateAccountModel, 다시 해도 같음)
 *
 * 지출 기록의 통장 고르기 (recordChoice): 쓴 사람의 생활비 항목이면 그 사람 생활비, 이벤트 카테고리면 이벤트, 그 밖은 그 사람 용돈.
 * '개인 돈으로 냈어요'(청구)는 늘 이벤트예요
 */
import { addMonths, isMonthActive, monthOf } from './dates';
import { accountBelongsTo } from './household';
import { directionParticle, objectParticle, withTopic } from './korean';
import { activeAccountsSorted } from './internal';
import { ledgerPeople, type LedgerPerson } from './people';
import type { Account, AccountRole, AllocationRule, Category, Favorite, FixedExpense, Id, ISODate, LedgerData, YearMonth } from './types';

const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/* ---------- 이름표 ---------- */

/** 통장 역할을 부르는 말 (지금 구성 기준). fixed 는 사람마다 있는 생활비 통장이에요 */
export const ACCOUNT_ROLE_LABEL: Record<AccountRole, string> = {
  income: '월급',
  fixed: '생활비',
  event: '이벤트',
  reservoir: '저수지',
  savings: '저축투자 (예전)',
  allowance: '용돈',
  other: '기타',
};

/** 새 통장에서 고를 수 있는 역할 (저축투자는 더 만들지 않아요. 생활비 · 용돈은 주인을 정해 만들어요) */
export const NEW_ACCOUNT_ROLES: AccountRole[] = ['income', 'fixed', 'allowance', 'event', 'reservoir', 'other'];

/** 함께 쓰는 고정지출통장(예전 구성)인지: 역할 생활비인데 주인이 없는 통장 */
export function isSharedFixedAccount(a: Pick<Account, 'role' | 'ownerName' | 'ownerEmail'>): boolean {
  return a.role === 'fixed' && !(a.ownerName ?? '').trim() && !lower(a.ownerEmail);
}

/** 사람의 생활비 통장 이름: '민지 생활비' */
export function livingAccountName(name: string): string {
  const n = name.trim();
  return n ? `${n} 생활비` : '생활비';
}

/** 사람의 용돈 통장 이름: '민지 용돈' */
export function walletAccountName(name: string): string {
  const n = name.trim();
  return n ? `${n} 용돈` : '용돈';
}

/* ---------- 사람의 통장 ---------- */

/** 사람을 가리키는 값 ('누가 썼나요'의 사람 · 가계부의 사람) */
export interface PersonRef {
  name: string;
  email: string | null;
  displayName?: string;
  /** 알고 있는 생활비 통장 (spenders 의 livingAccountId) */
  livingAccountId?: Id | null;
}

function belongs(a: Account, p: PersonRef): boolean {
  return accountBelongsTo(a, { email: p.email ?? '', name: p.name, displayName: p.displayName ?? p.name });
}

/** 사람의 생활비 · 용돈 통장 (지운 통장 · 함께 쓰는 고정지출통장 빼고). 없으면 null */
export function personAccounts(data: LedgerData, person: PersonRef | null): { living: Id | null; allowance: Id | null } {
  const list = activeAccountsSorted(data);
  if (!person) return { living: null, allowance: null };
  const known = person.livingAccountId ? list.find((a) => a.id === person.livingAccountId && a.role === 'fixed') : undefined;
  const living = known ?? list.find((a) => a.role === 'fixed' && !isSharedFixedAccount(a) && belongs(a, person));
  // 생활비 통장 주인 이름으로도 찾아요 (멤버가 아닌 사람: 'acc:<통장id>')
  const ownerName = (living?.ownerName ?? '').trim();
  const allowance =
    list.find((a) => a.role === 'allowance' && belongs(a, person)) ??
    (ownerName ? list.find((a) => a.role === 'allowance' && (a.ownerName ?? '').trim() === ownerName) : undefined);
  return { living: living?.id ?? null, allowance: allowance?.id ?? null };
}

/* ---------- 지출 기록의 통장 고르기 ---------- */

/** 기록 창의 [생활비 · 용돈 · 이벤트] (저수지는 [더 보기] 안에서만) */
export type RecordChoice = 'living' | 'allowance' | 'event' | 'reservoir';

export const RECORD_CHOICE_LABEL: Record<RecordChoice, string> = {
  living: '생활비',
  allowance: '용돈',
  event: '이벤트',
  reservoir: '저수지',
};

export interface RecordAccounts {
  living: Id | null;
  allowance: Id | null;
  event: Id | null;
  reservoir: Id | null;
}

/** 쓴 사람 기준으로 고를 수 있는 통장들 */
export function recordAccountsFor(data: LedgerData, person: PersonRef | null): RecordAccounts {
  const own = personAccounts(data, person);
  const list = activeAccountsSorted(data);
  return {
    living: own.living ?? person?.livingAccountId ?? null,
    allowance: own.allowance,
    event: list.find((a) => a.role === 'event')?.id ?? null,
    reservoir: list.find((a) => a.role === 'reservoir')?.id ?? null,
  };
}

/** 이 생활비 통장에 그달 생활비 항목(예산 행)이 있는 카테고리인지. 카테고리 없는 예전 '생활비' 한 줄이 있으면 모두 생활비 */
export function isLivingCategoryOf(data: LedgerData, livingAccountId: Id | null, categoryId: Id | null, month: YearMonth): boolean {
  if (!livingAccountId) return false;
  return data.fixedExpenses.some(
    (f) =>
      !f.deleted &&
      f.kind === 'living' &&
      f.accountId === livingAccountId &&
      (f.categoryId === null || f.categoryId === categoryId) &&
      isMonthActive(month, f.startMonth, f.endMonth),
  );
}

/**
 * 처음 골라 둘 통장 (2026-12): 이벤트 카테고리 → 이벤트, 쓴 사람의 생활비 항목 → 그 사람 생활비, 그 밖 → 그 사람 용돈.
 * 고른 쪽 통장이 없으면 생활비 → 용돈 → 이벤트 순으로 있는 것
 */
export function defaultRecordChoice(
  data: LedgerData,
  accounts: RecordAccounts,
  category: Pick<Category, 'id' | 'defaultAccountRole'> | null | undefined,
  date: ISODate,
): RecordChoice {
  const want: RecordChoice =
    category?.defaultAccountRole === 'event'
      ? 'event'
      : isLivingCategoryOf(data, accounts.living, category?.id ?? null, monthOf(date))
        ? 'living'
        : 'allowance';
  return accounts[want] ? want : (['living', 'allowance', 'event'] as const).find((c) => accounts[c]) ?? want;
}

/** 고른 것의 통장 id */
export function recordChoiceAccount(accounts: RecordAccounts, choice: RecordChoice): Id | null {
  return accounts[choice];
}

/** 통장 id 가 어느 고르기인지 (아니면 null = 다른 통장) */
export function recordChoiceOf(accounts: RecordAccounts, accountId: Id | null | undefined): RecordChoice | null {
  if (!accountId) return null;
  return (['living', 'allowance', 'event', 'reservoir'] as const).find((c) => accounts[c] === accountId) ?? null;
}

/* ---------- 예전 시트 자동 정리 ---------- */

export interface AccountModelMigration {
  /** 새로 만들거나 바꾼 통장 (닫은 통장 포함) */
  accounts: Account[];
  /** 통장을 옮긴 고정비 · 생활비 항목, 둘로 나눈 생활비 항목의 새 행 */
  fixedExpenses: FixedExpense[];
  /** 받는 통장을 바꾸거나 끝낸 배분 */
  rules: AllocationRule[];
  /** 닫은 통장을 가리키던 즐겨찾기 (통장을 비워 누른 사람의 생활비로) */
  favorites: Favorite[];
  /** 한 번 보여 줄 알림 (바뀐 게 없으면 null) */
  notice: string | null;
}

/** 배분을 끝내요: 이번 달 전에 시작했으면 지난달까지, 아니면 지운 표시 (행은 지우지 않아요) */
function endRule(r: AllocationRule, month: YearMonth): AllocationRule {
  const prev = addMonths(month, -1);
  if (r.startMonth > prev) return { ...r, deleted: true };
  return { ...r, endMonth: r.endMonth !== null && r.endMonth < prev ? r.endMonth : prev };
}

/**
 * 예전 통장 구성을 지금 구성으로 (2026-12). 함께 쓰는 가계부만, 다시 해도 같음 (두 번째는 빈 목록). 행은 지우지 않아요.
 *
 * 1) 함께 쓰는 고정지출통장(주인 없는 생활비 통장): 고정비 · 할부 · 생활비 항목을 주인의 생활비 통장으로 옮기고 통장은 닫아요(지운 표시).
 *    주인 = 이름에 사람 이름이 든 사람 → 받는 사람 이메일(targetEmail) → 로그인한 사람 → 첫 사람.
 *    생활비 통장이 없는 사람은 '<이름> 생활비'를 만들어요. 그 통장으로 가던 배분은 고정비를 가장 많이 받은 사람의 생활비로 보내요.
 *    지난 기록(지출 · 이체)은 그 통장에 그대로 둬요 — 지난 잔액 · 내역이 바뀌지 않게. 이번 달 전에 시작한 생활비 항목은
 *    지난달까지로 끝내고 이번 달부터 새 통장에 같은 항목을 만들어요 (지난 달 생활비 보기도 그대로)
 * 2) 저축투자통장: 닫고(지운 표시), 그 통장으로 가던 배분은 저수지로 — 같은 날 저수지로 '나머지 전부'가 있으면 그 배분이 받으니 끝내고,
 *    없으면 받는 통장을 저수지로 바꿔요 (저수지가 없으면 끝내요). 지난 기록은 그대로
 * 3) 아직 돌려주지 않은 예전 청구(생활비 · 저수지에 적은 것)는 그대로 둬요: 돌려줄 때는 이미 이벤트통장에서 주고(claimPayAccountId),
 *    통장을 바꾸면 그달 생활비 계산이 달라져요
 */
export function migrateAccountModel(data: LedgerData, opts: { today: ISODate; selfEmail?: string | null }): AccountModelMigration {
  const out: AccountModelMigration = { accounts: [], fixedExpenses: [], rules: [], favorites: [], notice: null };
  if (data.settings.kind !== 'shared') return out;
  const month = monthOf(opts.today);
  const live = data.accounts.filter((a) => !a.deleted);
  const sharedFixed = live.filter(isSharedFixedAccount);
  const savings = live.filter((a) => a.role === 'savings');
  if (sharedFixed.length === 0 && savings.length === 0) return out;

  const accounts = new Map<Id, Account>();
  const rules = new Map<Id, AllocationRule>();
  const ruleOf = (r: AllocationRule) => rules.get(r.id) ?? r;
  let order = data.accounts.reduce((m, a) => Math.max(m, a.order), -1);
  const notes: string[] = [];

  if (sharedFixed.length > 0) {
    const people = ledgerPeople(data);
    const self = people.find((p) => lower(p.email) === lower(opts.selfEmail)) ?? people[0] ?? null;
    /** 사람의 생활비 통장 (없으면 만들어요) */
    const livingOf = (p: LedgerPerson): Id => {
      const has = personAccounts(data, { name: p.name, email: p.email, displayName: p.displayName }).living;
      if (has) return has;
      const id = `living:${lower(p.email)}`;
      if (!accounts.has(id)) {
        order += 1;
        accounts.set(id, {
          id,
          name: livingAccountName(p.name),
          role: 'fixed',
          openingBalance: 0,
          openingDate: opts.today,
          order,
          ownerName: p.name,
          ownerEmail: p.email,
          deleted: false,
          payee: true,
        });
      }
      return id;
    };
    const ownerFor = (f: FixedExpense): LedgerPerson | null => {
      const byName = people.filter((p) => [p.name, p.displayName].some((n) => n.trim().length > 0 && f.name.includes(n.trim())));
      if (byName.length === 1) return byName[0]!;
      const byTarget = f.targetEmail ? people.find((p) => lower(p.email) === lower(f.targetEmail)) : undefined;
      return byTarget ?? self;
    };
    const movedTo = new Map<Id, { name: string; bills: number; living: number }>();
    for (const acc of sharedFixed) {
      const rows = data.fixedExpenses.filter(
        (f) => !f.deleted && f.accountId === acc.id && (f.endMonth === null || f.endMonth >= month),
      );
      if (rows.length > 0 && people.length === 0) continue; // 옮길 사람이 없으면 그대로 둬요
      for (const f of rows) {
        const owner = ownerFor(f)!;
        const to = livingOf(owner);
        if (f.kind === 'living' && f.startMonth < month) {
          // 지난달까지는 예전 통장의 항목 그대로, 이번 달부터 새 통장에 같은 항목
          out.fixedExpenses.push({ ...f, endMonth: addMonths(month, -1) });
          out.fixedExpenses.push({ ...f, id: `${f.id}@${month}`, accountId: to, startMonth: month });
        } else {
          out.fixedExpenses.push({ ...f, accountId: to });
        }
        const m = movedTo.get(to) ?? { name: owner.name, bills: 0, living: 0 };
        movedTo.set(to, f.kind === 'living' ? { ...m, living: m.living + 1 } : { ...m, bills: m.bills + 1 });
      }
      // 그 통장으로 가던 배분: 고정비를 가장 많이 받은 사람(없으면 나)의 생활비로. 그 통장에서 나가던 배분은 끝내요
      const main = [...movedTo.entries()].sort((a, b) => b[1].bills - a[1].bills)[0]?.[0] ?? (self ? livingOf(self) : null);
      for (const r of data.rules) {
        if (r.deleted) continue;
        if (r.toAccountId === acc.id && main) rules.set(r.id, { ...ruleOf(r), toAccountId: main });
        else if (r.fromAccountId === acc.id) rules.set(r.id, endRule(ruleOf(r), month));
      }
      accounts.set(acc.id, { ...acc, deleted: true });
    }
    const closed = sharedFixed.filter((a) => accounts.get(a.id)?.deleted);
    if (closed.length > 0) {
      const name = closed[0]!.name || '고정지출통장';
      const moved = [...movedTo.values()];
      const bills = moved.filter((m) => m.bills > 0).map((m) => `${m.bills}건을 ${m.name} 생활비로`);
      const living = moved.filter((m) => m.living > 0).map((m) => `${m.name} 생활비`);
      const what =
        bills.length > 0
          ? `고정비 ${bills.join(', ')} 옮겼어요${living.length > 0 ? ' (생활비 항목도 함께)' : ''}`
          : living.length > 0
            ? `생활비 항목을 ${living.join(', ')}${directionParticle(living[living.length - 1]!)} 옮겼어요`
            : '쓰지 않는 통장이라 닫았어요';
      notes.push(`${name}${objectParticle(name)} 정리했어요: ${what}`);
    }
  }

  if (savings.length > 0) {
    const reservoir = live.find((a) => a.role === 'reservoir') ?? null;
    let repointed = 0;
    for (const acc of savings) {
      for (const r of data.rules) {
        if (r.deleted) continue;
        if (r.toAccountId === acc.id) {
          const cur = ruleOf(r);
          const remainder =
            reservoir &&
            data.rules.some(
              (x) =>
                !x.deleted &&
                x.kind === 'remainder' &&
                x.toAccountId === reservoir.id &&
                x.fromAccountId === cur.fromAccountId &&
                x.dayOfMonth === cur.dayOfMonth &&
                isMonthActive(month, x.startMonth, x.endMonth),
            );
          rules.set(r.id, reservoir && !remainder ? { ...cur, toAccountId: reservoir.id } : endRule(cur, month));
          repointed += 1;
        } else if (r.fromAccountId === acc.id) {
          rules.set(r.id, endRule(ruleOf(r), month));
        }
      }
      accounts.set(acc.id, { ...acc, deleted: true });
    }
    const name = savings[0]!.name || '저축투자통장';
    notes.push(
      repointed > 0
        ? `${withTopic(name)} 닫고, 매달 보내던 돈은 이제 저수지로 가요 (지난 기록은 그대로예요)`
        : `${withTopic(name)} 닫았어요 (지난 기록은 그대로예요)`,
    );
  }

  // 닫은 통장을 가리키던 즐겨찾기는 통장을 비워요 (누른 사람의 생활비 · 용돈으로 골라요)
  const closedIds = new Set([...accounts.values()].filter((a) => a.deleted).map((a) => a.id));
  out.favorites = data.favorites.filter((f) => !f.deleted && f.accountId && closedIds.has(f.accountId)).map((f) => ({ ...f, accountId: null }));
  out.accounts = [...accounts.values()];
  out.rules = [...rules.values()];
  out.notice = out.accounts.length > 0 ? notes.join(' · ') : null;
  return out;
}

/** 정리 결과를 데이터에 얹어요 (화면 · 테스트용) */
export function applyAccountModelMigration(data: LedgerData, m: AccountModelMigration): LedgerData {
  const put = <T extends { id: Id }>(list: T[], rows: T[]): T[] => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const known = new Set(list.map((r) => r.id));
    return [...list.map((r) => byId.get(r.id) ?? r), ...rows.filter((r) => !known.has(r.id))];
  };
  return {
    ...data,
    accounts: put(data.accounts, m.accounts),
    fixedExpenses: put(data.fixedExpenses, m.fixedExpenses),
    rules: put(data.rules, m.rules),
    favorites: put(data.favorites, m.favorites),
  };
}
