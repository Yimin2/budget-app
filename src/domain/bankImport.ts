/**
 * 엑셀 내역 올리기 (PLAN 4-16): 뱅크샐러드 '엑셀로 내보내기' 파일을 가계부 지출로 옮겨요.
 * 엑셀을 읽는 라이브러리와 떼어 둔 순수 함수예요 — 시트는 칸 값의 2차원 배열(BankSheet)로 받아요.
 *
 * - 시트 '가계부 내역': 날짜 | 시간 | 타입 | 대분류 | 소분류 | 내용 | 금액 | 화폐 | 결제수단 | 메모 (금액은 나간 돈이 음수)
 * - 시트 '뱅샐현황': 'N.제목' 칸으로 나뉜 요약. 3.재무현황 · 5.투자현황 · 6.대출현황만 읽어요
 *   (1.고객정보 · 2.현금흐름 · 4.보험은 읽지 않아요 — 이름 · 나이 · 신용점수는 저장하지 않아요)
 * - 줄마다 정해진 id: imp:banksalad:<날짜>T<시간>:<금액>:<내용+결제수단 짧은 해시> — 다시 올려도 두 번 들어가지 않아요
 */
import { formatNumber } from './money';
import { addMonths, compareMonth, monthOf } from './dates';
import { defaultRecordChoice, type RecordAccounts, type RecordChoice } from './accountModel';
import type {
  Account, AssetGroup, AssetSnapshotRow, BankImportPrefs, BankRule, BankUpload, Category, Expense, Id, ISODate, LedgerData, Won, YearMonth,
} from './types';

/* ---------- 시트 ---------- */

/** 엑셀 칸 값 (read-excel-file 이 주는 값: 글 · 숫자 · 참거짓 · 날짜(UTC) · 빈 칸) */
export type BankCell = string | number | boolean | Date | null | undefined;

export interface BankSheet {
  name: string;
  rows: BankCell[][];
}

export const BANKSALAD_LEDGER_SHEET = '가계부 내역';
export const BANKSALAD_SUMMARY_SHEET = '뱅샐현황';
export const BANKSALAD_HEADERS = ['날짜', '시간', '타입', '대분류', '소분류', '내용', '금액', '화폐', '결제수단', '메모'] as const;
type BanksaladHeader = (typeof BANKSALAD_HEADERS)[number];
/** 꼭 있어야 하는 머리글 (화폐 · 결제수단 · 메모 · 소분류는 없어도 읽어요) */
const REQUIRED_HEADERS: BanksaladHeader[] = ['날짜', '타입', '대분류', '내용', '금액'];

export const BANK_ID_PREFIX = 'imp:banksalad:';
/** 엑셀 파일 크기 한도 (12개월 2,500줄 파일이 수백 KB) */
export const MAX_BANK_FILE_BYTES = 10 * 1024 * 1024;

export const BANK_UNKNOWN_FORMAT =
  '뱅크샐러드에서 내보낸 엑셀 파일이 아니에요. 뱅크샐러드 앱 › 설정 › 내 데이터 내보내기로 받은 .xlsx 파일을 골라 주세요';

const DAY_MS = 86_400_000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const pad = (n: number) => String(n).padStart(2, '0');

function text(c: BankCell): string {
  if (c === null || c === undefined) return '';
  if (c instanceof Date) return '';
  return String(c).trim();
}

function squash(s: string): string {
  return s.normalize('NFC').replace(/\s+/g, '').toLowerCase();
}

function isoOfUtc(d: Date): ISODate | null {
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 날짜 칸 → 'YYYY-MM-DD'. 날짜(UTC) · 엑셀 일련번호 · '2026-03-05' · '2026.3.5' 글자 */
export function bankDate(c: BankCell): ISODate | null {
  if (c instanceof Date) return isoOfUtc(c);
  if (typeof c === 'number' && Number.isFinite(c) && c > 0) return isoOfUtc(new Date(EXCEL_EPOCH + Math.floor(c) * DAY_MS));
  const m = /^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/.exec(text(c));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? isoOfUtc(dt) : null;
}

/** 시간 칸 → 'HH:MM:SS'. 'HH:MM(:SS)' 글자 · 하루 중 비율(0.5 = 12:00) · 날짜(UTC 시각). 없으면 '00:00:00' */
export function bankTime(c: BankCell): string {
  let secs: number | null = null;
  if (c instanceof Date && !Number.isNaN(c.getTime())) {
    secs = c.getUTCHours() * 3600 + c.getUTCMinutes() * 60 + c.getUTCSeconds();
  } else if (typeof c === 'number' && Number.isFinite(c)) {
    secs = Math.round((c - Math.floor(c)) * 86_400) % 86_400;
  } else {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(text(c));
    if (m) secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
  }
  if (secs === null || secs < 0 || secs >= 86_400) return '00:00:00';
  return `${pad(Math.floor(secs / 3600))}:${pad(Math.floor((secs % 3600) / 60))}:${pad(secs % 60)}`;
}

/** 금액 칸 → 정수 (음수 = 나간 돈). '−12,000' · '12,000원' 글자도 읽어요 */
export function bankAmount(c: BankCell): number | null {
  if (typeof c === 'number') return Number.isFinite(c) ? Math.round(c) : null;
  const s = text(c).replace(/[,\s원₩]/g, '').replace(/[−–]/g, '-');
  if (!/^[-+]?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s));
}

/** 짧은 해시 (FNV-1a 32비트, 36진수 7자리) — 같은 글자면 늘 같아요 */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (const ch of s.normalize('NFC')) {
    const code = ch.codePointAt(0)!;
    h ^= code & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
    if (code > 0xff) {
      h ^= code >>> 8;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return h.toString(36).padStart(7, '0');
}

/** 줄의 정해진 id (같은 날 · 시각 · 금액 · 내용 · 결제수단이 또 있으면 뒤에 :2 · :3) */
export function bankImportId(row: { date: ISODate; time: string; amount: number; content: string; payment: string }): Id {
  return `${BANK_ID_PREFIX}${row.date}T${row.time}:${row.amount}:${shortHash(`${row.content}|${row.payment}`)}`;
}

/** id 의 날짜 ('imp:banksalad:' 가 있든 없든). 못 읽으면 null */
export function bankIdDate(id: string): ISODate | null {
  const m = /^(?:imp:banksalad:)?(\d{4}-\d{2}-\d{2})T/.exec(id);
  return m ? m[1]! : null;
}

export type BankType = '지출' | '수입' | '이체';

/** '가계부 내역' 한 줄 */
export interface BankRow {
  id: Id;
  /** 엑셀 줄 번호 (1부터, 머리글 포함) */
  line: number;
  date: ISODate;
  time: string;
  type: BankType;
  /** 대분류 (빈 칸이면 '미분류') */
  major: string;
  minor: string;
  /** 내용 (가맹점 · 받는 사람) */
  content: string;
  /** 금액 (음수 = 나간 돈) */
  amount: number;
  currency: string;
  /** 결제수단 (카드 · 통장 이름) */
  payment: string;
  memo: string;
}

export interface BankProblem {
  line: number;
  reason: string;
}

/** 자산 · 대출 현황 한 줄 (저장 전) */
export interface AssetItem {
  group: AssetGroup;
  kind: string;
  name: string;
  amount: Won;
  principal: Won | null;
  rate: number | null;
  interest: number | null;
}

export type BankParseResult =
  | {
      ok: true;
      rows: BankRow[];
      problems: BankProblem[];
      /** 원화가 아닌 줄 수 (기록하지 않아요) */
      foreign: number;
      /** 뱅샐현황 시트의 자산 · 대출 (시트가 없으면 빈 목록) */
      assets: AssetItem[];
      /** 자산 기준일: 파일 이름의 마지막 날짜 → 내역의 마지막 날 */
      baseDate: ISODate | null;
    }
  | { ok: false; error: string };

function headerIndex(row: BankCell[]): Partial<Record<BanksaladHeader, number>> | null {
  const idx: Partial<Record<BanksaladHeader, number>> = {};
  row.forEach((c, i) => {
    const h = squash(text(c)) as BanksaladHeader;
    if ((BANKSALAD_HEADERS as readonly string[]).includes(h) && idx[h] === undefined) idx[h] = i;
  });
  return REQUIRED_HEADERS.every((h) => idx[h] !== undefined) ? idx : null;
}

/** '가계부 내역' 머리글 줄 찾기 (위 10줄 안). 못 찾으면 null */
export function findBanksaladHeader(rows: BankCell[][]): { index: number; cols: Partial<Record<BanksaladHeader, number>> } | null {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const cols = headerIndex(rows[i] ?? []);
    if (cols) return { index: i, cols };
  }
  return null;
}

