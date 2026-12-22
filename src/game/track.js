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
import { getTheme } from './themes.js';
import { buildTrackExtras } from './trackExtras.js';

const UP = new THREE.Vector3(0, 1, 0);

// 서킷 제어점 (x, y, z) — 시작선은 (0,0,0), +x 방향으로 출발
// SCALE 로 전체 도형을 늘려 1바퀴 약 4,500m 의 긴 서킷을 만든다.
// (2026-12-16 운영자 요청으로 3,522m → 약 4,510m 로 연장: 같은 모양을 1.82배로 늘려
//  구간·코너·직선이 모두 비례해서 길어지고 체크포인트·가속 발판·아이템 상자는
//  진행도(u) 비율로 배치되어 있어 그대로 자연스럽게 늘어난다.)
// 2026-12-16 ②  "맵 좀 더 재미있으면 좋겠어" — 높이(y) 프로파일을 크게 키워
//  구름 고개(약 34m) → 계곡 → 두 번째 고개(약 30m) → 완만한 내리막의
//  롤러코스터 같은 고저차를 만들었다. 높이만 바꿔 x/z 도형과 코너는 그대로다.
// 2026-12-23 맵 개편(카트라이더·마리오카트 참고): 출발 직선에 연속 S자 시케인을 넣고,
// 후반 구간에 롤러코스터 같은 오르내림 웨이브를 더했다. 다시 TRACK_SCALE 로 길이를
// 약 4,514m 에 맞춰 5차선 기본 주행 감각은 그대로 유지한다.
const TRACK_SCALE = 1.794;
const RAW_CONTROL_POINTS = [
  [0, 0, 0],
  [118, 0.0, 0],
  [176, 1.2, -10],   // 🏁 시케인 S1 (왼쪽)
  [236, 3.2, 2],     // 🏁 시케인 S2 (오른쪽)
  [296, 7.0, -18],   // 🏁 시케인 S3 (다시 왼쪽) → 대커브 진입
  [342, 12.0, -104],
  [312, 19.5, -204],
  [214, 27.0, -264], // ☁️ 구름 고개 정상
  [106, 17.0, -244],
  [40, 7.5, -175],
  [-28, 3.5, -135],
  [-110, 2.0, -165],
  [-165, 6.5, -248],
  [-255, 15.0, -310],
  [-365, 25.0, -295], // 🌄 두 번째 고개
  [-445, 15.0, -210],
  [-420, 6.0, -110],
  [-345, 3.0, -55],
  [-275, 8.5, -95],  // 🎢 웨이브 오르막
  [-225, 2.5, -25],  // 🎢 웨이브 내리막
  [-280, 6.5, 48],
  [-370, 1.5, 95],
  [-345, 3.5, 175],
  [-235, 2.0, 165],
  [-145, 1.0, 95],
  [-72, 0.3, 18],
  [-22, 0, 2],
];
const CONTROL_POINTS = RAW_CONTROL_POINTS.map(([x, y, z]) => [x * TRACK_SCALE, y, z * TRACK_SCALE]);

