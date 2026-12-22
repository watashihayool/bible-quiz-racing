/**
 * game/quizSets.js — 운영자가 만든 커스텀 퀴즈 세트와 "출제 문제 풀"
 *
 * · 기본 성경 퀴즈(내장 QUESTIONS) + 운영자가 저장한 세트를 하나의 문제 풀로 합친다.
 * · 각 문항에는 전역 고유 키가 붙는다: `base:3`, `setId:2` → 멀티플레이에서 방장이
 *   키만 발행해도 모든 참가자가 같은 문항을 찾아 같은 정답 인덱스를 계산할 수 있다.
 * · 풀에서 중복 없이 섞어 내보내는 QuizDeck 은 문항을 모두 소진하면 다시 섞는다.
 *
 * Three.js/DOM/Firebase 에 의존하지 않는 순수 로직(단위 테스트 대상).
 */
import { QUESTIONS } from '../data/quizzes.js';

export const BASE_SET_ID = '__base__';
export const BASE_SET_NAME = '기본 성경 퀴즈';
export const MAX_SETS = 30;
export const MAX_QUESTIONS_PER_SET = 60;
export const MAX_SET_NAME = 40;

/** 문항 하나를 저장 가능한 형태로 정리한다. 형식이 틀리면 null. */
export function normalizeQuestion(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const q = String(raw.q ?? '').trim().slice(0, 180);
  if (!q) return null;

  let choices = Array.isArray(raw.choices) ? raw.choices : [];
  choices = choices.map((c) => String(c ?? '').trim().slice(0, 90));
  // 4지선다: 빈 보기는 뒤에서 잘라내되 최소 2개는 있어야 한다
  while (choices.length > 4) choices.pop();
  while (choices.length < 4) choices.push('');
  if (choices.filter(Boolean).length < 2) return null;

  let answer = Number(raw.answer);
  if (!Number.isInteger(answer)) answer = 0;
  if (answer < 0 || answer > 3) answer = 0;
  // 정답으로 지정한 보기가 비어 있으면 첫 번째 채워진 보기로 보정
  if (!choices[answer]) {
    const firstFilled = choices.findIndex(Boolean);
    if (firstFilled < 0) return null;
    answer = firstFilled;
  }

  return {
    q,
    choices,
    answer,
    explanation: String(raw.explanation ?? '').trim().slice(0, 240),
  };
}

/** 저장된 세트 하나를 정규화한다. 문항이 하나도 없으면 null. */
export function normalizeSet(id, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name ?? '').trim().slice(0, MAX_SET_NAME);
  if (!name) return null;
  const rawQuestions = raw.questions;
  const list = Array.isArray(rawQuestions)
    ? rawQuestions
    : rawQuestions && typeof rawQuestions === 'object'
      ? Object.keys(rawQuestions).sort().map((k) => rawQuestions[k])
      : [];
  const questions = list.map(normalizeQuestion).filter(Boolean).slice(0, MAX_QUESTIONS_PER_SET);
  if (!questions.length) return null;
  return {
    id: String(id),
    name,
    questions,
    updatedAt: Number(raw.updatedAt) || 0,
    ownerUid: String(raw.ownerUid || ''),
  };
}

/** DB에서 읽은 quizSets 객체 → 정규화된 세트 배열(이름/수정시각 순) */
export function normalizeSets(rawObj) {
  if (!rawObj || typeof rawObj !== 'object') return [];
  return Object.keys(rawObj)
    .map((id) => normalizeSet(id, rawObj[id]))
    .filter(Boolean)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.name.localeCompare(b.name))
    .slice(0, MAX_SETS);
}

/**
 * 선택한 세트(들)로 출제 문제 풀을 만든다.
 * @param {object} opts
 * @param {boolean} opts.includeBase - 기본 성경 퀴즈 포함 여부
 * @param {Array} opts.sets - normalizeSet 결과 배열
 * @param {string[]|null} opts.setIds - 선택한 세트 id 배열.
 *   `null`/`undefined` = 아직 선택하지 않음(가진 세트 전부), `[]` = 커스텀 세트 없음.
 */