/** 뱅크샐러드 파일인지 머리글로 가늠 (시트 이름이 달라도 머리글이 맞으면 그 시트) */
export function findLedgerSheet(sheets: readonly BankSheet[]): BankSheet | null {
  const named = sheets.find((s) => squash(s.name) === squash(BANKSALAD_LEDGER_SHEET));
  if (named && findBanksaladHeader(named.rows)) return named;
  return sheets.find((s) => findBanksaladHeader(s.rows)) ?? null;
}

export function detectBankFormat(sheets: readonly BankSheet[]): 'banksalad' | null {
  return findLedgerSheet(sheets) ? 'banksalad' : null;
}

/** 파일 이름의 마지막 날짜 ('2025-12-05~2026-12-05.xlsx' → '2026-12-05') */
export function fileNameDate(name: string | null | undefined): ISODate | null {
  const all = [...(name ?? '').matchAll(/(\d{4})[-.]?(\d{2})[-.]?(\d{2})/g)].map((m) => bankDate(`${m[1]}-${m[2]}-${m[3]}`));
  const ok = all.filter((d): d is ISODate => !!d);
  return ok.length > 0 ? ok[ok.length - 1]! : null;
}

/** 엑셀 시트들 → 내역 · 자산. 뱅크샐러드 파일이 아니면 { ok: false } */
export function parseBanksalad(sheets: readonly BankSheet[], opts: { fileName?: string | null } = {}): BankParseResult {
  const sheet = findLedgerSheet(sheets);
  if (!sheet) return { ok: false, error: BANK_UNKNOWN_FORMAT };
  const { index, cols } = findBanksaladHeader(sheet.rows)!;
  const cell = (row: BankCell[], h: BanksaladHeader) => (cols[h] === undefined ? undefined : row[cols[h]!]);
  const rows: BankRow[] = [];
  const problems: BankProblem[] = [];
  const used = new Map<string, number>();
  let foreign = 0;
  for (let i = index + 1; i < sheet.rows.length; i++) {
    const raw = sheet.rows[i] ?? [];
    if (raw.every((c) => c === null || c === undefined || text(c) === '')) continue;
    const line = i + 1;
    const date = bankDate(cell(raw, '날짜'));
    const typeText = text(cell(raw, '타입'));
    const amount = bankAmount(cell(raw, '금액'));
    if (!date) {
      problems.push({ line, reason: '날짜를 읽지 못했어요' });
      continue;
    }
    if (typeText !== '지출' && typeText !== '수입' && typeText !== '이체') {
      problems.push({ line, reason: '타입이 지출 · 수입 · 이체가 아니에요' });
      continue;
    }
    if (amount === null) {
      problems.push({ line, reason: '금액을 읽지 못했어요' });
      continue;
    }
    const currency = text(cell(raw, '화폐')) || 'KRW';
    if (currency.toUpperCase() !== 'KRW') {
      foreign++;
      continue;
    }
    // 날짜 칸에 시각이 같이 들어 있으면(시간 칸이 비면) 그 시각
    const timeCell = cell(raw, '시간');
    const time = bankTime(timeCell === null || timeCell === undefined || text(timeCell) === '' ? cell(raw, '날짜') : timeCell);
    const content = text(cell(raw, '내용'));
    const payment = text(cell(raw, '결제수단'));
    const base = bankImportId({ date, time, amount, content, payment });
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    rows.push({
      id: n === 1 ? base : `${base}:${n}`,
      line,
      date,
      time,
      type: typeText,
      major: text(cell(raw, '대분류')) || '미분류',
      minor: text(cell(raw, '소분류')),
      content,
      amount,
      currency: 'KRW',
      payment,
      memo: text(cell(raw, '메모')),
    });
  }
  const summary = sheets.find((s) => squash(s.name) === squash(BANKSALAD_SUMMARY_SHEET));
  const assets = summary ? parseBanksaladSummary(summary.rows) : [];
  const lastRow = rows.reduce<ISODate | null>((m, r) => (m === null || r.date > m ? r.date : m), null);
  return { ok: true, rows, problems, foreign, assets, baseDate: fileNameDate(opts.fileName) ?? lastRow };
}

/* ---------- 뱅샐현황 (자산 · 대출) ---------- */

/** 'N.제목' (제목은 숫자가 아닌 글자로 시작 — 금리 '3.9' 같은 숫자 칸을 섹션으로 읽지 않게) */
const SECTION = /^\s*(\d{1,2})\s*\.\s*([^\d\s.].*)$/;
const STOP_WORDS = new Set(['총자산', '총부채', '순자산', '총계', '합계', '소계']);

function num(c: BankCell): number | null {
  if (typeof c === 'number') return Number.isFinite(c) ? c : null;
  const s = text(c);
  if (!s || s.startsWith('=')) return null;
  const clean = s.replace(/[,\s원%₩]/g, '');
  return /^[-+]?\d+(\.\d+)?$/.test(clean) ? Number(clean) : null;
}

/** 줄 안에서 'N.제목' 칸 (섹션 시작). 없으면 null */
function sectionOf(row: BankCell[]): number | null {
  for (const c of row) {
    if (typeof c !== 'string') continue;
    const m = SECTION.exec(c);
    if (m) return Number(m[1]);
  }
  return null;
}

/** 섹션마다 줄 범위 (제목 줄 다음부터 다음 섹션 전까지) */
function sections(rows: BankCell[][]): Map<number, BankCell[][]> {
  const out = new Map<number, BankCell[][]>();
  let cur: number | null = null;
  for (const row of rows) {
    const s = sectionOf(row ?? []);
    if (s !== null) {
      cur = s;
      out.set(s, []);
      continue;
    }
    if (cur !== null) out.get(cur)!.push(row ?? []);
  }
  return out;
}

function findCol(row: BankCell[], name: string, from = 0): number {
  for (let i = from; i < row.length; i++) if (squash(text(row[i])) === squash(name)) return i;
  return -1;
}

const round = (n: number | null, digits = 2) => (n === null ? null : Math.round(n * 10 ** digits) / 10 ** digits);

/** 3.재무현황: 왼쪽 자산(항목 · 상품명 · 금액), 오른쪽 부채. 항목 칸은 위아래로 합친 칸이라 빈 칸이면 위 항목 */
function parseFinance(rows: BankCell[][]): AssetItem[] {
  const hi = rows.findIndex((r) => findCol(r, '상품명') >= 0 && findCol(r, '금액') >= 0);
  if (hi < 0) return [];
  const header = rows[hi]!;
  const sides: { group: AssetGroup; kind: number; name: number; amount: number }[] = [];
  let from = 0;
  for (const group of ['자산', '부채'] as const) {
    const name = findCol(header, '상품명', from);
    const amount = name >= 0 ? findCol(header, '금액', name + 1) : -1;
    if (name < 0 || amount < 0) break;
    const kindCol = (() => {
      for (let i = name - 1; i >= from; i--) if (squash(text(header[i])) === '항목') return i;
      return Math.max(from, name - 1);
    })();
    sides.push({ group, kind: kindCol, name, amount });
    from = amount + 1;
  }
  const out: AssetItem[] = [];
  for (const side of sides) {
    let kind = '';
    for (const row of rows.slice(hi + 1)) {
      const k = text(row[side.kind]);
      if (STOP_WORDS.has(squash(k))) break;
      if (k && !k.startsWith('=')) kind = k.replace(/\s*자산$/, '').trim();
      const name = text(row[side.name]);
      const amount = num(row[side.amount]);
      if (!name || name.startsWith('=') || amount === null) continue;
      out.push({ group: side.group, kind, name, amount: Math.abs(Math.round(amount)), principal: null, rate: null, interest: null });
    }
  }
  return out;
}

