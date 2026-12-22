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
  track.bumpers = [];
  track._animated = [];

  // ── 1. 고저차 구간을 받쳐 주는 다리 기둥 ────────────────────
  buildSupportPillars(track, grad);

  // ── 2. 점프대 ─────────────────────────────────────────────
  const crest = track.crestU ?? -1;
  const rampSpots = pickSpots(track, {
    count: 4,
    minGap: 0.14,
    straightness: 0.955,
    maxSlope: 0.065,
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

  // ── 5. 무빙 카툰 범퍼 (2026-12-23) — 느리게 좌우로 움직이는 공정 장애물 ──
  buildBumpers(track, {
    grad,
    theme,
    avoidUs: [...rampSpots.map((r) => r.u), ...gateSpots.map((g) => g.u), 0.735, 0.47, 0.485, 0.5, 0.515, 0.53, crest],
  });

  // ── 6. 코너 셰브론 표지판 + 체커 연석 블록 (2026-12-23) ──
  buildCornerMarkers(track, { grad, theme });

  // ── 7. 결승선 축제 존 (응원 깃발 + 관중석) ────────────────
  buildFinishFlags(track, grad, theme.rails?.stripe ?? 0xffc947);
  buildFestivalZone(track, { grad, theme });

  return track;
}

/**
 * 무빙 카툰 범퍼 — 정해진 구간에서 좌우로 부드럽게 미끄러진다.
 * 부딪히면 살짝 튕기고 잠깐 감속될 뿐, 끼이거나 트랙 밖으로 떨어지지 않는다.
 */
function buildBumpers(track, { grad, theme, avoidUs = [] }) {
  const themeAccent = theme?.gimmick?.gate ?? 0xfacc15;
  const palette = [0xff5a5f, 0x38bdf8, themeAccent, 0x4ade80];
  let spots = pickSpots(track, {
    count: 4,
    uStart: 0.14,
    uEnd: 0.92,
    minGap: 0.17,
    straightness: 0.952,
    maxSlope: 0.085,
    avoid: [...avoidUs, 0, 0.03, 0.98, 0.47, 0.485, 0.5, 0.515],
    avoidGap: 0.04,
  });
  // 후보가 부족하면(새 시케인 구간) 검증된 기본 위치로 채운다
  if (spots.length < 4) {
    const fallback = [0.165, 0.56, 0.57, 0.58, 0.445, 0.865, 0.625, 0.72];
    for (const u of fallback) {
      if (spots.length >= 4) break;
      const near = avoidUs.some((au) => Math.abs(((u - au + 1.5) % 1) - 0.5) < 0.025) || spots.some((p) => Math.abs(((u - p.u + 1.5) % 1) - 0.5) < 0.11);
      if (!near) spots.push({ u });
    }
    spots.sort((a, b) => a.u - b.u);
  }

  const bodyGeo = new RoundedBoxGeometry(3.2, 1.3, 1.8, 4, 0.45);
  const bandGeo = new RoundedBoxGeometry(3.45, 0.42, 2.0, 3, 0.21);
  const eyeGeo = new THREE.SphereGeometry(0.36, 12, 10);
  const pupilGeo = new THREE.SphereGeometry(0.17, 10, 8);
  const shadowGeo = new THREE.CircleGeometry(2.2, 20);
  shadowGeo.rotateX(-Math.PI / 2);
  shadowGeo.scale(1, 1, 0.72);
  const bandMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x10223a, transparent: true, opacity: 0.24, depthWrite: false });

  spots.forEach((spot, i) => {
    const sample = track.sampleAt(spot.u);
    const group = new THREE.Group();
    group.name = `bumper:${spot.u.toFixed(3)}`;
    const bodyMat = new THREE.MeshToonMaterial({ color: palette[i % palette.length], gradientMap: grad });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.castShadow = true;
    group.add(body);
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.y = -0.52;
    band.castShadow = true;
    group.add(band);
    // 눈은 진행 반대쪽(-Z) — 달려오는 카트를 마주 본다
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(sx * 0.74, 0.24, -0.84);
      eye.scale.set(1, 1, 0.5);
      group.add(eye);
      const pupil = new THREE.Mesh(pupilGeo, pupilMat);
      pupil.position.set(sx * 0.74, 0.22, -1.0);
      pupil.scale.set(1, 1, 0.5);
      group.add(pupil);
    }
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.position.y = -0.73;
    group.add(shadow);

    const b = {
      u: spot.u,
      sample,
      range: 6.6,
      speed: 1.15 + i * 0.14,
      phase: i * 1.9,
      lateral: 0,
      position: new THREE.Vector3(),
      radius: 2.15,
      cooldown: 0,
    };
    b.position.copy(sample.p);
    group.position.set(b.position.x, b.position.y + 0.75, b.position.z);
    group.rotation.y = Math.atan2(sample.t.x, sample.t.z);
    track.group.add(group);
    track.bumpers.push(b);
    track._animated.push({ type: 'bumper', mesh: group, bumper: b });
  });
}

