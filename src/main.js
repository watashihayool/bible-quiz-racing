/**
 * main.js — 진입점
 * WebGL 지원 확인 → Game 생성 → 로딩 화면 해제. 초기화 실패 시 한국어 안내를 띄운다.
 */
import { Game } from './game/game.js';

const canvas = document.getElementById('scene');

function showFatal(message) {
  const el = document.createElement('div');
  el.style.cssText = `
    position:fixed; inset:0; z-index:100; display:grid; place-items:center;
    background:#05070f; color:#eaf2ff; font-family:'Pretendard','Malgun Gothic',system-ui,sans-serif;
    text-align:center; padding:24px; line-height:1.6;`;
  el.innerHTML = `
    <div style="max-width:440px">
      <div style="font-size:34px;margin-bottom:10px">🏎️</div>
      <h1 style="font-size:19px;margin:0 0 10px">게임을 시작할 수 없어요</h1>
      <p style="font-size:13px;color:#93a4c4;margin:0">${message}</p>
      <p style="font-size:11px;color:#5c6b8a;margin-top:16px">Chrome · Edge · Safari 최신 버전에서 다시 열어 주세요.</p>
    </div>`;
  document.body.appendChild(el);
}

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

if (!hasWebGL()) {
  showFatal('이 브라우저에서는 WebGL을 사용할 수 없습니다.');
} else {
  try {
    const game = new Game(canvas);
    window.addEventListener('error', (e) => {
      // 초기화 이후의 런타임 오류는 콘솔에만 남기고 게임은 계속
      console.error('[bible-quiz-racing]', e.error || e.message);
    });
    window.addEventListener('beforeunload', () => game.input?.destroy());
  } catch (err) {
    console.error(err);
    showFatal('3D 씬을 준비하는 중 오류가 발생했습니다.<br><br><code style="font-size:11px;color:#ff8ba0">' + String(err?.message || err) + '</code>');
  }
}
