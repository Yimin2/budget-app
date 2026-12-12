/** 엑셀 내역 올리기 (뱅크샐러드) — 순수 함수. 모든 값은 코드로 만든 가짜 데이터예요 */
import { account, emptyLedger, expense, fixed } from './_fixtures';
import {
  BANKSALAD_HEADERS, BANK_UNKNOWN_FORMAT, DEFAULT_BANK_FILTER, assetSnapshotRows, bankGroup, bankGroupCounts, bankImportId, bankKind,
  bankMemo, bankRowIncluded, bankRowStatuses, bankRuleMatches, bankUploadLine, buildBankPlan, decodeBankPrefs, defaultBankPeriod,
  bankKnownMerchants, bankMerchantKey, decodeBankMerchants, detectBankFormat, encodeBankMerchants, encodeBankPrefs, inBankPeriod, lastBankUpload, latestAssetSnapshot, nextBankPrefs, parseBanksalad,
  parseBanksaladSummary, resolveBankCategory, shortHash, trimSkippedIds, newBankCategories, hasBankClaimTag,
  type BankCell, type BankPlanInput, type BankRow, type BankSheet,
} from './bankImport';
import { recordAccountsFor } from './accountModel';
import type { Category, Expense, LedgerData } from './types';

/* ---------- 가짜 파일 만들기 ---------- */

interface FakeRow {
  date: string;
  time?: string;
  type?: '지출' | '수입' | '이체';
  major?: string;
  minor?: string;
  content?: string;
  amount: number;
  currency?: string;
  payment?: string;
  memo?: string;
}

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function ledgerSheet(rows: FakeRow[], name = '가계부 내역'): BankSheet {
  return {
    name,
    rows: [
      [...BANKSALAD_HEADERS],
      ...rows.map((r): BankCell[] => [
        utc(r.date), r.time ?? '12:00:00', r.type ?? '지출', r.major ?? '식비', r.minor ?? '', r.content ?? '가짜식당', r.amount,
        r.currency ?? 'KRW', r.payment ?? '테스트카드', r.memo ?? null,
      ]),
    ],
  };
}

function parse(rows: FakeRow[], extra: BankSheet[] = []): BankRow[] {
  const r = parseBanksalad([ledgerSheet(rows), ...extra]);
  if (!r.ok) throw new Error(r.error);
  return r.rows;
}

/** 뱅샐현황 시트 (가짜): 1.고객정보 · 3.재무현황 · 5.투자현황 · 6.대출현황 */
function summarySheet(): BankSheet {
  const rows: BankCell[][] = [];
  const put = (r: number, cells: Record<number, BankCell>) => {
    while (rows.length <= r) rows.push([]);
    for (const [c, v] of Object.entries(cells)) rows[r]![Number(c)] = v;
  };
  put(2, { 1: '1.고객정보' });
  put(3, { 1: '고객 기본 정보' });
  put(4, { 1: '이름', 2: '성별', 3: '나이', 4: '신용점수' });
  put(5, { 1: '홍길동', 2: '남', 3: 40, 4: 900 });
  put(8, { 1: '2.현금흐름현황' });
  put(10, { 1: '식비', 2: -100000 });
  put(20, { 1: '3.재무현황' });
  put(21, { 1: '데이터를 내보낸 시점의 자산과 부채 상태를 분석합니다.' });
  put(22, { 1: '자산', 5: '부채' });
  put(23, { 1: '항목', 2: '상품명', 4: '금액', 5: '항목', 6: '상품명', 8: '금액' });
  put(24, { 1: '자유입출금 자산', 2: '가짜은행 통장', 4: 1_000_000, 5: '장기대출', 6: '가짜 주택대출', 8: 50_000_000 });
  put(25, { 2: '모의 생활통장', 4: 200_000, 6: '모의 카드론', 8: 1_000_000 });
  put(26, { 1: '저축성 자산', 2: '예시 적금', 4: 3_000_000 });
  put(27, { 1: '부동산' });
  put(28, { 1: '총자산', 4: '=SUM(E25:E27)', 5: '총부채', 8: '=SUM(I25:I26)' });
  put(29, { 1: '순자산' });
  put(32, { 1: '4.보험현황' });
  put(33, { 1: '보험종류', 2: '상품명' });
  put(34, { 1: '종신', 2: '가짜 보험' });
  put(40, { 1: '5.투자현황' });
  put(41, { 1: '사용자가 보유한 투자상품 현황을 분석합니다.' });
  put(42, { 1: '투자상품종류', 2: '금융사', 3: '상품명', 5: '투자원금', 6: '평가금액', 7: '수익률', 8: '가입일자' });
  put(43, { 1: '주식', 2: '모의증권', 3: '가짜전자', 5: 1_000_000, 6: 1_100_000, 7: 10.004 });
  put(44, { 1: '총계', 3: '총 1개', 5: '=SUM(F44)' });
  put(50, { 1: '6.대출현황' });
  put(51, { 1: '사용자가 보유한 대출상품 현황을 분석합니다.' });
  put(52, { 1: '대출종류', 2: '금융사', 3: '상품명', 5: '대출원금', 6: '대출잔액', 7: '대출금리', 8: '대출신규일' });
  put(53, { 1: '주택담보대출', 2: '가짜은행', 3: '가짜 주택대출', 5: 80_000_000, 6: 50_000_000, 7: 3.9, 8: utc('2022-03-02') });
  put(54, { 1: '총계' });
  return { name: '뱅샐현황', rows };
}

/* ---------- 가계부 ---------- */

const cat = (id: string, name: string, role: Category['defaultAccountRole'] = 'fixed'): Category => ({
  id, name, icon: 'dots', defaultAccountRole: role, order: 0, deleted: false,
});

