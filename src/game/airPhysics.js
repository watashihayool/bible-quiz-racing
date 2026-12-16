/**
 * game/airPhysics.js — 점프대 공중 물리 · 경사 속도 · 기믹 판정 (순수 함수)
 *
 * 차량·게임 루프에서 쓰는 계산을 three.js 없이 순수 숫자 함수로 분리해 두어
 * 단위 테스트(work/racing-tests/gimmicks.test.js)로 그대로 검증할 수 있게 한다.
 */

/** 점프대 수직 속도로 예상 체공 시간(초) — 2·v/g */
export function airTimeFor(velocity, gravity) {
  if (!(velocity > 0) || !(gravity > 0)) return 0;
  return (2 * velocity) / gravity;
}

/** 점프대 수직 속도로 예상 최고 높이(m) — v²/2g */
export function airHeightFor(velocity, gravity) {
  if (!(velocity > 0) || !(gravity > 0)) return 0;
  return (velocity * velocity) / (2 * gravity);
}

/**
 * 공중 상태 한 스텝 적분 (반암시적 오일러).
 * state: { airY, airVy, airborne } 를 그 자리에서 갱신하고 결과를 돌려준다.
 * @returns {{landed:boolean, airY:number, airVy:number, airborne:boolean}}
 */
export function stepAirborne(state, dt, gravity) {
  const step = Math.max(0, Math.min(dt || 0, 0.1));
  state.airVy -= gravity * step;
  state.airY += state.airVy * step;
  let landed = false;
  if (state.airY <= 0) {
    state.airY = 0;
    state.airVy = 0;
    state.airborne = false;
    landed = true;
  }
  return { landed, airY: state.airY, airVy: state.airVy, airborne: state.airborne };
}

/**
 * 경사(오르막 +, 내리막 -)에 따른 목표 속도 배율.
 * 내리막에서는 조금 빨라지고 오르막에서는 조금 느려져 고저차가 몸으로 느껴진다.
 */
export function slopeSpeedFactor(slope, strength = 1.15, min = 0.86, max = 1.16) {
  const s = Number.isFinite(slope) ? slope : 0;
  const raw = 1 - s * strength;
  return Math.min(max, Math.max(min, raw));
}

/**
 * 진행도가 기믹 구간 안에 있는지. 트랙이 한 바퀴 도는 것을 고려해 0/1 경계를 넘어도 판정한다.
 * @param {number} progress 현재 진행도 0..1
 * @param {number} target 기믹 위치 진행도 0..1
 * @param {number} lengthMeters 판정 구간 길이(m)
 * @param {number} trackLength 트랙 전체 길이(m)
 */
export function insideProgressWindow(progress, target, lengthMeters, trackLength) {
  if (!(trackLength > 0)) return false;
  const half = Math.max(0, lengthMeters) / 2 / trackLength;
  let d = ((progress - target) % 1 + 1) % 1; // 0..1
  if (d > 0.5) d -= 1; // -0.5..0.5
  return Math.abs(d) <= half;
}

/** 좌우 오프셋이 기믹 폭 안에 있는지 */
export function insideLateralWindow(lateral, target, halfWidth) {
  return Math.abs((lateral || 0) - (target || 0)) <= Math.max(0, halfWidth);
}
