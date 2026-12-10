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
  railOffset: 12.6,
  trackSamples: 1100,

  // ── 차량 물리 ────────────────────────────────────────────
  cruiseSpeed: 44,           // 자동 전진 기본 속도(m/s) ≈ 158km/h
  maxSpeed: 68,              // 부스트 포함 상한 ≈ 245km/h
  acceleration: 9.5,
  brakeDeceleration: 26,
  steerRate: 1.55,           // 초당 최대 회전(rad)
  steerResponse: 10.5,       // 조향 입력 평활도 (부드러운 반응)
  offroadDrag: 1.0,          // 트랙 밖 감속 없음
  wallBounce: 0,

  // ── 퀴즈 ─────────────────────────────────────────────────
  quizFirstDelay: 15,        // 출발 후 첫 퀴즈까지(초) — 15초마다 1회
  quizInterval: 15,          // 이후 간격(초) — 15초에 한 번씩
  quizTimeLimit: 10,         // 제한 시간(초) — 10초 동안 퀴즈 시간
  quizFeedbackTime: 1.4,     // 정답/오답 표시 시간(초)
  quizStopTime: 4,           // 오답 시 정지 시간(초)
  ttsEnabledByDefault: false,

  // ── 아이템 ───────────────────────────────────────────────
  itemSlots: 2,
  boostDuration: 4,
  boostMultiplier: 1.42,
  autoDriveDuration: 5,
  autoDriveMultiplier: 1.3,
  pickupCooldown: 11,        // 같은 아이템 재등장까지(초)
  pickupRadius: 1.95,        // 실제 차체와 상자 크기에 맞춘 판정 반경

  // ── 연속 정답 보너스 ─────────────────────────────────────
  streakTiers: [
    { count: 3, boost: 2 },
    { count: 5, boost: 3 },
    { count: 10, boost: 5 },
  ],

  // ── 렌더링 ───────────────────────────────────────────────
  shadowMapSize: 2048,
  bloomStrength: 0.14,
  bloomRadius: 0.35,
  bloomThreshold: 0.94,
  fogDensity: 0.00022,
  maxPixelRatio: 1.75,
};

export const PALETTE = {
  cyan: 0x38bdf8,
  magenta: 0xff6b9d,
  violet: 0x9b8cff,
  lime: 0x8be855,
  amber: 0xffc845,
  danger: 0xff5470,
  asphalt: 0x647084,
  night: 0x9be0ff,
  gold: 0xffd54f,
  grass: 0x7be064,
};
