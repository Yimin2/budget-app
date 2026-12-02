import { describe, expect, it } from 'vitest';
import {
  DEFAULT_JPY_RATE, formatYen, parseJpyRate, parsePasteAmount, parsePastedExpenses, pasteMemo, pasteTotals, pasteWon, pasteYearFor,
  suggestPasteCategory,
} from './pasteExpenses';
import type { Category } from './types';
import { JAPAN_SAMPLE } from './_fixtures';


const TODAY = '2026-12-02';

describe('parsePastedExpenses — 사용자 예시 전체', () => {
  const { items, problems } = parsePastedExpenses(JAPAN_SAMPLE, { today: TODAY });

  it('37건 (8 + 7 + 11 + 11) · 읽지 못한 줄 없음', () => {
    expect(problems).toEqual([]);
    expect(items).toHaveLength(37);
  });

  it('날짜: 11월 25~28일 (달은 앞 줄에서 이어받고, 연도는 오늘 기준 2026)', () => {
    const byDate = new Map<string, number>();
    for (const it of items) byDate.set(it.date, (byDate.get(it.date) ?? 0) + 1);
    expect([...byDate.entries()]).toEqual([
      ['2026-11-25', 8],
      ['2026-11-26', 7],
      ['2026-11-27', 11],
      ['2026-11-28', 11],
    ]);
  });

  it('엔 8건, 나머지는 원', () => {
    const yen = items.filter((i) => i.currency === 'JPY');
    expect(yen.map((i) => `${i.memo} ${i.amount}`)).toEqual([
      '팝콘 400', '유자된장 및 선물 2300', '어묵 840', '쑥덕 150', '딸기모찌 600', '게임 400', '도쿄핸즈 600', '아이스커피 400',
    ]);
    expect(items.filter((i) => i.currency === 'KRW')).toHaveLength(29);
  });

  it('내용은 금액 앞 글자 전부, 금액은 숫자', () => {
    expect(items[0]).toEqual({ line: 2, date: '2026-11-25', memo: '롯데리아', amount: 13_900, currency: 'KRW' });
    expect(items[4]).toMatchObject({ memo: '해리포터 만드라고라', amount: 18_600 });
    expect(items.find((i) => i.memo === '디즈니 스토어' && i.amount === 48_300)).toBeTruthy();
    expect(items.find((i) => i.memo === '돈키호테')!.amount).toBe(270_000);
  });

  it('원 합계 · 엔 8.5원 환산 합계', () => {
    const won = items.filter((i) => i.currency === 'KRW').reduce((s, i) => s + i.amount, 0);
    expect(won).toBe(740_750);
    const yenWon = items.filter((i) => i.currency === 'JPY').reduce((s, i) => s + pasteWon(i, 8.5)!, 0);
    // 5,690엔 × 8.5
    expect(yenWon).toBe(48_365);
  });
});

