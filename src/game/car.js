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

const carbonMat = new THREE.MeshToonMaterial({ color: 0x475569, gradientMap: toonGradient() });
const tireMat = new THREE.MeshToonMaterial({ color: 0x263143, gradientMap: toonGradient() });
const rimMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient() });
const glassMat = new THREE.MeshToonMaterial({ color: 0xe0f2fe, gradientMap: toonGradient() });
const whiteMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient() });
const goldMat = new THREE.MeshToonMaterial({ color: 0xffd54f, gradientMap: toonGradient() });

function makeWheel(isFront) {
  const steer = new THREE.Group();
  const spin = new THREE.Group();
  steer.add(spin);

  // 통통하고 동글동글한 카트 타이어 (지오메트리를 먼저 회전해 X/Y/Z 스케일이 굴림 원형을 찌그러뜨리지 않게 함)
  const tireGeo = new THREE.TorusGeometry(0.28, 0.13, 14, 28);
  tireGeo.rotateY(Math.PI / 2);
  tireGeo.scale(1.38, 1, 1);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  spin.add(tire);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.34, 20), rimMat);
  hub.rotation.z = Math.PI / 2;
  spin.add(hub);

  // 귀여운 둥근 휠캡 + 5스포크 디테일
  for (const side of [-1, 1]) {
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
} = {}) {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  const visuals = new THREE.Group();
  group.add(visuals);

  const paint = paintMaterial(bodyColor);

  // 1) 자동차 모양 (classic / sport / jeep / formula / truck) — 차종별 개성 뚜렷한 실루엣
  const isSport = bodyShape === 'sport';
  const isJeep = bodyShape === 'jeep';
  const isFormula = bodyShape === 'formula';
  const isTruck = bodyShape === 'truck';
  const chassisH = isJeep ? 0.76 : isTruck ? 0.62 : isFormula ? 0.30 : isSport ? 0.42 : 0.56;
  const chassisW = isFormula ? 1.24 : isSport ? 1.72 : isTruck ? 1.94 : 1.78;
  const chassis = new THREE.Mesh(
    new RoundedBoxGeometry(chassisW, chassisH, isFormula ? 3.65 : 3.25, 6, isSport || isFormula ? 0.14 : 0.26),
    paint
  );
  chassis.position.set(0, isJeep ? 0.62 : isFormula ? 0.36 : 0.48, -0.05);
  chassis.castShadow = true;
  visuals.add(chassis);

  // 둥근 보닛 노즈 (앞쪽) + 레이싱 스트라이프
  const nose = new THREE.Mesh(new THREE.SphereGeometry(isFormula ? 0.52 : isSport ? 0.78 : 0.84, 20, 14), paint);
  nose.scale.set(isFormula ? 0.62 : isSport ? 0.92 : 1.0, isFormula ? 0.28 : isSport ? 0.32 : 0.44, isFormula ? 1.65 : isSport ? 1.32 : 1.05);
  nose.position.set(0, isJeep ? 0.62 : isFormula ? 0.38 : 0.5, isFormula ? 1.75 : isSport ? 1.52 : 1.32);
  nose.castShadow = true;
  visuals.add(nose);

  const racingStripe = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.06, 1.45, 3, 0.03), whiteMat);
  racingStripe.position.set(0, isJeep ? 1.0 : isFormula ? 0.54 : isSport ? 0.7 : 0.78, 0.96);
  visuals.add(racingStripe);

  if (isJeep) {
    // 튼튼 버기: 지붕 롤케이지 + 루프 서치라이트 3개 + 뒤쪽 스페어 타이어
    const rollBar = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.08, 8, 20, Math.PI), whiteMat);
    rollBar.position.set(0, 1.12, -0.58);
    visuals.add(rollBar);
    const roofBar = new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.1, 0.28, 3, 0.04), carbonMat);
    roofBar.position.set(0, 1.92, -0.55);
    visuals.add(roofBar);
    for (const lx of [-0.42, 0, 0.42]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
      lamp.position.set(lx, 2.02, -0.45);
      visuals.add(lamp);
    }
    const spareTire = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.14, 10, 20), tireMat);
    spareTire.position.set(0, 0.78, -1.88);
    visuals.add(spareTire);
  } else if (isSport) {
    // 스피드 스포츠: 프론트 스플리터 + 사이드 에어 인테이크 + 대형 듀얼 리어 스포일러
    const splitter = new THREE.Mesh(new RoundedBoxGeometry(1.92, 0.08, 0.55, 3, 0.03), carbonMat);
    splitter.position.set(0, 0.22, 1.75);
    visuals.add(splitter);
    for (const sign of [1, -1]) {
      const fin = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.34, 0.9, 3, 0.04), paint);
      fin.position.set(sign * 0.92, 0.56, -0.45);
      visuals.add(fin);
    }
    const bigWing = new THREE.Mesh(new RoundedBoxGeometry(1.96, 0.1, 0.44, 4, 0.04), paint);
    bigWing.position.set(0, 1.24, -1.62);
    visuals.add(bigWing);
  } else if (isFormula) {
    // 날렵 포뮬러: 넓은 프론트 윙 + 사이드 포드 + 에어박스 인테이크 + 높은 리어 윙
    const frontWing = new THREE.Mesh(new RoundedBoxGeometry(2.35, 0.09, 0.52, 3, 0.03), whiteMat);
    frontWing.position.set(0, 0.24, 2.02);
    visuals.add(frontWing);
    const airbox = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.48, 0.75, 4, 0.1), paint);
    airbox.position.set(0, 1.1, -0.78);
    visuals.add(airbox);
    const fWingRear = new THREE.Mesh(new RoundedBoxGeometry(1.88, 0.1, 0.46, 3, 0.03), paint);
    fWingRear.position.set(0, 1.28, -1.78);
    visuals.add(fWingRear);
  } else if (isTruck) {
    // 귀여운 미니 트럭: 앞쪽 높은 캐빈 + 유리창 + 뒤쪽 오픈 적재함
    const cab = new THREE.Mesh(new RoundedBoxGeometry(1.74, 0.78, 1.28, 5, 0.18), whiteMat);
    cab.position.set(0, 1.12, 0.55);
    visuals.add(cab);
    const windShield = new THREE.Mesh(new RoundedBoxGeometry(1.48, 0.42, 0.12, 3, 0.05), glassMat);
    windShield.position.set(0, 1.18, 1.18);
    windShield.rotation.x = -0.18;
    visuals.add(windShield);
    for (const sign of [1, -1]) {
      const bedWall = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.42, 1.45, 3, 0.06), paint);
      bedWall.position.set(sign * 0.86, 0.94, -0.88);
      visuals.add(bedWall);
    }
    const tailGate = new THREE.Mesh(new RoundedBoxGeometry(1.86, 0.42, 0.18, 3, 0.06), paint);
    tailGate.position.set(0, 0.94, -1.56);
    visuals.add(tailGate);
  }

  // 둥글둥글 앞뒤 화이트 범퍼 튜브
  const frontBumper = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.13, 12, 24, Math.PI), whiteMat);
  frontBumper.rotation.x = Math.PI / 2;
  frontBumper.rotation.z = Math.PI;
  frontBumper.scale.set(1.18, 0.65, 1);
  frontBumper.position.set(0, 0.34, 1.48);
  visuals.add(frontBumper);

  const rearBumper = new THREE.Mesh(new RoundedBoxGeometry(1.88, 0.24, 0.36, 5, 0.12), whiteMat);
  rearBumper.position.set(0, 0.36, -1.72);
  visuals.add(rearBumper);

  // 사이드 범퍼(둥근 쿠션)
  for (const sign of [1, -1]) {
    const sidePod = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.34, 1.55, 5, 0.15), whiteMat);
    sidePod.position.set(sign * 0.94, 0.42, -0.05);
    visuals.add(sidePod);
  }

  // 2) 동그란 눈 모양 헤드라이트 (귀여운 포인트!)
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

  // 3) 둥근 미등 (동글동글한 원형 테일램프)
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0xff4d6d, toneMapped: false });
  const brakeLights = [];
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

  // 4) 귀여운 둥근 리어 윙 + 배기구
  const wing = new THREE.Mesh(new RoundedBoxGeometry(1.48, 0.12, 0.36, 4, 0.06), whiteMat);
  wing.position.set(0, 1.06, -1.52);
  visuals.add(wing);
  for (const sign of [1, -1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.36, 10), paint);
    post.position.set(sign * 0.44, 0.88, -1.52);
    visuals.add(post);

    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.28, 14), carbonMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(sign * 0.32, 0.36, -1.84);
    visuals.add(pipe);
  }

  // 5) 오픈 콕핏 + 스티어링 휠 + 귀여운 헬멧 드라이버!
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

  // 드라이버 캐릭터 (카트 위 동글동글한 캐릭터 5종 — 얼굴/표정/복장까지 개성 있게)
  const driverGroup = new THREE.Group();
  const skinMat = new THREE.MeshToonMaterial({ color: 0xffdfc4, gradientMap: toonGradient() });
  const pinkMat = new THREE.MeshToonMaterial({ color: 0xf472b6, gradientMap: toonGradient() });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });

  const torso = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), paint);
  torso.scale.set(1.05, 1.0, 0.85);
  torso.position.set(0, 0.92, -0.18);
  driverGroup.add(torso);

  if (character === 'helmet') {
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 16), whiteMat);
    helmet.position.set(0, 1.48, -0.15);
    helmet.castShadow = true;
    driverGroup.add(helmet);

    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.055, 8, 20, Math.PI * 0.9), paint);
    stripe.rotation.y = Math.PI / 2;
    stripe.position.set(0, 1.48, -0.15);
    driverGroup.add(stripe);

    const visor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.41, 0.41, 0.18, 18, 1, true, -0.8, 1.6),
      new THREE.MeshToonMaterial({ color: 0x38bdf8, gradientMap: toonGradient() })
    );
    visor.position.set(0, 1.47, -0.12);
    driverGroup.add(visor);

    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    glint.position.set(0.14, 1.51, 0.27);
    driverGroup.add(glint);
  } else {
    // 귀여운 얼굴 + 반짝이는 눈 + 볼터치
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.39, 20, 16), skinMat);
    head.position.set(0, 1.47, -0.15);
    head.castShadow = true;
    driverGroup.add(head);

    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), eyeMat);
      eye.position.set(side * 0.14, 1.5, 0.21);
      driverGroup.add(eye);
      const blush = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), pinkMat);
      blush.scale.set(1.2, 0.7, 0.4);
      blush.position.set(side * 0.22, 1.42, 0.19);
      driverGroup.add(blush);
    }

    if (character === 'bunny') {
      const hood = new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), whiteMat);
      hood.position.set(0, 1.49, -0.17);
      hood.rotation.x = -0.22;
      driverGroup.add(hood);
      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.4, 6, 10), whiteMat);
        ear.position.set(side * 0.19, 2.04, -0.17);
        ear.rotation.z = -side * 0.16;
        driverGroup.add(ear);
        const innerEar = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.26, 4, 8), pinkMat);
        innerEar.position.set(side * 0.19, 2.04, -0.11);
        innerEar.rotation.z = -side * 0.16;
        driverGroup.add(innerEar);
      }
    } else if (character === 'crown') {
      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.41, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), new THREE.MeshToonMaterial({ color: 0x78350f, gradientMap: toonGradient() }));
      hair.position.set(0, 1.5, -0.17);
      driverGroup.add(hair);
      const crownBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.18, 8), goldMat);
      crownBase.position.set(0, 1.94, -0.15);
      driverGroup.add(crownBase);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.18, 6), goldMat);
        tip.position.set(Math.cos(a) * 0.18, 2.1, -0.15 + Math.sin(a) * 0.18);
        driverGroup.add(tip);
      }
      const cape = new THREE.Mesh(new RoundedBoxGeometry(0.75, 0.65, 0.08, 3, 0.03), new THREE.MeshToonMaterial({ color: 0xe11d48, gradientMap: toonGradient() }));
      cape.position.set(0, 0.96, -0.58);
      cape.rotation.x = 0.25;
      driverGroup.add(cape);
    } else if (character === 'angel') {
      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.41, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58), new THREE.MeshToonMaterial({ color: 0xfde68a, gradientMap: toonGradient() }));
      hair.position.set(0, 1.5, -0.17);
      driverGroup.add(hair);
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.05, 10, 24), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
      halo.rotation.x = Math.PI / 2;
      halo.position.set(0, 2.08, -0.15);
      driverGroup.add(halo);
      for (const side of [-1, 1]) {
        const miniWing = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.18, 0.06, 3, 0.03), whiteMat);
        miniWing.position.set(side * 0.44, 1.08, -0.45);
        miniWing.rotation.z = side * 0.3;
        driverGroup.add(miniWing);
      }
    } else if (character === 'cat') {
      const hood = new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.6), paint);
      hood.position.set(0, 1.49, -0.17);
      driverGroup.add(hood);
      for (const side of [-1, 1]) {
        const catEar = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.3, 4), paint);
        catEar.position.set(side * 0.24, 1.94, -0.15);
        catEar.rotation.z = -side * 0.24;
        catEar.rotation.y = Math.PI / 4;
        driverGroup.add(catEar);
      }
      const bell = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), goldMat);
      bell.position.set(0, 1.14, 0.18);
      driverGroup.add(bell);
    }
  }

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
  }

  // 1인칭 전환 시 가릴 상단 캐빈/드라이버 참조
  const cabin = driverGroup;
  const roof = wing;

  // 6) 통통한 바퀴 4개
  const wheels = [];
  for (const sign of [1, -1]) {
    for (const [z, front] of [[1.08, true], [-1.08, false]]) {
      const w = makeWheel(front);
      w.steer.position.x = sign * 0.96;
      w.steer.position.y = WHEEL_R;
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

  // 부스트 화염 (동글동글한 쌍발 불꽃)
  const flame = new THREE.Group();
  for (const sign of [1, -1]) {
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

/**
 * 플레이어/AI가 함께 쓰는 차량 상태 + 물리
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

    const model = createCarModel({ bodyColor, accentColor, isPlayer, bodyShape, character, accessory });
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
    this.crashed = false;
    this.finished = false;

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
    });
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
    this._smoothHeight = spawn.position.y;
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

    // ── 트랙 이탈 방지 (양옆 펜스 바로 안쪽에서 부드러운 슬라이딩 가이드) ──
    const inSplit = this.track.isSplitAt?.(this.progress);
    const guideLimit = inSplit ? CONFIG.railOffset + 5.0 : CONFIG.railOffset - 1.25;
    if (Math.abs(this.lateral) > guideLimit) {
      const sign = Math.sign(this.lateral);
      const center = this.track.sampleAt(this.progress);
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

    // 갈림길 중앙 분리대 충돌 방지 (가운데 화단으로 들어가지 않게 좌/우 갈래로 자연스럽게 유도)
    if (inSplit && Math.abs(this.lateral) < 4.3) {
      const sign = this.lateral >= 0 ? 1 : -1;
      const center = this.track.sampleAt(this.progress);
      this.position.copy(center.p).addScaledVector(center.l, sign * 4.3);
      this.lateral = sign * 4.3;
    }

    this.offroad = false;
    this._wallRoll *= Math.pow(0.04, dt);

    this._placeVisual(dt);

    if (this.lap >= CONFIG.laps && !this.finished) {
      this.finished = true;
      this.onFinish?.();
    }
  }

  _placeVisual(dt) {
    const proj = this.track.project(this.position, this.hintIndex);
    const targetH = proj.height;
    if (dt > 0) {
      this._smoothHeight += (targetH - this._smoothHeight) * (1 - Math.exp(-16 * dt));
    } else {
      this._smoothHeight = targetH;
    }
    const height = this._smoothHeight;
    const bob = Math.sin(performance.now() * 0.008 + this.speed * 0.02) * Math.min(this.speed / 120, 0.018);

    this.group.position.set(this.position.x, height + bob, this.position.z);
    this.group.rotation.y = this.yaw;

    const speedRatio = Math.min(this.speed / CONFIG.cruiseSpeed, 1.5);
    const roll = this.steerSmooth * speedRatio * 0.085 + (this._wallRoll || 0);
    const pitch = THREE.MathUtils.clamp(-this.accelVisual * 0.0035, -0.04, 0.04) + (this.isBoosting ? 0.012 : 0);
    this.group.rotation.z += (roll - this.group.rotation.z) * (dt > 0 ? 1 - Math.exp(-14 * dt) : 1);
    this.group.rotation.x += (pitch - this.group.rotation.x) * (dt > 0 ? 1 - Math.exp(-12 * dt) : 1);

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
