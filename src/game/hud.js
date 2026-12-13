/**
 * game/hud.js — HTML/CSS 오버레이 HUD 컨트롤러
 * 랩·타이머·순위·속도계·미니맵·아이템·퀴즈 패널·토스트·결과표.
 * 3D 씬과 분리되어 있어 UI만 교체하기 쉽다.
 */
import { ITEM_TYPES } from './items.js';

const $ = (id) => document.getElementById(id);

function fmtTime(sec) {
  if (!isFinite(sec)) return '--:--.--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export class HUD {
  constructor({ track, onChoice, onStart, onResume, onRestart, onAgain }) {
    this.track = track;
    this.onChoice = onChoice;
    this.mapPoints = track.getMapPoints(200);

    this.el = {
      hud: $('hud'),
      lapCurrent: $('lap-current'),
      lapTotal: $('lap-total'),
      timer: $('race-timer'),
      lapDots: $('lap-dots'),
      rankCurrent: $('rank-current'),
      rankTotal: $('rank-total'),
      streak: $('streak-count'),
      quizSlot: $('quiz-slot'),
      quizSlotText: $('quiz-slot-text'),
      quizSlotProgress: $('quiz-slot-progress'),
      feed: $('event-feed'),
      minimap: $('minimap'),
      speedo: $('speedometer'),
      speedValue: $('speed-value'),
      gear: $('gear-value'),
      itemSlots: [$('item-slot-0'), $('item-slot-1')],
      quizPanel: $('quiz-panel'),
      quizQuestion: $('quiz-question'),
      quizChoices: $('quiz-choices'),
      quizFeedback: $('quiz-feedback'),
      quizSeconds: $('quiz-seconds'),
      quizRing: $('quiz-ring'),
      quizReveal: $('quiz-reveal'),
      toast: $('toast'),
      fx: $('fx-overlay'),
      startScreen: $('start-screen'),
      countdown: $('countdown-screen'),
      countdownNum: $('countdown-num'),
      countdownSub: $('countdown-sub'),
      pause: $('pause-screen'),
      result: $('result-screen'),
      resultBody: $('result-body'),
      resultTitle: $('result-title'),
      resultSub: $('result-sub'),
      loading: $('loading-screen'),
      btnStart: $('btn-start'),
      btnResume: $('btn-resume'),
      btnRestart: $('btn-restart'),
      btnAgain: $('btn-again'),
    };

    this._cache = { lap: -1, timer: '', rank: -1, rankTotal: -1, streak: -1, speed: -1, quizSec: -1 };
    this._mapCtx = this.el.minimap.getContext('2d');
    this._speedoCtx = this.el.speedo.getContext('2d');
    this._setupCanvas(this.el.minimap, 220);
    this._setupCanvas(this.el.speedo, 260);
    this._buildLapDots();

    this._toastTimer = null;
    this._feedTimers = [];
    this._speedoAcc = 0;
    this._lastItemState = '';

    // 캔버스 2D 스로틀/캐시 (매 프레임 전체 다시 그리기 방지)
    this._mapPath = null;
    this._mapFovGrad = null;
    this._lastMapT = 0;
    this._lastSpeedoT = 0;
    this._speedoKmh = -1;
    this._speedoBoost = null;
    this._speedoTicks = null;
    this._quizSlotKey = '';

    this.el.btnStart?.addEventListener('click', () => onStart?.());
    this.el.btnResume?.addEventListener('click', () => onResume?.());
    this.el.btnRestart?.addEventListener('click', () => onRestart?.());
    this.el.btnAgain?.addEventListener('click', () => onAgain?.());
  }

  _setupCanvas(canvas, size) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
  }

  _buildLapDots() {
    const total = this.el.lapTotal ? Number(this.el.lapTotal.textContent) : 3;
    this.el.lapDots.innerHTML = '';
    for (let i = 0; i < total; i++) this.el.lapDots.appendChild(document.createElement('i'));
  }

  // ── 화면 전환 ────────────────────────────────────────────
  hideLoading() {
    this.el.loading?.classList.add('done');
    setTimeout(() => { if (this.el.loading) this.el.loading.hidden = true; }, 600);
  }

  showStart(show) { if (this.el.startScreen) this.el.startScreen.hidden = !show; }
  showPause(show) { if (this.el.pause) this.el.pause.hidden = !show; }

  showCountdown(number) {
    if (!this.el.countdown) return;
    this.el.countdown.hidden = false;
    const num = this.el.countdownNum;
    num.textContent = number;
    num.classList.toggle('go', number === 'GO!');
    num.style.animation = 'none';
    void num.offsetWidth;
    num.style.animation = '';
    if (this.el.countdownSub) this.el.countdownSub.textContent = number === 'GO!' ? '레이스 시작!' : '출발 준비';
  }

  hideCountdown() { if (this.el.countdown) this.el.countdown.hidden = true; }

  setHudVisible(v) { this.el.hud?.classList.toggle('hidden', !v); }

  // ── 기본 수치 ────────────────────────────────────────────
  setLap(current, total) {
    if (this._cache.lap === current) return;
    this._cache.lap = current;
    if (this.el.lapCurrent) this.el.lapCurrent.textContent = current;
    if (this.el.lapTotal) this.el.lapTotal.textContent = total;
    const dots = this.el.lapDots?.children || [];
    for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i < current - 1);
    this._buildLapDotsIfNeeded(total);
  }

  _buildLapDotsIfNeeded(total) {
    if (this.el.lapDots && this.el.lapDots.children.length !== total) {
      this.el.lapDots.innerHTML = '';
      for (let i = 0; i < total; i++) this.el.lapDots.appendChild(document.createElement('i'));
    }
  }

  setTimer(seconds) {
    const text = fmtTime(seconds);
    if (this._cache.timer === text) return;
    this._cache.timer = text;
    if (this.el.timer) this.el.timer.textContent = text;
  }

  setRank(rank, total) {
    const t = Number.isFinite(total) ? total : 1;
    if (this._cache.rank === rank && this._cache.rankTotal === t) return;
    this._cache.rank = rank;
    this._cache.rankTotal = t;
    if (this.el.rankCurrent) this.el.rankCurrent.textContent = rank;
    if (this.el.rankTotal) this.el.rankTotal.textContent = t;
  }

  setStreak(n) {
    if (this._cache.streak === n) return;
    this._cache.streak = n;
    if (this.el.streak) {
      this.el.streak.textContent = n;
      this.el.streak.classList.toggle('hot', n >= 3);
    }
  }

  setSpeed(kmh, boosting) {
    if (this._cache.speed !== kmh && this.el.speedValue) {
      this._cache.speed = kmh;
      this.el.speedValue.textContent = kmh;
    }
    this._boosting = boosting;
  }

  setItems(itemSystem, car) {
    const slots = itemSystem?.slots || [null, null];
    const key = slots.join(',') + '|' + (itemSystem?.lastUsed || '');
    if (key === this._lastItemState) return;
    this._lastItemState = key;
    this.el.itemSlots.forEach((el, i) => {
      if (!el) return;
      const type = slots[i];
      el.className = 'item-slot' + (type ? ' filled' : '');
      if (type) {
        const def = ITEM_TYPES[type];
        el.classList.add(def.className);
        el.innerHTML = `<span class="item-icon">${def.icon}</span><span class="item-name">${def.name}</span>`;
      } else {
        el.innerHTML = '<span class="item-name">빈 슬롯</span>';
      }
    });
    void car;
  }

  // ── 퀴즈 ────────────────────────────────────────────────
  showQuiz(question, timeLimit) {
    if (!this.el.quizPanel) return;
    this.el.quizPanel.hidden = false;
    this.el.quizQuestion.textContent = question.q;
    this.el.quizFeedback.textContent = '';
    this.el.quizFeedback.className = 'quiz-feedback';
    this.el.quizReveal.textContent = '';
    this.el.quizChoices.innerHTML = '';

    question.choices.forEach((text, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'choice';
      btn.dataset.index = String(i);
      btn.innerHTML = `<span class="num">${i + 1}</span><span>${text}</span>`;
      if (question.revealed === i) {
        btn.classList.add('correct');
        btn.dataset.revealed = 'true';
      }
      btn.addEventListener('click', () => this.onChoice?.(i));
      this.el.quizChoices.appendChild(btn);
    });

    if (question.revealed !== null && question.revealed !== undefined) {
      this.el.quizReveal.textContent = '💡 정답 공개 아이템 사용 중 — 초록색 선택지가 정답입니다.';
    }
    this.updateQuizTick(timeLimit, timeLimit);
  }

  updateQuizTick(timeLeft, limit) {
    if (!this.el.quizSeconds) return;
    const whole = Math.ceil(timeLeft);
    if (this._cache.quizSec !== whole) {
      this._cache.quizSec = whole;
      this.el.quizSeconds.textContent = whole;
    }
    const ratio = Math.max(0, Math.min(1, timeLeft / limit));
    if (this.el.quizRing) {
      this.el.quizRing.style.strokeDashoffset = String(157 * (1 - ratio));
      this.el.quizRing.style.stroke = ratio < 0.3 ? '#ff4d6d' : ratio < 0.6 ? '#ffb44d' : '#3ef2ff';
    }
    if (this.el.quizSeconds) this.el.quizSeconds.style.color = ratio < 0.3 ? '#ff8ba0' : '#f4fbff';
  }

  resolveQuiz(result) {
    const buttons = this.el.quizChoices?.querySelectorAll('.choice') || [];
    buttons.forEach((btn, i) => {
      btn.disabled = true;
      if (i === result.correctIndex) btn.classList.add('correct');
      else if (i === result.choice) btn.classList.add('wrong');
      else btn.classList.add('dim');
    });
    if (this.el.quizSeconds) {
      this.el.quizSeconds.textContent = result.correct ? '✓' : '✕';
      this.el.quizSeconds.style.color = result.correct ? '#b6ff5c' : '#ff4d6d';
    }
    if (this.el.quizRing) {
      this.el.quizRing.style.strokeDashoffset = result.correct ? '0' : '157';
      this.el.quizRing.style.stroke = result.correct ? '#b6ff5c' : '#ff4d6d';
    }
    if (this.el.quizFeedback) {
      this.el.quizFeedback.className = 'quiz-feedback ' + (result.correct ? 'ok' : 'bad');
      if (result.correct) {
        this.el.quizFeedback.textContent = `정답! ${result.streak >= 3 ? `${result.streak}연속 보너스 🚀` : ''}`;
      } else {
        this.el.quizFeedback.textContent = result.reason === 'timeout' ? '시간 초과! 차가 폭발합니다 💥' : '오답! 차가 폭발합니다 💥';
      }
      this.el.quizReveal.textContent = result.explanation || '';
    }
  }

  hideQuiz() {
    if (this.el.quizPanel) this.el.quizPanel.hidden = true;
    this._cache.quizSec = -1;
  }

  /** ANSWER 아이템: 진행 중인 문제의 정답 선택지를 초록색으로 표시 */
  revealAnswer(index) {
    if (!this.el.quizChoices) return;
    const buttons = this.el.quizChoices.querySelectorAll('.choice');
    const btn = buttons[index];
    if (btn) btn.classList.add('correct');
    if (this.el.quizReveal) this.el.quizReveal.textContent = '💡 정답 공개 아이템 — 초록색 선택지가 정답입니다.';
  }

  /** 관전 모드 — 내 차 속도계/아이템 대신 관전 배너를 강조 */
  setSpectatorMode(on) {
    this.el.hud?.classList.toggle('is-spectating', !!on);
  }

  setQuizSlot(text, progress = 0, alert = false) {
    const pct = Math.round(progress * 100);
    const key = `${text}|${pct}|${alert ? 1 : 0}`;
    if (key === this._quizSlotKey) return;
    this._quizSlotKey = key;
    if (this.el.quizSlotText) this.el.quizSlotText.textContent = text;
    if (this.el.quizSlotProgress) this.el.quizSlotProgress.style.width = `${pct}%`;
    this.el.quizSlot?.classList.toggle('alert', alert);
  }

  // ── 토스트/피드 ──────────────────────────────────────────
  showToast(text, kind = '', duration = 2200) {
    const el = this.el.toast;
    if (!el) return;
    el.textContent = text;
    el.className = `toast show ${kind}`.trim();
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { el.className = 'toast'; }, duration);
  }

  pushEvent(text) {
    const el = this.el.feed;
    if (!el) return;
    const item = document.createElement('div');
    item.className = 'feed-item';
    item.textContent = text;
    el.appendChild(item);
    while (el.children.length > 3) el.removeChild(el.firstChild);
    const timer = setTimeout(() => { item.remove(); }, 5200);
    this._feedTimers.push(timer);
  }

  flashOverlay(kind = 'danger', duration = 450) {
    const el = this.el.fx;
    if (!el) return;
    el.className = `fx-overlay ${kind}`;
    el.style.opacity = '1';
    clearTimeout(this._fxTimer);
    this._fxTimer = setTimeout(() => { el.style.opacity = '0'; el.className = 'fx-overlay'; }, duration);
  }

  // ── 미니맵 ───────────────────────────────────────────────
  /** 트랙 경로·시작선은 한 번만 Path2D 로 만들어 두고 재사용 */
  _buildMapPath() {
    const size = 220;
    const pad = 24;
    const scale = (size - pad * 2) / 1.0;
    const toX = (n) => pad + n * scale;
    const toY = (n) => pad + n * scale;
    const path = new Path2D();
    this.mapPoints.forEach((p, i) => {
      const x = toX(p.x);
      const y = toY(p.y);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    });
    path.closePath();
    this._mapPath = path;
    this._mapToXY = { toX, toY };
  }

  drawMinimap(player, rivals) {
    // 미니맵은 초당 15회만 갱신 (매 프레임 그림자·그라디언트 비용 제거)
    const now = performance.now();
    if (now - this._lastMapT < 66) return;
    this._lastMapT = now;

    const ctx = this._mapCtx;
    const size = 220;
    if (!this._mapPath) this._buildMapPath();
    const { toX, toY } = this._mapToXY;
    ctx.clearRect(0, 0, size, size);

    // 트랙 (정적 경로 캐시 사용)
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(62, 242, 255, 0.18)';
    ctx.lineWidth = 10;
    ctx.stroke(this._mapPath);
    ctx.strokeStyle = 'rgba(130, 220, 255, 0.85)';
    ctx.lineWidth = 2;
    ctx.stroke(this._mapPath);

    // 시작선
    const start = this.mapPoints[0];
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(toX(start.x) - 3, toY(start.y) - 3, 6, 6);

    // 다른 레이서(멀티플레이) — 흰 테두리 + 색 점으로 겹쳐도 구분되게
    if (rivals && rivals.length) {
      for (const r of rivals) {
        const p = this.track.worldToMap(r.x, r.z);
        const px = toX(p.x);
        const py = toY(p.y);
        if (r.watched) {
          // 관전 중인 차량 — 노란 발광 링으로 강조
          ctx.beginPath();
          ctx.arc(px, py, 10, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.9)';
          ctx.lineWidth = 2.6;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(px, py, 6.4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(8, 16, 32, 0.55)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px, py, 4.4, 0, Math.PI * 2);
        ctx.fillStyle = r.color || '#ff3ea5';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
    }

    // 내 차(화살표) — 가장 크고 밝게, 이중 테두리 + 발광 링
    if (player) {
      const p = this.track.worldToMap(player.x, player.z);
      const x = toX(p.x);
      const y = toY(p.y);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI - player.yaw);

      if (!this._mapFovGrad) {
        const fovGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, 24);
        fovGrad.addColorStop(0, 'rgba(255, 232, 102, 0.5)');
        fovGrad.addColorStop(1, 'rgba(255, 232, 102, 0)');
        this._mapFovGrad = fovGrad;
      }
      // 시야 부채꼴
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 24, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
      ctx.closePath();
      ctx.fillStyle = this._mapFovGrad;
      ctx.fill();

      // 밝은 링
      ctx.beginPath();
      ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 225, 77, 0.22)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(255, 225, 77, 0.75)';
      ctx.stroke();

      // 방향 화살표(검정 테두리 + 노랑 + 흰 테두리)
      const arrow = new Path2D();
      arrow.moveTo(0, -12.5);
      arrow.lineTo(7.6, 5.4);
      arrow.lineTo(2.6, 3.0);
      arrow.lineTo(2.6, 8.8);
      arrow.lineTo(-2.6, 8.8);
      arrow.lineTo(-2.6, 3.0);
      arrow.lineTo(-7.6, 5.4);
      arrow.closePath();
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4.6;
      ctx.strokeStyle = '#0b1a2b';
      ctx.stroke(arrow);
      ctx.fillStyle = '#ffe14d';
      ctx.fill(arrow);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke(arrow);
      ctx.restore();
    }
  }

  // ── 속도계 ───────────────────────────────────────────────
  /** 눈금·배경 링은 오프스크린 캔버스에 한 번만 그린다 */
  _buildSpeedoTicks() {
    const size = 260;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const off = document.createElement('canvas');
    off.width = size * dpr;
    off.height = size * dpr;
    const c = off.getContext('2d');
    c.scale(dpr, dpr);
    const cx = size / 2;
    const cy = size / 2 + 6;
    const r = 96;
    const startA = Math.PI * 0.78;
    const endA = Math.PI * 2.22;

    c.beginPath();
    c.arc(cx, cy, r, startA, endA);
    c.strokeStyle = 'rgba(120, 180, 255, 0.12)';
    c.lineWidth = 12;
    c.lineCap = 'round';
    c.stroke();

    for (let i = 0; i <= 13; i++) {
      const t = i / 13;
      const a = startA + (endA - startA) * t;
      const inner = r - (i % 2 === 0 ? 20 : 14);
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      c.lineTo(cx + Math.cos(a) * (r - 7), cy + Math.sin(a) * (r - 7));
      c.strokeStyle = t > 0.85 ? 'rgba(255,77,109,0.8)' : 'rgba(160, 200, 255, 0.35)';
      c.lineWidth = i % 2 === 0 ? 2 : 1;
      c.stroke();
    }
    this._speedoTicks = off;
  }

  drawSpeedo(kmh, boosting) {
    // 값이 바뀌지 않았으면 그리지 않고, 바뀌어도 초당 20회로 제한
    const now = performance.now();
    if (kmh === this._speedoKmh && boosting === this._speedoBoost) return;
    if (now - this._lastSpeedoT < 50) return;
    this._lastSpeedoT = now;
    this._speedoKmh = kmh;
    this._speedoBoost = boosting;

    if (!this._speedoTicks) this._buildSpeedoTicks();
    const ctx = this._speedoCtx;
    const size = 260;
    const cx = size / 2;
    const cy = size / 2 + 6;
    const r = 96;
    const startA = Math.PI * 0.78;
    const endA = Math.PI * 2.22;
    const max = 260;
    const ratio = Math.max(0, Math.min(1, kmh / max));

    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(this._speedoTicks, 0, 0, size, size);

    // 속도 아크
    if (ratio > 0.005) {
      const grad = ctx.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0, '#3ef2ff');
      grad.addColorStop(0.6, '#8f7bff');
      grad.addColorStop(1, '#ff3ea5');
      ctx.beginPath();
      ctx.arc(cx, cy, r, startA, startA + (endA - startA) * ratio);
      ctx.strokeStyle = boosting ? '#ffb44d' : grad;
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // 바늘
    const na = startA + (endA - startA) * ratio;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(na) * 26, cy + Math.sin(na) * 26);
    ctx.lineTo(cx + Math.cos(na) * (r - 16), cy + Math.sin(na) * (r - 16));
    ctx.strokeStyle = boosting ? '#ffd08a' : '#eaf6ff';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#dff6ff';
    ctx.fill();
  }

  // ── 결과 ────────────────────────────────────────────────
  showResult({ title, sub, rows }) {
    if (!this.el.result) return;
    this.el.result.hidden = false;
    if (this.el.resultTitle) this.el.resultTitle.textContent = title;
    if (this.el.resultSub) this.el.resultSub.textContent = sub;
    if (this.el.resultBody) {
      this.el.resultBody.innerHTML = rows
        .map(
          (r) =>
            `<tr class="${r.me ? 'me' : ''}"><td>${r.rank}</td><td>${r.name}</td><td>${r.time}</td><td>${r.accuracy}</td></tr>`
        )
        .join('');
    }
  }

  hideResult() { if (this.el.result) this.el.result.hidden = true; }
}
