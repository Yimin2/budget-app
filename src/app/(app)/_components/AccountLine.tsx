'use client';

import { useState } from 'react';
import { Button, Field, TextInput, cx, useToast } from '@/ui';
import styles from './accountLine.module.css';

/** 복사할 글: 은행 앱에 바로 붙여 넣게 계좌번호만. 번호를 못 찾으면 적은 글 그대로 */
export function accountNumberOf(text: string): string {
  const runs = (text.match(/\d[\d\s-]*\d/g) ?? []).map((r) => r.trim()).filter((r) => r.replace(/\D/g, '').length >= 6);
  return runs.sort((a, b) => b.replace(/\D/g, '').length - a.replace(/\D/g, '').length)[0] ?? text.trim();
}

/** 받는 통장 (은행 · 계좌번호): 누르면 그 자리에서 고치고, [복사]로 계좌번호를 복사해요 */
export function AccountLine({ text, label, onSave }: { text: string; label: string; onSave: (value: string) => Promise<void> }) {
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(accountNumberOf(text));
      toast.success('계좌번호를 복사했어요');
    } catch {
      toast.error('복사하지 못했어요. 계좌번호를 길게 눌러 복사해 주세요');
    }
  }

  if (draft === null) {
    return (
      <div className={styles.line}>
        <button
          type="button"
          className={cx(styles.account, !text && styles.empty)}
          aria-label={text ? `${label} 받는 통장 ${text} 고치기` : `${label} 받는 통장 적기`}
          onClick={() => setDraft(text)}
        >
          {text || '+ 계좌번호 적기'}
        </button>
        {text ? (
          <button type="button" className={styles.copy} aria-label={`${label} 계좌번호 복사`} onClick={() => void copy()}>
            복사
          </button>
        ) : null}
      </div>
    );
  }

  async function save(value: string) {
    setBusy(true);
    try {
      await onSave(value);
      toast.success(value.trim() ? '받는 통장을 저장했어요' : '받는 통장을 지웠어요');
      setDraft(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '저장하지 못했어요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={styles.form}
      aria-label={`${label} 받는 통장`}
      onSubmit={(e) => {
        e.preventDefault();
        void save(draft);
      }}
    >
      <Field label="은행 · 계좌번호">
        <TextInput value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={60} placeholder="예: ○○은행 123-456-7890" autoComplete="off" autoFocus />
      </Field>
      <div className={styles.actions}>
        <Button type="submit" icon="check" loading={busy}>
          저장
        </Button>
        <Button type="button" variant="ghost" onClick={() => setDraft(null)} disabled={busy}>
          취소
        </Button>
      </div>
    </form>
  );
}
