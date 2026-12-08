/**
 * game/textures.js — 캔버스로 만드는 절차적 텍스처 모음
 * 외부 이미지 없이 아스팔트·연석·체커·배너·창문·파티클·환경맵을 생성한다.
 * (모두 런타임 1회 생성 후 재사용 → 네트워크 의존 없음)
 */
import * as THREE from 'three';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finish(c, { srgb = true, repeat = [1, 1], aniso = 8 } = {}) {
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = aniso;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 아스팔트: 거친 입자 + 미세 균열 + 젖은 듯한 얼룩 */
export function asphaltTexture() {
  const c = canvas(512, 512);
  const g = c.getContext('2d');
  g.fillStyle = '#3b4049';
  g.fillRect(0, 0, 512, 512);

  // 입자 노이즈
  for (let i = 0; i < 14000; i++) {
    const v = 34 + Math.random() * 60;
    g.fillStyle = `rgba(${v},${v + 2},${v + 6},${0.25 + Math.random() * 0.4})`;
    const s = Math.random() * 1.8 + 0.4;
    g.fillRect(Math.random() * 512, Math.random() * 512, s, s);
  }
  // 큰 얼룩(젖은 아스팔트)
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 20 + Math.random() * 90;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(12,14,20,0.32)');
    grd.addColorStop(1, 'rgba(12,14,20,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  // 균열
  g.strokeStyle = 'rgba(8,10,14,0.5)';
  for (let i = 0; i < 12; i++) {
    g.lineWidth = 0.6 + Math.random();
    g.beginPath();
    let x = Math.random() * 512;
    let y = Math.random() * 512;
    g.moveTo(x, y);
    for (let j = 0; j < 6; j++) {
      x += (Math.random() - 0.5) * 40;
      y += (Math.random() - 0.5) * 40;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // 차선 마모 흔적
  g.fillStyle = 'rgba(190,200,220,0.02)';
  for (let i = 0; i < 40; i++) {
    g.fillRect(Math.random() * 512, 0, 4 + Math.random() * 26, 512);
  }
  return finish(c, { repeat: [1, 90] });
}

/** 연석: 빨강/흰색 블록 (길이 방향 반복) */
export function curbTexture() {
  const c = canvas(64, 64);
  const g = c.getContext('2d');
  g.fillStyle = '#e9edf5';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#d9354b';
  g.fillRect(0, 0, 32, 64);
  // 그런지
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(20,20,26,${Math.random() * 0.22})`;
    g.fillRect(Math.random() * 64, Math.random() * 64, 2, 2);
  }
  return finish(c, { repeat: [1, 220] });
}

/** 시작선 체커 */
export function checkerTexture(cols = 16, rows = 4) {
  const c = canvas(cols * 32, rows * 32);
  const g = c.getContext('2d');
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      g.fillStyle = (x + y) % 2 ? '#f4f7ff' : '#0b0d14';
      g.fillRect(x * 32, y * 32, 32, 32);
    }
  }
  return finish(c, { repeat: [1, 1] });
}

/** 시작 게이트 배너 */
export function bannerTexture() {
  const c = canvas(1024, 160);
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 1024, 160);
  grd.addColorStop(0, '#0b1224');
  grd.addColorStop(0.5, '#101a34');
  grd.addColorStop(1, '#150b26');
  g.fillStyle = grd;
  g.fillRect(0, 0, 1024, 160);

  // 네온 보더
  g.strokeStyle = '#3ef2ff';
  g.lineWidth = 6;
  g.strokeRect(10, 10, 1004, 140);
  g.strokeStyle = 'rgba(255,62,165,0.85)';
  g.lineWidth = 2;
  g.strokeRect(24, 24, 976, 112);

  // 체커 장식
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 2; j++) {
      g.fillStyle = (i + j) % 2 ? 'rgba(255,255,255,0.85)' : 'rgba(10,12,20,0.9)';
      g.fillRect(34 + i * 18, 40 + j * 18, 18, 18);
      g.fillRect(1024 - 214 + i * 18, 40 + j * 18, 18, 18);
    }
  }

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 64px "Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
  g.shadowColor = 'rgba(62,242,255,0.9)';
  g.shadowBlur = 26;
  g.fillStyle = '#f2fbff';
  g.fillText('성경 퀴즈 레이싱', 512, 72);
  g.shadowBlur = 0;
  g.font = '600 22px "Pretendard", "Malgun Gothic", sans-serif';
  g.fillStyle = 'rgba(62,242,255,0.92)';
  g.fillText('BIBLE QUIZ RACING  ·  NIGHT CIRCUIT', 512, 122);

  return finish(c, { repeat: [1, 1] });
}

/** 빌딩 창문(라이트맵 겸용) — 큰 창 + 어두운 면으로 대비를 준다 */
export function windowsTexture() {
  const c = canvas(256, 512);
  const g = c.getContext('2d');
  g.fillStyle = '#0a0d16';
  g.fillRect(0, 0, 256, 512);

  // 외벽 패널 결
  for (let i = 0; i < 1200; i++) {
    g.fillStyle = `rgba(255,255,255,${Math.random() * 0.018})`;
    g.fillRect(Math.random() * 256, Math.random() * 512, 18, 2);
  }

  const cols = 6;
  const rows = 12;
  const cw = 256 / cols;
  const ch = 512 / rows;
  const palette = ['#ffd39a', '#ffe9c2', '#bfe9ff', '#9fc4ff', '#ffb3d9'];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      // 층마다 창문이 켜진 비율이 다르게 보이도록
      const lit = Math.random();
      g.fillStyle = 'rgba(8,12,22,0.9)';
      g.fillRect(x * cw + cw * 0.14, y * ch + ch * 0.18, cw * 0.72, ch * 0.58);
      if (lit < 0.48) continue;
      const col = palette[(Math.random() * palette.length) | 0];
      g.globalAlpha = 0.45 + Math.random() * 0.55;
      g.fillStyle = col;
      g.fillRect(x * cw + cw * 0.14, y * ch + ch * 0.18, cw * 0.72, ch * 0.58);
      g.globalAlpha = 1;
    }
  }
  // 층 구분선
  g.fillStyle = 'rgba(120,160,220,0.10)';
  for (let y = 0; y < rows; y++) g.fillRect(0, y * ch + ch * 0.82, 256, 2);
  return finish(c, { repeat: [1, 1] });
}

/** 도로 위 방향 화살표 */
export function arrowTexture() {
  const c = canvas(256, 256);
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(62,242,255,0.9)';
  g.lineWidth = 16;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.shadowColor = 'rgba(62,242,255,0.9)';
  g.shadowBlur = 18;
  g.beginPath();
  g.moveTo(128, 216);
  g.lineTo(128, 90);
  g.moveTo(72, 140);
  g.lineTo(128, 80);
  g.lineTo(184, 140);
  g.stroke();
  return finish(c, { repeat: [1, 1] });
}

/** 부드러운 원형 글로우(파티클/스프라이트) */
export function glowTexture() {
  const c = canvas(128, 128);
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.65)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.16)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return finish(c, { repeat: [1, 1] });
}

/** 연기/먼지용 부드러운 얼룩 */
export function smokeTexture() {
  const c = canvas(128, 128);
  const g = c.getContext('2d');
  for (let i = 0; i < 24; i++) {
    const x = 64 + (Math.random() - 0.5) * 40;
    const y = 64 + (Math.random() - 0.5) * 40;
    const r = 18 + Math.random() * 30;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(210,220,240,0.35)');
    grd.addColorStop(1, 'rgba(210,220,240,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  return finish(c, { repeat: [1, 1] });
}

/** 야간 도시 환경맵(반사용 equirectangular) */
export function nightEnvTexture() {
  const c = canvas(1024, 512);
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0, '#05070f');
  grd.addColorStop(0.42, '#0a1230');
  grd.addColorStop(0.55, '#1b1040');
  grd.addColorStop(0.62, '#2a1350');
  grd.addColorStop(0.66, '#0a1024');
  grd.addColorStop(1, '#05070d');
  g.fillStyle = grd;
  g.fillRect(0, 0, 1024, 512);

  // 지평선 네온
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * 1024;
    const y = 300 + Math.random() * 30;
    const r = 30 + Math.random() * 120;
    const col = Math.random() > 0.5 ? '255,62,165' : '62,242,255';
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, `rgba(${col},${0.10 + Math.random() * 0.22})`);
    rg.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = rg;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  // 별
  for (let i = 0; i < 500; i++) {
    g.fillStyle = `rgba(255,255,255,${Math.random() * 0.5})`;
    g.fillRect(Math.random() * 1024, Math.random() * 260, 1.2, 1.2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
