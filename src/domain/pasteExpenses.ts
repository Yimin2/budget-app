/**
 * 여러 건 붙여넣어 기록 (PLAN 4-11 여행 · 지출 기록). 메모장에 적어 둔 지출을 통째로 붙여넣으면 날짜 · 내용 · 금액으로 나눠요.
 *
 *   11월 25일 수        ← 날짜 줄 (요일은 있어도 없어도 돼요)
 *   롯데리아 13900원    ← 내용 + 금액 (원 · 엔 · ¥ · JPY · 円, 단위가 없으면 원)
 *   26일 목             ← 달을 빼면 앞 날짜 줄의 달
 *   팝콘 400엔
 *
 * - 날짜 줄: '11월 25일 수' · '26일 목' · '2026-11-25' · '11/27' · '2026년 11월 25일 (수)'
 * - 연도: 연도를 적은 날짜 줄은 그 연도. 아니면 여행이 있으면 여행의 연도(해를 넘는 여행은 여행 날짜에 가까운 해),
 *   여행이 없으면 오늘이나 그 전 날짜 중 가장 가까운 해
 * - 금액: 쉼표 · '만'(1.5만원) · 앞에 붙은 ¥ 를 읽어요. 내용은 금액 앞의 글자 전부
 * - 빈 줄은 건너뛰고, 읽지 못한 줄은 이유와 함께 따로 돌려줘요 (다른 줄은 그대로 읽어요)
 * 화면과 떼어 둔 순수 함수예요
 */
import { formatNumber } from './money';
import { daysBetween, tripItemForCategory } from './trips';
import type { Category, Id, ISODate, TripItem, Won } from './types';

export type PasteCurrency = 'KRW' | 'JPY';

/** 읽은 지출 한 줄 */
export interface PastedItem {
  /** 붙여넣은 글의 줄 번호 (1부터) */
  line: number;
  date: ISODate;
  /** 금액 앞의 글자 (앞뒤 빈칸 정리) */
  memo: string;
  /** 적힌 금액 (그 통화 단위, 엔이면 엔) */
  amount: number;
  currency: PasteCurrency;
}

/** 읽지 못한 줄 */
export interface PasteProblem {
  line: number;
  text: string;
  reason: string;
}

export interface PasteParseResult {
  items: PastedItem[];
  problems: PasteProblem[];
}

export interface PasteParseOptions {
  /** 오늘 (여행이 없을 때 연도를 고르는 기준) */
  today: ISODate;
  /** 여행 기간 (있으면 그 연도) */
  trip?: { startDate: ISODate; endDate?: ISODate | null } | null;
}

