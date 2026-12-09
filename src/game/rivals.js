/**
 * game/rivals.js — 연습 AI 주자 3명 (멀티플레이 전 임시 상대)
 * 트랙 스플라인을 따라 주행하며, 플레이어와의 거리에 따라 속도를 살짝 조절한다.
 * CHANGE 아이템의 "바로 앞 상대" 교환 대상이기도 하다.
 */
import * as THREE from 'three';
import { createCarModel } from './car.js';
import { CONFIG } from '../config/gameConfig.js';

const RIVAL_SETUP = [
  { name: '루가', color: 0xffb347, accent: 0xffe0a3, lane: 3.4, speed: 41.8, accuracy: 0.72, offset: -0.004, bodyShape: 'sport', character: 'bunny', accessory: 'flag' },
  { name: '마가', color: 0xff3ea5, accent: 0xffc2e4, lane: -1.2, speed: 42.8, accuracy: 0.78, offset: -0.009, bodyShape: 'formula', character: 'crown', accessory: 'wing' },
  { name: '디모데', color: 0x8f7bff, accent: 0xd6ccff, lane: 1.6, speed: 41.0, accuracy: 0.65, offset: -0.014, bodyShape: 'jeep', character: 'cat', accessory: 'antenna' },
];

class Rival {
  constructor({ scene, track, setup, index }) {
    this.track = track;
    this.name = setup.name;
    this.color = setup.color;
    this.bodyShape = setup.bodyShape || 'classic';
    this.character = setup.character || 'helmet';
    this.accessory = setup.accessory || 'none';
    this.cssColor = '#' + setup.color.toString(16).padStart(6, '0');
    this.lane = setup.lane;
    this.baseSpeed = setup.speed;
    this.speed = setup.speed;
    this.accuracyRate = setup.accuracy ?? 0.7;
    this.phase = Math.random() * Math.PI * 2;
    this.index = index;

    const model = createCarModel({
      bodyColor: setup.color,
      accentColor: setup.accent,
      isPlayer: false,
      bodyShape: setup.bodyShape || 'classic',
      character: setup.character || 'helmet',
      accessory: setup.accessory || 'none',
    });
    this.group = model.group;
    this.group.name = `rival:${setup.name}`;
    this.wheels = model.wheels;
    this.flame = model.flame;
    this.underglow = model.underglow;
    this.brakeLights = model.brakeLights;
    scene.add(this.group);

    this.startProgress = 0.986 + setup.offset;
    this.progress = this.startProgress;
    this.lap = -1;
    this.wheelSpin = 0;
    this.lateral = setup.lane;
    this.bumpLateral = 0;
    this.bumpRoll = 0;
    this.finished = false;
    this.finishTime = null;
    this._spin = 0;
    this.stopTimer = 0;
    this.boostTimer = 0;
    this.itemTimer = 9 + Math.random() * 7;
    this.padCooldown = 0;
    this.quizPending = false;
    this.quizRespondIn = 0;
    this.quizAsked = 0;
    this.quizCorrect = 0;
    this.place(0);
  }

  get raceDistance() {
    return this.lap + this.progress;
  }

  get accuracy() {
    return this.quizAsked > 0 ? Math.round((this.quizCorrect / this.quizAsked) * 100) : null;
  }

  triggerQuiz() {
    if (this.finished) return;
    this.quizPending = true;
    this.quizRespondIn = 2.0 + Math.random() * 4.5;
  }

  reset() {
    this.progress = this.startProgress;
    this.lap = -1;
    this.speed = this.baseSpeed;
    this.lateral = this.lane;
    this.bumpLateral = 0;
    this.bumpRoll = 0;
    this.finished = false;
    this.finishTime = null;
    this.stopTimer = 0;
    this.boostTimer = 0;
    this.itemTimer = 9 + Math.random() * 7;
    this.padCooldown = 0;
    this.quizPending = false;
    this.quizRespondIn = 0;
    this.quizAsked = 0;
    this.quizCorrect = 0;
    if (this.flame) this.flame.visible = false;
    this.place(0);
  }

  applyBump(dLateral, dSpeed = 0) {
    this.bumpLateral = THREE.MathUtils.clamp(this.bumpLateral + dLateral, -6.5, 6.5);
    this.lateral = THREE.MathUtils.clamp(this.lateral + dLateral * 0.45, -11.0, 11.0);
    this.speed = Math.max(8, this.speed + dSpeed);
    this.bumpRoll = THREE.MathUtils.clamp(-dLateral * 0.1, -0.22, 0.22);
  }

  setProgress(progress, lap) {
    this.progress = ((progress % 1) + 1) % 1;
    this.lap = lap;
    this.place(0);
  }

