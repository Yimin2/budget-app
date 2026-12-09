'use client';

import { ExpenseDialog } from '../history/_expenses/ExpenseDialog';

/** + 버튼이 여는 것: 이벤트 청구 기록 창 (일상 지출은 뱅크샐러드 엑셀로 들어와요, PLAN 0장) */
export type CreateState = 'expense' | null;

export interface CreateSheetProps {
  state: CreateState;
  onChange: (next: CreateState) => void;
}

/** 오른쪽 아래 + (태블릿 · 데스크톱은 사이드바 '+ 청구')를 누르면 이벤트 청구 기록 창이 열려요 */
export function CreateSheet({ state, onChange }: CreateSheetProps) {
  return state === 'expense' ? <ExpenseDialog onClose={() => onChange(null)} /> : null;
}