function ledger(over: Partial<LedgerData> = {}): LedgerData {
  return emptyLedger({
    accounts: [
      account('income', { id: 'acc-income', name: '월급통장' }),
      account('event', { id: 'acc-event', name: '이벤트통장' }),
      account('fixed', { id: 'acc-living-a', name: '가나 생활비', ownerName: '가나', ownerEmail: 'a@x', openingDate: '2026-09-01' }),
      account('allowance', { id: 'acc-allow-a', name: '가나 용돈', ownerName: '가나', ownerEmail: 'a@x', openingDate: '2026-09-01' }),
    ],
    categories: [cat('c-food', '식비'), cat('c-cafe', '카페/간식'), cat('c-trans', '교통'), cat('c-occ', '경조/선물', 'event'), cat('c-trip', '여행/숙박', 'event')],
    fixedExpenses: [fixed({ kind: 'living', amount: 300_000, accountId: 'acc-living-a', categoryId: 'c-food' })],
    members: [{ email: 'a@x', displayName: '가나' }],
    ...over,
  });
}

const person = { name: '가나', email: 'a@x', livingAccountId: 'acc-living-a' };

function planInput(rows: BankRow[], data: LedgerData, over: Partial<BankPlanInput> = {}): BankPlanInput {
  return {
    rows,
    data,
    filter: DEFAULT_BANK_FILTER,
    period: { from: null, to: null, since: null },
    includeSimilar: false,
    accounts: recordAccountsFor(data, person),
    incomeAccountId: 'acc-income',
    rules: [],
    skipped: [],
    ...over,
  };
}

/* ---------- 테스트 ---------- */

describe('형식 알아보기', () => {
  it('머리글로 뱅크샐러드 파일을 알아봐요 (시트 이름이 달라도, 머리글 위에 빈 줄이 있어도)', () => {
    expect(detectBankFormat([ledgerSheet([{ date: '2026-11-01', amount: -1000 }])])).toBe('banksalad');
    const s = ledgerSheet([{ date: '2026-11-01', amount: -1000 }], 'Sheet1');
    expect(detectBankFormat([{ ...s, rows: [[], ['내보내기'], ...s.rows] }])).toBe('banksalad');
  });

  it('모르는 형식이면 알기 쉬운 오류', () => {
    const r = parseBanksalad([{ name: 'Sheet1', rows: [['일자', '금액'], ['2026-11-01', 1000]] }]);
    expect(r).toEqual({ ok: false, error: BANK_UNKNOWN_FORMAT });
    expect(detectBankFormat([])).toBeNull();
  });

  it('날짜 · 시간 · 금액을 읽고, 읽지 못한 줄 · 원화가 아닌 줄은 따로 세요', () => {
    const r = parseBanksalad(
      [
        {
          name: '가계부 내역',
          rows: [
            [...BANKSALAD_HEADERS],
            [utc('2026-11-03'), '09:05:07', '지출', '식비', '한식', '가짜식당', -12_000, 'KRW', '테스트카드', '점심'],
            [46_330, 0.5, '지출', '카페/간식', '', '가짜카페', '-4,500', 'KRW', '테스트카드', null],
            ['어제', '10:00:00', '지출', '식비', '', '가짜', -1, 'KRW', '', null],
            [utc('2026-11-04'), '10:00:00', '지출', '여행/숙박', '', 'Fake Hotel', -50, 'USD', '', null],
            [utc('2026-11-05'), '10:00:00', '환불', '식비', '', '가짜', -1, 'KRW', '', null],
          ],
        },
      ],
      { fileName: '뱅샐-2026-06-01~2026-11-30.xlsx' },
    );
    if (!r.ok) throw new Error('not ok');
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ date: '2026-11-03', time: '09:05:07', amount: -12_000, memo: '점심', line: 2 });
    expect(r.rows[1]).toMatchObject({ date: '2026-11-04', time: '12:00:00', amount: -4500 });
    expect(r.problems.map((p) => p.line)).toEqual([4, 6]);
    expect(r.foreign).toBe(1);
    expect(r.baseDate).toBe('2026-11-30');
  });
});

describe('정해진 id', () => {
  it('imp:banksalad:<날짜>T<시간>:<금액>:<해시> — 같은 줄이면 늘 같고, 똑같은 줄이 또 있으면 :2', () => {
    const one = { date: '2026-11-03', time: '09:05:07', amount: -12_000, content: '가짜식당', payment: '테스트카드' };
    expect(bankImportId(one)).toBe(`imp:banksalad:2026-11-03T09:05:07:-12000:${shortHash('가짜식당|테스트카드')}`);
    expect(shortHash('가짜식당|테스트카드')).toHaveLength(7);
    expect(shortHash('가짜식당|테스트카드')).not.toBe(shortHash('가짜식당|다른카드'));
    const rows = parse([
      { date: '2026-11-03', time: '09:05:07', amount: -12_000 },
      { date: '2026-11-03', time: '09:05:07', amount: -12_000 },
    ]);
    expect(rows[1]!.id).toBe(`${rows[0]!.id}:2`);
    expect(parse([{ date: '2026-11-03', time: '09:05:07', amount: -12_000 }])[0]!.id).toBe(rows[0]!.id);
  });
});

