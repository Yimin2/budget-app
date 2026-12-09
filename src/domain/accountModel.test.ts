/** 통장 구성 (2026-12): 사람마다 생활비 · 용돈, 함께 월급 · 이벤트 · 저수지 — 기록 통장 고르기 · 예전 시트 자동 정리 */
import { describe, expect, it } from 'vitest';
import {
  applyAccountModelMigration, defaultRecordChoice, migrateAccountModel, personAccounts, recordAccountsFor, recordChoiceOf,
} from './accountModel';
import { createDefaultLedger, createDemoLedger } from './defaults';
import type { LedgerData } from './types';

const TODAY = '2026-11-20';
const NOW = '2026-11-20T01:00:00.000Z';
const legacy = (): LedgerData => createDemoLedger(TODAY, NOW, { installments: true, claims: true });
const couple = (): LedgerData => createDemoLedger(TODAY, NOW, { couple: true });
const cat = (d: LedgerData, name: string) => d.categories.find((c) => c.name === name)!;

describe('지출 기록의 통장 고르기 [생활비 · 용돈 · 이벤트]', () => {
  const minji = { name: '민지', email: 'minji@demo' };
  const junho = { name: '준호', email: 'junho@demo' };

  it('사람마다 생활비 · 용돈 통장을 찾아요 (함께 쓰는 고정지출통장은 사람 것이 아니에요)', () => {
    expect(personAccounts(couple(), minji)).toEqual({ living: 'demo-acc-living-minji', allowance: 'demo-acc-allowance-minji' });
    expect(personAccounts(couple(), junho)).toEqual({ living: 'demo-acc-living-junho', allowance: 'demo-acc-allowance-junho' });
    expect(personAccounts(legacy(), minji)).toEqual({ living: null, allowance: null });
    // 예전 시트는 '누가 썼나요'가 알려 준 생활비 통장(함께 쓰는 고정지출통장)을 그대로 써요
    expect(recordAccountsFor(legacy(), { ...minji, livingAccountId: 'demo-acc-fixed' })).toEqual({
      living: 'demo-acc-fixed', allowance: null, event: 'demo-acc-event', reservoir: 'demo-acc-reservoir',
    });
  });

  it('쓴 사람의 생활비 항목 → 생활비, 이벤트 카테고리 → 이벤트, 그 밖 → 용돈', () => {
    const d = couple();
    const mine = recordAccountsFor(d, minji);
    expect(defaultRecordChoice(d, mine, cat(d, '식비'), TODAY)).toBe('living');
    expect(defaultRecordChoice(d, mine, cat(d, '여행/숙박'), TODAY)).toBe('event');
    expect(defaultRecordChoice(d, mine, cat(d, '경조/선물'), TODAY)).toBe('event');
    // '기타'는 생활비 항목이 아니라 용돈, 카테고리 없는 지출도 용돈
    expect(defaultRecordChoice(d, mine, cat(d, '기타'), TODAY)).toBe('allowance');
    expect(defaultRecordChoice(d, mine, null, TODAY)).toBe('allowance');
    // 준호에게만 있는 생활비 항목이면 준호가 쓸 때만 생활비
    d.fixedExpenses = d.fixedExpenses.map((f) =>
      f.accountId === 'demo-acc-living-minji' && f.categoryId === cat(d, '카페/간식').id ? { ...f, deleted: true } : f,
    );
    expect(defaultRecordChoice(d, mine, cat(d, '카페/간식'), TODAY)).toBe('allowance');
    expect(defaultRecordChoice(d, recordAccountsFor(d, junho), cat(d, '카페/간식'), TODAY)).toBe('living');
    expect(recordChoiceOf(mine, 'demo-acc-allowance-minji')).toBe('allowance');
    expect(recordChoiceOf(mine, 'demo-acc-living-junho')).toBeNull();
  });

  it('고른 쪽 통장이 없으면 있는 쪽으로 (예전 시트: 용돈 통장이 없으면 생활비)', () => {
    const d = legacy();
    const acc = recordAccountsFor(d, { ...minji, livingAccountId: 'demo-acc-fixed' });
    expect(defaultRecordChoice(d, acc, cat(d, '기타'), TODAY)).toBe('living');
  });
});

