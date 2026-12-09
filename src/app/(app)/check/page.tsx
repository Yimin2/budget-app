import { redirect } from 'next/navigation';

/** 예전 '/check' 사도 돼? 주소는 홈으로 보내요 (일상 지출은 뱅크샐러드가 원본, PLAN 0장) */
export default function CheckPage() {
  redirect('/');
}
