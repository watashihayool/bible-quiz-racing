/**
 * game/bananas.js — 바나나 껍질 아이템 순수 로직 (Three.js/DOM/Firebase 의존 없음)
 *
 * · 설치 위치: 내 카트 진행도에서 진행 반대 방향으로 offset(m) 뒤, 같은 좌우 위치
 * · 피격: 설치한 본인은 armDelay(1.5초) 동안 안전, 그 뒤엔 본인도 밟을 수 있다
 * · 유지: 일정 시간(멀티 45초 · 싱글 120초) 뒤 소멸, 방당 최대 12개 FIFO 정리
 * · 스핀 아웃 각도 계산도 여기서 순수 함수로 제공해 단위 테스트한다
 */
import { CONFIG } from '../config/gameConfig.js';

/** 0 이상 1 미만으로 정규화 */
export function normalizeProgress(p) {
  const v = Number(p);
  if (!Number.isFinite(v)) return 0;
  return ((v % 1) + 1) % 1;
}

/**
 * 바나나 설치 지점 계산 — 내 카트 바로 뒤(진행 반대 방향 offset m) 같은 좌우 위치.
 * 트랙 한 바퀴 경계(0 부근)를 넘어가도 안전하게 감싼다.
 */
export function computeBananaSpot({ progress = 0, lateral = 0, trackLength = 0, offset = CONFIG.bananaOffset } = {}) {
  const len = Number(trackLength);
  const off = Number.isFinite(Number(offset)) ? Number(offset) : CONFIG.bananaOffset;
  const base = normalizeProgress(progress);
  const u = Number.isFinite(len) && len > 0 ? normalizeProgress(base - off / len) : base;
  const rawLat = Number.isFinite(Number(lateral)) ? Number(lateral) : 0;
  const guideLimit = (Number(CONFIG.roadWidth) || 27.5) / 2 - 1.9;
  const lat = Math.max(-guideLimit, Math.min(guideLimit, rawLat));
  return { u, lat };
}

/** 멀티플레이 이벤트/로컬 구분용 짧은 고유 id */
export function makeBananaId(uid = 'me', seq = 1, now = Date.now()) {
  const who = String(uid || 'me').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || 'me';
  const n = Math.max(0, Math.floor(Number(seq) || 0));
  return `b-${who}-${n}-${Math.floor(Number(now) || 0).toString(36)}`.slice(0, 48);
}

/** 설치 후 본인 안전 시간이 지났는가 */
export function bananaArmed(banana, now = Date.now()) {
  if (!banana) return false;
  return now >= Number(banana.armAt || 0);
}

/** 유지 시간이 끝났는가 */
export function bananaExpired(banana, now = Date.now()) {
  if (!banana) return true;
  return now >= Number(banana.expiresAt || 0);
}

/**
 * 이 차가 바나나를 밟는지 판정.
 * car: { x, y, z, airborne, airY }
 */
export function bananaCanHit(banana, car, carId = '', now = Date.now(), radius = CONFIG.bananaHitRadius) {
  if (!banana || !car) return false;
  if (!bananaArmed(banana, now) && String(carId) === String(banana.ownerUid || '')) return false;
  // 점프대로 공중에 높이 떠서 넘어가면 밟지 않는다
  if (car.airborne && Number(car.airY || 0) > 1.0) return false;
  const dx = Number(car.x) - Number(banana.x);
  const dz = Number(car.z) - Number(banana.z);
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return false;
  const dy = Math.abs(Number(car.y ?? banana.y) - Number(banana.y));
  if (Number.isFinite(dy) && dy > 2.2) return false; // 다른 높이(교각 위/아래)의 바나나는 무시
  const r = Number.isFinite(Number(radius)) ? Number(radius) : CONFIG.bananaHitRadius;
  return dx * dx + dz * dz <= r * r;
}

/** 스핀 아웃 회전 각도(rad) — 0에서 시작해 여러 바퀴 돌며 끝나면 2π 배수로 정렬된다 */
export function bananaSpinAngle({ spinTimer = 0, spinDuration = 0, spinDir = 1, turns = CONFIG.bananaSpinTurns } = {}) {
  if (!(spinDuration > 0) || !(spinTimer > 0)) return 0;
  const t = Math.max(0, Math.min(1, 1 - spinTimer / spinDuration));
  const ease = 1 - Math.pow(1 - t, 2.2);
  const dir = spinDir >= 0 ? 1 : -1;
  const n = Number.isFinite(Number(turns)) ? Number(turns) : CONFIG.bananaSpinTurns;
  return dir * Math.PI * 2 * n * ease;
}

/** 바나나 껍질 목록 관리 — 최대 개수 FIFO · 만료 · 피격 판정 */
export class BananaStore {
  constructor({ maxCount = CONFIG.bananaMaxCount } = {}) {
    this.maxCount = Math.max(1, Math.floor(Number(maxCount) || CONFIG.bananaMaxCount));
    this.map = new Map();
  }

  get size() {
    return this.map.size;
  }

  has(bid) {
    return this.map.has(bid);
  }

  get(bid) {
    return this.map.get(bid) || null;
  }

  values() {
    return this.map.values();
  }

  clear() {
    this.map.clear();
  }

  /** 추가 — 넘치면 가장 오래된(FIFO) 것부터 제거하고 그 bid 목록을 돌려준다 */
  add(banana) {
    const evicted = [];
    if (!banana || !banana.bid) return evicted;
    if (this.map.has(banana.bid)) return evicted;
    while (this.map.size >= this.maxCount) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
      evicted.push(oldest);
    }
    this.map.set(banana.bid, banana);
    return evicted;
  }

  remove(bid) {
    const b = this.map.get(bid);
    if (!b) return null;
    this.map.delete(bid);
    return b;
  }

  /** 만료된 바나나를 제거하고 그 목록을 돌려준다 */
  expire(now = Date.now()) {
    const out = [];
    for (const [bid, b] of this.map) {
      if (bananaExpired(b, now)) {
        this.map.delete(bid);
        out.push(b);
      }
    }
    return out;
  }

  /** 이 차가 밟은 첫 번째 바나나 */
  findHit(car, carId = '', now = Date.now(), radius = CONFIG.bananaHitRadius) {
    for (const b of this.map.values()) {
      if (bananaCanHit(b, car, carId, now, radius)) return b;
    }
    return null;
  }
}
