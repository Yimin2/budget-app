import { describe, expect, it } from 'vitest';
import { assetChange, assetHistory, investSummary, loanSummary } from './assets';
import type { AssetSnapshotRow } from './types';

const row = (date: string, group: AssetSnapshotRow['group'], name: string, amount: number, extra: Partial<AssetSnapshotRow> = {}): AssetSnapshotRow => ({
  id: `asset:${date}:${group}:${name}`,
  date,
  group,
  kind: '종류',
  name,
  amount,
  principal: null,
  rate: null,
  interest: null,
  deleted: false,
  ...extra,
});

const assets = [
  row('2026-10-01', '자산', '통장', 5_000_000),
  row('2026-10-01', '부채', '학자금', 20_000_000, { principal: 25_000_000, interest: 1.7 }),
  row('2026-11-01', '자산', '통장', 6_000_000),
  row('2026-11-01', '자산', '지운 것', 9_000_000, { deleted: true }),
  row('2026-11-01', '부채', '학자금', 19_000_000, { principal: 25_000_000, interest: 1.7 }),
  row('2026-11-01', '부채', '새 대출', 3_000_000),
  row('2026-11-01', '투자', '주식', 11_000_000, { principal: 10_000_000 }),
  row('2026-11-01', '투자', '펀드', 2_000_000),
];

describe('자산 화면 계산', () => {
  it('기준일마다 순자산을 오래된 순으로 내요 (지운 줄은 빼요)', () => {
    const h = assetHistory({ assets });
    expect(h.map((p) => p.date)).toEqual(['2026-10-01', '2026-11-01']);
    expect(h[0]).toMatchObject({ assets: 5_000_000, debts: 20_000_000, net: -15_000_000 });
    expect(h[1]).toMatchObject({ assets: 6_000_000, debts: 22_000_000, investments: 13_000_000, net: -16_000_000 });
    expect(assetChange(h)).toEqual({ since: '2026-10-01', net: -1_000_000, assets: 1_000_000, debts: 2_000_000 });
    expect(assetChange(h.slice(0, 1))).toBeNull();
    expect(assetHistory({})).toEqual([]);
  });

  it('대출: 갚은 돈 · 갚은 비율 · 지난 기록보다 줄어든 돈', () => {
    const s = loanSummary({ assets });
    expect(s.lines.map((l) => l.name)).toEqual(['학자금', '새 대출']);
    expect(s.lines[0]).toMatchObject({ left: 19_000_000, paid: 6_000_000, paidPct: 24, paidSince: 1_000_000, interest: 1.7 });
    expect(s.lines[1]).toMatchObject({ principal: null, paid: null, paidPct: null, paidSince: null });
    expect(s).toMatchObject({ left: 22_000_000, principal: 25_000_000, paid: 6_000_000, paidPct: 24, paidSince: 1_000_000, since: '2026-10-01' });
    expect(loanSummary({ assets: [] }).lines).toEqual([]);
  });

  it('투자: 넣은 돈을 알면 번 돈 · 수익률을 계산해요', () => {
    const s = investSummary({ assets });
    expect(s.lines[0]).toMatchObject({ name: '주식', value: 11_000_000, gain: 1_000_000, rate: 10 });
    expect(s.lines[1]).toMatchObject({ name: '펀드', gain: null, rate: null });
    expect(s).toMatchObject({ value: 13_000_000, principal: 10_000_000, gain: 1_000_000, rate: 10 });
  });
});
