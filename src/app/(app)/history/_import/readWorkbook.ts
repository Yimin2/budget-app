import type { BankSheet } from '@/domain';

/**
 * .xlsx 파일 → 시트마다 칸 값 2차원 배열 (브라우저에서 읽어요, 서버로 보내지 않아요).
 * read-excel-file(universal: 웹 워커 없이 브라우저 · Node 둘 다)을 처음 쓸 때만 불러와 첫 화면 크기를 늘리지 않아요
 */
export async function readWorkbook(file: Blob): Promise<BankSheet[]> {
  const { default: readXlsxFile } = await import('read-excel-file/universal');
  const sheets = await readXlsxFile(file);
  return sheets.map((s) => ({ name: s.sheet, rows: s.data }));
}
