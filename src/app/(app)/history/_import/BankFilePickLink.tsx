'use client';

import { useRouter } from 'next/navigation';
import { useId, type ReactNode } from 'react';
import { BANK_FILE_ACCEPT, setPendingBankFile } from './pendingFile';

export const BANK_IMPORT_HREF = '/history?import=banksalad';

/**
 * 누르면 곧바로 엑셀 파일 고르기가 떠요. 고르면 내역 화면으로 넘어가 바로 미리보기를 보여 줘요.
 * (예전엔 내역으로 간 뒤 [엑셀 파일 고르기]를 한 번 더 눌러야 했어요)
 */
export function BankFilePickLink({ className, children }: { className?: string; children: ReactNode }) {
  const router = useRouter();
  const id = `bf${useId().replace(/:/g, '')}`;
  return (
    <label htmlFor={id} className={className} data-testid="bank-file-pick" style={{ cursor: 'pointer' }}>
      {children}
      <input
        id={id}
        type="file"
        accept={BANK_FILE_ACCEPT}
        aria-label="뱅크샐러드 엑셀 파일 고르기"
        style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden', pointerEvents: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0] ?? null;
          e.target.value = '';
          if (!file) return;
          setPendingBankFile(file);
          router.push(BANK_IMPORT_HREF);
        }}
      />
    </label>
  );
}