describe('어떤 줄을 기록할까', () => {
  const rows = parse([
    { date: '2026-11-01', amount: -9000, major: '식비' },
    { date: '2026-11-02', amount: -300_000, type: '이체', major: '저축', content: '예시적금' },
    { date: '2026-11-03', amount: -500_000, type: '이체', major: '카드대금' },
    { date: '2026-11-04', amount: -100_000, type: '이체', major: '미분류', content: '가짜친구' },
    { date: '2026-11-05', amount: 3_000_000, type: '수입', major: '급여' },
    { date: '2026-11-06', amount: 50_000, type: '수입', major: '미분류', content: '중고 판매' },
    { date: '2026-11-07', amount: 9000, type: '지출', major: '식비', content: '취소' },
  ]);

  it('기본은 타입 지출만 · 묶음은 빼 두고 개수를 보여요', () => {
    expect(rows.filter((r) => bankRowIncluded(r, DEFAULT_BANK_FILTER)).map((r) => r.date)).toEqual(['2026-11-01']);
    expect(bankGroupCounts(rows)).toEqual([
      { group: '이체', count: 1 },
      { group: '카드대금', count: 1 },
      { group: '저축', count: 1 },
      { group: '급여', count: 1 },
    ]);
    expect(bankGroup(rows[3]!)).toBe('이체');
    expect(bankKind(rows[6]!)).toBe('refund');
  });

  it('묶음을 켜면 넣고, 수입은 수입도 기록을 켜야 넣어요. 취소 · 환불은 넣지 않아요', () => {
    const on = { groups: new Set(['저축', '급여']), includeIncome: false };
    expect(rows.filter((r) => bankRowIncluded(r, on)).map((r) => r.major)).toEqual(['식비', '저축']);
    const withIncome = { groups: new Set(['급여']), includeIncome: true };
    expect(rows.filter((r) => bankRowIncluded(r, withIncome)).map((r) => r.date)).toEqual(['2026-11-01', '2026-11-05', '2026-11-06']);
  });
});

describe('기간', () => {
  it('가계부 시작일부터 → 기록이 없으면 전부 (뱅크샐러드가 원본이라 지난번 올린 줄도 다시 견줘요)', () => {
    const data = ledger({ expenses: [expense({ date: '2026-10-10', amount: 1000, accountId: 'acc-event' })] });
    expect(defaultBankPeriod(data, { last: '2026-11-14' })).toEqual({ period: { from: '2026-01', to: null, since: '2026-01-01' }, reason: 'start' });
    // 가장 이른 통장 시작일
    expect(defaultBankPeriod(data, null)).toEqual({ period: { from: '2026-01', to: null, since: '2026-01-01' }, reason: 'start' });
    expect(defaultBankPeriod(ledger(), null)).toEqual({ period: { from: null, to: null, since: null }, reason: 'all' });
  });

  it('첫 달 안에서는 since 이후만, 마지막 달까지', () => {
    const p = { from: '2026-10', to: '2026-11', since: '2026-10-15' };
    expect(inBankPeriod({ date: '2026-10-14' }, p)).toBe(false);
    expect(inBankPeriod({ date: '2026-10-15' }, p)).toBe(true);
    expect(inBankPeriod({ date: '2026-11-30' }, p)).toBe(true);
    expect(inBankPeriod({ date: '2026-12-01' }, p)).toBe(false);
    expect(inBankPeriod({ date: '2026-09-30' }, { from: null, to: null, since: null })).toBe(true);
  });
});

describe('이미 있음 · 비슷한 기록', () => {
  it('올린 줄을 기록한 뒤 다시 올리면 0건 · 직접 적은 같은 날 같은 금액 비슷한 내용은 비슷한 기록', () => {
    const rows = parse([
      { date: '2026-11-01', amount: -9000, content: '가짜식당 강남점' },
      { date: '2026-11-02', amount: -4500, content: '가짜카페' },
      { date: '2026-11-03', amount: -7000, content: '완전히다른곳' },
    ]);
    const data = ledger({
      expenses: [
        expense({ id: 'manual-1', date: '2026-11-01', amount: 9000, accountId: 'acc-living-a', memo: '가짜식당' }),
        expense({ id: 'manual-2', date: '2026-11-03', amount: 7000, accountId: 'acc-living-a', memo: '병원비' }),
      ],
    });
    const st = bankRowStatuses(rows, data);
    expect(st.get(rows[0]!.id)).toMatchObject({ status: 'similar', matchId: 'manual-1', match: { kind: 'memo', fixed: false } });
    expect(st.get(rows[1]!.id)!.status).toBe('new');
    // 같은 날 · 같은 금액이면 내용이 달라도 겹치는 기록 (빠른 지출로 적은 것)
    expect(st.get(rows[2]!.id)).toMatchObject({ status: 'similar', matchId: 'manual-2', match: { kind: 'amount' } });

    const plan = buildBankPlan(planInput(rows, data));
    expect(plan.similar).toBe(2);
    expect(plan.overlaps.map((o) => [o.row.content, o.match.id, o.on])).toEqual([
      ['완전히다른곳', 'manual-2', false],
      ['가짜식당 강남점', 'manual-1', false],
    ]);
    expect(plan.toRecord.map((p) => p.row.content)).toEqual(['가짜카페']);
    // 줄마다 따로 기록 · 모두 따로 기록
    const keep = buildBankPlan(planInput(rows, data, { keepBoth: new Set([rows[2]!.id]) }));
    expect(keep.toRecord.map((p) => p.row.content)).toEqual(['완전히다른곳', '가짜카페']);
    expect(keep.overlaps.find((o) => o.row.id === rows[2]!.id)!.on).toBe(true);
    expect(buildBankPlan(planInput(rows, data, { includeSimilar: true })).toRecord).toHaveLength(3);

    // 기록한 뒤(같은 id 의 지출이 있음) 다시 올리면 더할 것이 없어요
    const after = ledger({
      expenses: [...data.expenses, ...plan.toRecord.map((p) => expense({ id: p.row.id, date: p.row.date, amount: p.amount, accountId: p.accountId! }))],
    });
    const again = buildBankPlan(planInput(rows, after));
    expect(again.existing).toBe(1);
    expect(again.toRecord).toHaveLength(0);
    // 되돌려 지운 줄은 다시 새 줄
    const undone = ledger({ expenses: after.expenses.map((e) => (e.id.startsWith('imp:') ? { ...e, deleted: true } : e)) });
    expect(buildBankPlan(planInput(rows, undone)).toRecord).toHaveLength(1);
  });

  it('자동으로 적힌 고정비 · 할부는 같은 금액 · 앞뒤 3일이면 겹치는 기록 (가계부 기록 하나는 한 줄에만)', () => {
    const rows = parse([
      { date: '2026-11-06', amount: -17000, content: '가짜구독서비스' },
      { date: '2026-11-07', amount: -17000, content: '다른가게' },
      { date: '2026-11-20', amount: -17000, content: '가짜구독서비스' },
    ]);
    const data = ledger({
      expenses: [
        expense({ id: 'fx:f1:2026-11', date: '2026-11-05', amount: 17000, accountId: 'acc-living-a', memo: '가짜구독', fixedExpenseId: 'f1' }),
      ],
    });
    const st = bankRowStatuses(rows, data);
    expect(st.get(rows[0]!.id)).toMatchObject({ status: 'similar', match: { id: 'fx:f1:2026-11', kind: 'fixed', fixed: true } });
    expect(st.get(rows[1]!.id)!.status).toBe('new');
    expect(st.get(rows[2]!.id)!.status).toBe('new');
    expect(buildBankPlan(planInput(rows, data)).toRecord.map((p) => p.row.date)).toEqual(['2026-11-20', '2026-11-07']);
  });

  it('금액만 다른 고정비는 건너뛰지 않고 알려 줘요. 같은 결제로 고르면 가계부 금액을 고치고 그 줄은 건너뛰어요', () => {
    const rows = parse([
      { date: '2026-11-27', amount: -163200, content: '가짜아파트 관리비' },
      { date: '2026-11-27', amount: -5000, content: '가짜편의점' },
    ]);
    const data = ledger({
      expenses: [
        expense({ id: 'fx:f2:2026-11', date: '2026-11-25', amount: 150000, accountId: 'acc-living-a', memo: '관리비', fixedExpenseId: 'f2' }),
      ],
    });
    const plan = buildBankPlan(planInput(rows, data));
    expect(plan.similar).toBe(0);
    expect(plan.amountDiffs.map((o) => [o.row.content, o.match.id, o.match.amount, o.on])).toEqual([['가짜아파트 관리비', 'fx:f2:2026-11', 150000, false]]);
    expect(plan.toRecord).toHaveLength(2);
    expect(plan.fixes).toEqual([]);

    const merged = buildBankPlan(planInput(rows, data, { mergeAmount: new Set([rows[0]!.id]) }));
    expect(merged.toRecord.map((p) => p.row.content)).toEqual(['가짜편의점']);
    expect(merged.fixes).toEqual([{ id: 'fx:f2:2026-11', amount: 163200 }]);
    // 금액을 고친 뒤 다시 올리면 같은 금액의 고정비라 겹치는 기록으로 건너뛰어요
    const after = ledger({ expenses: data.expenses.map((e) => ({ ...e, amount: 163200 })) });
    const again = buildBankPlan(planInput(rows, after));
    expect(again.overlaps.map((o) => o.match.kind)).toEqual(['fixed']);
    expect(again.toRecord.map((p) => p.row.content)).toEqual(['가짜편의점']);
  });
});

