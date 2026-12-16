/**
 * game/trackExtras.js — 맵 재미 요소(기믹) 3D 제작
 *
 * 2026-12-16 "맵 좀 더 재미있으면 좋겠어" 요청으로 추가.
 * · 구름 고개 같은 고저차 구간을 받쳐 주는 다리 기둥
 * · 점프대(부스트 램프) — 밟으면 공중으로 날아오르고 착지 보너스
 * · 부스트 게이트 — 링 가운데를 통과하면 추가 가속
 * · 빛의 터널 아치 — 주행 중 볼거리
 * · 결승선 응원 깃발
 *
 * 모든 오브젝트는 track.group 에 들어가고(테마 교체 시 track.dispose() 가 정리),
 * 판정에 쓰이는 트리거 배열(track.jumpRamps / track.boostGates)만 게임 루프가 읽는다.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CONFIG } from '../config/gameConfig.js';
import { toonGradient } from './textures.js';

/**
 * 트랙에서 "곧고 경사가 완만한" 구간(점프대·게이트에 알맞은 곳)을 골라 준다.
 * 진행도(u) 기준으로 트랙 전체에 고르게 퍼지도록 최소 간격을 지킨다.
 */
export function pickSpots(track, {
  count = 4,
  uStart = 0.05,
  uEnd = 0.95,
  minGap = 0.15,
  straightness = 0.985,
  avoid = [],
  avoidGap = 0.045,
  maxSlope = 0.05,
} = {}) {
  const candidates = [];
  const d = 0.012;
  for (let u = uStart; u < uEnd; u += 0.004) {
    const a = track.sampleAt(u - d);
    const b = track.sampleAt(u + d);
    const dot = a.t.x * b.t.x + a.t.z * b.t.z;
    if (dot < straightness) continue;
    const s = track.sampleAt(u);
    const next = track.sampleAt(u + 0.003);
    const slope = Math.abs((next.p.y - s.p.y) / Math.max(0.001, track.length * 0.003));
    if (slope > maxSlope) continue;
    if (avoid.some((au) => Math.abs(((u - au + 1.5) % 1) - 0.5) < avoidGap)) continue;
    candidates.push({ u, dot, slope });
  }
  // 곧은 순서 → 트랙 전체에 고르게
  candidates.sort((x, y) => y.dot - x.dot);
  const picked = [];
  for (const c of candidates) {
    if (picked.length >= count) break;
    if (picked.some((p) => Math.abs(((c.u - p.u + 1.5) % 1) - 0.5) < minGap)) continue;
    picked.push(c);
  }
  picked.sort((x, y) => x.u - y.u);
  return picked;
}

