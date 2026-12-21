import { BUDGET_TOGETHER } from '@/domain';

/** 사람 칩 색: 가계부 사람 순서대로 0 = 분홍, 1 = 파랑, 함께 · 그 밖은 색 없음 */
export function personTone(who: string, people: string[]): string | undefined {
  if (who === BUDGET_TOGETHER) return undefined;
  const i = people.filter((p) => p !== BUDGET_TOGETHER).indexOf(who);
  return i === 0 || i === 1 ? String(i) : undefined;
}

/** 퍼센트 글: 반올림해서 정수 (0보다 크고 1보다 작으면 '1% 미만') */
export function pctText(pct: number): string {
  if (pct > 0 && pct < 1) return '1% 미만';
  return `${Math.round(pct)}%`;
}
