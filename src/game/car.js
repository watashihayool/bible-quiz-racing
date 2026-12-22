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
import { stepAirborne, slopeSpeedFactor } from './airPhysics.js';
import { bananaSpinAngle } from './bananas.js';

const UP = new THREE.Vector3(0, 1, 0);
const WHEEL_R = 0.42;

function paintMaterial(color) {
  return new THREE.MeshToonMaterial({
    color,
    gradientMap: toonGradient(),
  });
}

const carbonMat = new THREE.MeshToonMaterial({ color: 0x475569, gradientMap: toonGradient() });
const tireMat = new THREE.MeshToonMaterial({ color: 0x263143, gradientMap: toonGradient() });
const rimMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient() });
const glassMat = new THREE.MeshToonMaterial({ color: 0xe0f2fe, gradientMap: toonGradient() });
const whiteMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient() });
const goldMat = new THREE.MeshToonMaterial({ color: 0xffd54f, gradientMap: toonGradient() });

function makeWheel(isFront, simple = false) {
  const steer = new THREE.Group();
  const spin = new THREE.Group();
  steer.add(spin);

  // 통통하고 동글동글한 카트 타이어 (지오메트리를 먼저 회전해 X/Y/Z 스케일이 굴림 원형을 찌그러뜨리지 않게 함)
  const tireGeo = new THREE.TorusGeometry(0.28, 0.13, 14, 28);
  tireGeo.rotateY(Math.PI / 2);
  tireGeo.scale(1.38, 1, 1);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = !simple;
  spin.add(tire);

  const hub = new THREE.Mesh(
    simple ? new THREE.CylinderGeometry(0.23, 0.23, 0.34, 10) : new THREE.CylinderGeometry(0.23, 0.23, 0.34, 20),
    rimMat
  );
  hub.rotation.z = Math.PI / 2;
  spin.add(hub);

  // 귀여운 둥근 휠캡 + 5스포크 디테일 (원격 차량은 생략)
  for (const side of simple ? [] : [-1, 1]) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 10), goldMat);
    cap.scale.set(0.45, 1, 1);
    cap.position.x = side * 0.17;
    spin.add(cap);

    for (let k = 0; k < 5; k++) {
      const ang = (k / 5) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.19, 0.04), goldMat);
      spoke.position.set(side * 0.175, Math.sin(ang) * 0.1, Math.cos(ang) * 0.1);
      spoke.rotation.x = ang;
      spin.add(spoke);
    }
  }

  steer.position.y = WHEEL_R;
  return { steer, spin, isFront };
}

/**
 * 캐릭터 3D 메시 생성 (시상대 전신 + 커마 썸네일 공용 — 2.3등신 귀여운 SD 레이서 비율)
 */
export function createStandingCharacter({ character = 'helmet', bodyColor = 0x38bdf8 } = {}) {
  const g = new THREE.Group();
  const paint = paintMaterial(bodyColor);
  const darkPants = new THREE.MeshToonMaterial({ color: 0x334155, gradientMap: toonGradient() });
  const skinMat = new THREE.MeshToonMaterial({ color: 0xffdfc4, gradientMap: toonGradient() });
  const pinkMat = new THREE.MeshToonMaterial({ color: 0xf472b6, gradientMap: toonGradient() });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });

  // 신발 + 다리 (슬림하고 균형 잡힌 비율)
  for (const side of [-1, 1]) {
    const shoe = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.11, 0.25, 3, 0.04), whiteMat);
    shoe.position.set(side * 0.115, 0.055, 0.04);
    shoe.castShadow = true;
    g.add(shoe);

    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.22, 6, 8), darkPants);
    leg.position.set(side * 0.115, 0.25, 0);
    leg.castShadow = true;
    g.add(leg);
  }

  // 레이싱 수트 몸통 + 하얀 칼라/벨트 포인트
  const torso = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.4, 0.24, 4, 0.11), paint);
  torso.position.set(0, 0.58, 0);
  torso.castShadow = true;
  g.add(torso);

  const belt = new THREE.Mesh(new RoundedBoxGeometry(0.37, 0.06, 0.25, 2, 0.02), whiteMat);
  belt.position.set(0, 0.43, 0);
  g.add(belt);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.08, 12), whiteMat);
  collar.position.set(0, 0.8, 0);
  g.add(collar);

  // 양팔 + 장갑 (자연스럽게 내린 V자 포즈)
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.22, 6, 8), paint);
    arm.position.set(side * 0.27, 0.59, 0.02);
    arm.rotation.z = side * 0.32;
    arm.castShadow = true;
    g.add(arm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.072, 10, 8), whiteMat);
    hand.position.set(side * 0.34, 0.43, 0.05);
    g.add(hand);
  }

  // 머리 (목 칼라 위에 딱 맞게 얹고 스케일 0.84로 카트 옆 비율 조화)
  const headGroup = createDriverHead({ character, bodyColor, paint, skinMat, pinkMat, eyeMat });
  headGroup.scale.setScalar(0.84);
  headGroup.position.set(0, -0.1, 0.126);
  g.add(headGroup);
  return g;
}

