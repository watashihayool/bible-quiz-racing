/**
 * game/quizSync.js — 멀티플레이 공용(서버 동기화) 폭탄 퀴즈
 *
 * 방장(운영자)이 일정한 시각 격자(기본 15초)에 맞춰 Firebase Realtime Database의
 * `rooms/{code}/meta/quiz` 에 "문제 번호 + 선택지 순서 + 시작/종료 시각"을 발행하면,
 * 모든 참가자는 서버 시각(/.info/serverTimeOffset 로 보정)을 기준으로
 * 같은 순간에 같은 문제를 보고, 같은 순간에 제한시간이 끝난다.
 *
 * · 정답 판정은 각자 클라이언트에서 문제 은행으로 계산한다(무료 Spark 요금제에는
 *   Cloud Functions 가 없어 서버 판정이 불가능하다 — 정답 인덱스는 어떤 경로로도
 *   서버에 기록하지 않으므로 DB 스냅샷만으로는 노출되지 않는다).
 * · 재접속/오프라인으로 놓친 라운드는 페널티 없이 넘어간다(늦게 도착한 EXPIRED 라운드).
 * · 싱글 연습 주행은 기존 로컬 QuizManager 를 그대로 쓴다.
 *
 * 이 파일은 Three.js/DOM/Firebase 에 의존하지 않는 순수 로직이라
 * work/racing-tests/quizsync.test.js 에서 그대로 단위 테스트한다.
 */
import { QUESTIONS } from '../data/quizzes.js';

export const ROUND_PHASE = {
  IDLE: 'idle', // 표시할 라운드 없음
  PREP: 'prep', // 라운드는 왔지만 시작 시각 전(시계 오차 보정 구간)
  ACTIVE: 'active', // 문제 표시 + 응답 제한시간
  RESOLVED: 'resolved', // 정답/오답 표시 직후(피드백)
  EXPIRED: 'expired', // 이미 끝난 라운드(재접속/지연) — 페널티 없음
};

export const DEFAULT_TIMING = {
  firstDelayMs: 15000, // 레이스 시작 후 첫 문제까지
  intervalMs: 15000, // 문제 발행 간격
  limitMs: 10000, // 응답 제한시간
  feedbackMs: 1400, // 정답 표시 시간
};

export function mergeTiming(timing = {}) {
  const out = { ...DEFAULT_TIMING };
  for (const key of Object.keys(DEFAULT_TIMING)) {
    const v = Number(timing[key]);
    if (Number.isFinite(v) && v >= 0) out[key] = v;
  }
  return out;
}

