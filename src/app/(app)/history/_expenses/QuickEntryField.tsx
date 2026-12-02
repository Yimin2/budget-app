'use client';

import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { formatNumber, normalizeMemo, parseQuickEntry, quickEntrySuggestions } from '@/domain';
import type { Category, QuickSuggestion } from '@/domain';
import { useLedger } from '@/state';
import { Field, TextInput } from '@/ui';
import styles from './expenses.module.css';

export interface QuickEntryFieldProps {
  value: string;
  onChange: (line: string) => void;
  /** 자동 완성에서 골랐을 때 */
  onPick: (s: QuickSuggestion) => void;
  /** 목록에서 고른 것 없이 Enter */
  onSubmit: () => void;
  categories: Category[];
  error?: string;
  disabled?: boolean;
  /** 한 줄 아래 미리 보기 칩 */
  preview?: ReactNode;
}

/**
 * 지출 기록 창 맨 위 한 줄 입력 ('점심 12000'). 한 글자부터 나의 최근 6개월 지출에서 최대 5개를 아래에 보여 줘요 (domain/quickEntry.ts).
 * 콤보박스: ↑ ↓ 로 고르고 Enter · 누르기로 채워요. 고른 것 없이 Enter 면 기록해요. Esc 는 목록만 닫아요.
 * 한글 조합 중 Enter(받침 확정)는 무시해요
 */
export function QuickEntryField({ value, onChange, onPick, onSubmit, categories, error, disabled, preview }: QuickEntryFieldProps) {
  const ledger = useLedger();
  const uid = useId().replace(/:/g, '');
  const listId = `${uid}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const data = ledger.data;

  const parsed = useMemo(() => parseQuickEntry(value, categories), [value, categories]);
  const items = useMemo(() => {
    if (!data || !value.trim()) return [];
    const query = parsed.memo || value;
    const list = quickEntrySuggestions(data, {
      query,
      today: ledger.today,
      meKey: ledger.mySpenderKey,
      myLivingId: ledger.myLivingAccountId,
    });
    // 금액까지 적었고 내용이 똑같은 것만 남았으면 보여 줄 것이 없어요
    const q = normalizeMemo(query);
    return parsed.amount !== null ? list.filter((s) => s.key !== q) : list;
  }, [data, value, parsed, ledger.today, ledger.mySpenderKey, ledger.myLivingAccountId]);
  const catName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);

  const shown = open && items.length > 0 && !disabled;
  const activeIndex = shown && active < items.length ? active : -1;
  const optionId = (i: number) => `${uid}-opt-${i}`;

  function pick(s: QuickSuggestion) {
    setOpen(false);
    setActive(-1);
    onPick(s);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (items.length === 0) return;
      e.preventDefault();
      const n = items.length;
      if (!shown) {
        setOpen(true);
        setActive(e.key === 'ArrowDown' ? 0 : n - 1);
        return;
      }
      setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % n : i <= 0 ? n - 1 : i - 1));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0) pick(items[activeIndex]!);
      else onSubmit();
      return;
    }
    if (e.key === 'Escape' && shown) {
      // 창은 닫지 않고 목록만 닫아요
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  }

  return (
    <div className={styles.quick}>
      <Field label="한 줄로 기록" hint={preview ? undefined : '내용과 금액을 한 줄로 적어요. 끝에 카테고리 이름을 붙여도 돼요'} error={error}>
        <TextInput
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            setOpen(false);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          placeholder="예: 점심 12000 · 스타벅스 4500 카페"
          inputMode="text"
          enterKeyHint="done"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={120}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls={listId}
          aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
          disabled={disabled}
          className={styles.quickInput}
          data-autofocus=""
        />
      </Field>
      <ul id={listId} role="listbox" aria-label="최근에 쓴 지출" className={styles.quickList} hidden={!shown}>
        {shown
          ? items.map((s, i) => {
              const cat = s.categoryId ? catName.get(s.categoryId) : undefined;
              return (
                <li
                  key={s.key}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === activeIndex}
                  className={styles.quickOption}
                  // 누르는 동안 입력에서 포커스가 빠지지 않게
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(s)}
                >
                  <span className={styles.quickOptionMemo}>{s.memo}</span>
                  <span className={styles.quickOptionMeta}>
                    {' · '}
                    {[formatNumber(s.amount), cat].filter(Boolean).join(' · ')}
                  </span>
                </li>
              );
            })
          : null}
      </ul>
      {preview}
    </div>
  );
}