function createDriverHead({ character, bodyColor, paint, skinMat, pinkMat, eyeMat }) {
  const driverGroup = new THREE.Group();
  const whiteEyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const smileMat = new THREE.MeshBasicMaterial({ color: 0x9a3412 });
  const cy = 1.48;
  const cz = -0.15;

  if (character === 'helmet') {
    // 입체 투톤 레이싱 헬멧 + 턱가드 + 반사 고글 바이저 + 고글 스트랩 + 에어 벤트
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 18), whiteMat);
    helmet.scale.set(1.0, 0.96, 1.06);
    helmet.position.set(0, cy, cz);
    helmet.castShadow = true;
    driverGroup.add(helmet);

    const chinGuard = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.22, 0.36, 4, 0.09), paint);
    chinGuard.position.set(0, cy - 0.22, cz + 0.16);
    driverGroup.add(chinGuard);

    const vent = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.09, 0.26, 3, 0.04), carbonMat);
    vent.position.set(0, cy + 0.36, cz + 0.02);
    driverGroup.add(vent);

    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.415, 0.055, 10, 24, Math.PI * 0.92), paint);
    stripe.rotation.y = Math.PI / 2;
    stripe.position.set(0, cy, cz);
    driverGroup.add(stripe);

    const visor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.425, 0.425, 0.2, 22, 1, true, -0.88, 1.76),
      new THREE.MeshToonMaterial({ color: 0x0284c7, gradientMap: toonGradient() })
    );
    visor.position.set(0, cy + 0.01, cz + 0.03);
    driverGroup.add(visor);

    const glint = new THREE.Mesh(new RoundedBoxGeometry(0.14, 0.05, 0.03, 2, 0.01), whiteEyeMat);
    glint.position.set(0.14, cy + 0.05, cz + 0.44);
    glint.rotation.z = -0.25;
    driverGroup.add(glint);
    return driverGroup;
  }

  // 기본 귀여운 얼굴 (반짝이는 눈 + 흰자 + 하이라이트 + 웃는 입 + 볼터치)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.39, 24, 18), skinMat);
  head.scale.set(1.04, 0.96, 1.0);
  head.position.set(0, cy, cz);
  head.castShadow = true;
  driverGroup.add(head);

  for (const side of [-1, 1]) {
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.078, 12, 10), whiteEyeMat);
    sclera.scale.set(0.95, 1.15, 0.5);
    sclera.position.set(side * 0.145, cy + 0.03, cz + 0.35);
    driverGroup.add(sclera);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.056, 12, 10), eyeMat);
    pupil.scale.set(0.95, 1.15, 0.5);
    pupil.position.set(side * 0.145, cy + 0.03, cz + 0.375);
    driverGroup.add(pupil);

    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8), whiteEyeMat);
    spark.position.set(side * 0.16, cy + 0.055, cz + 0.395);
    driverGroup.add(spark);

    const blush = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), pinkMat);
    blush.scale.set(1.3, 0.65, 0.35);
    blush.position.set(side * 0.23, cy - 0.05, cz + 0.33);
    driverGroup.add(blush);
  }

  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.015, 8, 14, Math.PI), smileMat);
  smile.rotation.z = Math.PI;
  smile.position.set(0, cy - 0.075, cz + 0.37);
  driverGroup.add(smile);

  if (character === 'bunny') {
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.42, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.62), whiteMat);
    hood.position.set(0, cy + 0.02, cz - 0.02);
    hood.rotation.x = -0.22;
    driverGroup.add(hood);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.44, 8, 12), whiteMat);
      ear.position.set(side * 0.19, cy + 0.56, cz - 0.03);
      ear.rotation.z = -side * 0.18;
      ear.rotation.x = 0.08;
      driverGroup.add(ear);
      const innerEar = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.3, 6, 10), pinkMat);
      innerEar.position.set(side * 0.19, cy + 0.56, cz + 0.025);
      innerEar.rotation.z = -side * 0.18;
      innerEar.rotation.x = 0.08;
      driverGroup.add(innerEar);
    }
    const bow = new THREE.Mesh(new RoundedBoxGeometry(0.22, 0.09, 0.08, 3, 0.03), pinkMat);
    bow.position.set(0, cy - 0.32, cz + 0.3);
    driverGroup.add(bow);
  } else if (character === 'crown') {
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.41, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), new THREE.MeshToonMaterial({ color: 0x78350f, gradientMap: toonGradient() }));
    hair.position.set(0, cy + 0.03, cz - 0.02);
    driverGroup.add(hair);
    const cushion = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 10), new THREE.MeshToonMaterial({ color: 0xe11d48, gradientMap: toonGradient() }));
    cushion.scale.set(1, 0.65, 1);
    cushion.position.set(0, cy + 0.43, cz);
    driverGroup.add(cushion);
    const crownBase = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.21, 0.16, 12), goldMat);
    crownBase.position.set(0, cy + 0.45, cz);
    driverGroup.add(crownBase);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.18, 8), goldMat);
      tip.position.set(Math.cos(a) * 0.2, cy + 0.59, cz + Math.sin(a) * 0.2);
      driverGroup.add(tip);
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.036, 0), new THREE.MeshBasicMaterial({ color: k % 2 === 0 ? 0xf43f5e : 0x38bdf8 }));
      gem.position.set(Math.cos(a) * 0.23, cy + 0.45, cz + Math.sin(a) * 0.23);
      driverGroup.add(gem);
    }
  } else if (character === 'angel') {
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.41, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.58), new THREE.MeshToonMaterial({ color: 0xfde68a, gradientMap: toonGradient() }));
    hair.position.set(0, cy + 0.03, cz - 0.02);
    driverGroup.add(hair);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.048, 12, 28), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, cy + 0.6, cz);
    driverGroup.add(halo);
    const haloGlow = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.085, 8, 24), new THREE.MeshBasicMaterial({ color: 0xfef9c3, transparent: true, opacity: 0.35 }));
    haloGlow.rotation.x = Math.PI / 2;
    haloGlow.position.set(0, cy + 0.6, cz);
    driverGroup.add(haloGlow);
  } else if (character === 'cat') {
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.42, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.6), paint);
    hood.position.set(0, cy + 0.02, cz - 0.02);
    driverGroup.add(hood);
    for (const side of [-1, 1]) {
      const catEar = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.3, 4), paint);
      catEar.position.set(side * 0.24, cy + 0.46, cz);
      catEar.rotation.z = -side * 0.24;
      catEar.rotation.y = Math.PI / 4;
      driverGroup.add(catEar);
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.18, 4), pinkMat);
      inner.position.set(side * 0.24, cy + 0.45, cz + 0.045);
      inner.rotation.z = -side * 0.24;
      inner.rotation.y = Math.PI / 4;
      driverGroup.add(inner);
      for (const wy of [-0.02, -0.07]) {
        const whisker = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.012, 0.012), eyeMat);
        whisker.position.set(side * 0.28, cy + wy, cz + 0.32);
        whisker.rotation.z = side * (wy === -0.02 ? 0.1 : -0.1);
        driverGroup.add(whisker);
      }
    }
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), goldMat);
    bell.position.set(0, cy - 0.33, cz + 0.32);
    driverGroup.add(bell);
  } else if (character === 'bear') {
    const bearMat = new THREE.MeshToonMaterial({ color: 0xb45309, gradientMap: toonGradient() });
    const creamMat = new THREE.MeshToonMaterial({ color: 0xfef3c7, gradientMap: toonGradient() });
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.42, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.62), bearMat);
    hood.position.set(0, cy + 0.02, cz - 0.02);
    driverGroup.add(hood);
    for (const side of [-1, 1]) {
      const bEar = new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 12), bearMat);
      bEar.position.set(side * 0.3, cy + 0.38, cz);
      driverGroup.add(bEar);
      const bInner = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), creamMat);
      bInner.position.set(side * 0.3, cy + 0.38, cz + 0.06);
      driverGroup.add(bInner);
    }
    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 10), creamMat);
    muzzle.scale.set(1.25, 0.85, 0.8);
    muzzle.position.set(0, cy - 0.06, cz + 0.34);
    driverGroup.add(muzzle);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), eyeMat);
    nose.position.set(0, cy - 0.03, cz + 0.44);
    driverGroup.add(nose);
  } else if (character === 'wizard') {
    const wizMat = new THREE.MeshToonMaterial({ color: 0x6d28d9, gradientMap: toonGradient() });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.6, 0.05, 24), wizMat);
    brim.position.set(0, cy + 0.34, cz);
    driverGroup.add(brim);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.09, 20), goldMat);
    band.position.set(0, cy + 0.39, cz - 0.01);
    driverGroup.add(band);
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.76, 20), wizMat);
    hat.position.set(0, cy + 0.72, cz - 0.04);
    hat.rotation.x = -0.18;
    driverGroup.add(hat);
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), goldMat);
    star.position.set(0, cy + 0.65, cz + 0.22);
    driverGroup.add(star);
  } else if (character === 'dino') {
    const dinoMat = new THREE.MeshToonMaterial({ color: 0x4ade80, gradientMap: toonGradient() });
    const spikeMat = new THREE.MeshToonMaterial({ color: 0xfacc15, gradientMap: toonGradient() });
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.425, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.63), dinoMat);
    hood.position.set(0, cy + 0.02, cz - 0.02);
    hood.rotation.x = -0.18;
    driverGroup.add(hood);
    const snout = new THREE.Mesh(new RoundedBoxGeometry(0.38, 0.16, 0.24, 4, 0.06), dinoMat);
    snout.position.set(0, cy + 0.31, cz + 0.28);
    driverGroup.add(snout);
    for (const side of [-1, 1]) {
      const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), eyeMat);
      nostril.position.set(side * 0.08, cy + 0.34, cz + 0.39);
      driverGroup.add(nostril);
    }
    const spikeSpots = [
      { y: cy + 0.46, z: cz + 0.06, rx: 0.15, s: 1.0 },
      { y: cy + 0.36, z: cz - 0.2, rx: -0.45, s: 0.9 },
      { y: cy + 0.16, z: cz - 0.4, rx: -1.05, s: 0.78 },
    ];
    for (const sp of spikeSpots) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.095 * sp.s, 0.24 * sp.s, 6), spikeMat);
      horn.position.set(0, sp.y, sp.z);
      horn.rotation.x = sp.rx;
      driverGroup.add(horn);
    }
  }
  return driverGroup;
}