const WEEKDAY = String.raw`(?:\s*[(（]?\s*[월화수목금토일](?:요일)?\s*[)）]?)?`;
const ISO_HEADER = new RegExp(String.raw`^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?${WEEKDAY}$`);
const KO_HEADER = new RegExp(String.raw`^(?:(\d{4})\s*년\s*)?(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일${WEEKDAY}$`);
const SLASH_HEADER = new RegExp(String.raw`^(\d{1,2})\s*[/.]\s*(\d{1,2})\.?${WEEKDAY}$`);
/** 내용 + 금액 (+ 만) + 단위. 금액 앞은 빈칸이나 ¥ 로 내용과 떨어져 있어야 해요 ('아이스커피2' 같은 내용 끝 숫자를 금액으로 읽지 않게) */
const ITEM = /^(.*?)(?:\s+|(?=[¥￥]))([¥￥])?\s*(\d[\d,]*(?:\.\d+)?)\s*(만)?\s*(원|엔|円|jpy|krw|[¥￥])?$/i;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function validDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function iso(y: number, m: number, d: number): ISODate {
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * 연도 없는 월 · 일의 연도
 * - 여행이 있으면 여행 연도 (떠나는 해와 돌아오는 해가 다르면 여행 기간에 더 가까운 해)
 * - 없으면 오늘이나 그 전이면서 가장 가까운 해 (오늘이 1월 3일이면 12월 30일은 지난해)
 */
export function pasteYearFor(month: number, day: number, opts: PasteParseOptions): number | null {
  const trip = opts.trip;
  if (trip) {
    const end = trip.endDate && trip.endDate >= trip.startDate ? trip.endDate : trip.startDate;
    const years = [...new Set([Number(trip.startDate.slice(0, 4)), Number(end.slice(0, 4))])];
    let best: number | null = null;
    let bestGap = Infinity;
    for (const y of years) {
      if (!validDay(y, month, day)) continue;
      const d = iso(y, month, day);
      const gap = d < trip.startDate ? daysBetween(d, trip.startDate) : d > end ? daysBetween(end, d) : 0;
      if (gap < bestGap) {
        best = y;
        bestGap = gap;
      }
    }
    return best;
  }
  const ty = Number(opts.today.slice(0, 4));
  for (let y = ty; y >= ty - 4; y--) {
    if (validDay(y, month, day) && iso(y, month, day) <= opts.today) return y;
  }
  return null;
}

/** 금액 글자 → 숫자. 쉼표 자리가 이상하거나 0 이하면 null */
export function parsePasteAmount(digits: string, man: boolean): number | null {
  const clean = digits.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  const n = Number(clean) * (man ? 10_000 : 1);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

function unitCurrency(unit: string | undefined, yenPrefix: boolean): PasteCurrency {
  if (yenPrefix) return 'JPY';
  const u = (unit ?? '').toLowerCase();
  return u === '엔' || u === '円' || u === 'jpy' || u === '¥' || u === '￥' ? 'JPY' : 'KRW';
}

type HeaderHit = { kind: 'date'; date: ISODate; month: number } | { kind: 'bad'; reason: string } | null;

function readHeader(text: string, lastMonth: number | null, opts: PasteParseOptions): HeaderHit {
  let y: number | null = null;
  let m: number | null = null;
  let d: number;
  let hit = ISO_HEADER.exec(text);
  if (hit) {
    y = Number(hit[1]);
    m = Number(hit[2]);
    d = Number(hit[3]);
  } else if ((hit = KO_HEADER.exec(text))) {
    y = hit[1] ? Number(hit[1]) : null;
    m = hit[2] ? Number(hit[2]) : lastMonth;
    d = Number(hit[3]);
    if (m === null) return { kind: 'bad', reason: '몇 월인지 몰라요. 첫 날짜 줄에 달을 함께 적어 주세요 (예: 11월 25일)' };
  } else if ((hit = SLASH_HEADER.exec(text))) {
    m = Number(hit[1]);
    d = Number(hit[2]);
  } else {
    return null;
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) return { kind: 'bad', reason: '없는 날짜예요' };
  const year = y ?? pasteYearFor(m, d, opts);
  if (year === null || !validDay(year, m, d)) return { kind: 'bad', reason: '없는 날짜예요' };
  return { kind: 'date', date: iso(year, m, d), month: m };
}

/** 붙여넣은 글 → 지출 줄 · 읽지 못한 줄 */
export function parsePastedExpenses(text: string, opts: PasteParseOptions): PasteParseResult {
  const items: PastedItem[] = [];
  const problems: PasteProblem[] = [];
  let date: ISODate | null = null;
  let month: number | null = null;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((rawLine, i) => {
    const line = i + 1;
    // 붙여넣을 때 섞이는 전각 빈칸 · 줄 앞 글머리표(- · •)를 정리해요
    const t = rawLine.replace(/[ 　\t]/g, ' ').replace(/^\s*[-•·*]\s+/, '').trim().replace(/\s+/g, ' ');
    if (!t) return;
    const header = readHeader(t, month, opts);
    if (header?.kind === 'date') {
      date = header.date;
      month = header.month;
      return;
    }
    if (header?.kind === 'bad') {
      problems.push({ line, text: t, reason: header.reason });
      return;
    }
    const m = ITEM.exec(t);
    if (!m) {
      problems.push({ line, text: t, reason: '금액을 찾지 못했어요' });
      return;
    }
    const memo = (m[1] ?? '').trim();
    const amount = parsePasteAmount(m[3]!, !!m[4]);
    if (!memo) {
      problems.push({ line, text: t, reason: '무엇에 썼는지 내용이 없어요' });
      return;
    }
    if (amount === null) {
      problems.push({ line, text: t, reason: '금액을 확인해 주세요' });
      return;
    }
    if (!date) {
      problems.push({ line, text: t, reason: '날짜 줄이 먼저 있어야 해요 (예: 11월 25일)' });
      return;
    }
    const currency = unitCurrency(m[5], !!m[2]);
    items.push({ line, date, memo, amount: currency === 'KRW' ? Math.round(amount) : amount, currency });
  });
  return { items, problems };
}

/** 원으로 바꾼 금액. 엔은 round(엔 × 환율), 환율이 없거나 0 이하면 null */
export function pasteWon(item: Pick<PastedItem, 'amount' | 'currency'>, jpyRate: number | null): Won | null {
  if (item.currency === 'KRW') return Math.round(item.amount);
  if (jpyRate === null || !Number.isFinite(jpyRate) || jpyRate <= 0) return null;
  return Math.round(item.amount * jpyRate);
}

/** 시트에 남길 내용: 엔이면 원래 금액을 붙여요 ('팝콘 (400엔)') */
export function pasteMemo(item: Pick<PastedItem, 'memo' | 'amount' | 'currency'>): string {
  if (item.currency === 'KRW') return item.memo;
  return `${item.memo} (${formatYen(item.amount)}엔)`;
}

/** 엔 금액 글자 (소수는 둘째 자리까지) */
export function formatYen(n: number): string {
  if (Number.isInteger(n)) return formatNumber(n);
  const [int, frac] = n.toFixed(2).replace(/0+$/, '').split('.');
  return `${formatNumber(Number(int))}.${frac}`;
}

/** 환율 칸에 처음 넣는 값 (이 기기에 저장한 값이 없을 때): 1엔 = 8.5원 */
export const DEFAULT_JPY_RATE = 8.5;

/** 환율 입력 글자 → 숫자 (0 보다 크고 10,000 이하만, 아니면 null) */
export function parseJpyRate(text: string): number | null {
  const n = Number(text.replace(/,/g, '').trim());
  return text.trim() !== '' && Number.isFinite(n) && n > 0 && n <= 10_000 ? n : null;
}

/**
 * 내용으로 짐작하는 카테고리 묶음. 앞 묶음이 먼저예요 ('디즈니 버스비' → 교통, '언니 선물' → 선물).
 * names: 이 가계부에 있으면 고를 카테고리 이름 (앞에 있는 이름 먼저). keywords: 내용에 들어 있으면 이 묶음 (빈칸 무시)
 */
export const PASTE_CATEGORY_GROUPS: readonly { key: string; names: readonly string[]; keywords: readonly string[] }[] = [
  { key: '교통', names: ['교통'], keywords: ['버스', '택시', '지하철', '전철', '기차', '신칸센', '스이카', '교통'] },
  {
    key: '놀이',
    names: ['문화/여가', '놀이', '여가', '문화', '오락', '관광', '투어'],
    keywords: ['게임', '프로즌저니', '입장', '티켓', '디즈니랜드', '디즈니씨', '투어', '놀이'],
  },
  { key: '선물', names: ['경조/선물', '선물', '기념품', '패션/쇼핑', '쇼핑'], keywords: ['선물'] },
  {
    key: '쇼핑',
    names: ['패션/쇼핑', '쇼핑', '기념품', '경조/선물', '선물'],
    keywords: ['도쿄핸즈', '디즈니스토어', '돈키호테', '해리포터', '기념품', '쇼핑', '스토어'],
  },
  {
    key: '식비',
    names: ['식비', '식사', '외식', '음식'],
    keywords: [
      '롯데리아', '점심', '저녁', '아침', '카레', '규카츠', '츠케맨', '츠케멘', '도시락', '몬자', '라멘', '스시', '초밥', '우동',
      '덮밥', '맥도날드', '버거', '식당', '식사',
    ],
  },
  {
    key: '간식',
    names: ['카페/간식', '간식', '카페', '음료', '식비'],
    keywords: [
      '음료', '커피', '편의점', '패밀리마트', '세븐일레븐', '로손', '타코야끼', '어묵', '모찌', '팝콘', '오니기리', '쑥떡', '쑥덕',
      '디저트', '아이스크림', '마트',
    ],
  },
];

function squash(s: string): string {
  return s.normalize('NFC').replace(/\s+/g, '').toLowerCase();
}

/**
 * 내용으로 카테고리 짐작. 이 가계부에 있는 카테고리 이름에 맞춰요 (이벤트용 카테고리가 같은 이름이면 그쪽 먼저).
 * 맞는 묶음이 없거나 그 묶음의 카테고리가 없으면 fallback (여행 카테고리 등)
 */
export function suggestPasteCategory(
  memo: string,
  categories: readonly Pick<Category, 'id' | 'name' | 'defaultAccountRole'>[],
  fallback: Id | null,
): Id | null {
  const text = squash(memo);
  const byName = (name: string) => {
    const same = categories.filter((c) => squash(c.name) === squash(name));
    return (same.find((c) => c.defaultAccountRole === 'event') ?? same[0])?.id ?? null;
  };
  for (const g of PASTE_CATEGORY_GROUPS) {
    if (!g.keywords.some((k) => text.includes(squash(k)))) continue;
    for (const n of g.names) {
      const id = byName(n);
      if (id) return id;
    }
  }
  return fallback;
}

/** 카테고리 이름으로 짐작한 여행 항목 (모르면 기타 = null) */
export function pasteTripItem(categoryName: string | null | undefined): TripItem | null {
  return tripItemForCategory(categoryName);
}

/** 미리보기 합계: 'N건 · 합계 ○원 (엔 N건 포함)' 에 쓰는 숫자와 날짜별 소계 (날짜순) */
export function pasteTotals(rows: readonly { date: ISODate; won: Won | null; currency: PasteCurrency }[]): {
  count: number;
  total: Won;
  yenCount: number;
  /** 환율이 없어 원으로 못 바꾼 줄 수 */
  unpriced: number;
  byDate: { date: ISODate; count: number; total: Won }[];
} {
  const byDate = new Map<ISODate, { date: ISODate; count: number; total: Won }>();
  let total = 0;
  let yenCount = 0;
  let unpriced = 0;
  for (const r of rows) {
    if (r.currency === 'JPY') yenCount++;
    if (r.won === null) unpriced++;
    total += r.won ?? 0;
    const g = byDate.get(r.date) ?? { date: r.date, count: 0, total: 0 };
    g.count++;
    g.total += r.won ?? 0;
    byDate.set(r.date, g);
  }
  return {
    count: rows.length,
    total,
    yenCount,
    unpriced,
    byDate: [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
  };
}