/** 진행 방향(+z) 기준 경사 발사대(웨지) 지오메트리 */
function rampGeometry(width, length, height) {
  const w = width / 2;
  const l = length / 2;
  const positions = new Float32Array([
    // 앞(낮은 쪽) 아래 두 점 → 뒤(높은 쪽) 위 두 점
    -w, 0, -l, w, 0, -l, w, height, l, // 삼각형 1
    -w, 0, -l, w, height, l, -w, height, l, // 삼각형 2
    // 바닥
    -w, 0, -l, -w, 0.02, l, w, 0.02, l,
    -w, 0, -l, w, 0.02, l, w, 0, -l,
    // 오른쪽 옆면
    w, 0, -l, w, 0.02, l, w, height, l,
    // 왼쪽 옆면
    -w, 0, -l, -w, height, l, -w, 0.02, l,
    // 뒤쪽 수직면
    -w, height, l, -w, 0.02, l, w, height, l,
    -w, 0.02, l, w, 0.02, l, w, height, l,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildTrackExtras(track) {
  const theme = track.theme || {};
  const gim = theme.gimmick || {};
  const grad = toonGradient();
  const rampColor = gim.ramp ?? 0x38bdf8;
  const gateColor = gim.gate ?? 0xfacc15;
  const tunnelColor = gim.tunnel ?? 0xa78bfa;

  track.jumpRamps = [];
  track.boostGates = [];
  track._animated = [];

  // ── 1. 고저차 구간을 받쳐 주는 다리 기둥 ────────────────────
  buildSupportPillars(track, grad);

  // ── 2. 점프대 ─────────────────────────────────────────────
  const crest = track.crestU ?? -1;
  const rampSpots = pickSpots(track, {
    count: 4,
    minGap: 0.15,
    straightness: 0.978,
    maxSlope: 0.06,
    avoid: [0, 0.335, 0.67, 0.47, 0.485, 0.5, 0.515, 0.53, crest],
    avoidGap: 0.032,
  });
  for (const spot of rampSpots) buildJumpRamp(track, spot.u, 0, { rampColor, grad });

  // ── 3. 부스트 게이트 ──────────────────────────────────────
  const gateSpots = pickSpots(track, {
    count: 2,
    uStart: 0.18,
    uEnd: 0.9,
    minGap: 0.24,
    straightness: 0.94,
    maxSlope: 0.09,
    avoid: [...rampSpots.map((r) => r.u), 0.335, 0.67, 0.735, crest],
    avoidGap: 0.04,
  });
  for (const spot of gateSpots) buildBoostGate(track, spot.u, { gateColor, grad });

  // ── 4. 빛의 터널 ──────────────────────────────────────────
  buildLightTunnel(track, 0.735, { tunnelColor, grad });

  // ── 5. 결승선 응원 깃발 ───────────────────────────────────
  buildFinishFlags(track, grad, theme.rails?.stripe ?? 0xffc947);

  return track;
}

/** 도로가 지면에서 높이 떠 있는 구간(고개·다리) 아래에 기둥을 세운다 */
function buildSupportPillars(track, grad) {
  const spots = [];
  const every = 9;
  for (let i = 0; i < track.N; i += every) {
    const s = track.samples[i];
    const height = s.p.y - 0.35;
    if (height < 2.2) continue;
    // 기둥은 도로 양옆 바깥쪽에 세워 주행을 방해하지 않게 한다
    for (const sign of [1, -1]) {
      spots.push({ s, y: s.p.y, height, sign });
    }
  }
  if (!spots.length) return;

  const colGeo = new THREE.CylinderGeometry(1.5, 1.9, 1, 12);
  const colMat = new THREE.MeshToonMaterial({ color: 0xe8eef8, gradientMap: grad });
  const capGeo = new THREE.BoxGeometry(4.6, 0.9, 3.4);
  const capMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });

  const cols = new THREE.InstancedMesh(colGeo, colMat, spots.length);
  const caps = new THREE.InstancedMesh(capGeo, capMat, spots.length);
  cols.frustumCulled = false;
  caps.frustumCulled = false;

  // 기둥 두 개를 잇는 교각 상판(가로 보) — 다리처럼 보이게
  const beamGeo = new THREE.BoxGeometry(1, 1, 1);
  const beamMat = new THREE.MeshToonMaterial({ color: 0xdfe7f3, gradientMap: grad });
  const pairs = [];
  const seen = new Set();
  for (const sp of spots) {
    if (seen.has(sp.s.index)) continue;
    seen.add(sp.s.index);
    pairs.push(sp);
  }
  const beams = new THREE.InstancedMesh(beamGeo, beamMat, pairs.length);
  beams.frustumCulled = false;

  const dummy = new THREE.Object3D();
  let bc = 0;
  for (const sp of pairs) {
    dummy.position.set(sp.s.p.x, sp.s.p.y - 2.75, sp.s.p.z);
    dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), sp.s.t);
    dummy.scale.set(CONFIG.railOffset * 2 + 3.2, 1.1, 2.6);
    dummy.updateMatrix();
    beams.setMatrixAt(bc++, dummy.matrix);
  }
  beams.count = bc;
  beams.instanceMatrix.needsUpdate = true;
  track.group.add(beams);
  let n = 0;
  for (const sp of spots) {
    const lat = sp.sign * (CONFIG.railOffset + 1.9);
    const x = sp.s.p.x + sp.s.l.x * lat;
    const z = sp.s.p.z + sp.s.l.z * lat;
    const groundY = -0.4;
    const h = Math.max(1, sp.y - groundY - 0.4);
    dummy.position.set(x, groundY + h / 2, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, h, 1);
    dummy.updateMatrix();
    cols.setMatrixAt(n, dummy.matrix);

    dummy.position.set(x, groundY + h, z);
    dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), sp.s.t);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    caps.setMatrixAt(n, dummy.matrix);
    n++;
  }
  cols.count = n;
  caps.count = n;
  cols.instanceMatrix.needsUpdate = true;
  caps.instanceMatrix.needsUpdate = true;
  cols.castShadow = false;
  track.group.add(cols, caps);
}