/** 결정적(재현 가능) 난수 — 같은 seed 면 같은 선택지 순서가 나온다 */
export function mulberry32(seed) {
  let a = Number(seed) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 0..n-1 를 섞은 배열. seed 가 같으면 항상 같은 배열(모든 클라이언트 동일 순서). */
export function shuffledOrder(n, seed) {
  const count = Math.max(0, Math.floor(Number(n) || 0));
  const arr = Array.from({ length: count }, (_, i) => i);
  const rand = mulberry32(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 서버에서 내려온(또는 발행할) 라운드 객체를 검증·정규화한다.
 * 형식이 깨졌으면 null 을 돌려주어 호출부가 기존 상태를 유지하게 한다.
 */
export function normalizeRound(raw, { lookup = null } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const startedAt = Number(raw.startedAt);
  const endsAt = Number(raw.endsAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(endsAt)) return null;
  const durationMs = Math.round(endsAt - startedAt);
  if (durationMs <= 0 || durationMs > 120000) return null;

  const problemId = Number.isFinite(Number(raw.problemId)) ? Math.floor(Number(raw.problemId)) : -1;
  const key = typeof raw.key === 'string' && raw.key ? raw.key : `base:${problemId}`;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : `q${Math.round(startedAt)}`;

  // 문제 원본: (1) 이 클라이언트가 가진 문제 풀(키) → (2) 기본 문제 은행(키가 base:일 때만)
  // 커스텀 세트 키(setId:i)를 못 찾았는데 기본 문제은행의 같은 번호를 대신 보여 주면
  // 참가자마다 다른 문제가 뜨고 정답도 엉뚱해지므로, base 키일 때만 번호로 찾는다.
  let source = null;
  try {
    source = typeof lookup === 'function' ? lookup(key) : lookup?.get?.(key) ?? null;
  } catch {
    source = null;
  }
  if (!source && key.startsWith('base:') && problemId >= 0) source = QUESTIONS[problemId] || null;

  // 방장이 발행한 문제 스냅샷(질문·보기·정답 인덱스·해설) — 참가자가 /quizSets 를 못 읽어도
  // 방장이 고른 문제와 100% 같은 내용·정답으로 채점하기 위해 최우선으로 사용한다.
  const rawChoices = Array.isArray(raw.choices)
    ? raw.choices.slice(0, 6).map((c) => String(c ?? '').slice(0, 90))
    : [];
  const rawAnswerNum = Number(raw.answer);
  const rawAnswer = Number.isInteger(rawAnswerNum) && rawAnswerNum >= 0 && rawAnswerNum < rawChoices.length ? rawAnswerNum : -1;
  const rawHasText = typeof raw.q === 'string' && raw.q.trim().length > 0 && rawChoices.length >= 2;
  const rawExplanation = typeof raw.explanation === 'string' ? raw.explanation.slice(0, 240) : '';

  let choiceOrder = Array.isArray(raw.choiceOrder)
    ? raw.choiceOrder.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v >= 0)
    : [];
  if (source && Array.isArray(source.choices)) {
    const n = source.choices.length;
    const valid = choiceOrder.length === n && new Set(choiceOrder).size === n && choiceOrder.every((i) => i < n);
    if (!valid) choiceOrder = Array.from({ length: n }, (_, i) => i);
  }

  // 문제 본문: (1) 방장 발행 스냅샷(정답 포함) → (2) 내 문제 풀 조회 → (3) 발행된 텍스트(채점 불가)
  let question = null;
  if (rawHasText && rawAnswer >= 0) {
    question = {
      id,
      key,
      q: String(raw.q).slice(0, 180),
      choices: rawChoices,
      answer: rawAnswer,
      explanation: rawExplanation,
    };
  } else if (source && Array.isArray(source.choices) && source.choices.length >= 2) {
    const choices = choiceOrder.map((i) => source.choices[i]);
    const answer = choiceOrder.indexOf(source.answer);
    question = {
      id,
      key,
      q: source.q,
      choices,
      answer,
      explanation: source.explanation || '',
    };
  } else if (rawHasText) {
    question = {
      id,
      key,
      q: String(raw.q).slice(0, 180),
      choices: rawChoices,
      answer: -1, // 원본을 모르면 채점하지 않는다
      explanation: '',
    };
  }
  // 문제 본문이 비어 있는 라운드(문제 풀도 없고 발행 텍스트도 없는 경우)에도
  // 라운드 자체는 유지한다 — 화면은 비우되 타이머·다음 라운드는 정상 진행.
  return {
    id,
    key,
    startedAt,
    endsAt,
    durationMs,
    problemId,
    choiceOrder,
    seq: Number.isFinite(Number(raw.seq)) ? Number(raw.seq) : 0,
    sourceName: typeof raw.sourceName === 'string' ? raw.sourceName.slice(0, 40) : '',
    question,
  };
}

/**
 * 지금 시각에서 라운드가 어느 단계인지 계산한다(순수 함수).
 * @returns {{phase:string, remainingMs:number, totalMs:number, sinceStartMs:number}}
 */
export function derivePhase(round, nowMs, timing = DEFAULT_TIMING) {
  const t = mergeTiming(timing);
  const none = { phase: ROUND_PHASE.IDLE, remainingMs: 0, totalMs: 0, sinceStartMs: 0 };
  if (!round) return none;
  const startedAt = Number(round.startedAt);
  const endsAt = Number(round.endsAt);
  const now = Number(nowMs);
  if (!Number.isFinite(startedAt) || !Number.isFinite(endsAt) || !Number.isFinite(now)) {
    return { ...none, phase: ROUND_PHASE.EXPIRED };
  }
  const totalMs = Math.max(0, endsAt - startedAt);
  const sinceStartMs = now - startedAt;

  // 시작 시각보다 조금 이르면(시계 오차 ±250ms) 바로 시작으로 본다
  if (sinceStartMs < -250) {
    return { phase: ROUND_PHASE.PREP, remainingMs: totalMs, totalMs, sinceStartMs };
  }
  if (now < endsAt) {
    return { phase: ROUND_PHASE.ACTIVE, remainingMs: endsAt - now, totalMs, sinceStartMs };
  }
  if (now <= endsAt + t.feedbackMs) {
    return { phase: ROUND_PHASE.RESOLVED, remainingMs: 0, totalMs, sinceStartMs };
  }
  return { phase: ROUND_PHASE.EXPIRED, remainingMs: 0, totalMs, sinceStartMs };
}

/**
 * 방장이 "다음에 발행해야 할" 라운드 시작 시각(ms).
 * 격자(origin + firstDelay + k*interval) 중 nowMs 이후(포함) 첫 슬롯을 돌려준다.
 * 발행이 늦어 이미 응답 시간이 지난 슬롯은 건너뛴다.
 */
export function nextRoundStartMs(originMs, nowMs, timing = DEFAULT_TIMING) {
  const t = mergeTiming(timing);
  const origin = Number(originMs);
  const now = Number(nowMs);
  if (!Number.isFinite(origin) || !Number.isFinite(now)) return null;
  // 지금 시각이 속한(또는 지나온) 격자 슬롯 — floor 여야 프레임 루프가 슬롯을 정확히
  // 맞히지 못해도 다음 프레임에 그 슬롯을 늦게라도 발행해 퀴즈가 빠지지 않는다.
  let k = Math.floor((now - origin - t.firstDelayMs) / Math.max(1, t.intervalMs));
  if (!Number.isFinite(k)) return null;
  if (k < 0) k = 0;
  let start = origin + t.firstDelayMs + k * t.intervalMs;
  // 발행이 너무 늦어 응답 시간이 끝난 슬롯은 건너뛴다
  while (start + t.limitMs <= now) {
    k += 1;
    start = origin + t.firstDelayMs + k * t.intervalMs;
  }
  return start;
}

/** 한 라운드 발행 내용 만들기(순수 함수) — 방장 클라이언트가 이대로 DB에 쓴다 */
export function buildRound({
  startedAt,
  seq = 0,
  problem = null,
  problemId = 0,
  key = '',
  choiceCount = 4,
  timing = DEFAULT_TIMING,
}) {
  const t = mergeTiming(timing);
  const start = Number(startedAt);
  if (!Number.isFinite(start)) return null;
  const choices = Array.isArray(problem?.choices) ? problem.choices.slice(0, 6) : [];
  const count = choices.length >= 2 ? choices.length : choiceCount;
  const seed = (Math.round(start) ^ (Number(seq) * 2654435761)) >>> 0;
  const order = shuffledOrder(count, seed);
  const rawAnswer = Number(problem?.answer);
  const answerIndex = Number.isInteger(rawAnswer) ? order.indexOf(rawAnswer) : -1;
  const roundKey = key || (typeof problem?.key === 'string' ? problem.key : `base:${problemId}`);
  const sourceName = typeof problem?.sourceName === 'string' && problem.sourceName
    ? problem.sourceName.slice(0, 40)
    : (roundKey.startsWith('base:') ? '기본 성경 퀴즈' : '');
  return {
    id: `q${Math.round(start)}_${Number(seq) || 0}`,
    seq: Number(seq) || 0,
    key: roundKey,
    problemId: Math.floor(Number(problemId) || 0),
    choiceOrder: order,
    // 참가자가 같은 문제 세트를 갖고 있지 않아도(권한·로딩 타이밍 문제 없이) 항상 같은 문제를
    // 같은 정답으로 채점할 수 있게 질문·보기·정답 인덱스·해설·세트 이름 스냅샷을 함께 발행한다.
    q: typeof problem?.q === 'string' ? problem.q.slice(0, 180) : '',
    choices: order.map((i) => String(choices[i] ?? '').slice(0, 90)),
    answer: answerIndex,
    explanation: typeof problem?.explanation === 'string' ? problem.explanation.slice(0, 240) : '',
    sourceName,
    startedAt: start,
    endsAt: start + t.limitMs,
    seed,
  };
}

/**
 * 방장용 라운드 발행기 — 경기 시작 시각을 기준으로 15초 격자에 맞춰 문제를 만든다.
 * DB 접근은 하지 않는다(호출부가 room.publishQuizRound 로 쓴다).
 */
export class HostQuizDirector {
  constructor({ timing = DEFAULT_TIMING, seed = 20261213, pool = null, questions = QUESTIONS } = {}) {
    this.timing = mergeTiming(timing);
    this.seed = Number(seed) >>> 0;
    this.questions = questions;
    this.pool = pool;
    this.reset();
  }

  /** 문제 풀(운영자가 고른 퀴즈 세트의 문항들)을 바꾼다 — 다음 라운드부터 적용 */
  setPool(pool) {
    this.pool = Array.isArray(pool) && pool.length ? pool : null;
    this.deck = [];
    this.cursor = 0;
    this._lastPublishedStart = null;
    this._reshuffle();
  }

  _items() {
    return this.pool && this.pool.length ? this.pool : this.questions;
  }

  reset() {
    this.originMs = null;
    this.deck = [];
    this.cursor = 0;
    this.seq = 0;
    this.lastProblemId = -1;
    this._lastPublishedStart = null;
  }

  /** 레이스가 실제로 시작된 서버 시각으로 격자를 연다 */
  start(originMs) {
    const origin = Number(originMs);
    if (!Number.isFinite(origin)) return;
    this.originMs = origin;
    this.seq = 0;
    this._lastPublishedStart = null;
    this._reshuffle();
  }

  _reshuffle() {
    const n = this._items().length;
    this.deck = shuffledOrder(n, (this.seed + this.seq * 7919) >>> 0);
    this.cursor = 0;
  }

  _nextProblemId() {
    const items = this._items();
    if (!items.length) return 0;
    if (!this.deck.length || this.cursor >= this.deck.length) this._reshuffle();
    let id = this.deck[this.cursor++];
    // 같은 문제가 연속으로 나오지 않게 한 칸 밀어 준다
    if (id === this.lastProblemId && this.deck.length > 1) {
      const alt = this.deck[this.cursor % this.deck.length];
      this.deck[this.cursor - 1] = alt;
      id = alt;
    }
    this.lastProblemId = id;
    return id;
  }

  /** 지금 발행할 라운드가 있으면 반환, 없으면 null (같은 슬롯은 한 번만) */
  due(nowMs) {
    if (!Number.isFinite(this.originMs)) return null;
    const now = Number(nowMs);
    if (!Number.isFinite(now)) return null;
    const start = nextRoundStartMs(this.originMs, now, this.timing);
    if (!Number.isFinite(start) || start > now) return null;
    if (this._lastPublishedStart === start) return null;
    this._lastPublishedStart = start;

    const items = this._items();
    const problemId = this._nextProblemId();
    const problem = items[problemId] || null;
    const round = buildRound({
      startedAt: start,
      seq: this.seq,
      problem,
      problemId,
      key: typeof problem?.key === 'string' ? problem.key : `base:${problemId}`,
      timing: this.timing,
    });
    this.seq += 1;
    return round;
  }
}

/**
 * 참가자용 동기화 퀴즈 상태머신.
 * 서버 스냅샷의 quiz 객체를 applyRound 로 먹이고, 매 프레임 tick(nowMs) 을 부른다.
 * 표시/아이템/폭발 같은 부수 효과는 onEvent 로만 알린다(테스트에서 DOM 없이 검증 가능).
 */
export class SyncedQuiz {
  constructor({ timing = DEFAULT_TIMING, onEvent = () => {}, lookup = null } = {}) {
    this.timing = mergeTiming(timing);
    this.onEvent = onEvent;
    this.lookup = lookup;
    this.reset();
  }

  /** 문제 풀(선택한 퀴즈 세트)을 바꾼다 — 라운드의 key 로 원본 문항을 찾는다 */
  setPool(pool) {
    const map = new Map();
    if (Array.isArray(pool)) {
      for (const item of pool) {
        if (item && typeof item.key === 'string') map.set(item.key, item);
      }
    }
    this.poolByKey = map;
    this.lookup = map.size ? (key) => map.get(key) || null : null;
  }

  reset() {
    this.round = null;
    this.phase = ROUND_PHASE.IDLE;
    this.timeLeft = 0;
    this.choice = null;
    this.result = null;
    this.asked = 0;
    this.correct = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this._feedbackUntil = null;
    this._resolvedRoundId = null;
    this._closedRoundId = null;
    this._lastTickSec = -1;
    this._prepAnnounced = false;
  }

  get active() {
    return this.phase === ROUND_PHASE.ACTIVE;
  }

  /** HUD/아이템 코드가 기존 QuizManager 와 같은 이름으로 읽을 수 있게 맞춘 별칭 */
  get state() {
    if (this.phase === ROUND_PHASE.IDLE) return 'idle';
    if (this.phase === ROUND_PHASE.RESOLVED || this.phase === ROUND_PHASE.EXPIRED) return 'resolved';
    return 'active';
  }

  get accuracy() {
    if (this.asked === 0) return null;
    return Math.round((this.correct / this.asked) * 100);
  }

  get timeLimitSec() {
    return (this.round?.durationMs ?? this.timing.limitMs) / 1000;
  }

  _present(remainingMs) {
    const q = this.round?.question;
    if (!q) {
      // 문제 본문을 복원하지 못한 라운드 — 화면을 비워 둔 채 폭발 페널티를 주지 않고 넘긴다
      this._closedRoundId = this.round?.id || null;
      this.phase = ROUND_PHASE.IDLE;
      this.timeLeft = 0;
      this.onEvent({ type: 'unavailable', roundId: this.round?.id || null, key: this.round?.key || '' });
      return;
    }
    this.asked += 1;
    this.onEvent({
      type: 'start',
      question: { ...q },
      timeLimitMs: this.round.durationMs,
      timeLimit: this.round.durationMs / 1000,
      remainingMs,
      roundId: this.round.id,
    });
  }

  /**
   * 서버 스냅샷의 quiz 객체를 반영한다.
   * null/undefined = 서버가 라운드를 지움(일시정지·경기 종료) → 조용히 종료.
   * 같은 라운드가 반복 내려오면 무시하고, 새 라운드만 새로 연다.
   */
  applyRound(raw, nowMs) {
    if (raw === null || raw === undefined) {
      if (this.round) {
        this.round = null;
        this.phase = ROUND_PHASE.IDLE;
        this.timeLeft = 0;
        this._feedbackUntil = null;
        this.onEvent({ type: 'end', reason: 'cleared' });
      }
      return;
    }
    const round = normalizeRound(raw, { lookup: this.lookup });
    if (!round) return; // 형식이 깨진 스냅샷 — 기존 상태 유지

    if (this.round && this.round.id === round.id) {
      // 같은 라운드의 반복 스냅샷: 시작/종료 시각만 갱신
      this.round = round;
      return;
    }

    this.round = round;
    this.choice = null;
    this.result = null;
    this._feedbackUntil = null;
    this._resolvedRoundId = null;
    this._closedRoundId = null;
    this._lastTickSec = -1;
    this._prepAnnounced = false;

    const st = derivePhase(round, nowMs, this.timing);
    this.phase = st.phase;
    this.timeLeft = st.remainingMs / 1000;

    if (st.phase === ROUND_PHASE.EXPIRED) {
      // 놓친 라운드(재접속·지연): 표시도 페널티도 없이 넘어간다 (정답률 분모에도 넣지 않는다)
      this._closedRoundId = round.id;
      this.onEvent({ type: 'end', reason: 'expired', roundId: round.id });
      return;
    }

    if (st.phase === ROUND_PHASE.RESOLVED) {
      // 이미 끝난 직후 도착(피드백 구간) — 늦게 합류한 참가자는 벌을 받지 않는다
      this._closedRoundId = round.id;
      this._feedbackUntil = nowMs + this.timing.feedbackMs;
      this.onEvent({ type: 'end', reason: 'late-join', roundId: round.id });
      return;
    }

    if (st.phase === ROUND_PHASE.PREP) {
      this._prepAnnounced = true;
      this.onEvent({ type: 'prep', question: round.question, timeLimitMs: round.durationMs });
      return;
    }
    this._present(st.remainingMs);
  }

  /** 매 프레임 호출 — 남은 시간·단계 전이·시간 초과 페널티를 처리한다 */
  tick(nowMs) {
    if (!this.round) {
      this.phase = ROUND_PHASE.IDLE;
      return;
    }
    if (this._closedRoundId === this.round.id) return; // 이미 종료 처리한 라운드
    if (this._feedbackUntil !== null) {
      if (nowMs >= this._feedbackUntil) {
        this._finishRound();
      } else {
        this.timeLeft = 0;
      }
      return;
    }

    const st = derivePhase(this.round, nowMs, this.timing);
    this.timeLeft = st.remainingMs / 1000;

    if (st.phase === ROUND_PHASE.PREP) {
      if (this.phase !== ROUND_PHASE.PREP) {
        this.phase = ROUND_PHASE.PREP;
        this._prepAnnounced = true;
        this.onEvent({ type: 'prep', question: this.round.question, timeLimitMs: this.round.durationMs });
      }
      return;
    }

    if (st.phase === ROUND_PHASE.ACTIVE) {
      const wasActive = this.phase === ROUND_PHASE.ACTIVE;
      this.phase = ROUND_PHASE.ACTIVE;
      if (!wasActive) this._present(st.remainingMs);
      const whole = Math.ceil(this.timeLeft);
      if (whole !== this._lastTickSec) {
        this._lastTickSec = whole;
        this.onEvent({ type: 'tick', timeLeft: this.timeLeft, timeLimit: this.timeLimitSec });
      }
      return;
    }

    // 여기서부터는 RESOLVED 또는 EXPIRED
    if (this.phase === ROUND_PHASE.ACTIVE && this._resolvedRoundId !== this.round.id) {
      // 연결된 채로 답하지 않고 제한시간이 끝남 → 폭발 페널티
      this._resolve(null, 'timeout', nowMs);
      return;
    }
    if (this._resolvedRoundId !== this.round.id) {
      // 화면에 띄운 적 없는 라운드(늦게 합류/재접속): 조용히 종료
      this.phase = st.phase;
      this._finishRound();
    }
  }

  /** 플레이어 제출(0~3). 정답 수정 불가 — 두 번째 제출은 무시된다. */
  submit(index, nowMs) {
    if (this.phase !== ROUND_PHASE.ACTIVE || !this.round) return null;
    if (this.choice !== null || this._resolvedRoundId === this.round.id) return null;
    // 문제 원본을 못 찾은 라운드(다른 참가자가 없는 세트)는 채점하지 않는다
    if ((this.round.question?.answer ?? -1) < 0) return null;
    const n = this.round.question?.choices?.length ?? 0;
    if (!Number.isFinite(index) || index < 0 || index >= n) return null;
    this.choice = index;
    return this._resolve(index, 'submit', nowMs);
  }

  _resolve(choice, reason, nowMs) {
    const q = this.round?.question;
    const correctIndex = q && q.answer >= 0 ? q.answer : -1;
    const unscored = correctIndex < 0; // 문제 원본을 모르면 정답률·연속·페널티에 영향 없음
    const isCorrect = !unscored && choice !== null && choice === correctIndex;
    if (!unscored) {
      if (isCorrect) {
        this.correct += 1;
        this.streak += 1;
        this.bestStreak = Math.max(this.bestStreak, this.streak);
      } else {
        this.streak = 0;
      }
    }
    this.result = {
      correct: isCorrect,
      unscored,
      choice,
      correctIndex,
      reason,
      explanation: q?.explanation || '',
      streak: this.streak,
      bestStreak: this.bestStreak,
      roundId: this.round.id,
      answered: choice !== null,
      accuracy: this.accuracy,
    };
    this._resolvedRoundId = this.round.id;
    this._feedbackUntil = Number(nowMs) + this.timing.feedbackMs;
    this.phase = ROUND_PHASE.RESOLVED;
    this.timeLeft = 0;
    this.onEvent({ type: 'resolve', ...this.result, question: q });
    return this.result;
  }

  _finishRound() {
    this._closedRoundId = this.round?.id || this._closedRoundId;
    this._feedbackUntil = null;
    this.phase = ROUND_PHASE.IDLE;
    this.timeLeft = 0;
    this.choice = null;
    this.result = null;
    this.onEvent({ type: 'end', reason: 'feedback', roundId: this.round?.id || null });
  }
}