describe('가게 이름으로 기억한 카테고리 · 확인할 줄', () => {
  const rows = parse([
    { date: '2026-11-01', amount: -9000, content: '가짜식당 강남점', major: '식비' },
    { date: '2026-11-02', amount: -3000, content: '가짜식당 강남점', major: '식비' },
    { date: '2026-11-03', amount: -4500, content: '처음가는가게', major: '식비' },
    { date: '2026-11-04', amount: -7000, content: '모르는분류가게', major: '없는분류' },
  ]);

  it('확인할 줄: 카테고리 없는 줄, (전에 올린 적이 있으면) 처음 보는 가게', () => {
    const first = buildBankPlan(planInput(rows, ledger()));
    expect(first.rows.map((p) => p.review)).toEqual([null, null, null, null]);
    expect(first.reviewCount).toBe(0);

    const data = ledger({
      expenses: [expense({ id: 'imp:banksalad:2026-10-01T12:00:00:-9000:abc', date: '2026-10-01', amount: 9000, accountId: 'acc-living-a', memo: '가짜식당 강남점 · 점심' })],
    });
    const known = bankKnownMerchants(data);
    expect([...known]).toEqual(['가짜식당강남점']);
    const plan = buildBankPlan(planInput(rows, data, { knownMerchants: known }));
    expect(plan.rows.map((p) => [p.row.content, p.review])).toEqual([
      ['모르는분류가게', 'new'],
      ['처음가는가게', 'new'],
      ['가짜식당 강남점', null],
      ['가짜식당 강남점', null],
    ]);
    expect(plan.reviewCount).toBe(2);
  });

  it('기억한 가게는 설정 칸 JSON 으로 쓰고 읽어요', () => {
    const next = { 예전가게: 'c-trans', 가짜식당강남점: 'c-cafe' };
    expect(decodeBankMerchants(encodeBankMerchants(next))).toEqual(next);
    expect(encodeBankMerchants({})).toBe('');
    expect(decodeBankMerchants('{oops')).toBeUndefined();
    expect(decodeBankMerchants('')).toBeUndefined();
  });
});