/** 점프대 한 기 — 경사 발사대 + 옆 기둥 + 화살표 + 착지 지점 링 */
function buildJumpRamp(track, u, lat, { rampColor, grad }) {
  const s = track.sampleAt(u);
  const width = 11.6;
  const length = CONFIG.rampTriggerLength * 0.68;
  const height = 3.1;

  const group = new THREE.Group();
  group.name = `jumpRamp:${u.toFixed(3)}`;
  const base = s.p.clone().addScaledVector(s.l, lat);
  group.position.set(base.x, base.y + 0.04, base.z);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
  track.group.add(group);

  const plateMat = new THREE.MeshToonMaterial({ color: rampColor, gradientMap: grad });
  const plate = new THREE.Mesh(rampGeometry(width, length, height), plateMat);
  plate.receiveShadow = true;
  group.add(plate);

  // 발사대 위 화살표 3줄 (윗면을 따라)
  const chevMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  for (let k = 0; k < 3; k++) {
    const t = 0.24 + k * 0.26;
    for (const sign of [1, -1]) {
      const chev = new THREE.Mesh(new THREE.BoxGeometry(width * 0.3, 0.12, 0.5), chevMat);
      chev.position.set(sign * width * 0.16, height * t + 0.06, -length / 2 + length * t);
      chev.rotation.y = sign * 0.42;
      chev.rotation.x = -Math.atan2(height, length);
      group.add(chev);
    }
  }

  // 옆 기둥 + 꼭대기 등 + 'JUMP' 표지판 (멀리서도 점프대임을 알 수 있게)
  const postMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
  const bulb = new THREE.MeshBasicMaterial({ color: 0xfef9c3, toneMapped: false });
  const postH = height + 4.6;
  for (const sign of [1, -1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, postH, 10), postMat);
    post.position.set(sign * (width / 2 + 0.45), postH / 2, length / 2 - 0.6);
    group.add(post);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.46, 12, 10), bulb);
    lamp.position.set(sign * (width / 2 + 0.45), postH + 0.2, length / 2 - 0.6);
    group.add(lamp);
  }
  const jumpTex = jumpBoardTexture(track.theme);
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(width * 0.86, 2.3),
    new THREE.MeshBasicMaterial({ map: jumpTex, transparent: true, toneMapped: false, side: THREE.DoubleSide })
  );
  board.position.set(0, postH - 1.1, length / 2 - 0.6);
  board.rotation.y = Math.PI;
  group.add(board);

  // 꼭대기 빛 띠
  const strip = new THREE.Mesh(new THREE.BoxGeometry(width, 0.16, 0.5), new THREE.MeshBasicMaterial({ color: 0xfef08a, toneMapped: false }));
  strip.position.set(0, height + 0.06, length / 2 - 0.2);
  group.add(strip);

  // 착지 지점 표시 — 공중에서 내려다보면 보이는 발광 링 + 화살표
  const airDist = CONFIG.cruiseSpeed * ((2 * CONFIG.jumpVelocity) / CONFIG.jumpGravity);
  const landU = (u + Math.min(0.03, airDist / track.length)) % 1;
  const ls = track.sampleAt(landU);
  const ringGeo = new THREE.RingGeometry(3.0, 3.9, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.75,
    toneMapped: false,
    side: THREE.DoubleSide,
    depthWrite: false,
  }));
  ring.position.copy(ls.p).addScaledVector(ls.l, lat);
  ring.position.y += 0.09;
  track.group.add(ring);
  track._animated.push({ type: 'landing', mesh: ring, phase: u * 10 });

  // 진입로 노면에 흰 화살표 두 줄
  for (let k = 1; k <= 2; k++) {
    const preU = (u - (k * 12 + 6) / track.length + 1) % 1;
    const ps = track.sampleAt(preU);
    const arrowGeo = new THREE.PlaneGeometry(7.6, 9);
    arrowGeo.rotateX(-Math.PI / 2);
    const arrow = new THREE.Mesh(
      arrowGeo,
      new THREE.MeshBasicMaterial({
        map: track._rampArrowTex || (track._rampArrowTex = rampArrowTexture()),
        transparent: true,
        opacity: 0.9,
        toneMapped: false,
        depthWrite: false,
      })
    );
    const ap = ps.p.clone().addScaledVector(ps.l, lat);
    arrow.position.set(ap.x, ap.y + 0.07, ap.z);
    arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), ps.t);
    track.group.add(arrow);
  }

  track.jumpRamps.push({
    u,
    lat,
    halfWidth: width / 2,
    length: CONFIG.rampTriggerLength,
    cooldown: 0,
    position: base.clone(),
  });
}

