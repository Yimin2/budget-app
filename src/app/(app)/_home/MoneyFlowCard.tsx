'use client';

import { useMemo, type CSSProperties } from 'react';
import { formatManShort, moneyFlow, type FlowGroup, type MoneyFlow } from '@/domain';
import { useLedger } from '@/state';
import { Button, Card, cx } from '@/ui';
import { flowLayout, ribbonPath, stackLinks, type FlowBox } from './flowGeometry';
import styles from './dashboard.module.css';
import { useCardTitle } from './useCardTitle';

const GROUP_COLOR: Record<FlowGroup, string> = {
  living: 'var(--chart-2)',
  allowance: 'var(--chart-4)',
  event: 'var(--chart-3)',
  reservoir: 'var(--success)',
  other: 'var(--chart-6)',
};
const CATEGORY_COLORS = ['var(--chart-1)', 'var(--chart-5)', 'var(--chart-2)', 'var(--chart-4)', 'var(--chart-3)'];
const OTHER_COLOR = 'var(--chart-6)';

const MIN_NODE = 36;
const GAP = 6;

interface Placed {
  key: string;
  box: FlowBox;
  color: string;
  name: string;
  amount: string;
  /** 넓은 화면에서만 금액 앞에 붙는 말 (예: '200만 → ') */
  lead?: string;
  sub?: string;
}

interface Ribbon {
  key: string;
  d: string;
  color: string;
}

/** 그림 자리 · 띠 계산 (화면 크기와 상관없이 같은 값, 가로는 띠 칸마다 0~100) */
function layout(flow: MoneyFlow) {
  const incomeValue = Math.max(flow.income.amount, flow.groups.reduce((s, g) => s + g.allocated, 0));
  const groupValues = flow.groups.map((g) => Math.max(g.allocated, g.spent));
  const catValues = flow.categories.map((c) => c.amount);
  const maxNodes = Math.max(1, flow.groups.length, flow.categories.length);
  const height = Math.max(200, maxNodes * (MIN_NODE + GAP) + 80);
  const [col0, col1, col2] = flowLayout([{ values: [incomeValue] }, { values: groupValues }, { values: catValues }], {
    height,
    minNode: MIN_NODE,
    gap: GAP,
  }) as [FlowBox[], FlowBox[], FlowBox[]];

  // 월급 → 통장 묶음 (배분)
  const fed = flow.groups.filter((g) => g.allocated > 0);
  const incomeSlots = stackLinks(col0[0]!, incomeValue, fed.map((g) => g.allocated));
  const left: Ribbon[] = fed.map((g, i) => {
    const gi = flow.groups.indexOf(g);
    const inSlot = stackLinks(col1[gi]!, groupValues[gi]!, [g.allocated])[0]!;
    return { key: `in-${g.group}`, d: ribbonPath(incomeSlots[i]!, inSlot), color: GROUP_COLOR[g.group] };
  });

  // 통장 묶음 → 쓴 곳: 묶음 쪽은 쓴 곳 순서로, 쓴 곳 쪽은 묶음 순서로 쌓아요
  const right: Ribbon[] = [];
  const outSlots = new Map<string, FlowBox>();
  flow.groups.forEach((g, gi) => {
    const links = flow.categories.map((c) => flow.links.find((l) => l.group === g.group && l.category === c.key)?.amount ?? 0);
    stackLinks(col1[gi]!, groupValues[gi]!, links).forEach((b, ci) => outSlots.set(`${g.group}|${flow.categories[ci]!.key}`, b));
  });
  flow.categories.forEach((c, ci) => {
    const links = flow.groups.map((g) => flow.links.find((l) => l.group === g.group && l.category === c.key)?.amount ?? 0);
    stackLinks(col2[ci]!, c.amount, links).forEach((b, gi) => {
      const g = flow.groups[gi]!;
      const from = outSlots.get(`${g.group}|${c.key}`);
      if (!from || b.height <= 0 || from.height <= 0) return;
      right.push({ key: `out-${g.group}-${c.key}`, d: ribbonPath(from, b), color: GROUP_COLOR[g.group] });
    });
  });

  const income: Placed = {
    key: 'income',
    box: col0[0]!,
    color: 'var(--primary)',
    name: '월급',
    amount: flow.income.amount > 0 ? formatManShort(flow.income.amount) : '아직 없어요',
    sub:
      flow.income.pending <= 0 ? undefined : flow.income.pending >= flow.income.amount ? '아직 안 들어왔어요' : `${formatManShort(flow.income.pending)} 들어올 예정`,
  };
  const groups: Placed[] = flow.groups.map((g, i) => ({
    key: g.group,
    box: col1[i]!,
    color: GROUP_COLOR[g.group],
    name: g.label,
    lead: g.allocated > 0 && g.spent > 0 ? `${formatManShort(g.allocated)} → ` : undefined,
    amount: g.spent > 0 ? `${formatManShort(g.spent)} 씀` : formatManShort(g.allocated),
  }));
  let ci = 0;
  const categories: Placed[] = flow.categories.map((c, i) => ({
    key: c.key,
    box: col2[i]!,
    color: c.key === '_rest' ? OTHER_COLOR : CATEGORY_COLORS[ci++ % CATEGORY_COLORS.length]!,
    name: c.name,
    amount: formatManShort(c.amount),
  }));
  return { height, income, groups, categories, left, right };
}

