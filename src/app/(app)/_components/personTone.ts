import { BUDGET_TOGETHER } from '@/domain';

/** 사람 색: 가계부 사람 순서대로 0 = 분홍, 1 = 파랑, 함께 · 그 밖은 색 없음. 모든 화면이 이 순서를 같이 써요 */
export function personTone(who: string, people: string[]): '0' | '1' | undefined {
  if (who === BUDGET_TOGETHER) return undefined;
  const i = people.filter((p) => p !== BUDGET_TOGETHER).indexOf(who);
  return i === 0 ? '0' : i === 1 ? '1' : undefined;
}
