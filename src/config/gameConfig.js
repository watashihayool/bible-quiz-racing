/**
 * config/gameConfig.js — 게임 전역 튜닝 값
 * 물리·트랙·퀴즈·아이템·렌더링 수치를 한곳에 모아 조정하기 쉽게 한다.
 */

export const CONFIG = {
  // ── 경기 규칙 ─────────────────────────────────────────────
  laps: 3,
  totalRacers: 4,            // 플레이어 1 + 연습 AI 3 (멀티플레이 전 임시)
  maxRacersFuture: 20,       // 다음 단계 목표

  // ── 트랙 ─────────────────────────────────────────────────
  roadWidth: 22,             // 도로 폭(m)
  curbWidth: 1.6,
  railOffset: 15.2,          // 가드레일까지 거리
  trackSamples: 920,

  // ── 차량 물리 ────────────────────────────────────────────
  cruiseSpeed: 44,           // 자동 전진 기본 속도(m/s) ≈ 158km/h
  maxSpeed: 68,              // 부스트 포함 상한 ≈ 245km/h
  acceleration: 9.5,
  brakeDeceleration: 26,
  steerRate: 1.55,           // 초당 최대 회전(rad)
  steerResponse: 7.5,        // 조향 입력 평활도
  offroadDrag: 0.62,         // 트랙 이탈 시 속도 감쇠
  wallBounce: 0.45,

  // ── 퀴즈 ─────────────────────────────────────────────────
  quizFirstDelay: 13,        // 출발 후 첫 퀴즈까지(초)
  quizInterval: 25,          // 이후 간격(초)
  quizTimeLimit: 10,         // 제한 시간(초)
  quizFeedbackTime: 1.6,     // 정답/오답 표시 시간(초)
  quizStopTime: 4,           // 오답 시 정지 시간(초)
  ttsEnabledByDefault: true,

  // ── 아이템 ───────────────────────────────────────────────
  itemSlots: 2,
  boostDuration: 4,
  boostMultiplier: 1.42,
  autoDriveDuration: 5,
  autoDriveMultiplier: 1.3,
  pickupCooldown: 9,         // 같은 아이템 재등장까지(초)
  pickupRadius: 4.2,

  // ── 연속 정답 보너스 ─────────────────────────────────────
  streakTiers: [
    { count: 3, boost: 2 },
    { count: 5, boost: 3 },
    { count: 10, boost: 5 },
  ],

  // ── 렌더링 ───────────────────────────────────────────────
  shadowMapSize: 2048,
  bloomStrength: 0.58,
  bloomRadius: 0.55,
  bloomThreshold: 0.86,
  fogDensity: 0.0019,
  maxPixelRatio: 1.75,
};

export const PALETTE = {
  cyan: 0x3ef2ff,
  magenta: 0xff3ea5,
  violet: 0x8f7bff,
  lime: 0xb6ff5c,
  amber: 0xffb44d,
  danger: 0xff4d6d,
  asphalt: 0x24272f,
  night: 0x070b18,
};
