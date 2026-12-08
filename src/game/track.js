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
import { asphaltTexture, curbTexture, checkerTexture, bannerTexture, arrowTexture } from './textures.js';

const UP = new THREE.Vector3(0, 1, 0);

// 서킷 제어점 (x, y, z) — 시작선은 (0,0,0), +x 방향으로 출발
const CONTROL_POINTS = [
  [0, 0, 0],
  [95, 0, -2],
  [175, 1.2, -28],
  [215, 2.4, -95],
  [205, 4.2, -168],
  [150, 6, -218],
  [72, 5, -232],
  [4, 3.2, -205],
  [-38, 1.4, -152],
  [-92, 0.6, -132],
  [-152, 2.2, -158],
  [-196, 5, -212],
  [-262, 7, -224],
  [-318, 5, -176],
  [-330, 2.4, -100],
  [-292, 0.6, -40],
  [-222, 0.2, -8],
  [-152, 0.8, 6],
  [-78, 0.2, 8],
  [-20, 0, 4],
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
    this._buildMarkings();
    this._buildRails();
    this._buildStartGate();
    this._buildCheckpoints();
    this._buildArrows();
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

  sampleAt(progress) {
    return this.samples[this.indexAt(progress)];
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

  // ── 지오메트리 헬퍼 ─────────────────────────────────────────
  /**
   * 진행 방향으로 이어지는 띠(ribbon) 생성.
   * latA/latB: 좌우 오프셋, yA/yB: 높이 오프셋, vSpan: UV v 반복 배율
   */
  _ribbon({ latA, latB, yA = 0, yB = 0, vTiles = 1, uTiles = 1, closed = true }) {
    const N = this.N;
    const rows = closed ? N + 1 : N;
    const positions = new Float32Array(rows * 2 * 3);
    const uvs = new Float32Array(rows * 2 * 2);
    const indices = [];

    for (let i = 0; i < rows; i++) {
      const s = this.samples[i % N];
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

    const asphalt = asphaltTexture();
    asphalt.repeat.set(3, 120);
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphalt,
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.08,
      envMapIntensity: 0.6,
      emissive: 0x0a0e18,
      emissiveIntensity: 0.5,
    });
    const roadGeo = this._ribbon({ latA: half, latB: -half, yA: 0.02, yB: 0.02, vTiles: 1 });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.receiveShadow = true;
    road.name = 'roadSurface';
    this.group.add(road);

    // 어깨(도로 바깥쪽 어두운 띠)
    const shoulderMat = new THREE.MeshStandardMaterial({
      color: 0x10131d,
      roughness: 0.9,
      metalness: 0.1,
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

    // 도로 가장자리 측면(아래로 살짝) — 비어 보이는 구멍 방지
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0x0a0d15, roughness: 1 });
    for (const sign of [1, -1]) {
      const g = this._ribbon({
        latA: sign * half,
        latB: sign * half,
        yA: 0.02,
        yB: -0.5,
      });
      this.group.add(new THREE.Mesh(g, edgeMat));
    }
  }

  // ── 연석 + 네온 스트립 ─────────────────────────────────────
  _buildCurbsAndGlow() {
    const half = this.halfWidth;
    const curb = curbTexture();
    curb.repeat.set(1, 420);
    const curbMat = new THREE.MeshStandardMaterial({
      map: curb,
      roughness: 0.55,
      metalness: 0.1,
      emissive: 0x220a10,
      emissiveIntensity: 0.4,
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

      // 연석 안쪽 하이라이트
      const inner = new THREE.Mesh(
        this._ribbon({
          latA: sign * (half - 0.08),
          latB: sign * (half + 0.06),
          yA: 0.045,
          yB: 0.045,
        }),
        new THREE.MeshBasicMaterial({ color: sign > 0 ? PALETTE.magenta : PALETTE.cyan, toneMapped: false })
      );
      this.group.add(inner);

      // 바깥쪽 네온 라인
      const glowColor = sign > 0 ? PALETTE.cyan : PALETTE.magenta;
      const glow = new THREE.Mesh(
        this._ribbon({
          latA: sign * (half + CONFIG.curbWidth + 0.1),
          latB: sign * (half + CONFIG.curbWidth + 0.42),
          yA: 0.09,
          yB: 0.09,
        }),
        new THREE.MeshBasicMaterial({ color: glowColor, toneMapped: false })
      );
      this.group.add(glow);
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

  // ── 가드레일 ───────────────────────────────────────────────
  _buildRails() {
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x20283a,
      roughness: 0.35,
      metalness: 0.85,
      envMapIntensity: 1.2,
    });
    const capMat = new THREE.MeshBasicMaterial({ color: 0x9ff4ff, toneMapped: false });
    const postGeo = new THREE.BoxGeometry(0.18, 1.05, 0.18);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x1a2130, roughness: 0.5, metalness: 0.7 });

    for (const sign of [1, -1]) {
      const off = sign * CONFIG.railOffset;
      const rail = new THREE.Mesh(
        this._ribbon({ latA: off, latB: off, yA: 0.55, yB: 1.0 }),
        railMat
      );
      rail.castShadow = false;
      this.group.add(rail);

      const cap = new THREE.Mesh(
        this._ribbon({ latA: off - 0.02 * sign, latB: off + 0.02 * sign, yA: 1.0, yB: 1.02 }),
        capMat
      );
      this.group.add(cap);

      const count = Math.floor(this.N / 8);
      const posts = new THREE.InstancedMesh(postGeo, postMat, count);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < count; i++) {
        const s = this.samples[(i * 8) % this.N];
        dummy.position.copy(s.p).addScaledVector(s.l, off);
        dummy.position.y += 0.35;
        dummy.rotation.y = Math.atan2(s.t.x, s.t.z);
        dummy.updateMatrix();
        posts.setMatrixAt(i, dummy.matrix);
      }
      posts.count = count;
      posts.instanceMatrix.needsUpdate = true;
      this.group.add(posts);
    }
  }

  // ── 시작 게이트 ────────────────────────────────────────────
  _buildStartGate() {
    const s = this.samples[0];
    const group = new THREE.Group();
    group.position.copy(s.p);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
    this.group.add(group);

    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x141c2e,
      roughness: 0.3,
      metalness: 0.9,
      envMapIntensity: 1.4,
    });
    const neonMat = new THREE.MeshBasicMaterial({ color: PALETTE.cyan, toneMapped: false });
    const span = CONFIG.railOffset + 1.6;

    for (const sign of [1, -1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(1.1, 9.4, 1.1), pylonMat);
      pylon.position.set(sign * span, 4.7, 0);
      pylon.castShadow = true;
      group.add(pylon);

      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 9.0, 1.18), neonMat);
      strip.position.set(sign * span - sign * 0.56, 4.7, 0);
      group.add(strip);
    }

    const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 1.4, 1.5, 1.15), pylonMat);
    beam.position.set(0, 8.6, 0);
    beam.castShadow = true;
    group.add(beam);

    const banner = bannerTexture();
    const bannerMat = new THREE.MeshBasicMaterial({ map: banner, toneMapped: false, side: THREE.DoubleSide });
    const bannerMesh = new THREE.Mesh(new THREE.PlaneGeometry(span * 2 - 3.2, 2.6), bannerMat);
    bannerMesh.position.set(0, 7.6, -0.62);
    bannerMesh.rotation.y = Math.PI;
    group.add(bannerMesh);

    // 게이트 아래 조명
    const lampGeo = new THREE.SphereGeometry(0.18, 12, 8);
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xdffcff, toneMapped: false });
    for (let i = -4; i <= 4; i++) {
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(i * 2.4, 7.85, -0.4);
      group.add(lamp);
    }

    // 시작선 위쪽 스포트(그림자 없이 1개)
    const spot = new THREE.SpotLight(0xbfe9ff, 180, 46, 0.62, 0.5, 1.6);
    spot.position.set(0, 8.2, 1.5);
    spot.target.position.set(0, 0, 0);
    group.add(spot);
    group.add(spot.target);
  }

  // ── 체크포인트 아치 ───────────────────────────────────────
  _buildCheckpoints() {
    const colors = [PALETTE.violet, PALETTE.magenta];
    [0.335, 0.67].forEach((u, i) => {
      const s = this.sampleAt(u);
      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(CONFIG.roadWidth / 2 + 1.8, 0.26, 10, 64, Math.PI),
        new THREE.MeshBasicMaterial({ color: colors[i], toneMapped: false })
      );
      arch.position.copy(s.p);
      arch.position.y += 0.1;
      arch.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
      this.group.add(arch);

      // 아치 발판
      const footMat = new THREE.MeshStandardMaterial({ color: 0x161d2c, metalness: 0.8, roughness: 0.4 });
      for (const sign of [1, -1]) {
        const foot = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.2, 0.8), footMat);
        foot.position.copy(s.p).addScaledVector(s.l, sign * (CONFIG.roadWidth / 2 + 1.8));
        foot.position.y += 0.6;
        this.group.add(foot);
      }
    });
  }

  // ── 도로 위 방향 화살표 ────────────────────────────────────
  _buildArrows() {
    const tex = arrowTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.55,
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
      arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
      this.group.add(arrow);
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
