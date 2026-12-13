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

let _toonGrad = null;
/** 귀여운 카툰 셀 셰이딩용 밝은 3단 그라데이션 맵 */
export function toonGradient() {
  if (_toonGrad) return _toonGrad;
  const data = new Uint8Array([190, 228, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  _toonGrad = tex;
  return tex;
}

/** 카툰 트랙 도로: 밝고 산뜻한 라이트 슬레이트 (테마별 base 색으로 틴트) */
const _asphaltCache = new Map();
export function asphaltTexture(base = '#738299') {
  const key = String(base);
  if (_asphaltCache.has(key)) return _asphaltCache.get(key);
  const c = canvas(512, 512);
  const g = c.getContext('2d');
  g.fillStyle = key;
  g.fillRect(0, 0, 512, 512);

  // 부드러운 카툰 점박이 질감만 살짝
  for (let i = 0; i < 1600; i++) {
    const light = Math.random() > 0.5;
    g.fillStyle = light ? 'rgba(255,255,255,0.055)' : 'rgba(50,65,90,0.04)';
    const s = 2 + Math.random() * 2.5;
    g.fillRect(Math.random() * 512, Math.random() * 512, s, s);
  }
  const tex = finish(c, { repeat: [1, 90] });
  _asphaltCache.set(key, tex);
  return tex;
}

/** 연석: 테마별 두 색 블록 (길이 방향 반복) */
const _curbCache = new Map();
export function curbTexture(a = '#48bdf8', b = '#ffffff') {
  const key = `${a}|${b}`;
  if (_curbCache.has(key)) return _curbCache.get(key);
  const c = canvas(64, 64);
  const g = c.getContext('2d');
  g.fillStyle = b;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = a;
  g.fillRect(0, 0, 32, 64);
  const tex = finish(c, { repeat: [1, 220] });
  _curbCache.set(key, tex);
  return tex;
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
  grd.addColorStop(0, '#38bdf8');
  grd.addColorStop(0.5, '#60a5fa');
  grd.addColorStop(1, '#fbbf24');
  g.fillStyle = grd;
  g.fillRect(0, 0, 1024, 160);

  // 따뜻한 크림색 테두리
  g.strokeStyle = '#fffbeb';
  g.lineWidth = 8;
  g.strokeRect(10, 10, 1004, 140);

  // 양옆 금빛 십자가 아이콘
  for (const cx of [100, 924]) {
    g.fillStyle = '#fffbeb';
    g.fillRect(cx - 8, 34, 16, 92);
    g.fillRect(cx - 28, 56, 56, 16);
  }

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 58px "Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
  g.fillStyle = '#1e293b';
  g.fillText('☀️ 성경 퀴즈 레이싱', 512, 68);
  g.fillStyle = '#ffffff';
  g.fillText('☀️ 성경 퀴즈 레이싱', 512, 64);

  g.font = '700 22px "Pretendard", "Malgun Gothic", sans-serif';
  g.fillStyle = '#fef3c7';
  g.fillText('BIBLE QUIZ RACING  ·  MORNING GRACE CIRCUIT', 512, 118);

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
  g.strokeStyle = 'rgba(255, 243, 176, 0.92)';
  g.lineWidth = 20;
  g.lineCap = 'round';
  g.lineJoin = 'round';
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

/** 상쾌한 아침 하늘 환경맵(반사용 equirectangular) */
export function morningEnvTexture() {
  const c = canvas(1024, 512);
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0, '#4da8ff');
  grd.addColorStop(0.42, '#9ee0ff');
  grd.addColorStop(0.56, '#fff4d2');
  grd.addColorStop(0.64, '#8ce076');
  grd.addColorStop(1, '#58b84c');
  g.fillStyle = grd;
  g.fillRect(0, 0, 1024, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export const nightEnvTexture = morningEnvTexture;
