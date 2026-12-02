import { fireEvent, within } from '@testing-library/react';

/** 기록 창의 '어느 돈으로 썼나요' [생활비 · 용돈 · 이벤트] 묶음 */
export function recordChoiceGroup(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('radiogroup', { name: '어느 돈으로 썼나요' });
}

/** 골라 둔 쪽 ('생활비' · '용돈' · '이벤트' · '저수지') */
export function recordChoiceOf(dialog: HTMLElement): string {
  return within(recordChoiceGroup(dialog)).getByRole('radio', { checked: true }).textContent ?? '';
}

/** 쪽 고르기 */
export function chooseRecord(dialog: HTMLElement, name: string): void {
  fireEvent.click(within(recordChoiceGroup(dialog)).getByRole('radio', { name }));
}