export function buildQuestionPool({ includeBase = true, sets = [], setIds = null, baseQuestions = QUESTIONS } = {}) {
  const pool = [];
  const seen = new Set();
  const push = (item) => {
    const dedupe = item.q.replace(/\s+/g, ' ').trim().toLowerCase();
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    pool.push(item);
  };

  if (includeBase) {
    baseQuestions.forEach((q, i) => {
      const n = normalizeQuestion(q);
      if (!n) return;
      push({ ...n, key: `base:${i}`, sourceName: BASE_SET_NAME, setId: BASE_SET_ID });
    });
  }

  // 선택이 비어 있는 배열이면 "커스텀 세트 없음", 값이 없으면(null) 가진 세트 전부
  const order = Array.isArray(setIds)
    ? setIds
    : sets.map((s) => s.id);
  const byId = new Map(sets.map((s) => [s.id, s]));
  for (const id of order) {
    const set = byId.get(id);
    if (!set) continue; // 삭제되었거나 접근 불가한 세트는 건너뛴다
    set.questions.forEach((q, i) => {
      const n = normalizeQuestion(q);
      if (!n) return;
      push({ ...n, key: `${set.id}:${i}`, sourceName: set.name, setId: set.id });
    });
  }

  // 기본 세트만 선택된 경우 등 풀이 비어 있으면 기본 문제로라도 채운다
  if (!pool.length) {
    baseQuestions.forEach((q, i) => {
      const n = normalizeQuestion(q);
      if (n) pool.push({ ...n, key: `base:${i}`, sourceName: BASE_SET_NAME, setId: BASE_SET_ID });
    });
  }
  return pool;
}

/** 풀을 맵으로 (라운드 key 조회용) */
export function poolByKey(pool) {
  const map = new Map();
  for (const item of pool || []) {
    if (item && typeof item.key === 'string') map.set(item.key, item);
  }
  return map;
}

/**
 * 중복 없이 섞어 내보내는 출제 덱.
 * 모든 문항을 소진하면 다시 섞고, 새 주기 첫 문제가 직전 문제와 같으면 한 칸 바꾼다.
 */
export class QuizDeck {
  constructor(pool = [], { seed = 1 } = {}) {
    this.pool = Array.isArray(pool) ? pool.slice() : [];
    this.seed = Number(seed) || 1;
    this.cycle = 0;
    this.order = [];
    this.cursor = 0;
    this.lastKey = null;
    this._reshuffle();
  }

  get size() {
    return this.pool.length;
  }

  setPool(pool) {
    this.pool = Array.isArray(pool) ? pool.slice() : [];
    this.cycle = 0;
    this.cursor = 0;
    this.lastKey = null;
    this._reshuffle();
  }

  _rand() {
    // cycle·seed 로 재현 가능한 난수 (테스트/디버깅 편의)
    let a = (this.seed + this.cycle * 2654435761) >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  _reshuffle() {
    const n = this.pool.length;
    const rand = this._rand();
    this.order = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
    }
    this.cursor = 0;
  }

  /** 다음 문항 (풀이 비면 null) */
  next() {
    if (!this.pool.length) return null;
    if (this.cursor >= this.order.length) {
      this.cycle += 1;
      this._reshuffle();
      // 새 주기 첫 문제가 직전과 같으면 자리를 바꿔 연속 출제를 피한다
      if (this.order.length > 1) {
        const firstKey = this.pool[this.order[0]]?.key;
        if (firstKey && firstKey === this.lastKey) {
          [this.order[0], this.order[1]] = [this.order[1], this.order[0]];
        }
      }
    }
    const item = this.pool[this.order[this.cursor++]];
    this.lastKey = item?.key || null;
    return item || null;
  }