/** 부스트 패드 위에 올리는 발광 화살표 텍스처 (노란 ∧∧∧) */
function boostPadTexture(theme = {}) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 384;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 384);
  const accent = theme?.gimmick?.gateCss || '#fde047';
  // 어두운 판 + 밝은 테두리
  g.fillStyle = 'rgba(8, 18, 36, 0.55)';
  g.beginPath();
  g.roundRect ? g.roundRect(8, 8, 240, 368, 34) : g.rect(8, 8, 240, 368);
  g.fill();
  g.lineWidth = 8;
  g.strokeStyle = accent;
  g.stroke();
  // 위쪽(전진 방향)을 향하는 화살표 세 줄
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let k = 0; k < 3; k++) {
    const cy = 110 + k * 95;
    g.strokeStyle = accent;
    g.lineWidth = 24;
    g.beginPath();
    g.moveTo(52, cy + 44);
    g.lineTo(128, cy - 40);
    g.lineTo(204, cy + 44);
    g.stroke();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 9;
    g.beginPath();
    g.moveTo(66, cy + 34);
    g.lineTo(128, cy - 30);
    g.lineTo(190, cy + 34);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// 갈림길 없음 — 처음부터 끝까지 단일 5차선 트랙

export class Track {
  constructor(scene, theme = getTheme()) {
    this.scene = scene;
    this.theme = theme;
    this.group = new THREE.Group();
    this.group.name = 'track';
    scene.add(this.group);

    this.curve = new THREE.CatmullRomCurve3(
      CONTROL_POINTS.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      true,
      'centripetal',
      0.5
    );
    this.curve.arcLengthDivisions = 2800;
    this.length = this.curve.getLength();
    this.N = CONFIG.trackSamples;
    this.step = this.length / this.N;
    this.halfWidth = CONFIG.roadWidth / 2;

    this._buildSamples();
    this._computeMapBounds();
    this._buildRoad();
    this._buildCurbsAndGlow();
    this._buildRails();
    this._buildMarkings();
    this._buildStartGate();
    this._buildCheckpoints();
    this._buildRainbowArches();
    this._buildArrows();
    // 점프대·부스트 게이트·빛의 터널·무빙 범퍼·코너 표지·관중석 (2026-12-23 맵 개미)
    buildTrackExtras(this);
    // 부스트 패드는 점프대·게이트·범퍼 위치를 피해 배치한다
    this._buildBoostPads();
  }

  /** 기믹 장식 애니메이션 — 매 프레임 게임 루프에서 호출한다 */
  update(dt) {
    const list = this._animated;
    if (!list || !list.length) return;
    this._animT = (this._animT || 0) + dt;
    const t = this._animT;
    for (const item of list) {
      if (item.type === 'gate') {
        const k = 1 + Math.sin(t * 2.6 + item.base) * 0.045;
        item.mesh.scale.setScalar(k);
        item.mesh.rotation.z = t * 0.9;
        item.mesh.material.opacity = 0.55 + Math.sin(t * 3.2) * 0.25;
      } else if (item.type === 'landing') {
        item.mesh.material.opacity = 0.45 + Math.sin(t * 3 + item.phase) * 0.28;
      } else if (item.type === 'boostpad') {
        item.mesh.material.opacity = 0.72 + Math.sin(t * 5 + item.phase) * 0.22;
      } else if (item.type === 'bumper') {
        const b = item.bumper;
        const lat = Math.sin(t * b.speed + b.phase) * b.range;
        b.lateral = lat;
        const s = b.sample;
        b.position.set(s.p.x + s.l.x * lat, s.p.y + 0.0, s.p.z + s.l.z * lat);
        item.mesh.position.set(b.position.x, b.position.y + 0.75, b.position.z);
        item.mesh.rotation.y = Math.atan2(s.t.x, s.t.z) + Math.sin(t * b.speed * 2 + b.phase) * 0.12;
      }
    }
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

    // 가장 높은 지점(구름 고개) — 테마별 랜드마크 관문을 여기에 세운다
    let crestU = 0;
    let crestY = -Infinity;
    for (const s of this.samples) {
      if (s.p.y > crestY) { crestY = s.p.y; crestU = s.u; }
    }
    this.crestU = crestU;
    this.crestHeight = crestY;
  }

  /** 진행도(0..1)에 해당하는 샘플 인덱스 */
  indexAt(progress) {
    const p = ((progress % 1) + 1) % 1;
    return Math.floor(p * this.N) % this.N;
  }

  /** 진행도(0..1)에 해당하는 연속 선형 보간 샘플 (다른 차들이 끊기지 않게 함)
   *  out 을 넘기면 재사용 객체에 써서 매 프레임 할당을 없앨 수 있다. */
  sampleAt(progress, out = null) {
    const p = ((progress % 1) + 1) % 1;
    const f = p * this.N;
    const i0 = Math.floor(f) % this.N;
    const i1 = (i0 + 1) % this.N;
    const a = f - Math.floor(f);
    const s0 = this.samples[i0];
    const s1 = this.samples[i1];
    if (out) {
      out.u = p;
      out.p.lerpVectors(s0.p, s1.p, a);
      out.t.lerpVectors(s0.t, s1.t, a).normalize();
      out.l.lerpVectors(s0.l, s1.l, a).normalize();
      out.index = i0;
      return out;
    }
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

  /** 시작 그리드 위치(시작선 바로 뒤) — 멀티플레이에서는 slot 별로
   *  5열 × 4줄로 늘어선다. */
  getSpawn(lateral = -3.2, row = 0) {
    const progress = ((0.986 - row * CONFIG.gridRow) % 1 + 1) % 1;
    const s = this.sampleAt(progress);
    const position = s.p.clone().addScaledVector(s.l, lateral);
    return {
      progress,
      position,
      yaw: Math.atan2(s.t.x, s.t.z),
      height: s.p.y,
    };
  }

  /** 20대 시작 그리드의 (진행도, 좌우 오프셋)
   *   1~5 / 6~10 / 11~15 / 16~20 이 앞줄(결승선에 가까운 쪽)부터 5열 × 4행으로 늘어선다. */
  gridSlot(slot = 0) {
    const cols = CONFIG.gridCols || 5;
    const idx = Math.max(0, Math.min(19, Math.floor(Number(slot) || 0)));
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    return {
      index: idx,
      lateral: (col - (cols - 1) / 2) * CONFIG.gridGap,
      row,
      progress: ((0.986 - row * CONFIG.gridRow) % 1 + 1) % 1,
    };
  }

  /**
   * 월드 좌표를 트랙 위로 투영한다.
   * @returns {{index:number, progress:number, lateral:number, center:THREE.Vector3, tangent:THREE.Vector3, left:THREE.Vector3, height:number, slope:number, distance:number}}
   */
  project(position, hintIndex = null, out = null) {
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
      // 차량은 프레임당 최대 ~3.5m 이동하므로 ±32샘플(≈±74m) 창이면 넉넉하다
      const win = 32;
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

    const target = out || {};
    target.index = best;
    target.progress = progress;
    target.lateral = lateral;
    target.center = s.p;
    target.tangent = s.t;
    target.left = s.l;
    target.height = height;
    target.slope = slope;
    target.distance = Math.sqrt(bestD);
    return target;
  }

  // ── 지오메트리 헬퍼 ─────────────────────────────────────────
  /**
   * 진행 방향으로 이어지는 띠(ribbon) 생성.
   * latA/latB: 좌우 오프셋, yA/yB: 높이 오프셋
   */
  _ribbon({ latA, latB, yA = 0, yB = 0, vTiles = 1, uTiles = 1, closed = true }) {
    const N = this.N;
    const rows = closed ? N + 1 : N;
    const positions = new Float32Array(rows * 2 * 3);
    const uvs = new Float32Array(rows * 2 * 2);
    const indices = [];

    for (let i = 0; i < rows; i++) {
      const idx = i % N;
      const s = this.samples[idx];
      const v = (i / N) * vTiles;
      for (let k = 0; k < 2; k++) {
        const lat = k === 0 ? latA : latB;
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
    asphalt.repeat.set(4, 170);
    const roadMat = new THREE.MeshToonMaterial({
      map: asphalt,
      color: this.theme.road?.tint ?? 0xffffff,
      gradientMap: grad,
    });
    const roadGeo = this._ribbon({ latA: half, latB: -half, yA: 0.02, yB: 0.02, vTiles: 1 });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.receiveShadow = true;
    road.name = 'roadSurface';
    this.group.add(road);
    // 어깨(도로 바깥쪽 밝은 잔디/흙 경계)
    const shoulderMat = new THREE.MeshToonMaterial({
      color: this.theme.road?.shoulder ?? 0x6dd45a,
      gradientMap: grad,
    });
    for (const sign of [1, -1]) {
      const g = this._ribbon({
        latA: sign * half,
        latB: sign * (half + CONFIG.curbWidth + 0.5),
        yA: -0.03,
        yB: -0.03,
      });
      const m = new THREE.Mesh(g, shoulderMat);
      m.receiveShadow = true;
      this.group.add(m);
    }

    // 도로 가장자리 측면 — 고가 구간에서 다리 상판처럼 보이도록 두툼하게 내린다
    const edgeMat = new THREE.MeshToonMaterial({ color: this.theme.road?.edge ?? 0x58ba48, gradientMap: grad });
    const edgeDark = new THREE.MeshToonMaterial({ color: this.theme.rails?.post ?? 0x38bdf8, gradientMap: grad });
    for (const sign of [1, -1]) {
      const g = this._ribbon({
        latA: sign * half,
        latB: sign * half,
        yA: 0.02,
        yB: -1.5,
      });
      this.group.add(new THREE.Mesh(g, edgeMat));
      // 상판 하단 띠 (테마 포인트 색) — 다리 구조가 한층 또렷해진다
      const g2 = this._ribbon({
        latA: sign * (half + 0.12),
        latB: sign * (half + 0.12),
        yA: -1.5,
        yB: -1.9,
      });
      this.group.add(new THREE.Mesh(g2, edgeDark));
    }
  }

  // ── 연석 ───────────────────────────────────────────────────
  _buildCurbsAndGlow() {
    const half = this.halfWidth;
    const curb = curbTexture(this.theme.curb?.a, this.theme.curb?.b);
    curb.repeat.set(1, 500);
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

    // 차선 점선 (5차선 = 구분선 4줄)
    const offsets = [];
    const lanes = Math.max(2, CONFIG.lanes || 5);
    for (let i = 1; i < lanes; i++) offsets.push(-half + (i * CONFIG.roadWidth) / lanes);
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
    void i;
    return sign * CONFIG.railOffset;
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
    const fenceMat = new THREE.MeshToonMaterial({ color: this.theme.rails?.base ?? 0xffffff, gradientMap: grad, side: THREE.DoubleSide });
    const stripeMat = new THREE.MeshToonMaterial({ color: this.theme.rails?.stripe ?? 0xffc947, gradientMap: grad, side: THREE.DoubleSide });
    const postGeo = new THREE.CylinderGeometry(0.24, 0.26, 1.45, 10);
    const postMat = new THREE.MeshToonMaterial({ color: this.theme.rails?.post ?? 0x38bdf8, gradientMap: grad });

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

  // ── 도로 위 가속(부스트) 발판 (진행 방향 ∧ 쉐브론) ────────────
  _buildBoostPads() {
    this.boostPads = [];
    // 2026-12-23: 연속 부스트 패드 구간(직선·코너 탈출·점프 직후)을 두텁게 깔았다.
    // 안쪽 라인(위험 보상)에는 별도 패드를 둔다.
    const baseSpots = [
      // 출발 직선 — 시케인 전 3연속 패드
      { u: 0.038, lat: 0.0 }, { u: 0.050, lat: 0.0 }, { u: 0.062, lat: 0.0 },
      // 시케인 이후
      { u: 0.105, lat: 4.8 }, { u: 0.117, lat: 4.8 },
      { u: 0.185, lat: -5.3 },
      { u: 0.245, lat: -10.2 },
      { u: 0.258, lat: -10.2 },
      // 구름 고개 오르막·정상
      { u: 0.315, lat: 5.0 },
      { u: 0.43, lat: 5.6 }, { u: 0.442, lat: 5.6 },
      { u: 0.52, lat: 0.0 }, { u: 0.532, lat: 0.0 },
      // 계곡·두 번째 고개
      { u: 0.60, lat: -5.2 },
      { u: 0.675, lat: 4.8 },
      { u: 0.79, lat: 4.8 }, { u: 0.802, lat: 4.8 },
      // 후반 직선 — 3연속
      { u: 0.875, lat: 0.0 }, { u: 0.887, lat: 0.0 }, { u: 0.899, lat: 0.0 },
      { u: 0.935, lat: -3.0 },
    ];
    const deepLine = [
      { u: 0.33, lat: -10.0 }, // 헤어핀 안쪽 하이리스크 보상 라인
      { u: 0.555, lat: 10.0 }, // 대커브 바깥-안쪽 보상
      { u: 0.71, lat: -10.0 },
    ];
    const avoid = [
      ...(this.jumpRamps || []).map((r) => ({ u: r.u, gap: 0.02 })),
      ...(this.boostGates || []).map((g) => ({ u: g.u, gap: 0.024 })),
      ...(this.bumpers || []).map((b) => ({ u: b.u, gap: 0.016 })),
      { u: 0.755, gap: 0.035 }, // 빛의 터널
      { u: 0.0, gap: 0.03 }, { u: 1.0, gap: 0.03 },
    ];
    const padSpots = [];
    for (const sp of [...baseSpots, ...deepLine]) {
      // 점프대·게이트·범퍼와 겹치면 뒤로 살짝 민다
      let u = sp.u;
      let tries = 0;
      while (avoid.some((a) => Math.abs(((u - a.u + 1.5) % 1) - 0.5) < a.gap) && tries < 6) {
        u = (u + 0.012) % 1;
        tries++;
      }
      padSpots.push({ u, lat: sp.lat });
    }

    const grad = toonGradient();
    const baseMat = new THREE.MeshToonMaterial({ color: this.theme.gimmick?.ramp ?? 0x38bdf8, gradientMap: grad });
    const glowTex = boostPadTexture(this.theme);
    const texMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
      depthWrite: false,
    });
    const arrowGeo = new THREE.PlaneGeometry(4.4, 7.6);
    arrowGeo.rotateX(-Math.PI / 2);
    const plateGeo = new THREE.BoxGeometry(3.6, 0.08, 6.2);

    for (const sp of padSpots) {
      const s = this.sampleAt(sp.u);
      const pad = new THREE.Group();
      const pos = s.p.clone().addScaledVector(s.l, sp.lat);
      pad.position.set(pos.x, pos.y + 0.055, pos.z);
      pad.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);

      const plate = new THREE.Mesh(plateGeo, baseMat);
      pad.add(plate);
      const arrows = new THREE.Mesh(arrowGeo, texMat);
      arrows.position.y = 0.075;
      // Group 이 이미 도로 방향(+Z = s.t)으로 정렬돼 있으므로 바닥에 눕히고 화살표 머리를 +Z 로 돌린다
      arrows.rotation.x = -Math.PI / 2;
      arrows.rotation.z = Math.PI;
      pad.add(arrows);
      this._animated.push({ type: 'boostpad', mesh: arrows, phase: sp.u * 40 });

      this.group.add(pad);
      this.boostPads.push({ position: pos, radius: 2.7, cooldown: 0 });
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

  /** 테마 교체 시 이전 트랙의 GPU 자원을 정리한다(공유 텍스처는 재사용) */
  dispose() {
    this.group.traverse((o) => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) m.dispose?.();
    });
    this.scene.remove(this.group);
    this.boostPads = [];
    this.jumpRamps = [];
    this.boostGates = [];
    this.bumpers = [];
    this._animated = [];
    this.samples = [];
  }
}