/** 코너 셰브론 표지 텍스처 — 좌회전/우회전 화살표 */
function cornerChevronTexture(theme, dir) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 192);
  const accent = theme?.gimmick?.gateCss || '#fde047';
  g.fillStyle = 'rgba(10, 20, 38, 0.78)';
  g.beginPath();
  g.roundRect ? g.roundRect(6, 6, 244, 180, 22) : g.rect(6, 6, 244, 180);
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = accent;
  g.stroke();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = accent;
  g.lineWidth = 20;
  for (let k = 0; k < 3; k++) {
    const x0 = (dir > 0 ? 168 : 88) + (dir > 0 ? -1 : 1) * k * 0;
    const off = k * 38;
    g.beginPath();
    if (dir > 0) {
      // 왼쪽을 가리키는 ‹ 모양
      g.moveTo(x0 - off, 42);
      g.lineTo(x0 - 44 - off, 96);
      g.lineTo(x0 - off, 150);
    } else {
      // 오른쪽을 가리키는 › 모양
      g.moveTo(x0 + off, 42);
      g.lineTo(x0 + 44 + off, 96);
      g.lineTo(x0 + off, 150);
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 코너 표지판 + 체크무늬 커브 블록 — 곡률이 큰 구간을 찾아 연석과
 * 바깥쪽 셰브론 보드로 “여기서 꺾어!”를 한눈에 보여 준다.
 */
function buildCornerMarkers(track, { grad, theme }) {
  const N = track.N;
  const S = track.samples;
  const accent = theme?.gimmick?.gate ?? 0xfacc15;
  const half = CONFIG.roadWidth / 2;
  const turnAt = (i) => {
    const a = S[(i - 7 + N) % N].t;
    const b = S[(i + 7) % N].t;
    const dot = Math.max(-1, Math.min(1, a.x * b.x + a.z * b.z));
    const l = S[i].l;
    const d = (b.x - a.x) * l.x + (b.z - a.z) * l.z;
    return { ang: Math.acos(dot), dir: d >= 0 ? 1 : -1 }; // dir +1 = 좌회전
  };

  // 샘플별 곡률/회전 방향
  const info = new Array(N);
  for (let i = 0; i < N; i++) info[i] = turnAt(i);

  // 1) 체크무늬 커브 블록 (바깥쪽 연석 위) — 인스턴스 1개
  const blockSpots = [];
  for (let i = 0; i < N; i += 2) {
    const inf = info[i];
    if (inf.ang < 0.3) continue; // 급코너가 아닌 완만한 구간은 생략
    const s = S[i];
    const side = -inf.dir; // 바깥쪽
    blockSpots.push({ s, side, alt: (blockSpots.length % 5) < 2 });
    if (blockSpots.length >= 260) break;
  }
  if (blockSpots.length) {
    const blockGeo = new THREE.BoxGeometry(2.6, 0.22, 1.35);
    const blockMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
    const blocks = new THREE.InstancedMesh(blockGeo, blockMat, blockSpots.length);
    blocks.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    blockSpots.forEach((b, i) => {
      const lat = b.side * (half + CONFIG.curbWidth * 0.55);
      dummy.position.copy(b.s.p).addScaledVector(b.s.l, lat);
      dummy.position.y += 0.17;
      dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.s.t);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      blocks.setMatrixAt(i, dummy.matrix);
      blocks.setColorAt(i, col.setHex(b.alt ? accent : 0xffffff));
    });
    blocks.instanceMatrix.needsUpdate = true;
    if (blocks.instanceColor) blocks.instanceColor.needsUpdate = true;
    track.group.add(blocks);
  }

  // 2) 코너 바깥쪽 셰브론 보드 — 연속된 급코너 구간마다 2~3개
  const runs = [];
  let i0 = 0;
  // 배열이 꼬리→머리로 이어지는 경우를 피하려고 시작점을 가장 완만한 곳으로 잡는다
  let flat = 0;
  for (let i = 0; i < N; i++) if (info[i].ang < info[flat].ang) flat = i;
  i0 = flat;
  let run = [];
  for (let k = 1; k <= N; k++) {
    const idx = (i0 + k) % N;
    if (info[idx].ang > 0.3) {
      run.push(idx);
    } else if (run.length) {
      if (run.length >= 5) runs.push(run);
      run = [];
    }
  }
  if (run.length >= 5) runs.push(run);

  const boardSpots = [];
  for (const r of runs) {
    const dir = info[r[Math.floor(r.length / 2)]].dir;
    const picks = r.length >= 18 ? [0.18, 0.5, 0.82] : [0.28, 0.72];
    for (const f of picks) {
      const idx = r[Math.min(r.length - 1, Math.floor(f * (r.length - 1)))];
      boardSpots.push({ s: S[idx], dir, side: -dir });
    }
  }
  if (!boardSpots.length) return;
  const capped = boardSpots.slice(0, 36);
  const boardGeo = new THREE.PlaneGeometry(2.9, 2.3);
  const postGeo = new THREE.CylinderGeometry(0.13, 0.16, 3.4, 6);
  const postMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
  const matL = new THREE.MeshBasicMaterial({ map: cornerChevronTexture(theme, 1), transparent: true, toneMapped: false, side: THREE.DoubleSide });
  const matR = new THREE.MeshBasicMaterial({ map: cornerChevronTexture(theme, -1), transparent: true, toneMapped: false, side: THREE.DoubleSide });
  const lefts = capped.filter((b) => b.dir > 0).length;
  const rights = capped.length - lefts;
  const boardsL = new THREE.InstancedMesh(boardGeo, matL, Math.max(1, lefts));
  const boardsR = new THREE.InstancedMesh(boardGeo, matR, Math.max(1, rights));
  const posts = new THREE.InstancedMesh(postGeo, postMat, capped.length);
  boardsL.frustumCulled = false;
  boardsR.frustumCulled = false;
  posts.frustumCulled = false;
  const dummy = new THREE.Object3D();
  const q1 = new THREE.Quaternion();
  const q2 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  let nl = 0, nr = 0, np = 0;
  for (const b of capped) {
    const lat = b.side * (CONFIG.railOffset + 2.7);
    const base = b.s.p.clone().addScaledVector(b.s.l, lat);
    q1.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.s.t);
    dummy.position.set(base.x, base.y + 3.25, base.z);
    dummy.quaternion.copy(q1).multiply(q2);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    if (b.dir > 0) boardsL.setMatrixAt(nl++, dummy.matrix);
    else boardsR.setMatrixAt(nr++, dummy.matrix);

    dummy.position.set(base.x, base.y + 1.55, base.z);
    dummy.quaternion.identity();
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    posts.setMatrixAt(np++, dummy.matrix);
  }
  boardsL.count = nl;
  boardsR.count = nr;
  posts.count = np;
  boardsL.instanceMatrix.needsUpdate = true;
  boardsR.instanceMatrix.needsUpdate = true;
  posts.instanceMatrix.needsUpdate = true;
  track.group.add(boardsL, boardsR, posts);
}