/** 5.투자현황 · 6.대출현황: 머리글 이름으로 열을 찾아 '총계' 줄 전까지 */
function parseTable(
  rows: BankCell[][],
  group: AssetGroup,
  cols: { kind: string; name: string; company: string; amount: string; principal: string; rate?: string; interest?: string },
): AssetItem[] {
  const hi = rows.findIndex((r) => findCol(r, cols.kind) >= 0 && findCol(r, cols.amount) >= 0);
  if (hi < 0) return [];
  const h = rows[hi]!;
  const at = (name: string | undefined) => (name ? findCol(h, name) : -1);
  const c = {
    kind: at(cols.kind), name: at(cols.name), company: at(cols.company), amount: at(cols.amount), principal: at(cols.principal),
    rate: at(cols.rate), interest: at(cols.interest),
  };
  const out: AssetItem[] = [];
  for (const row of rows.slice(hi + 1)) {
    const kind = text(row[c.kind]);
    if (STOP_WORDS.has(squash(kind))) break;
    const name = (c.name >= 0 ? text(row[c.name]) : '') || (c.company >= 0 ? text(row[c.company]) : '');
    const amount = c.amount >= 0 ? num(row[c.amount]) : null;
    if (!name || name.startsWith('=') || amount === null) continue;
    const principal = c.principal >= 0 ? num(row[c.principal]) : null;
    out.push({
      group,
      kind,
      name,
      amount: Math.abs(Math.round(amount)),
      principal: principal === null ? null : Math.abs(Math.round(principal)),
      rate: c.rate >= 0 ? round(num(row[c.rate])) : null,
      interest: c.interest >= 0 ? round(num(row[c.interest])) : null,
    });
  }
  return out;
}

/**
 * 뱅샐현황 시트 → 자산 · 부채 · 투자. 3.재무현황(자산 · 부채), 5.투자현황(투자), 6.대출현황(부채)만 읽어요.
 * 6.대출현황에 같은 이름의 대출이 있으면 3.재무현황의 부채 줄 대신 그 줄(원금 · 금리가 있는)을 써요
 */
export function parseBanksaladSummary(rows: BankCell[][]): AssetItem[] {
  const sec = sections(rows);
  const finance = parseFinance(sec.get(3) ?? []);
  const invest = parseTable(sec.get(5) ?? [], '투자', {
    kind: '투자상품종류', name: '상품명', company: '금융사', amount: '평가금액', principal: '투자원금', rate: '수익률',
  });
  const loans = parseTable(sec.get(6) ?? [], '부채', {
    kind: '대출종류', name: '상품명', company: '금융사', amount: '대출잔액', principal: '대출원금', interest: '대출금리',
  });
  const loanNames = new Set(loans.map((l) => squash(l.name)));
  return [...finance.filter((f) => f.group !== '부채' || !loanNames.has(squash(f.name))), ...invest, ...loans];
}