describe('카테고리는 뱅크샐러드 대분류 그대로', () => {
  const cats = ledger().categories;
  it('이름이 같은 카테고리, 없으면 더할 카테고리 id (지운 카테고리는 없는 것으로)', () => {
    expect(resolveBankCategory({ major: '식비' }, cats)).toBe('c-food');
    expect(resolveBankCategory({ major: ' 식 비 ' }, cats)).toBe('c-food');
    expect(resolveBankCategory({ major: '종교' }, cats)).toBe('bs:종교');
    expect(resolveBankCategory({ major: '식비' }, cats.map((c) => ({ ...c, deleted: c.id === 'c-food' })))).toBe('bs:식비');
    expect(resolveBankCategory({ major: '' }, cats)).toBeNull();
  });

  it('없는 대분류는 기록할 때 카테고리로 더해요: 기본 아이콘 · 역할, 지운 같은 id 는 되살려요', () => {
    const data = ledger();
    const rows = parse([
      { date: '2026-11-01', amount: -9000, content: '가짜식당', major: '식비' },
      { date: '2026-11-02', amount: -3000, content: '가짜헌금', major: '종교' },
      { date: '2026-11-03', amount: -4500, content: '가짜가게', major: '새분류' },
      { date: '2026-11-04', amount: -4500, content: '가짜가게2', major: '새분류' },
    ]);
    const plan = buildBankPlan(planInput(rows, data));
    expect(plan.newCategories.map((c) => [c.id, c.name, c.icon, c.defaultAccountRole])).toEqual([
      ['bs:종교', '종교', 'envelope', 'fixed'],
      ['bs:새분류', '새분류', 'dots', 'fixed'],
    ]);
    expect(plan.rows.find((p) => p.row.content === '가짜헌금')!.categoryId).toBe('bs:종교');
    // 뺀 줄의 분류는 더하지 않아요
    const out = buildBankPlan(planInput(rows, data, { excluded: new Set([rows[2]!.id, rows[3]!.id]) }));
    expect(out.newCategories.map((c) => c.name)).toEqual(['종교']);
    const back = newBankCategories(['새분류'], { ...data, categories: [...data.categories, { id: 'bs:새분류', name: '새분류', icon: 'tag', defaultAccountRole: 'fixed', order: 2, deleted: true }] });
    expect(back).toEqual([{ id: 'bs:새분류', name: '새분류', icon: 'tag', defaultAccountRole: 'fixed', order: 3, deleted: false }]);
  });
});

describe('통장 (생활비 · 용돈 · 이벤트)', () => {
  it('쓴 사람의 생활비 항목 → 생활비, 그 밖 → 용돈. 이벤트 카테고리라도 청구가 아니면 이벤트통장으로 가지 않아요', () => {
    const rows = parse([
      { date: '2026-11-01', amount: -9000, major: '식비' },
      { date: '2026-11-02', amount: -50_000, major: '경조/선물' },
      { date: '2026-11-03', amount: -4500, major: '카페/간식' },
      { date: '2026-11-04', amount: -1000, major: '종교' },
    ]);
    const data = ledger();
    const plan = buildBankPlan(planInput(rows, data));
    const by = (major: string) => plan.toRecord.find((p) => p.row.major === major)!;
    expect(by('식비')).toMatchObject({ choice: 'living', accountId: 'acc-living-a', categoryId: 'c-food' });
    expect(by('경조/선물')).toMatchObject({ choice: 'allowance', accountId: 'acc-allow-a', categoryId: 'c-occ', claim: false });
    expect(by('카페/간식')).toMatchObject({ choice: 'allowance', accountId: 'acc-allow-a' });
    expect(by('종교')).toMatchObject({ choice: 'allowance', accountId: 'acc-allow-a', categoryId: 'bs:종교' });
  });

  it('수입은 월급통장, 내용 · 메모를 함께 남겨요', () => {
    const rows = parse([{ date: '2026-11-05', amount: 50_000, type: '수입', major: '미분류', content: '중고 판매', memo: '책' }]);
    const plan = buildBankPlan(planInput(rows, ledger(), { filter: { groups: new Set(), includeIncome: true } }));
    expect(plan.toRecord[0]).toMatchObject({ kind: 'income', accountId: 'acc-income', memo: '중고 판매 · 책', amount: 50_000 });
    expect(plan.incomeTotal).toBe(50_000);
    expect(bankMemo({ content: '가짜식당', memo: '' })).toBe('가짜식당');
  });
});

describe('이벤트 청구 (개인 돈으로 냈어요)', () => {
  it('청구로 고른 줄은 이벤트통장 · 여행을 묶을 수 있고, 이벤트통장이 없으면 청구하지 않아요', () => {
    const rows = parse([
      { date: '2026-11-01', amount: -9000, major: '식비' },
      { date: '2026-11-02', amount: -30_000, major: '여행/숙박' },
    ]);
    const data = ledger();
    const claims = new Map([
      [rows[0]!.id, null],
      [rows[1]!.id, 'trip-1'],
    ]);
    const plan = buildBankPlan(planInput(rows, data, { claims }));
    const food = plan.toRecord.find((p) => p.row.major === '식비')!;
    expect(food).toMatchObject({ claim: true, choice: 'event', accountId: 'acc-event', tripId: null });
    expect(plan.toRecord.find((p) => p.row.major === '여행/숙박')).toMatchObject({ claim: true, tripId: 'trip-1' });
    const noEvent = ledger({ accounts: data.accounts.filter((a) => a.role !== 'event') });
    const plan2 = buildBankPlan(planInput(rows, noEvent, { claims, accounts: recordAccountsFor(noEvent, person) }));
    expect(plan2.toRecord.every((p) => !p.claim)).toBe(true);
  });

  it('메모에 #청구 가 있는 줄만 처음부터 청구, 체크를 풀면 청구가 아니에요', () => {
    const rows = parse([
      { date: '2026-11-01', amount: -9000, major: '식비', memo: '#청구' },
      { date: '2026-11-02', amount: -30_000, major: '여행/숙박' },
    ]);
    const data = ledger();
    const plan = buildBankPlan(planInput(rows, data));
    expect(plan.toRecord.map((p) => [p.row.major, p.claim, p.accountId])).toEqual([
      ['여행/숙박', false, 'acc-allow-a'],
      ['식비', true, 'acc-event'],
    ]);
    const off = buildBankPlan(planInput(rows, data, { unclaimed: new Set([rows[0]!.id]) }));
    expect(off.toRecord.find((p) => p.row.major === '식비')).toMatchObject({ claim: false, accountId: 'acc-living-a' });
  });
});

