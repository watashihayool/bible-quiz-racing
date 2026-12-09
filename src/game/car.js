/**
 * game/car.js — 차량 3D 모델 + 아케이드 주행 물리
 *
 * 모델: ExtrudeGeometry 측면 실루엣(차체) + 유리 캐빈 + 휠(타이어·림·스포크·브레이크)
 *       스포일러·디퓨저·미러·라이트·언더글로우·부스트 화염. 전부 절차 생성.
 * 물리: 자동 전진 + 좌우 조향, 트랙 투영 기반 랩/오프트랙 판정, 부스트/오토드라이브/정지.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CONFIG, PALETTE } from '../config/gameConfig.js';
import { glowTexture, toonGradient } from './textures.js';

const UP = new THREE.Vector3(0, 1, 0);
const WHEEL_R = 0.42;

function paintMaterial(color) {
  return new THREE.MeshToonMaterial({
    color,
    gradientMap: toonGradient(),
  });
}

const carbonMat = new THREE.MeshToonMaterial({ color: 0x334155, gradientMap: toonGradient() });
const tireMat = new THREE.MeshToonMaterial({ color: 0x1e293b, gradientMap: toonGradient() });
const rimMat = new THREE.MeshToonMaterial({ color: 0xf8fafc, gradientMap: toonGradient() });
const glassMat = new THREE.MeshToonMaterial({ color: 0xbae6fd, gradientMap: toonGradient() });

/** 측면 실루엣을 깎아 만든 차체 */
function bodyGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-2.05, 0.22);
  s.quadraticCurveTo(-2.2, 0.42, -2.14, 0.66);
  s.quadraticCurveTo(-2.04, 0.82, -1.78, 0.84);
  s.lineTo(0.45, 0.9);
  s.quadraticCurveTo(1.45, 0.88, 1.95, 0.72);
  s.quadraticCurveTo(2.14, 0.62, 2.16, 0.44);
  s.quadraticCurveTo(2.1, 0.26, 1.86, 0.2);
  s.lineTo(-1.86, 0.2);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.1,
    bevelSegments: 4,
    curveSegments: 14,
    steps: 1,
  });
  geo.translate(0, 0, -0.86);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

function cabinGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-1.16, 0.84);
  s.quadraticCurveTo(-1.02, 1.14, -0.66, 1.29);
  s.quadraticCurveTo(0.0, 1.36, 0.38, 1.31);
  s.quadraticCurveTo(0.84, 1.2, 1.04, 0.84);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 1.32,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 2,
    curveSegments: 12,
    steps: 1,
  });
  geo.translate(0, 0, -0.66);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

function makeWheel(isFront) {
  const steer = new THREE.Group();
  const spin = new THREE.Group();
  steer.add(spin);

  // 타이어: 도넛(토러스) + 트레드 밴드 → 가운데가 열려 림이 보인다
  const tire = new THREE.Mesh(new THREE.TorusGeometry(0.305, 0.105, 12, 30), tireMat);
  tire.rotation.y = Math.PI / 2;
  tire.scale.set(1.7, 1, 1);
  tire.castShadow = true;
  spin.add(tire);

  const tread = new THREE.Mesh(
    new THREE.CylinderGeometry(0.408, 0.408, 0.3, 32, 1, true),
    tireMat
  );
  tread.rotation.z = Math.PI / 2;
  spin.add(tread);

  // 트레드 홈
  const grooveGeo = new THREE.TorusGeometry(0.408, 0.022, 6, 32);
  for (let i = 0; i < 3; i++) {
    const groove = new THREE.Mesh(grooveGeo, carbonMat);
    groove.rotation.y = Math.PI / 2;
    groove.position.x = -0.1 + i * 0.1;
    spin.add(groove);
  }

  // 림 + 립
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.275, 0.275, 0.26, 26), rimMat);
  rim.rotation.z = Math.PI / 2;
  spin.add(rim);

  const lipGeo = new THREE.TorusGeometry(0.275, 0.026, 8, 30);
  for (const side of [-1, 1]) {
    const lip = new THREE.Mesh(lipGeo, rimMat);
    lip.rotation.y = Math.PI / 2;
    lip.position.x = side * 0.125;
    spin.add(lip);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.07, 0.02, 14),
      new THREE.MeshStandardMaterial({ color: 0x0d1118, metalness: 0.9, roughness: 0.3 })
    );
    cap.rotation.z = Math.PI / 2;
    cap.position.x = side * 0.14;
    spin.add(cap);
  }

  // 5 스포크 (양면) — 림 면을 가로지르는 방사형
  const spokeGeo = new THREE.BoxGeometry(0.045, 0.06, 0.25);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spoke = new THREE.Mesh(spokeGeo, rimMat);
      spoke.position.set(side * 0.125, Math.cos(a) * 0.15, Math.sin(a) * 0.15);
      spoke.rotation.x = -a;
      spin.add(spoke);
    }
  }

  // 브레이크 디스크 + 캘리퍼
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.04, 22), carbonMat);
  disc.rotation.z = Math.PI / 2;
  spin.add(disc);
  const caliper = new THREE.Mesh(
    new THREE.BoxGeometry(0.09, 0.17, 0.1),
    new THREE.MeshStandardMaterial({ color: 0xff7a1a, metalness: 0.5, roughness: 0.45 })
  );
  caliper.position.set(0.02, 0.18, 0.12);
  steer.add(caliper);

  steer.position.y = WHEEL_R;
  return { steer, spin, isFront };
}

