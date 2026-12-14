/**
 * config/operators.js — 운영자(Operator) 계정 목록의 단일 출처
 *
 * · 운영자 계정은 방 생성·관전(경기 진행 제어)·퀴즈 세트 제작/저장/삭제를 할 수 있다.
 * · 로그인 자체는 `@ya.or.kr` 학교 계정이면 누구나 가능하지만(ALLOWED_DOMAIN), 운영자 권한은 아래 계정만 갖는다.
 * · 계정을 추가/삭제할 때는 이 파일과 `firebase/database.rules.json`(`quizSets`의 `.write`)을 함께 고치고,
 *   Firebase 콘솔의 Realtime Database 규칙도 다시 게시해야 한다(규칙은 서버에 게시된 사본이 기준).
 */

/** 운영자 이메일 목록 (순서 = 화면 표시 순서) */
export const OPERATOR_EMAILS = Object.freeze([
  '2026h320@ya.or.kr',
  '2026h117@ya.or.kr',
]);

/** 소문자 정규화된 비교용 집합 */
const OPERATOR_EMAIL_SET = new Set(OPERATOR_EMAILS.map((email) => email.toLowerCase()));

/** 화면·오류 메시지에 쓰는 표기 (`a@x · b@x`) */
export const OPERATOR_LABEL = OPERATOR_EMAILS.join(' · ');

/** 운영자 계정인지 확인한다(대소문자·앞뒤 공백 무시). */
export function isOperatorEmail(email) {
  return OPERATOR_EMAIL_SET.has(String(email || '').trim().toLowerCase());
}
