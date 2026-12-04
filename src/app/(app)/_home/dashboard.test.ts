import { describe, expect, it } from 'vitest';
import type { EventProjection, LivingItem, LivingStatus, Settlement } from '@/domain';
import { flowLayout, ribbonPath, stackLinks } from './flowGeometry';
import { todoItems } from './selectors';

describe('돈 흐름 자리 계산', () => {
  it('모든 칸이 같은 배율이고 가장 꽉 찬 칸이 높이에 딱 맞아요 (최소 높이 · 틈 포함)', () => {
    const [a, b] = flowLayout([{ values: [100] }, { values: [60, 40] }], { height: 200, minNode: 20, gap: 10 });
    // 둘째 칸: 200 - 10 - 40 = 150 을 100 에 나눠 배율 1.5
    expect(b).toEqual([
      { top: 0, height: 110 },
      { top: 120, height: 80 },
    ]);
    // 첫 칸은 같은 배율로 170, 가운데 정렬
    expect(a).toEqual([{ top: 15, height: 170 }]);
  });

  it('값이 없는 칸 · 빈 칸도 깨지지 않아요', () => {
    const [a, b] = flowLayout([{ values: [0] }, { values: [] }], { height: 100, minNode: 30, gap: 4 });
    expect(a).toEqual([{ top: 35, height: 30 }]);
    expect(b).toEqual([]);
  });

  it('띠는 노드 위에서부터 값 비율로 쌓고, 노드 값이 크면 아래가 비어요', () => {
    expect(stackLinks({ top: 10, height: 100 }, 200, [50, 100])).toEqual([
      { top: 10, height: 25 },
      { top: 35, height: 50 },
    ]);
    expect(ribbonPath({ top: 0, height: 10 }, { top: 20, height: 5 })).toBe('M0 0 C50 0 50 20 100 20 L100 25 C50 25 50 10 0 10 Z');
  });
});

describe('챙길 것', () => {
  const TODAY = '2026-11-20';
  const item = (p: Partial<LivingItem>): LivingItem => ({ categoryId: 'cat-food', name: '식비', remaining: 0, accountId: 'acc-a', ...p }) as LivingItem;
  const living = { month: '2026-11', livingAccountId: 'acc-a', items: [item({ remaining: -52_000 }), item({ categoryId: 'cat-cafe', name: '카페', remaining: 3_000 })] } as LivingStatus;
  const projection = {
    months: [
      {
        month: '2026-11',
        events: [
          { id: 'e1', name: '가 결혼식', date: '2026-11-15', amount: 100_000 },
          { id: 'e2', name: '나 생일', date: '2026-11-30', amount: 50_000 },
          { id: 'e3', name: '다 모임', date: '2026-12-25', amount: 70_000 },
        ],
      },
    ],
    shortages: [],
  } as unknown as EventProjection;

  it('월말 · 넘친 항목 · 2주 안 일정(지난 일정 먼저) · 엑셀 올린 날 순서로, 항목마다 그 화면', () => {
    const items = todoItems({
      today: TODAY,
      pendingMonthEnd: { month: '2026-10', leftover: 10_000, over: 0, items: [] },
      settlement: null,
      projection,
      trips: [],
      living,
      owner: '가나',
      upload: { at: '2026-11-18', from: '2026-11-01', to: '2026-11-18' },
    });
    expect(items.map((i) => i.title)).toEqual([
      '10월 월말 정리가 남았어요',
      '가나 식비 5.2만 넘었어요',
      '11/15 가 결혼식',
      '11/30 나 생일',
      '엑셀 내역 올리기',
    ]);
    expect(items[0]).toMatchObject({ action: 'monthEnd', tone: 'warning' });
    expect(items[1]!.href).toBe('/history?month=2026-11&account=acc-a&category=cat-food');
    expect(items[2]!.subtitle).toMatch(/날짜가 지났어요/);
    expect(items[3]).toMatchObject({ href: '/plan', amount: '5만' });
    expect(items[4]).toMatchObject({ href: '/history?import=banksalad', subtitle: '마지막으로 올린 날 11/18 · 새로 올릴 내역 있을 수 있어요' });
  });

  it('챙길 일이 없으면 엑셀 올리기 한 줄만 (올린 적 없으면 안내 문구)', () => {
    const items = todoItems({ today: TODAY, pendingMonthEnd: null, settlement: null as Settlement | null, projection: null, trips: [], living: null, upload: null });
    expect(items).toEqual([
      { key: 'bank-upload', title: '엑셀 내역 올리기', subtitle: '카드 · 계좌 내역을 뱅크샐러드 엑셀로 올려요', href: '/history?import=banksalad' },
    ]);
  });
});