describe('빼기 · 다시 넣기 · 늘 빼는 것 · 지난번에 뺀 것', () => {
  const rows = parse([
    { date: '2026-11-01', amount: -9000, content: '가짜식당' },
    { date: '2026-11-02', amount: -12_300, content: '하이패스', major: '교통' },
    { date: '2026-11-09', amount: -12_300, content: '하이패스', major: '교통' },
    { date: '2026-11-03', amount: -4500, content: '가짜카페', major: '카페/간식' },
  ]);
  const data = ledger();

  it('줄마다 빼면 회색 줄로 남고 기록하지 않아요. 다시 넣으면 돌아와요', () => {
    const id = rows[0]!.id;
    const plan = buildBankPlan(planInput(rows, data, { excluded: new Set([id]) }));
    expect(plan.rows.find((p) => p.row.id === id)!.excludedBy).toBe('manual');
    expect(plan.toRecord.map((p) => p.row.id)).not.toContain(id);
    expect(plan.excludedCount).toEqual({ manual: 1, remembered: 0, rule: 0 });
    const back = buildBankPlan(planInput(rows, data, { excluded: new Set() }));
    expect(back.toRecord.map((p) => p.row.id)).toContain(id);
  });

  it('같은 내용(가맹점) · 같은 분류를 한 번에 빼요', () => {
    expect(bankRuleMatches({ kind: 'content', value: '하이 패스' }, rows[1]!)).toBe(true);
    expect(bankRuleMatches({ kind: 'category', value: '카페/간식' }, rows[3]!)).toBe(true);
    expect(bankRuleMatches({ kind: 'category', value: '식비/한식' }, rows[0]!)).toBe(false);
    const plan = buildBankPlan(planInput(rows, data, { rules: [{ kind: 'content', value: '하이패스' }] }));
    expect(plan.excludedCount.rule).toBe(2);
    expect(plan.toRecord.map((p) => p.row.content).sort()).toEqual(['가짜식당', '가짜카페']);
    // 규칙에 걸린 줄도 하나만 다시 넣을 수 있어요
    const one = buildBankPlan(planInput(rows, data, { rules: [{ kind: 'content', value: '하이패스' }], reincluded: new Set([rows[1]!.id]) }));
    expect(one.toRecord.map((p) => p.row.id)).toContain(rows[1]!.id);
  });

  it('기록할 때 뺀 줄 id 를 기억하고, 다음에 겹치는 기간을 올리면 지난번에 뺀 것으로 빠져요. 다시 넣으면 기억에서 지워요', () => {
    const plan = buildBankPlan(planInput(rows, data, { excluded: new Set([rows[0]!.id]) }));
    const prefs = nextBankPrefs(null, { map: { 식비: 'c-food' }, plan, rules: [{ kind: 'content', value: '하이패스' }], personKey: 'a@x', today: '2026-12-04' });
    expect(prefs.skipped).toEqual([rows[0]!.id.replace('imp:banksalad:', '')]);
    expect(prefs.rules).toEqual([{ kind: 'content', value: '하이패스' }]);
    expect(prefs.last).toBe('2026-11-09');

    // 다음 올리기 (같은 파일): 뺀 줄은 '지난번에 뺀 것', 규칙 줄은 규칙으로 빠지고 나머지는 이미 있음
    const recorded = ledger({
      expenses: plan.toRecord.map((p) => expense({ id: p.row.id, date: p.row.date, amount: p.amount, accountId: p.accountId! })),
    });
    const next = buildBankPlan(planInput(rows, recorded, { rules: prefs.rules, skipped: prefs.skipped }));
    expect(next.rows.find((p) => p.row.id === rows[0]!.id)!.excludedBy).toBe('remembered');
    expect(next.toRecord).toHaveLength(0);

    // 다시 넣고 기록하면 기억에서 빠져요
    const reinc = buildBankPlan(planInput(rows, recorded, { rules: prefs.rules, skipped: prefs.skipped, reincluded: new Set([rows[0]!.id]) }));
    expect(reinc.toRecord.map((p) => p.row.id)).toEqual([rows[0]!.id]);
    expect(nextBankPrefs(prefs, { map: {}, plan: reinc, rules: prefs.rules }).skipped).toEqual([]);
  });

  it('뺀 줄 기억은 최근 18개월 · 최대 개수까지만', () => {
    const ids = ['2025-01-01T00:00:00:-1:aaaaaaa', '2025-06-01T00:00:00:-1:bbbbbbb', 'imp:banksalad:2026-11-01T00:00:00:-1:ccccccc', 'bad'];
    expect(trimSkippedIds(ids)).toEqual(['2025-06-01T00:00:00:-1:bbbbbbb', '2026-11-01T00:00:00:-1:ccccccc']);
    expect(trimSkippedIds(ids, 18, 1)).toEqual(['2026-11-01T00:00:00:-1:ccccccc']);
  });
});

describe('기억한 것 저장 (설정 칸 JSON)', () => {
  it('짧은 JSON 으로 쓰고 다시 읽어요 · 못 읽으면 없음', () => {
    const prefs = {
      map: { 식비: 'c-food', 종교: '' as const },
      last: '2026-11-30',
      skipped: ['2026-11-01T00:00:00:-1:ccccccc'],
      rules: [{ kind: 'content' as const, value: '하이패스' }, { kind: 'category' as const, value: '교통/주유' }],
      uploads: { 'a@x': { at: '2026-12-04', from: '2026-11-01', to: '2026-11-30' } },
    };
    const cell = encodeBankPrefs(prefs);
    expect(JSON.parse(cell).rules).toEqual([['c', '하이패스'], ['k', '교통/주유']]);
    expect(decodeBankPrefs(cell)).toEqual(prefs);
    expect(encodeBankPrefs({ map: {}, last: null, skipped: [], rules: [] })).toBe('');
    expect(decodeBankPrefs('not json')).toBeUndefined();
    expect(decodeBankPrefs('')).toBeUndefined();
  });
});

