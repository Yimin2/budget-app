import type { AssetGroup, AssetSnapshotRow, ISODate, LedgerData, Won } from './types';

/* 자산 화면 (PLAN 4-17): 엑셀을 올릴 때마다 기준일별로 쌓인 자산현황에서 추이 · 투자 · 대출 상환을 계산해요 */

export interface AssetPoint {
  date: ISODate;
  assets: Won;
  debts: Won;
  investments: Won;
  /** 자산 − 부채 */
  net: Won;
}

function liveRows(data: Pick<LedgerData, 'assets'>): AssetSnapshotRow[] {
  return (data.assets ?? []).filter((a) => !a.deleted && /^\d{4}-\d{2}-\d{2}$/.test(a.date));
}

/** 기준일(엑셀을 내보낸 날)마다의 자산 · 대출 · 순자산. 오래된 순 */
export function assetHistory(data: Pick<LedgerData, 'assets'>): AssetPoint[] {
  const byDate = new Map<ISODate, Record<AssetGroup, Won>>();
  for (const a of liveRows(data)) {
    const sums = byDate.get(a.date) ?? { 자산: 0, 부채: 0, 투자: 0 };
    sums[a.group] += a.amount;
    byDate.set(a.date, sums);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, s]) => ({ date, assets: s.자산, debts: s.부채, investments: s.투자, net: s.자산 - s.부채 }));
}

export interface AssetChange {
  /** 비교한 이전 기준일 */
  since: ISODate;
  net: Won;
  assets: Won;
  debts: Won;
}

/** 가장 최근 기준일과 바로 앞 기준일의 차이. 기준일이 하나뿐이면 null */
export function assetChange(history: readonly AssetPoint[]): AssetChange | null {
  if (history.length < 2) return null;
  const now = history[history.length - 1]!;
  const prev = history[history.length - 2]!;
  return { since: prev.date, net: now.net - prev.net, assets: now.assets - prev.assets, debts: now.debts - prev.debts };
}

const nameKey = (name: string) => name.replace(/\s+/g, ' ').trim();

/** 가장 최근 기준일의 줄과, 같은 이름의 바로 앞 기준일 줄 */
function latestWithPrevious(data: Pick<LedgerData, 'assets'>, group: AssetGroup): { row: AssetSnapshotRow; prev: AssetSnapshotRow | null; since: ISODate | null }[] {
  const rows = liveRows(data).filter((a) => a.group === group);
  const dates = [...new Set(liveRows(data).map((a) => a.date))].sort();
  const last = dates[dates.length - 1];
  if (!last) return [];
  const before = dates[dates.length - 2] ?? null;
  const prevByName = new Map<string, AssetSnapshotRow>();
  if (before) for (const r of rows) if (r.date === before && !prevByName.has(nameKey(r.name))) prevByName.set(nameKey(r.name), r);
  return rows
    .filter((r) => r.date === last)
    .sort((a, b) => b.amount - a.amount)
    .map((row) => ({ row, prev: prevByName.get(nameKey(row.name)) ?? null, since: before }));
}

export interface LoanLine {
  id: string;
  name: string;
  kind: string;
  /** 남은 돈 */
  left: Won;
  /** 빌린 돈 (모르면 null) */
  principal: Won | null;
  /** 금리 % (모르면 null) */
  interest: number | null;
  /** 갚은 돈 = 빌린 돈 − 남은 돈 (빌린 돈을 모르면 null) */
  paid: Won | null;
  /** 갚은 비율 0~100 (빌린 돈을 모르면 null) */
  paidPct: number | null;
  /** 바로 앞 기준일보다 줄어든 돈 (늘었으면 음수, 앞 기록이 없으면 null) */
  paidSince: Won | null;
}

export interface LoanSummary {
  lines: LoanLine[];
  left: Won;
  /** 빌린 돈을 아는 대출만의 합 */
  principal: Won;
  paid: Won;
  /** 갚은 비율 (빌린 돈을 아는 대출 기준, 없으면 null) */
  paidPct: number | null;
  /** 바로 앞 기준일보다 줄어든 돈의 합 (비교할 기록이 없으면 null) */
  paidSince: Won | null;
  since: ISODate | null;
}

/** 대출 상환 현황 (가장 최근 기준일) */
export function loanSummary(data: Pick<LedgerData, 'assets'>): LoanSummary {
  const pairs = latestWithPrevious(data, '부채');
  const lines: LoanLine[] = pairs.map(({ row, prev }) => {
    const principal = row.principal !== null && row.principal > 0 ? row.principal : null;
    const paid = principal !== null ? Math.max(0, principal - row.amount) : null;
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      left: row.amount,
      principal,
      interest: row.interest,
      paid,
      paidPct: principal !== null && paid !== null ? Math.min(100, Math.round((paid / principal) * 100)) : null,
      paidSince: prev ? prev.amount - row.amount : null,
    };
  });
  const known = lines.filter((l) => l.principal !== null);
  const principal = known.reduce((s, l) => s + l.principal!, 0);
  const paid = known.reduce((s, l) => s + l.paid!, 0);
  const compared = lines.filter((l) => l.paidSince !== null);
  return {
    lines,
    left: lines.reduce((s, l) => s + l.left, 0),
    principal,
    paid,
    paidPct: principal > 0 ? Math.min(100, Math.round((paid / principal) * 100)) : null,
    paidSince: compared.length > 0 ? compared.reduce((s, l) => s + l.paidSince!, 0) : null,
    since: pairs[0]?.since ?? null,
  };
}

export interface InvestLine {
  id: string;
  name: string;
  kind: string;
  /** 평가금액 */
  value: Won;
  /** 넣은 돈 (모르면 null) */
  principal: Won | null;
  /** 번 돈 = 평가금액 − 넣은 돈 (넣은 돈을 모르면 null) */
  gain: Won | null;
  /** 수익률 % (엑셀 값, 없으면 넣은 돈으로 계산, 둘 다 없으면 null) */
  rate: number | null;
}

export interface InvestSummary {
  lines: InvestLine[];
  value: Won;
  /** 넣은 돈을 아는 것만의 합 */
  principal: Won;
  gain: Won;
  /** 넣은 돈을 아는 것 기준 수익률 % (없으면 null) */
  rate: number | null;
}

/** 투자 현황 (가장 최근 기준일) */
export function investSummary(data: Pick<LedgerData, 'assets'>): InvestSummary {
  const lines: InvestLine[] = latestWithPrevious(data, '투자').map(({ row }) => {
    const principal = row.principal !== null && row.principal > 0 ? row.principal : null;
    const gain = principal !== null ? row.amount - principal : null;
    const rate = row.rate ?? (principal !== null && gain !== null ? Math.round((gain / principal) * 1000) / 10 : null);
    return { id: row.id, name: row.name, kind: row.kind, value: row.amount, principal, gain, rate };
  });
  const known = lines.filter((l) => l.principal !== null);
  const principal = known.reduce((s, l) => s + l.principal!, 0);
  const gain = known.reduce((s, l) => s + l.gain!, 0);
  return {
    lines,
    value: lines.reduce((s, l) => s + l.value, 0),
    principal,
    gain,
    rate: principal > 0 ? Math.round((gain / principal) * 1000) / 10 : null,
  };
}
