/**
 * 다른 화면에서 고른 엑셀 파일을 내역 화면의 올리기 판으로 넘겨줘요.
 * 홈에서 [엑셀 올리기]를 누르면 바로 파일 고르기가 뜨고, 고른 파일을 들고 내역으로 넘어가요 (아이폰에서 한 번에 열리게).
 * 주소에 파일을 실을 수 없어서 이 기기 메모리에만 잠깐 둬요. 한 번 꺼내면 비워요.
 */
let pending: File | null = null;

export function setPendingBankFile(file: File | null): void {
  pending = file;
}

/** 기다리는 파일을 봐요 (비우지 않아요 — 그리는 중에 불러도 돼요) */
export function peekPendingBankFile(): File | null {
  return pending;
}

/** 넘겨받은 뒤 비워요. 새로고침이나 다시 들어올 때 또 읽지 않게 */
export function clearPendingBankFile(file: File): void {
  if (pending === file) pending = null;
}

/** 끌어다 놓은 것 중 엑셀(.xlsx) 파일 하나를 골라요 */
export function pickXlsx(files: FileList | readonly File[] | null | undefined): File | null {
  if (!files) return null;
  for (const f of Array.from(files)) if (/\.xlsx$/i.test(f.name)) return f;
  return null;
}

export const BANK_FILE_ACCEPT = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
