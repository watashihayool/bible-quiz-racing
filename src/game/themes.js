/**
 * game/themes.js — 선택 가능한 맵 테마(분위기) 정의
 *
 * 트랙 모양·차선·길이는 모든 테마에서 동일(5차선 · 갈림길 없음 · 약 4,510m)하고,
 * 하늘·조명·지면·주변 자연물/건축물·도로 색감만 뚜렷하게 달라진다.
 * 20인 동시 접속 성능 예산을 지키기 위해 모든 나무·바위·건물은 InstancedMesh 로 만든다.
 *
 * scene.js(하늘·안개·조명·별), track.js(도로·연석·펜스 색), world.js(지면·주변 오브젝트)가
 * 이 값을 함께 읽는다.
 */

export const THEME_IDS = ['morning-grace', 'desert-oasis', 'starlit-night'];

export const THEMES = {
  // ── 1. 기존 기본 맵 ──────────────────────────────────────────
  'morning-grace': {
    id: 'morning-grace',
    label: '아침 은혜 동산',
    emoji: '🌿',
    tagline: '상쾌한 아침 초원 서킷',
    circuitName: 'MORNING GRACE CIRCUIT',
    subtitle: '아침 성경 동산 서킷 · 3바퀴 · 폭탄 퀴즈를 피해라',
    props: 'meadow',
    sky: { top: 0x3f9fff, mid: 0x98dcff, horizon: 0xfff1c9 },
    sun: {
      color: 0xfff8d6,
      halo: 0xffe49e,
      position: [760, 520, -1100],
      scale: 56,
      haloScale: 460,
      haloOpacity: 0.55,
    },
    fog: { color: 0xdcf3ff, density: 0.00022 },
    exposure: 1.18,
    lights: {
      dir: { color: 0xfff3d4, intensity: 2.25 },
      hemi: { sky: 0xbbe8ff, ground: 0x76d666, intensity: 1.45 },
      fill: { color: 0xbbe4ff, intensity: 0.55 },
      ambient: { color: 0xe4f5ff, intensity: 0.65 },
    },
    cloud: { color: 0xffffff, count: 20, yMin: 115, yMax: 245 },
    stars: null,
    farHills: [0x8ee27a, 0x76d668, 0xa2eb8d],
    ground: 0x7ee068,
    hills: [0x6fd45b, 0x8be874, 0x62c750],
    road: { tint: 0xffffff, shoulder: 0x6dd45a, edge: 0x58ba48 },
    curb: { a: '#48bdf8', b: '#ffffff' },
    rails: { base: 0xffffff, stripe: 0xffc947, post: 0x38bdf8 },
    gimmick: { ramp: 0x38bdf8, gate: 0xfacc15, gateCss: '#fde047', tunnel: 0xa78bfa },
    landmark: { kind: 'wall-gate', accent: 0xffd54f },
    trees: 'round',
    treePalette: [0x4ade80, 0x86efac, 0xf9a8d4, 0x34d399],
    signs: [
      { u: 0.12, side: 1, text: '☀️ 좋은 아침! 말씀과 함께 달려요', sub: 'MORNING GRACE RACING', accent: '#38bdf8' },
      { u: 0.36, side: -1, text: '✝️ 두려워 말라 내가 함께 함이라', sub: '이사야 41:10', accent: '#fbbf24' },
      { u: 0.62, side: 1, text: '🕊️ 지혜의 길을 달리는 중!', sub: '퀴즈 맞히고 부스터 받자', accent: '#4ade80' },
      { u: 0.88, side: -1, text: '🌈 끝까지 완주해요 화이팅!', sub: 'BIBLE QUIZ RACING', accent: '#f472b6' },
    ],
  },

  // ── 2. 황금 사막 오아시스 ─────────────────────────────────────
  'desert-oasis': {
    id: 'desert-oasis',
    label: '황금 사막 오아시스',
    emoji: '🏜️',
    tagline: '노을빛 모래언덕과 오아시스',
    circuitName: 'GOLDEN OASIS CIRCUIT',
    subtitle: '황금빛 사막 서킷 · 3바퀴 · 모래바람을 뚫고 달려라',
    props: 'desert',
    sky: { top: 0x2a79c9, mid: 0xf3c583, horizon: 0xffeec2 },
    sun: {
      color: 0xfff0c4,
      halo: 0xffc46b,
      position: [880, 360, -1040],
      scale: 64,
      haloScale: 540,
      haloOpacity: 0.62,
    },
    fog: { color: 0xf5ddb2, density: 0.0003 },
    exposure: 1.24,
    lights: {
      dir: { color: 0xffe1b0, intensity: 2.5 },
      hemi: { sky: 0xffe8c8, ground: 0xd2a469, intensity: 1.3 },
      fill: { color: 0xffc98a, intensity: 0.5 },
      ambient: { color: 0xfff1d8, intensity: 0.6 },
    },
    cloud: { color: 0xfff4e0, count: 9, yMin: 150, yMax: 260 },
    stars: null,
    farHills: [0xe2b478, 0xd59d5f, 0xeec78e],
    ground: 0xe7c584,
    hills: [0xdcae6b, 0xe9c78c, 0xc9954f],
    road: { tint: 0xffedd0, shoulder: 0xd9ad68, edge: 0xbe8a4b },
    curb: { a: '#d97706', b: '#fff4dd' },
    rails: { base: 0xfff3dc, stripe: 0xd97706, post: 0xb45309 },
    gimmick: { ramp: 0xd97706, gate: 0x0ea5e9, gateCss: '#38bdf8', tunnel: 0xf472b6 },
    landmark: { kind: 'stone-arch', accent: 0xf59e0b },
    trees: 'palm',
    treePalette: [0x2f9e44, 0x37b24d, 0x51cf66],
    signs: [
      { u: 0.11, side: 1, text: '🏜️ 오아시스를 향해 달려요!', sub: 'GOLDEN OASIS RACING', accent: '#f59e0b' },
      { u: 0.34, side: -1, text: '🌴 광야에서도 함께 하시네', sub: '시편 63:1', accent: '#16a34a' },
      { u: 0.6, side: 1, text: '🐫 물을 찾는 사슴처럼', sub: '퀴즈 정답으로 부스터 획득', accent: '#0ea5e9' },
      { u: 0.87, side: -1, text: '🌅 노을이 지기 전에 완주!', sub: 'BIBLE QUIZ RACING', accent: '#f97316' },
    ],
  },

  // ── 3. 별빛 밤하늘 ──────────────────────────────────────────
  'starlit-night': {
    id: 'starlit-night',
    label: '별빛 밤하늘',
    emoji: '🌌',
    tagline: '네온 불빛 아래 별빛 서킷',
    circuitName: 'STARLIT NIGHT CIRCUIT',
    subtitle: '별빛 네온 서킷 · 3바퀴 · 밤하늘 아래 폭탄 퀴즈를 피해라',
    props: 'night',
    sky: { top: 0x040a1c, mid: 0x11204a, horizon: 0x3a2a68 },
    sun: {
      color: 0xe8f0ff,
      halo: 0x9fb8ff,
      position: [-640, 430, -980],
      scale: 42,
      haloScale: 360,
      haloOpacity: 0.5,
    },
    fog: { color: 0x0c1733, density: 0.00026 },
    exposure: 1.06,
    lights: {
      dir: { color: 0xb4caff, intensity: 1.2 },
      hemi: { sky: 0x2b4573, ground: 0x101a2c, intensity: 0.9 },
      fill: { color: 0x7c8bff, intensity: 0.5 },
      ambient: { color: 0x93a6ff, intensity: 0.5 },
    },
    cloud: { color: 0x2a3a63, count: 12, yMin: 140, yMax: 250 },
    stars: { count: 1500, radius: 2100, minY: 20 },
    farHills: [0x1b2a48, 0x233558, 0x152034],
    ground: 0x1b2a3d,
    hills: [0x22344f, 0x1a2b45, 0x2b4162],
    road: { tint: 0xcedcff, shoulder: 0x1f3149, edge: 0x15243a },
    curb: { a: '#22d3ee', b: '#e2e8ff' },
    rails: { base: 0xdfe9ff, stripe: 0x7c3aed, post: 0x22d3ee },
    gimmick: { ramp: 0x22d3ee, gate: 0xa78bfa, gateCss: '#c4b5fd', tunnel: 0xf472b6 },
    landmark: { kind: 'aurora-gate', accent: 0x22d3ee },
    trees: 'pine',
    treePalette: [0x14532d, 0x166534, 0x1f6f43],
    signs: [
      { u: 0.11, side: 1, text: '🌌 별보다 밝게 달려 보자!', sub: 'STARLIT NIGHT RACING', accent: '#38bdf8' },
      { u: 0.35, side: -1, text: '✨ 빛이 어둠 속에 비취되', sub: '요한복음 1:5', accent: '#a78bfa' },
      { u: 0.61, side: 1, text: '🌙 밤에도 함께 계신 주님', sub: '퀴즈 정답으로 부스터 획득', accent: '#22d3ee' },
      { u: 0.88, side: -1, text: '⭐ 마지막 랩까지 질주!', sub: 'BIBLE QUIZ RACING', accent: '#f472b6' },
    ],
  },
};

export const DEFAULT_THEME_ID = 'morning-grace';

export function getTheme(id) {
  return THEMES[id] || THEMES[DEFAULT_THEME_ID];
}

export function isThemeId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(THEMES, id);
}

export function themeList() {
  return THEME_IDS.map((id) => THEMES[id]);
}
