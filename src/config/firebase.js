/**
 * config/firebase.js — Firebase 프로젝트 설정값 (초기화 stub)
 *
 * 이번 1차 빌드에서는 Firebase를 실제로 초기화하지 않는다.
 * 다음 단계에서 아래 CONNECTING_STEPS 순서대로 이 파일만 채우면
 * 나머지 게임 코드는 그대로 둔 채 실연결할 수 있도록 분리해 두었다.
 *
 * 값의 원본: notes/firebase_config.json (2026-12-08 생성, Spark 무료 요금제)
 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import { getAuth, GoogleAuthProvider } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import { getDatabase } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js';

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
  databaseLocked: false,
};

let app = null;
let auth = null;
let db = null;
let provider = null;

export function getFirebase() {
  if (!app) {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getDatabase(app);
    provider = new GoogleAuthProvider();
    provider.setCustomParameters({
      hd: 'ya.or.kr',
      prompt: 'select_account',
    });
  }
  return { app, auth, db, provider };
}

/** Firebase 연결 여부 — 2단계 멀티플레이 활성화 */
export const firebaseEnabled = true;