/** 저장할 자산현황 줄. 같은 기준일 · 구분 · 이름이 또 있으면 id 뒤에 :2 · :3 */
export function assetSnapshotRows(items: readonly AssetItem[], date: ISODate): AssetSnapshotRow[] {
  const used = new Map<string, number>();
  return items.map((it) => {
    const base = `asset:${date}:${it.group}:${it.name.replace(/\s+/g, ' ').trim()}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return {
      id: n === 1 ? base : `${base}:${n}`,
      date,
      group: it.group,
      kind: it.kind,
      name: it.name,
      amount: it.amount,
      principal: it.principal,
      rate: it.rate,
      interest: it.interest,
      deleted: false,
    };
  });
}

export interface AssetSnapshotView {
  date: ISODate;
  items: AssetSnapshotRow[];
  /** 자산 합계 (구분 '자산'. 투자는 자산의 투자성 항목과 겹쳐 따로 셈) */
  assets: Won;
  debts: Won;
  investments: Won;
  /** 자산 − 부채 */
  net: Won;
}

/** 가장 최근 기준일의 자산 · 대출 현황 (홈 대시보드 순자산 · 자산 카드). 없으면 null */
export function latestAssetSnapshot(data: Pick<LedgerData, 'assets'>): AssetSnapshotView | null {
  const live = (data.assets ?? []).filter((a) => !a.deleted && /^\d{4}-\d{2}-\d{2}$/.test(a.date));
  if (live.length === 0) return null;
  const date = live.reduce((m, a) => (a.date > m ? a.date : m), live[0]!.date);
  const items = live.filter((a) => a.date === date);
  const sum = (g: AssetGroup) => items.filter((a) => a.group === g).reduce((s, a) => s + a.amount, 0);
  const assets = sum('자산');
  const debts = sum('부채');
  return { date, items, assets, debts, investments: sum('투자'), net: assets - debts };
}

/** 통장과 이을 수 있는 자산현황 줄: 마지막 기준일의 '자산' 묶음 (이름 · 종류 · 금액, 이름 겹치면 처음 것) */
export function assetAccountChoices(data: Pick<LedgerData, 'assets'>): { name: string; kind: string; amount: Won }[] {
  const snap = latestAssetSnapshot(data);
  if (!snap) return [];
  const seen = new Set<string>();
  const out: { name: string; kind: string; amount: Won }[] = [];
  for (const a of snap.items) {
    if (a.group !== '자산' || seen.has(a.name)) continue;
    seen.add(a.name);
    out.push({ name: a.name, kind: a.kind, amount: a.amount });
  }
  return out;
}

/**
 * 자산현황과 이은 통장의 잔액: 그 이름이 있는 가장 최근 기준일의 금액 {amount, date}.
 * 잇지 않았거나 자산현황에 그 이름이 없으면 null (기록으로 계산한 잔액을 써요)
 */
export function linkedAssetBalance(data: Pick<LedgerData, 'assets'>, account: Pick<Account, 'bankAsset'>): { amount: Won; date: ISODate } | null {
  const name = account.bankAsset?.trim();
  if (!name) return null;
  let best: { amount: Won; date: ISODate } | null = null;
  for (const a of data.assets ?? []) {
    if (a.deleted || a.group !== '자산' || a.name !== name || !/^\d{4}-\d{2}-\d{2}$/.test(a.date)) continue;
    if (!best || a.date > best.date) best = { amount: a.amount, date: a.date };
  }
  return best;
}

/* ---------- 어떤 줄을 기록할까 ---------- */

/** 처음엔 빼 두는 묶음 (켜면 기록해요) */
export const BANK_SKIP_GROUPS = ['이체', '내계좌이체', '카드대금', '저축', '투자', '현금', '금융수입', '급여', '기타수입'] as const;
export type BankSkipGroup = (typeof BANK_SKIP_GROUPS)[number];

/** expense = 나간 돈, income = 들어온 돈, refund = 지출 취소 · 환불(기록하지 않아요), null = 0원 */
export type BankKind = 'expense' | 'income' | 'refund';

export function bankKind(row: Pick<BankRow, 'amount' | 'type'>): BankKind | null {
  if (row.amount < 0) return 'expense';
  if (row.amount === 0) return null;
  return row.type === '지출' ? 'refund' : 'income';
}

/** 처음엔 빼 두는 묶음 (대분류가 묶음 이름이면 그 묶음, 타입이 이체면 '이체'). 아니면 null */
export function bankGroup(row: Pick<BankRow, 'major' | 'type'>): BankSkipGroup | null {
  const major = row.major.trim();
  if ((BANK_SKIP_GROUPS as readonly string[]).includes(major)) return major as BankSkipGroup;
  return row.type === '이체' ? '이체' : null;
}

export interface BankFilter {
  /** 켠 묶음 (기본은 비어 있어요 = 모두 빼요) */
  groups: ReadonlySet<string>;
  /** 수입도 기록 (월급통장으로). 기본 꺼짐 — 월급은 수입 계획에서 들어와요 */
  includeIncome: boolean;
}

export const DEFAULT_BANK_FILTER: BankFilter = { groups: new Set(), includeIncome: false };

/** 기록할 종류의 줄인지 (기간 · 중복 · 뺀 줄은 따로 봐요) */
export function bankRowIncluded(row: Pick<BankRow, 'amount' | 'type' | 'major'>, filter: BankFilter): boolean {
  const kind = bankKind(row);
  if (kind === null || kind === 'refund') return false;
  const g = bankGroup(row);
  if (g && !filter.groups.has(g)) return false;
  return kind === 'income' ? filter.includeIncome : true;
}

/** 묶음마다 줄 수 (BANK_SKIP_GROUPS 순서, 있는 묶음만) */
export function bankGroupCounts(rows: readonly BankRow[]): { group: BankSkipGroup; count: number }[] {
  const counts = new Map<BankSkipGroup, number>();
  for (const r of rows) {
    const g = bankGroup(r);
    if (g && bankKind(r) !== null && bankKind(r) !== 'refund') counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  return BANK_SKIP_GROUPS.filter((g) => counts.has(g)).map((group) => ({ group, count: counts.get(group)! }));
}

/* ---------- 기간 ---------- */

export interface BankPeriod {
  /** 첫 달 (null = 처음부터) */
  from: YearMonth | null;
  /** 마지막 달 (null = 끝까지) */
  to: YearMonth | null;
  /** 이 날부터 (첫 달 안에서만 뜻이 있어요). 지난번 올린 날 · 가계부 시작일 */
  since: ISODate | null;
}

export type BankPeriodReason = 'last' | 'start' | 'all';

/**
 * 가계부를 시작한 날: 지우지 않은 통장의 가장 이른 시작일, 없으면 가장 이른 지출.
 * 지출이 하나도 없으면 null (= 내역 전부)
 */
export function ledgerStartDate(data: Pick<LedgerData, 'accounts' | 'expenses'>): ISODate | null {
  const live = data.expenses.filter((e) => !e.deleted);
  if (live.length === 0) return null;
  const opening = data.accounts
    .filter((a) => !a.deleted && /^\d{4}-\d{2}-\d{2}$/.test(a.openingDate))
    .map((a) => a.openingDate)
    .sort();
  if (opening.length > 0) return opening[0]!;
  return live.map((e) => e.date).sort()[0]!;
}

/**
 * 처음 고를 기간: 가계부 시작일부터 → (기록이 없으면) 전부.
 * 뱅크샐러드가 원본이라 (PLAN 0장) 지난번 올린 줄도 다시 견줘서, 바뀐 줄은 고치고 없어진 줄은 지워요
 */
export function defaultBankPeriod(
  data: Pick<LedgerData, 'accounts' | 'expenses'>,
  _prefs?: Pick<BankImportPrefs, 'last'> | null,
): { period: BankPeriod; reason: BankPeriodReason } {
  const start = ledgerStartDate(data);
  if (start) return { period: { from: monthOf(start), to: null, since: start }, reason: 'start' };
  return { period: { from: null, to: null, since: null }, reason: 'all' };
}

export function inBankPeriod(row: Pick<BankRow, 'date'>, period: BankPeriod): boolean {
  const m = monthOf(row.date);
  if (period.from && compareMonth(m, period.from) < 0) return false;
  if (period.to && compareMonth(m, period.to) > 0) return false;
  if (period.since && period.from && m === period.from && row.date < period.since) return false;
  return true;
}

/** 달마다 줄 수 (오래된 달부터) */
export function bankMonthCounts(rows: readonly Pick<BankRow, 'date'>[]): { month: YearMonth; count: number }[] {
  const counts = new Map<YearMonth, number>();
  for (const r of rows) counts.set(monthOf(r.date), (counts.get(monthOf(r.date)) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => compareMonth(a[0], b[0])).map(([month, count]) => ({ month, count }));
}

/* ---------- 이미 있음 · 비슷한 기록 ---------- */

function bigrams(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
}

/** 내용이 비슷한지: 한쪽이 비었거나, 한쪽이 다른 쪽을 품거나, 두 글자 조각이 절반 넘게 같으면 */
export function similarMemo(a: string, b: string): boolean {
  const x = squash(a);
  const y = squash(b);
  if (!x || !y) return true;
  if (x.includes(y) || y.includes(x)) return true;
  const bx = bigrams(x);
  const by = bigrams(y);
  if (bx.length === 0 || by.length === 0) return false;
  const pool = [...by];
  let hit = 0;
  for (const g of bx) {
    const i = pool.indexOf(g);
    if (i >= 0) {
      hit++;
      pool.splice(i, 1);
    }
  }
  return (2 * hit) / (bx.length + by.length) >= 0.5;
}

export type BankRowStatus = 'new' | 'existing' | 'similar';

/**
 * 겹친 까닭: memo = 직접 적은 지출과 같은 날 · 같은 금액 · 비슷한 내용, fixed = 자동으로 적힌 고정비 · 할부와 같은 금액(앞뒤 3일),
 * amount = 직접 적은 지출과 같은 날 · 같은 금액 (내용은 달라요 — 빠른 지출 등), fixedAmount = 자동으로 적힌 고정비 · 할부와
 * 이름이 비슷하고 날짜가 가깝지만(앞뒤 5일) 금액이 달라요
 */
export type BankMatchKind = 'memo' | 'fixed' | 'amount' | 'fixedAmount';

/** 엑셀 줄과 겹치는 가계부 기록 */
export interface BankMatch {
  id: Id;
  kind: BankMatchKind;
  date: ISODate;
  amount: Won;
  memo: string;
  /** 자동으로 적힌 고정비 · 할부 */
  fixed: boolean;
}

export interface BankRowState {
  status: BankRowStatus;
  matchId?: Id;
  /** status 가 similar 일 때 겹치는 기록 */
  match?: BankMatch;
  /** 금액만 다른 고정비 · 할부 (status 는 new — 고르면 그 기록의 금액을 고치고 이 줄은 건너뛰어요) */
  amountDiff?: BankMatch;
}

/** 자동 기록과 엑셀 줄의 날짜가 이만큼 벌어져도 같은 결제로 봐요 (주말 · 결제일 밀림) */
export const BANK_FIXED_DAYS = 3;
export const BANK_FIXED_AMOUNT_DAYS = 5;

function dayNumber(date: ISODate): number {
  return Math.round(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / DAY_MS);
}

/** 두 쪽 다 글자가 있고 비슷한지 (빈 내용은 비슷하다고 보지 않아요) */
function similarName(a: string, b: string): boolean {
  return squash(a).length >= 2 && squash(b).length >= 2 && similarMemo(a, b);
}

/**
 * 줄마다: existing = 이미 올린 줄 (같은 id 의 지우지 않은 지출 · 수입), similar = 가계부에 이미 있는 기록과 겹쳐 보이는 줄
 * (BankMatchKind 의 memo → fixed → amount 순서로 찾고, 가계부 기록 하나는 한 줄에만 짝지어요), new = 그 밖.
 * 지운(되돌린) 줄은 new 예요
 */
export function bankRowStatuses(
  rows: readonly BankRow[],
  data: Pick<LedgerData, 'expenses' | 'transfers'>,
): Map<Id, BankRowState> {
  const live = new Set<string>();
  for (const e of data.expenses) if (!e.deleted && e.id.startsWith(BANK_ID_PREFIX)) live.add(e.id);
  for (const t of data.transfers) if (!t.deleted && t.id.startsWith(BANK_ID_PREFIX)) live.add(t.id);
  interface Cand { id: Id; memo: string; date: ISODate; amount: Won; day: number; fixed: boolean }
  const manual = new Map<string, Cand[]>();
  const fixedByAmount = new Map<Won, Cand[]>();
  const fixedAll: Cand[] = [];
  for (const e of data.expenses) {
    if (e.deleted || e.id.startsWith('imp:')) continue;
    const c: Cand = { id: e.id, memo: e.memo, date: e.date, amount: e.amount, day: dayNumber(e.date), fixed: !!e.fixedExpenseId };
    if (c.fixed) {
      fixedAll.push(c);
      const list = fixedByAmount.get(e.amount) ?? [];
      list.push(c);
      fixedByAmount.set(e.amount, list);
    } else {
      const k = `${e.date}|${e.amount}`;
      const list = manual.get(k) ?? [];
      list.push(c);
      manual.set(k, list);
    }
  }
  const used = new Set<Id>();
  const out = new Map<Id, BankRowState>();
  const open: BankRow[] = [];
  for (const r of rows) {
    if (live.has(r.id)) out.set(r.id, { status: 'existing' });
    else if (r.amount < 0) open.push(r);
    else out.set(r.id, { status: 'new' });
  }
  const take = (r: BankRow, c: Cand, kind: BankMatchKind) => {
    used.add(c.id);
    out.set(r.id, { status: 'similar', matchId: c.id, match: { id: c.id, kind, date: c.date, amount: c.amount, memo: c.memo, fixed: c.fixed } });
  };
  // 1) 직접 적은 지출: 같은 날 · 같은 금액 · 비슷한 내용
  for (const r of open) {
    const c = (manual.get(`${r.date}|${-r.amount}`) ?? []).find((m) => !used.has(m.id) && similarMemo(r.content, m.memo));
    if (c) take(r, c, 'memo');
  }
  // 2) 자동으로 적힌 고정비 · 할부: 같은 금액, 앞뒤 3일 (이름이 비슷한 것 · 가까운 날 먼저)
  for (const r of open) {
    if (out.has(r.id)) continue;
    const day = dayNumber(r.date);
    const c = (fixedByAmount.get(-r.amount) ?? [])
      .filter((m) => !used.has(m.id) && Math.abs(m.day - day) <= BANK_FIXED_DAYS)
      .sort((a, b) => Number(similarName(r.content, b.memo)) - Number(similarName(r.content, a.memo)) || Math.abs(a.day - day) - Math.abs(b.day - day))[0];
    if (c) take(r, c, 'fixed');
  }
  // 3) 직접 적은 지출: 같은 날 · 같은 금액 (내용이 달라도 — 빠른 지출)
  for (const r of open) {
    if (out.has(r.id)) continue;
    const c = (manual.get(`${r.date}|${-r.amount}`) ?? []).find((m) => !used.has(m.id));
    if (c) take(r, c, 'amount');
  }
  // 4) 금액만 다른 고정비 · 할부: 이름이 비슷하고 앞뒤 5일 — 건너뛰지 않고 알려만 줘요
  for (const r of open) {
    if (out.has(r.id)) continue;
    const day = dayNumber(r.date);
    const c = fixedAll
      .filter((m) => !used.has(m.id) && m.amount !== -r.amount && Math.abs(m.day - day) <= BANK_FIXED_AMOUNT_DAYS && similarName(r.content, m.memo))
      .sort((a, b) => Math.abs(a.day - day) - Math.abs(b.day - day))[0];
    if (c) {
      used.add(c.id);
      out.set(r.id, { status: 'new', amountDiff: { id: c.id, kind: 'fixedAmount', date: c.date, amount: c.amount, memo: c.memo, fixed: true } });
    } else {
      out.set(r.id, { status: 'new' });
    }
  }
  return out;
}

/* ---------- 늘 빼는 것 · 지난번에 뺀 것 ---------- */

/** 대분류 키 ('대분류/소분류' 는 소분류 규칙 · 짝에 써요) */
export function bankCategoryKey(row: Pick<BankRow, 'major' | 'minor'>, withMinor = false): string {
  return withMinor && row.minor ? `${row.major}/${row.minor}` : row.major;
}

export function bankRuleMatches(rule: BankRule, row: Pick<BankRow, 'content' | 'major' | 'minor'>): boolean {
  if (rule.kind === 'content') return squash(rule.value) !== '' && squash(rule.value) === squash(row.content);
  const v = rule.value.trim();
  return v.includes('/') ? v === bankCategoryKey(row, true) : v === row.major;
}

export function sameBankRule(a: BankRule, b: BankRule): boolean {
  return a.kind === b.kind && (a.kind === 'content' ? squash(a.value) === squash(b.value) : a.value.trim() === b.value.trim());
}

/** 규칙 글자: '‘하이패스’ 내용' · '‘교통’ 분류' */
export function bankRuleLabel(rule: BankRule): string {
  return rule.kind === 'content' ? `‘${rule.value}’ 내용` : `‘${rule.value}’ 분류`;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const EMPTY_BANK_PREFS: BankImportPrefs = { map: {}, last: null, skipped: [], rules: [] };

/** 지난번에 뺀 줄 id: 저장할 때는 앞의 'imp:banksalad:' 를 떼요 */
export function compactBankId(id: Id): string {
  return id.startsWith(BANK_ID_PREFIX) ? id.slice(BANK_ID_PREFIX.length) : id;
}

export function expandBankId(id: string): Id {
  return id.startsWith(BANK_ID_PREFIX) ? id : `${BANK_ID_PREFIX}${id}`;
}

/** 지난번에 뺀 줄을 기억하는 한도 */
export const BANK_SKIP_MONTHS = 18;
export const BANK_SKIP_MAX = 1000;

/** 뺀 줄 id 정리: 같은 것 하나만, 가장 최근 줄의 달에서 18개월 안의 것만, 많으면 최근 1,000개 (설정 칸 한 개에 들어가게) */
export function trimSkippedIds(ids: readonly string[], months = BANK_SKIP_MONTHS, max = BANK_SKIP_MAX): string[] {
  const uniq = [...new Set(ids.map(compactBankId))].filter((id) => bankIdDate(id) !== null);
  if (uniq.length === 0) return [];
  const newest = uniq.map((id) => bankIdDate(id)!).sort().at(-1)!;
  const cutoff = `${addMonths(monthOf(newest), -months)}-01`;
  return uniq
    .filter((id) => bankIdDate(id)! >= cutoff)
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    .slice(0, max)
    .sort();
}

/** 설정 칸에 쓰는 JSON (짧은 키). 비어 있으면 '' */
export function encodeBankPrefs(p: BankImportPrefs | null | undefined): string {
  if (!p) return '';
  const map = Object.fromEntries(Object.entries(p.map ?? {}).filter(([k, v]) => k.trim() && typeof v === 'string'));
  const rules = (p.rules ?? []).filter((r) => r.value.trim()).map((r) => [r.kind === 'content' ? 'c' : 'k', r.value.trim()]);
  const skip = trimSkippedIds(p.skipped ?? []);
  const up: Record<string, [ISODate, ISODate | null, ISODate | null]> = {};
  for (const [k, u] of Object.entries(p.uploads ?? {})) if (k.trim() && u && ISO.test(u.at)) up[k] = [u.at, u.from ?? null, u.to ?? null];
  const hasUp = Object.keys(up).length > 0;
  if (Object.keys(map).length === 0 && rules.length === 0 && skip.length === 0 && !p.last && !hasUp) return '';
  return JSON.stringify({ v: 1, map, last: p.last ?? null, skip, rules, ...(hasUp ? { up } : {}) });
}

/** 설정 칸 → 기억한 것. 비었거나 못 읽으면 undefined */
export function decodeBankPrefs(cell: unknown): BankImportPrefs | undefined {
  if (typeof cell !== 'string' || !cell.trim()) return undefined;
  try {
    const o = JSON.parse(cell) as Record<string, unknown>;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
    const map: Record<string, Id | ''> = {};
    if (o.map && typeof o.map === 'object' && !Array.isArray(o.map)) {
      for (const [k, v] of Object.entries(o.map as Record<string, unknown>)) if (k.trim() && typeof v === 'string') map[k] = v;
    }
    const last = typeof o.last === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.last) ? o.last : null;
    const skipped = Array.isArray(o.skip) ? trimSkippedIds(o.skip.filter((x): x is string => typeof x === 'string')) : [];
    const rules: BankRule[] = [];
    if (Array.isArray(o.rules)) {
      for (const r of o.rules) {
        if (!Array.isArray(r) || typeof r[1] !== 'string' || !r[1].trim()) continue;
        const rule: BankRule = { kind: r[0] === 'k' ? 'category' : 'content', value: r[1].trim() };
        if (!rules.some((x) => sameBankRule(x, rule))) rules.push(rule);
      }
    }
    const uploads: Record<string, BankUpload> = {};
    if (o.up && typeof o.up === 'object' && !Array.isArray(o.up)) {
      for (const [k, v] of Object.entries(o.up as Record<string, unknown>)) {
        if (!Array.isArray(v) || typeof v[0] !== 'string' || !ISO.test(v[0])) continue;
        const day = (x: unknown) => (typeof x === 'string' && ISO.test(x) ? x : null);
        uploads[k] = { at: v[0], from: day(v[1]), to: day(v[2]) };
      }
    }
    return { map, last, skipped, rules, ...(Object.keys(uploads).length > 0 ? { uploads } : {}) };
  } catch {
    return undefined;
  }
}

/* ---------- 마지막으로 올린 날 ---------- */

/**
 * 이 사람이 엑셀 내역을 마지막으로 올린 기록 (홈 대시보드 · 올리기 화면 맨 위). personKey 가 없으면 누구든 가장 최근.
 * 없으면 null
 */
export function lastBankUpload(
  data: Pick<LedgerData, 'settings'>,
  personKey?: string | null,
): (BankUpload & { personKey: string }) | null {
  const ups = Object.entries(data.settings.bankImport?.uploads ?? {});
  const pick = personKey ? ups.filter(([k]) => k.toLowerCase() === personKey.toLowerCase()) : ups;
  let best: (BankUpload & { personKey: string }) | null = null;
  for (const [k, u] of pick) if (!best || u.at > best.at) best = { ...u, personKey: k };
  return best;
}

function md(date: ISODate): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

/** '마지막으로 올린 날 12/4 · 새로 올릴 내역 있을 수 있어요' (오늘 올렸으면 '… · 11/1~12/4 내역'). 기록이 없으면 null */
export function bankUploadLine(upload: BankUpload | null | undefined, today: ISODate): string | null {
  if (!upload) return null;
  const head = `마지막으로 올린 날 ${md(upload.at)}`;
  if (upload.at < today) return `${head} · 새로 올릴 내역 있을 수 있어요`;
  return upload.from && upload.to ? `${head} · ${md(upload.from)}~${md(upload.to)} 내역` : head;
}

/* ---------- 카테고리 짝 ---------- */

/**
 * 뱅크샐러드 대분류 → 가계부 카테고리 이름 후보 (앞 이름 먼저). event 가 true 면 이벤트용 카테고리를 먼저 찾아요.
 * 목록에 없는 대분류는 이름이 같거나 '/' 로 나눈 한쪽 이름이 같은 카테고리
 */
export const BANK_CATEGORY_HINTS: Readonly<Record<string, { names: readonly string[]; event?: boolean }>> = {
  식비: { names: ['식비', '식사', '외식', '음식'] },
  '카페/간식': { names: ['카페', '간식', '음료', '디저트'] },
  '경조/선물': { names: ['경조사', '경조', '선물'], event: true },
  '여행/숙박': { names: ['여행', '숙박'], event: true },
  교통: { names: ['교통', '대중교통'] },
  자동차: { names: ['자동차', '차량', '주유', '교통'] },
  생활: { names: ['생활', '생필품', '생활용품', '마트'] },
  '주거/통신': { names: ['주거', '통신', '관리비', '공과금', '생활'] },
  '의료/건강': { names: ['의료', '병원', '건강', '약'] },
  '문화/여가': { names: ['문화', '여가', '취미', '놀이'] },
  '패션/쇼핑': { names: ['쇼핑', '패션', '의류'] },
  온라인쇼핑: { names: ['쇼핑', '온라인쇼핑', '생활'] },
  '뷰티/미용': { names: ['미용', '뷰티', '쇼핑'] },
  '교육/학습': { names: ['교육', '학습', '도서'] },
  종교: { names: ['헌금', '종교', '기부'] },
  금융: { names: ['금융', '수수료', '이자'] },
  미분류: { names: ['기타'] },
};

type PickCategory = Pick<Category, 'id' | 'name' | 'defaultAccountRole' | 'deleted'>;

/** 대분류와 이름이 똑같은 카테고리 (지운 것 빼고). 없으면 null */
export function exactBankCategory(major: string, categories: readonly PickCategory[]): Id | null {
  const k = squash(major);
  if (!k) return null;
  return categories.find((c) => !c.deleted && squash(c.name) === k)?.id ?? null;
}

/** 대분류(· 소분류)로 짐작한 카테고리. 못 찾으면 null */
export function suggestBankCategory(major: string, minor: string, categories: readonly PickCategory[]): Id | null {
  const live = categories.filter((c) => !c.deleted);
  const byName = (name: string, preferEvent: boolean) => {
    const same = live.filter((c) => squash(c.name) === squash(name));
    if (same.length === 0) return null;
    return ((preferEvent ? same.find((c) => c.defaultAccountRole === 'event') : undefined) ?? same[0])!.id;
  };
  const hint = BANK_CATEGORY_HINTS[major.trim()];
  const names = [major, ...(hint?.names ?? []), ...major.split('/'), ...(minor ? [minor] : [])];
  for (const n of names) {
    if (!n.trim()) continue;
    const id = byName(n, !!hint?.event);
    if (id) return id;
  }
  return null;
}

/** 줄의 카테고리: 저장한 짝('대분류/소분류' 먼저, 다음 '대분류'), 지운 카테고리면 없음 */
export function resolveBankCategory(
  row: Pick<BankRow, 'major' | 'minor'>,
  map: Readonly<Record<string, Id | ''>>,
  categories: readonly PickCategory[],
): Id | null {
  // 뱅크샐러드가 원본 (PLAN 0장): 대분류와 이름이 같은 카테고리가 있으면 저장한 짝보다 먼저
  const same = exactBankCategory(row.major, categories);
  if (same) return same;
  const v = map[bankCategoryKey(row, true)] ?? map[row.major];
  if (!v) return null;
  return categories.some((c) => c.id === v && !c.deleted) ? v : null;
}

/** 대분류마다 쓸 짝: 저장한 짝이 먼저, 없으면 짐작 ('' = 카테고리 없이) */
export function bankCategoryMap(
  majors: readonly { major: string; minor?: string }[],
  saved: Readonly<Record<string, Id | ''>>,
  categories: readonly PickCategory[],
): Record<string, Id | ''> {
  const out: Record<string, Id | ''> = { ...saved };
  for (const m of majors) {
    const same = exactBankCategory(m.major, categories);
    if (same) {
      out[m.major] = same;
      continue;
    }
    if (m.major in out) continue;
    out[m.major] = suggestBankCategory(m.major, '', categories) ?? '';
  }
  return out;
}

/* ---------- 가게 이름으로 기억한 카테고리 ---------- */

/** 기억하는 가게 수 한도 (설정 칸 한 개에 들어가게) */
export const BANK_MERCHANT_MAX = 600;

/** 가게 키: 내용의 빈칸을 없애고 소문자로, 앞 24글자. 내용이 비면 '' */
export function bankMerchantKey(content: string): string {
  return squash(content).slice(0, 24);
}

/** 전에 올린 적 있는 가게: 올려서 기록한 지출의 내용 + 기억한 가게 */
export function bankKnownMerchants(data: Pick<LedgerData, 'expenses' | 'settings'>): Set<string> {
  const out = new Set<string>(Object.keys(data.settings.bankMerchants ?? {}));
  for (const e of data.expenses) {
    if (e.deleted || !e.id.startsWith(BANK_ID_PREFIX)) continue;
    const k = bankMerchantKey(e.memo.split(' · ')[0] ?? '');
    if (k) out.add(k);
  }
  return out;
}

/**
 * 기록한 뒤 기억할 가게 → 카테고리: 이번에 줄에서 직접 고친 카테고리만 더해요 (카테고리를 없앤 가게는 잊어요).
 * 많으면 최근에 고친 600곳만
 */
export function nextBankMerchants(
  prev: Readonly<Record<string, Id>> | null | undefined,
  plan: Pick<BankPlan, 'toRecord'>,
  categoryOverrides: ReadonlyMap<Id, Id | ''>,
): Record<string, Id> {
  const out = new Map<string, Id>(Object.entries(prev ?? {}));
  for (const p of [...plan.toRecord].reverse()) {
    if (p.kind !== 'expense' || !categoryOverrides.has(p.row.id)) continue;
    const k = bankMerchantKey(p.row.content);
    if (!k) continue;
    out.delete(k);
    if (p.categoryId) out.set(k, p.categoryId);
  }
  return Object.fromEntries([...out.entries()].slice(-BANK_MERCHANT_MAX));
}

export function encodeBankMerchants(m: Readonly<Record<string, Id>> | null | undefined): string {
  const entries = Object.entries(m ?? {}).filter(([k, v]) => k.trim() && typeof v === 'string' && v);
  return entries.length === 0 ? '' : JSON.stringify(Object.fromEntries(entries.slice(-BANK_MERCHANT_MAX)));
}

export function decodeBankMerchants(cell: unknown): Record<string, Id> | undefined {
  if (typeof cell !== 'string' || !cell.trim()) return undefined;
  try {
    const o = JSON.parse(cell) as unknown;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
    const out: Record<string, Id> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) if (k.trim() && typeof v === 'string' && v) out[k] = v;
    return Object.keys(out).length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

/* ---------- 미리보기 계획 ---------- */

export type BankExcludedBy = 'manual' | 'remembered' | 'rule';

export interface BankPlanRow {
  row: BankRow;
  kind: 'expense' | 'income';
  status: 'new' | 'similar';
  /** 기록할 금액 (양수) */
  amount: Won;
  categoryId: Id | null;
  /** 지출이면 [생활비 · 용돈 · 이벤트], 수입이면 null (월급통장) */
  choice: RecordChoice | null;
  accountId: Id | null;
  /** 시트에 남길 내용: '내용 · 메모' */
  memo: string;
  excludedBy: BankExcludedBy | null;
  /** 빼게 한 규칙 (excludedBy 가 rule 일 때) */
  rule?: BankRule;
  /** 개인 돈으로 냈어요 (이벤트 청구): 통장은 이벤트, 낸 사람 = 쓴 사람 → 정산의 돌려받을 돈 */
  claim: boolean;
  /** 청구에 묶은 여행 (없으면 null) */
  tripId: Id | null;
  /** 겹치는 가계부 기록 (겹쳐도 따로 기록하기로 한 줄 · 금액만 다른 고정비) */
  match?: BankMatch;
  /** 확인이 필요한 까닭: category = 카테고리가 없어요, new = 처음 보는 가게. 없으면 null */
  review: 'category' | 'new' | null;
}

/** 겹치는 줄 하나 (미리보기의 '겹치는 기록' 목록) */
export interface BankOverlap {
  row: BankRow;
  match: BankMatch;
  /** 겹쳐도 따로 기록 (fixedAmount 는 반대로: true = 가계부 기록의 금액을 고치고 이 줄은 건너뛰어요) */
  on: boolean;
}

/** 전에 올린 줄을 엑셀 값으로 고치기 */
export interface BankUpdate {
  id: Id;
  date: ISODate;
  amount: Won;
  categoryId: Id | null;
  memo: string;
}

export interface BankPlanInput {
  rows: readonly BankRow[];
  /** 올리는 사람 (가계부 기록의 author). 주면 이 사람이 전에 올린 줄 중 파일에서 없어진 것을 찾아요 */
  author?: string | null;
  data: LedgerData;
  filter: BankFilter;
  period: BankPeriod;
  /** 겹치는 기록이 있는 줄도 모두 기록 */
  includeSimilar: boolean;
  /** 겹쳐도 따로 기록할 줄 */
  keepBoth?: ReadonlySet<Id>;
  /** 금액만 다른 고정비 · 할부: 가계부 기록의 금액을 엑셀 금액으로 고치고 건너뛸 줄 */
  mergeAmount?: ReadonlySet<Id>;
  /** 대분류 → 카테고리 (bankCategoryMap) */
  map: Readonly<Record<string, Id | ''>>;
  /** 가게 이름(bankMerchantKey) → 카테고리. 줄마다 고친 카테고리를 기억한 것 — 대분류 짝보다 먼저 봐요 */
  merchants?: Readonly<Record<string, Id>>;
  /** 전에 올린 적 있는 가게 (bankKnownMerchants). 비어 있으면 '처음 보는 가게'를 따지지 않아요 */
  knownMerchants?: ReadonlySet<string>;
  /** 줄마다 고친 카테고리 ('' = 없음) */
  categoryOverrides?: ReadonlyMap<Id, Id | ''>;
  /** 쓴 사람의 통장 */
  accounts: RecordAccounts;
  /** 줄마다 고른 [생활비 · 용돈 · 이벤트] */
  choiceOverrides?: ReadonlyMap<Id, RecordChoice>;
  /** 이벤트 청구(개인 돈으로 냈어요)로 고른 줄 → 묶을 여행 (없으면 null). 이벤트통장이 없으면 청구할 수 없어요 */
  claims?: ReadonlyMap<Id, Id | null>;
  /** 수입을 넣을 통장 (월급통장) */
  incomeAccountId: Id | null;
  /** 이번에 뺀 줄 */
  excluded?: ReadonlySet<Id>;
  /** 지난번에 뺐거나 규칙에 걸렸지만 다시 넣은 줄 */
  reincluded?: ReadonlySet<Id>;
  /** 미리보기에서 지운 줄 (기억하지 않아요) */
  removed?: ReadonlySet<Id>;
  /** 늘 빼는 규칙 + 이번에만 쓰는 규칙 */
  rules: readonly BankRule[];
  /** 지난번에 뺀 줄 (전체 id 또는 짧은 id) */
  skipped: readonly string[];
}

export interface BankPlan {
  /** 기간 · 종류에 맞는 줄 (중복 포함) */
  considered: number;
  /** 이미 올린 줄 (건너뛰어요) */
  existing: number;
  /** 겹치는 기록이 있는 줄 (따로 기록하기로 한 줄 포함) */
  similar: number;
  /** 겹치는 줄 목록 (날짜 최신 먼저) */
  overlaps: BankOverlap[];
  /** 금액만 다른 고정비 · 할부 줄 목록 */
  amountDiffs: BankOverlap[];
  /** 기록할 때 같이 고칠 가계부 지출의 금액 (mergeAmount 로 고른 줄) */
  fixes: { id: Id; amount: Won }[];
  /** 전에 올린 줄 중 엑셀에서 바뀐 것: 금액 · 카테고리 · 내용을 엑셀 값으로 고쳐요 (뱅크샐러드가 원본) */
  updates: BankUpdate[];
  /** 올린 사람이 전에 올린 지출 중 이번 파일 기간 안에 있는데 파일에서 없어진 것 (지운 표시를 해요) */
  gone: Expense[];
  /** 확인이 필요한 줄 수 (기록할 줄 중) */
  reviewCount: number;
  /** 미리보기 줄 (뺀 줄 포함, 최신 날짜 먼저) */
  rows: BankPlanRow[];
  /** 기록할 줄 */
  toRecord: BankPlanRow[];
  excludedCount: { manual: number; remembered: number; rule: number };
  /** 달마다 기록할 건수 · 금액 (지출만 금액, 최신 달 먼저) */
  byMonth: { month: YearMonth; count: number; total: Won; income: Won }[];
  total: Won;
  incomeTotal: Won;
  /** 기간 안에서 가장 늦은 날 (다음 '지난번 올린 뒤부터'의 기준) */
  lastDate: ISODate | null;
}

/** 뱅크샐러드 메모에 남기면 이벤트 청구로 넣는 표시 (PLAN 0장) */
export const BANK_CLAIM_TAG = '#청구';

/** 메모(또는 내용)에 #청구 가 있나요 */
export function hasBankClaimTag(row: Pick<BankRow, 'content' | 'memo'>): boolean {
  return row.memo.includes(BANK_CLAIM_TAG) || row.content.includes(BANK_CLAIM_TAG);
}

/** 시트에 남길 내용: 내용, 메모가 있으면 ' · 메모' (#청구 표시는 빼요) */
export function bankMemo(row: Pick<BankRow, 'content' | 'memo'>): string {
  const strip = (t: string) => t.split(BANK_CLAIM_TAG).join(' ').replace(/\s+/g, ' ').trim();
  row = { content: strip(row.content), memo: strip(row.memo) };
  const memo = row.memo.trim();
  const content = row.content.trim();
  if (!memo || memo === content) return content;
  return content ? `${content} · ${memo}` : memo;
}

/**
 * 올린 사람이 전에 올린 지출(imp:banksalad:) 중 이번 파일의 기간(첫날~마지막 날) 안에 있는데 파일에 없는 것.
 * 뱅크샐러드에서 지운 줄이에요 — 기록할 때 지운 표시를 해요. 올린 사람을 모르면 찾지 않아요
 */
export function goneExpenses(input: Pick<BankPlanInput, 'rows' | 'data' | 'author'>): Expense[] {
  if (!input.author || input.rows.length === 0) return [];
  const ids = new Set(input.rows.map((r) => r.id));
  const dates = input.rows.map((r) => r.date).sort();
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  return input.data.expenses.filter(
    (e) => !e.deleted && e.id.startsWith(BANK_ID_PREFIX) && e.author === input.author && e.date >= first && e.date <= last && !ids.has(e.id),
  );
}

/** 미리보기 계획 (쓰지 않아요). 기간 · 종류 → 이미 있음 · 비슷한 기록 → 뺀 줄(이번 · 규칙 · 지난번) 순서로 걸러요 */
export function buildBankPlan(input: BankPlanInput): BankPlan {
  const { data, filter, period } = input;
  const skipped = new Set(input.skipped.map(expandBankId));
  const candidates = input.rows.filter((r) => bankRowIncluded(r, filter) && inBankPeriod(r, period));
  const statuses = bankRowStatuses(candidates, data);
  const categories = data.categories;
  let existing = 0;
  let similar = 0;
  let lastDate: ISODate | null = null;
  const rows: BankPlanRow[] = [];
  const overlaps: BankOverlap[] = [];
  const amountDiffs: BankOverlap[] = [];
  const fixes: { id: Id; amount: Won }[] = [];
  const updates: BankUpdate[] = [];
  const expenseById = new Map(data.expenses.filter((e) => !e.deleted).map((e) => [e.id, e] as const));
  const alive = (id: Id | '' | undefined | null): id is Id => !!id && categories.some((c) => c.id === id && !c.deleted);
  const known = input.knownMerchants && input.knownMerchants.size > 0 ? input.knownMerchants : null;
  for (const r of candidates) {
    if (lastDate === null || r.date > lastDate) lastDate = r.date;
    const state = statuses.get(r.id)!;
    const st = state.status;
    if (st === 'existing') {
      existing++;
      const old = expenseById.get(r.id);
      if (old && bankKind(r) !== 'income') {
        const override = input.categoryOverrides?.get(r.id);
        const categoryId = override !== undefined ? (alive(override) ? override : null) : resolveBankCategory(r, input.map, categories);
        const next: BankUpdate = { id: r.id, date: r.date, amount: Math.abs(r.amount), categoryId, memo: bankMemo(r) };
        if (old.amount !== next.amount || (old.categoryId ?? null) !== next.categoryId || old.memo !== next.memo || old.date !== next.date) {
          updates.push(next);
        }
      }
      continue;
    }
    if (st === 'similar') {
      similar++;
      const on = input.includeSimilar || (input.keepBoth?.has(r.id) ?? false);
      overlaps.push({ row: r, match: state.match!, on });
      if (!on) continue;
    }
    if (state.amountDiff) {
      const on = input.mergeAmount?.has(r.id) ?? false;
      amountDiffs.push({ row: r, match: state.amountDiff, on });
      if (on) {
        fixes.push({ id: state.amountDiff.id, amount: Math.abs(r.amount) });
        continue;
      }
    }
    if (input.removed?.has(r.id)) continue;
    const kind = bankKind(r) === 'income' ? 'income' : 'expense';
    const override = input.categoryOverrides?.get(r.id);
    const merchantKey = bankMerchantKey(r.content);
    const remembered = merchantKey ? input.merchants?.[merchantKey] : undefined;
    const categoryId =
      kind === 'income'
        ? null
        : override !== undefined
          ? alive(override)
            ? override
            : null
          : alive(remembered)
            ? remembered
            : resolveBankCategory(r, input.map, categories);
    const review: BankPlanRow['review'] =
      kind !== 'expense' ? null : categoryId === null ? 'category' : known && merchantKey && !known.has(merchantKey) ? 'new' : null;
    let choice: RecordChoice | null = null;
    let accountId: Id | null = input.incomeAccountId;
    const claim = kind === 'expense' && !!input.accounts.event && ((input.claims?.has(r.id) ?? false) || hasBankClaimTag(r));
    if (kind === 'expense') {
      const cat = categoryId ? categories.find((c) => c.id === categoryId) : null;
      const picked = input.choiceOverrides?.get(r.id);
      choice = claim ? 'event' : picked && input.accounts[picked] ? picked : defaultRecordChoice(data, input.accounts, cat, r.date);
      accountId = input.accounts[choice];
    }
    const reinc = input.reincluded?.has(r.id) ?? false;
    const rule = input.rules.find((x) => bankRuleMatches(x, r));
    const excludedBy: BankExcludedBy | null = input.excluded?.has(r.id)
      ? 'manual'
      : reinc
        ? null
        : rule
          ? 'rule'
          : skipped.has(r.id)
            ? 'remembered'
            : null;
    rows.push({
      row: r,
      kind,
      status: st,
      amount: Math.abs(r.amount),
      categoryId,
      choice,
      accountId,
      memo: bankMemo(r),
      excludedBy,
      ...(excludedBy === 'rule' && rule ? { rule } : {}),
      claim,
      tripId: claim ? (input.claims?.get(r.id) ?? null) : null,
      ...(state.match ? { match: state.match } : state.amountDiff ? { match: state.amountDiff } : {}),
      review,
    });
  }
  const newestFirst = (a: BankOverlap, b: BankOverlap) => (a.row.date < b.row.date ? 1 : a.row.date > b.row.date ? -1 : a.row.line - b.row.line);
  overlaps.sort(newestFirst);
  amountDiffs.sort(newestFirst);
  rows.sort((a, b) => {
    const ka = `${a.row.date}T${a.row.time}`;
    const kb = `${b.row.date}T${b.row.time}`;
    return ka < kb ? 1 : ka > kb ? -1 : a.row.line - b.row.line;
  });
  const toRecord = rows.filter((p) => p.excludedBy === null);
  const months = new Map<YearMonth, { month: YearMonth; count: number; total: Won; income: Won }>();
  let total = 0;
  let incomeTotal = 0;
  for (const p of toRecord) {
    const m = monthOf(p.row.date);
    const g = months.get(m) ?? { month: m, count: 0, total: 0, income: 0 };
    g.count++;
    if (p.kind === 'expense') {
      g.total += p.amount;
      total += p.amount;
    } else {
      g.income += p.amount;
      incomeTotal += p.amount;
    }
    months.set(m, g);
  }
  const count = (by: BankExcludedBy) => rows.filter((p) => p.excludedBy === by).length;
  return {
    considered: candidates.length,
    updates,
    gone: goneExpenses(input),
    existing,
    similar,
    overlaps,
    amountDiffs,
    fixes,
    reviewCount: toRecord.filter((p) => p.review !== null).length,
    rows,
    toRecord,
    excludedCount: { manual: count('manual'), remembered: count('remembered'), rule: count('rule') },
    byMonth: [...months.values()].sort((a, b) => compareMonth(b.month, a.month)),
    total,
    incomeTotal,
    lastDate,
  };
}

/**
 * 기록한 뒤 기억할 것: 짝(보여 준 대분류만 더해요), 마지막 날, 뺀 줄 (이번에 뺀 줄을 더하고, 다시 넣은 줄 · 기록한 줄은 빼요), 규칙
 */
export function nextBankPrefs(
  prev: BankImportPrefs | null | undefined,
  opts: {
    map: Readonly<Record<string, Id | ''>>;
    plan: BankPlan;
    rules: readonly BankRule[];
    /** 올린 사람 (마지막으로 올린 날을 이 사람 키로 남겨요) */
    personKey?: string | null;
    today?: ISODate;
  },
): BankImportPrefs {
  const base = prev ?? EMPTY_BANK_PREFS;
  const recorded = new Set(opts.plan.toRecord.map((p) => compactBankId(p.row.id)));
  const manual = opts.plan.rows.filter((p) => p.excludedBy === 'manual').map((p) => compactBankId(p.row.id));
  const remembered = new Set(opts.plan.rows.filter((p) => p.excludedBy === 'remembered').map((p) => compactBankId(p.row.id)));
  // 이번 미리보기에 있었는데 이제 기록하는 줄은 지난번에 뺀 목록에서 빼요 (다시 넣기)
  const keep = base.skipped.filter((id) => !recorded.has(compactBankId(id)) || remembered.has(compactBankId(id)));
  const last = opts.plan.lastDate && (!base.last || opts.plan.lastDate > base.last) ? opts.plan.lastDate : base.last;
  const dates = opts.plan.toRecord.map((p) => p.row.date).sort();
  const uploads = { ...(base.uploads ?? {}) };
  if (opts.personKey && opts.today) {
    uploads[opts.personKey] = { at: opts.today, from: dates[0] ?? null, to: dates.at(-1) ?? null };
  }
  return {
    map: { ...base.map, ...opts.map },
    last,
    skipped: trimSkippedIds([...keep, ...manual]),
    rules: [...opts.rules],
    ...(Object.keys(uploads).length > 0 ? { uploads } : {}),
  };
}

/** '1,234건' 같은 건수 글자 */
export function bankCount(n: number): string {
  return `${formatNumber(n)}건`;
}
