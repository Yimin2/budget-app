'use client';

import { findCategoryByName, OCCASION_CATEGORY_NAMES, TRAVEL_CATEGORY_NAMES } from '@/domain';
import type { Category } from '@/domain';
import { Button, Chip, ChipGroup, EmptyState, isIconName } from '@/ui';
import type { EventPreset } from './EventDialog';
import styles from './EmptyEvents.module.css';

/* ───────── 빈 상태 ───────── */

const EXAMPLES: { label: string; name: string; category: string; repeat?: EventPreset['repeat'] }[] = [
  { label: '결혼식', name: '결혼식', category: '경조/선물' },
  { label: '명절', name: '설날', category: '경조/선물', repeat: 'yearly' },
  { label: '여행', name: '여름휴가', category: '여행/숙박' },
  { label: '생일 선물', name: '생일 선물', category: '경조/선물', repeat: 'yearly' },
];

/** '일정' 카드 안의 빈 상태 (일정도 다가오는 여행도 없을 때) */
export function EmptyEvents({ categories, onAdd }: { categories: Category[]; onAdd: (preset?: EventPreset) => void }) {
  return (
    <div className={styles.embedded}>
      <EmptyState
        icon="calendar"
        title="아직 넣은 일정이 없어요"
        description="결혼식, 명절, 여행처럼 고정비가 아닌 큰 지출을 미리 넣어 두세요. 모자라는 달이 생기면 미리 알려 드려요."
        action={
          <div className={styles.examples}>
            <Button icon="plus" onClick={() => onAdd()}>
              일정 추가
            </Button>
            <span className={styles.examplesLabel}>예시로 시작하기</span>
            <ChipGroup label="예시로 시작하기">
              {EXAMPLES.map((ex) => {
                const cat = findCategoryByName(categories, ex.category, ...(ex.category === '여행/숙박' ? TRAVEL_CATEGORY_NAMES : OCCASION_CATEGORY_NAMES));
                return (
                  <Chip
                    key={ex.label}
                    icon={cat && isIconName(cat.icon) ? cat.icon : 'calendar'}
                    onClick={() => onAdd({ name: ex.name, categoryId: cat?.id ?? null, repeat: ex.repeat })}
                  >
                    {ex.label}
                  </Chip>
                );
              })}
            </ChipGroup>
          </div>
        }
      />
    </div>
  );
}