/**
 * 동글동글 귀여운 카트 + 드라이버 캐릭터 모델 (플레이어·AI 공용)
 * @returns {{group:THREE.Group, wheels:Array, brakeLights:THREE.Mesh[], flame:THREE.Group, underglow:THREE.Mesh}}
 */
export function createCarModel({
  bodyColor = 0x38bdf8,
  accentColor = 0xffffff,
  isPlayer = false,
  bodyShape = 'classic',
  character = 'helmet',
  accessory = 'none',
  lowDetail = false,
} = {}) {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  const visuals = new THREE.Group();
  group.add(visuals);

  const paint = paintMaterial(bodyColor);

  // 1) 자동차 모양 6종 (classic / sport / jeep / formula / truck / rocket) — ExtrudeGeometry + 다층 파츠로 고품질 조형
  const isSport = bodyShape === 'sport';
  const isJeep = bodyShape === 'jeep';
  const isFormula = bodyShape === 'formula';
  const isTruck = bodyShape === 'truck';
  const isRocket = bodyShape === 'rocket';
  const chromeMat = new THREE.MeshToonMaterial({ color: 0xe2e8f0, gradientMap: toonGradient() });

  if (isRocket) {
    // 로켓 셔틀: 유선형 Lathe 동체 + 투명 유리 캐노피 + 델타 날개 + 트윈 플라즈마 부스터
    const pts = [
      new THREE.Vector2(0.01, -1.65),
      new THREE.Vector2(0.55, -1.55),
      new THREE.Vector2(0.84, -0.7),
      new THREE.Vector2(0.86, 0.55),
      new THREE.Vector2(0.68, 1.45),
      new THREE.Vector2(0.32, 2.15),
      new THREE.Vector2(0.01, 2.45),
    ];
    const hullGeo = new THREE.LatheGeometry(pts, 24);
    hullGeo.rotateX(Math.PI / 2);
    hullGeo.scale(1.06, 0.72, 1.0);
    const hull = new THREE.Mesh(hullGeo, paint);
    hull.position.set(0, 0.68, 0.05);
    hull.castShadow = true;
    visuals.add(hull);

    const canopy = new THREE.Mesh(
      new THREE.SphereGeometry(0.52, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
      glassMat
    );
    canopy.scale.set(1.0, 0.75, 1.45);
    canopy.position.set(0, 0.96, 0.55);
    visuals.add(canopy);

    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 1.35, 10, 16), whiteMat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(side * 0.96, 0.56, -0.45);
      visuals.add(pod);
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.14, 16), goldMat);
      stripe.rotation.x = Math.PI / 2;
      stripe.position.set(side * 0.96, 0.56, 0.02);
      visuals.add(stripe);
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.34, 16), carbonMat);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.set(side * 0.96, 0.56, -1.28);
      visuals.add(nozzle);
      const deltaWing = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.08, 1.15, 3, 0.03), paint);
      deltaWing.position.set(side * 1.12, 0.52, -0.92);
      deltaWing.rotation.y = side * 0.42;
      visuals.add(deltaWing);
    }
    const tailFin = new THREE.Mesh(new RoundedBoxGeometry(0.14, 0.98, 0.95, 3, 0.05), paint);
    tailFin.position.set(0, 1.5, -1.35);
    tailFin.rotation.x = -0.32;
    visuals.add(tailFin);
  } else if (isFormula) {
    // F1 포뮬러: 날카로운 Extrude 모노코크 + 할로(Halo) 콕핏 + 다단 프론트/리어 윙 + 서스펜션 암
    const fShape = new THREE.Shape();
    fShape.moveTo(-0.22, 2.15);
    fShape.lineTo(0.22, 2.15);
    fShape.lineTo(0.46, 0.85);
    fShape.lineTo(0.52, -1.55);
    fShape.lineTo(-0.52, -1.55);
    fShape.lineTo(-0.46, 0.85);
    fShape.closePath();
    const monoGeo = new THREE.ExtrudeGeometry(fShape, { depth: 0.32, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 3 });
    monoGeo.rotateX(Math.PI / 2);
    const mono = new THREE.Mesh(monoGeo, paint);
    mono.position.set(0, 0.56, 0.0);
    mono.castShadow = true;
    visuals.add(mono);

    const fWing = new THREE.Mesh(new RoundedBoxGeometry(2.52, 0.08, 0.56, 3, 0.03), whiteMat);
    fWing.position.set(0, 0.22, 2.1);
    visuals.add(fWing);
    const fFlap = new THREE.Mesh(new RoundedBoxGeometry(2.38, 0.06, 0.24, 2, 0.02), paint);
    fFlap.position.set(0, 0.3, 1.98);
    fFlap.rotation.x = -0.22;
    visuals.add(fFlap);

    for (const side of [-1, 1]) {
      const endPlate = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.28, 0.64, 2, 0.02), paint);
      endPlate.position.set(side * 1.25, 0.3, 2.08);
      visuals.add(endPlate);
      const sidePod = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.34, 1.65, 4, 0.1), paint);
      sidePod.position.set(side * 0.68, 0.38, -0.22);
      visuals.add(sidePod);
      const intake = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.22, 0.08, 2, 0.02), carbonMat);
      intake.position.set(side * 0.68, 0.4, 0.62);
      visuals.add(intake);
      const armF = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.055, 0.075), carbonMat);
      armF.position.set(side * 0.58, 0.42, 1.25);
      visuals.add(armF);
      const armR = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.055, 0.075), carbonMat);
      armR.position.set(side * 0.58, 0.42, -1.25);
      visuals.add(armR);
    }
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.045, 8, 20, Math.PI), carbonMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 1.05, 0.05);
    visuals.add(halo);
    const airbox = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.54, 0.85, 4, 0.1), paint);
    airbox.position.set(0, 1.08, -0.78);
    visuals.add(airbox);
    const rWing = new THREE.Mesh(new RoundedBoxGeometry(2.14, 0.12, 0.52, 3, 0.04), paint);
    rWing.position.set(0, 1.44, -1.78);
    visuals.add(rWing);
    for (const side of [-1, 1]) {
      const rEnd = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.44, 0.6, 2, 0.02), whiteMat);
      rEnd.position.set(side * 1.07, 1.32, -1.78);
      visuals.add(rEnd);
    }
  } else if (isTruck) {
    // 미니 픽업트럭: 둥글게 깎은 앞 후드 + 사이드 미러 + 그릴 + 오픈 짐칸(금장 보물상자)
    const base = new THREE.Mesh(new RoundedBoxGeometry(1.98, 0.46, 3.6, 4, 0.12), paint);
    base.position.set(0, 0.46, -0.05);
    base.castShadow = true;
    visuals.add(base);
    const hood = new THREE.Mesh(new RoundedBoxGeometry(1.78, 0.44, 0.72, 4, 0.12), paint);
    hood.position.set(0, 0.72, 1.46);
    visuals.add(hood);
    const grille = new THREE.Mesh(new RoundedBoxGeometry(1.15, 0.26, 0.08, 3, 0.03), chromeMat);
    grille.position.set(0, 0.66, 1.83);
    visuals.add(grille);
    const cab = new THREE.Mesh(new RoundedBoxGeometry(1.82, 0.96, 1.32, 5, 0.16), paint);
    cab.position.set(0, 1.18, 0.52);
    cab.castShadow = true;
    visuals.add(cab);
    const windShield = new THREE.Mesh(new RoundedBoxGeometry(1.54, 0.52, 0.14, 3, 0.04), glassMat);
    windShield.position.set(0, 1.26, 1.16);
    windShield.rotation.x = -0.14;
    visuals.add(windShield);
    for (const sign of [1, -1]) {
      const mirror = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.14, 0.12, 2, 0.03), chromeMat);
      mirror.position.set(sign * 1.02, 1.15, 1.05);
      visuals.add(mirror);
      const bedWall = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.52, 1.64, 3, 0.05), whiteMat);
      bedWall.position.set(sign * 0.9, 0.94, -0.92);
      visuals.add(bedWall);
    }
    const tailGate = new THREE.Mesh(new RoundedBoxGeometry(1.94, 0.52, 0.18, 3, 0.05), whiteMat);
    tailGate.position.set(0, 0.94, -1.68);
    visuals.add(tailGate);
    const crate = new THREE.Mesh(new RoundedBoxGeometry(0.9, 0.6, 0.9, 3, 0.08), goldMat);
    crate.position.set(0, 0.96, -0.96);
    visuals.add(crate);
    const crateBand = new THREE.Mesh(new RoundedBoxGeometry(0.94, 0.14, 0.94, 2, 0.02), carbonMat);
    crateBand.position.set(0, 1.02, -0.96);
    visuals.add(crateBand);
  } else if (isJeep) {
    // 몬스터 버기: 입체 섀시 + 오버펜더 + 튜브 롤케이지 + 4구 루프 LED 바 + 스페어 휠
    const chassis = new THREE.Mesh(new RoundedBoxGeometry(1.84, 0.66, 3.24, 5, 0.18), paint);
    chassis.position.set(0, 0.78, -0.04);
    chassis.castShadow = true;
    visuals.add(chassis);
    const hoodSlope = new THREE.Mesh(new RoundedBoxGeometry(1.48, 0.28, 1.05, 4, 0.1), paint);
    hoodSlope.position.set(0, 1.06, 0.98);
    hoodSlope.rotation.x = 0.16;
    visuals.add(hoodSlope);
    const grille = new THREE.Mesh(new RoundedBoxGeometry(1.18, 0.28, 0.08, 3, 0.03), carbonMat);
    grille.position.set(0, 0.8, 1.59);
    visuals.add(grille);
    const rollBar = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.085, 10, 22, Math.PI), whiteMat);
    rollBar.position.set(0, 1.28, -0.58);
    visuals.add(rollBar);
    const roofBar = new THREE.Mesh(new RoundedBoxGeometry(1.48, 0.12, 0.32, 3, 0.04), carbonMat);
    roofBar.position.set(0, 2.08, -0.55);
    visuals.add(roofBar);
    for (const lx of [-0.48, -0.16, 0.16, 0.48]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
      lamp.position.set(lx, 2.2, -0.45);
      visuals.add(lamp);
    }
    const spareTire = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.16, 12, 22), tireMat);
    spareTire.position.set(0, 0.96, -1.86);
    visuals.add(spareTire);
    const spareHub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.16, 14), chromeMat);
    spareHub.rotation.x = Math.PI / 2;
    spareHub.position.set(0, 0.96, -1.86);
    visuals.add(spareHub);
  } else if (isSport) {
    // 스피드 스포츠: ExtrudeGeometry 쐐기형 GT 바디 + 에어덕트 + 루프 스쿱 + 2단 카본 리어 윙
    const sShape = new THREE.Shape();
    sShape.moveTo(-0.62, 1.98);
    sShape.lineTo(0.62, 1.98);
    sShape.lineTo(0.98, 1.05);
    sShape.lineTo(1.02, -1.48);
    sShape.lineTo(0.76, -1.82);
    sShape.lineTo(-0.76, -1.82);
    sShape.lineTo(-1.02, -1.48);
    sShape.lineTo(-0.98, 1.05);
    sShape.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(sShape, { depth: 0.34, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.09, bevelSegments: 4 });
    bodyGeo.rotateX(Math.PI / 2);
    const chassis = new THREE.Mesh(bodyGeo, paint);
    chassis.position.set(0, 0.62, 0.0);
    chassis.castShadow = true;
    visuals.add(chassis);

    const hoodIntake = new THREE.Mesh(new RoundedBoxGeometry(0.74, 0.1, 0.48, 3, 0.03), carbonMat);
    hoodIntake.position.set(0, 0.72, 1.15);
    visuals.add(hoodIntake);
    const splitter = new THREE.Mesh(new RoundedBoxGeometry(2.08, 0.07, 0.56, 3, 0.03), carbonMat);
    splitter.position.set(0, 0.2, 1.85);
    visuals.add(splitter);
    const bigWing = new THREE.Mesh(new RoundedBoxGeometry(2.14, 0.1, 0.48, 4, 0.04), paint);
    bigWing.position.set(0, 1.26, -1.68);
    visuals.add(bigWing);
    const wingSub = new THREE.Mesh(new RoundedBoxGeometry(1.94, 0.06, 0.24, 3, 0.02), carbonMat);
    wingSub.position.set(0, 1.1, -1.68);
    visuals.add(wingSub);
    for (const sign of [1, -1]) {
      const mirror = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.12, 0.18, 3, 0.04), paint);
      mirror.position.set(sign * 1.04, 0.82, 0.56);
      visuals.add(mirror);
    }
  } else {
    // 동글 클래식 카트: ExtrudeGeometry 유선형 카트 바디 + 앞 카울 데칼 + 사이드 에어덕트 + 크롬 롤후프
    const cShape = new THREE.Shape();
    cShape.moveTo(-0.56, 1.72);
    cShape.quadraticCurveTo(0, 2.02, 0.56, 1.72);
    cShape.lineTo(0.92, 0.75);
    cShape.lineTo(0.92, -1.42);
    cShape.quadraticCurveTo(0, -1.78, -0.92, -1.42);
    cShape.lineTo(-0.92, 0.75);
    cShape.closePath();
    const cGeo = new THREE.ExtrudeGeometry(cShape, { depth: 0.42, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.12, bevelSegments: 4 });
    cGeo.rotateX(Math.PI / 2);
    const chassis = new THREE.Mesh(cGeo, paint);
    chassis.position.set(0, 0.74, -0.02);
    chassis.castShadow = true;
    visuals.add(chassis);

    const cowl = new THREE.Mesh(new RoundedBoxGeometry(1.06, 0.28, 0.88, 5, 0.12), whiteMat);
    cowl.position.set(0, 0.76, 1.05);
    cowl.rotation.x = 0.12;
    visuals.add(cowl);
    const racingStripe = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.06, 1.25, 3, 0.03), goldMat);
    racingStripe.position.set(0, 0.89, 0.96);
    visuals.add(racingStripe);
    const rollHoop = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.065, 10, 20, Math.PI), chromeMat);
    rollHoop.position.set(0, 1.04, -0.78);
    visuals.add(rollHoop);
  }
  // 둥글둥글 앞뒤 화이트 범퍼·사이드 쿠션 (원격 차량은 생략 — draw call 대폭 절감)
  if (!lowDetail) {
    const frontBumper = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.13, 12, 24, Math.PI), whiteMat);
    frontBumper.rotation.x = Math.PI / 2;
    frontBumper.rotation.z = Math.PI;
    frontBumper.scale.set(1.18, 0.65, 1);
    frontBumper.position.set(0, 0.34, 1.48);
    visuals.add(frontBumper);

    const rearBumper = new THREE.Mesh(new RoundedBoxGeometry(1.88, 0.24, 0.36, 5, 0.12), whiteMat);
    rearBumper.position.set(0, 0.36, -1.72);
    visuals.add(rearBumper);

    for (const sign of [1, -1]) {
      const sidePod = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.34, 1.55, 5, 0.15), whiteMat);
      sidePod.position.set(sign * 0.94, 0.42, -0.05);
      visuals.add(sidePod);
    }
  }

  // 2) 동그란 눈 모양 헤드라이트 (귀여운 포인트! · 원격 차량은 생략)
  if (!lowDetail) {
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfffbeb, toneMapped: false });
    for (const sign of [1, -1]) {
      const rim = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 12), whiteMat);
      rim.scale.set(1, 1, 0.6);
      rim.position.set(sign * 0.52, 0.64, 1.72);
      visuals.add(rim);

      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), headMat);
      lamp.scale.set(1, 1, 0.5);
      lamp.position.set(sign * 0.52, 0.64, 1.78);
      visuals.add(lamp);
    }
  }

  // 3) 둥근 미등 (동글동글한 원형 테일램프 · 원격 차량은 생략)
  const brakeLights = [];
  if (!lowDetail) {
    const brakeMat = new THREE.MeshBasicMaterial({ color: 0xff4d6d, toneMapped: false });
    for (const sign of [1, -1]) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.12, 16), whiteMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(sign * 0.58, 0.64, -1.7);
      visuals.add(ring);

      const l = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), brakeMat);
      l.scale.set(1, 1, 0.55);
      l.position.set(sign * 0.58, 0.64, -1.76);
      visuals.add(l);
      brakeLights.push(l);
    }
  }

  // 4) 귀여운 둥근 리어 윙 (+ 디테일은 원격 차량 생략)
  const wing = new THREE.Mesh(new RoundedBoxGeometry(1.48, 0.12, 0.36, 4, 0.06), whiteMat);
  wing.position.set(0, 1.06, -1.52);
  visuals.add(wing);

  if (!lowDetail) {
    for (const sign of [1, -1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.36, 10), paint);
      post.position.set(sign * 0.44, 0.88, -1.52);
      visuals.add(post);

      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.28, 14), carbonMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(sign * 0.32, 0.36, -1.84);
      visuals.add(pipe);
    }

    // 5) 오픈 콕핏 + 스티어링 휠
    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.92, 0.66, 0.32, 5, 0.14), carbonMat);
    seat.position.set(0, 0.92, -0.58);
    seat.rotation.x = -0.15;
    visuals.add(seat);

    const steeringCol = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.5, 10), carbonMat);
    steeringCol.position.set(0, 0.88, 0.52);
    steeringCol.rotation.x = -0.45;
    visuals.add(steeringCol);

    const steeringWheel = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.045, 10, 20), carbonMat);
    steeringWheel.position.set(0, 1.04, 0.36);
    steeringWheel.rotation.x = -0.45;
    visuals.add(steeringWheel);
  }

  // 드라이버 캐릭터 (8종 공용 — 고품질 얼굴·표정·모자 + 레이싱 수트)
  const driverGroup = new THREE.Group();
  const skinMat = new THREE.MeshToonMaterial({ color: 0xffdfc4, gradientMap: toonGradient() });
  const pinkMat = new THREE.MeshToonMaterial({ color: 0xf472b6, gradientMap: toonGradient() });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });

  const torso = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.46, 0.36, 4, 0.14), paint);
  torso.position.set(0, 0.96, -0.18);
  driverGroup.add(torso);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.09, 14), whiteMat);
  collar.position.set(0, 1.18, -0.17);
  driverGroup.add(collar);

  const headGroup = createDriverHead({ character, bodyColor, paint, skinMat, pinkMat, eyeMat });
  driverGroup.add(headGroup);

  visuals.add(driverGroup);

  // 악세사리 커스터마이징 (wing / flag / halo / antenna) — 입체감 강화
  if (accessory === 'wing') {
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 3; tier++) {
        const blade = new THREE.Mesh(new RoundedBoxGeometry(0.95 - tier * 0.18, 0.08, 0.34, 3, 0.04), tier === 1 ? goldMat : whiteMat);
        blade.position.set(side * (1.28 - tier * 0.12), 0.96 - tier * 0.16, -0.82 - tier * 0.1);
        blade.rotation.z = side * (0.32 - tier * 0.12);
        blade.rotation.y = -side * 0.22;
        visuals.add(blade);
      }
    }
  } else if (accessory === 'flag') {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 1.55, 8), whiteMat);
    pole.position.set(-0.76, 1.4, -1.52);
    visuals.add(pole);
    const flagMesh = new THREE.Mesh(new RoundedBoxGeometry(0.72, 0.44, 0.05, 2, 0.02), new THREE.MeshToonMaterial({ color: 0xfacc15, gradientMap: toonGradient() }));
    flagMesh.position.set(-0.4, 1.96, -1.52);
    visuals.add(flagMesh);
    const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.3, 0.07), whiteMat);
    crossV.position.set(-0.4, 1.96, -1.52);
    const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.09, 0.07), whiteMat);
    crossH.position.set(-0.4, 2.0, -1.52);
    visuals.add(crossV, crossH);
  } else if (accessory === 'halo') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.065, 10, 24), goldMat);
    ring.position.set(0, 1.2, -1.68);
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.045, 8, 20), new THREE.MeshToonMaterial({ color: 0x38bdf8, gradientMap: toonGradient() }));
    innerRing.position.set(0, 1.2, -1.68);
    visuals.add(ring, innerRing);
  } else if (accessory === 'antenna') {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 1.15, 8), whiteMat);
    rod.position.set(0.68, 1.28, -1.45);
    visuals.add(rod);
    const starBall = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), goldMat);
    starBall.position.set(0.68, 1.9, -1.45);
    visuals.add(starBall);
    const starRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.035, 8, 18), whiteMat);
    starRing.rotation.x = Math.PI / 3;
    starRing.position.set(0.68, 1.9, -1.45);
    visuals.add(starRing);
  } else if (accessory === 'balloon') {
    const bColors = [0xf43f5e, 0x38bdf8, 0xfacc15];
    for (let k = 0; k < 3; k++) {
      const ox = (k - 1) * 0.24;
      const oy = 2.0 + (k === 1 ? 0.22 : 0);
      const oz = -1.52 + (k === 1 ? 0.12 : 0);
      const line = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.9, 6), whiteMat);
      line.position.set(0.42 + ox * 0.4, oy - 0.52, oz);
      visuals.add(line);
      const bal = new THREE.Mesh(
        new THREE.SphereGeometry(0.24, 14, 12),
        new THREE.MeshToonMaterial({ color: bColors[k], gradientMap: toonGradient() })
      );
      bal.scale.set(1, 1.18, 1);
      bal.position.set(0.42 + ox, oy, oz);
      visuals.add(bal);
    }
  } else if (accessory === 'cape') {
    const cape = new THREE.Mesh(
      new RoundedBoxGeometry(1.18, 0.08, 1.35, 3, 0.03),
      new THREE.MeshToonMaterial({ color: 0xe11d48, gradientMap: toonGradient() })
    );
    cape.position.set(0, 1.24, -1.18);
    cape.rotation.x = 0.34;
    visuals.add(cape);
  } else if (accessory === 'rainbow') {
    const rColors = [0xf43f5e, 0xfacc15, 0x4ade80, 0x38bdf8];
    rColors.forEach((col, idx) => {
      const arc = new THREE.Mesh(
        new THREE.TorusGeometry(0.72 - idx * 0.1, 0.045, 8, 20, Math.PI),
        new THREE.MeshToonMaterial({ color: col, gradientMap: toonGradient() })
      );
      arc.position.set(0, 0.95, -1.78);
      visuals.add(arc);
    });
  }

  // 1인칭 전환 시 가릴 상단 캐빈/드라이버 참조
  const cabin = driverGroup;
  const roof = wing;

  // 6) 차종별 비율에 맞춘 바퀴 4개
  const wheels = [];
  const wheelScale = isJeep ? 1.28 : isFormula ? 1.06 : 1.0;
  const wheelX = isFormula ? 1.16 : isJeep ? 1.06 : 0.96;
  for (const sign of [1, -1]) {
    for (const [z, front] of [[isFormula ? 1.35 : 1.08, true], [isFormula ? -1.25 : -1.08, false]]) {
      const w = makeWheel(front, lowDetail);
      w.steer.scale.setScalar(wheelScale);
      w.steer.position.x = sign * wheelX;
      w.steer.position.y = WHEEL_R * wheelScale;
      w.steer.position.z = z;
      w.side = sign;
      visuals.add(w.steer);
      wheels.push(w);
    }
  }
  visuals.scale.set(1.05, 1.05, 1.0);

  // 그림자/은은한 바닥 링
  const underglow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 4.2),
    new THREE.MeshBasicMaterial({
      map: glowTexture(),
      color: accentColor,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  underglow.rotation.x = -Math.PI / 2;
  underglow.position.y = 0.06;
  visuals.add(underglow);

  // 부스트 화염 (동글동글한 쌍발 불꽃) — 원격 차량은 만들지 않음
  const flame = new THREE.Group();
  for (const sign of lowDetail ? [] : [1, -1]) {
    const outer = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 1.35, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x5ce9ff,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );
    outer.rotation.x = -Math.PI / 2;
    outer.position.set(sign * 0.32, 0, -0.68);
    flame.add(outer);
    const inner = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 0.85, 10, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    );
    inner.rotation.x = -Math.PI / 2;
    inner.position.set(sign * 0.32, 0, -0.45);
    flame.add(inner);
  }
  flame.position.set(0, 0.36, -1.86);
  flame.visible = false;
  visuals.add(flame);

  if (isPlayer) {
    const key = new THREE.PointLight(0xfffbeb, 4.5, 12, 2);
    key.position.set(0, 3.6, 0.4);
    visuals.add(key);
  }

  return { group, visuals, wheels, brakeLights, flame, underglow, cabin, roof };
}

