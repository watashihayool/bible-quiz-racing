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
import { ItemSystem, ITEM_TYPES, ITEM_KEYS } from './items.js';
import { GameAudio } from './audio.js';
import { LobbyController } from './lobby.js';
import { PodiumStage } from './podium.js';
import { room } from '../net/index.js';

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
    this.podium = new PodiumStage(this.scene);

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
      onItemUse: (rival, itemName) => {
        this.hud?.pushEvent(`${rival.name} · ${itemName} 사용!`);
      },
    });
    this.pickups = new PickupField({ scene: this.scene, track: this.track, effects: this.effects });
    this.pickups.group.visible = false;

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

    this.car.onFinish = () => this.finish();

    this._slipstreamT = 0;
    this._bumpCooldown = 0;
    this._menuAngle = 0.55;
    this._menuDragging = false;
    this._menuLastX = 0;
    this.isMultiplayer = false;
    this.isHostSpectator = false;
    this.remoteCars = new Map();
    this._netSyncT = 0;

    // 완주 대기/관전 · 1등 슬로우모션 리플레이 상태
    this._replayBuffer = [];
    this._replaySnapT = 0;
    this._winnerId = null;
    this._winnerName = '';
    this._winnerCrossedAt = null;
    this._winnerReplay = null;
    this._replayPlayT = 0;
    this._replayCut = 0;
    this._replayBurstDone = false;
    this._replayCutJustChanged = true;
    this._spectateIndex = -1; // -1 = 내 차
    this._spectateList = [];
    this._waitTimeoutT = 0;
    this._bindSpectateUI();
    this._bindMenuDrag();
    this._bindResize();
    this._bindVisibility();

    this.lobby = new LobbyController(this);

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
    if (this.state !== 'menu' && this.state !== 'custom' && this.state !== 'finished' && this.state !== 'podium') return;
    this.audio.init();
    this.audio.resume();
    this.hud.showStart(false);
    this.hud.hideResult();
    this.hud.setHudVisible(true);
    this.startCountdown();
  }

  setMenuMode(mode) {
    if (this.state === 'menu' || this.state === 'custom') {
      this.state = mode === 'custom' ? 'custom' : 'menu';
    }
  }

  startCountdown() {
    this.state = 'countdown';
    this.countdownT = 3.9;
    this.lastCountdownBeep = -1;
    this._lastCountdown = null;
    this.raceTime = 0;
    this.quiz.reset();
    this.car.reset();
    this.car.finishedAt = null;
    this.rivals.reset();
    this.pickups.reset();
    this.items.reset();
    this.podium.hide();
    this._replayBuffer = [];
    this._replaySnapT = 0;
    this._winnerId = null;
    this._winnerName = '';
    this._winnerCrossedAt = null;
    this._winnerReplay = null;
    this._replayPlayT = 0;
    this._spectateIndex = -1;
    this._waitTimeoutT = 0;
    this._showSpectateBar(false);
    this._showReplayBanner(false);
    this._slipstreamT = 0;
    this._bumpCooldown = 0;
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
      this.rivals.triggerQuiz();
    } else if (e.type === 'resolve') {
      this.hud.resolveQuiz(e);
      this.hud.setQuizSlot(e.correct ? '정답! 아이템 지급' : '오답 — 폭발!', 0, !e.correct);
      if (e.correct) {
        this._applyStreakBonus(e.streak);
        const type = ITEM_KEYS[Math.floor(Math.random() * ITEM_KEYS.length)];
        const granted = this.items.grant(type);
        if (!granted) {
          this.items.slots.shift();
          this.items.slots.push(type);
          this.hud.showToast(`아이템 교체 · ${ITEM_TYPES[type].name}`, 'good', 1400);
        }
        this.hud.setItems(this.items, this.car);
        this.hud.pushEvent(`퀴즈 정답 · ${ITEM_TYPES[type].name} 획득!`);
      } else {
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

    if (this.state === 'menu' || this.state === 'custom') {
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

    if (this.state === 'podium') {
      this.podium.update(dt, this.camera);
      this.sceneRig.followShadow(this.podium.origin);
      this.sceneRig.render(dt);
      return;
    }

    if (this.state === 'slowmo_replay') {
      this._updateSlowmoReplay(dt);
      this.sceneRig.render(dt);
      return;
    }

    this._updateRace(dt);
    this.sceneRig.render(dt);
  }

  _updateRace(dt) {
    const racing = this.state === 'racing';
    const waiting = this.state === 'waiting_finish';
    if (racing || waiting) this.raceTime += dt;

    if (racing) {
      const input = { steer: this.input.steer };
      this.car.update(dt, input, true);
    } else if (waiting) {
      // 완주 후 내 차는 부드럽게 감속 정차
      this.car.speed *= Math.exp(-3.2 * dt);
      if (this.car.speed < 0.3) this.car.speed = 0;
      this.car.update(dt, { steer: 0 }, false);
    }
    this.rivals.update(dt, this.car.raceDistance);

    if (racing) {
      this._resolveCarCollisions(dt);
      this._updateBoostPads(dt);
      this._updateSlipstream(dt);
    }
    this._smoothRemoteCars(dt);
    this.world.update?.(dt);

    // 1등 결승선 통과 감지 + 슬로우모션 리플레이 버퍼 기록
    this._recordReplayFrame(dt);
    this._checkWinnerCrossed();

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

    // 카메라 (관전 중이면 선택된 선수 카메라, 아니면 내 차)
    const speedRatio = this.car.speed / CONFIG.cruiseSpeed;
    if (waiting && this._spectateIndex >= 0) {
      this._updateSpectateCamera(dt);
    } else {
      this.cameraRig.update(dt, speedRatio);
      this.sceneRig.followShadow(this.car.group.position);
    }

    if (waiting) {
      this._waitTimeoutT += dt;
      this._updateSpectateStatus();
      if (this._checkAllFinished() || this._waitTimeoutT > 24) {
        this._startSlowmoReplay();
      }
    }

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
    this.audio.updateEngine(speedRatio, this.car.isBoosting, racing && this.car.stunTimer <= 0 && !this.isHostSpectator);

    // 온라인 멀티플레이 상태 전송 (10Hz)
    if (racing && this.isMultiplayer && !this.isHostSpectator) {
      this._netSyncT += dt;
      if (this._netSyncT >= 0.1) {
        this._netSyncT = 0;
        room.sendState({
          lap: Math.max(0, this.car.lap),
          progress: this.car.progress,
          lateral: this.car.lateral,
          speed: this.car.speed,
          yaw: this.car.yaw,
        }).catch(() => {});
      }
    }

    // 자동 성능 조정
    if (!this._fpsChecked && this._fpsFrames > 240 && this._fpsAcc / this._fpsFrames < 42) {
      if (this.sceneRig.lowerQuality()) {
        this._fpsChecked = true;
        this.hud.showToast('성능에 맞춰 해상도를 조정했습니다', '', 1800);
      }
    }
  }

  // ── 차체끼리 물리 충돌(범핑) ─────────────────────────────
  _resolveCarCollisions(dt) {
    if (this._bumpCooldown > 0) this._bumpCooldown -= dt;
    const minDist = 3.35;
    const minDist2 = minDist * minDist;

    // 1) 플레이어 ↔ AI 충돌
    for (const r of this.rivals.rivals) {
      if (!r.group.visible) continue;
      const rx = r.group.position.x;
      const rz = r.group.position.z;
      const dx = this.car.position.x - rx;
      const dz = this.car.position.z - rz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 0.0001 && d2 < minDist2) {
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        const overlap = minDist - d;

        // 확실한 위치 분리 (뚫고 지나가지 않게) + 펜스 밖 이탈 방지
        this.car.position.x += nx * overlap * 0.85;
        this.car.position.z += nz * overlap * 0.85;
        this.car.clampToTrack?.();

        const s = this.track.sampleAt(this.car.progress);
        const latPush = nx * s.l.x + nz * s.l.z;
        const alongPush = nx * s.t.x + nz * s.t.z;

        this.car._wallRoll = THREE.MathUtils.clamp(-latPush * 0.22, -0.22, 0.22);
        this.car.yaw -= latPush * 0.055;
        if (alongPush < -0.35 && this.car.speed > r.speed) {
          // 뒤에서 추돌한 경우: 내 차는 살짝 감속하고 앞차는 앞으로 밀림
          this.car.speed = Math.max(14, r.speed * 0.88);
          r.applyBump(-latPush * overlap * 1.8, 6.0);
        } else {
          this.car.speed = Math.max(14, this.car.speed + alongPush * 3.0 - 2.0);
          r.applyBump(-latPush * overlap * 1.8, -alongPush * 2.5);
        }

        if (this._bumpCooldown <= 0) {
          this._bumpCooldown = 0.22;
          this.cameraRig.addShake(0.28);
          this.effects.dust(
            new THREE.Vector3((this.car.position.x + rx) * 0.5, this.car.group.position.y + 0.5, (this.car.position.z + rz) * 0.5),
            this.car.forward
          );
          this.audio.pickup?.();
        }
      }
    }

    // 1-b) 플레이어 ↔ 멀티플레이 원격 차량 충돌
    if (this.isMultiplayer && !this.isHostSpectator) {
      for (const rc of this.remoteCars.values()) {
        const rx = rc.group.position.x;
        const rz = rc.group.position.z;
        const dx = this.car.position.x - rx;
        const dz = this.car.position.z - rz;
        const d2 = dx * dx + dz * dz;
        if (d2 > 0.0001 && d2 < minDist2) {
          const d = Math.sqrt(d2);
          const nx = dx / d;
          const nz = dz / d;
          const overlap = minDist - d;
          this.car.position.x += nx * overlap * 0.9;
          this.car.position.z += nz * overlap * 0.9;
          this.car.clampToTrack?.();
          const s = this.track.sampleAt(this.car.progress);
          const latPush = nx * s.l.x + nz * s.l.z;
          const alongPush = nx * s.t.x + nz * s.t.z;
          this.car._wallRoll = THREE.MathUtils.clamp(-latPush * 0.22, -0.22, 0.22);
          this.car.yaw -= latPush * 0.055;
          this.car.speed = Math.max(14, this.car.speed + alongPush * 2.5 - 2.2);
          if (this._bumpCooldown <= 0) {
            this._bumpCooldown = 0.22;
            this.cameraRig.addShake(0.26);
            this.effects.dust(
              new THREE.Vector3((this.car.position.x + rx) * 0.5, this.car.group.position.y + 0.5, (this.car.position.z + rz) * 0.5),
              this.car.forward
            );
            this.audio.pickup?.();
          }
        }
      }
    }

    // 2) AI ↔ AI 충돌
    const list = this.rivals.rivals;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const dx = a.group.position.x - b.group.position.x;
        const dz = a.group.position.z - b.group.position.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 0.0001 && d2 < minDist2) {
          const d = Math.sqrt(d2);
          const overlap = minDist - d;
          const s = this.track.sampleAt(a.progress);
          const latPush = (dx / d) * s.l.x + (dz / d) * s.l.z;
          a.applyBump(latPush * overlap * 0.9, 0);
          b.applyBump(-latPush * overlap * 0.9, 0);
        }
      }
    }
  }

  // ── 도로 위 부스트(가속) 발판 ────────────────────────────
  _updateBoostPads(dt) {
    if (!this.track.boostPads) return;
    for (const pad of this.track.boostPads) {
      if (pad.cooldown > 0) {
        pad.cooldown -= dt;
        continue;
      }
      const dx = this.car.position.x - pad.position.x;
      const dz = this.car.position.z - pad.position.z;
      if (dx * dx + dz * dz < pad.radius * pad.radius) {
        pad.cooldown = 2.0;
        this.car.applyBoost(1.6, 1.28);
        this.effects.pickup(pad.position, '#38bdf8');
        this.cameraRig.addShake(0.2);
        this.audio.boost();
        this.hud.showToast('가속 발판! ⚡', 'good', 1100);
      }
    }
  }

  // ── 슬립스트림 (앞차 뒤 추격 가속) ───────────────────────
  _updateSlipstream(dt) {
    if (this.car.stunTimer > 0) {
      this._slipstreamT = 0;
      return;
    }
    let drafting = false;
    const fwd = this.car.forward;
    for (const r of this.rivals.rivals) {
      const dx = r.group.position.x - this.car.position.x;
      const dz = r.group.position.z - this.car.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 4.2 && dist < 18) {
        const dot = (dx * fwd.x + dz * fwd.z) / dist;
        if (dot > 0.92) {
          drafting = true;
          break;
        }
      }
    }
    if (drafting) {
      this._slipstreamT += dt;
      if (this._slipstreamT > 1.8) {
        this._slipstreamT = 0;
        this.car.applyBoost(1.4, 1.18);
        this.hud.showToast('슬립스트림 가속! 💨', 'good', 1200);
      }
    } else {
      this._slipstreamT = Math.max(0, this._slipstreamT - dt * 1.5);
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
    if (this.state === 'waiting_finish' || this.state === 'slowmo_replay' || this.state === 'podium' || this.state === 'finished') return;
    this.car.finishedAt = this.raceTime;
    this.hud.hideQuiz();
    this.audio.updateEngine(0, false, false);
    this.hud.showToast('결승선 통과! 다른 레이서를 기다리는 중…', 'good', 2200);

    if (this.isMultiplayer && !this.isHostSpectator) {
      room.sendState({
        lap: CONFIG.laps,
        progress: this.car.progress,
        lateral: this.car.lateral,
        speed: 0,
        yaw: this.car.yaw,
        finishedAt: this.raceTime,
      }).catch(() => {});
    }

    if (this._checkAllFinished()) {
      this._startSlowmoReplay();
    } else {
      this.state = 'waiting_finish';
      this._spectateIndex = -1;
      this._waitTimeoutT = 0;
      this._showSpectateBar(true);
      this._updateSpectateStatus();
    }
  }

  _bindSpectateUI() {
    document.getElementById('btn-spec-prev')?.addEventListener('click', () => this._cycleSpectate(-1));
    document.getElementById('btn-spec-me')?.addEventListener('click', () => {
      this._spectateIndex = -1;
      this._updateSpectateStatus();
    });
    document.getElementById('btn-spec-next')?.addEventListener('click', () => this._cycleSpectate(1));
    document.getElementById('btn-replay-skip')?.addEventListener('click', () => {
      if (this.state === 'slowmo_replay') {
        this._showReplayBanner(false);
        this._enterPodium();
      }
    });
  }

  _bindMenuDrag() {
    const onDown = (clientX) => {
      if (this.state !== 'menu' && this.state !== 'custom') return;
      this._menuDragging = true;
      this._menuLastX = clientX;
    };
    const onMove = (clientX) => {
      if (!this._menuDragging) return;
      const dx = clientX - this._menuLastX;
      this._menuLastX = clientX;
      this._menuAngle -= dx * 0.012;
    };
    const onUp = () => { this._menuDragging = false; };
    this.canvas.addEventListener('pointerdown', (e) => onDown(e.clientX));
    window.addEventListener('pointermove', (e) => onMove(e.clientX));
    window.addEventListener('pointerup', onUp);
  }

  _showSpectateBar(show) {
    const bar = document.getElementById('spectate-bar');
    if (bar) bar.hidden = !show;
  }

  _showReplayBanner(show, winnerName = '', cutText = '') {
    const banner = document.getElementById('replay-banner');
    const letterbox = document.getElementById('replay-letterbox');
    if (letterbox) letterbox.hidden = !show;
    if (!banner) return;
    banner.hidden = !show;
    const el = document.getElementById('replay-winner');
    const cutEl = document.getElementById('replay-cut');
    if (el && winnerName) el.textContent = `${winnerName} 1등 골인!`;
    if (cutEl) cutEl.textContent = cutText || '';
  }

  _getSpectateTargets() {
    if (this.isMultiplayer) {
      return [...this.remoteCars.values()].map((rc) => ({
        name: rc.name,
        car: rc,
        finished: rc.lap >= CONFIG.laps,
      }));
    }
    return this.rivals.rivals.map((r) => ({
      name: `AI · ${r.name}`,
      car: r,
      finished: r.lap >= CONFIG.laps,
    }));
  }

  _cycleSpectate(dir) {
    const list = this._getSpectateTargets();
    if (!list.length) return;
    if (this._spectateIndex < 0) {
      this._spectateIndex = dir > 0 ? 0 : list.length - 1;
    } else {
      this._spectateIndex = (this._spectateIndex + dir + list.length) % list.length;
    }
    this._updateSpectateStatus();
  }

  _updateSpectateStatus() {
    const list = this._getSpectateTargets();
    const doneCount = (this.car.finishedAt ? 1 : 0) + list.filter((x) => x.finished).length;
    const totalCount = (this.isHostSpectator ? 0 : 1) + list.length;
    const statusEl = document.getElementById('spectate-status');
    const targetEl = document.getElementById('spectate-target');
    if (statusEl) statusEl.textContent = `🏁 완주 대기 중 (${doneCount} / ${totalCount}명 완주)`;
    if (targetEl) {
      if (this._spectateIndex < 0 || !list[this._spectateIndex]) {
        targetEl.textContent = '내 차 대기 화면';
      } else {
        targetEl.textContent = `관전 중: ${list[this._spectateIndex].name}`;
      }
    }
  }

  _updateSpectateCamera(dt) {
    const list = this._getSpectateTargets();
    const target = list[this._spectateIndex]?.car;
    if (!target) {
      this.cameraRig.update(dt, 0);
      return;
    }
    const pos = target.group.position;
    const yaw = target.yaw ?? target.group.rotation.y;
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const desired = pos.clone().add(new THREE.Vector3(0, 3.2, 0)).addScaledVector(fwd, -7.4);
    const look = pos.clone().add(new THREE.Vector3(0, 1.35, 0)).addScaledVector(fwd, 10);
    this.camera.position.lerp(desired, 1 - Math.exp(-8 * dt));
    this.camera.lookAt(look);
    this.sceneRig.followShadow(pos);
  }

  _checkAllFinished() {
    if (this.isMultiplayer) {
      const myDone = this.isHostSpectator || !!this.car.finishedAt;
      const remotesDone = [...this.remoteCars.values()].every((rc) => rc.lap >= CONFIG.laps);
      return myDone && remotesDone;
    }
    return !!this.car.finishedAt && this.rivals.rivals.every((r) => r.lap >= CONFIG.laps);
  }

  _allRacersSnapshot() {
    const out = [];
    if (!this.isHostSpectator) {
      out.push({
        id: 'me',
        name: this.car.name,
        car: this.car,
        pos: this.car.group.position.clone(),
        yaw: this.car.yaw,
        wheelSpin: this.car.wheelSpin,
        lap: this.car.lap,
      });
    }
    if (this.isMultiplayer) {
      for (const [uid, rc] of this.remoteCars.entries()) {
        out.push({
          id: uid,
          name: rc.name,
          car: rc,
          pos: rc.group.position.clone(),
          yaw: rc.yaw,
          wheelSpin: rc.wheelSpin,
          lap: rc.lap,
        });
      }
    } else {
      for (const r of this.rivals.rivals) {
        out.push({
          id: `ai_${r.name}`,
          name: `AI · ${r.name}`,
          car: r,
          pos: r.group.position.clone(),
          yaw: r.yaw ?? r.group.rotation.y,
          wheelSpin: r.wheelSpin,
          lap: r.lap,
        });
      }
    }
    return out;
  }

  _recordReplayFrame(dt) {
    this._replaySnapT += dt;
    if (this._replaySnapT < 0.016) return;
    this._replaySnapT = 0;

    const snap = {
      t: this.raceTime,
      cars: this._allRacersSnapshot().map((c) => ({
        id: c.id,
        pos: c.pos,
        yaw: c.yaw,
        wheelSpin: c.wheelSpin,
      })),
    };
    this._replayBuffer.push(snap);
    if (this._replayBuffer.length > 480) this._replayBuffer.shift();

    // 1등 도착 3.0초 전 ~ 통과 0.85초 후까지 저장
    if (this._winnerCrossedAt !== null && !this._winnerReplay && this.raceTime - this._winnerCrossedAt >= 0.85) {
      const fromT = this._winnerCrossedAt - 3.0;
      const sliced = this._replayBuffer.filter((f) => f.t >= fromT);
      this._winnerReplay = sliced.length >= 10 ? sliced : this._replayBuffer.slice(-240);
    }
  }

  _checkWinnerCrossed() {
    if (this._winnerId !== null) return;
    for (const c of this._allRacersSnapshot()) {
      if (c.lap >= CONFIG.laps) {
        this._winnerId = c.id;
        this._winnerName = c.name;
        this._winnerCrossedAt = this.raceTime;
        break;
      }
    }
  }

  _getReplayCutSpec(cutIdx) {
    const frames = this._winnerReplay;
    const startT = frames[0].t;
    const endT = frames[frames.length - 1].t;
    const crossT = this._winnerCrossedAt ?? (endT - 0.65);

    if (cutIdx === 0) {
      return {
        from: startT,
        to: Math.max(startT + 0.9, crossT - 0.35),
        speed: 0.76,
        label: 'CUT 1/3 · 드론 추격 앵글 (도착 3초 전)',
      };
    }
    if (cutIdx === 1) {
      return {
        from: Math.max(startT, crossT - 1.15),
        to: Math.min(endT, crossT + 0.65),
        speed: 0.22,
        label: 'CUT 2/3 · 결승선 초슬로우모션',
      };
    }
    return {
      from: Math.max(startT, crossT - 0.75),
      to: endT,
      speed: 0.34,
      label: 'CUT 3/3 · 오빗 클로즈업 하이라이트',
    };
  }

  _startSlowmoReplay() {
    this._showSpectateBar(false);
    this.hud.setHudVisible(false);
    this.audio.updateEngine(0, false, false);

    if (!this._winnerReplay && this._replayBuffer.length > 8) {
      const crossT = this._winnerCrossedAt ?? this._replayBuffer[this._replayBuffer.length - 1].t;
      const sliced = this._replayBuffer.filter((f) => f.t >= crossT - 3.0);
      this._winnerReplay = sliced.length >= 10 ? sliced : this._replayBuffer.slice(-240);
    }
    if (!this._winnerReplay || this._winnerReplay.length < 4) {
      this._enterPodium();
      return;
    }

    this.state = 'slowmo_replay';
    this._replayCut = 0;
    this._replayPlayT = 0;
    this._replayBurstDone = false;
    this._replayCutJustChanged = true;
    const spec = this._getReplayCutSpec(0);
    this._showReplayBanner(true, this._winnerName || '1위', spec.label);
  }

  _updateSlowmoReplay(dt) {
    const spec = this._getReplayCutSpec(this._replayCut);
    this._replayPlayT += dt * spec.speed;
    const frames = this._winnerReplay;
    const curT = spec.from + this._replayPlayT;

    if (curT >= spec.to) {
      if (this._replayCut < 2) {
        this._replayCut++;
        this._replayPlayT = 0;
        this._replayBurstDone = false;
        this._replayCutJustChanged = true;
        const nextSpec = this._getReplayCutSpec(this._replayCut);
        this._showReplayBanner(true, this._winnerName || '1위', nextSpec.label);
        return;
      }
      this._showReplayBanner(false);
      this._enterPodium();
      return;
    }

    // 가장 가까운 두 프레임 보간
    let f0 = frames[0];
    let f1 = frames[frames.length - 1];
    for (let i = 0; i < frames.length - 1; i++) {
      if (frames[i].t <= curT && frames[i + 1].t >= curT) {
        f0 = frames[i];
        f1 = frames[i + 1];
        break;
      }
    }
    const alpha = f1.t > f0.t ? (curT - f0.t) / (f1.t - f0.t) : 0;
    const racers = this._allRacersSnapshot();
    let winnerPos = null;
    let winnerYaw = 0;

    for (const r of racers) {
      const a = f0.cars.find((x) => x.id === r.id);
      const b = f1.cars.find((x) => x.id === r.id);
      if (a && b) {
        r.car.group.position.lerpVectors(a.pos, b.pos, alpha);
        let dy = b.yaw - a.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        r.car.group.rotation.y = a.yaw + dy * alpha;
        r.car.group.visible = true;
        if (r.car.wheels?.length && typeof a.wheelSpin === 'number' && typeof b.wheelSpin === 'number') {
          const spin = a.wheelSpin + (b.wheelSpin - a.wheelSpin) * alpha;
          for (const w of r.car.wheels) w.rotation.x = spin;
        }
        if (r.id === this._winnerId) {
          winnerPos = r.car.group.position.clone();
          winnerYaw = r.car.group.rotation.y;
          if (Math.random() < 0.45) {
            this.effects.boostTrail(winnerPos, new THREE.Vector3(Math.sin(winnerYaw), 0, Math.cos(winnerYaw)));
          }
        }
      }
    }

    if (winnerPos) {
      const fwd = new THREE.Vector3(Math.sin(winnerYaw), 0, Math.cos(winnerYaw));
      const side = new THREE.Vector3(Math.cos(winnerYaw), 0, -Math.sin(winnerYaw));
      const ratio = Math.min(1, Math.max(0, (curT - spec.from) / Math.max(0.1, spec.to - spec.from)));

      let camPos;
      let lookTarget = winnerPos.clone().add(new THREE.Vector3(0, 1.05, 0));
      let targetFov = 48;

      if (this._replayCut === 0) {
        // CUT 1: 헬리캠 드론 사선 추격 샷 (고공 → 저공 다이내믹 줌인)
        const angle = -0.75 + ratio * 1.15;
        const dist = 11.2 - ratio * 4.4;
        const height = 6.5 - ratio * 3.6;
        camPos = winnerPos.clone()
          .addScaledVector(fwd, -Math.cos(angle) * dist)
          .addScaledVector(side, Math.sin(angle) * dist)
          .add(new THREE.Vector3(0, height, 0));
        targetFov = 54 - ratio * 8;
      } else if (this._replayCut === 1) {
        // CUT 2: 결승선 노면 초저공 슬로우모션 트래킹
        const sideOff = 4.9 - ratio * 1.1;
        const fwdOff = 6.2 - ratio * 8.4;
        camPos = winnerPos.clone()
          .addScaledVector(fwd, fwdOff)
          .addScaledVector(side, sideOff)
          .add(new THREE.Vector3(0, 1.15 + Math.sin(ratio * Math.PI) * 0.45, 0));
        targetFov = 43;
        if (!this._replayBurstDone && this._winnerCrossedAt && curT >= this._winnerCrossedAt) {
          this._replayBurstDone = true;
          this.effects.pickup(winnerPos.clone().add(new THREE.Vector3(0, 1.2, 0)), 0xfacc15);
          this.effects.pickup(winnerPos.clone().addScaledVector(side, 2.2).add(new THREE.Vector3(0, 2.0, 0)), 0x38bdf8);
          this.effects.pickup(winnerPos.clone().addScaledVector(side, -2.2).add(new THREE.Vector3(0, 2.0, 0)), 0xf472b6);
          this.hud.flashOverlay('boost', 420);
        }
      } else {
        // CUT 3: 1등 카트를 반원으로 감싸 도는 오빗 클로즈업
        const orbit = -0.55 + ratio * 1.55;
        const dist = 6.6 - Math.sin(ratio * Math.PI) * 1.2;
        camPos = winnerPos.clone()
          .addScaledVector(fwd, Math.cos(orbit) * dist)
          .addScaledVector(side, Math.sin(orbit) * dist)
          .add(new THREE.Vector3(0, 1.75 + ratio * 0.5, 0));
        lookTarget = winnerPos.clone().add(new THREE.Vector3(0, 1.1, 0));
        targetFov = 42;
      }

      if (this._replayCutJustChanged) {
        this.camera.position.copy(camPos);
        this._replayCutJustChanged = false;
      } else {
        this.camera.position.lerp(camPos, 1 - Math.exp(-12 * dt));
      }

      this.camera.lookAt(lookTarget);
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
      this.effects.update(dt);
      this.sceneRig.followShadow(winnerPos);
    }
  }

  _enterPodium() {
    this.state = 'podium';
    this._showSpectateBar(false);
    this._showReplayBanner(false);
    this.hud.setHudVisible(false);

    const entries = [];
    if (!this.isHostSpectator) {
      entries.push({
        name: this.car.name,
        me: true,
        finished: !!this.car.finishedAt,
        time: this.car.finishedAt || this.raceTime,
        distance: this.car.raceDistance,
        accuracy: this.quiz.accuracy,
        color: this.car.color,
        bodyShape: this.car.bodyShape,
        character: this.car.character,
        accessory: this.car.accessory,
      });
    }
    if (this.isMultiplayer) {
      for (const rc of this.remoteCars.values()) {
        entries.push({
          name: rc.name,
          me: false,
          finished: rc.lap >= CONFIG.laps,
          time: rc.finishedAt || null,
          distance: rc.raceDistance,
          accuracy: null,
          color: rc.color,
          bodyShape: rc.bodyShape,
          character: rc.character,
          accessory: rc.accessory,
        });
      }
    } else {
      for (const r of this.rivals.rivals) {
        entries.push({
          name: `AI · ${r.name}`,
          me: false,
          finished: r.lap >= CONFIG.laps,
          time: r.finishTime || null,
          distance: r.raceDistance,
          accuracy: r.accuracy,
          color: r.color,
          bodyShape: r.bodyShape,
          character: r.character,
          accessory: r.accessory,
        });
      }
    }

    entries.sort((a, b) => {
      if (a.finished && b.finished) return a.time - b.time;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.distance - a.distance;
    });

    const top3 = entries.slice(0, 3).map((e, idx) => ({ ...e, rank: idx + 1 }));
    this.podium.build(top3);
    this.podium.update(0, this.camera);

    const myRank = entries.findIndex((e) => e.me) + 1;
    const rows = entries.map((e, i) => ({
      rank: i + 1,
      name: e.name,
      time: e.finished ? fmt(e.time) : '—',
      accuracy: e.accuracy === null ? '—' : `${e.accuracy}%`,
      me: e.me,
    }));

    this.hud.showResult({
      title: myRank === 1 ? '🏆 우승!' : myRank > 0 ? `${myRank}위 완주` : '경기 종료',
      sub: `기록 ${fmt(this.car.finishedAt || this.raceTime)} · 퀴즈 정답률 ${this.quiz.accuracy === null ? '—' : this.quiz.accuracy + '%'} · 최고 ${this.quiz.bestStreak}연속`,
      rows,
    });
  }

  // ── 메뉴/커마 카메라 (내 카트 & 캐릭터를 화면 왼쪽에 선명하게 클로즈업) ──
  _updateMenuCamera(dt) {
    if (!this._menuDragging) this._menuAngle += dt * 0.36;
    const target = this.car.group.position;
    const isCustom = this.state === 'custom';
    const r = isCustom ? 4.55 : 5.4;
    const x = target.x + Math.cos(this._menuAngle) * r;
    const z = target.z + Math.sin(this._menuAngle) * r;
    const camY = target.y + (isCustom ? 1.85 : 2.05) + Math.sin(this._menuAngle * 0.8) * 0.18;
    this.camera.position.set(x, camY, z);

    // 카트가 화면 왼쪽에 보이도록 카메라 시선점을 오른쪽으로 이동
    const toTargetX = target.x - x;
    const toTargetZ = target.z - z;
    const len = Math.hypot(toTargetX, toTargetZ) || 1;
    const rightX = -toTargetZ / len;
    const rightZ = toTargetX / len;
    const shift = window.innerWidth > 860 ? (isCustom ? 1.75 : 1.55) : 0;
    this.camera.lookAt(target.x + rightX * shift, target.y + 0.95, target.z + rightZ * shift);
    this.camera.fov = isCustom ? 48 : 50;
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
      if (document.hidden && this.state === 'racing' && !this.isMultiplayer) this.togglePause(true);
    });
  }

  // ── 커스터마이징 ──────────────────────────────────────────────
  setCustomization(opts) {
    this.car?.setCustomization(opts);
  }

  // ── 2단계: 온라인 멀티플레이 연동 ──────────────────────────────
  startMultiplayer({ isHost, myUid, players }) {
    this.isMultiplayer = true;
    this.isHostSpectator = !!isHost;
    this._netSyncT = 0;
    this.audio.init();
    this.audio.resume();
    this.hud.showStart(false);
    this.hud.hideResult();
    this.hud.setHudVisible(true);

    // 싱글 연습 AI는 숨기고 온라인 참가자 카트만 표시
    for (const r of this.rivals.rivals) r.group.visible = false;

    const me = players?.[myUid];
    if (me?.nickname) this.car.name = me.nickname;
    if (isHost) {
      this.car.group.visible = false;
      this.hud.pushEvent('운영자 관전 모드로 경기를 시작합니다!');
    } else {
      this.car.group.visible = true;
    }

    this.syncRemotePlayers(players, myUid);
    this.startCountdown();
  }

  syncRemotePlayers(players = {}, myUid = '') {
    const activeUids = new Set();
    for (const [uid, p] of Object.entries(players)) {
      if (uid === myUid) continue;
      activeUids.add(uid);
      let rc = this.remoteCars.get(uid);
      if (!rc) {
        const hex = parseInt(String(p.color || '#38bdf8').replace('#', ''), 16) || 0x38bdf8;
        rc = new Car({
          scene: this.scene,
          track: this.track,
          bodyColor: hex,
          accentColor: 0xffffff,
          isPlayer: false,
          name: p.nickname || '레이서',
          bodyShape: p.carId || 'classic',
          character: p.character || 'helmet',
          accessory: p.accessory || 'none',
        });
        rc.targetProgress = Number(p.progress || 0.986);
        rc.targetLap = Number(p.lap || 0);
        rc.targetLateral = Number(p.lateral || 0);
        rc.targetYaw = typeof p.yaw === 'number' ? p.yaw : rc.yaw;
        rc.targetSpeed = Number(p.speed || 0);
        rc.lateral = rc.targetLateral;
        rc.setProgress(rc.targetProgress, rc.targetLap);
        this.remoteCars.set(uid, rc);
      } else {
        rc.targetProgress = Number(p.progress || 0.986);
        rc.targetLap = Number(p.lap || 0);
        rc.targetLateral = Number(p.lateral || 0);
        rc.targetSpeed = Number(p.speed || 0);
        if (typeof p.yaw === 'number') rc.targetYaw = p.yaw;
        if (typeof p.finishedAt === 'number') rc.finishedAt = p.finishedAt;
      }
    }
    for (const [uid, rc] of this.remoteCars.entries()) {
      if (!activeUids.has(uid)) {
        this.scene.remove(rc.group);
        this.remoteCars.delete(uid);
      }
    }
  }

  _smoothRemoteCars(dt) {
    if (!this.isMultiplayer || this.remoteCars.size === 0) return;
    const k = Math.min(1, 14 * dt);
    for (const rc of this.remoteCars.values()) {
      const targetDist = (rc.targetLap ?? rc.lap) + (rc.targetProgress ?? rc.progress);
      const curDist = rc.lap + rc.progress;
      const diff = targetDist - curDist;
      if (Math.abs(diff) > 0.15) {
        rc.setProgress(rc.targetProgress, rc.targetLap);
      } else {
        const nextDist = curDist + diff * k;
        const lap = Math.floor(nextDist);
        const prog = nextDist - lap;
        rc.lateral += ((rc.targetLateral ?? rc.lateral) - rc.lateral) * k;
        rc.speed += ((rc.targetSpeed ?? rc.speed) - rc.speed) * k;
        rc.setProgress(prog, lap);
        if (typeof rc.targetYaw === 'number') {
          let dy = rc.targetYaw - rc.yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          rc.yaw += dy * k;
          rc.group.rotation.y = rc.yaw;
        }
        rc.wheelSpin += (rc.speed / 0.42) * dt;
        for (const w of rc.wheels) w.spin.rotation.x = rc.wheelSpin;
      }
    }
  }

  finishMultiplayer() {
    this.isMultiplayer = false;
    this.isHostSpectator = false;
    this._startSlowmoReplay();
  }
}
