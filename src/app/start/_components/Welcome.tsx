'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { isGoogleError } from '@/google';
import { useSession } from '@/state';
import { Banner, Button, Icon, type IconName, useToast } from '@/ui';
import { InAppNotice } from './EnvNotices';
import { useBrowserEnv } from './useBrowserEnv';

const FEATURES: { icon: IconName; title: string; desc: string }[] = [
  { icon: 'receipt', title: '이벤트 비용 청구', desc: '내 돈으로 먼저 낸 경조사 · 여행 비용을 모아 두고, 이벤트통장에서 누구에게 얼마 돌려줄지 보여 드려요' },
  { icon: 'wallet', title: '월급날 보낼 돈', desc: '한 달 예산을 정해 두면 월급날마다 어디로 얼마를 보낼지, 남는 돈은 얼마인지 나와요' },
  { icon: 'calendar', title: '앞으로 나갈 일정', desc: '결혼식 · 명절 · 여행처럼 나갈 돈을 달마다 모아 보여 드려요' },
  { icon: 'upload', title: '뱅크샐러드 엑셀 그대로', desc: '카드 · 통장 지출은 엑셀을 올리면 항목별 생활비로 모여요' },
];

/**
 * 로그인 전 첫 화면: 앱 약속 + 구글로 시작하기 / 체험해 보기.
 * onGoogleStart: 구글 로그인을 시작하기 직전에 불려요 (로그인 뒤 쓰던 가계부가 있으면 바로 홈으로 가려고). 실패하면 onGoogleFail
 */
export function Welcome({ onGoogleStart, onGoogleFail }: { onGoogleStart?: () => void; onGoogleFail?: () => void }) {
  const session = useSession();
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<'google' | 'demo' | null>(null);
  const env = useBrowserEnv();

  async function signIn() {
    setBusy('google');
    onGoogleStart?.();
    try {
      // 로그인 서버가 있으면 구글 로그인 화면으로 이동했다가 홈으로 돌아와요 (고른 가계부가 없으면 다시 이 화면)
      await session.signInWithGoogle({ returnTo: '/' });
    } catch (e) {
      onGoogleFail?.();
      if (!(isGoogleError(e) && e.code === 'popup_closed')) {
        toast.error(e instanceof Error && e.message ? e.message : '로그인하지 못했어요. 잠시 뒤 다시 시도해 주세요');
      }
      setBusy(null);
    }
  }

  async function demo() {
    setBusy('demo');
    try {
      await session.startDemo();
      router.replace('/');
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : '체험 모드를 시작하지 못했어요');
      setBusy(null);
    }
  }

  return (
    <>
      <section className="sp-hero" aria-labelledby="sp-hero-title">
        <h1 id="sp-hero-title">둘이 같이 쓰는 이벤트 비용 가계부</h1>
        <p className="lead">
          이벤트 비용은 누구에게 얼마 돌려줄지, 월급날에는 어디로 얼마를 보낼지 한곳에서 봐요.
        </p>
      </section>

      <ul className="sp-features">
        {FEATURES.map((f) => (
          <li key={f.title}>
            <span className="ic" aria-hidden>
              <Icon name={f.icon} size={20} />
            </span>
            <span>
              <strong>{f.title}</strong>
              <span className="s">{f.desc}</span>
            </span>
          </li>
        ))}
      </ul>

      {session.notice ? (
        <Banner tone="warning" title={session.notice}>
          구글로 시작하기를 누르면 같은 계정으로 이어서 쓸 수 있어요.
        </Banner>
      ) : null}

      {session.googleAvailable ? <InAppNotice env={env} /> : null}

      <div className="sp-cta">
        <Button
          size="lg"
          block
          onClick={signIn}
          loading={busy === 'google'}
          disabled={!session.googleAvailable || busy === 'demo'}
          aria-describedby={session.googleAvailable ? undefined : 'sp-google-off'}
        >
          {busy === 'google' ? null : (
            <span className="sp-g" aria-hidden>
              <Icon name="google" size={20} />
            </span>
          )}
          구글로 시작하기
        </Button>
        {session.googleAvailable ? null : (
          <p id="sp-google-off" className="sp-note">
            <Icon name="info" size={16} />
            <span>구글 로그인이 아직 설정되지 않았어요. 체험해 보기로 먼저 둘러볼 수 있어요.</span>
          </p>
        )}
        <Button size="lg" block variant="outline" onClick={demo} loading={busy === 'demo'} disabled={busy === 'google'}>
          체험해 보기
        </Button>
        <p className="sp-note">
          <Icon name="lock" size={16} />
          <span>
            구글로 시작하면 가계부가 내 구글 드라이브의 시트로 만들어져요. 체험 모드는 이 브라우저에만 저장돼요.
          </span>
        </p>
      </div>
    </>
  );
}
