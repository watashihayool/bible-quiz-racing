/**
 * config/gameConfig.js — 게임 전역 튜닝 값
 * 물리·트랙·퀴즈·아이템·렌더링 수치를 한곳에 모아 조정하기 쉽게 한다.
 */

export const CONFIG = {
  // ── 경기 규칙 ─────────────────────────────────────────────
  laps: 3,
  totalRacers: 1,            // AI 없음 — 실제 참가자 수에 따라 동적으로 계산된다
  maxRacers: 20,             // 멀티플레이 최대 인원

  // ── 트랙 ─────────────────────────────────────────────────
  roadWidth: 27.5,           // 도로 폭(m) — 5차선 (차선당 5.5m)
  lanes: 5,                  // 차선 점선 구분 수
  curbWidth: 1.8,
  railOffset: 15.55,         // roadWidth/2 + curbWidth
  splitExtraMax: 8.1,        // 갈림길에서 도로가 바깥으로 넓어지는 최대 폭
  islandHalfMax: 4.75,       // 갈림길 중앙 화단 분리대 최대 반폭
  gridCols: 5,               // 시작 그리드 가로 정렬(5열 × 4줄 = 20대)
  gridGap: 5.5,              // 시작 그리드 좌우 간격(m) — 5차선 레인 중앙
  gridRow: 0.004,            // 시작 그리드 줄 간격(진행도) — 약 14m
  trackSamples: 1250,          // 4,500m 트랙 기준 샘플 간격 약 3.6m

  // ── 차량 물리 ────────────────────────────────────────────
  cruiseSpeed: 44,           // 자동 전진 기본 속도(m/s) ≈ 158km/h
  maxSpeed: 68,              // 부스트 포함 상한 ≈ 245km/h
  acceleration: 9.5,
  brakeDeceleration: 26,
  steerRate: 1.55,           // 초당 최대 회전(rad)
  steerResponse: 10.5,       // 조향 입력 평활도 (부드러운 반응)
  offroadDrag: 1.0,          // 트랙 밖 감속 없음
  wallBounce: 0,

  // ── 맵 기믹 · 고저차 (2026-12-16 맵 재미 업그레이드) ──────────
  jumpGravity: 26,           // 공중 중력(m/s²)
  jumpVelocity: 13.6,        // 점프대 수직 발사 속도 → 체공 약 1.05초 · 최고 높이 약 3.6m
  jumpCooldown: 0.8,         // 착지 후 다시 점프대를 탈 수 있을 때까지(초)
  jumpLandBoost: 1.5,        // 착지 보너스 부스트 시간(초)
  jumpLandBoostMultiplier: 1.14,
  airSteerFactor: 0.55,      // 공중에서의 조향 배율
  slopeSpeedFactor: 1.18,    // 내리막 가속 / 오르막 감속 강도(경사 1 → 18%)
  gateBoostDuration: 2.2,    // 부스트 게이트 통과 보상(초)
  gateBoostMultiplier: 1.3,
  rampTriggerLength: 13,     // 점프대 판정 구간 길이(m)
  gateTriggerLength: 7,      // 부스트 게이트 판정 구간 길이(m)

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

  // ── 바나나 아이템 (2026-12-23 추가) ─────────────────────────
  bananaOffset: 3.5,            // 내 카트 바로 뒤(진행 반대 방향) 설치 거리(m)
  bananaHitRadius: 2.4,         // 밟음 판정 반경(m)
  bananaArmDelay: 1.5,          // 설치 직후 본인에게 안 맞는 안전 시간(초)
  bananaLifetime: 45,           // 멀티플레이 바나나 유지 시간(초)
  bananaLifetimeSolo: 120,      // 싱글 연습 — 한 바퀴(약 100초) 돌아와 밟아 볼 수 있게
  bananaMaxCount: 12,           // 방당 최대 개수(FIFO 로 가장 오래된 것 정리)
  bananaSpinDuration: 1.35,     // 스핀 아웃(빙글빙글) 지속 시간(초)
  bananaSpinTurns: 2,           // 스핀 아웃 회전 수
  bananaHitSpeedFactor: 0.42,   // 밟은 순간 속도 배율
  bananaSpinMinSpeedRatio: 0.34, // 스핀 중 속도(순항 속도 대비) — 순간 감속 후 서서히 회복

  // ── 연속 정답 보너스 ─────────────────────────────────────
  streakTiers: [
    { count: 3, boost: 2 },
    { count: 5, boost: 3 },
    { count: 10, boost: 5 },
  ],

  // ── 렌더링 ───────────────────────────────────────────────
  shadowMapSize: 1024,       // 그림자 해상도(모바일 부담 고려)
  bloomStrength: 0.14,
  bloomRadius: 0.35,
  bloomThreshold: 0.94,
  fogDensity: 0.00022,
  maxPixelRatio: 1.5,        // 기기 픽셀비 3배 폰에서도 1.5배까지만 렌더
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