/**
 * 차량 모델 생성 (플레이어·AI 공용)
 * @returns {{group:THREE.Group, wheels:Array, brakeLights:THREE.Mesh[], flame:THREE.Group, underglow:THREE.Mesh}}
 */
export function createCarModel({
  bodyColor = 0x25c8ff,
  accentColor = 0xffffff,
  isPlayer = false,
} = {}) {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  // 차체 비주얼은 별도 그룹에 담아 1인칭에서 통째로 숨길 수 있게 한다
  const visuals = new THREE.Group();
  group.add(visuals);

  const paint = paintMaterial(bodyColor);
  const accent = new THREE.MeshStandardMaterial({
    color: accentColor,
    metalness: 0.7,
    roughness: 0.3,
    emissive: accentColor,
    emissiveIntensity: 0.35,
  });

  // 차체
  const body = new THREE.Mesh(bodyGeometry(), paint);
  body.castShadow = true;
  body.receiveShadow = false;
  visuals.add(body);

  // 유리 캐빈 + 지붕
  const cabin = new THREE.Mesh(cabinGeometry(), glassMat);
  cabin.castShadow = true;
  visuals.add(cabin);
  const roof = new THREE.Mesh(new RoundedBoxGeometry(1.24, 0.06, 0.82, 3, 0.03), paint);
  roof.position.set(0, 1.35, -0.34);
  visuals.add(roof);

  // 사이드 윈도 트림
  for (const sign of [1, -1]) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.05, 1.9), carbonMat);
    trim.position.set(sign * 0.73, 0.87, -0.12);
    visuals.add(trim);
  }

  // 프론트 스플리터 / 리어 디퓨저 / 사이드 스커트
  const splitter = new THREE.Mesh(new RoundedBoxGeometry(1.9, 0.07, 0.32, 3, 0.02), carbonMat);
  splitter.position.set(0, 0.13, 1.92);
  visuals.add(splitter);

  const diffuser = new THREE.Mesh(new RoundedBoxGeometry(1.9, 0.16, 0.45, 3, 0.03), carbonMat);
  diffuser.position.set(0, 0.2, -2.05);
  visuals.add(diffuser);

  for (const sign of [1, -1]) {
    const skirt = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.14, 2.5, 2, 0.03), carbonMat);
    skirt.position.set(sign * 0.94, 0.2, 0);
    visuals.add(skirt);
  }

  // 펜더 아치
  for (const sign of [1, -1]) {
    for (const z of [1.42, -1.42]) {
      const arch = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.055, 6, 18, Math.PI), paint);
      arch.rotation.y = Math.PI / 2;
      arch.position.set(sign * 0.9, WHEEL_R + 0.02, z);
      visuals.add(arch);
    }
  }

  // 헤드라이트
  const headMat = new THREE.MeshBasicMaterial({ color: 0xd9f6ff, toneMapped: false });
  for (const sign of [1, -1]) {
    const lamp = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.1, 0.1, 2, 0.03), headMat);
    lamp.position.set(sign * 0.56, 0.71, 2.06);
    lamp.rotation.x = -0.08;
    visuals.add(lamp);
  }
  const lightBar = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.05, 0.06), headMat);
  lightBar.position.set(0, 0.6, 2.1);
  visuals.add(lightBar);

  // 미등
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0xff2038, toneMapped: false });
  const brakeLights = [];
  const brakeBar = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.09, 0.06), brakeMat);
  brakeBar.position.set(0, 0.74, -2.14);
  visuals.add(brakeBar);
  brakeLights.push(brakeBar);
  for (const sign of [1, -1]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.06), brakeMat);
    l.position.set(sign * 0.72, 0.62, -2.12);
    visuals.add(l);
    brakeLights.push(l);
  }

  // 스포일러
  const wing = new THREE.Mesh(new RoundedBoxGeometry(1.82, 0.06, 0.4, 3, 0.02), carbonMat);
  wing.position.set(0, 0.99, -1.9);
  visuals.add(wing);
  for (const sign of [1, -1]) {
    const support = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.24, 0.18), carbonMat);
    support.position.set(sign * 0.6, 0.87, -1.92);
    visuals.add(support);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.42), carbonMat);
    plate.position.set(sign * 0.92, 0.99, -1.9);
    visuals.add(plate);
  }

  // 사이드 미러
  for (const sign of [1, -1]) {
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.07), carbonMat);
    stalk.position.set(sign * 0.98, 0.94, 0.55);
    visuals.add(stalk);
    const mirror = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.1, 0.1, 2, 0.03), paint);
    mirror.position.set(sign * 1.1, 0.96, 0.55);
    visuals.add(mirror);
  }

  // 배기구
  for (const sign of [1, -1]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.11, 0.22, 12), rimMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(sign * 0.42, 0.27, -2.16);
    visuals.add(pipe);
  }

  // 휠 4개
  const wheels = [];
  for (const sign of [1, -1]) {
    for (const [z, front] of [[1.42, true], [-1.42, false]]) {
      const w = makeWheel(front);
      w.steer.position.x = sign * 0.86;
      w.steer.position.y = WHEEL_R;
      w.steer.position.z = z;
      w.side = sign;
      visuals.add(w.steer);
      wheels.push(w);
    }
  }
  // 통통하고 귀여운 카트 비율
  visuals.scale.set(1.08, 1.16, 0.9);

  // 언더글로우
  const underglow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.5, 5.0),
    new THREE.MeshBasicMaterial({
      map: glowTexture(),
      color: accentColor,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  underglow.rotation.x = -Math.PI / 2;
  underglow.position.y = 0.07;
  visuals.add(underglow);

  // 부스트 화염 (기본 숨김)
  const flame = new THREE.Group();
  const outer = new THREE.Mesh(
    new THREE.ConeGeometry(0.2, 1.8, 10, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x5ce9ff,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.z = -0.9;
  flame.add(outer);
  const inner = new THREE.Mesh(
    new THREE.ConeGeometry(0.1, 1.1, 8, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xffd08a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  );
  inner.rotation.x = -Math.PI / 2;
  inner.position.z = -0.55;
  flame.add(inner);
  flame.position.set(0, 0.3, -2.25);
  flame.visible = false;
  visuals.add(flame);

  // 플레이어 전용 키 라이트(차체를 또렷하게) + 전조등 스포트
  if (isPlayer) {
    const key = new THREE.PointLight(0xd8f2ff, 9, 15, 2);
    key.position.set(0, 4.4, 0.4);
    visuals.add(key);
    const spot = new THREE.SpotLight(0xd6ecff, 42, 64, 0.5, 0.85, 1.7);
    spot.position.set(0, 0.85, 1.9);
    spot.target.position.set(0, 0, 34);
    group.add(spot);
    group.add(spot.target);
  }

  // 액센트 라인(차체 하단)
  for (const sign of [1, -1]) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 3.0), accent);
    line.position.set(sign * 0.97, 0.33, 0);
    visuals.add(line);
  }

  // 라이트 글로우(가산 스프라이트) — 밤에 차가 또렷하게 보이도록
  const glowTex = glowTexture();
  for (const sign of [1, -1]) {
    const headGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex, color: 0xcdefff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    headGlow.position.set(sign * 0.56, 0.72, 2.16);
    headGlow.scale.setScalar(1.1);
    visuals.add(headGlow);
  }
  const tailGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: 0xff2545, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  tailGlow.position.set(0, 0.72, -2.24);
  tailGlow.scale.set(3.2, 1.0, 1);
  visuals.add(tailGlow);

  return { group, visuals, wheels, brakeLights, flame, underglow, cabin, roof };
}

/**
 * 플레이어/AI가 함께 쓰는 차량 상태 + 물리
 */
export class Car {
  constructor({ scene, track, bodyColor = 0x25c8ff, accentColor = 0x9ff7ff, isPlayer = true, name = '나' }) {
    this.track = track;
    this.isPlayer = isPlayer;
    this.name = name;
    this.color = bodyColor;

    const model = createCarModel({ bodyColor, accentColor, isPlayer });
    this.model = model;
    this.group = model.group;
    this.wheels = model.wheels;
    this.brakeLights = model.brakeLights;
    this.flame = model.flame;
    this.underglow = model.underglow;
    this.cabin = model.cabin;
    this.roof = model.roof;
    this.visuals = model.visuals;
    this.group.name = `car:${name}`;
    scene.add(this.group);

    this.position = new THREE.Vector3();
    this.yaw = 0;
    this.speed = 0;
    this.steerSmooth = 0;
    this.wheelSpin = 0;
    this.progress = 0;
    this.prevProgress = 0;
    this.lap = -1;
    this.lateral = 0;
    this.hintIndex = null;
    this.stunTimer = 0;
    this.boostTimer = 0;
    this.boostMultiplier = 1;
    this.autoTimer = 0;
    this.offroad = false;
    this.accelVisual = 0;
    this._wallRoll = 0;
    this.crashed = false;
    this.finished = false;

    this.reset();
  }

  reset() {
    const spawn = this.track.getSpawn(-3.2);
    this.position.copy(spawn.position);
    this.yaw = spawn.yaw;
    this.speed = 0;
    this.steerSmooth = 0;
    this.progress = spawn.progress;
    this.prevProgress = spawn.progress;
    this.lap = -1;
    this.lateral = -3.2;
    this.hintIndex = null;
    this.stunTimer = 0;
    this.boostTimer = 0;
    this.boostMultiplier = 1;
    this.autoTimer = 0;
    this.offroad = false;
    this._wallRoll = 0;
    this.finished = false;
    this.group.visible = true;
    this._placeVisual(0);
  }

  get forward() {
    return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** 진행도/랩을 직접 지정해 트랙 위로 이동 (체인지 아이템·복귀용) */
  setProgress(progress, lap = this.lap) {
    const p = ((progress % 1) + 1) % 1;
    this.progress = p;
    this.prevProgress = p;
    this.lap = lap;
    const s = this.track.sampleAt(p);
    this.position.copy(s.p).addScaledVector(s.l, this.lateral);
    this.hintIndex = s.index;
    this.yaw = Math.atan2(s.t.x, s.t.z);
    this._placeVisual(0);
  }

  get kmh() {
    return Math.round(this.speed * 3.6);
  }

  get raceDistance() {
    return this.lap + this.progress;
  }

  get isBoosting() {
    return this.boostTimer > 0;
  }

  get isAutoDriving() {
    return this.autoTimer > 0;
  }

  applyBoost(duration = CONFIG.boostDuration, multiplier = CONFIG.boostMultiplier) {
    this.boostTimer = Math.max(this.boostTimer, duration);
    this.boostMultiplier = multiplier;
  }

  applyAutoDrive(duration = CONFIG.autoDriveDuration) {
    this.autoTimer = Math.max(this.autoTimer, duration);
  }

  stun(seconds = CONFIG.quizStopTime) {
    this.stunTimer = Math.max(this.stunTimer, seconds);
    this.crashed = true;
  }

  /**
   * @param {number} dt
   * @param {{steer:number, throttle?:boolean}} input
   * @param {boolean} racing - 카운트다운 전에는 false
   */
  update(dt, input, racing = true) {
    dt = Math.min(dt, 0.05);
    const speedFactor = THREE.MathUtils.clamp(this.speed / 18, 0, 1);

    let steerTarget = racing ? THREE.MathUtils.clamp(input.steer || 0, -1, 1) : 0;

    // 오토 드라이브: 트랙을 따라 자동 조향
    if (this.autoTimer > 0 && racing) {
      const look = this.track.pointAt((this.progress + 0.018) % 1, 0, 0);
      const desired = Math.atan2(look.x - this.position.x, look.z - this.position.z);
      let diff = desired - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      steerTarget = THREE.MathUtils.clamp(-diff * 2.4, -1, 1);
    }

    this.steerSmooth += (steerTarget - this.steerSmooth) * Math.min(1, CONFIG.steerResponse * dt);

    // ── 속도 ────────────────────────────────────────────────
    if (this.stunTimer > 0) {
      this.stunTimer -= dt;
      this.speed += (0 - this.speed) * Math.min(1, 6 * dt);
      if (this.stunTimer <= 0) this.crashed = false;
    } else if (racing) {
      let target = CONFIG.cruiseSpeed;
      if (this.boostTimer > 0) {
        this.boostTimer -= dt;
        target = CONFIG.cruiseSpeed * this.boostMultiplier;
      }
      if (this.autoTimer > 0) {
        this.autoTimer -= dt;
        target = Math.max(target, CONFIG.cruiseSpeed * CONFIG.autoDriveMultiplier);
      }
      if (this.offroad) target *= 0.52;
      target = Math.min(target, CONFIG.maxSpeed);
      const rate = target > this.speed ? CONFIG.acceleration : CONFIG.acceleration * 2.4;
      const prev = this.speed;
      this.speed += (target - this.speed) * Math.min(1, rate * dt * 0.22 + dt * 1.2);
      this.accelVisual += ((this.speed - prev) / Math.max(dt, 0.001) - this.accelVisual) * Math.min(1, 6 * dt);
    } else {
      this.speed += (0 - this.speed) * Math.min(1, 4 * dt);
    }

    // ── 조향 ────────────────────────────────────────────────
    if (racing && this.stunTimer <= 0) {
      const authority = 0.42 + 0.58 * Math.min(1, this.speed / 26);
      const offroadGrip = this.offroad ? 0.72 : 1;
      this.yaw -= this.steerSmooth * CONFIG.steerRate * authority * offroadGrip * dt;
    }

    // ── 이동 ────────────────────────────────────────────────
    const f = this.forward;
    this.position.addScaledVector(f, this.speed * dt);

    // ── 트랙 투영 ────────────────────────────────────────────
    const proj = this.track.project(this.position, this.hintIndex);
    this.hintIndex = proj.index;
    this.lateral = proj.lateral;
    this.prevProgress = this.progress;
    this.progress = proj.progress;

    const dp = this.progress - this.prevProgress;
    if (dp < -0.5) this.lap += 1;
    else if (dp > 0.5) this.lap -= 1;

    // ── 카트 스타일 담장(펜스) 물리 충돌 반사 ─────────────────
    const maxLat = CONFIG.railOffset - 1.15;
    if (Math.abs(this.lateral) > maxLat) {
      const sign = Math.sign(this.lateral);
      const center = this.track.sampleAt(this.progress);
      this.position.copy(center.p).addScaledVector(center.l, sign * maxLat);

      const fwd = this.forward;
      const vx = fwd.x * this.speed;
      const vz = fwd.z * this.speed;
      const vt = vx * center.t.x + vz * center.t.z;
      const vl = vx * center.l.x + vz * center.l.z;

      if (sign * vl > 0) {
        const bounceVl = -vl * 0.65 - sign * 3.8;
        const keepVt = Math.max(vt * 0.88, 10);
        const nx = center.t.x * keepVt + center.l.x * bounceVl;
        const nz = center.t.z * keepVt + center.l.z * bounceVl;
        this.yaw = Math.atan2(nx, nz);
        this.speed = Math.hypot(nx, nz) * 0.92;
        this._wallRoll = -sign * 0.18;
        if (this.isPlayer) this.onWallHit?.();
      }
      this.lateral = sign * maxLat;
    }

    this.offroad = false;
    this._wallRoll *= Math.pow(0.02, dt);

    this._placeVisual(dt);

    if (this.lap >= CONFIG.laps && !this.finished) {
      this.finished = true;
      this.onFinish?.();
    }
  }

  _placeVisual(dt) {
    const proj = this.track.project(this.position, this.hintIndex);
    const height = proj.height;
    const bob = Math.sin(performance.now() * 0.008 + this.speed * 0.02) * Math.min(this.speed / 120, 0.02);

    this.group.position.set(this.position.x, height + bob, this.position.z);
    this.group.rotation.y = this.yaw;

    const speedRatio = Math.min(this.speed / CONFIG.cruiseSpeed, 1.5);
    const roll = this.steerSmooth * speedRatio * 0.085 + (this._wallRoll || 0);
    const pitch = THREE.MathUtils.clamp(-this.accelVisual * 0.004, -0.045, 0.045) + (this.isBoosting ? 0.012 : 0);
    this.group.rotation.z = roll;
    this.group.rotation.x = pitch;

    // 바퀴 회전 + 앞바퀴 조향
    this.wheelSpin += (this.speed / WHEEL_R) * dt;
    for (const w of this.wheels) {
      w.spin.rotation.x = this.wheelSpin;
      if (w.isFront) w.steer.rotation.y = -this.steerSmooth * 0.46;
    }

    // 화염 / 언더글로우 애니메이션
    const flicker = 0.75 + Math.random() * 0.5;
    this.flame.visible = this.isBoosting;
    if (this.isBoosting) this.flame.scale.set(flicker, flicker, 1.1 + Math.random() * 0.5);
    this.underglow.material.opacity = 0.4 + Math.sin(performance.now() * 0.004) * 0.1 + (this.isBoosting ? 0.2 : 0);

    // 제동등
    const braking = this.stunTimer > 0 || (!this.isBoosting && this.speed < CONFIG.cruiseSpeed * 0.5);
    for (const l of this.brakeLights) l.material.color.setHex(braking ? 0xff3048 : 0x9a1020);
  }
}
