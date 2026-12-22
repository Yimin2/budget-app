// @vitest-environment jsdom
/* 설정 묶음 접기: 폰에서는 첫 묶음만 펼쳐 두고 제목을 눌러 펼쳐요. '#칸' 으로 들어오면 그 묶음을 펼쳐요 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, startDemo } from '../_components/__tests__/harness';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/settings',
}));

import SettingsPage from './page';

function fakeMatchMedia(phone: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query.includes('max-width: 767px'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

const toggle = (name: RegExp) => screen.getByRole('button', { name });

describe('설정 묶음 접기', () => {
  it('폰: 첫 묶음만 펼쳐 있고, 제목을 누르면 그 자리에서 펼쳐요', async () => {
    fakeMatchMedia(true);
    await startDemo(renderApp(<SettingsPage />));
    expect(toggle(/^가계부 정보/).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('heading', { level: 2, name: '가계부 정보' })).toBeTruthy();
    const record = toggle(/기록 도우미/);
    expect(record.getAttribute('aria-expanded')).toBe('false');
    expect(record.textContent).toContain('카테고리 · 엑셀 올리기 · 파일에서 가져오기');
    expect(screen.queryByRole('heading', { level: 2, name: '카테고리' })).toBeNull();
    fireEvent.click(record);
    expect(toggle(/기록 도우미/).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('heading', { level: 2, name: '카테고리' })).toBeTruthy();
    fireEvent.click(toggle(/^가계부 정보/));
    expect(screen.queryByRole('heading', { level: 2, name: '가계부' })).toBeNull();
  });

  it('폰: 주소의 #칸 이 접힌 묶음 안이면 그 묶음을 펼쳐요', async () => {
    fakeMatchMedia(true);
    await startDemo(renderApp(<SettingsPage />));
    const target = document.querySelector('#sg-record-body [id]') as HTMLElement;
    expect(target).toBeTruthy();
    window.location.hash = `#${target.id}`;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(toggle(/기록 도우미/).getAttribute('aria-expanded')).toBe('true'));
  });

  it('PC: 카테고리는 접혀 있고 [펼치기]로 봐요. 화면과 계정은 왼쪽 위', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width: 768px'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    await startDemo(renderApp(<SettingsPage />));
    const btn = screen.getByRole('button', { name: '카테고리 펼치기' });
    const body = document.getElementById(btn.getAttribute('aria-controls')!)!;
    expect(body.hidden).toBe(true);
    fireEvent.click(btn);
    expect(body.hidden).toBe(false);
    const heads = screen.getAllByRole('heading', { level: 2 }).map((x) => x.textContent);
    expect(heads.indexOf('화면과 계정')).toBeLessThan(heads.indexOf('멤버 · 공유'));
  });

  it('태블릿 · 데스크톱: 접는 버튼 없이 모두 펼쳐 있어요', async () => {
    fakeMatchMedia(false);
    await startDemo(renderApp(<SettingsPage />));
    expect(screen.queryByRole('button', { name: /기록 도우미/ })).toBeNull();
    for (const title of ['가계부 정보', '카테고리', '테마']) expect(screen.getByRole('heading', { level: 2, name: title })).toBeTruthy();
  });
});
