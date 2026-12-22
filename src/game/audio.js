/**
 * game/audio.js — 절차적 사운드 (WebAudio)
 * 외부 음원 없이 엔진음·부스트·폭발·획득·정답 효과음을 합성한다.
 * 브라우저 자동재생 정책 때문에 시작 버튼(사용자 제스처) 이후에 초기화된다.
 */
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.ready = false;
    this.engine = null;
  }

  init() {
    if (this.ready) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
      this.ready = true;
      this._buildEngine();
    } catch {
      this.ready = false;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.55;
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  _buildEngine() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const gain = ctx.createGain();
    gain.gain.value = 0.0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.Q.value = 1.2;

    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 55;
    const oscB = ctx.createOscillator();
    oscB.type = 'square';
    oscB.frequency.value = 41;
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = 28;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.5;

    oscA.connect(filter);
    oscB.connect(filter);
    sub.connect(subGain);
    subGain.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);

    oscA.start();
    oscB.start();
    sub.start();

    this.engine = { gain, filter, oscA, oscB, sub };
  }

  updateEngine(speedRatio, boosting, active) {
    if (!this.engine) return;
    const t = this.ctx.currentTime;
    const r = Math.max(0, Math.min(1.4, speedRatio));
    const target = active ? 0.05 + r * 0.11 + (boosting ? 0.05 : 0) : 0;
    this.engine.gain.gain.setTargetAtTime(target, t, 0.12);
    this.engine.oscA.frequency.setTargetAtTime(48 + r * 150 + (boosting ? 30 : 0), t, 0.08);
    this.engine.oscB.frequency.setTargetAtTime(36 + r * 96, t, 0.1);
    this.engine.sub.frequency.setTargetAtTime(26 + r * 26, t, 0.12);
    this.engine.filter.frequency.setTargetAtTime(240 + r * 900 + (boosting ? 500 : 0), t, 0.1);
  }

  _tone({ freq = 440, dur = 0.2, type = 'sine', gain = 0.2, sweepTo = null, delay = 0 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (sweepTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, sweepTo), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  _noise({ dur = 0.5, gain = 0.3, filterFreq = 900, type = 'lowpass' }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const size = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, size, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < size; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / size);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.value = gain;
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start();
  }

  countdown(isGo = false) {
    this._tone({ freq: isGo ? 880 : 520, dur: 0.18, type: 'triangle', gain: 0.18 });
  }

  boost() {
    this._tone({ freq: 220, dur: 0.5, type: 'sawtooth', gain: 0.12, sweepTo: 880 });
    this._noise({ dur: 0.45, gain: 0.12, filterFreq: 2200, type: 'highpass' });
  }

  explosion() {
    this._noise({ dur: 1.1, gain: 0.5, filterFreq: 700 });
    this._tone({ freq: 90, dur: 0.7, type: 'sawtooth', gain: 0.22, sweepTo: 30 });
  }

  pickup() {
    this._tone({ freq: 740, dur: 0.12, type: 'triangle', gain: 0.12 });
    this._tone({ freq: 1180, dur: 0.16, type: 'triangle', gain: 0.1, delay: 0.09 });
  }

  /** 무빙 범퍼에 부딪혔을 때 — 통통 튀는 보잉 소리 */
  bumper() {
    this._tone({ freq: 170, dur: 0.26, type: 'sine', gain: 0.18, sweepTo: 520 });
    this._tone({ freq: 420, dur: 0.18, type: 'triangle', gain: 0.08, sweepTo: 240, delay: 0.05 });
  }

  /** 바나나를 밟았을 때 — 미끄러지는 '삐빙~' + 톡 튀는 소리 */
  bananaHit() {
    this._tone({ freq: 640, dur: 0.42, type: 'triangle', gain: 0.16, sweepTo: 170 });
    this._tone({ freq: 150, dur: 0.26, type: 'square', gain: 0.09, sweepTo: 70, delay: 0.05 });
    this._noise({ dur: 0.22, gain: 0.09, filterFreq: 1600, type: 'bandpass' });
  }

  correct() {
    // 퀴즈 사운드 비활성화 요청 반영
  }

  wrong() {
    // 퀴즈 사운드 비활성화 요청 반영
  }

  lap() {
    this._tone({ freq: 520, dur: 0.1, type: 'square', gain: 0.08 });
    this._tone({ freq: 780, dur: 0.14, type: 'square', gain: 0.08, delay: 0.1 });
  }
}