/** 원격(다른 참가자) 차량은 그림자를 만들지 않아 20명 동시 접속 시 그림자 부하를 줄인다 */
function applyLightweight(group) {
  group.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = false;
    o.receiveShadow = false;
  });
}

/**
 * 차량 상태 + 물리 (플레이어·원격 참가자 공용)
 */
export class Car {
  constructor({
    scene,
    track,
    bodyColor = 0x25c8ff,
    accentColor = 0x9ff7ff,
    isPlayer = true,
    name = '나',
    bodyShape = 'classic',
    character = 'helmet',
    accessory = 'none',
    lowDetail = false,
  }) {
    this.scene = scene;
    this.track = track;
    this.isPlayer = isPlayer;
    this.name = name;
    this.color = bodyColor;
    this.accentColor = accentColor;
    this.bodyShape = bodyShape;
    this.character = character;
    this.accessory = accessory;

    this.lowDetail = lowDetail;
    const model = createCarModel({ bodyColor, accentColor, isPlayer, bodyShape, character, accessory, lowDetail });
    if (lowDetail) applyLightweight(model.group);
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
    this._smoothHeight = 0;
    this._slope = 0;
    // 공중(점프대) 상태
    this.airY = 0;
    this.airVy = 0;
    this.airborne = false;
    this.airTime = 0;
    this.airCooldown = 0;
    this.crashed = false;
    this.finished = false;
    // 바나나 스핀 아웃 상태 (2026-12-23)
    this.spinTimer = 0;
    this.spinDuration = 0;
    this.spinDir = 1;

    // 매 프레임 임시 객체 (GC 방지)
    this._fwd = new THREE.Vector3();
    this._sample = { u: 0, p: new THREE.Vector3(), t: new THREE.Vector3(), l: new THREE.Vector3(), index: 0 };
    this._proj = { index: 0, progress: 0, lateral: 0, center: null, tangent: null, left: null, height: 0, slope: 0, distance: 0 };
    this._braking = false;

    this.reset();
  }

