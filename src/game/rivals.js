/**
 * game/rivals.js — 연습 AI 주자 3명 (멀티플레이 전 임시 상대)
 * 트랙 스플라인을 따라 주행하며, 플레이어와의 거리에 따라 속도를 살짝 조절한다.
 * CHANGE 아이템의 "바로 앞 상대" 교환 대상이기도 하다.
 */
import * as THREE from 'three';
import { createCarModel } from './car.js';
import { CONFIG } from '../config/gameConfig.js';

const RIVAL_SETUP = [
  { name: '루가', color: 0xffb347, accent: 0xffe0a3, lane: 3.4, speed: 41.5, offset: -0.004 },
  { name: '마가', color: 0xff3ea5, accent: 0xffc2e4, lane: -1.2, speed: 42.6, offset: -0.009 },
  { name: '디모데', color: 0x8f7bff, accent: 0xd6ccff, lane: 1.6, speed: 40.4, offset: -0.014 },
];

class Rival {
  constructor({ scene, track, setup, index }) {
    this.track = track;
    this.name = setup.name;
    this.color = setup.color;
    this.cssColor = '#' + setup.color.toString(16).padStart(6, '0');
    this.lane = setup.lane;
    this.baseSpeed = setup.speed;
    this.speed = setup.speed;
    this.phase = Math.random() * Math.PI * 2;
    this.index = index;

    const model = createCarModel({ bodyColor: setup.color, accentColor: setup.accent, isPlayer: false });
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
    this.finished = false;
    this.finishTime = null;
    this._spin = 0;
    this.place(0);
  }

  get raceDistance() {
    return this.lap + this.progress;
  }

  reset() {
    this.progress = this.startProgress;
    this.lap = -1;
    this.speed = this.baseSpeed;
    this.finished = false;
    this.finishTime = null;
    this.place(0);
  }

  setProgress(progress, lap) {
    this.progress = ((progress % 1) + 1) % 1;
    this.lap = lap;
    this.place(0);
  }

  update(dt, t, playerDistance) {
    if (this.finished) {
      this.speed *= 0.985;
    } else {
      // 러버밴딩: 너무 벌어지면 살짝 따라붙고, 앞서면 조금 늦춘다
      const gap = this.raceDistance - playerDistance;
      let factor = 1;
      if (gap < -0.06) factor = 1.09;
      else if (gap > 0.05) factor = 0.95;
      const target = this.baseSpeed * factor;
      this.speed += (target - this.speed) * Math.min(1, dt * 1.5);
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

    this.lateral = this.lane + Math.sin(t * 0.45 + this.phase) * 1.6;
    this.place(dt);
  }

  place(dt) {
    const s = this.track.sampleAt(this.progress);
    const pos = s.p.clone().addScaledVector(s.l, this.lateral);
    this.group.position.copy(pos);
    this.group.rotation.y = Math.atan2(s.t.x, s.t.z);

    // 코너에서 살짝 기울기
    const ahead = this.track.sampleAt((this.progress + 0.01) % 1);
    const cross = s.t.x * ahead.t.z - s.t.z * ahead.t.x;
    this.group.rotation.z = THREE.MathUtils.clamp(cross * 26, -0.12, 0.12);

    this._spin += (this.speed / 0.42) * dt;
    for (const w of this.wheels) {
      w.spin.rotation.x = this._spin;
      if (w.isFront) w.steer.rotation.y = Math.sin(this.phase + this.progress * 30) * 0.08;
    }
    this.underglow.material.opacity = 0.35;
  }
}

export class RivalPack {
  constructor({ scene, track }) {
    this.track = track;
    this.rivals = RIVAL_SETUP.map((setup, i) => new Rival({ scene, track, setup, index: i }));
    this.t = 0;
  }

  reset() {
    this.t = 0;
    this.rivals.forEach((r) => r.reset());
  }

  update(dt, playerDistance) {
    this.t += dt;
    for (const r of this.rivals) r.update(dt, this.t, playerDistance);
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
