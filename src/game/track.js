/**
 * game/track.js — "빛의 도시" 야간 서킷
 *
 * · CatmullRom 폐곡선을 따라 도로/연석/차선/가드레일/글로우 스트립을 절차적으로 생성
 * · 시작 게이트, 체커 시작선, 체크포인트 아치, 방향 화살표
 * · 차량 위치 → 트랙 진행도(progress) / 좌우 오프셋(lateral) 투영 API 제공
 *   (랩 카운트, 오프트랙 판정, 미니맵이 모두 이 API를 쓴다)
 */
import * as THREE from 'three';
import { CONFIG, PALETTE } from '../config/gameConfig.js';
import { asphaltTexture, curbTexture, checkerTexture, bannerTexture, arrowTexture, toonGradient } from './textures.js';

const UP = new THREE.Vector3(0, 1, 0);

// 서킷 제어점 (x, y, z) — 시작선은 (0,0,0), +x 방향으로 출발 (총 ~2,200m 대형 서킷, 1바퀴 약 50초)
const CONTROL_POINTS = [
  [0, 0, 0],
  [125, 0, -2],
  [245, 2.0, -30],
  [335, 6.5, -105],
  [310, 12.0, -205],
  [215, 16.0, -265],
  [105, 11.5, -245],
  [38, 6.0, -175],
  [-28, 3.0, -135],
  [-110, 2.0, -165],
  [-165, 5.5, -248],
  [-255, 12.5, -310],
  [-365, 15.5, -295],
  [-445, 10.0, -210],
  [-420, 4.5, -110],
  [-345, 2.5, -55],
  [-275, 4.5, -95],
  [-225, 3.0, -25],
  [-280, 1.5, 48],
  [-370, 1.0, 95],
  [-345, 2.0, 175],
  [-235, 1.2, 165],
  [-145, 0.5, 95],
  [-72, 0.2, 18],
  [-22, 0, 2],
];

// 갈림길(분기로) 구간 — 좌(부스터)·우(안전/아이템) 두 갈래로 나뉘었다가 합쳐짐
export const SPLIT_ZONES = [
  { start: 0.21, end: 0.30 },
  { start: 0.65, end: 0.74 },
];

export class Track {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'track';
    scene.add(this.group);

    this.curve = new THREE.CatmullRomCurve3(
      CONTROL_POINTS.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      true,
      'centripetal',
      0.5
    );
    this.curve.arcLengthDivisions = 2400;
    this.length = this.curve.getLength();
    this.N = CONFIG.trackSamples;
    this.step = this.length / this.N;
    this.halfWidth = CONFIG.roadWidth / 2;

