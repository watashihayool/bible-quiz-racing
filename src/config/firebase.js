/**
 * config/firebase.js — Firebase 프로젝트 설정값 (초기화 stub)
 *
 * 이번 1차 빌드에서는 Firebase를 실제로 초기화하지 않는다.
 * 다음 단계에서 아래 CONNECTING_STEPS 순서대로 이 파일만 채우면
 * 나머지 게임 코드는 그대로 둔 채 실연결할 수 있도록 분리해 두었다.
 *
 * 값의 원본: notes/firebase_config.json (2026-12-08 생성, Spark 무료 요금제)
 */

export const firebaseConfig = {
  apiKey: 'AIzaSyDPranC7gfj1FQNM2qsRLZQ_SHSEs1zijc',
  authDomain: 'bible-quiz-racing.firebaseapp.com',
  projectId: 'bible-quiz-racing',
  storageBucket: 'bible-quiz-racing.firebasestorage.app',
  messagingSenderId: '560529102006',
  appId: '1:560529102006:web:565ff29b676f1459080217',
  databaseURL: 'https://bible-quiz-racing-default-rtdb.asia-southeast1.firebasedatabase.app',
};

/** 실시간 DB 위치(싱가포르) · 콘솔 링크 등 참고 정보 */
export const projectInfo = {
  plan: 'Spark (무료)',
  region: 'asia-southeast1',
  consoleUrl: 'https://console.firebase.google.com/project/bible-quiz-racing/overview',
  databaseLocked: true, // 현재 잠금 모드 — firebase/database.rules.json 참고
};

/**
 * Firebase 초기화 진입점.
 * 지금은 의도적으로 실패하며, 호출하는 쪽에서 기능 플래그로 분기한다.
 *
 * 연결 순서(다음 단계):
 *   1) index.html importmap에 firebase JS SDK 추가
 *      "firebase/app": "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js"
 *      "firebase/auth": ".../firebase-auth.js"
 *      "firebase/database": ".../firebase-database.js"
 *   2) 아래 주석 코드를 살리고 initializeApp(firebaseConfig) 호출
 *   3) getAuth / getDatabase 반환
 *   4) net/index.js 의 RoomClient 구현을 실제 DB 구독으로 교체
 *   5) Firebase 콘솔 > Authentication > 승인된 도메인에 GitHub Pages 도메인 추가
 */
export async function getFirebase() {
  throw new Error(
    '[firebase] 1차 빌드는 오프라인 모드입니다. config/firebase.js의 연결 단계를 참고해 다음 단계에서 초기화하세요.'
  );
}

/*
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getDatabase } from 'firebase/database';

let app = null;
let auth = null;
let db = null;

export function getFirebase() {
  if (!app) {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getDatabase(app);
  }
  return { app, auth, db };
}
*/

/** Firebase 연결 여부 — UI/네트워크 계층이 참고하는 단일 스위치 */
export const firebaseEnabled = false;