  update(dt, t, playerDistance, onQuizResult, onItemUse) {
    if (this.quizPending && !this.finished) {
      this.quizRespondIn -= dt;
      if (this.quizRespondIn <= 0) {
        this.quizPending = false;
        this.quizAsked += 1;
        const ok = Math.random() < this.accuracyRate;
        if (ok) {
          this.quizCorrect += 1;
          this.boostTimer = 1.8;
        } else {
          this.stopTimer = CONFIG.quizStopTime;
          this.boostTimer = 0;
        }
        onQuizResult?.(this, ok);
      }
    }

    if (this.stopTimer > 0) this.stopTimer = Math.max(0, this.stopTimer - dt);
    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
    if (this.padCooldown > 0) this.padCooldown = Math.max(0, this.padCooldown - dt);

    // AI 아이템 주기적 획득 및 사용 (부스트 / 오토터보)
    if (!this.finished && this.stopTimer <= 0) {
      this.itemTimer -= dt;
      if (this.itemTimer <= 0) {
        this.itemTimer = 11 + Math.random() * 8;
        const behind = this.raceDistance < playerDistance - 0.015;
        const dur = behind ? 3.2 : 2.3;
        this.boostTimer = Math.max(this.boostTimer, dur);
        onItemUse?.(this, behind ? '터보 부스트' : '은혜 부스트');
      }
      if (this.padCooldown <= 0 && this.track.boostPads) {
        for (const pad of this.track.boostPads) {
          const dx = this.group.position.x - pad.position.x;
          const dz = this.group.position.z - pad.position.z;
          if (dx * dx + dz * dz < 14) {
            this.padCooldown = 2.0;
            this.boostTimer = Math.max(this.boostTimer, 1.5);
            break;
          }
        }
      }
    }

    if (this.finished) {
      this.speed *= 0.985;
      if (this.flame) this.flame.visible = false;
    } else if (this.stopTimer > 0) {
      this.speed = Math.max(0, this.speed - 38 * dt);
      if (this.flame) this.flame.visible = false;
    } else {
      // 러버밴딩: 플레이어와 팽팽한 경쟁을 유지
      const gap = this.raceDistance - playerDistance;
      let factor = 1;
      if (gap < -0.06) factor = 1.12;
      else if (gap < -0.02) factor = 1.06;
      else if (gap > 0.05) factor = 0.93;
      if (this.boostTimer > 0) factor *= 1.24;
      const target = Math.min(CONFIG.maxSpeed * 0.96, this.baseSpeed * factor);
      this.speed += (target - this.speed) * Math.min(1, dt * 2.2);
      if (this.flame) {
        this.flame.visible = this.boostTimer > 0;
        if (this.flame.visible) {
          const pulse = 0.85 + Math.sin(t * 36 + this.phase) * 0.25;
          this.flame.scale.set(1, 1, pulse);
        }
      }
    }

    if (this.brakeLights) {
      const braking = this.stopTimer > 0;
      for (const bl of this.brakeLights) {
        if (bl.material) bl.material.emissiveIntensity = braking ? 3.5 : 0.8;
      }
    }

    const prev = this.progress;
    this.progress += (this.speed * dt) / this.track.length;
    if (this.progress >= 1) {
      this.progress -= 1;
      this.lap += 1;
    }
    if (this.progress < 0) this.progress += 1;
    if (prev > 0.8 && this.progress < 0.2 && !this.finished && this.lap >= CONFIG.laps) {
      this.finished = true;
      this.onFinish?.(this);
    }

    this.bumpLateral *= Math.pow(0.08, dt);
    this.bumpRoll *= Math.pow(0.02, dt);
    let desiredLat = this.lane + Math.sin(t * 0.45 + this.phase) * 1.6 + this.bumpLateral;
    if (this.track.isSplitAt?.(this.progress)) {
      const splitSide = (this.index % 2 === 0) ? -7.8 : 7.8;
      desiredLat = splitSide + Math.sin(t * 0.45 + this.phase) * 0.9 + this.bumpLateral;
    }
    this.lateral += (THREE.MathUtils.clamp(desiredLat, -11.0, 11.0) - this.lateral) * Math.min(1, 6 * dt);
    this.place(dt);
  }

  place(dt) {
    const s = this.track.sampleAt(this.progress);
    const pos = s.p.clone().addScaledVector(s.l, this.lateral);
    this.group.position.copy(pos);
    this.group.rotation.y = Math.atan2(s.t.x, s.t.z);

    // 코너에서 살짝 기울기 + 충돌 롤
    const ahead = this.track.sampleAt((this.progress + 0.01) % 1);
    const cross = s.t.x * ahead.t.z - s.t.z * ahead.t.x;
    this.group.rotation.z = THREE.MathUtils.clamp(cross * 26 + this.bumpRoll, -0.22, 0.22);

    this._spin += (this.speed / 0.42) * dt;
    for (const w of this.wheels) {
      w.spin.rotation.x = this._spin;
      if (w.isFront) w.steer.rotation.y = Math.sin(this.phase + this.progress * 30) * 0.08;
    }
    this.underglow.material.opacity = 0.35;
  }
}

export class RivalPack {
  constructor({ scene, track, onQuizResult = null, onItemUse = null }) {
    this.track = track;
    this.onQuizResult = onQuizResult;
    this.onItemUse = onItemUse;
    this.rivals = RIVAL_SETUP.map((setup, i) => new Rival({ scene, track, setup, index: i }));
    this.t = 0;
  }

  reset() {
    this.t = 0;
    this.rivals.forEach((r) => r.reset());
  }

  triggerQuiz() {
    for (const r of this.rivals) r.triggerQuiz();
  }

  update(dt, playerDistance) {
    this.t += dt;
    for (const r of this.rivals) r.update(dt, this.t, playerDistance, this.onQuizResult, this.onItemUse);
  }

  /** 바로 앞에 있는(가장 근접한) 라이벌 */
  findAhead(playerDistance, maxGap = 0.25) {
    let best = null;
    let bestGap = Infinity;
    for (const r of this.rivals) {
      const gap = r.raceDistance - playerDistance;
      if (gap > 0.001 && gap < bestGap) {
        bestGap = gap;
        best = r;
      }
    }
    if (!best || bestGap > maxGap) return null;
    return best;
  }
}