  setCustomization({ bodyColor, bodyShape, character, accessory } = {}) {
    if (bodyColor !== undefined) this.color = bodyColor;
    if (bodyShape !== undefined) this.bodyShape = bodyShape;
    if (character !== undefined) this.character = character;
    if (accessory !== undefined) this.accessory = accessory;
    const prevPos = this.group.position.clone();
    const prevRot = this.group.rotation.clone();
    const prevVis = this.group.visible;
    this.scene.remove(this.group);
    const model = createCarModel({
      bodyColor: this.color,
      accentColor: this.accentColor,
      isPlayer: this.isPlayer,
      bodyShape: this.bodyShape,
      character: this.character,
      accessory: this.accessory,
      lowDetail: this.lowDetail,
    });
    if (this.lowDetail) applyLightweight(model.group);
    this.model = model;
    this.group = model.group;
    this.wheels = model.wheels;
    this.brakeLights = model.brakeLights;
    this.flame = model.flame;
    this.underglow = model.underglow;
    this.cabin = model.cabin;
    this.roof = model.roof;
    this.visuals = model.visuals;
    this.group.name = `car:${this.name}`;
    this.group.position.copy(prevPos);
    this.group.rotation.copy(prevRot);
    this.group.visible = prevVis;
    this.scene.add(this.group);
  }

