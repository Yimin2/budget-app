/**
 * 카테고리를 뱅크샐러드 대분류에 맞추기 (PLAN 0장 · 5장 `카테고리`, 2026-12-09).
 * 예전 가계부를 열 때 한 번: 예전 기본 이름은 새 이름으로 바꾸고(id 그대로 — 지난 기록 · 예산 항목이 이어져요),
 * 짝이 없는 예전 기본 카테고리는 숨기고(지우지 않아요), 없는 대분류 카테고리는 더해요. 다시 해도 같아요.
 * 엑셀 줄은 이름이 같은 카테고리가 저장한 짝보다 먼저예요 (resolveBankCategory)
 */
import { DEFAULT_CATEGORIES, RETIRED_CATEGORIES } from './defaults';
import type { Category, Id, LedgerData } from './types';

export const BANK_CATEGORY_NOTICE = '카테고리 이름을 뱅크샐러드 분류에 맞췄어요. 지난 기록과 예산은 그대로예요';

const key = (s: string) => s.normalize('NFC').replace(/\s+/g, '');

/** 더하는 카테고리의 정해진 id (둘이 동시에 열어도 하나만 생겨요) */
export const bankCategoryId = (name: string) => `bs:${name}`;

/** 바꾸거나 더할 카테고리 행 (바꿀 게 없으면 빈 목록) */
export function migrateBankCategories(data: Pick<LedgerData, 'categories' | 'settings'>): Category[] {
  const changed = new Map<Id, Category>();
  const rowOf = (c: Category) => changed.get(c.id) ?? c;
  const live = () => data.categories.map(rowOf).filter((c) => !c.deleted);
  const byName = (name: string) => live().find((c) => key(c.name) === key(name)) ?? null;
  const personal = data.settings.kind === 'personal';
  let order = data.categories.reduce((m, c) => Math.max(m, c.order), -1);

  for (const def of DEFAULT_CATEGORIES) {
    if (byName(def.name)) continue;
    const old = def.legacy ? byName(def.legacy) : null;
    if (old) {
      // 아이콘은 사용자가 바꾸지 않았을 때만 새 기본 아이콘으로
      const keepIcon = DEFAULT_ICON_BEFORE[def.legacy!] !== old.icon;
      changed.set(old.id, { ...rowOf(old), name: def.name, ...(keepIcon ? {} : { icon: def.icon }) });
      continue;
    }
    const id = bankCategoryId(def.name);
    const was = data.categories.find((c) => c.id === id);
    if (was) {
      // 예전에 더했다가 지운 것: 사용자가 지운 거라 그대로 둬요
      continue;
    }
    order += 1;
    changed.set(id, {
      id,
      name: def.name,
      icon: def.icon,
      defaultAccountRole: personal ? 'allowance' : def.role,
      order,
      deleted: false,
    });
  }
  // 짝이 없는 예전 기본 카테고리는 숨겨요 (대신 쓸 카테고리가 있을 때만)
  for (const [name, toKey] of Object.entries(RETIRED_CATEGORIES)) {
    const old = byName(name);
    const to = DEFAULT_CATEGORIES.find((d) => d.key === toKey);
    if (!old || old.hidden === true || !to || !byName(to.name)) continue;
    changed.set(old.id, { ...rowOf(old), hidden: true });
  }

  return [...changed.values()];
}

/** 예전 기본 카테고리의 아이콘 (사용자가 바꾸지 않았는지 볼 때) */
const DEFAULT_ICON_BEFORE: Readonly<Record<string, string>> = {
  카페: 'coffee', 쇼핑: 'bag', 의료: 'heart-pulse', 문화: 'ticket', 여행: 'plane', 경조사: 'envelope', 기타: 'dots',
};