/** 부스트 게이트 — 링을 통과하면 추가 가속(페널티 없음) */
function buildBoostGate(track, u, { gateColor, grad }) {
  const s = track.sampleAt(u);
  const group = new THREE.Group();
  group.name = `boostGate:${u.toFixed(3)}`;
  group.position.copy(s.p);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
  track.group.add(group);

  const radius = 4.9;
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(radius, 0.34, 10, 40),
    new THREE.MeshBasicMaterial({ color: gateColor, toneMapped: false })
  );
  ring.position.y = radius + 0.5;
  group.add(ring);

  // 안쪽 얇은 회전 링(통과 판정을 눈으로 보여 준다)
  const inner = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.72, 0.12, 8, 30),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, toneMapped: false })
  );
  inner.position.y = radius + 0.5;
  group.add(inner);

  const postMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
  for (const sign of [1, -1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, radius + 0.4, 10), postMat);
    post.position.set(sign * (radius + 0.5), (radius + 0.4) / 2, 0);
    group.add(post);
  }

  const bannerTex = gateBannerTexture(track.theme);
  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(7.4, 1.5),
    new THREE.MeshBasicMaterial({ map: bannerTex, transparent: true, toneMapped: false, side: THREE.DoubleSide })
  );
  banner.position.y = radius * 2 + 1.1;
  group.add(banner);

  track._animated.push({ type: 'gate', mesh: inner, base: radius * 0.72 });
  track.boostGates.push({
    u,
    lat: 0,
    halfWidth: radius * 0.78,
    length: CONFIG.gateTriggerLength,
    cooldown: 0,
    position: s.p.clone(),
  });
}

/** 진입로 화살표 텍스처 */
function rampArrowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = 13;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(24, 96);
  g.lineTo(64, 56);
  g.lineTo(104, 96);
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 점프대 위 표지판 텍스처 */
function jumpBoardTexture(theme) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 104;
  const g = c.getContext('2d');
  const accent = theme?.gimmick?.gateCss || '#7dd3fc';
  g.fillStyle = 'rgba(8,20,38,0.82)';
  g.beginPath();
  g.roundRect ? g.roundRect(0, 0, 512, 104, 24) : g.rect(0, 0, 512, 104);
  g.fill();
  g.strokeStyle = accent;
  g.lineWidth = 6;
  g.stroke();
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 52px "Pretendard","Malgun Gothic",sans-serif';
  g.fillText('JUMP!  ▲▲', 256, 54);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 게이트 위 배너 텍스처 (부스트 게이트 표지) */