function Node({ n, label }: { n: Placed; label: string }) {
  return (
    <li className={styles.flowNode} style={{ top: n.box.top, height: n.box.height, '--node': n.color } as CSSProperties} aria-label={label}>
      <span className={styles.flowName}>{n.name}</span>
      <span className={styles.flowAmount}>
        {n.lead ? <span className={styles.flowLead}>{n.lead}</span> : null}
        {n.amount}
      </span>
      {n.sub ? <span className={styles.flowSub}>{n.sub}</span> : null}
    </li>
  );
}

function Ribbons({ items, height }: { items: Ribbon[]; height: number }) {
  return (
    <svg className={styles.flowLinks} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      {items.map((r) => (
        <path key={r.key} d={r.d} fill={r.color} />
      ))}
    </svg>
  );
}

/**
 * 이번 달 돈 흐름 (2026-12): 월급 → 통장 묶음(생활비 · 용돈 · 이벤트 · 저수지) → 쓴 곳(큰 카테고리 4개 + 기타).
 * 띠 굵기 = 금액. 배분은 기록된 이체(없으면 규칙 금액), 쓴 돈은 오늘까지. 금액은 만 단위
 */
export function MoneyFlowCard({ className }: { className?: string }) {
  const { data, today } = useLedger();
  const heading = useCardTitle('이번 달 돈 흐름');
  const flow = useMemo(() => (data ? moneyFlow(data, today) : null), [data, today]);
  if (!flow) return null;
  const empty = flow.income.amount <= 0 && flow.groups.length === 0;
  const geo = empty ? null : layout(flow);
  const sources = flow.income.sources;
  return (
    <Card
      as="section"
      {...heading}
      aside={
        <Button href="/history/stats" variant="ghost" iconRight="chevron-right" className={styles.asideLink}>
          통계
        </Button>
      }
      className={cx(styles.card, className)}
    >
      <p className={styles.cardNote}>월급이 어느 통장으로 가서 어디에 쓰였는지예요 · 띠 굵기 = 금액</p>
      {geo ? (
        <div className={styles.flow} style={{ height: geo.height }}>
          <ul className={styles.flowCol} aria-label="들어온 돈">
            <Node
              n={geo.income}
              label={`월급 ${geo.income.amount}${sources.length > 0 ? ` (${sources.map((s) => `${s.name} ${formatManShort(s.amount)}${s.received ? '' : ' 예정'}`).join(', ')})` : ''}`}
            />
          </ul>
          <Ribbons items={geo.left} height={geo.height} />
          <ul className={styles.flowCol} aria-label="통장">
            {geo.groups.map((n, i) => {
              const g = flow.groups[i]!;
              return (
                <Node
                  key={n.key}
                  n={n}
                  label={`${g.label}${g.allocated > 0 ? ` 들어온 돈 ${formatManShort(g.allocated)}` : ''}${g.spent > 0 ? ` 쓴 돈 ${formatManShort(g.spent)}` : ''}`}
                />
              );
            })}
          </ul>
          <Ribbons items={geo.right} height={geo.height} />
          <ul className={styles.flowCol} aria-label="쓴 곳">
            {geo.categories.map((n) => (
              <Node key={n.key} n={n} label={`${n.name} ${n.amount}`} />
            ))}
          </ul>
        </div>
      ) : (
        <p className={styles.empty}>이번 달 들어온 돈 · 쓴 돈이 아직 없어요. 월급을 기록하면 흐름이 보여요</p>
      )}
    </Card>
  );
}
