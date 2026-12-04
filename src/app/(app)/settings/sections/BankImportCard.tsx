'use client';

import { bankUploadLine, lastBankUpload, latestAssetSnapshot, formatDateKo, formatWon } from '@/domain';
import { Button, Card } from '@/ui';
import type { ReadyLedger } from '../../_components/RequireLedger';

/**
 * 설정 › 가져오기의 '엑셀 내역 올리기' (PLAN 4-16): 내역 화면에서 펼쳐 올려요. 여기서는 마지막으로 올린 날 · 저장한 자산 현황만 보여요
 */
export function BankImportCard({ ledger }: { ledger: ReadyLedger }) {
  const { data, today } = ledger;
  const line = bankUploadLine(lastBankUpload(data, ledger.mySpenderKey), today);
  const assets = latestAssetSnapshot(data);
  const rules = data.settings.bankImport?.rules.length ?? 0;
  return (
    <Card id="st-bank-import" title="엑셀 내역 올리기">
      <p className="st-desc">
        뱅크샐러드에서 내보낸 엑셀(.xlsx)로 카드 · 통장 지출을 한꺼번에 기록해요. 카테고리 짝과 늘 빼는 것은 가계부에 저장돼 함께 쓰는 사람도
        같이 써요.
      </p>
      <p className="st-desc">
        {line ?? '아직 올린 적이 없어요'}
        {rules > 0 ? ` · 늘 빼는 것 ${rules}개` : ''}
        {assets ? ` · 자산 현황 ${formatDateKo(assets.date)} 기준 순자산 ${formatWon(assets.net)}` : ''}
      </p>
      <Button variant="outline" icon="upload" href="/history?import=banksalad">
        엑셀 내역 올리기
      </Button>
    </Card>
  );
}