describe('예전 시트 자동 정리 (migrateAccountModel)', () => {
  /** 예전 5통장 시트: 생활비 항목이 9월부터 있었어요 */
  function oldSheet(): LedgerData {
    const d = legacy();
    d.fixedExpenses = d.fixedExpenses.map((f) => (f.kind === 'living' ? { ...f, startMonth: '2026-09' } : f));
    d.favorites = d.favorites.map((f) => ({ ...f, accountId: 'demo-acc-fixed' }));
    return d;
  }

  it('고정지출통장: 고정비 · 할부 · 생활비 항목을 주인 생활비로 옮기고 닫아요. 저축투자 배분은 저수지로', () => {
    const before = oldSheet();
    const m = migrateAccountModel(before, { today: TODAY, selfEmail: 'minji@demo' });
    const after = applyAccountModelMigration(before, m);
    const acc = (id: string) => after.accounts.find((a) => a.id === id)!;

    // 생활비 통장이 없던 사람마다 '<이름> 생활비'를 만들어요 (보낼 곳)
    expect(acc('living:minji@demo')).toMatchObject({ name: '민지 생활비', role: 'fixed', ownerName: '민지', ownerEmail: 'minji@demo', payee: true, deleted: false });
    expect(acc('living:junho@demo')).toMatchObject({ name: '준호 생활비', ownerName: '준호' });
    // 고정지출 · 저축투자통장은 닫아요 (행은 지우지 않고 지운 표시)
    expect(acc('demo-acc-fixed').deleted).toBe(true);
    expect(acc('demo-acc-savings').deleted).toBe(true);

    // 고정비: 이름에 사람 이름이 있으면 그 사람, 아니면 로그인한 사람
    const bill = (name: string) => after.fixedExpenses.find((f) => !f.deleted && f.name === name)!;
    expect(bill('월세').accountId).toBe('living:minji@demo');
    expect(bill('용돈(준호)').accountId).toBe('living:junho@demo');
    expect(bill('용돈(민지)').accountId).toBe('living:minji@demo');
    expect(after.fixedExpenses.filter((f) => f.id.startsWith('demo-installment-tv')).every((f) => f.accountId === 'living:minji@demo')).toBe(true);
    // 생활비 항목: 지난달까지는 예전 통장 그대로(지난 달 보기), 이번 달부터 새 통장에 같은 항목
    const food = after.fixedExpenses.filter((f) => f.kind === 'living' && f.categoryId === 'demo-cat-food');
    expect(food.map((f) => [f.id, f.accountId, f.startMonth, f.endMonth])).toEqual([
      ['demo-fixed-living-food', 'demo-acc-fixed', '2026-09', '2026-10'],
      ['demo-fixed-living-food@2026-11', 'living:minji@demo', '2026-11', null],
    ]);

    // 그 통장으로 가던 배분은 고정비를 가장 많이 받은 사람(민지) 생활비로
    const rule = (id: string) => after.rules.find((r) => r.id === id)!;
    expect(rule('demo-rule-fixed').toAccountId).toBe('living:minji@demo');
    expect(rule('demo-rule-junho-fixed').toAccountId).toBe('living:minji@demo');
    // 저축투자로 가던 배분은 저수지로 (같은 날 '나머지 전부'가 없어서 받는 통장만 바꿔요)
    expect(rule('demo-rule-savings')).toMatchObject({ toAccountId: 'demo-acc-reservoir', amount: 900_000, deleted: false });
    expect(rule('demo-rule-junho-savings')).toMatchObject({ toAccountId: 'demo-acc-reservoir', amount: 600_000, deleted: false });
    // 닫은 통장을 가리키던 즐겨찾기는 통장을 비워요 (누른 사람의 쪽으로)
    expect(after.favorites.every((f) => f.accountId === null)).toBe(true);

    expect(m.notice).toBe(
      '고정지출통장을 정리했어요: 고정비 5건을 민지 생활비로, 1건을 준호 생활비로 옮겼어요 (생활비 항목도 함께) · ' +
        '저축투자통장은 닫고, 매달 보내던 돈은 이제 저수지로 가요 (지난 기록은 그대로예요)',
    );
  });

  it('행은 지우지 않아요: 지난 지출 · 이체 · 청구는 그대로, 모든 행이 남아 있어요', () => {
    const before = oldSheet();
    const after = applyAccountModelMigration(before, migrateAccountModel(before, { today: TODAY, selfEmail: 'minji@demo' }));
    for (const table of ['accounts', 'fixedExpenses', 'rules', 'favorites'] as const) {
      const ids = new Set(after[table].map((r) => r.id));
      expect(before[table].every((r) => ids.has(r.id))).toBe(true);
    }
    // 아직 돌려주지 않은 예전 생활비 청구도 그대로 (돌려줄 때는 이미 이벤트통장에서 줘요)
    expect(after.expenses).toBe(before.expenses);
    expect(after.transfers).toBe(before.transfers);
    expect(after.expenses.find((e) => e.id === 'demo-claim-mart')!.accountId).toBe('demo-acc-fixed');
  });

  it('다시 해도 같아요 (두 번째는 바꿀 게 없어요)', () => {
    const before = oldSheet();
    const once = applyAccountModelMigration(before, migrateAccountModel(before, { today: TODAY, selfEmail: 'minji@demo' }));
    const again = migrateAccountModel(once, { today: TODAY, selfEmail: 'minji@demo' });
    expect(again).toEqual({ accounts: [], fixedExpenses: [], rules: [], favorites: [], notice: null });
  });

  it('로그인한 사람을 모르면 첫 사람에게, 로그인한 사람이 준호면 준호 생활비로 옮겨요', () => {
    const m = migrateAccountModel(oldSheet(), { today: TODAY, selfEmail: 'junho@demo' });
    expect(m.fixedExpenses.find((f) => f.id === 'demo-fixed-rent')!.accountId).toBe('living:junho@demo');
    expect(m.fixedExpenses.find((f) => f.id === 'demo-fixed-allowance-minji')!.accountId).toBe('living:minji@demo');
  });

  it('이미 있는 사람 생활비 통장으로 옮기고, 저축투자 배분은 같은 날 저수지 나머지 전부가 받으니 끝내요', () => {
    const d = couple();
    d.accounts.push(
      { ...d.accounts.find((a) => a.id === 'demo-acc-event')!, id: 'old-fixed', name: '고정지출통장', role: 'fixed', order: 8 },
      { ...d.accounts.find((a) => a.id === 'demo-acc-event')!, id: 'old-savings', name: '저축투자통장', role: 'savings', order: 9 },
    );
    d.fixedExpenses.push({ ...d.fixedExpenses.find((f) => f.id === 'demo-fixed-minji-dues')!, id: 'old-netflix', name: '구독', accountId: 'old-fixed' });
    d.rules.push(
      { ...d.rules.find((r) => r.id === 'demo-rule-25-reservoir')!, id: 'old-to-savings', toAccountId: 'old-savings', amount: 1_000_000, kind: 'fixed', startMonth: '2026-01' },
    );
    const m = migrateAccountModel(d, { today: TODAY, selfEmail: 'junho@demo' });
    expect(m.accounts.map((a) => [a.id, a.deleted])).toEqual([['old-fixed', true], ['old-savings', true]]);
    expect(m.fixedExpenses).toEqual([expect.objectContaining({ id: 'old-netflix', accountId: 'demo-acc-living-junho' })]);
    expect(m.rules).toEqual([expect.objectContaining({ id: 'old-to-savings', toAccountId: 'old-savings', endMonth: '2026-10' })]);
    expect(m.notice).toContain('고정비 1건을 준호 생활비로 옮겼어요');
  });

  it('지금 구성 · 개인 가계부는 고칠 게 없어요', () => {
    expect(migrateAccountModel(couple(), { today: TODAY }).accounts).toEqual([]);
    expect(migrateAccountModel(createDefaultLedger('shared', '새', TODAY, NOW, 'a@x', '가람'), { today: TODAY }).notice).toBeNull();
    expect(migrateAccountModel(createDefaultLedger('personal', '내', TODAY, NOW, 'a@x', '가람'), { today: TODAY }).accounts).toEqual([]);
  });
});

describe('체험 예시 (지금 구성)', () => {
  it('저축투자 · 함께 쓰는 고정지출통장이 없고, 생활비 청구가 없어요 (청구는 이벤트통장 지출만)', () => {
    const d = createDemoLedger(TODAY, NOW, { couple: true, claims: true, trips: true, installments: true });
    expect(d.accounts.some((a) => a.role === 'savings')).toBe(false);
    expect(d.accounts.some((a) => a.role === 'fixed' && !a.ownerName)).toBe(false);
    const claims = d.expenses.filter((e) => e.paidBy);
    expect(claims.map((e) => e.accountId)).toEqual(['demo-acc-event']);
  });
});