describe('마지막으로 올린 날', () => {
  it('사람마다 남기고 lastBankUpload 로 읽어요. 홈 · 올리기 화면 문구', () => {
    const rows = parse([{ date: '2026-11-01', amount: -9000 }, { date: '2026-11-20', amount: -4500 }]);
    const plan = buildBankPlan(planInput(rows, ledger()));
    const prefs = nextBankPrefs(
      { map: {}, last: null, skipped: [], rules: [], uploads: { 'b@x': { at: '2026-11-01', from: null, to: null } } },
      { map: {}, plan, rules: [], personKey: 'a@x', today: '2026-12-04' },
    );
    const data = ledger({ settings: { ...ledger().settings, bankImport: prefs } });
    expect(lastBankUpload(data, 'A@x')).toEqual({ at: '2026-12-04', from: '2026-11-01', to: '2026-11-20', personKey: 'a@x' });
    expect(lastBankUpload(data, 'b@x')!.at).toBe('2026-11-01');
    expect(lastBankUpload(data)!.personKey).toBe('a@x');
    expect(lastBankUpload(data, 'c@x')).toBeNull();
    expect(lastBankUpload(ledger(), 'a@x')).toBeNull();
    expect(bankUploadLine(lastBankUpload(data, 'a@x'), '2026-12-10')).toBe('마지막으로 올린 날 12/4 · 새로 올릴 내역 있을 수 있어요');
    expect(bankUploadLine(lastBankUpload(data, 'a@x'), '2026-12-04')).toBe('마지막으로 올린 날 12/4 · 11/1~11/20 내역');
    expect(bankUploadLine(null, '2026-12-04')).toBeNull();
  });
});

describe('뱅샐현황 (자산 · 대출)', () => {
  it('3 · 5 · 6 섹션만 읽고 고객정보는 읽지 않아요. 같은 이름 대출은 6.대출현황 줄을 써요', () => {
    const items = parseBanksaladSummary(summarySheet().rows);
    expect(items).toEqual([
      { group: '자산', kind: '자유입출금', name: '가짜은행 통장', amount: 1_000_000, principal: null, rate: null, interest: null },
      { group: '자산', kind: '자유입출금', name: '모의 생활통장', amount: 200_000, principal: null, rate: null, interest: null },
      { group: '자산', kind: '저축성', name: '예시 적금', amount: 3_000_000, principal: null, rate: null, interest: null },
      { group: '부채', kind: '장기대출', name: '모의 카드론', amount: 1_000_000, principal: null, rate: null, interest: null },
      { group: '투자', kind: '주식', name: '가짜전자', amount: 1_100_000, principal: 1_000_000, rate: 10, interest: null },
      { group: '부채', kind: '주택담보대출', name: '가짜 주택대출', amount: 50_000_000, principal: 80_000_000, rate: null, interest: 3.9 },
    ]);
    expect(JSON.stringify(items)).not.toContain('홍길동');
    expect(JSON.stringify(items)).not.toContain('900');
  });

  it('파일과 함께 읽고, 같은 기준일이면 같은 id (덮어쓰기) · 최근 현황 합계', () => {
    const r = parseBanksalad([ledgerSheet([{ date: '2026-11-01', amount: -1000 }]), summarySheet()], { fileName: 'x-2026-12-05.xlsx' });
    if (!r.ok) throw new Error('not ok');
    expect(r.assets).toHaveLength(6);
    const rows = assetSnapshotRows(r.assets, r.baseDate!);
    expect(rows[0]!.id).toBe('asset:2026-12-05:자산:가짜은행 통장');
    expect(assetSnapshotRows(r.assets, '2026-12-05').map((x) => x.id)).toEqual(rows.map((x) => x.id));
    expect(assetSnapshotRows([r.assets[0]!, r.assets[0]!], '2026-12-05')[1]!.id).toBe('asset:2026-12-05:자산:가짜은행 통장:2');
    const old = assetSnapshotRows([{ ...r.assets[0]!, amount: 1 }], '2026-11-01');
    const view = latestAssetSnapshot({ assets: [...old, ...rows] })!;
    expect(view).toMatchObject({ date: '2026-12-05', assets: 4_200_000, debts: 51_000_000, investments: 1_100_000, net: -46_800_000 });
    expect(latestAssetSnapshot({})).toBeNull();
  });
});

