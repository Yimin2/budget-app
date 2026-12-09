import { describe, expect, it } from 'vitest';
import { bankCategoryId, migrateBankCategories } from './bankCategories';
import { DEFAULT_CATEGORIES } from './defaults';
import type { Category, LedgerData } from './types';

const c = (id: string, name: string, p: Partial<Category> = {}): Category => ({
  id, name, icon: 'dots', defaultAccountRole: 'fixed', order: 0, deleted: false, ...p,
});
const data = (categories: Category[], kind: 'shared' | 'personal' = 'shared') =>
  ({ categories, settings: { name: '우리집', kind, sharedLedgerId: null, schemaVersion: 1, createdAt: '' } }) as Pick<LedgerData, 'categories' | 'settings'>;
const apply = (list: Category[], rows: Category[]) => {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return [...list.map((x) => byId.get(x.id) ?? x), ...rows.filter((r) => !list.some((x) => x.id === r.id))];
};

describe('카테고리를 뱅크샐러드 대분류에 맞추기', () => {
  const old = [
    c('c1', '식비', { icon: 'utensils', order: 0 }),
    c('c2', '카페', { icon: 'coffee', order: 1 }),
    c('c3', '쇼핑', { icon: 'star', order: 2 }),
    c('c4', '경조사', { icon: 'envelope', defaultAccountRole: 'event', order: 3 }),
    c('c5', '선물', { icon: 'gift', defaultAccountRole: 'event', order: 4 }),
    c('c6', '명절', { icon: 'calendar', defaultAccountRole: 'event', order: 5 }),
    c('c7', '기타', { order: 6 }),
    c('c8', '우리 고양이', { order: 7 }),
  ];

  it('예전 기본 이름은 id 그대로 새 이름으로, 짝 없는 예전 기본은 숨기고, 없는 대분류는 정해진 id 로 더해요', () => {
    const rows = migrateBankCategories(data(old));
    const after = apply(old, rows);
    const byId = (id: string) => after.find((x) => x.id === id)!;
    expect(byId('c2')).toMatchObject({ name: '카페/간식', icon: 'coffee' });
    // 사용자가 바꾼 아이콘은 그대로
    expect(byId('c3')).toMatchObject({ name: '패션/쇼핑', icon: 'star' });
    expect(byId('c4')).toMatchObject({ name: '경조/선물', icon: 'gift', defaultAccountRole: 'event' });
    expect(byId('c5')).toMatchObject({ name: '선물', hidden: true, deleted: false });
    expect(byId('c6')).toMatchObject({ name: '명절', hidden: true, deleted: false });
    expect(byId('c7').name).toBe('미분류');
    // 사용자가 만든 카테고리는 그대로
    expect(rows.some((r) => r.id === 'c8')).toBe(false);
    // 대분류 21개가 모두 보여요
    const visible = after.filter((x) => !x.deleted && x.hidden !== true).map((x) => x.name);
    for (const d of DEFAULT_CATEGORIES) expect(visible).toContain(d.name);
    expect(byId(bankCategoryId('술/유흥'))).toMatchObject({ defaultAccountRole: 'fixed', order: 8 });
  });

  it('다시 해도 같아요 (바꿀 게 없으면 빈 목록), 사용자가 지운 카테고리는 되살리지 않아요', () => {
    const once = apply(old, migrateBankCategories(data(old)));
    expect(migrateBankCategories(data(once))).toEqual([]);
    const removed = once.map((x) => (x.id === bankCategoryId('반려동물') ? { ...x, deleted: true } : x));
    expect(migrateBankCategories(data(removed))).toEqual([]);
  });

  it('새 이름이 이미 있으면 예전 이름은 그대로 두고, 개인 가계부는 용돈 통장으로 더해요', () => {
    const both = [c('a', '카페'), c('b', '카페/간식')];
    const rows = migrateBankCategories(data(both, 'personal'));
    expect(rows.some((r) => r.id === 'a' || r.id === 'b')).toBe(false);
    expect(rows.every((r) => r.defaultAccountRole === 'allowance')).toBe(true);
  });
});
