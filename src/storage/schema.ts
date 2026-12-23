/**
 * 시트 구조 (PLAN.md 5장) — 탭 이름, 한글 머리글, 행 <-> 객체 변환.
 * 머리글 이름으로 열을 찾기 때문에 사용자가 시트에서 열 순서를 바꾸거나
 * 열을 추가해도 읽을 수 있다. 쓰기 값은 RAW(문자열·숫자·불리언).
 */
import type {
  AccountRole, EventStatus, FixedKind, LedgerKind, LedgerSettings, LivingSpread, MemberRole, MonthEndChoice, MonthEndFillSource, MonthEndItem, Repeat,
  RuleKind, TransferKind, TransferStatus, TripItem,
} from '@/domain/types';
import { TRIP_ITEMS, TRIP_ITEM_LABELS } from '@/domain/trips';
import { decodeBankMerchants, decodeBankPrefs, encodeBankMerchants, encodeBankPrefs } from '@/domain/bankImport';
import type { TableName, TableRows } from './types';

/** 시트에 쓰는 셀 값. 빈 셀은 '' */
export type CellValue = string | number | boolean;
/** 시트에서 읽은 셀 값 (UNFORMATTED_VALUE) */
export type RawCell = string | number | boolean | null | undefined;

export const SETTINGS_TAB = '설정';

export const TAB_NAMES: Record<TableName, string> = {
  accounts: '통장',
  rules: '월배분',
  transfers: '이체',
  fixedExpenses: '고정지출',
  events: '일정',
  expenses: '지출',
  monthEnds: '월말',
  categories: '카테고리',
  favorites: '즐겨찾기',
  members: '멤버',
  trips: '여행',
  incomePlans: '수입계획',
  forecasts: '예측기록',
  assets: '자산현황',
  budgetGroups: '예산묶음',
  budgetLines: '예산항목',
  budgetSent: '예산이체',
};

export const TABLE_NAMES: TableName[] = [
  'accounts', 'rules', 'transfers', 'fixedExpenses', 'events', 'expenses',
  'monthEnds', 'categories', 'favorites', 'members', 'trips', 'incomePlans', 'forecasts', 'assets',
  'budgetGroups', 'budgetLines', 'budgetSent',
];

/** 시트 탭 순서 (설정이 맨 앞) */
export const ALL_TABS: string[] = [SETTINGS_TAB, ...TABLE_NAMES.map((t) => TAB_NAMES[t])];

/* ---------- 셀 변환기 ---------- */

interface Codec {
  enc(v: unknown): CellValue;
  dec(c: RawCell): unknown;
}

const DAY_MS = 86_400_000;
const SHEETS_EPOCH = Date.UTC(1899, 11, 30);
const pad = (n: number) => String(n).padStart(2, '0');

function isBlank(c: RawCell): boolean {
  return c === null || c === undefined || (typeof c === 'string' && c.trim() === '');
}

function serialToDate(n: number): Date {
  return new Date(SHEETS_EPOCH + Math.round(n * DAY_MS));
}

