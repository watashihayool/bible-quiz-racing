/**
 * game/world.js — 트랙 주변 환경
 * 야간 네온 도시 스카이라인, 가로등, 나무·바위, 대형 네온 사인.
 * 트랙 중심선과의 거리를 계산해 도로 위에 건물이 올라가지 않게 배치한다.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE, CONFIG } from '../config/gameConfig.js';
import { windowsTexture, glowTexture } from './textures.js';

const GROUND_Y = -0.4;

function signTexture(text, sub = '', accent = '#3ef2ff') {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#070b16';
  g.fillRect(0, 0, 1024, 256);
  g.strokeStyle = accent;
  g.lineWidth = 8;
  g.strokeRect(14, 14, 996, 228);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = accent;
  g.shadowBlur = 30;
  g.fillStyle = '#f4fbff';
  g.font = '900 150px "Pretendard", "Malgun Gothic", sans-serif';
  g.fillText(text, 512, sub ? 110 : 128);
  if (sub) {
    g.shadowBlur = 0;
    g.font = '600 42px "Pretendard", "Malgun Gothic", sans-serif';
    g.fillStyle = accent;
    g.fillText(sub, 512, 206);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class World {
  constructor(scene, track) {
    this.scene = scene;
    this.track = track;
    this.group = new THREE.Group();
    this.group.name = 'world';
    scene.add(this.group);

    this._samplePoints = [];
    for (let i = 0; i < track.N; i += 3) this._samplePoints.push(track.samples[i].p);

    this._buildGround();
    this._buildCity();
    this._buildHeroTowers();
    this._buildStreetLights();
    this._buildTrees();
    this._buildRocks();
    this._buildSigns();
  }

  /** 트랙 중심선까지의 최소 거리 */
  distToTrack(x, z) {
    let best = Infinity;
    for (const p of this._samplePoints) {
      const dx = x - p.x;
      const dz = z - p.z;
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  _buildGround() {
    const geo = new THREE.PlaneGeometry(3400, 3400, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x111a2c,
      roughness: 0.96,
      metalness: 0.05,
      envMapIntensity: 0.25,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.position.y = GROUND_Y;
    ground.receiveShadow = true;
    this.group.add(ground);

    // 지면 위 옅은 안개 시트(도시 빛 번짐)
    const fogTex = glowTexture();
    const sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(2200, 2200),
      new THREE.MeshBasicMaterial({
        map: fogTex,
        transparent: true,
        opacity: 0.12,
        color: 0x4356b0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    sheet.rotateX(-Math.PI / 2);
    sheet.position.y = GROUND_Y + 0.05;
    this.group.add(sheet);
  }

  _buildCity() {
    const tex = windowsTexture();
    // 창문 비율이 건물 크기에 따라 너무 늘어나지 않도록 반복 프리셋을 나눈다
    const classes = [
      { minH: 12, maxH: 28, rep: [1, 2], color: 0x2a344c, count: 24 },
      { minH: 28, maxH: 52, rep: [2, 3], color: 0x222c42, count: 22 },
      { minH: 52, maxH: 92, rep: [2, 4], color: 0x1b2437, count: 18 },
    ];

    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0.5, 0); // 바닥 기준으로 스케일
    const placements = [];

    for (const cls of classes) {
      const map = tex.clone();
      map.needsUpdate = true;
      map.repeat.set(cls.rep[0], cls.rep[1]);
      const mat = new THREE.MeshStandardMaterial({
        map,
        emissiveMap: map,
        emissive: 0xffffff,
        emissiveIntensity: 1.0,
        color: cls.color,
        roughness: 0.55,
        metalness: 0.45,
        envMapIntensity: 0.9,
      });

      const inst = new THREE.InstancedMesh(geo, mat, cls.count);
      inst.castShadow = false; // 큰 건물 그림자가 트랙을 통째로 덮지 않도록
      inst.receiveShadow = false;
      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      let placed = 0;
      let guard = 0;

      while (placed < cls.count && guard < 900) {
        guard++;
        const u = Math.random();
        const s = this.track.sampleAt(u);
        const side = Math.random() > 0.5 ? 1 : -1;
        const dist = 56 + Math.random() * 115;
        const x = s.p.x + s.l.x * side * dist + (Math.random() - 0.5) * 34;
        const z = s.p.z + s.l.z * side * dist + (Math.random() - 0.5) * 34;
        const w = 12 + Math.random() * 22;
        const d = 12 + Math.random() * 22;
        const h = cls.minH + Math.random() * (cls.maxH - cls.minH);

        if (this.distToTrack(x, z) < Math.max(w, d) * 0.8 + CONFIG.railOffset + 22) continue;
        if (Math.hypot(x, z) > 950) continue;

        const yaw = Math.atan2(s.t.x, s.t.z) + Math.PI / 2 + (Math.random() - 0.5) * 0.7;
        dummy.position.set(x, GROUND_Y, z);
        dummy.scale.set(w, h, d);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        inst.setMatrixAt(placed, dummy.matrix);
        color.setHSL(0.56 + Math.random() * 0.14, 0.32, 0.16 + Math.random() * 0.16);
        inst.setColorAt(placed, color);
        placements.push({ x, z, w, h, d, yaw });
        placed++;
      }
      inst.count = placed;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.group.add(inst);
    }

    // 건물 외벽의 가로 네온 밴드 — 도시에 색과 깊이를 준다
    const bandGeo = new THREE.BoxGeometry(1, 0.28, 0.16);
    const bandMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const bandSlots = [];
    for (const p of placements) {
      const n = Math.random() > 0.55 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        bandSlots.push({
          p,
          y: p.h * (0.25 + Math.random() * 0.7),
          face: Math.random() > 0.5 ? 1 : -1,
          color: [PALETTE.cyan, PALETTE.magenta, PALETTE.violet, PALETTE.amber][(Math.random() * 4) | 0],
          width: p.w * (0.55 + Math.random() * 0.4),
        });
      }
    }
    const bands = new THREE.InstancedMesh(bandGeo, bandMat, bandSlots.length);
    const dummy = new THREE.Object3D();
    const bcol = new THREE.Color();
    bandSlots.forEach((b, i) => {
      const off = new THREE.Vector3(0, b.y, b.face * (b.p.d / 2 + 0.12));
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), b.p.yaw);
      dummy.position.set(b.p.x + off.x, GROUND_Y + off.y, b.p.z + off.z);
      dummy.rotation.set(0, b.p.yaw, 0);
      dummy.scale.set(b.width, 1, 1);
      dummy.updateMatrix();
      bands.setMatrixAt(i, dummy.matrix);
      bcol.setHex(b.color);
      bands.setColorAt(i, bcol);
    });
    bands.instanceMatrix.needsUpdate = true;
    if (bands.instanceColor) bands.instanceColor.needsUpdate = true;
    this.group.add(bands);

    // 옥상 안테나와 항공 장애등 — 스카이라인 실루엣을 풍부하게
    const antGeo = new THREE.CylinderGeometry(0.16, 0.3, 1, 5);
    antGeo.translate(0, 0.5, 0);
    const antMat = new THREE.MeshStandardMaterial({ color: 0x2a3446, metalness: 0.7, roughness: 0.5 });
    const antCount = Math.floor(placements.length * 0.7);
    const ants = new THREE.InstancedMesh(antGeo, antMat, antCount);
    const antTipGeo = new THREE.SphereGeometry(0.45, 8, 6);
    const antTipMat = new THREE.MeshBasicMaterial({ color: 0xff3b4d, toneMapped: false });
    const tips = new THREE.InstancedMesh(antTipGeo, antTipMat, antCount);
    let ai = 0;
    for (const p of placements) {
      if (ai >= antCount) break;
      if (Math.random() > 0.65) continue;
      const h = 3 + Math.random() * 11;
      dummy.position.set(p.x + (Math.random() - 0.5) * p.w * 0.5, GROUND_Y + p.h, p.z + (Math.random() - 0.5) * p.d * 0.5);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      ants.setMatrixAt(ai, dummy.matrix);
      dummy.position.y += h;
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tips.setMatrixAt(ai, dummy.matrix);
      ai++;
    }
    ants.count = tips.count = ai;
    ants.instanceMatrix.needsUpdate = true;
    tips.instanceMatrix.needsUpdate = true;
    this.group.add(ants, tips);

    // 지면 근처 가로 상점 불빛(작은 발광 박스)
    const shopGeo = new THREE.BoxGeometry(1, 1, 1);
    const shopMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const shopCount = 54;
    const shops = new THREE.InstancedMesh(shopGeo, shopMat, shopCount);
    const col = new THREE.Color();
    let n = 0;
    let guard = 0;
    while (n < shopCount && guard < 600) {
      guard++;
      const s = this.track.sampleAt(Math.random());
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 24 + Math.random() * 40;
      const x = s.p.x + s.l.x * side * dist;
      const z = s.p.z + s.l.z * side * dist;
      if (this.distToTrack(x, z) < 20) continue;
      dummy.position.set(x, GROUND_Y + 1.2 + Math.random() * 1.4, z);
      dummy.rotation.set(0, Math.random() * Math.PI, 0);
      dummy.scale.set(2 + Math.random() * 5, 0.4 + Math.random() * 0.7, 0.4);
      dummy.updateMatrix();
      shops.setMatrixAt(n, dummy.matrix);
      col.setHex([PALETTE.cyan, PALETTE.magenta, PALETTE.amber, PALETTE.violet][n % 4]);
      shops.setColorAt(n, col);
      n++;
    }
    shops.count = n;
    shops.instanceMatrix.needsUpdate = true;
    if (shops.instanceColor) shops.instanceColor.needsUpdate = true;
    this.group.add(shops);
  }

  _buildHeroTowers() {
    // 시작 구간을 감싸는 네온 엣지 타워 — 블룸과 함께 랜드마크 역할
    const placements = [
      { u: 0.02, side: 1, dist: 52, w: 20, h: 64, color: PALETTE.cyan },
      { u: 0.03, side: -1, dist: 46, w: 16, h: 48, color: PALETTE.magenta },
      { u: 0.05, side: 1, dist: 86, w: 24, h: 78, color: PALETTE.violet },
      { u: 0.98, side: -1, dist: 58, w: 18, h: 56, color: PALETTE.cyan },
      { u: 0.16, side: 1, dist: 70, w: 22, h: 70, color: PALETTE.magenta },
      { u: 0.5, side: -1, dist: 64, w: 20, h: 60, color: PALETTE.violet },
    ];

    // 히어로 타워도 창문 발광을 넣어 거대한 검은 벽처럼 보이지 않게 한다
    const heroTex = windowsTexture();
    heroTex.repeat.set(3, 7);
    const bodyMat = new THREE.MeshStandardMaterial({
      map: heroTex,
      emissiveMap: heroTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      color: 0x1a2438,
      roughness: 0.4,
      metalness: 0.7,
      envMapIntensity: 1.2,
    });

    for (const p of placements) {
      const s = this.track.sampleAt(p.u);
      const x = s.p.x + s.l.x * p.side * p.dist;
      const z = s.p.z + s.l.z * p.side * p.dist;
      const g = new THREE.Group();
      g.position.set(x, GROUND_Y, z);
      g.rotation.y = Math.atan2(s.t.x, s.t.z);

      const body = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, p.w * 0.8), bodyMat);
      body.position.y = p.h / 2;
      body.castShadow = false;
      g.add(body);

      // 수직 네온 라인
      const lineMat = new THREE.MeshBasicMaterial({ color: p.color, toneMapped: false });
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(p.w * 1.005, p.h * 1.002, p.w * 0.805)),
        new THREE.LineBasicMaterial({ color: p.color, transparent: true, opacity: 0.85, toneMapped: false })
      );
      edges.position.y = p.h / 2;
      g.add(edges);

      const crown = new THREE.Mesh(new THREE.BoxGeometry(p.w * 1.02, 0.6, p.w * 0.82), lineMat);
      crown.position.y = p.h;
      g.add(crown);

      // 옥상 안테나
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.3, 12, 6), bodyMat);
      ant.position.y = p.h + 6;
      g.add(ant);
      const antLight = new THREE.Mesh(new THREE.SphereGeometry(0.6, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff4d6d, toneMapped: false }));
      antLight.position.y = p.h + 12;
      g.add(antLight);

      this.group.add(g);
    }
  }

  _buildStreetLights() {
    const poleGeo = new THREE.CylinderGeometry(0.14, 0.2, 8.4, 8);
    const armGeo = new THREE.BoxGeometry(3.4, 0.16, 0.16);
    const headGeo = new THREE.BoxGeometry(1.5, 0.22, 0.6);

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x1b2333, metalness: 0.85, roughness: 0.35 });
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfff1cf, toneMapped: false });
    const glowTex = glowTexture();

    const spacing = Math.round(48 / this.track.step);
    const count = Math.floor(this.track.N / spacing);
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, count);
    const arms = new THREE.InstancedMesh(armGeo, poleMat, count);
    const heads = new THREE.InstancedMesh(headGeo, headMat, count);

    const dummy = new THREE.Object3D();
    let n = 0;
    for (let i = 0; i < count; i++) {
      const s = this.track.samples[(i * spacing) % this.track.N];
      const side = i % 2 === 0 ? 1 : -1;
      const base = s.p.clone().addScaledVector(s.l, side * (CONFIG.railOffset + 2.2));
      const yaw = Math.atan2(s.t.x, s.t.z);

      dummy.position.copy(base).setY(s.p.y);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(n, dummy.matrix);

      // 도로 쪽으로 뻗는 팔
      dummy.position.copy(base).setY(s.p.y + 8.3);
      dummy.position.addScaledVector(s.l, -side * 1.7);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      arms.setMatrixAt(n, dummy.matrix);

      const headPos = base.clone().setY(s.p.y + 8.2).addScaledVector(s.l, -side * 3.3);
      dummy.position.copy(headPos);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      heads.setMatrixAt(n, dummy.matrix);

      // 후광 스프라이트
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xffd9a0,
          transparent: true,
          opacity: 0.5,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      halo.position.copy(headPos).add(new THREE.Vector3(0, -0.2, 0));
      halo.scale.setScalar(4.2);
      this.group.add(halo);

      n++;
    }
    poles.count = arms.count = heads.count = n;
    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    this.group.add(poles, arms, heads);

    // 가로등 불빛이 도로에 떨어지는 느낌(가산 블렌딩 원판, 1드로우콜)
    const poolGeo = new THREE.PlaneGeometry(30, 30);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: 0xffcf94,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const pools = new THREE.InstancedMesh(poolGeo, poolMat, count);
    let m = 0;
    for (let i = 0; i < count; i++) {
      const s = this.track.samples[(i * spacing) % this.track.N];
      const side = i % 2 === 0 ? 1 : -1;
      const head = s.p.clone().addScaledVector(s.l, side * (CONFIG.railOffset + 2.2 - 3.3));
      dummy.position.copy(head).setY(s.p.y + 0.06);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pools.setMatrixAt(m++, dummy.matrix);
    }
    pools.count = m;
    pools.instanceMatrix.needsUpdate = true;
    this.group.add(pools);
  }

  _buildTrees() {
    const trunk = new THREE.CylinderGeometry(0.28, 0.42, 3.2, 7);
    trunk.translate(0, 1.6, 0);
    const c1 = new THREE.ConeGeometry(2.6, 4.4, 9);
    c1.translate(0, 4.4, 0);
    const c2 = new THREE.ConeGeometry(2.0, 3.6, 9);
    c2.translate(0, 6.6, 0);
    const c3 = new THREE.ConeGeometry(1.35, 2.8, 9);
    c3.translate(0, 8.6, 0);

    const trunkGeo = trunk;
    const leafGeo = mergeGeometries([c1, c2, c3]);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 0.95 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x123024, roughness: 0.85, metalness: 0.05 });

    const count = 70;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const leaves = new THREE.InstancedMesh(leafGeo, leafMat, count);
    leaves.castShadow = true;
    const dummy = new THREE.Object3D();
    let n = 0;
    let guard = 0;
    while (n < count && guard < 800) {
      guard++;
      const s = this.track.sampleAt(Math.random());
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 20 + Math.random() * 55;
      const x = s.p.x + s.l.x * side * dist;
      const z = s.p.z + s.l.z * side * dist;
      if (this.distToTrack(x, z) < CONFIG.railOffset + 4) continue;
      const scale = 0.75 + Math.random() * 0.75;
      dummy.position.set(x, GROUND_Y, z);
      dummy.rotation.y = Math.random() * Math.PI * 2;
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(n, dummy.matrix);
      leaves.setMatrixAt(n, dummy.matrix);
      n++;
    }
    trunks.count = leaves.count = n;
    trunks.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    this.group.add(trunks, leaves);
  }

  _buildRocks() {
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1c2433, roughness: 0.95, metalness: 0.1, flatShading: true });
    const count = 40;
    const inst = new THREE.InstancedMesh(geo, mat, count);
    inst.castShadow = true;
    const dummy = new THREE.Object3D();
    let n = 0;
    let guard = 0;
    while (n < count && guard < 500) {
      guard++;
      const s = this.track.sampleAt(Math.random());
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 18 + Math.random() * 50;
      const x = s.p.x + s.l.x * side * dist;
      const z = s.p.z + s.l.z * side * dist;
      if (this.distToTrack(x, z) < CONFIG.railOffset + 2) continue;
      dummy.position.set(x, GROUND_Y + 0.3, z);
      dummy.rotation.set(Math.random(), Math.random() * Math.PI, Math.random() * 0.4);
      dummy.scale.set(1 + Math.random() * 3, 0.6 + Math.random() * 1.6, 1 + Math.random() * 3);
      dummy.updateMatrix();
      inst.setMatrixAt(n++, dummy.matrix);
    }
    inst.count = n;
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
  }

  _buildSigns() {
    // 트랙을 따라 세우는 대형 네온 사인 (성경 테마 문구)
    const signs = [
      { u: 0.12, side: 1, dist: 34, text: '빛의 도시', sub: 'CITY OF LIGHT', color: '#3ef2ff' },
      { u: 0.4, side: -1, dist: 32, text: '말씀', sub: 'THE WORD', color: '#ff3ea5' },
      { u: 0.62, side: 1, dist: 36, text: '3 LAPS', sub: '세 바퀴', color: '#b6ff5c' },
      { u: 0.85, side: -1, dist: 33, text: '진리의 길', sub: 'WAY OF TRUTH', color: '#8f7bff' },
    ];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x161d2c, metalness: 0.8, roughness: 0.4 });

    for (const s of signs) {
      const sample = this.track.sampleAt(s.u);
      const base = sample.p.clone().addScaledVector(sample.l, s.side * s.dist);
      const g = new THREE.Group();
      g.position.copy(base).setY(GROUND_Y);
      g.rotation.y = Math.atan2(sample.t.x, sample.t.z) + (s.side > 0 ? -Math.PI / 2.6 : Math.PI / 2.6);

      const tex = signTexture(s.text, s.sub, s.color);
      const board = new THREE.Mesh(
        new THREE.PlaneGeometry(18, 4.5),
        new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide })
      );
      board.position.y = 9.5;
      g.add(board);

      const frame = new THREE.Mesh(new THREE.BoxGeometry(18.6, 5.1, 0.35), poleMat);
      frame.position.set(0, 9.5, -0.25);
      g.add(frame);

      for (const sign of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 8, 8), poleMat);
        pole.position.set(sign * 6.5, 4, -0.3);
        g.add(pole);
      }
      this.group.add(g);
    }
  }
}
