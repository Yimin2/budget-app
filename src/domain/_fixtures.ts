/** 테스트 전용 데이터 빌더 (index 에서 내보내지 않음) */
import type {
  Account, AccountRole, AllocationRule, Expense, FixedExpense, LedgerData, PlannedEvent, Transfer,
} from './types';

const NOW = '2026-11-01T00:00:00.000Z';
let seq = 0;
const nid = (p: string) => `${p}-${++seq}`;

export function emptyLedger(overrides: Partial<LedgerData> = {}): LedgerData {
  return {
    settings: { name: '테스트', kind: 'shared', sharedLedgerId: null, schemaVersion: 1, createdAt: '2026-01-01T00:00:00.000Z' },
    accounts: [],
    rules: [],
    transfers: [],
    fixedExpenses: [],
    events: [],
    expenses: [],
    monthEnds: [],
    categories: [],
    favorites: [],
    members: [],
    trips: [],
    incomePlans: [],
    forecasts: [],
    ...overrides,
  };
}

export function account(role: AccountRole, p: Partial<Account> = {}): Account {
  return { id: `acc-${role}`, name: role, role, openingBalance: 0, openingDate: '2026-01-01', order: 0, ownerName: null, ownerEmail: null, deleted: false, ...p };
}

export function rule(p: Partial<AllocationRule> & Pick<AllocationRule, 'fromAccountId' | 'toAccountId' | 'amount'>): AllocationRule {
  return { id: nid('rule'), dayOfMonth: 1, startMonth: '2026-01', endMonth: null, deleted: false, ...p };
}

export function transfer(p: Partial<Transfer> & Pick<Transfer, 'date' | 'amount'>): Transfer {
  return {
    id: nid('tr'), kind: 'transfer', fromAccountId: null, toAccountId: null, status: 'done', ruleId: null, memo: '',
    author: 'a@x', createdAt: NOW, updatedAt: NOW, deleted: false, ...p,
  };
}

export function expense(p: Partial<Expense> & Pick<Expense, 'date' | 'amount' | 'accountId'>): Expense {
  return {
    id: nid('ex'), categoryId: null, memo: '', eventId: null, fixedExpenseId: null, author: 'a@x',
    createdAt: NOW, updatedAt: NOW, deleted: false, ...p,
  };
}

export function fixed(p: Partial<FixedExpense> & Pick<FixedExpense, 'amount' | 'accountId' | 'kind'>): FixedExpense {
  return {
    id: nid('fx'), name: '고정', categoryId: null, dayOfMonth: p.kind === 'living' ? null : 1, targetEmail: null, spread: 'daily',
    startMonth: '2026-01', endMonth: null, deleted: false, ...p,
  };
}

export function event(p: Partial<PlannedEvent> & Pick<PlannedEvent, 'date' | 'amount' | 'accountId'>): PlannedEvent {
  return {
    id: nid('ev'), name: '일정', categoryId: null, status: 'planned', repeat: 'none', memo: '', author: 'a@x',
    createdAt: NOW, updatedAt: NOW, deleted: false, ...p,
  };
}

/** 사용자가 실제로 적은 일본 여행 지출 (트레일링 빈칸 그대로) */
export const JAPAN_SAMPLE = `11월 25일 수
롯데리아 13900원
음료 5400원
패밀리마트 1400원
오니기리 14400원
해리포터 만드라고라 18600원
마트 11300원
츠케맨 22200원
패밀리마트 8400원

26일 목
디즈니 버스비 17000원
프로즌 저니 43000원
점심 28700원
언니 선물 20510원
몬자 55240원
편의점 5200원
팝콘 400엔

27일 금
편의점 10400원
타코야끼 7700원
편의점 2800원
도시락 13500원
카레 30400원
편의점 5600원
유자된장 및 선물 2300엔
어묵 840엔
쑥덕 150엔
딸기모찌 600엔
게임 400엔

28일 토
편의점 1600원
도쿄핸즈 4800원
도쿄핸즈 6400원
도쿄핸즈 13000원
도쿄핸즈 600엔
디즈니 스토어 48300원
디즈니 스토어 6000원
돈키호테 270000원
규카츠 52100원
음료 2900원
아이스커피 400엔
`;