function gateBannerTexture(theme) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 104;
  const g = c.getContext('2d');
  const accent = theme?.gimmick?.gateCss || '#fde047';
  g.fillStyle = 'rgba(15,23,42,0.86)';
  g.beginPath();
  g.roundRect ? g.roundRect(0, 0, 512, 104, 26) : g.rect(0, 0, 512, 104);
  g.fill();
  g.strokeStyle = accent;
  g.lineWidth = 6;
  g.stroke();
  g.fillStyle = accent;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 46px "Pretendard","Malgun Gothic",sans-serif';
  g.fillText('⚡ BOOST GATE', 256, 56);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 빛의 터널 — 연속 아치로 주행 리듬에 볼거리를 준다 */
function buildLightTunnel(track, uStart, { tunnelColor, grad }) {
  const count = 7;
  const radius = CONFIG.roadWidth / 2 + 1.4;
  const archGeo = new THREE.TorusGeometry(radius, 0.3, 8, 36, Math.PI);
  const mat = new THREE.MeshBasicMaterial({ color: tunnelColor, toneMapped: false });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3, toneMapped: false });
  for (let i = 0; i < count; i++) {
    const u = uStart + i * 0.0075;
    const s = track.sampleAt(u);
    const g = new THREE.Group();
    g.position.copy(s.p);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
    const arch = new THREE.Mesh(archGeo, mat);
    arch.position.y = 0.05;
    g.add(arch);
    for (const sign of [1, -1]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), lampMat);
      lamp.position.set(sign * radius, 0.35, 0);
      g.add(lamp);
    }
    track.group.add(g);
  }
  // 터널 위쪽 빛 띠(천장 느낌)
  const strip = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.55, 0.1, 6, 24, Math.PI),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, toneMapped: false })
  );
  strip.position.copy(track.sampleAt(uStart + 0.026).p);
  strip.position.y += 0.05;
  track.group.add(strip);
  void grad;
}

/** 결승선 근처 응원 깃발 — 마지막 구간이 축제처럼 보이게 */
function buildFinishFlags(track, grad, accent) {
  const colors = [accent, 0x38bdf8, 0xf472b6, 0x4ade80];
  const flagGeo = new THREE.BoxGeometry(1.8, 1.05, 0.08);
  const poleGeo = new THREE.CylinderGeometry(0.07, 0.08, 4.4, 6);
  const poleMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
  const ranges = [
    { from: 0.955, to: 0.998, step: 0.006 },
    { from: 0.004, to: 0.03, step: 0.006 },
  ];
  const spots = [];
  for (const r of ranges) {
    for (let u = r.from; u <= r.to; u += r.step) {
      for (const sign of [1, -1]) spots.push({ u, sign });
    }
  }
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, spots.length);
  poles.frustumCulled = false;
  const flags = new THREE.InstancedMesh(flagGeo, new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad }), spots.length);
  flags.frustumCulled = false;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let n = 0;
  for (const sp of spots) {
    const s = track.sampleAt(sp.u);
    const lat = sp.sign * (CONFIG.railOffset + 1.2);
    const x = s.p.x + s.l.x * lat;
    const z = s.p.z + s.l.z * lat;
    dummy.position.set(x, s.p.y + 2.1, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poles.setMatrixAt(n, dummy.matrix);

    dummy.position.set(x, s.p.y + 3.9, z);
    dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
    dummy.updateMatrix();
    flags.setMatrixAt(n, dummy.matrix);
    flags.setColorAt(n, color.setHex(colors[n % colors.length]));
    n++;
  }
  poles.count = n;
  flags.count = n;
  poles.instanceMatrix.needsUpdate = true;
  flags.instanceMatrix.needsUpdate = true;
  if (flags.instanceColor) flags.instanceColor.needsUpdate = true;
  track.group.add(poles, flags);
}