    this._buildSamples();
    this._computeMapBounds();
    this._buildRoad();
    this._buildCurbsAndGlow();
    this._buildRails();
    this._buildSplitZones();
    this._buildMarkings();
    this._buildStartGate();
    this._buildCheckpoints();
    this._buildRainbowArches();
    this._buildArrows();
    this._buildBoostPads();
  }

  isSplitAt(progress) {
    const p = ((progress % 1) + 1) % 1;
    return SPLIT_ZONES.some((z) => p >= z.start && p <= z.end);
  }

  /** 현재 progress 위치에서의 갈림길 도로/펜스 바깥 확장 폭 (0..6.5m) */
  splitExtraAt(progress) {
    const u = ((progress % 1) + 1) % 1;
    let extra = 0;
    for (const z of SPLIT_ZONES) {
      if (u >= z.start && u <= z.end) {
        const tNorm = (u - z.start) / (z.end - z.start);
        extra = Math.max(extra, Math.sin(tNorm * Math.PI) * 6.5);
      }
    }
    return extra;
  }

  // ── 샘플(위치·접선·좌측 벡터) ───────────────────────────────
  _buildSamples() {
    this.samples = [];
    const p = new THREE.Vector3();
    const t = new THREE.Vector3();
    const l = new THREE.Vector3();
    for (let i = 0; i < this.N; i++) {
      const u = i / this.N;
      this.curve.getPointAt(u, p);
      this.curve.getTangentAt(u, t);
      // 도로가 지면 아래로 꺼지지 않게 최소 높이 고정
      p.y = Math.max(p.y, 0.35);
      t.y = 0;
      t.normalize();
      l.copy(UP).cross(t).normalize();
      this.samples.push({
        u,
        p: p.clone(),
        t: t.clone(),
        l: l.clone(),
        index: i,
      });
    }
    this.startSample = this.samples[0];
  }

  /** 진행도(0..1)에 해당하는 샘플 인덱스 */
  indexAt(progress) {
    const p = ((progress % 1) + 1) % 1;
    return Math.floor(p * this.N) % this.N;
  }

  /** 진행도(0..1)에 해당하는 연속 선형 보간 샘플 (다른 차들이 끊기지 않게 함) */
  sampleAt(progress) {
    const p = ((progress % 1) + 1) % 1;
    const f = p * this.N;
    const i0 = Math.floor(f) % this.N;
    const i1 = (i0 + 1) % this.N;
    const a = f - Math.floor(f);
    const s0 = this.samples[i0];
    const s1 = this.samples[i1];
    return {
      u: p,
      p: new THREE.Vector3().lerpVectors(s0.p, s1.p, a),
      t: new THREE.Vector3().lerpVectors(s0.t, s1.t, a).normalize(),
      l: new THREE.Vector3().lerpVectors(s0.l, s1.l, a).normalize(),
      index: i0,
    };
  }

  /** 진행도 + 좌우 오프셋으로 월드 좌표 계산 */
  pointAt(progress, lateral = 0, height = 0, out = new THREE.Vector3()) {
    const s = this.sampleAt(progress);
    return out.copy(s.p).addScaledVector(s.l, lateral).setY(s.p.y + height);
  }

  /** 접선 방향의 요(yaw) — 차량 초기 방향 계산용 */
  yawAt(progress) {
    const t = this.sampleAt(progress).t;
    return Math.atan2(t.x, t.z);
  }

  /** 시작 그리드 위치(시작선 바로 뒤) */
  getSpawn(lateral = -3.2) {
    const progress = 0.986;
    const s = this.sampleAt(progress);
    const position = s.p.clone().addScaledVector(s.l, lateral);
    return {
      progress,
      position,
      yaw: Math.atan2(s.t.x, s.t.z),
      height: s.p.y,
    };
  }

  /**
   * 월드 좌표를 트랙 위로 투영한다.
   * @returns {{index:number, progress:number, lateral:number, center:THREE.Vector3, tangent:THREE.Vector3, left:THREE.Vector3, height:number, slope:number, distance:number}}
   */
  project(position, hintIndex = null) {
    const test = new THREE.Vector2(position.x, position.z);
    let best = -1;
    let bestD = Infinity;

    if (hintIndex === null || hintIndex === undefined) {
      for (let i = 0; i < this.N; i++) {
        const s = this.samples[i];
        const dx = position.x - s.p.x;
        const dz = position.z - s.p.z;
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
    } else {
      const win = 70;
      for (let k = -win; k <= win; k++) {
        const i = (hintIndex + k + this.N) % this.N;
        const s = this.samples[i];
        const dx = position.x - s.p.x;
        const dz = position.z - s.p.z;
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
    }

    const s = this.samples[best];
    const next = this.samples[(best + 1) % this.N];
    const dx = position.x - s.p.x;
    const dz = position.z - s.p.z;
    const along = dx * s.t.x + dz * s.t.z;
    const lateral = dx * s.l.x + dz * s.l.z;
    let progress = (best + along / this.step) / this.N;
    progress = ((progress % 1) + 1) % 1;
    const slope = (next.p.y - s.p.y) / this.step;
    const height = s.p.y + slope * along;

    void test;
    return {
      index: best,
      progress,
      lateral,
      center: s.p,
      tangent: s.t,
      left: s.l,
      height,
      slope,
      distance: Math.sqrt(bestD),
    };
  }

  _splitExtraAt(i) {
    const u = (i % this.N) / this.N;
    let extra = 0;
    for (const z of SPLIT_ZONES) {
      if (u >= z.start && u <= z.end) {
        const tNorm = (u - z.start) / (z.end - z.start);
        extra = Math.max(extra, Math.sin(tNorm * Math.PI) * 6.5);
      }
    }
    return extra;
  }

  // ── 지오메트리 헬퍼 ─────────────────────────────────────────
  /**
   * 진행 방향으로 이어지는 띠(ribbon) 생성.
   * latA/latB: 좌우 오프셋, yA/yB: 높이 오프셋, followSplit: 갈림길 폭 확장 반영 여부
   */
  _ribbon({ latA, latB, yA = 0, yB = 0, vTiles = 1, uTiles = 1, closed = true, followSplit = false }) {
    const N = this.N;
    const rows = closed ? N + 1 : N;
    const positions = new Float32Array(rows * 2 * 3);
    const uvs = new Float32Array(rows * 2 * 2);
    const indices = [];

    for (let i = 0; i < rows; i++) {
      const idx = i % N;
      const s = this.samples[idx];
      const v = (i / N) * vTiles;
      const extra = followSplit ? this._splitExtraAt(idx) : 0;
      for (let k = 0; k < 2; k++) {
        const baseLat = k === 0 ? latA : latB;
        const lat = baseLat + (baseLat >= 0 ? extra : -extra);
        const h = k === 0 ? yA : yB;
        const o = (i * 2 + k) * 3;
        positions[o] = s.p.x + s.l.x * lat;
        positions[o + 1] = s.p.y + h;
        positions[o + 2] = s.p.z + s.l.z * lat;
        const uo = (i * 2 + k) * 2;
        uvs[uo] = k === 0 ? 0 : uTiles;
        uvs[uo + 1] = v;
      }
      if (i < rows - 1) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // ── 도로 ───────────────────────────────────────────────────
  _buildRoad() {
    const half = this.halfWidth;
    const grad = toonGradient();

    const asphalt = asphaltTexture();
    asphalt.repeat.set(3, 120);
    const roadMat = new THREE.MeshToonMaterial({
      map: asphalt,
      color: 0xffffff,
      gradientMap: grad,
    });
    const roadGeo = this._ribbon({ latA: half, latB: -half, yA: 0.02, yB: 0.02, vTiles: 1, followSplit: true });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.receiveShadow = true;
    road.name = 'roadSurface';
    this.group.add(road);

    // 어깨(도로 바깥쪽 밝은 잔디/흙 경계)
    const shoulderMat = new THREE.MeshToonMaterial({
      color: 0x6dd45a,
      gradientMap: grad,
    });
    for (const sign of [1, -1]) {
      const g = this._ribbon({
        latA: sign * half,
        latB: sign * (half + CONFIG.curbWidth + 0.5),
        yA: -0.03,
        yB: -0.03,
        followSplit: true,
      });
      const m = new THREE.Mesh(g, shoulderMat);
      m.receiveShadow = true;
      this.group.add(m);
    }

    // 도로 가장자리 측면(아래로 살짝) — 비어 보이는 구멍 방지
    const edgeMat = new THREE.MeshToonMaterial({ color: 0x58ba48, gradientMap: grad });
    for (const sign of [1, -1]) {
      const g = this._ribbon({
        latA: sign * half,
        latB: sign * half,
        yA: 0.02,
        yB: -0.5,
        followSplit: true,
      });
      this.group.add(new THREE.Mesh(g, edgeMat));
    }
  }

  // ── 연석 ───────────────────────────────────────────────────
  _buildCurbsAndGlow() {
    const half = this.halfWidth;
    const curb = curbTexture();
    curb.repeat.set(1, 420);
    const curbMat = new THREE.MeshToonMaterial({
      map: curb,
      gradientMap: toonGradient(),
    });

    for (const sign of [1, -1]) {
      const g = this._ribbon({
        latA: sign * half,
        latB: sign * (half + CONFIG.curbWidth),
        yA: 0.06,
        yB: 0.05,
        followSplit: true,
      });
      const m = new THREE.Mesh(g, curbMat);
      m.receiveShadow = true;
      this.group.add(m);
    }
  }

  // ── 차선 마킹 ──────────────────────────────────────────────
  _buildMarkings() {
    const half = this.halfWidth;
    const dashGeo = new THREE.PlaneGeometry(0.18, 4.6);
    dashGeo.rotateX(-Math.PI / 2);
    const dashMat = new THREE.MeshBasicMaterial({
      color: 0xdff2ff,
      transparent: true,
      opacity: 0.72,
      toneMapped: false,
    });

    const offsets = [-half / 2, 0, half / 2];
    const spacingSamples = Math.round(13 / this.step);
    const perLane = Math.floor(this.N / spacingSamples);
    const total = perLane * offsets.length;
    const inst = new THREE.InstancedMesh(dashGeo, dashMat, total);
    inst.name = 'laneDashes';
    const dummy = new THREE.Object3D();
    const zAxis = new THREE.Vector3(0, 0, 1);
    let n = 0;
    for (let lane = 0; lane < offsets.length; lane++) {
      for (let i = 0; i < perLane; i++) {
        const idx = (i * spacingSamples) % this.N;
        const s = this.samples[idx];
        dummy.position.copy(s.p).addScaledVector(s.l, offsets[lane]);
        dummy.position.y += 0.035;
        dummy.quaternion.setFromUnitVectors(zAxis, s.t);
        dummy.updateMatrix();
        inst.setMatrixAt(n++, dummy.matrix);
      }
    }
    inst.count = n;
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);

    // 가장자리 실선
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.5, toneMapped: false });
    for (const sign of [1, -1]) {
      const g = this._ribbon({
        latA: sign * (half - 0.55),
        latB: sign * (half - 0.38),
        yA: 0.04,
        yB: 0.04,
        followSplit: true,
      });
      this.group.add(new THREE.Mesh(g, lineMat));
    }

    // 시작선 체커
    const checker = checkerTexture(16, 3);
    const startGeo = new THREE.PlaneGeometry(CONFIG.roadWidth - 1, 6.5);
    startGeo.rotateX(-Math.PI / 2);
    const startMat = new THREE.MeshBasicMaterial({ map: checker, toneMapped: false });
    const start = new THREE.Mesh(startGeo, startMat);
    const s0 = this.samples[0];
    start.position.copy(s0.p).setY(s0.p.y + 0.05);
    start.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s0.t);
    this.group.add(start);
  }

  // ── 카트 스타일 담장(펜스) — 갈림길 구간에서는 바깥으로 부드럽게 확장 ──
  _railOffsetAt(i, sign) {
    return sign * (CONFIG.railOffset + this._splitExtraAt(i));
  }

  _railRibbon({ sign, latShift = 0, yA = 0, yB = 0 }) {
    const N = this.N;
    const rows = N + 1;
    const positions = new Float32Array(rows * 2 * 3);
    const uvs = new Float32Array(rows * 2 * 2);
    const indices = [];
    for (let i = 0; i < rows; i++) {
      const idx = i % N;
      const s = this.samples[idx];
      const v = i / N;
      const baseLat = this._railOffsetAt(idx, sign);
      for (let k = 0; k < 2; k++) {
        const lat = baseLat + (k === 0 ? -latShift : latShift);
        const h = k === 0 ? yA : yB;
        const o = (i * 2 + k) * 3;
        positions[o] = s.p.x + s.l.x * lat;
        positions[o + 1] = s.p.y + h;
        positions[o + 2] = s.p.z + s.l.z * lat;
        const uo = (i * 2 + k) * 2;
        uvs[uo] = k;
        uvs[uo + 1] = v;
      }
      if (i < rows - 1) {
        const a = i * 2, b = i * 2 + 1, c = (i + 1) * 2, d = (i + 1) * 2 + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  _buildRails() {
    const grad = toonGradient();
    const fenceMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
    const stripeMat = new THREE.MeshToonMaterial({ color: 0xffc947, gradientMap: grad });
    const postGeo = new THREE.CylinderGeometry(0.24, 0.26, 1.45, 10);
    const postMat = new THREE.MeshToonMaterial({ color: 0x38bdf8, gradientMap: grad });

    for (const sign of [1, -1]) {
      // 아래쪽 하얀 쿠션 벽
      const lowerWall = new THREE.Mesh(
        this._railRibbon({ sign, yA: 0.05, yB: 0.85 }),
        fenceMat
      );
      lowerWall.castShadow = true;
      lowerWall.receiveShadow = true;
      this.group.add(lowerWall);

      // 위쪽 노란색 카트 레일 띠
      const upperRail = new THREE.Mesh(
        this._railRibbon({ sign, yA: 0.85, yB: 1.25 }),
        stripeMat
      );
      this.group.add(upperRail);

      // 상단 캡
      const cap = new THREE.Mesh(
        this._railRibbon({ sign, latShift: 0.14 * sign, yA: 1.25, yB: 1.27 }),
        fenceMat
      );
      this.group.add(cap);

      // 둥근 울타리 기둥
      const count = Math.floor(this.N / 8);
      const posts = new THREE.InstancedMesh(postGeo, postMat, count);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < count; i++) {
        const idx = (i * 8) % this.N;
        const s = this.samples[idx];
        dummy.position.copy(s.p).addScaledVector(s.l, this._railOffsetAt(idx, sign));
        dummy.position.y += 0.7;
        dummy.updateMatrix();
        posts.setMatrixAt(i, dummy.matrix);
      }
      posts.count = count;
      posts.instanceMatrix.needsUpdate = true;
      this.group.add(posts);
    }
  }

  // ── 시작 게이트 (아침 + 금색 십자가) ────────────────────────
  _buildStartGate() {
    const s = this.samples[0];
    const group = new THREE.Group();
    group.position.copy(s.p);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
    this.group.add(group);

    const grad = toonGradient();
    const pylonMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
    const skyMat = new THREE.MeshToonMaterial({ color: 0x38bdf8, gradientMap: grad });
    const goldMat = new THREE.MeshToonMaterial({ color: 0xffd54f, gradientMap: grad });
    const span = CONFIG.railOffset + 1.2;

    for (const sign of [1, -1]) {
      const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.78, 9.2, 16), pylonMat);
      pylon.position.set(sign * span, 4.6, 0);
      pylon.castShadow = true;
      group.add(pylon);

      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 1.4, 16), skyMat);
      band.position.set(sign * span, 2.0, 0);
      group.add(band);

      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.85, 14, 12), goldMat);
      cap.position.set(sign * span, 9.4, 0);
      group.add(cap);
    }

    const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 1.4, 1.8, 1.1), pylonMat);
    beam.position.set(0, 8.6, 0);
    beam.castShadow = true;
    group.add(beam);

    // 꼭대기 빛나는 금색 십자가!
    const crossGroup = new THREE.Group();
    crossGroup.position.set(0, 11.4, 0);
    const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.65, 3.8, 0.55), goldMat);
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.65, 0.55), goldMat);
    hBar.position.y = 0.65;
    crossGroup.add(vBar, hBar);
    group.add(crossGroup);

    const banner = bannerTexture();
    const bannerMat = new THREE.MeshBasicMaterial({ map: banner, side: THREE.DoubleSide });
    const bannerMesh = new THREE.Mesh(new THREE.PlaneGeometry(span * 2 - 2.6, 2.5), bannerMat);
    bannerMesh.position.set(0, 7.6, -0.62);
    bannerMesh.rotation.y = Math.PI;
    group.add(bannerMesh);
  }

  // ── 체크포인트 아치 (파스텔 아치 + 작은 십자가) ──────────────
  _buildCheckpoints() {
    const grad = toonGradient();
    const colors = [0x38bdf8, 0xffd54f];
    const whiteMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
    [0.335, 0.67].forEach((u, i) => {
      const s = this.sampleAt(u);
      const archGroup = new THREE.Group();
      archGroup.position.copy(s.p);
      archGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
      this.group.add(archGroup);

      const r = CONFIG.roadWidth / 2 + 1.8;
      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(r, 0.42, 12, 48, Math.PI),
        new THREE.MeshToonMaterial({ color: colors[i], gradientMap: grad })
      );
      arch.position.y = 0.1;
      archGroup.add(arch);

      // 아치 꼭대기 작은 하얀 십자가
      const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.9, 0.38), whiteMat);
      vBar.position.set(0, r + 1.1, 0);
      const hBar = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.38, 0.38), whiteMat);
      hBar.position.set(0, r + 1.45, 0);
      archGroup.add(vBar, hBar);

      for (const sign of [1, -1]) {
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.75, 1.3, 12), whiteMat);
        foot.position.set(sign * r, 0.65, 0);
        archGroup.add(foot);
      }
    });
  }

  // ── 도로 위 방향 화살표 (PlaneGeometry rotateX(-PI/2) 시 머리가 -Z이므로 -Z를 s.t에 정렬) ──
  _buildArrows() {
    const tex = arrowTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.65,
      toneMapped: false,
      depthWrite: false,
    });
    const geo = new THREE.PlaneGeometry(7, 12);
    geo.rotateX(-Math.PI / 2);
    const us = [0.08, 0.2, 0.28, 0.45, 0.58, 0.76, 0.86, 0.94];
    for (const u of us) {
      const s = this.sampleAt(u);
      const arrow = new THREE.Mesh(geo, mat);
      arrow.position.copy(s.p);
      arrow.position.y += 0.045;
      arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), s.t);
      this.group.add(arrow);
    }
  }

  // ── 카트라이더 감성 무지개 은혜 아치 구간 ──────────────────
  _buildRainbowArches() {
    const grad = toonGradient();
    const rainbow = [0xf87171, 0xfb923c, 0xfacc15, 0x4ade80, 0x38bdf8, 0xa78bfa];
    const r = CONFIG.roadWidth / 2 + 1.5;
    rainbow.forEach((col, i) => {
      const u = 0.47 + i * 0.015;
      const s = this.sampleAt(u);
      const g = new THREE.Group();
      g.position.copy(s.p);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);

      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(r, 0.48, 12, 42, Math.PI),
        new THREE.MeshToonMaterial({ color: col, gradientMap: grad })
      );
      g.add(arch);
      this.group.add(g);
    });
  }

  // ── 갈림길(분기로) 중앙 꽃밭 분리대 + 입구 분기 표지판 ──────────
  _buildSplitZones() {
    const grad = toonGradient();
    const islandMat = new THREE.MeshToonMaterial({ color: 0x6dd45a, gradientMap: grad });
    const curbMat = new THREE.MeshToonMaterial({ color: 0xfacc15, gradientMap: grad });
    const postMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: grad });
    const boostSignMat = new THREE.MeshToonMaterial({ color: 0x38bdf8, gradientMap: grad });
    const itemSignMat = new THREE.MeshToonMaterial({ color: 0xf472b6, gradientMap: grad });

    for (const z of SPLIT_ZONES) {
      const startIdx = Math.floor(z.start * this.N);
      const endIdx = Math.floor(z.end * this.N);
      const count = endIdx - startIdx + 1;
      if (count < 4) continue;

      const buildSlice = (latA, latB, yA, yB) => {
        const positions = new Float32Array(count * 2 * 3);
        const uvs = new Float32Array(count * 2 * 2);
        const indices = [];
        for (let k = 0; k < count; k++) {
          const s = this.samples[(startIdx + k) % this.N];
          const tNorm = k / (count - 1);
          const taper = Math.sin(tNorm * Math.PI);
          const aLat = typeof latA === 'function' ? latA(taper) : latA;
          const bLat = typeof latB === 'function' ? latB(taper) : latB;
          for (let side = 0; side < 2; side++) {
            const lat = side === 0 ? aLat : bLat;
            const h = side === 0 ? yA : yB;
            const o = (k * 2 + side) * 3;
            positions[o] = s.p.x + s.l.x * lat;
            positions[o + 1] = s.p.y + h;
            positions[o + 2] = s.p.z + s.l.z * lat;
            const uo = (k * 2 + side) * 2;
            uvs[uo] = side;
            uvs[uo + 1] = tNorm * 10;
          }
          if (k < count - 1) {
            const a = k * 2, b = k * 2 + 1, c = (k + 1) * 2, d = (k + 1) * 2 + 1;
            indices.push(a, b, c, b, d, c);
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        return geo;
      };

      // 중앙 잔디 분리대 섬(최대 폭 ±3.8m) + 노란 경계석
      const island = new THREE.Mesh(buildSlice((t) => 3.8 * t, (t) => -3.8 * t, 0.55, 0.55), islandMat);
      island.receiveShadow = true;
      this.group.add(island);
      this.group.add(new THREE.Mesh(buildSlice((t) => 4.1 * t, (t) => 3.7 * t, 0.12, 0.58), curbMat));
      this.group.add(new THREE.Mesh(buildSlice((t) => -3.7 * t, (t) => -4.1 * t, 0.58, 0.12), curbMat));

      // 갈림길 입구 분기 안내 표지판
      const midS = this.sampleAt(z.start + 0.015);
      const signGroup = new THREE.Group();
      signGroup.position.copy(midS.p);
      signGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), midS.t);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 3.8, 10), postMat);
      pole.position.y = 1.9;
      const leftBoard = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 0.22), boostSignMat);
      leftBoard.position.set(-1.1, 3.4, 0);
      leftBoard.rotation.z = 0.08;
      const rightBoard = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 0.22), itemSignMat);
      rightBoard.position.set(1.1, 3.4, 0);
      rightBoard.rotation.z = -0.08;
      signGroup.add(pole, leftBoard, rightBoard);
      this.group.add(signGroup);
    }
  }

  // ── 도로 위 가속(부스트) 발판 (진행 방향 ∧ 쉐브론) ────────────
  _buildBoostPads() {
    this.boostPads = [];
    const padSpots = [
      { u: 0.08, lat: 4.0 },
      { u: 0.19, lat: -4.2 },
      { u: 0.255, lat: -8.2 }, // 갈림길 1 왼쪽(부스트 길)
      { u: 0.36, lat: 0.0 },
      { u: 0.44, lat: 4.5 },
      { u: 0.53, lat: 0.0 },
      { u: 0.695, lat: -8.2 }, // 갈림길 2 왼쪽(부스트 길)
      { u: 0.79, lat: 3.8 },
      { u: 0.91, lat: 0.0 },
    ];
    const grad = toonGradient();
    const baseMat = new THREE.MeshToonMaterial({ color: 0x38bdf8, gradientMap: grad });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, toneMapped: false });

    for (const sp of padSpots) {
      const s = this.sampleAt(sp.u);
      const pad = new THREE.Group();
      const pos = s.p.clone().addScaledVector(s.l, sp.lat);
      pad.position.set(pos.x, pos.y + 0.06, pos.z);
      pad.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);

      const plate = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.08, 6.2), baseMat);
      pad.add(plate);

      for (const zOff of [-1.4, 0.4, 2.2]) {
        const chevL = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.11, 0.42), glowMat);
        chevL.position.set(-0.55, 0.03, zOff);
        chevL.rotation.y = -0.55;
        const chevR = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.11, 0.42), glowMat);
        chevR.position.set(0.55, 0.03, zOff);
        chevR.rotation.y = 0.55;
        pad.add(chevL, chevR);
      }

      this.group.add(pad);
      this.boostPads.push({ position: pos, radius: 2.6, cooldown: 0 });
    }
  }

  /** 미니맵 좌표 변환용 경계 계산 */
  _computeMapBounds() {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const s of this.samples) {
      minX = Math.min(minX, s.p.x); maxX = Math.max(maxX, s.p.x);
      minZ = Math.min(minZ, s.p.z); maxZ = Math.max(maxZ, s.p.z);
    }
    this._mapInfo = {
      cx: (minX + maxX) / 2,
      cz: (minZ + maxZ) / 2,
      span: Math.max(maxX - minX, maxZ - minZ) || 1,
    };
  }

  /** 월드 좌표 → 미니맵 0..1 좌표 */
  worldToMap(x, z) {
    const { cx, cz, span } = this._mapInfo;
    return { x: 0.5 + (x - cx) / span, y: 0.5 + (z - cz) / span };
  }

  /** 미니맵용 2D 좌표(0..1) */
  getMapPoints(count = 180) {
    const pts = [];
    for (let i = 0; i < count; i++) {
      const s = this.samples[Math.floor((i / count) * this.N)];
      pts.push(this.worldToMap(s.p.x, s.p.z));
    }
    return pts;
  }
}
