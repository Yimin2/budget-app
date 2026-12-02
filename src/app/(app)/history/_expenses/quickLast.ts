import { QUICK_LAST_KEY } from '@/state';

/** 이 기기에서 지난번 지출 기록에 고른 통장(직접 고른 때만) · 카테고리. 시트에는 쓰지 않아요 */
export interface QuickLast {
  accountId?: string | null;
  categoryId?: string | null;
}

export function readQuickLast(): QuickLast {
  try {
    if (typeof window === 'undefined') return {};
    const v: unknown = JSON.parse(window.localStorage.getItem(QUICK_LAST_KEY) ?? '{}');
    if (!v || typeof v !== 'object') return {};
    const o = v as Record<string, unknown>;
    return {
      accountId: typeof o.accountId === 'string' ? o.accountId : null,
      categoryId: typeof o.categoryId === 'string' ? o.categoryId : null,
    };
  } catch {
    return {};
  }
}

export function writeQuickLast(value: QuickLast): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(QUICK_LAST_KEY, JSON.stringify({ accountId: value.accountId ?? null, categoryId: value.categoryId ?? null }));
  } catch {
    // 사생활 보호 모드 · 저장 공간 부족은 무시 (기본값으로 열려요)
  }
}
