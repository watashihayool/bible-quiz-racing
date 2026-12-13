/**
 * game/quiz.js — 폭탄 퀴즈 상태머신 (4지선다 · 10초 · 정답 판정 인터페이스)
 *
 * 상태: idle → active(문제 제시·카운트다운) → resolved(정답/오답 표시) → idle
 * · 경기 시작 후 CONFIG.quizFirstDelay초에 첫 문제, 이후 CONFIG.quizInterval초마다.
 * · 모든 참가자에게 "같은 문제, 같은 시점"을 주기 위해 다음 단계에서는 서버가
 *   quizId/startedAt/correctIndex를 내려주고, 클라이언트는 판정만 요청한다.
 *   (지금은 로컬 판정 — net/index.js 의 submitAnswer 계약 참고)
 * · ANSWER 아이템 사용 시 다음 문제의 정답 선택지가 미리 표시된다.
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
    this.nextAt = 0;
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
    this.revealNext = false;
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
    const idx = this.deck.pop();
    const q = this.questions[idx];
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
      if (now >= this.nextAt) this.present();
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

  present() {
    this.current = this._nextQuestion();
    this.current.revealed = this.revealNext ? this.current.answer : null;
    this.revealNext = false;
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

  /** ANSWER 아이템: 다음 문제 정답 공개 예약 */
  revealAnswerNext() {
    this.revealNext = true;
  }

  get accuracy() {
    if (this.asked === 0) return null;
    return Math.round((this.correct / this.asked) * 100);
  }

  get active() {
    return this.state === STATE.ACTIVE;
  }
}