describe('많은 줄', () => {
  it('2,500줄도 계획을 금방 만들어요', () => {
    const many: FakeRow[] = Array.from({ length: 2500 }, (_, i) => ({
      date: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      time: `${String(i % 24).padStart(2, '0')}:00:00`,
      amount: -(1000 + i),
      content: `가짜가게${i % 40}`,
    }));
    const rows = parse(many);
    const t = Date.now();
    const plan = buildBankPlan(planInput(rows, ledger()));
    expect(plan.toRecord).toHaveLength(2500);
    expect(plan.byMonth).toHaveLength(12);
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe('뱅크샐러드가 원본 (PLAN 0장): 다시 올리면 고치고, 없어진 줄은 지우고, #청구 는 청구로', () => {
  const imported = (r: BankRow, p: Partial<Expense> = {}): Expense => ({
    ...expense({ date: r.date, amount: Math.abs(r.amount), accountId: 'acc-living-a', categoryId: 'c-food' }),
    id: r.id, memo: bankMemo(r), author: 'a@x', ...p,
  });

  it('전에 올린 줄의 카테고리 · 내용이 바뀌었으면 엑셀 값으로 고쳐요 (그대로면 건너뛰기만)', () => {
    const rows = parse([
      { date: '2026-11-01', amount: -9000, major: '식비', content: '가짜식당' },
      { date: '2026-11-02', amount: -4500, major: '식비', content: '가짜카페', memo: '친구랑' },
    ]);
    // 두 번째 줄은 그때 '식비' 였는데 뱅크샐러드에서 '카페/간식' 으로 고쳤다고 쳐요
    const moved = parse([{ date: '2026-11-02', amount: -4500, major: '카페/간식', content: '가짜카페', memo: '친구랑' }])[0]!;
    const data = ledger({ expenses: [imported(rows[0]!), imported(rows[1]!, { memo: '가짜카페' })] });
    const plan = buildBankPlan(planInput([rows[0]!, moved], data));
    expect(plan.existing).toBe(2);
    expect(plan.toRecord).toEqual([]);
    expect(plan.updates).toEqual([{ id: moved.id, date: '2026-11-02', amount: 4500, categoryId: 'c-cafe', subcategory: '', memo: '가짜카페 · 친구랑' }]);
  });

  it('가계부에서 고친 금액은 다시 올려도 엑셀 금액으로 되돌리지 않아요 (엑셀 금액은 줄 id 에 들어 있어요)', () => {
    const r = parse([{ date: '2026-11-01', amount: -9000, major: '식비', content: '가짜식당' }])[0]!;
    const data = ledger({ expenses: [imported(r, { amount: 7000 })] });
    expect(buildBankPlan(planInput([r], data)).updates).toEqual([]);
  });

  it('미리보기에서 금액을 고치면 고친 금액으로 기록하고 엑셀 금액을 알려 줘요 (같은 금액 · 0 은 무시)', () => {
    const rows = parse([
      { date: '2026-11-01', amount: -9000, content: '가짜식당' },
      { date: '2026-11-02', amount: -4500, content: '가짜카페' },
    ]);
    const plan = buildBankPlan(
      planInput(rows, ledger(), { amounts: new Map([[rows[0]!.id, 6000], [rows[1]!.id, 4500]]) }),
    );
    const a = plan.rows.find((p) => p.row.id === rows[0]!.id)!;
    expect(a).toMatchObject({ amount: 6000, bankAmount: 9000 });
    const b = plan.rows.find((p) => p.row.id === rows[1]!.id)!;
    expect(b.amount).toBe(4500);
    expect(b.bankAmount).toBeUndefined();
    expect(plan.total).toBe(10_500);
  });

  it('청구가 아니어도 줄을 여행에 묶고, 항목을 안 고르면 분류로 짐작해요', () => {
    const rows = parse([
      { date: '2026-11-01', amount: -120000, major: '여행/숙박', content: '가짜호텔' },
      { date: '2026-11-02', amount: -9000, major: '식비', content: '가짜식당' },
      { date: '2026-11-03', amount: -3000, major: '식비', content: '가짜편의점' },
    ]);
    const plan = buildBankPlan(
      planInput(rows, ledger(), {
        trips: new Map([
          [rows[0]!.id, { tripId: 't1', item: null }],
          [rows[1]!.id, { tripId: 't1', item: 'tour' }],
        ]),
      }),
    );
    const by = (i: number) => plan.rows.find((p) => p.row.id === rows[i]!.id)!;
    expect(by(0)).toMatchObject({ tripId: 't1', tripItem: 'stay', claim: false });
    expect(by(1)).toMatchObject({ tripId: 't1', tripItem: 'tour' });
    expect(by(2)).toMatchObject({ tripId: null, tripItem: null });
  });

  it('소분류도 뱅크샐러드대로: 소분류만 바뀌어도 고쳐요', () => {
    const before = parse([{ date: '2026-11-01', amount: -9000, major: '식비', minor: '외식', content: '가짜식당' }])[0]!;
    const after = parse([{ date: '2026-11-01', amount: -9000, major: '식비', minor: '배달', content: '가짜식당' }])[0]!;
    const same = ledger({ expenses: [imported(before, { subcategory: '외식' })] });
    expect(buildBankPlan(planInput([before], same)).updates).toEqual([]);
    const plan = buildBankPlan(planInput([after], same));
    expect(plan.updates).toMatchObject([{ id: after.id, categoryId: 'c-food', subcategory: '배달' }]);
  });

  it('올린 사람이 전에 올린 줄 중 이번 파일 기간 안에 없는 것은 지울 목록, 다른 사람 · 기간 밖 · 직접 적은 기록은 그대로', () => {
    const rows = parse([
      { date: '2026-11-01', amount: -9000, content: '가짜식당' },
      { date: '2026-11-20', amount: -3000, content: '가짜분식' },
    ]);
    const old = parse([{ date: '2026-11-10', amount: -7000, content: '지운가게' }])[0]!;
    const outside = parse([{ date: '2026-10-30', amount: -1000, content: '지난달' }])[0]!;
    const other = parse([{ date: '2026-11-11', amount: -2000, content: '남의가게' }])[0]!;
    const data = ledger({
      expenses: [
        imported(old),
        imported(outside),
        imported(other, { author: 'b@x' }),
        { ...expense({ date: '2026-11-12', amount: 5000, accountId: 'acc-living-a' }), id: 'manual-1', author: 'a@x' },
      ],
    });
    const plan = buildBankPlan(planInput(rows, data, { author: 'a@x' }));
    expect(plan.gone.map((e) => e.id)).toEqual([old.id]);
    expect(buildBankPlan(planInput(rows, data)).gone).toEqual([]);
  });

  it('메모에 #청구 가 있으면 이벤트 청구로 넣고, 남길 내용에서는 #청구 를 빼요', () => {
    const rows = parse([{ date: '2026-11-03', amount: -50_000, major: '경조/선물', content: '가짜꽃집', memo: '#청구 엄마 생신' }]);
    expect(hasBankClaimTag(rows[0]!)).toBe(true);
    const plan = buildBankPlan(planInput(rows, ledger()));
    expect(plan.toRecord[0]).toMatchObject({ claim: true, choice: 'event', accountId: 'acc-event', memo: '가짜꽃집 · 엄마 생신' });
  });
});