/** '2026-01-05' / '2026/1/5' / '2026. 1. 5.' / 시리얼 숫자 → 'YYYY-MM-DD' */
export function toISODate(c: RawCell): string | null {
  if (isBlank(c)) return null;
  if (typeof c === 'number') {
    const d = serialToDate(c);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(c).trim();
  const m = /^(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${pad(Number(m[2]))}-${pad(Number(m[3]))}`;
  return s;
}

/** 가계부로 쓸 만한 연도 (시트에 숫자 11 처럼 엉뚱한 값을 넣어 1900년이 되는 것을 막는다) */
const MIN_YEAR = 2000;
const MAX_YEAR = 2999;

/**
 * '2026-01' / '2026. 1' / 시리얼 숫자 → 'YYYY-MM'. 해석할 수 없거나 연도·월이 말이 안 되면 null
 * (빈 시작월 · '2026' · 숫자 11 같은 값이 수천 개의 자동 기록을 만들지 않게)
 */
export function toYearMonth(c: RawCell): string | null {
  if (isBlank(c)) return null;
  let y: number;
  let mo: number;
  if (typeof c === 'number') {
    const d = serialToDate(c);
    y = d.getUTCFullYear();
    mo = d.getUTCMonth() + 1;
  } else {
    const m = /^(\d{4})\D+(\d{1,2})/.exec(String(c).trim());
    if (!m) return null;
    y = Number(m[1]);
    mo = Number(m[2]);
  }
  if (!Number.isFinite(y) || y < MIN_YEAR || y > MAX_YEAR || mo < 1 || mo > 12) return null;
  return `${y}-${pad(mo)}`;
}

function toTimestamp(c: RawCell): string | null {
  if (isBlank(c)) return null;
  if (typeof c === 'number') return serialToDate(c).toISOString();
  return String(c).trim();
}

function toNumber(c: RawCell): number | null {
  if (isBlank(c)) return null;
  if (typeof c === 'number') return Number.isFinite(c) ? Math.round(c) : null;
  if (typeof c === 'boolean') return c ? 1 : 0;
  const n = Number(String(c).replace(/[,\s원]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : null;
}

function toBool(c: RawCell): boolean {
  if (typeof c === 'boolean') return c;
  if (typeof c === 'number') return c !== 0;
  if (isBlank(c)) return false;
  return ['true', '1', 'y', 'yes', 'o', '예', '네', '삭제'].includes(String(c).trim().toLowerCase());
}

const str: Codec = {
  enc: (v) => (v === null || v === undefined ? '' : String(v)),
  dec: (c) => (isBlank(c) ? '' : String(c).trim()),
};
const optStr: Codec = {
  enc: (v) => (v === null || v === undefined ? '' : String(v)),
  dec: (c) => (isBlank(c) ? null : String(c).trim()),
};
const int: Codec = {
  enc: (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0),
  dec: (c) => toNumber(c) ?? 0,
};
const optInt: Codec = {
  enc: (v) => (typeof v === 'number' && Number.isFinite(v) ? v : ''),
  dec: (c) => toNumber(c),
};
/** 나중에 더한 숫자 칸: 빈 칸은 없음(undefined) */
const addedInt: Codec = { enc: optInt.enc, dec: (c) => toNumber(c) ?? undefined };
const bool: Codec = { enc: (v) => v === true, dec: toBool };
/** '예' 또는 빈 칸인 표시 칸 (나중에 더한 열). 빈 칸 · 모르는 값은 없음(undefined), 쓸 때는 true 만 '예' */
const yesFlag: Codec = {
  enc: (v) => (v === true ? '예' : ''),
  dec: (c) => (toBool(c) || (typeof c === 'string' && c.trim() === '예외') ? true : undefined),
};
/** 카테고리 '숨김' 칸: '예' · TRUE · '숨김'이면 숨김, 빈 칸 · 모르는 값은 보임(없음). 쓸 때는 '예' 또는 빈 칸 */
const hiddenFlag: Codec = {
  enc: (v) => (v === true ? '예' : ''),
  dec: (c) => (toBool(c) || (typeof c === 'string' && c.trim() === '숨김') ? true : undefined),
};
const date: Codec = { enc: (v) => (v ? String(v) : ''), dec: (c) => toISODate(c) ?? '' };
/**
 * 음력 월-일 칸 (일정 '음력', 나중에 더한 열). 쓸 때는 'MM-DD'. 읽을 때는 '8-15' · '08/15' · '8월 15일' · '음 8.15' ·
 * 날짜('2026-08-15', 시트가 '8-15' 를 날짜로 바꾼 시리얼 숫자 포함)에서 월 · 일만. 빈 칸 · 말이 안 되는 값은 없음(양력)
 */
export function toLunarMonthDay(c: RawCell): string | undefined {
  if (isBlank(c) || typeof c === 'boolean') return undefined;
  let mo: number;
  let d: number;
  if (typeof c === 'number') {
    const date = serialToDate(c);
    mo = date.getUTCMonth() + 1;
    d = date.getUTCDate();
  } else {
    const s = String(c).trim();
    const full = /^(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(s);
    const short = full ? null : /(\d{1,2})\D+(\d{1,2})/.exec(s);
    const m = full ? [full[2], full[3]] : short ? [short[1], short[2]] : null;
    if (!m) return undefined;
    mo = Number(m[0]);
    d = Number(m[1]);
  }
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 30)) return undefined;
  return `${pad(mo)}-${pad(d)}`;
}
const lunarMonthDay: Codec = {
  enc: (v) => (typeof v === 'string' ? (toLunarMonthDay(v) ?? '') : ''),
  dec: toLunarMonthDay,
};
/** 빈 셀 · 날짜가 아닌 값은 null */
const optDate: Codec = {
  enc: (v) => (v ? String(v) : ''),
  dec: (c) => {
    const d = toISODate(c);
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  },
};
const month: Codec = { enc: (v) => (v ? String(v) : ''), dec: (c) => toYearMonth(c) ?? '' };
const optMonth: Codec = { enc: (v) => (v ? String(v) : ''), dec: (c) => toYearMonth(c) };
const ts: Codec = { enc: (v) => (v ? String(v) : ''), dec: (c) => toTimestamp(c) ?? '' };
const optTs: Codec = { enc: (v) => (v ? String(v) : ''), dec: (c) => toTimestamp(c) };
/** 나중에 더한 글 칸: 빈 칸 = 없음(undefined). 계좌번호처럼 숫자만 있어도 글로 읽어요 */
const optText: Codec = {
  enc: (v) => (v === null || v === undefined ? '' : String(v)),
  dec: (c) => (isBlank(c) ? undefined : String(c).trim()),
};
/** 나중에 더한 시각 칸: 빈 칸 = 없음(undefined) */
const optStamp: Codec = { enc: (v) => (v ? String(v) : ''), dec: (c) => (isBlank(c) ? undefined : (toTimestamp(c) ?? undefined)) };

/** 월말 항목 키: 사람별 생활비 통장이면 '<통장id>|<카테고리id>', 아니면 '<카테고리id>' ('' = 카테고리 없는 묶음) */
const ITEM_SEP = '|';

/**
 * 월말 항목별 남은 돈 <-> JSON 객체 {"카테고리id": 금액, "": 금액(카테고리 없는 묶음), "통장id|카테고리id": 금액}.
 * 빈 셀 · 읽을 수 없는 값은 null (예전 기록: 항목 구분 없음). 통장이 없는 키는 첫 생활비 통장의 항목으로 본다
 */
const monthEndItems: Codec = {
  enc: (v) => {
    if (!Array.isArray(v) || v.length === 0) return '';
    const obj: Record<string, number> = {};
    for (const it of v as MonthEndItem[]) {
      const k = it.accountId ? `${it.accountId}${ITEM_SEP}${it.categoryId ?? ''}` : (it.categoryId ?? '');
      obj[k] = (obj[k] ?? 0) + it.leftover;
    }
    return JSON.stringify(obj);
  },
  dec: (c) => {
    if (isBlank(c) || typeof c !== 'string') return null;
    try {
      const parsed: unknown = JSON.parse(c);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const out: MonthEndItem[] = [];
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        const n = typeof v === 'number' ? v : toNumber(v as RawCell);
        if (n === null || !Number.isFinite(n)) continue;
        const sep = k.indexOf(ITEM_SEP);
        const acc = sep >= 0 ? k.slice(0, sep).trim() : '';
        const cat = (sep >= 0 ? k.slice(sep + 1) : k).trim();
        out.push({ categoryId: cat === '' ? null : cat, leftover: Math.round(n), ...(acc ? { accountId: acc } : {}) });
      }
      return out.length > 0 ? out : null;
    } catch {
      return null;
    }
  },
};

/** 나중에 더한 항목별 칸 (넘긴항목 · 안넘긴항목): 빈 칸 = 없음(undefined) */
const optMonthEndItems: Codec = { enc: monthEndItems.enc, dec: (c) => monthEndItems.dec(c) ?? undefined };

/* 여행 항목 (코드 ↔ 한글: 항공 · 숙박 · 교통 · 식비 · 투어 · 쇼핑 · 기타) */
const TRIP_ITEM_CODES = TRIP_ITEMS;
function tripItemOf(raw: string): TripItem | null {
  const k = raw.replace(/\s/g, '');
  if (!k) return null;
  for (const code of TRIP_ITEM_CODES) if (code === k.toLowerCase() || TRIP_ITEM_LABELS[code] === k) return code;
  return null;
}

/** 지출의 여행 항목. 빈 셀 · 모르는 값은 null (기타로 센다) */
const tripItem: Codec = {
  enc: (v) => (typeof v === 'string' && v in TRIP_ITEM_LABELS ? TRIP_ITEM_LABELS[v as TripItem] : ''),
  dec: (c) => (isBlank(c) ? null : tripItemOf(String(c))),
};

/**
 * 여행 항목별 예산 <-> JSON {"항공": 600000, "숙박": 400000}. 읽을 때는 코드 키(flight)도 받는다.
 * 빈 셀 · 읽을 수 없는 값은 {} (항목 예산 없음)
 */
const tripItems: Codec = {
  enc: (v) => {
    if (!v || typeof v !== 'object') return '';
    const obj: Record<string, number> = {};
    for (const code of TRIP_ITEM_CODES) {
      const n = (v as Record<string, unknown>)[code];
      if (typeof n === 'number' && Number.isFinite(n) && n > 0) obj[TRIP_ITEM_LABELS[code]] = Math.round(n);
    }
    return Object.keys(obj).length > 0 ? JSON.stringify(obj) : '';
  },
  dec: (c) => {
    const out: Partial<Record<TripItem, number>> = {};
    if (isBlank(c) || typeof c !== 'string') return out;
    try {
      const parsed: unknown = JSON.parse(c);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        const code = tripItemOf(k);
        const n = typeof v === 'number' ? Math.round(v) : toNumber(v as RawCell);
        if (code && n !== null && Number.isFinite(n) && n > 0) out[code] = n;
      }
    } catch {
      // 읽을 수 없는 값은 항목 예산 없음
    }
    return out;
  },
};

/** 예산 묶음의 받는 통장 <-> JSON {"이름": "은행 계좌번호"}. JSON 이라 번호 앞 0 도 그대로 남아요. 빈 셀 · 읽을 수 없는 값은 {} */
const accountTexts: Codec = {
  enc: (v) => {
    if (!v || typeof v !== 'object') return '';
    const entries = Object.entries(v as Record<string, unknown>).filter(([, t]) => typeof t === 'string' && t.trim() !== '');
    return entries.length > 0 ? JSON.stringify(Object.fromEntries(entries)) : '';
  },
  dec: (c) => {
    if (isBlank(c) || typeof c !== 'string') return {};
    try {
      const parsed: unknown = JSON.parse(c);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return Object.fromEntries(Object.entries(parsed).filter(([, t]) => typeof t === 'string' && t.trim() !== ''));
    } catch {
      return {};
    }
  },
};

/** 예산 항목의 이번 달만 금액 <-> JSON {"2026-12": 70000}. 빈 셀 · 읽을 수 없는 값은 {} */
const monthAmounts: Codec = {
  enc: (v) => {
    if (!v || typeof v !== 'object') return '';
    const obj: Record<string, number> = {};
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
      if (/^\d{4}-\d{2}$/.test(k) && typeof n === 'number' && Number.isFinite(n) && n >= 0) obj[k] = Math.round(n);
    }
    return Object.keys(obj).length > 0 ? JSON.stringify(obj) : '';
  },
  dec: (c) => {
    const out: Record<string, number> = {};
    if (isBlank(c) || typeof c !== 'string') return out;
    try {
      const parsed: unknown = JSON.parse(c);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        const n = typeof v === 'number' ? Math.round(v) : toNumber(v as RawCell);
        if (/^\d{4}-\d{2}$/.test(k) && n !== null && Number.isFinite(n) && n >= 0) out[k] = n;
      }
    } catch {
      // 읽을 수 없는 값은 없음
    }
    return out;
  },
};

/** 코드값 <-> 한글 표시값. 읽을 때는 한글·코드 둘 다 받는다 (aliases: 예전에 쓰던 한글 표시값) */
function enumCodec<T extends string>(labels: Record<T, string>, fallback: T, aliases: Record<string, T> = {}): Codec {
  const reverse = new Map<string, T>();
  for (const [label, code] of Object.entries(aliases) as [string, T][]) reverse.set(label.replace(/\s/g, ''), code);
  for (const [code, label] of Object.entries(labels) as [T, string][]) {
    reverse.set(label.replace(/\s/g, ''), code);
    reverse.set(code.toLowerCase(), code);
  }
  return {
    enc: (v) => labels[v as T] ?? labels[fallback],
    dec: (c) => {
      if (isBlank(c)) return fallback;
      const s = String(c).replace(/\s/g, '');
      return reverse.get(s) ?? reverse.get(s.toLowerCase()) ?? fallback;
    },
  };
}

/** 멤버 공유 여부: 빈 칸 = 공유됨 (예전 탭 · 사람이 지운 칸). '아니오' 같은 분명한 부정만 공유 안 됨 */
const NOT_SHARED = new Set(['아니오', '아니요', '아님', 'no', 'n', 'false', '0', 'x']);
const sharedFlag: Codec = {
  enc: (v) => (v === false ? '아니오' : '예'),
  dec: (c) => {
    if (typeof c === 'boolean') return c;
    if (typeof c === 'number') return c !== 0;
    if (isBlank(c)) return true;
    return !NOT_SHARED.has(String(c).replace(/\s/g, '').toLowerCase());
  },
};

export const MEMBER_ROLE_CELL_LABELS: Record<MemberRole, string> = {
  owner: '소유자', writer: '편집자', commenter: '댓글 작성자', reader: '뷰어',
};
/** 멤버 드라이브 권한. 빈 칸 · 모르는 값은 null. '보기 전용' · '댓글' 도 읽는다 */
const memberRole: Codec = {
  enc: (v) => (typeof v === 'string' && v in MEMBER_ROLE_CELL_LABELS ? MEMBER_ROLE_CELL_LABELS[v as MemberRole] : ''),
  dec: (c) => {
    if (isBlank(c)) return null;
    const k = String(c).replace(/\s/g, '').toLowerCase();
    for (const [code, label] of Object.entries(MEMBER_ROLE_CELL_LABELS) as [MemberRole, string][]) {
      if (k === code || k === label.replace(/\s/g, '')) return code;
    }
    if (k === '보기전용' || k === 'viewer') return 'reader';
    if (k === '댓글' || k === '댓글가능') return 'commenter';
    if (k === 'organizer' || k === 'fileorganizer') return 'writer';
    return null;
  },
};

/** 통장 역할 (2026-12: fixed 는 사람마다 있는 생활비 통장. 예전 시트의 '고정지출'도 그대로 읽어요) */
export const ROLE_LABELS: Record<AccountRole, string> = {
  income: '수입', fixed: '생활비', event: '이벤트', reservoir: '저수지',
  savings: '저축투자', allowance: '용돈', other: '기타',
};
export const TRANSFER_KIND_LABELS: Record<TransferKind, string> = { income: '수입', transfer: '이체', adjustment: '조정' };
export const TRANSFER_STATUS_LABELS: Record<TransferStatus, string> = { done: '완료', planned: '예정' };
export const FIXED_KIND_LABELS: Record<FixedKind, string> = { bill: '일반', living: '생활비', allowance: '용돈', installment: '할부' };
export const EVENT_STATUS_LABELS: Record<EventStatus, string> = { planned: '예정', done: '완료', canceled: '취소' };
export const REPEAT_LABELS: Record<Repeat, string> = { none: '없음', monthly: '매월', yearly: '매년' };
/** 그대로 = 보낸 돈 없이 남은 돈을 생활비 통장에 둔 달 (2026-12, 안 넘긴 항목) */
export const MONTH_END_LABELS: Record<MonthEndChoice, string> = { pending: '미정', reservoir: '저수지', carryover: '이월', allowance: '용돈', keep: '그대로' };
export const LEDGER_KIND_LABELS: Record<LedgerKind, string> = { shared: '공용', personal: '개인' };
/** 생활비 항목 쓰는 방식. 빈 셀은 하루 (예전 생활비 한 줄도 지금처럼 하루에 나눠 써요) */
export const SPREAD_LABELS: Record<LivingSpread, string> = { daily: '하루', monthly: '한달' };
/** 매달 배분 방식. 빈 셀은 고정 (예전 배분은 모두 정한 금액) */
export const RULE_KIND_LABELS: Record<RuleKind, string> = { fixed: '고정', remainder: '나머지', auto: '자동' };

const role = enumCodec(ROLE_LABELS, 'other', { 고정지출: 'fixed' });
const budgetKind = enumCodec({ out: '보내기', in: '들어오는 돈' } as Record<'out' | 'in', string>, 'out', { 수입: 'in' });
/** 저축 · 지출 (비어 있으면 null: 이름으로 셈해요) */
const savingFlag: Codec = {
  enc: (v) => (v === true ? '저축' : v === false ? '지출' : ''),
  dec: (c) => {
    const t = isBlank(c) ? '' : String(c).trim();
    return t === '저축' ? true : t === '지출' ? false : null;
  },
};
const budgetSection = enumCodec({ fixed: '고정비', spend: '쓸 돈' } as Record<'fixed' | 'spend', string>, 'spend');

/** 월말 '채운곳' 칸: 저수지 · 용돈. 빈 칸 · 모르는 값 = 없음 (채운 항목 없음) */
export const FILL_SOURCE_LABELS: Record<MonthEndFillSource, string> = { reservoir: '저수지', allowance: '용돈' };
const fillSource: Codec = {
  enc: (v) => (typeof v === 'string' && v in FILL_SOURCE_LABELS ? FILL_SOURCE_LABELS[v as MonthEndFillSource] : ''),
  dec: (c) => {
    if (isBlank(c)) return undefined;
    const t = String(c).replace(/\s/g, '');
    return (Object.keys(FILL_SOURCE_LABELS) as MonthEndFillSource[]).find((k) => k === t.toLowerCase() || FILL_SOURCE_LABELS[k] === t);
  },
};

/* 생활비 쓰는 날 (PLAN 4-1). 나중에 더한 열이라 빈 칸 = 매일 · 공휴일 포함 · 주 N회 없음 (없는 값으로 읽는다) */
const DAY_CHARS = ['일', '월', '화', '수', '목', '금', '토'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
function sortedDays(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const set = new Set(v.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6));
  if (set.size === 0 || set.size === 7) return null;
  return [...set].sort((a, b) => a - b);
}
/** 쓰는날: 매일 | 평일 | 주말 | 요일:월화수목금. 빈 칸 · 매일 · 모르는 값 = 매일 */
export const useDaysCodec: Codec = {
  enc: (v) => {
    const days = sortedDays(v);
    if (!days) return '';
    const key = days.join(',');
    if (key === '1,2,3,4,5') return '평일';
    if (key === '0,6') return '주말';
    return `요일:${WEEK_ORDER.filter((d) => days.includes(d)).map((d) => DAY_CHARS[d]).join('')}`;
  },
  dec: (c) => {
    if (isBlank(c)) return undefined;
    const s = String(c).replace(/\s/g, '');
    if (s === '평일') return [1, 2, 3, 4, 5];
    if (s === '주말') return [0, 6];
    const m = /^요일[:：]?(.+)$/.exec(s);
    if (!m) return undefined;
    const days = [...m[1]!].map((ch) => DAY_CHARS.indexOf(ch)).filter((d) => d >= 0);
    return sortedDays(days) ?? undefined;
  },
};
/** 공휴일빼기: 예 / 아니오. 빈 칸 = 없음(아니오) */
export const skipHolidaysCodec: Codec = {
  enc: (v) => (v === true ? '예' : v === false ? '아니오' : ''),
  dec: (c) => (isBlank(c) ? undefined : toBool(c)),
};
/** 주N회: 1~7. 빈 칸 · 그 밖의 값 = 없음 */
export const perWeekCodec: Codec = {
  enc: (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 7 ? v : ''),
  dec: (c) => {
    const n = toNumber(c);
    return n !== null && n >= 1 && n <= 7 ? n : undefined;
  },
};

/** 고정비 시작일 · 종료일 (PLAN 4-15). 나중에 더한 열이라 빈 칸 · 날짜가 아닌 값 = 없음 (없는 값으로 읽는다) */
const laterDate: Codec = {
  enc: (v) => (v ? String(v) : ''),
  dec: (c) => {
    const d = toISODate(c);
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined;
  },
};

/**
 * 고정비 세부 항목 <-> JSON [{"이름":"목장","금액":40000,"시작일":"2026-12-01","종료일":"2027-03-31"}].
 * 읽을 때는 코드 키(name · amount · startDate · endDate)도 받는다. 빈 칸 · 읽을 수 없는 값 · 빈 목록 = 없음
 */
export const subItemsCodec: Codec = {
  enc: (v) => {
    if (!Array.isArray(v) || v.length === 0) return '';
    const list = v
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .map((x) => {
        const o: Record<string, unknown> = { 이름: String(x.name ?? '').trim(), 금액: Math.round(Number(x.amount) || 0) };
        if (typeof x.startDate === 'string' && x.startDate) o['시작일'] = x.startDate;
        if (typeof x.endDate === 'string' && x.endDate) o['종료일'] = x.endDate;
        return o;
      });
    return list.length > 0 ? JSON.stringify(list) : '';
  },
  dec: (c) => {
    if (isBlank(c) || typeof c !== 'string') return undefined;
    try {
      const parsed: unknown = JSON.parse(c);
      if (!Array.isArray(parsed)) return undefined;
      const out: { name: string; amount: number; startDate?: string; endDate?: string }[] = [];
      for (const x of parsed) {
        if (!x || typeof x !== 'object') continue;
        const o = x as Record<string, unknown>;
        const name = String(o['이름'] ?? o.name ?? '').trim();
        const amount = toNumber((o['금액'] ?? o.amount) as RawCell);
        if (!name || amount === null || amount < 0) continue;
        const start = toISODate((o['시작일'] ?? o.startDate) as RawCell);
        const end = toISODate((o['종료일'] ?? o.endDate) as RawCell);
        out.push({
          name,
          amount,
          ...(start && /^\d{4}-\d{2}-\d{2}$/.test(start) ? { startDate: start } : {}),
          ...(end && /^\d{4}-\d{2}-\d{2}$/.test(end) ? { endDate: end } : {}),
        });
      }
      return out.length > 0 ? out : undefined;
    } catch {
      return undefined;
    }
  },
};

/** 소수 칸 (수익률 · 금리 %). 빈 칸 · 숫자가 아닌 값 = null, 소수 둘째 자리까지 */
const optDecimal: Codec = {
  enc: (v) => (typeof v === 'number' && Number.isFinite(v) ? v : ''),
  dec: (c) => {
    if (isBlank(c) || typeof c === 'boolean') return null;
    const n = typeof c === 'number' ? c : Number(String(c).replace(/[,\s%]/g, ''));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  },
};
/** 자산현황 구분: 자산 · 부채 · 투자. 빈 칸 · 모르는 값 = 자산 */
const assetGroup: Codec = {
  enc: (v) => (v === '부채' || v === '투자' ? v : '자산'),
  dec: (c) => {
    const s = isBlank(c) ? '' : String(c).replace(/\s/g, '');
    return s === '부채' || s === '투자' ? s : '자산';
  },
};

/* ---------- 탭 정의 ---------- */

export interface ColumnDef {
  field: string;
  header: string;
  /** 사용자가 바꿔 쓸 수 있는 다른 머리글 */
  aliases?: string[];
  codec: Codec;
}

export interface TableSchema {
  table: TableName;
  tab: string;
  /** 키 필드 (id / month / email) */
  key: string;
  columns: ColumnDef[];
}

const c = (field: string, header: string, codec: Codec, aliases?: string[]): ColumnDef => ({ field, header, codec, aliases });
const audit = [
  c('author', '작성자', str),
  c('createdAt', '생성일시', ts),
  c('updatedAt', '수정일시', ts),
  c('deleted', '삭제됨', bool, ['삭제']),
];

export const SCHEMAS: { [T in TableName]: TableSchema } = {
  accounts: {
    table: 'accounts', tab: TAB_NAMES.accounts, key: 'id',
    columns: [
      c('id', 'id', str), c('name', '이름', str), c('role', '역할', role),
      c('openingBalance', '시작잔액', int), c('openingDate', '시작일', date),
      c('order', '순서', int),
      c('ownerName', '주인', optStr, ['명의']), c('ownerEmail', '주인이메일', optStr),
      c('deleted', '삭제됨', bool, ['삭제']),
      // 은행 · 계좌번호 ('오늘 보낼 돈'). 나중에 더한 열이라 빈 칸 = 없음
      c('bank', '은행', optText), c('accountNumber', '계좌번호', optText, ['계좌']),
      // 보낼 곳 (잔액 관리 안 함, 2026-11). 나중에 더한 열이라 빈 칸 = 통장
      c('payee', '보낼곳', yesFlag),
      // 뱅크샐러드 자산현황에서 이은 통장 이름 (2026-12-09). 나중에 더한 열이라 빈 칸 = 잇지 않음
      c('bankAsset', '뱅크샐러드통장', optText),
    ],
  },
  rules: {
    table: 'rules', tab: TAB_NAMES.rules, key: 'id',
    columns: [
      c('id', 'id', str), c('fromAccountId', '출금통장', str), c('toAccountId', '입금통장', str),
      c('amount', '금액', int), c('dayOfMonth', '이체일', int),
      c('startMonth', '시작월', month), c('endMonth', '종료월', optMonth),
      c('deleted', '삭제됨', bool, ['삭제']),
      // 방식 (PLAN 4-13). 나중에 더한 열이라 빈 칸 = 고정(정한 금액)
      c('kind', '방식', enumCodec(RULE_KIND_LABELS, 'fixed'), ['배분방식']),
      // 금액 확인 필요 (용돈 배분 되돌리기, 4-7). 나중에 더한 열이라 빈 칸 = 확인할 것 없음
      c('needsReview', '확인필요', yesFlag),
      // 은행 자동이체로 보내는 배분. 나중에 더한 열이라 빈 칸 = 직접 보내요
      c('autoDebit', '자동이체', yesFlag),
    ],
  },
  transfers: {
    table: 'transfers', tab: TAB_NAMES.transfers, key: 'id',
    columns: [
      c('id', 'id', str), c('date', '날짜', date),
      c('kind', '종류', enumCodec(TRANSFER_KIND_LABELS, 'transfer')),
      c('fromAccountId', '출금통장', optStr), c('toAccountId', '입금통장', optStr),
      c('amount', '금액', int), c('status', '상태', enumCodec(TRANSFER_STATUS_LABELS, 'done')),
      c('ruleId', '월배분id', optStr), c('memo', '메모', str),
      ...audit,
      // '오늘 보낼 돈'에서 보냈다고 표시한 시각. 나중에 더한 열이라 빈 칸 = 아직
      c('sentAt', '보냄', optStamp),
    ],
  },
  fixedExpenses: {
    table: 'fixedExpenses', tab: TAB_NAMES.fixedExpenses, key: 'id',
    columns: [
      c('id', 'id', str), c('name', '이름', str), c('amount', '금액', int),
      c('accountId', '통장', str), c('categoryId', '카테고리', optStr),
      c('dayOfMonth', '결제일', optInt), c('kind', '종류', enumCodec(FIXED_KIND_LABELS, 'bill')),
      c('targetEmail', '대상', optStr), c('startMonth', '시작월', month), c('endMonth', '종료월', optMonth),
      c('spread', '나눠쓰기', enumCodec(SPREAD_LABELS, 'daily'), ['쓰는방식']),
      c('deleted', '삭제됨', bool, ['삭제']),
      // 할부. 나중에 더한 열이라 빈 칸 = 1회차부터 · 전체 회차는 종료월로
      c('installmentNo', '할부회차', optInt, ['시작회차']), c('installmentCount', '할부개월', optInt, ['전체회차']),
      // 메모. 나중에 더한 열이라 빈 칸 = 메모 없음 (없는 값으로 읽는다)
      c('memo', '메모', { enc: str.enc, dec: (cell) => (isBlank(cell) ? undefined : String(cell).trim()) }),
      // 생활비 쓰는 날 (PLAN 4-1). 나중에 더한 열이라 빈 칸 = 매일 (예전 계산과 같다)
      c('useDays', '쓰는날', useDaysCodec), c('skipHolidays', '공휴일빼기', skipHolidaysCodec),
      c('perWeek', '주N회', perWeekCodec, ['주몇회']),
      // 고정비 시작일 · 해지일 · 세부 항목 (PLAN 4-15). 나중에 더한 열이라 빈 칸 = 없음 (시작월 · 종료월 · 금액으로 셈)
      c('startDate', '시작일', laterDate), c('endDate', '종료일', laterDate, ['해지일', '만기일']),
      c('subItems', '세부', subItemsCodec, ['세부항목']),
      // 생활비 '이 달만 다른 금액' (PLAN 4-1). 나중에 더한 열이라 빈 칸 = 평소 행
      c('override', '이달만', yesFlag, ['이달만다른금액']),
    ],
  },
  events: {
    table: 'events', tab: TAB_NAMES.events, key: 'id',
    columns: [
      c('id', 'id', str), c('date', '날짜', date), c('name', '이름', str),
      c('amount', '예상금액', int, ['금액']), c('accountId', '통장', str), c('categoryId', '카테고리', optStr),
      c('status', '상태', enumCodec(EVENT_STATUS_LABELS, 'planned')),
      c('repeat', '반복', enumCodec(REPEAT_LABELS, 'none')), c('memo', '메모', str),
      ...audit,
      // 음력 반복 (PLAN 4-3). 나중에 더한 열이라 빈 칸 = 양력
      c('lunar', '음력', lunarMonthDay, ['음력날짜']),
    ],
  },
  expenses: {
    table: 'expenses', tab: TAB_NAMES.expenses, key: 'id',
    columns: [
      c('id', 'id', str), c('date', '날짜', date), c('amount', '금액', int),
      c('accountId', '통장', str), c('categoryId', '카테고리', optStr), c('memo', '내용', str, ['메모']),
      c('eventId', '일정id', optStr), c('fixedExpenseId', '고정지출id', optStr),
      ...audit,
      // 청구(돌려받기). 나중에 더한 열이라 빈 칸 = 보통 지출
      c('paidBy', '낸사람', optStr, ['청구자']), c('claimAccountId', '돌려받을통장', optStr),
      c('claimDue', '정산일', optDate, ['돌려줄날']),
      // 여행(PLAN 4-11). 나중에 더한 열이라 빈 칸 = 여행 아님 · 항목은 기타
      c('tripId', '여행id', optStr), c('tripItem', '여행항목', tripItem),
      // 예외(평소 지출 아님, PLAN 4-2). 나중에 더한 열이라 빈 칸 = 평소 지출
      c('excluded', '예외', yesFlag),
      // 뱅크샐러드 소분류 (2026-12-09). 나중에 더한 열이라 빈 칸 = 소분류 없음
      c('subcategory', '소분류', optText),
      // 청구를 매달 나눠서 돌려주기 · 저수지에서 돌려주기 (2026-12-23). 나중에 더한 열이라 빈 칸 = 한 번에 · 이벤트통장에서
      c('installmentNo', '할부회차', addedInt), c('installmentCount', '할부개월', addedInt),
      c('fromReservoir', '저수지에서', yesFlag),
    ],
  },
  monthEnds: {
    table: 'monthEnds', tab: TAB_NAMES.monthEnds, key: 'month',
    columns: [
      c('month', '월', month), c('leftover', '남은생활비', int),
      c('choice', '처리', enumCodec(MONTH_END_LABELS, 'pending')),
      c('decidedBy', '처리자', optStr), c('decidedAt', '처리일시', optTs),
      c('items', '항목별', monthEndItems),
      // 넘친 돈은 다음 달에서 빼요 (2026-11). 나중에 더한 열이라 빈 칸 = 예전 기록(합계로 셈)
      c('overCarried', '넘친돈이월', yesFlag),
      // 저수지 · 용돈으로 보낸 달에 다음 달로 넘긴 남은 항목 (항목별과 같은 JSON). 나중에 더한 열이라 빈 칸 = 넘긴 항목 없음
      c('carried', '넘긴항목', optMonthEndItems),
      // 안 넘기고 생활비 통장에 그대로 둔 남은 항목 (2026-12, 항목별과 같은 JSON). 나중에 더한 열이라 빈 칸 = 안 넘긴 항목 없음
      c('kept', '안넘긴항목', optMonthEndItems),
      // 넘친 항목 중 채운 항목 · 안 뺀 항목 (2026-12, 항목별과 같은 JSON, 음수) · 채운 곳(저수지 · 용돈).
      // 나중에 더한 열이라 빈 칸 = 넘친 항목은 모두 다음 달에서 빼요 (예전 기록)
      c('filled', '채운항목', optMonthEndItems),
      c('overKept', '안뺀항목', optMonthEndItems),
      c('fillFrom', '채운곳', fillSource),
    ],
  },
  categories: {
    table: 'categories', tab: TAB_NAMES.categories, key: 'id',
    columns: [
      c('id', 'id', str), c('name', '이름', str), c('icon', '아이콘', str, ['이모지']),
      c('defaultAccountRole', '기본통장', role), c('order', '순서', int),
      c('deleted', '삭제됨', bool, ['삭제']),
      // 숨김 (기록 창 · 칩에서 빠짐). 나중에 더한 열이라 빈 칸 = 보임
      c('hidden', '숨김', hiddenFlag, ['숨기기']),
    ],
  },
  favorites: {
    table: 'favorites', tab: TAB_NAMES.favorites, key: 'id',
    columns: [
      c('id', 'id', str), c('name', '이름', str), c('amount', '금액', int),
      c('categoryId', '카테고리', optStr), c('accountId', '통장', optStr), c('order', '순서', int),
      c('deleted', '삭제됨', bool, ['삭제']),
    ],
  },
  members: {
    table: 'members', tab: TAB_NAMES.members, key: 'email',
    columns: [
      c('email', '이메일', str), c('displayName', '표시이름', str, ['이름']),
      c('shared', '공유', sharedFlag, ['공유됨']), c('role', '권한', memberRole),
    ],
  },
  trips: {
    table: 'trips', tab: TAB_NAMES.trips, key: 'id',
    columns: [
      c('id', 'id', str), c('name', '이름', str), c('startDate', '시작일', date, ['떠나는날']),
      c('endDate', '종료일', date, ['돌아오는날']), c('budget', '예산', int, ['총예산']),
      c('items', '항목예산', tripItems), c('memo', '메모', str),
      ...audit,
    ],
  },
  incomePlans: {
    table: 'incomePlans', tab: TAB_NAMES.incomePlans, key: 'id',
    columns: [
      c('id', 'id', str), c('personName', '이름', str, ['사람']), c('personEmail', '이메일', optStr),
      c('amount', '금액', int), c('dayOfMonth', '입금일', int, ['받는날']), c('accountId', '통장', str, ['받는통장']),
      c('startMonth', '시작월', month), c('endMonth', '종료월', optMonth), c('memo', '메모', str),
      c('deleted', '삭제됨', bool, ['삭제']),
    ],
  },
  // 예측 기록 (PLAN 4-2): (기록한달, 대상달) 마다 한 줄, id = forecast:<기록한달>:<대상달>. 앱은 덮어쓰지 않아요
  forecasts: {
    table: 'forecasts', tab: TAB_NAMES.forecasts, key: 'id',
    columns: [
      c('id', 'id', str), c('recordedMonth', '기록한달', month, ['기록월']), c('targetMonth', '대상달', month, ['대상월']),
      c('expected', '예상잔액', int, ['보통쓰면']), c('low', '아끼면', optInt), c('high', '많이쓰면', optInt),
      c('inflow', '예상들어올돈', optInt), c('outflow', '예상나갈돈', optInt),
      c('recordedAt', '기록일시', optTs), c('deleted', '삭제됨', bool, ['삭제']),
    ],
  },
  // 자산 · 대출 현황 (엑셀 내역 올리기, PLAN 4-16): id = asset:<기준일>:<구분>:<이름>. 같은 기준일에 다시 올리면 덮어써요.
  // 원금 · 수익률 · 금리는 빈 칸이어도 돼요 (없는 값으로 읽는다)
  assets: {
    table: 'assets', tab: TAB_NAMES.assets, key: 'id',
    columns: [
      c('id', 'id', str), c('date', '기준일', date, ['날짜']), c('group', '구분', assetGroup),
      c('kind', '종류', str), c('name', '이름', str, ['상품명']), c('amount', '금액', int, ['잔액', '평가금액']),
      c('principal', '원금', optInt), c('rate', '수익률', optDecimal), c('interest', '금리', optDecimal),
      c('deleted', '삭제됨', bool, ['삭제']),
    ],
  },
  // 한 달 예산표 (2026-12, 노션 자금 흐름 대신): 묶음 · 항목 · 보냈어요 체크
  budgetGroups: {
    table: 'budgetGroups', tab: TAB_NAMES.budgetGroups, key: 'id',
    columns: [
      c('id', 'id', str), c('name', '이름', str), c('icon', '아이콘', str), c('kind', '종류', budgetKind),
      c('day', '이체일', int, ['날짜']), c('payer', '월급', optStr), c('remainder', '남는돈', bool), c('saving', '저축', savingFlag), c('accounts', '받는통장', accountTexts),
      c('order', '순서', int), c('deleted', '삭제됨', bool, ['삭제']),
    ],
  },
  budgetLines: {
    table: 'budgetLines', tab: TAB_NAMES.budgetLines, key: 'id',
    columns: [
      c('id', 'id', str), c('groupId', '묶음', str), c('section', '구분', budgetSection), c('name', '항목', str, ['이름']),
      c('who', '누구', str), c('due', '나가는날', str), c('payDay', '들어오는날', optInt), c('memo', '메모', str), c('amount', '금액', int),
      c('startMonth', '시작월', month), c('endMonth', '종료월', optMonth), c('monthAmounts', '이번달만', monthAmounts),
      // 얼마까지 줄일 수 있는지. 나중에 더한 열이라 빈 칸 = 꼭 나가는 돈
      c('cutTo', '줄일수있는금액', optInt),
      c('order', '순서', int), c('deleted', '삭제됨', bool, ['삭제']),
    ],
  },
  budgetSent: {
    table: 'budgetSent', tab: TAB_NAMES.budgetSent, key: 'id',
    columns: [
      c('id', 'id', str), c('month', '달', month), c('groupId', '묶음', str), c('who', '누구', str),
      c('amount', '금액', int), c('sentAt', '보낸시각', optTs), c('deleted', '삭제됨', bool, ['삭제']),
    ],
  },
};

/* ---------- 머리글 매핑 ---------- */

const norm = (h: RawCell) => (isBlank(h) ? '' : String(h).replace(/\s/g, '').toLowerCase());

export function canonicalHeaders(table: TableName): string[] {
  return SCHEMAS[table].columns.map((col) => col.header);
}

/** 실제 머리글 각 칸에 해당하는 열 정의 (모르는 열은 null) */
export function mapHeaders(table: TableName, headers: RawCell[]): (ColumnDef | null)[] {
  const byName = new Map<string, ColumnDef>();
  for (const col of SCHEMAS[table].columns) {
    for (const name of [col.field, ...(col.aliases ?? []), col.header]) byName.set(norm(name), col);
  }
  const used = new Set<ColumnDef>();
  return headers.map((h) => {
    const col = byName.get(norm(h));
    if (!col || used.has(col)) return null;
    used.add(col);
    return col;
  });
}

/** 키 셀 값을 비교용 문자열로 */
export function keyOf<T extends TableName>(table: T, row: TableRows[T]): string {
  const v = (row as unknown as Record<string, unknown>)[SCHEMAS[table].key];
  return v === null || v === undefined ? '' : String(v).trim();
}

/** 시트에서 읽은 키 셀을 비교용 문자열로 (월은 'YYYY-MM' 으로 정규화) */
export function decodeKeyCell(table: TableName, cell: RawCell): string {
  const col = SCHEMAS[table].columns.find((x) => x.field === SCHEMAS[table].key)!;
  const v = col.codec.dec(cell);
  return v === null || v === undefined ? '' : String(v).trim();
}

/* ---------- 행 <-> 객체 ---------- */

/** 행 하나 (머리글 매핑 기준). 모든 셀이 비었거나 키가 비면 null */
export function decodeRow<T extends TableName>(table: T, mapping: (ColumnDef | null)[], row: RawCell[]): TableRows[T] | null {
  if (!row || row.every(isBlank)) return null;
  const schema = SCHEMAS[table];
  const cells = new Map<ColumnDef, RawCell>();
  mapping.forEach((col, i) => {
    if (col) cells.set(col, row[i]);
  });
  const obj: Record<string, unknown> = {};
  for (const col of schema.columns) obj[col.field] = col.codec.dec(cells.get(col));
  const key = obj[schema.key];
  if (key === null || key === undefined || String(key).trim() === '') return null;
  // 할부를 모르는 예전 앱이 열린 채 그 행을 고치면 종류가 '일반'으로 덮인다 (모르는 할부 열은 남는다).
  // 할부개월이 적힌 행은 할부로 읽는다 — 일반 고정 지출에는 이 칸을 쓰지 않는다
  if (table === 'fixedExpenses' && obj.kind === 'bill' && typeof obj.installmentCount === 'number' && obj.installmentCount >= 1) {
    obj.kind = 'installment';
  }
  return obj as unknown as TableRows[T];
}

/**
 * 탭 전체 값(첫 행 = 머리글) → 객체 배열.
 * 머리글에 아는 열이 하나도 없으면 머리글 없는 표로 보고 기본 열 순서로 읽는다.
 */
export function decodeTable<T extends TableName>(table: T, values: RawCell[][] | undefined): TableRows[T][] {
  if (!values || values.length === 0) return [];
  const [first, ...rest] = values;
  let mapping = mapHeaders(table, first ?? []);
  let body = rest;
  if (mapping.every((m) => m === null)) {
    mapping = SCHEMAS[table].columns;
    body = values;
  }
  const out: TableRows[T][] = [];
  // 같은 키 행은 처음 것만 (두 기기가 같은 자동 기록을 동시에 쓴 경우 · 응답이 끊겨 다시 쓴 경우 두 번 세지 않게)
  const seen = new Set<string>();
  for (const row of body) {
    const obj = decodeRow(table, mapping, row ?? []);
    if (!obj) continue;
    const k = keyOf(table, obj);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(obj);
  }
  return out;
}

/** 탭 값의 머리글에 이 표의 키 열(id · 월 · 이메일)이 있는지 (가계부 탭인지 가늠) */
export function hasKeyHeader(table: TableName, values: RawCell[][] | undefined): boolean {
  const headers = values?.[0];
  if (!headers) return false;
  return mapHeaders(table, headers).some((m) => m?.field === SCHEMAS[table].key);
}

/** 객체 → 기본 열 순서 행 */
export function encodeRow<T extends TableName>(table: T, row: TableRows[T]): CellValue[] {
  const rec = row as unknown as Record<string, unknown>;
  return SCHEMAS[table].columns.map((col) => col.codec.enc(rec[col.field]));
}

/**
 * 객체 → 실제 시트 머리글 순서 행. 모르는 열은 existing 값을 유지(없으면 '').
 * 시트에 없는 열의 값은 쓰지 않는다.
 */
export function encodeRowForHeaders<T extends TableName>(
  table: T, row: TableRows[T], headers: RawCell[], existing?: RawCell[],
): CellValue[] {
  const rec = row as unknown as Record<string, unknown>;
  const mapping = mapHeaders(table, headers);
  if (mapping.every((m) => m === null)) return encodeRow(table, row);
  return mapping.map((col, i) => {
    if (col) return col.codec.enc(rec[col.field]);
    const old = existing?.[i];
    return old === null || old === undefined ? '' : old;
  });
}

/** 머리글 + 데이터 행 */
export function encodeTable<T extends TableName>(table: T, rows: TableRows[T][]): CellValue[][] {
  return [canonicalHeaders(table), ...rows.map((r) => encodeRow(table, r))];
}

/* ---------- 설정 (키/값) ---------- */

export const SETTINGS_HEADERS = ['키', '값'];

interface SettingDef {
  field: keyof LedgerSettings;
  key: string;
  aliases?: string[];
  codec: Codec;
}

const kindCodec = enumCodec(LEDGER_KIND_LABELS, 'shared');
export const SETTINGS_DEFS: SettingDef[] = [
  { field: 'name', key: '이름', codec: str },
  { field: 'kind', key: '종류', codec: kindCodec },
  { field: 'sharedLedgerId', key: '공용가계부ID', codec: optStr },
  { field: 'schemaVersion', key: '스키마버전', codec: { enc: int.enc, dec: (v) => toNumber(v) ?? 1 } },
  { field: 'createdAt', key: '생성일시', codec: ts },
  // 청구 정산일(매달 며칠). 빈 값 = 자동(수입통장 → 이벤트통장 배분 이체일, 없으면 21일)
  {
    field: 'settleDay',
    key: '정산일',
    codec: {
      enc: (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 31 ? v : ''),
      dec: (c) => {
        const n = toNumber(c);
        return n !== null && n >= 1 && n <= 31 ? n : null;
      },
    },
  },
  // 쉬는 날 (회사 휴무 등). 'YYYY-MM-DD' 를 쉼표로. 빈 값 = 없음
  {
    field: 'daysOff',
    key: '쉬는날',
    codec: {
      enc: (v) => (Array.isArray(v) ? [...new Set(v.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort().join(',') : ''),
      dec: (c) => {
        if (isBlank(c)) return undefined;
        return [...new Set(String(c).split(/[,\s]+/).map((x) => toISODate(x.trim())).filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
      },
    },
  },
  // '매년 돌아오는 일' 제안 중 숨긴 것의 키. 쉼표로. 빈 값 = 없음
  {
    field: 'dismissedRecurring',
    key: '숨긴매년제안',
    codec: {
      enc: (v) => (Array.isArray(v) ? [...new Set(v.filter((k) => typeof k === 'string' && k.trim() && !k.includes(',')).map((k) => k.trim()))].sort().join(',') : ''),
      dec: (c) => {
        if (isBlank(c)) return undefined;
        return [...new Set(String(c).split(',').map((x) => x.trim()).filter(Boolean))].sort();
      },
    },
  },
  // 예산 달별 보기: [전달 복사]로 준비한 다음 달 'YYYY-MM'. 빈 값 = 준비 안 함 (작업정리 13)
  {
    field: 'preparedMonth',
    key: '준비한달',
    codec: {
      enc: (v) => (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : ''),
      dec: (c) => (isBlank(c) ? undefined : (toYearMonth(c) ?? undefined)),
    },
  },
  // 엑셀 내역 올리기 (PLAN 4-16): 카테고리 짝 · 지난번 올린 날 · 뺀 줄 · 늘 빼는 규칙 (JSON 한 칸). 빈 값 = 없음
  {
    field: 'bankImport',
    key: '엑셀가져오기',
    codec: { enc: (v) => encodeBankPrefs(v as never), dec: (c) => decodeBankPrefs(c) },
  },
  // 청구를 돌려받을 계좌: 사람 이름 → 은행 · 계좌번호 글 (JSON 한 칸). 빈 값 = 없음
  { field: 'claimAccounts', key: '청구받는계좌', codec: { enc: accountTexts.enc, dec: (c) => (isBlank(c) ? undefined : accountTexts.dec(c)) } },
  // 엑셀 내역 올리기: 가게 이름 → 카테고리 (줄마다 고친 카테고리를 기억, JSON 한 칸). 빈 값 = 없음
  {
    field: 'bankMerchants',
    key: '엑셀가게분류',
    codec: { enc: (v) => encodeBankMerchants(v as never), dec: (c) => decodeBankMerchants(c) },
  },
];

export const DEFAULT_SETTINGS: LedgerSettings = {
  name: '', kind: 'shared', sharedLedgerId: null, schemaVersion: 1, createdAt: '', settleDay: null,
};

/** 앱이 모르는 설정 키 (예: 사용자가 추가한 행) — 다시 쓸 때 그대로 보존 */
export type SettingsExtras = [string, CellValue][];

export function decodeSettings(values: RawCell[][] | undefined): { settings: LedgerSettings; extras: SettingsExtras } {
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  const extras: SettingsExtras = [];
  const byKey = new Map<string, SettingDef>();
  for (const d of SETTINGS_DEFS) for (const k of [d.key, d.field, ...(d.aliases ?? [])]) byKey.set(norm(k), d);
  for (const row of values ?? []) {
    if (!row || isBlank(row[0])) continue;
    const k = norm(row[0]);
    if (k === norm(SETTINGS_HEADERS[0]!)) continue;
    const def = byKey.get(k);
    if (def) settings[def.field] = def.codec.dec(row[1]);
    else extras.push([String(row[0]).trim(), isBlank(row[1]) ? '' : (row[1] as CellValue)]);
  }
  return { settings: settings as unknown as LedgerSettings, extras };
}

/** 이 앱이 만든 설정 탭인지 (스키마버전 또는 종류 키가 있어야 함) */
export function isLedgerSettings(values: RawCell[][] | undefined): boolean {
  const marks = new Set(
    SETTINGS_DEFS.filter((d) => d.field === 'schemaVersion' || d.field === 'kind').flatMap((d) => [norm(d.key), norm(d.field)]),
  );
  return (values ?? []).some((row) => !!row && !isBlank(row[0]) && marks.has(norm(row[0])));
}

export function encodeSettings(settings: LedgerSettings, extras: SettingsExtras = []): CellValue[][] {
  const rec = settings as unknown as Record<string, unknown>;
  return [
    SETTINGS_HEADERS,
    ...SETTINGS_DEFS.map((d) => [d.key, d.codec.enc(rec[d.field])]),
    ...extras.map(([k, v]) => [k, v]),
  ];
}