  /** 이번 주기에서 아직 내보내지 않은 문항 수 */
  get remaining() {
    return Math.max(0, this.order.length - this.cursor);
  }
}

/**
 * 문항을 한 번에 붙여넣기로 추가할 때 쓰는 느슨한 파서.
 * 형식: `질문 | 보기1 | 보기2 | 보기3 | 보기4 | 정답(1~4) | 해설(선택)`
 * 줄바꿈으로 문항을 구분하고, 빈 줄/`#` 로 시작하는 줄은 무시한다.
 */
export function parseBulkQuestions(text) {
  const out = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const raw = line.trim();
    if (!raw || raw.startsWith('#')) continue;
    const parts = raw.split('|').map((p) => p.trim());
    if (parts.length < 6) continue;
    const [q, c1, c2, c3, c4, ans, exp = ''] = parts;
    const answer = Number(ans) - 1;
    const item = normalizeQuestion({ q, choices: [c1, c2, c3, c4], answer, explanation: exp });
    if (item) out.push(item);
  }
  return out;
}

/** 저장 전 최종 검증 — 저장 가능한 형태로 정리하거나 오류 메시지를 돌려준다 */
export function validateSetForSave({ name, questions }) {
  const cleanName = String(name ?? '').trim().slice(0, MAX_SET_NAME);
  if (!cleanName) return { ok: false, message: '세트 이름을 입력해 주세요.' };
  const list = Array.isArray(questions) ? questions : [];
  if (!list.length) return { ok: false, message: '문항을 1개 이상 추가해 주세요.' };
  if (list.length > MAX_QUESTIONS_PER_SET) {
    return { ok: false, message: `문항은 ${MAX_QUESTIONS_PER_SET}개까지 저장할 수 있습니다.` };
  }
  const cleaned = [];
  for (let i = 0; i < list.length; i++) {
    const q = normalizeQuestion(list[i]);
    if (!q) return { ok: false, message: `${i + 1}번째 문항이 올바르지 않습니다(질문과 보기 2개 이상 필요).` };
    cleaned.push(q);
  }
  return { ok: true, name: cleanName, questions: cleaned };
}

/**
 * 세트 선택 객체를 표준 형태({ includeBase, setIds })로 바꾼다.
 * UI(renderQuizPicker)는 { includeBase, setIds } 를 쓰고, Firebase meta 는
 * { includeBaseQuiz, quizSetIds } 라는 이름을 쓴다 — 둘 다 받아 하나로 맞춰
 * lobby → room.setQuizSets 사이의 이름 불일치로 선택이 지워지는 문제를 막는다.
 */
export function normalizeSelection(sel = {}) {
  const src = sel && typeof sel === 'object' ? sel : {};
  const idsSource = Array.isArray(src.setIds)
    ? src.setIds
    : Array.isArray(src.quizSetIds)
      ? src.quizSetIds
      : [];
  const setIds = [];
  for (const raw of idsSource) {
    const id = String(raw ?? '').trim();
    if (id && !setIds.includes(id)) setIds.push(id);
  }
  const includeBaseRaw = src.includeBase !== undefined ? src.includeBase : src.includeBaseQuiz;
  return {
    includeBase: includeBaseRaw !== false,
    setIds: setIds.slice(0, MAX_SETS),
  };
}

/** 세트 선택 라벨 (UI·HUD 공용) */
export function describeSelection({ includeBase = true, sets = [], setIds = null } = {}) {
  const chosen = Array.isArray(setIds)
    ? setIds.map((id) => sets.find((s) => s.id === id)).filter(Boolean)
    : sets;
  const names = [];
  if (includeBase) names.push(BASE_SET_NAME);
  for (const s of chosen) names.push(s.name);
  if (!names.length) return BASE_SET_NAME;
  if (names.length <= 2) return names.join(' + ');
  return `${names[0]} 외 ${names.length - 1}개`;
}
