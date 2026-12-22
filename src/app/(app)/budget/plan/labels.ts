/** 퍼센트 글: 반올림해서 정수 (0보다 크고 1보다 작으면 '1% 미만') */
export function pctText(pct: number): string {
  if (pct > 0 && pct < 1) return '1% 미만';
  return `${Math.round(pct)}%`;
}