  reset(spawnLateral = 0, spawnRow = 0) {
    const spawn = this.track.getSpawn(spawnLateral, spawnRow);
    this.position.copy(spawn.position);
    this.yaw = spawn.yaw;
    this.speed = 0;
    this.steerSmooth = 0;
    this.progress = spawn.progress;
    this.prevProgress = spawn.progress;
    this.lap = -1;
    this.lateral = spawnLateral;
    this.hintIndex = null;
    this.stunTimer = 0;
    this.boostTimer = 0;
    this.boostMultiplier = 1;
    this.autoTimer = 0;
    this.offroad = false;
    this._wallRoll = 0;
    this._smoothHeight = spawn.position.y;
    this._slope = 0;
    this.airY = 0;
    this.airVy = 0;
    this.airborne = false;
    this.airTime = 0;
    this.airCooldown = 0;
    this.finished = false;
    this.spinTimer = 0;
    this.spinDuration = 0;
    this.spinDir = 1;
    if (this.visuals) this.visuals.rotation.y = 0;
    this.group.visible = true;
    this._placeVisual(0);
  }

  get forward() {
    return this.forwardInto(this._fwd);
  }

  /** forward 벡터를 미리 만들어 둔 객체에 써서 반환 (매 프레임 할당 없음) */
  forwardInto(out = this._fwd) {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** 진행도/랩을 직접 지정해 트랙 위로 이동 (체인지 아이템·복귀용) */
  setProgress(progress, lap = this.lap) {
    const p = ((progress % 1) + 1) % 1;
    this.progress = p;
    this.prevProgress = p;
    this.lap = lap;
    this.cancelAir();
    const s = this.track.sampleAt(p, this._sample);
    this.position.copy(s.p).addScaledVector(s.l, this.lateral);
    this.hintIndex = s.index;
    this.yaw = Math.atan2(s.t.x, s.t.z);
    this._placeVisual(0);
  }

  /** 점프대 발사 — 공중에 떠 있는 동안에는 다시 발사되지 않는다 */
  launch(velocity = CONFIG.jumpVelocity) {
    if (this.airborne || this.airCooldown > 0 || this.finished) return false;
    this.airborne = true;
    this.airVy = velocity;
    this.airY = 0.05;
    this.airTime = 0;
    return true;
  }

  /** 공중 상태를 즉시 끝낸다(복귀·순간이동·리셋) */
  cancelAir() {
    this.airborne = false;
    this.airY = 0;
    this.airVy = 0;
    this.airTime = 0;
  }

  get kmh() {
    return Math.round(this.speed * 3.6);
  }

  /**
   * 원격 참가자용 경량 상태 적용 — 트랙 투영(project)과 임시 객체 할당 없이
   * 진행도/좌우 오프셋만으로 위치를 잡는다 (20명 동시 보간 시 부하 최소화).
   */
  applyRemoteState(lap, progress, lateral, dt = 0) {
    const p = ((progress % 1) + 1) % 1;
    this.lap = lap;
    this.progress = p;
    this.lateral = lateral;
    const s = this.track.sampleAt(p, this._sample);
    this.position.copy(s.p).addScaledVector(s.l, lateral);
    this.group.position.copy(this.position);
    this.hintIndex = s.index;
    if (typeof this.targetYaw === 'number' && dt > 0) {
      let dy = this.targetYaw - this.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      this.yaw += dy * Math.min(1, 12 * dt);
    } else if (dt <= 0) {
      this.yaw = Math.atan2(s.t.x, s.t.z);
    }
    this.group.rotation.y = this.yaw;
    // 원격 차량의 바나나 스핀 아웃 연출 (피격 이벤트를 받은 쪽이 visualOnly 로 켠다)
    if (this.spinTimer > 0) {
      if (dt > 0) {
        this.spinTimer -= dt;
        if (this.spinTimer <= 0) {
          this.spinTimer = 0;
          this.spinDuration = 0;
        }
      }
      this.visuals.rotation.y = bananaSpinAngle({
        spinTimer: this.spinTimer,
        spinDuration: this.spinDuration,
        spinDir: this.spinDir,
      });
    } else if (this.visuals.rotation.y !== 0) {
      this.visuals.rotation.y = 0;
    }
    if (dt > 0) {
      this.wheelSpin += (this.speed / 0.42) * dt;
      for (const w of this.wheels) w.spin.rotation.x = this.wheelSpin;
    }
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
   * 바나나 껍질을 밟았을 때의 스핀 아웃 — 빙글빙글 회전 + 순간 감속 + 조향 잠깐 방해.
   * visualOnly 는 원격 차량 연출용(속도/부스트는 건드리지 않는다).
   */
  applySpinOut(duration = CONFIG.bananaSpinDuration, { speedFactor = CONFIG.bananaHitSpeedFactor, dir = 1, visualOnly = false } = {}) {
    if (!(duration > 0)) return;
    this.spinTimer = Math.max(this.spinTimer, duration);
    this.spinDuration = Math.max(this.spinDuration || 0, duration);
    this.spinDir = dir >= 0 ? 1 : -1;
    if (!visualOnly) {
      const f = Number.isFinite(Number(speedFactor)) ? Math.max(0.1, Math.min(1, Number(speedFactor))) : CONFIG.bananaHitSpeedFactor;
      this.speed *= f;
      this.boostTimer = 0;
      this.autoTimer = 0;
      this.steerSmooth = 0;
    }
  }

  /**
   * @param {number} dt
   * @param {{steer:number, throttle?:boolean}} input
   * @param {boolean} racing - 카운트다운 전에는 false
   */
  update(dt, input, racing = true) {
    dt = Math.min(dt, 0.05);

    // 완주 후에는 진행도/랩을 고정한다 (순위가 흔들리지 않도록)
    if (this.finished) {
      if (this.airborne) this.cancelAir();
      this.speed *= Math.exp(-6 * dt);
      if (this.speed < 0.2) this.speed = 0;
      this.wheelSpin += (this.speed / WHEEL_R) * dt;
      for (const w of this.wheels) w.spin.rotation.x = this.wheelSpin;
      this._updateBrakeLights();
      return;
    }

    const speedFactor = THREE.MathUtils.clamp(this.speed / 18, 0, 1);
    void speedFactor;

    let steerTarget = racing ? THREE.MathUtils.clamp(input.steer || 0, -1, 1) : 0;

    // 오토 드라이브: 트랙을 따라 자동 조향 (스핀 아웃 중에는 조향 불가)
    if (this.autoTimer > 0 && racing && this.spinTimer <= 0) {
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
    } else if (this.spinTimer > 0) {
      // 바나나 스핀 아웃: 조향이 잠기고 속도가 순간 크게 줄었다가 서서히 회복한다
      this.spinTimer -= dt;
      if (this.spinTimer <= 0) {
        this.spinTimer = 0;
        this.spinDuration = 0;
      }
      const spinTarget = CONFIG.cruiseSpeed * CONFIG.bananaSpinMinSpeedRatio;
      this.speed += (spinTarget - this.speed) * Math.min(1, 5 * dt);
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
      // 고저차가 몸으로 느껴지게: 내리막은 조금 빨라지고 오르막은 조금 느려진다
      if (!this.airborne) target *= slopeSpeedFactor(this._slope, CONFIG.slopeSpeedFactor);
      target = Math.min(target, CONFIG.maxSpeed);
      const rate = target > this.speed ? CONFIG.acceleration : CONFIG.acceleration * 2.4;
      const prev = this.speed;
      this.speed += (target - this.speed) * Math.min(1, rate * dt * 0.22 + dt * 1.2);
      this.accelVisual += ((this.speed - prev) / Math.max(dt, 0.001) - this.accelVisual) * Math.min(1, 6 * dt);
    } else {
      this.speed += (0 - this.speed) * Math.min(1, 4 * dt);
    }

    // ── 조향 ────────────────────────────────────────────────
    if (racing && this.stunTimer <= 0 && this.spinTimer <= 0) {
      let authority = 0.42 + 0.58 * Math.min(1, this.speed / 26);
      const offroadGrip = this.offroad ? 0.72 : 1;
      // 공중에서는 조향이 살짝 둔해진다(과하게 꺾어 벽으로 날아가지 않게)
      if (this.airborne) authority *= CONFIG.airSteerFactor;
      this.yaw -= this.steerSmooth * CONFIG.steerRate * authority * offroadGrip * dt;
    }

    // ── 이동 ────────────────────────────────────────────────
    const f = this.forwardInto(this._fwd);
    this.position.addScaledVector(f, this.speed * dt);

    // ── 트랙 투영 ────────────────────────────────────────────
    const proj = this.track.project(this.position, this.hintIndex, this._proj);
    this.hintIndex = proj.index;
    this.lateral = proj.lateral;
    this.prevProgress = this.progress;
    this.progress = proj.progress;

    const dp = this.progress - this.prevProgress;
    if (dp < -0.5) this.lap += 1;
    else if (dp > 0.5) this.lap -= 1;

    this._slope = proj.slope;

    // ── 공중(점프대) 물리 ───────────────────────────────────
    if (this.airCooldown > 0) this.airCooldown -= dt;
    if (this.airborne) {
      this.airTime += dt;
      const air = stepAirborne(this, dt, CONFIG.jumpGravity);
      if (air.landed) {
        this.airCooldown = CONFIG.jumpCooldown;
        const airTime = this.airTime;
        this.airTime = 0;
        this.onLand?.(airTime);
      }
    }

    // ── 트랙 이탈 방지 (아스팔트 안쪽으로 부드럽게 미끄러지는 가이드) ──
    const guideLimit = CONFIG.roadWidth / 2 - 1.9;
    if (Math.abs(this.lateral) > guideLimit) {
      const sign = Math.sign(this.lateral);
      const center = this.track.sampleAt(this.progress, this._sample);
      this.position.copy(center.p).addScaledVector(center.l, sign * guideLimit);
      this.lateral = sign * guideLimit;

      // 진행 각도를 트랙 접선(t) 방향으로 부드럽게 정렬 (벽에 걸려 멈추지 않음)
      const tangentYaw = Math.atan2(center.t.x, center.t.z);
      let diff = tangentYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, 12 * dt);
      this._wallRoll += (-sign * 0.04 - this._wallRoll) * Math.min(1, 8 * dt);
    }

    this.offroad = false;
    this._wallRoll *= Math.pow(0.04, dt);

    this._placeVisual(dt, proj);

    if (this.lap >= CONFIG.laps && !this.finished) {
      this.finished = true;
      // 결승선 통과 지점에서 거리 고정 (3.0바퀴)
      this.lap = CONFIG.laps;
      this.progress = 0;
      this.prevProgress = 0;
      this.onFinish?.();
    }
  }

  _updateBrakeLights() {
    const braking = this.stunTimer > 0 || (!this.isBoosting && this.speed < CONFIG.cruiseSpeed * 0.5);
    if (braking === this._braking) return;
    this._braking = braking;
    for (const l of this.brakeLights) l.material.color.setHex(braking ? 0xff3048 : 0x9a1020);
  }

  /** 차체끼리 충돌 후에도 펜스 바깥으로 밀려나지 않게 즉시 보정 */
  clampToTrack() {
    const proj = this.track.project(this.position, this.hintIndex, this._proj);
    this.hintIndex = proj.index;
    this.progress = proj.progress;
    this.lateral = proj.lateral;
    const guideLimit = CONFIG.roadWidth / 2 - 1.9;
    if (Math.abs(this.lateral) > guideLimit) {
      const sign = Math.sign(this.lateral);
      const center = this.track.sampleAt(this.progress, this._sample);
      this.position.copy(center.p).addScaledVector(center.l, sign * guideLimit);
      this.lateral = sign * guideLimit;
    }
    this._placeVisual(0, proj);
  }

  _placeVisual(dt, proj = null) {
    const p = proj || this.track.project(this.position, this.hintIndex, this._proj);
    const targetH = p.height;
    if (dt > 0) {
      this._smoothHeight += (targetH - this._smoothHeight) * (1 - Math.exp(-16 * dt));
    } else {
      this._smoothHeight = targetH;
    }
    const height = this._smoothHeight;
    const bob = Math.sin(performance.now() * 0.008 + this.speed * 0.02) * Math.min(this.speed / 120, 0.018);

    this.group.position.set(this.position.x, height + bob + this.airY, this.position.z);
    this.group.rotation.y = this.yaw;

    // 바나나 스핀 아웃: 모델(visuals)만 빙글빙글 회전 — 차체 방향/진행 판정은 그대로
    if (this.spinTimer > 0 && this.spinDuration > 0) {
      this.visuals.rotation.y = bananaSpinAngle({
        spinTimer: this.spinTimer,
        spinDuration: this.spinDuration,
        spinDir: this.spinDir,
      });
    } else if (this.visuals.rotation.y !== 0) {
      this.visuals.rotation.y = 0;
    }

    const speedRatio = Math.min(this.speed / CONFIG.cruiseSpeed, 1.5);
    const roll = this.steerSmooth * speedRatio * 0.085 + (this._wallRoll || 0);
    let pitch = THREE.MathUtils.clamp(-this.accelVisual * 0.0035, -0.04, 0.04) + (this.isBoosting ? 0.012 : 0);
    // 공중에서는 오를 때 코를 들고 내려올 때 코를 숙인다
    if (this.airborne) pitch += THREE.MathUtils.clamp(-this.airVy * 0.011, -0.17, 0.17);
    this.group.rotation.z += (roll - this.group.rotation.z) * (dt > 0 ? 1 - Math.exp(-14 * dt) : 1);
    this.group.rotation.x += (pitch - this.group.rotation.x) * (dt > 0 ? 1 - Math.exp(-12 * dt) : 1);

    // 바퀴 회전 + 앞바퀴 조향
    this.wheelSpin += (this.speed / WHEEL_R) * dt;
    for (const w of this.wheels) {
      w.spin.rotation.x = this.wheelSpin;
      if (w.isFront) w.steer.rotation.y = -this.steerSmooth * 0.46;
    }

    // 화염 / 언더글로우 애니메이션
    this.flame.visible = this.isBoosting;
    if (this.isBoosting) {
      const flicker = 0.75 + Math.random() * 0.5;
      this.flame.scale.set(flicker, flicker, 1.1 + Math.random() * 0.5);
    }
    this.underglow.material.opacity = 0.4 + Math.sin(performance.now() * 0.004) * 0.1 + (this.isBoosting ? 0.2 : 0);

    // 제동등 (상태가 바뀔 때만 색 갱신)
    this._updateBrakeLights();
  }
}
