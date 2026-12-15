/**
 * game/quiz.js — 폭탄 퀴즈 상태머신 (4지선다 · 10초 · 정답 판정 인터페이스)
 *
 * 상태: idle → active(문제 제시·카운트다운) → resolved(정답/오답 표시) → idle
 * · 경기 시작 후 CONFIG.quizFirstDelay초에 첫 문제, 이후 CONFIG.quizInterval초마다.
 * · 모든 참가자에게 "같은 문제, 같은 시점"을 주기 위해 다음 단계에서는 서버가
 *   quizId/startedAt/correctIndex를 내려주고, 클라이언트는 판정만 요청한다.
 *   (지금은 로컬 판정 — net/index.js 의 submitAnswer 계약 참고)
 * · 정답을 알려 주는 아이템은 2026-12-16 운영자 요청으로 제거됐다(문제는 항상 정상 출제).
 */
import { CONFIG } from '../config/gameConfig.js';
import { QUESTIONS } from '../data/quizzes.js';

const STATE = { IDLE: 'idle', ACTIVE: 'active', RESOLVED: 'resolved' };

export class QuizManager {
  constructor({ questions = QUESTIONS, onEvent = () => {} } = {}) {
    this.questions = questions;
    this.onEvent = onEvent;
    this.deck = [];
    this.reset();
    this.voiceEnabled = CONFIG.ttsEnabledByDefault;
    this.voice = null;
    this._pickVoice();
  }

  /**
   * 출제 문제 풀 교체(기본 성경 퀴즈 + 운영자 커스텀 세트).
   * 문항 형식({q, choices, answer, explanation})이 같아 그대로 섞어 쓴다.
   */
  setQuestions(questions) {
    const list = Array.isArray(questions) && questions.length ? questions.slice() : QUESTIONS;
    this.questions = list;
    this.deck = [];
    // 경기 중 문제 풀이 다시 만들어져도 다가올 퀴즈 시각은 그대로 둔다(즉시 튀어나오지 않게)
  }

  reset() {
    this.state = STATE.IDLE;
    this.timeLeft = 0;
    this.current = null;
    this.choice = null;
    this.result = null;
    this.asked = 0;
    this.correct = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.nextAt = CONFIG.quizFirstDelay;
    this.elapsed = 0;
    this._feedbackTimer = 0;
    this._lastTick = -1;
    this._stopVoice();
  }

  _pickVoice() {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    const load = () => {
      const voices = window.speechSynthesis.getVoices() || [];
      this.voice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ko')) || null;
    };
    load();
    window.speechSynthesis.onvoiceschanged = load;
  }

  setVoiceEnabled(on) {
    this.voiceEnabled = on;
    if (!on) this._stopVoice();
  }

  _stopVoice() {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch { /* noop */ }
    }
  }

  _speak(text) {
    if (!this.voiceEnabled || typeof window === 'undefined' || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ko-KR';
      u.rate = 1.03;
      u.pitch = 1.0;
      if (this.voice) u.voice = this.voice;
      window.speechSynthesis.speak(u);
    } catch { /* TTS 미지원 브라우저는 조용히 넘어간다 */ }
  }

  _nextQuestion() {
    if (this.deck.length === 0) {
      this.deck = this.questions.map((_, i) => i).sort(() => Math.random() - 0.5);
    }
    let idx = this.deck.pop();
    let q = this.questions[idx];
    // 풀에 비어 있는 항목이 섞여 있어도 퀴즈가 비지 않게 한 번 더 고른다
    let guard = 0;
    while ((!q || !Array.isArray(q.choices) || q.choices.length < 2) && this.deck.length && guard++ < this.questions.length) {
      idx = this.deck.pop();
      q = this.questions[idx];
    }
    if (!q || !Array.isArray(q.choices) || q.choices.length < 2) return null;
    // 선택지 순서도 섞어서 매번 같은 위치의 정답을 외우지 못하게 한다
    const order = q.choices.map((_, i) => i).sort(() => Math.random() - 0.5);
    const choices = order.map((i) => q.choices[i]);
    const answer = order.indexOf(q.answer);
    return {
      id: `q${this.asked + 1}_${Date.now()}`,
      q: q.q,
      choices,
      answer,
      explanation: q.explanation,
    };
  }

  start(now) {
    this.elapsed = now;
    this.nextAt = now + CONFIG.quizFirstDelay;
    this.resetTiming(now);
  }

  resetTiming(now) {
    this.state = STATE.IDLE;
    this.nextAt = now + CONFIG.quizFirstDelay;
  }

  update(dt, now) {
    if (this.state === STATE.IDLE) {
      if (now >= this.nextAt) this.present(now);
      return;
    }
    if (this.state === STATE.ACTIVE) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const whole = Math.ceil(this.timeLeft);
      if (whole !== this._lastTick) {
        this._lastTick = whole;
        this.onEvent({ type: 'tick', timeLeft: this.timeLeft });
      }
      if (this.timeLeft <= 0) this._resolve(null, 'timeout');
      return;
    }

    if (this.state === STATE.RESOLVED) {
      this._feedbackTimer -= dt;
      if (this._feedbackTimer <= 0) {
        this.state = STATE.IDLE;
        this.current = null;
        this.result = null;
        this.nextAt = now + CONFIG.quizInterval;
        this.onEvent({ type: 'end' });
      }
    }
  }

  present(now = this.nextAt) {
    const next = this._nextQuestion();
    if (!next) {
      // 출제할 문제가 없을 때 화면이 그냥 멈추지 않도록 한 번 알리고 다음 시각으로 넘긴다
      this.state = STATE.IDLE;
      this.nextAt = Number(now) + CONFIG.quizInterval;
      this.onEvent({ type: 'unavailable' });
      return;
    }
    this.current = next;
    this.state = STATE.ACTIVE;
    this.timeLeft = CONFIG.quizTimeLimit;
    this.choice = null;
    this.result = null;
    this.asked += 1;
    this._lastTick = Math.ceil(this.timeLeft);

    this.onEvent({ type: 'start', question: this.current, timeLimit: CONFIG.quizTimeLimit });
  }

  /** 플레이어 제출 (0~3). 정답 수정 불가 */
  submit(index) {
    if (this.state !== STATE.ACTIVE || !this.current) return null;
    if (this.choice !== null) return null;
    this.choice = index;
    return this._resolve(index, 'submit');
  }

  _resolve(choice, reason) {
    const correctIndex = this.current.answer;
    const isCorrect = choice !== null && choice === correctIndex;
    if (isCorrect) {
      this.correct += 1;
      this.streak += 1;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
    } else {
      this.streak = 0;
    }

    this.result = {
      correct: isCorrect,
      choice,
      correctIndex,
      reason,
      explanation: this.current.explanation,
      streak: this.streak,
    };
    this.state = STATE.RESOLVED;
    this._feedbackTimer = CONFIG.quizFeedbackTime;
    this.onEvent({ type: 'resolve', ...this.result, question: this.current });
    this._stopVoice();
    return this.result;
  }

  /** 정답 공개 아이템은 제거됐다 — 남아 있는 호출이 있어도 아무 일도 하지 않는다 */
  revealAnswerNext() {
    return false;
  }

  get accuracy() {
    if (this.asked === 0) return null;
    return Math.round((this.correct / this.asked) * 100);
  }

  get active() {
    return this.state === STATE.ACTIVE;
  }
}