describe('parsePastedExpenses — 날짜 줄', () => {
  const one = (text: string, opts = { today: TODAY }) => parsePastedExpenses(`${text}\n커피 4500원`, opts);

  it.each([
    ['11월 25일 수', '2026-11-25'],
    ['11월 25일', '2026-11-25'],
    ['11월25일(수)', '2026-11-25'],
    ['11월 25일 수요일', '2026-11-25'],
    ['2026-11-25', '2026-11-25'],
    ['2025.11.25', '2025-11-25'],
    ['2026년 11월 25일 (수)', '2026-11-25'],
    ['11/27', '2026-11-27'],
    ['11/27 금', '2026-11-27'],
  ])('%s → %s', (header, date) => {
    const r = one(header);
    expect(r.problems).toEqual([]);
    expect(r.items[0]!.date).toBe(date);
  });

  it('달을 빼면 앞 날짜 줄의 달을 이어받아요', () => {
    const r = parsePastedExpenses('11/30\n커피 1원\n2일\n커피 2원', { today: '2027-01-10', trip: { startDate: '2026-11-29', endDate: '2026-12-03' } });
    // 달은 11 그대로 → 11월 2일 (달이 바뀌면 달을 적어야 해요)
    expect(r.items.map((i) => i.date)).toEqual(['2026-11-30', '2026-11-02']);
  });

  it('첫 날짜 줄에 달이 없으면 그 줄을 알려 주고, 뒤 지출은 날짜 줄이 없다고 알려요', () => {
    const r = parsePastedExpenses('26일 목\n커피 4500원\n11월 27일\n밥 9000원', { today: TODAY });
    expect(r.problems.map((p) => [p.line, p.reason.split(/[.(]/)[0]!.trim()])).toEqual([
      [1, '몇 월인지 몰라요'],
      [2, '날짜 줄이 먼저 있어야 해요'],
    ]);
    expect(r.items).toEqual([{ line: 4, date: '2026-11-27', memo: '밥', amount: 9000, currency: 'KRW' }]);
  });

  it('없는 날짜는 알려 줘요', () => {
    const r = parsePastedExpenses('2월 30일\n커피 1원\n13/1\n커피 2원', { today: TODAY });
    expect(r.problems.map((p) => p.reason)).toEqual(['없는 날짜예요', '날짜 줄이 먼저 있어야 해요 (예: 11월 25일)', '없는 날짜예요', '날짜 줄이 먼저 있어야 해요 (예: 11월 25일)']);
  });

  it('연도: 여행이 있으면 여행 연도', () => {
    const r = parsePastedExpenses('11월 25일\n커피 1원', { today: TODAY, trip: { startDate: '2027-02-20', endDate: '2027-02-23' } });
    expect(r.items[0]!.date).toBe('2027-11-25');
  });

  it('연도: 해를 넘는 여행은 여행 날짜에 가까운 해', () => {
    const trip = { startDate: '2026-12-29', endDate: '2027-01-03' };
    expect(pasteYearFor(12, 30, { today: TODAY, trip })).toBe(2026);
    expect(pasteYearFor(1, 2, { today: TODAY, trip })).toBe(2027);
  });

  it('연도: 여행이 없으면 오늘이나 그 전 중 가장 가까운 해', () => {
    expect(pasteYearFor(12, 30, { today: '2027-01-03' })).toBe(2026);
    expect(pasteYearFor(1, 3, { today: '2027-01-03' })).toBe(2027);
    expect(pasteYearFor(12, 2, { today: TODAY })).toBe(2026);
    expect(pasteYearFor(12, 3, { today: TODAY })).toBe(2025);
    // 2월 29일은 윤년만
    expect(pasteYearFor(2, 29, { today: TODAY })).toBe(2024);
  });
});

describe('parsePastedExpenses — 지출 줄', () => {
  const read = (line: string) => parsePastedExpenses(`11월 25일\n${line}`, { today: TODAY });

  it.each([
    ['롯데리아 13900원', '롯데리아', 13_900, 'KRW'],
    ['롯데리아 13,900원', '롯데리아', 13_900, 'KRW'],
    ['롯데리아 13900', '롯데리아', 13_900, 'KRW'],
    ['  롯데리아   13900 원  ', '롯데리아', 13_900, 'KRW'],
    ['숙소 1.5만원', '숙소', 15_000, 'KRW'],
    ['숙소 3만', '숙소', 30_000, 'KRW'],
    ['팝콘 400엔', '팝콘', 400, 'JPY'],
    ['팝콘 400 엔', '팝콘', 400, 'JPY'],
    ['팝콘 ¥400', '팝콘', 400, 'JPY'],
    ['팝콘¥400', '팝콘', 400, 'JPY'],
    ['팝콘 400¥', '팝콘', 400, 'JPY'],
    ['팝콘 400円', '팝콘', 400, 'JPY'],
    ['팝콘 400 JPY', '팝콘', 400, 'JPY'],
    ['팝콘 1,200jpy', '팝콘', 1_200, 'JPY'],
    ['호텔 1.2만엔', '호텔', 12_000, 'JPY'],
    ['아이스커피2 400엔', '아이스커피2', 400, 'JPY'],
    ['- 우동 900엔', '우동', 900, 'JPY'],
    ['유자된장 및 선물 2300엔', '유자된장 및 선물', 2_300, 'JPY'],
  ])('%s', (line, memo, amount, currency) => {
    const r = read(line);
    expect(r.problems).toEqual([]);
    expect(r.items[0]).toMatchObject({ memo, amount, currency });
  });

  it('읽지 못한 줄은 이유와 함께 따로, 다른 줄은 그대로 읽어요', () => {
    const r = parsePastedExpenses('11월 25일\n커피 4500원\n그냥 메모\n13900원\n밥 0원\n아이스커피2\n점심 9000원', { today: TODAY });
    expect(r.items.map((i) => i.memo)).toEqual(['커피', '점심']);
    expect(r.problems).toEqual([
      { line: 3, text: '그냥 메모', reason: '금액을 찾지 못했어요' },
      { line: 4, text: '13900원', reason: '금액을 찾지 못했어요' },
      { line: 5, text: '밥 0원', reason: '금액을 확인해 주세요' },
      { line: 6, text: '아이스커피2', reason: '금액을 찾지 못했어요' },
    ]);
  });

  it('빈 줄 · 윈도 줄바꿈 · 전각 빈칸은 신경 쓰지 않아요', () => {
    const r = parsePastedExpenses('\r\n11월 25일\r\n\r\n커피　 4500원\r\n\t\n', { today: TODAY });
    expect(r.problems).toEqual([]);
    expect(r.items).toEqual([{ line: 4, date: '2026-11-25', memo: '커피', amount: 4500, currency: 'KRW' }]);
  });
});

describe('금액 · 환율 · 내용', () => {
  it('parsePasteAmount', () => {
    expect(parsePasteAmount('1,234', false)).toBe(1234);
    expect(parsePasteAmount('1.5', true)).toBe(15_000);
    expect(parsePasteAmount('0', false)).toBeNull();
  });

  it('원 환산은 round(엔 × 환율), 환율이 없으면 null', () => {
    expect(pasteWon({ amount: 400, currency: 'JPY' }, 8.5)).toBe(3_400);
    expect(pasteWon({ amount: 2300, currency: 'JPY' }, 8.5)).toBe(19_550);
    expect(pasteWon({ amount: 150, currency: 'JPY' }, 9.43)).toBe(1_415);
    expect(pasteWon({ amount: 400, currency: 'JPY' }, null)).toBeNull();
    expect(pasteWon({ amount: 5000, currency: 'KRW' }, null)).toBe(5000);
  });

  it('기본 환율 8.5 · 환율 칸 읽기', () => {
    expect(DEFAULT_JPY_RATE).toBe(8.5);
    expect(parseJpyRate('9.4')).toBe(9.4);
    expect(parseJpyRate('')).toBeNull();
    expect(parseJpyRate('0')).toBeNull();
    expect(parseJpyRate('abc')).toBeNull();
  });

  it('엔은 내용에 원래 금액을 남겨요', () => {
    expect(pasteMemo({ memo: '팝콘', amount: 400, currency: 'JPY' })).toBe('팝콘 (400엔)');
    expect(pasteMemo({ memo: '선물', amount: 2300, currency: 'JPY' })).toBe('선물 (2,300엔)');
    expect(pasteMemo({ memo: '밥', amount: 9000, currency: 'KRW' })).toBe('밥');
    expect(formatYen(12.5)).toBe('12.5');
  });
});

describe('suggestPasteCategory', () => {
  const cat = (id: string, name: string, role: Category['defaultAccountRole'] = 'fixed') => ({ id, name, defaultAccountRole: role });
  // 체험 가계부 카테고리 (간식 · 놀이 없음 → 카페 · 문화)
  const demo = [
    cat('food', '식비'), cat('cafe', '카페'), cat('transport', '교통'), cat('shopping', '쇼핑'), cat('culture', '문화'),
    cat('travel', '여행', 'event'), cat('gift', '선물', 'event'),
  ];
  const s = (memo: string) => suggestPasteCategory(memo, demo, 'travel');

  it('사용자 예시 키워드', () => {
    for (const m of ['롯데리아', '점심', '카레', '규카츠', '츠케맨', '도시락', '몬자']) expect(s(m)).toBe('food');
    for (const m of ['음료', '아이스커피', '편의점', '패밀리마트', '타코야끼', '어묵', '딸기모찌', '팝콘']) expect(s(m)).toBe('cafe');
    for (const m of ['도쿄핸즈', '디즈니 스토어', '돈키호테']) expect(s(m)).toBe('shopping');
    for (const m of ['언니 선물', '유자된장 및 선물']) expect(s(m)).toBe('gift');
    expect(s('디즈니 버스비')).toBe('transport');
    for (const m of ['게임', '프로즌 저니']) expect(s(m)).toBe('culture');
  });

  it('맞는 키워드가 없으면 기본(여행) 카테고리', () => {
    expect(s('유니클로')).toBe('travel');
  });

  it('간식 · 놀이 카테고리가 있으면 그쪽, 같은 이름이면 이벤트용 먼저', () => {
    const cats = [cat('snack', '간식', 'event'), cat('fun', '놀이', 'event'), cat('cafe', '카페'), cat('food1', '식비'), cat('food2', '식비', 'event')];
    expect(suggestPasteCategory('편의점', cats, null)).toBe('snack');
    expect(suggestPasteCategory('게임', cats, null)).toBe('fun');
    expect(suggestPasteCategory('카레', cats, null)).toBe('food2');
    // 선물 · 쇼핑 카테고리가 없으면 기본
    expect(suggestPasteCategory('도쿄핸즈', cats, null)).toBeNull();
  });
});

describe('pasteTotals', () => {
  it('건수 · 합계 · 엔 건수 · 날짜별 소계', () => {
    const t = pasteTotals([
      { date: '2026-11-26', won: 3400, currency: 'JPY' },
      { date: '2026-11-25', won: 13_900, currency: 'KRW' },
      { date: '2026-11-25', won: 5400, currency: 'KRW' },
      { date: '2026-11-26', won: null, currency: 'JPY' },
    ]);
    expect(t).toEqual({
      count: 4,
      total: 22_700,
      yenCount: 2,
      unpriced: 1,
      byDate: [
        { date: '2026-11-25', count: 2, total: 19_300 },
        { date: '2026-11-26', count: 2, total: 3400 },
      ],
    });
  });
});
