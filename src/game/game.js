/**
 * game/game.js — 게임 오케스트레이터
 * 씬·트랙·차량·AI·퀴즈·아이템·HUD를 연결하고 상태머신(menu/countdown/racing/paused/finished)을 돌린다.
 */
import * as THREE from 'three';
import { CONFIG } from '../config/gameConfig.js';
import { SceneRig } from './scene.js';
import { Track } from './track.js';
import { World } from './world.js';
import { Car } from './car.js';
import { RivalPack } from './rivals.js';
import { CameraRig } from './camera.js';
import { HUD } from './hud.js';
import { Input } from './input.js';
import { Effects } from './effects.js';
import { PickupField } from './pickups.js';
import { QuizManager } from './quiz.js';
import { ItemSystem, ITEM_TYPES } from './items.js';
import { GameAudio } from './audio.js';

function fmt(sec) {
  if (!isFinite(sec) || sec <= 0) return '--:--.--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = 'menu';
    this.raceTime = 0;
    this.countdownT = 0;
    this.lastCountdownBeep = -1;
    this._lastLap = 0;
    this._fpsAcc = 0;
    this._fpsFrames = 0;
    this._fpsChecked = false;
    this._frame = 0;
    this._lastTimestamp = performance.now();

    this._params = new URLSearchParams(window.location.search);
    this.sceneRig = new SceneRig(canvas, { low: this._params.get('quality') === 'low' });
    this.scene = this.sceneRig.scene;
    this.camera = this.sceneRig.camera;

    this.track = new Track(this.scene);
    this.world = new World(this.scene, this.track);
    this.effects = new Effects(this.scene);

    this.car = new Car({
      scene: this.scene,
      track: this.track,
      bodyColor: 0x2bd2ff,
      accentColor: 0x9ff7ff,
      isPlayer: true,
      name: '전하율',
    });
    this.rivals = new RivalPack({
      scene: this.scene,
      track: this.track,
      onQuizResult: (rival, correct) => {
        if (correct) {
          this.hud?.pushEvent(`${rival.name} 퀴즈 정답! (짧은 부스트)`);
        } else {
          this.effects?.explosion(rival.group.position);
          this.hud?.pushEvent(`${rival.name} 오답! (${CONFIG.quizStopTime}초 정지)`);
        }
      },
    });
    this.pickups = new PickupField({ scene: this.scene, track: this.track, effects: this.effects });

    this.audio = new GameAudio();
    this.quiz = new QuizManager({ onEvent: (e) => this._onQuizEvent(e) });
    this.items = new ItemSystem({ onToast: (msg) => this.hud?.showToast(msg) });
    this.items.attach({
      car: this.car,
      quiz: this.quiz,
      swapWithAhead: () => this.swapWithAhead(),
      effects: {
        boostBurst: (car) => {
          this.effects.explosion(car.group.position);
          this.cameraRig?.addShake(0.35);
          this.audio.boost();
        },
      },
    });

    this.hud = new HUD({
      track: this.track,
      onChoice: (i) => this.answerQuiz(i),
      onStart: () => this.begin(),
      onResume: () => this.togglePause(false),
      onRestart: () => this.restart(),
      onAgain: () => this.restart(),
    });

    this.cameraRig = new CameraRig(this.camera, this.car);
    this.input = new Input({
      onCamera: () => this.toggleCamera(),
      onItem: () => this.useItem(),
      onChoice: (i) => this.answerQuiz(i),
      onReset: () => this.recover(),
      onPause: () => this.togglePause(),
      onMute: () => this.toggleMute(),
    });

    this.car.onOffroad = () => {
      this.hud.showToast('트랙 이탈! 속도가 줄어듭니다', 'warn', 1500);
      this.cameraRig.addShake(0.25);
    };
    this.car.onWallHit = () => {
      this.cameraRig.addShake(0.5);
      this.hud.flashOverlay('danger', 260);
    };
    this.car.onFinish = () => this.finish();

    this._menuAngle = 0;
    this._bindResize();
    this._bindVisibility();

    // 시작 화면용 카메라 위치
    this._updateMenuCamera(0);

    this.hud.setHudVisible(false);
    this.hud.setItems(this.items, this.car);
    this.hud.hideLoading();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);

    // 디버그/스크린샷용 핸들
    window.__racing = this;

    if (this._params.get('view') === 'first') this.cameraRig.setMode('first');
    if (this._params.get('view') === 'third') this.cameraRig.setMode('third');
    if (this._params.get('auto') === '1') {
      setTimeout(() => this.begin(true), 250);
    }
  }

  // ── 상태 전환 ────────────────────────────────────────────
  begin(skipLoading = false) {
    if (this.state !== 'menu' && this.state !== 'finished') return;
    this.audio.init();
    this.audio.resume();
    this.hud.showStart(false);
    this.hud.hideResult();
    this.hud.setHudVisible(true);
    this.startCountdown();
  }

  startCountdown() {
    this.state = 'countdown';
    this.countdownT = 3.9;
    this.lastCountdownBeep = -1;
    this._lastCountdown = null;
    this.raceTime = 0;
    this.quiz.reset();
    this.car.reset();
    this.rivals.reset();
    this.pickups.reset();
    this.items.reset();
    this.hud.hideQuiz();
    this.hud.showPause(false);
    this.hud.showCountdown('3');
    this.cameraRig.setMode(this.cameraRig.mode);
    this.hud.pushEvent('3바퀴 · 폭탄 퀴즈를 피해 결승선까지!');
  }

  restart() {
    this.hud.hideResult();
    this.startCountdown();
  }

  togglePause(force = null) {
    if (this.state === 'racing' && force !== false) {
      this.state = 'paused';
      this.hud.showPause(true);
      this.audio.updateEngine(0, false, false);
    } else if (this.state === 'paused' && force !== true) {
      this.state = 'racing';
      this.hud.showPause(false);
    }
  }

  toggleCamera() {
    const mode = this.cameraRig.toggle();
    this.hud.showToast(mode === 'first' ? '1인칭 시점' : '3인칭 시점', '', 1200);
  }

  toggleMute() {
    const muted = !this.audio.muted;
    this.audio.setMuted(muted);
    this.quiz.setVoiceEnabled(!muted);
    this.hud.showToast(muted ? '소리 끔' : '소리 켬', '', 1200);
  }

  useItem() {
    if (this.state !== 'racing') return;
    const result = this.items.use();
    if (!result.ok && result.message) this.hud.showToast(result.message, 'warn', 1500);
    else if (result.ok) {
      if (result.type === 'boost') this.effects.pickup(this.car.group.position, 0xffb44d);
      this.hud.pushEvent(result.message);
    }
    this.hud.setItems(this.items, this.car);
  }

  answerQuiz(index) {
    if (this.state !== 'racing' || !this.quiz.active) return;
    const result = this.quiz.submit(index);
    if (result) this.hud.setItems(this.items, this.car);
  }

  recover() {
    if (this.state !== 'racing') return;
    const s = this.track.sampleAt(this.car.progress);
    this.car.position.copy(s.p).addScaledVector(s.l, 0);
    this.car.lateral = 0;
    this.car.hintIndex = s.index;
    this.car.speed = Math.min(this.car.speed, CONFIG.cruiseSpeed * 0.6);
    this.car.stunTimer = 0;
    this.hud.showToast('트랙으로 복귀했습니다', 'good', 1400);
  }

  swapWithAhead() {
    const rival = this.rivals.findAhead(this.car.raceDistance);
    if (!rival) return { ok: false, message: '바로 앞 상대가 없어요 (1위는 사용 불가)' };

    const myDist = this.car.raceDistance;
    const theirDist = rival.raceDistance;

    // 두 사람의 (랩+진행도)를 맞바꾼다
    this.car.setProgress(theirDist - Math.floor(theirDist), Math.floor(theirDist));
    rival.setProgress(myDist - Math.floor(myDist), Math.floor(myDist));

    this.effects.pickup(this.car.group.position, 0xff3ea5);
    this.hud.flashOverlay('boost', 380);
    this.cameraRig.addShake(0.7);
    this.audio.boost();
    return { ok: true, message: `${rival.name}와(과) 위치 교환!` };
  }

  // ── 퀴즈 이벤트 ─────────────────────────────────────────
  _onQuizEvent(e) {
    if (e.type === 'start') {
      this.hud.showQuiz(e.question, e.timeLimit);
      this.hud.setQuizSlot('폭탄 퀴즈! 10초 안에 정답', 1, true);
      this.hud.pushEvent('폭탄 퀴즈 — 숫자 1~4로 정답 제출');
      this.audio.countdown(true);
      this.rivals.triggerQuiz();
    } else if (e.type === 'resolve') {
      this.hud.resolveQuiz(e);
      this.hud.setQuizSlot(e.correct ? '정답!' : '오답 — 폭발!', 0, !e.correct);
      if (e.correct) {
        this.audio.correct();
        this._applyStreakBonus(e.streak);
      } else {
        this.audio.wrong();
        this.audio.explosion();
        this.car.stun(CONFIG.quizStopTime);
        this.effects.explosion(this.car.group.position);
        this.hud.flashOverlay('danger', 700);
        this.hud.pushEvent(`${this.car.name} 폭발! ${CONFIG.quizStopTime}초 정지`);
        this.cameraRig.addShake(1.25);
      }
    } else if (e.type === 'end') {
      this.hud.hideQuiz();
      this.hud.setQuizSlot('다음 퀴즈 준비', 0, false);
    }
  }

  _applyStreakBonus(streak) {
    const tier = CONFIG.streakTiers.find((t) => t.count === streak);
    if (!tier) return;
    this.car.applyBoost(tier.boost, 1.12);
    this.hud.showToast(`${streak}연속 정답! ${tier.boost}초 부스트 🚀`, 'good', 2200);
    this.hud.pushEvent(`${streak}연속 정답 보너스 +${tier.boost}초`);
  }

  // ── 프레임 루프 ─────────────────────────────────────────
  _loop(now) {
    requestAnimationFrame(this._loop);
    let dt = (now - this._lastTimestamp) / 1000;
    this._lastTimestamp = now;
    if (dt > 0.08) dt = 0.08;
    if (!isFinite(dt) || dt <= 0) dt = 0.016;
    this._frame++;

    this._updateFps(dt);

    if (this.state === 'menu') {
      this._updateMenuCamera(dt);
      this.effects.update(dt);
      this.sceneRig.followShadow(this.car.group.position);
      this.sceneRig.render(dt);
      return;
    }

    if (this.state === 'paused') {
      this.sceneRig.render(dt);
      return;
    }

    if (this.state === 'countdown') {
      this.countdownT -= dt;
      const display = this.countdownT > 2.9 ? '3' : this.countdownT > 1.9 ? '2' : this.countdownT > 0.9 ? '1' : 'GO!';
      if (display !== this._lastCountdown) {
        this._lastCountdown = display;
        this.hud.showCountdown(display);
        this.audio.countdown(display === 'GO!');
      }
      if (this.countdownT <= 0) {
        this.state = 'racing';
        this.hud.hideCountdown();
        this.quiz.start(0);
        this.hud.pushEvent('레이스 시작!');
      }
      // 출발 직전 미세한 엔진 회전
      this.car.update(dt, { steer: 0 }, false);
      this.cameraRig.update(dt, 0);
      this._updateHudStatic();
      this.sceneRig.render(dt);
      return;
    }

    this._updateRace(dt);
    this.sceneRig.render(dt);
  }

  _updateRace(dt) {
    const racing = this.state === 'racing';
    if (racing) this.raceTime += dt;

    const input = { steer: this.input.steer };
    this.car.update(dt, input, racing);
    this.rivals.update(dt, this.car.raceDistance);

    // 랩 변화 알림
    if (this.car.lap !== this._lastLap) {
      this._lastLap = this.car.lap;
      if (this.car.lap > 0 && this.car.lap < CONFIG.laps) {
        this.audio.lap();
        this.hud.showToast(
          this.car.lap === CONFIG.laps - 1 ? '마지막 바퀴!' : `LAP ${this.car.lap + 1} / ${CONFIG.laps}`,
          'good',
          1800
        );
        this.hud.pushEvent(this.car.lap === CONFIG.laps - 1 ? '마지막 바퀴 진입!' : `${this.car.lap + 1}바퀴째 시작`);
      }
    }

    if (racing) {
      this.quiz.update(dt, this.raceTime);
      this.pickups.update(dt, this.car, (type) => {
        const ok = this.items.grant(type);
        if (!ok) this.hud.showToast('아이템 슬롯이 가득 찼어요', 'warn', 1400);
        else this.hud.pushEvent(`${this.car.name} · ${ITEM_TYPES[type].name} 획득`);
        this.audio.pickup();
      });
    }

    // 이펙트
    if (this.car.isBoosting) {
      this.effects.boostTrail(this.car.group.position, new THREE.Vector3(Math.sin(this.car.yaw), 0, Math.cos(this.car.yaw)));
      if (this.cameraRig.shake < 0.12) this.cameraRig.addShake(0.06);
    }
    if (this.car.offroad && Math.abs(this.car.speed) > 6) {
      this.effects.dust(this.car.group.position, new THREE.Vector3(Math.sin(this.car.yaw), 0, Math.cos(this.car.yaw)));
    }
    for (const r of this.rivals.rivals) {
      if (r.finished && !r.finishTime) r.finishTime = this.raceTime;
    }
    this.effects.update(dt);

    // 카메라
    const speedRatio = this.car.speed / CONFIG.cruiseSpeed;
    this.cameraRig.update(dt, speedRatio);
    this.sceneRig.followShadow(this.car.group.position);

    // HUD
    this._updateHudStatic();

    if (this.quiz.active) {
      this.hud.updateQuizTick(this.quiz.timeLeft, CONFIG.quizTimeLimit);
      const ratio = this.quiz.timeLeft / CONFIG.quizTimeLimit;
      this.hud.setQuizSlot(`폭탄 퀴즈! ${Math.ceil(this.quiz.timeLeft)}초`, ratio, true);
    } else if (this.quiz.state === 'idle') {
      const remain = Math.max(0, this.quiz.nextAt - this.raceTime);
      this.hud.setQuizSlot(`다음 퀴즈까지 ${Math.ceil(remain)}초`, 1 - Math.min(1, remain / CONFIG.quizInterval), false);
    }

    // 엔진음
    this.audio.updateEngine(speedRatio, this.car.isBoosting, racing && this.car.stunTimer <= 0);

    // 자동 성능 조정
    if (!this._fpsChecked && this._fpsFrames > 240 && this._fpsAcc / this._fpsFrames < 42) {
      if (this.sceneRig.lowerQuality()) {
        this._fpsChecked = true;
        this.hud.showToast('성능에 맞춰 해상도를 조정했습니다', '', 1800);
      }
    }
  }

  _updateHudStatic() {
    const rank = this._rank();
    this.hud.setLap(Math.max(1, Math.min(this.car.lap + 1, CONFIG.laps)), CONFIG.laps);
    this.hud.setTimer(this.raceTime);
    this.hud.setRank(rank, CONFIG.totalRacers);
    this.hud.setStreak(this.quiz.streak);
    this.hud.setSpeed(this.car.kmh, this.car.isBoosting);
    this.hud.setItems(this.items, this.car);
    this.hud.drawSpeedo(this.car.kmh, this.car.isBoosting);
    this.hud.drawMinimap(
      { x: this.car.group.position.x, z: this.car.group.position.z, yaw: this.car.yaw },
      this.rivals.rivals.map((r) => ({
        x: r.group.position.x,
        z: r.group.position.z,
        color: r.cssColor,
      }))
    );
  }

  _rank() {
    const all = [
      { d: this.car.raceDistance, me: true },
      ...this.rivals.rivals.map((r) => ({ d: r.raceDistance, me: false })),
    ];
    all.sort((a, b) => b.d - a.d);
    return all.findIndex((x) => x.me) + 1;
  }

  finish() {
    if (this.state === 'finished') return;
    this.state = 'finished';
    this.hud.hideQuiz();
    this.audio.updateEngine(0, false, false);
    this.hud.showToast('결승선 통과!', 'good', 2200);

    const entries = [
      { name: this.car.name, me: true, finished: true, time: this.raceTime, distance: this.car.raceDistance, accuracy: this.quiz.accuracy },
      ...this.rivals.rivals.map((r) => ({
        name: `AI · ${r.name}`,
        me: false,
        finished: r.lap >= CONFIG.laps,
        time: r.finishTime || null,
        distance: r.raceDistance,
        accuracy: r.accuracy,
      })),
    ];
    entries.sort((a, b) => {
      if (a.finished && b.finished) return a.time - b.time;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.distance - a.distance;
    });

    const myRank = entries.findIndex((e) => e.me) + 1;
    const rows = entries.map((e, i) => ({
      rank: i + 1,
      name: e.name,
      time: e.finished ? fmt(e.time) : '—',
      accuracy: e.accuracy === null ? '—' : `${e.accuracy}%`,
      me: e.me,
    }));

    this.hud.showResult({
      title: myRank === 1 ? '우승!' : `${myRank}위 완주`,
      sub: `기록 ${fmt(this.raceTime)} · 퀴즈 정답률 ${this.quiz.accuracy === null ? '—' : this.quiz.accuracy + '%'} · 최고 ${this.quiz.bestStreak}연속`,
      rows,
    });
  }

  // ── 메뉴 카메라 ─────────────────────────────────────────
  _updateMenuCamera(dt) {
    this._menuAngle += dt * 0.12;
    const target = this.car.group.position;
    const r = 12.5;
    const x = target.x + Math.cos(this._menuAngle) * r;
    const z = target.z + Math.sin(this._menuAngle) * r;
    this.camera.position.set(x, 4.1 + Math.sin(this._menuAngle * 0.7) * 0.8, z);
    this.camera.lookAt(target.x, 1.15, target.z);
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
  }

  _updateFps(dt) {
    this._fpsAcc += 1 / dt;
    this._fpsFrames++;
    if (this._fpsFrames > 100) {
      this._fpsAcc = this._fpsAcc * 0.5;
      this._fpsFrames = Math.floor(this._fpsFrames * 0.5);
    }
  }

  _bindResize() {
    window.addEventListener('resize', () => {
      this.sceneRig.resize();
      this.effects.points.material.uniforms.scale.value = window.innerHeight / 2;
    });
  }

  _bindVisibility() {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'racing') this.togglePause(true);
    });
  }
}