/** 결승선 축제 존 — 양옆 계단식 관중석과 형형색색 관중(인스턴스) */
function buildFestivalZone(track, { grad, theme }) {
  const accent = theme?.gimmick?.gate ?? 0xfacc15;
  const accentCss = theme?.gimmick?.gateCss || '#fde047';
  const us = [0.948, 0.964, 0.98, 0.996, 0.012, 0.028];
  const stands = [];
  for (const u of us) {
    for (const side of [1, -1]) stands.push({ u: ((u % 1) + 1) % 1, side });
  }
  const tierGeo = new THREE.BoxGeometry(2.35, 0.72, 9.2);
  const tierMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
  const tiers = new THREE.InstancedMesh(tierGeo, tierMat, stands.length * 3);
  tiers.frustumCulled = false;
  const headGeo = new THREE.SphereGeometry(0.3, 7, 6);
  const headMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
  const perTier = 6;
  const heads = new THREE.InstancedMesh(headGeo, headMat, stands.length * 3 * perTier);
  heads.frustumCulled = false;
  const palette = [0xff6b9d, 0x38bdf8, 0xfacc15, 0x4ade80, 0xa78bfa, 0xff8a3c, accent, 0xffffff];
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let nt = 0, nh = 0;
  for (const st of stands) {
    const s = track.sampleAt(st.u);
    for (let k = 0; k < 3; k++) {
      const lat = st.side * (CONFIG.railOffset + 4.5 + k * 1.25);
      const base = s.p.clone().addScaledVector(s.l, lat);
      const y = base.y + 0.62 + k * 0.78;
      dummy.position.set(base.x, y, base.z);
      dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tiers.setMatrixAt(nt, dummy.matrix);
      tiers.setColorAt(nt, col.setHex(k === 0 ? 0xffffff : (k === 1 ? accent : 0xffffff)));
      nt++;
      for (let j = 0; j < perTier; j++) {
        const along = (j - (perTier - 1) / 2) * 1.35;
        const hx = base.x + s.t.x * along + s.l.x * st.side * 0.85;
        const hz = base.z + s.t.z * along + s.l.z * st.side * 0.85;
        dummy.position.set(hx, y + 0.62, hz);
        dummy.quaternion.identity();
        dummy.scale.set(1, 1.15, 1);
        dummy.updateMatrix();
        heads.setMatrixAt(nh, dummy.matrix);
        heads.setColorAt(nh, col.setHex(palette[(nh * 3 + k + j) % palette.length]));
        nh++;
      }
    }
  }
  tiers.count = nt;
  heads.count = nh;
  tiers.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  if (tiers.instanceColor) tiers.instanceColor.needsUpdate = true;
  if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
  track.group.add(tiers, heads);
  void accentCss;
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
