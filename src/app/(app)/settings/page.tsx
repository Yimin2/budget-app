'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, PageHeader, useMediaQuery } from '@/ui';
import { HashTarget } from '../_components/HashTarget';
import { PageSkeleton } from '../_components/PageSkeleton';
import { RequireLedger } from '../_components/RequireLedger';
import { AccountsCard } from './sections/AccountsCard';
import { CategoriesCard } from './sections/CategoriesCard';
import { ImportCard } from './sections/ImportCard';
import { BankImportCard } from './sections/BankImportCard';
import { AccountCard, DisplayCard, InfoCard, LedgerNameCard } from './sections/GeneralCards';
import { MembersCards } from './sections/MembersCard';

/**
 * 설정 (오른쪽 위 · 사이드바 아래 내 정보 버튼): 가계부 · 통장 · 멤버 · 공유 · 카테고리 · 파일에서 가져오기 ·
 * 테마 · 계정(가계부 바꾸기 · 로그아웃). 돈을 나누는 설정(수입 · 배분 · 생활비 · 고정비 · 할부)은 예산 화면에 있어요
 */
export default function SettingsPage() {
  return (
    <>
      <PageHeader title="설정" subtitle="통장 · 함께 쓰는 사람 · 기록 도우미 · 화면" />
      <RequireLedger skeleton={<PageSkeleton withHeader={false} cards={4} label="설정을 불러오는 중이에요" />}>
        {(ledger) => (
          <div className="st-grid">
            <HashTarget />
            <div className="st-col">
              <SettingsGroup id="sg-ledger" title="가계부와 통장" hint="가계부 이름 · 통장" startOpen>
                <LedgerNameCard key={`name-${ledger.ref.id}`} ledger={ledger} />
                <AccountsCard ledger={ledger} />
              </SettingsGroup>
              <SettingsGroup id="sg-members" title="멤버 · 공유" hint="함께 쓰는 사람 · 초대">
                <MembersCards ledger={ledger} />
              </SettingsGroup>
            </div>
            <div className="st-col">
              <SettingsGroup id="sg-record" title="기록 도우미" hint="카테고리 · 엑셀 올리기 · 파일에서 가져오기">
                <CategoriesCard ledger={ledger} />
                <BankImportCard ledger={ledger} />
                <ImportCard ledger={ledger} />
              </SettingsGroup>
              <SettingsGroup id="sg-app" title="화면과 계정" hint="테마 · 가계부 바꾸기 · 로그아웃">
                <DisplayCard />
                <AccountCard />
                <InfoCard ledger={ledger} />
              </SettingsGroup>
            </div>
          </div>
        )}
      </RequireLedger>
    </>
  );
}

/** 폰 너비 (설정 묶음을 접어 두는 기준) */
const PHONE_QUERY = '(max-width: 767px)';

/**
 * 설정 묶음: 작은 제목 + 카드들. 폰에서는 길어서 첫 묶음만 펼쳐 두고 나머지는 제목을 눌러 펼쳐요 (태블릿 · 데스크톱은 늘 펼침).
 * '/settings#st-accounts' 처럼 묶음 안의 칸으로 들어오면 그 묶음을 펼치고 그 칸으로 가요
 */
function SettingsGroup({ id, title, hint, startOpen = false, children }: { id: string; title: string; hint: string; startOpen?: boolean; children: ReactNode }) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [picked, setPicked] = useState<boolean | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const open = !phone || (picked ?? startOpen);

  useEffect(() => {
    function go() {
      const target = decodeURIComponent(window.location.hash.slice(1));
      const el = target ? document.getElementById(target) : null;
      if (!el || !body.current?.contains(el)) return;
      setPicked(true);
      // 펼친 다음 그림에서 그 칸으로 (접힌 동안에는 스크롤할 자리가 없어요)
      requestAnimationFrame(() => {
        el.scrollIntoView?.({ block: 'start' });
        if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
        el.focus({ preventScroll: true });
      });
    }
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, []);

  return (
    <section className="st-group" aria-labelledby={id}>
      <h2 id={id} className="st-group-head">
        {phone ? (
          <button type="button" className="st-group-toggle" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setPicked(!open)}>
            <span className="st-group-name">
              {title}
              {open ? null : <small>{hint}</small>}
            </span>
            <Icon name={open ? 'chevron-up' : 'chevron-down'} size={20} />
          </button>
        ) : (
          title
        )}
      </h2>
      <div id={`${id}-body`} ref={body} className="st-group-body" hidden={!open}>
        {children}
      </div>
    </section>
  );
}
