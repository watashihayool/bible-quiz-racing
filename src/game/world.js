/**
 * game/world.js — 트랙 주변 환경(테마별)
 *
 * · meadow  : 상쾌한 아침 성경 동산(교회당·언덕 십자가·둥근 나무·양떼·풍차)
 * · desert  : 황금 모래언덕·붉은 바위 메사·선인장·야자수 오아시스·피라미드
 * · night   : 별빛 아래 소나무 숲·네온 불빛 도시 타워·가로등·달빛 바위
 *
 * 세 테마 모두 트랙 모양·길이·차선은 같고, 20인 성능 예산을 지키기 위해
 * 반복 오브젝트는 전부 InstancedMesh 로 만든다(테마당 추가 드로우콜 ~10).
 */
import * as THREE from 'three';
import { toonGradient, windowsTexture } from './textures.js';
import { getTheme } from './themes.js';

const GROUND_Y = -0.4;

function signTexture(text, sub = '', accent = '#38bdf8') {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#fffdf5';
  g.fillRect(0, 0, 1024, 256);
  g.strokeStyle = accent;
  g.lineWidth = 14;
  g.strokeRect(14, 14, 996, 228);

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#1e293b';
  g.font = '900 72px "Pretendard", "Malgun Gothic", sans-serif';
  g.fillText(text, 512, sub ? 98 : 128);
  if (sub) {
    g.font = '700 38px "Pretendard", "Malgun Gothic", sans-serif';
    g.fillStyle = '#475569';
    g.fillText(sub, 512, 186);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function auroraTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.32, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.68, 'rgba(255,255,255,0.5)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 20; i++) {
    const x = Math.random() * 128;
    g.globalAlpha = 0.12 + Math.random() * 0.3;
    g.fillRect(x, 0, 2 + Math.random() * 6, 256);
  }
  // 좌우 가장자리를 부드럽게 지운다(직사각형 경계가 보이지 않게)
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'destination-in';
  const hGrad = g.createLinearGradient(0, 0, 128, 0);
  hGrad.addColorStop(0, 'rgba(0,0,0,0)');
  hGrad.addColorStop(0.22, 'rgba(0,0,0,1)');
  hGrad.addColorStop(0.78, 'rgba(0,0,0,1)');
  hGrad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = hGrad;
  g.fillRect(0, 0, 128, 256);
  g.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class World {
  constructor(scene, track, theme = getTheme()) {
    this.scene = scene;
    this.track = track;
    this.theme = theme;
    this.group = new THREE.Group();
    this.group.name = 'world';
    this.group.themeId = theme.id;
    scene.add(this.group);
    this.grad = toonGradient();
    this._windmillBlades = [];

    this._samplePoints = [];
    for (let i = 0; i < track.N; i += 3) this._samplePoints.push(track.samples[i].p);

    this._buildGround();
    this._buildHills();

    const kind = theme.props || 'meadow';
    if (kind === 'desert') {
      this._buildDesertRocks();
      this._buildCacti();
      this._buildOasisAndPalms();
      this._buildPyramids();
    } else if (kind === 'night') {
      this._buildPines();
      this._buildCityTowers();
      this._buildNeonLamps();
      this._buildMoonRocks();
    } else {
      this._buildChurches();
      this._buildHillCrosses();
      this._buildTrees();
      this._buildSheep();
      this._buildWindmills();
    }
    this._buildSigns();
    this._buildLandmarks();
  }

  update(dt) {
    const blades = this._windmillBlades;
    if (blades?.length) {
      for (const blade of blades) blade.rotation.z += dt * 0.95;
    }
    // 열기구·오로라·등불은 매 프레임 부드럽게 흔든다
    this._animT = (this._animT || 0) + dt;
    const t = this._animT;
    for (const b of this._balloons || []) {
      b.group.position.y = b.baseY + Math.sin(t * 0.6 + b.phase) * 1.8;
      b.group.rotation.y += dt * 0.12;
    }
    for (const a of this._auroras || []) {
      a.mesh.material.opacity = a.base * (0.7 + Math.sin(t * 0.5 + a.phase) * 0.3);
      a.mesh.rotation.z = a.tilt + Math.sin(t * 0.25 + a.phase) * 0.05;
    }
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

  /** 트랙 옆 임의 지점 찾기 (거리·좌우 무작위) */
  _spotAlong(u, side, dist) {
    const s = this.track.sampleAt(u);
    return {
      x: s.p.x + s.l.x * side * dist,
      z: s.p.z + s.l.z * side * dist,
      s,
    };
  }

  _buildGround() {
    const geo = new THREE.PlaneGeometry(3400, 3400, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshToonMaterial({
      color: this.theme.ground,
      gradientMap: this.grad,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.position.y = GROUND_Y;
    ground.receiveShadow = true;
    this.group.add(ground);
  }

  _buildHills() {
    const hillGeo = new THREE.SphereGeometry(1, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const hillColors = this.theme.hills;

    const insts = hillColors.map((color) => {
      const mat = new THREE.MeshToonMaterial({ color, gradientMap: this.grad });
      const inst = new THREE.InstancedMesh(hillGeo, mat, 14);
      inst.frustumCulled = false;
      inst.receiveShadow = false;
      this.group.add(inst);
      return inst;
    });
    const counts = hillColors.map(() => 0);
    const dummy = new THREE.Object3D();

    let placed = 0;
    let guard = 0;
    while (placed < 26 && guard < 400) {
      guard++;
      const u = Math.random();
      const s = this.track.sampleAt(u);
      const side = Math.random() > 0.5 ? 1 : -1;
      const r = 24 + Math.random() * 34;
      const dist = 48 + r + Math.random() * 140;
      const x = s.p.x + s.l.x * side * dist;
      const z = s.p.z + s.l.z * side * dist;
      if (this.distToTrack(x, z) < r + 24) continue;

      const ci = placed % hillColors.length;
      const inst = insts[ci];
      if (counts[ci] >= 14) {
        placed++;
        continue;
      }
      dummy.position.set(x, GROUND_Y - 1, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(r, 8 + Math.random() * 16, r * (0.8 + Math.random() * 0.4));
      dummy.updateMatrix();
      inst.setMatrixAt(counts[ci]++, dummy.matrix);
      placed++;
    }
    insts.forEach((inst, i) => {
      inst.count = counts[i];
      inst.instanceMatrix.needsUpdate = true;
    });
  }

  // ── 공통: 말씀/응원 표지판 ───────────────────────────────────
  _buildSigns() {
    const signs = this.theme.signs || [];
    const postMat = new THREE.MeshToonMaterial({ color: this.theme.rails?.base ?? 0xffffff, gradientMap: this.grad });

    for (const item of signs) {
      const s = this.track.sampleAt(item.u);
      const group = new THREE.Group();
      const pos = s.p.clone().addScaledVector(s.l, item.side * 16.5);
      group.position.set(pos.x, pos.y, pos.z);
      group.lookAt(s.p.x, s.p.y, s.p.z);

      const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 7.2, 8), postMat);
      postL.position.set(-4.6, 3.6, 0);
      const postR = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 7.2, 8), postMat);
      postR.position.set(4.6, 3.6, 0);

      const board = new THREE.Mesh(new THREE.BoxGeometry(11.6, 3.1, 0.45), postMat);
      board.position.set(0, 6.2, 0);

      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(11.2, 2.8),
        new THREE.MeshBasicMaterial({ map: signTexture(item.text, item.sub, item.accent) })
      );
      face.position.set(0, 6.2, 0.24);

      group.add(postL, postR, board, face);
      this.group.add(group);
    }
  }

  // ══════════════════════════════════════════════════════════
  // meadow — 아침 은혜 동산
  // ══════════════════════════════════════════════════════════

  /** 아기자기한 동네 교회당(하얀 벽 + 파스텔 지붕 + 종탑 + 금색 십자가) */
  _buildChurches() {
    const wallMat = new THREE.MeshToonMaterial({ color: 0xfffdf8, gradientMap: this.grad });
    const goldMat = new THREE.MeshToonMaterial({ color: 0xffd54f, gradientMap: this.grad });
    const windowMat = new THREE.MeshToonMaterial({ color: 0x7dd3fc, gradientMap: this.grad });
    const doorMat = new THREE.MeshToonMaterial({ color: 0xa16207, gradientMap: this.grad });
    const roofColors = [0xf87171, 0x38bdf8, 0xfbbf24, 0xf472b6];

    const spots = [0.06, 0.18, 0.31, 0.46, 0.58, 0.72, 0.85, 0.94];
    spots.forEach((u, idx) => {
      const s = this.track.sampleAt(u);
      const side = idx % 2 === 0 ? 1 : -1;
      const dist = 34 + (idx % 3) * 14;
      const x = s.p.x + s.l.x * side * dist;
      const z = s.p.z + s.l.z * side * dist;
      if (this.distToTrack(x, z) < 26) return;

      const church = new THREE.Group();
      const roofMat = new THREE.MeshToonMaterial({
        color: roofColors[idx % roofColors.length],
        gradientMap: this.grad,
      });

      const body = new THREE.Mesh(new THREE.BoxGeometry(11, 7.5, 14), wallMat);
      body.position.y = 3.75;
      body.castShadow = true;
      body.receiveShadow = true;
      church.add(body);

      const roof = new THREE.Mesh(new THREE.ConeGeometry(9.6, 5.2, 4), roofMat);
      roof.position.y = 10.0;
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      church.add(roof);

      const tower = new THREE.Mesh(new THREE.BoxGeometry(4.2, 12.5, 4.2), wallMat);
      tower.position.set(0, 6.25, 6.2);
      tower.castShadow = true;
      church.add(tower);

      const spire = new THREE.Mesh(new THREE.ConeGeometry(3.5, 4.8, 4), roofMat);
      spire.position.set(0, 14.9, 6.2);
      spire.rotation.y = Math.PI / 4;
      church.add(spire);

      const cv = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.8, 0.42), goldMat);
      cv.position.set(0, 18.4, 6.2);
      const ch = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.42, 0.42), goldMat);
      ch.position.set(0, 18.9, 6.2);
      church.add(cv, ch);

      const door = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.6, 0.3), doorMat);
      door.position.set(0, 1.8, 8.35);
      church.add(door);

      const win = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.3, 16), windowMat);
      win.rotation.x = Math.PI / 2;
      win.position.set(0, 8.2, 8.35);
      church.add(win);

      church.position.set(x, GROUND_Y, z);
      church.lookAt(s.p.x, GROUND_Y, s.p.z);
      this.group.add(church);
    });
  }

  /** 언덕 위 상징적인 세 개의 십자가 랜드마크 */
  _buildHillCrosses() {
    const hillMat = new THREE.MeshToonMaterial({ color: 0x65c954, gradientMap: this.grad });
    const crossMat = new THREE.MeshToonMaterial({ color: 0xfff8dc, gradientMap: this.grad });
    const goldMat = new THREE.MeshToonMaterial({ color: 0xffd54f, gradientMap: this.grad });

    const s = this.track.sampleAt(0.42);
    const x = s.p.x - s.l.x * 78;
    const z = s.p.z - s.l.z * 78;
    if (this.distToTrack(x, z) < 42) return;

    const landmark = new THREE.Group();
    landmark.position.set(x, GROUND_Y, z);

    const hill = new THREE.Mesh(
      new THREE.SphereGeometry(32, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.5),
      hillMat
    );
    hill.scale.set(1.2, 0.75, 1.2);
    landmark.add(hill);

    const specs = [
      { ox: 0, h: 16, w: 7.5, mat: goldMat, y: 22 },
      { ox: -9, h: 12, w: 5.5, mat: crossMat, y: 20 },
      { ox: 9, h: 12, w: 5.5, mat: crossMat, y: 20 },
    ];
    for (const sp of specs) {
      const v = new THREE.Mesh(new THREE.BoxGeometry(1.1, sp.h, 1.1), sp.mat);
      v.position.set(sp.ox, sp.y + sp.h / 2, 0);
      const h = new THREE.Mesh(new THREE.BoxGeometry(sp.w, 1.1, 1.1), sp.mat);
      h.position.set(sp.ox, sp.y + sp.h * 0.72, 0);
      landmark.add(v, h);
    }

    landmark.lookAt(s.p.x, GROUND_Y, s.p.z);
    this.group.add(landmark);
  }

  /** 몽글몽글한 귀여운 툰 나무 & 꽃 — InstancedMesh 로 draw call 수백 개 → 9개 */
  _buildTrees() {
    const trunkGeo = new THREE.CylinderGeometry(0.42, 0.62, 3.2, 7);
    const trunkMat = new THREE.MeshToonMaterial({ color: 0x9c6644, gradientMap: this.grad });
    const leafGeo = new THREE.SphereGeometry(1, 10, 8);
    const leafPalette = this.theme.treePalette;

    const MAX_TREES = 130;
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, MAX_TREES);
    trunkInst.frustumCulled = false;
    this.group.add(trunkInst);

    const leafInsts = leafPalette.map((c) => {
      const mat = new THREE.MeshToonMaterial({ color: c, gradientMap: this.grad });
      const inst = new THREE.InstancedMesh(leafGeo, mat, MAX_TREES);
      inst.frustumCulled = false;
      this.group.add(inst);
      return inst;
    });
    const leafCounts = leafPalette.map(() => 0);

    const flowerGeo = new THREE.SphereGeometry(0.45, 7, 5);
    const flowerColors = [0xfef08a, 0xf9a8d4, 0xffffff, 0x93c5fd];
    const flowerInsts = flowerColors.map((c) => {
      const mat = new THREE.MeshToonMaterial({ color: c, gradientMap: this.grad });
      const inst = new THREE.InstancedMesh(flowerGeo, mat, 66);
      inst.frustumCulled = false;
      this.group.add(inst);
      return inst;
    });
    const flowerCounts = flowerColors.map(() => 0);

    const dummy = new THREE.Object3D();
    const leafOffsets = [
      { x: 0, y: 4.2, z: 0, sx: 2.3, sy: 2.0, sz: 2.3 },
      { x: 1.1, y: 3.6, z: 0.6, sx: 1.6, sy: 1.5, sz: 1.6 },
      { x: -1.1, y: 3.7, z: -0.5, sx: 1.5, sy: 1.4, sz: 1.5 },
    ];

    let placed = 0;
    let guard = 0;
    while (placed < MAX_TREES && guard < 1800) {
      guard++;
      const u = Math.random();
      const s = this.track.sampleAt(u);
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 21 + Math.random() * 145;
      const x = s.p.x + s.l.x * side * dist + (Math.random() - 0.5) * 20;
      const z = s.p.z + s.l.z * side * dist + (Math.random() - 0.5) * 20;
      if (this.distToTrack(x, z) < 19) continue;

      const sc = 0.85 + Math.random() * 0.9;
      const rotY = Math.random() * Math.PI * 2;

      dummy.position.set(x, GROUND_Y, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(placed, dummy.matrix);

      const li = placed % leafPalette.length;
      const leafInst = leafInsts[li];
      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);
      for (const off of leafOffsets) {
        if (leafCounts[li] >= MAX_TREES) break;
        dummy.position.set(
          x + (off.x * cos + off.z * sin) * sc,
          GROUND_Y + off.y * sc,
          z + (-off.x * sin + off.z * cos) * sc
        );
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(off.sx * sc, off.sy * sc, off.sz * sc);
        dummy.updateMatrix();
        leafInst.setMatrixAt(leafCounts[li]++, dummy.matrix);
      }

      if (placed % 2 === 0) {
        const fi = placed % flowerColors.length;
        if (flowerCounts[fi] < 66) {
          dummy.position.set(x + (Math.random() - 0.5) * 4, GROUND_Y + 0.3, z + (Math.random() - 0.5) * 4);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          flowerInsts[fi].setMatrixAt(flowerCounts[fi]++, dummy.matrix);
        }
      }
      placed++;
    }

    trunkInst.count = placed;
    trunkInst.instanceMatrix.needsUpdate = true;
    leafInsts.forEach((inst, i) => {
      inst.count = leafCounts[i];
      inst.instanceMatrix.needsUpdate = true;
    });
    flowerInsts.forEach((inst, i) => {
      inst.count = flowerCounts[i];
      inst.instanceMatrix.needsUpdate = true;
    });
  }

  /** 초원 위 귀여운 양떼(선한 목자 느낌) — InstancedMesh 2개 */
  _buildSheep() {
    const woolMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: this.grad });
    const faceMat = new THREE.MeshToonMaterial({ color: 0x334155, gradientMap: this.grad });
    const puffGeo = new THREE.SphereGeometry(0.9, 8, 6);
    const headGeo = new THREE.SphereGeometry(0.5, 8, 6);
    const MAX_SHEEP = 24;
    const bodyInst = new THREE.InstancedMesh(puffGeo, woolMat, MAX_SHEEP);
    const headInst = new THREE.InstancedMesh(headGeo, faceMat, MAX_SHEEP);
    bodyInst.frustumCulled = false;
    headInst.frustumCulled = false;
    this.group.add(bodyInst, headInst);
    const dummy = new THREE.Object3D();
    let n = 0;

    const flockSpots = [0.12, 0.27, 0.52, 0.64, 0.81];
    flockSpots.forEach((u, idx) => {
      const s = this.track.sampleAt(u);
      const side = idx % 2 === 0 ? -1 : 1;
      const bx = s.p.x + s.l.x * side * 24;
      const bz = s.p.z + s.l.z * side * 24;

      for (let k = 0; k < 4; k++) {
        if (n >= MAX_SHEEP) return;
        const sx = bx + (Math.random() - 0.5) * 10;
        const sz = bz + (Math.random() - 0.5) * 10;
        if (this.distToTrack(sx, sz) < 18) continue;

        const rotY = Math.random() * Math.PI * 2;
        const cos = Math.cos(rotY);
        const sin = Math.sin(rotY);

        dummy.position.set(sx, GROUND_Y + 1.0, sz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(1.2, 0.95, 1.4);
        dummy.updateMatrix();
        bodyInst.setMatrixAt(n, dummy.matrix);

        dummy.position.set(sx + sin * 1.05, GROUND_Y + 1.25, sz + cos * 1.05);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        headInst.setMatrixAt(n, dummy.matrix);
        n++;
      }
    });

    bodyInst.count = n;
    headInst.count = n;
    bodyInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
  }

  /** 카트라이더 마을 느낌의 귀여운 회전 풍차 */
  _buildWindmills() {
    const bodyMat = new THREE.MeshToonMaterial({ color: 0xfff8eb, gradientMap: this.grad });
    const roofColors = [0xf87171, 0x38bdf8, 0xfbbf24];
    const spots = [
      { u: 0.22, side: 1, dist: 38 },
      { u: 0.56, side: -1, dist: 42 },
      { u: 0.78, side: 1, dist: 36 },
    ];
    spots.forEach((sp, i) => {
      const s = this.track.sampleAt(sp.u);
      const x = s.p.x + s.l.x * sp.side * sp.dist;
      const z = s.p.z + s.l.z * sp.side * sp.dist;
      if (this.distToTrack(x, z) < 24) return;

      const mill = new THREE.Group();
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 4.0, 14, 14), bodyMat);
      tower.position.y = 7;
      tower.castShadow = true;
      mill.add(tower);

      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(3.4, 4.2, 14),
        new THREE.MeshToonMaterial({ color: roofColors[i % roofColors.length], gradientMap: this.grad })
      );
      roof.position.y = 16;
      mill.add(roof);

      const hub = new THREE.Group();
      hub.position.set(0, 12.2, 3.1);
      const bladeMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: this.grad });
      for (let k = 0; k < 4; k++) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 7.2, 0.25), bladeMat);
        arm.position.set(Math.cos((k * Math.PI) / 2) * 3.6, Math.sin((k * Math.PI) / 2) * 3.6, 0);
        arm.rotation.z = (k * Math.PI) / 2 + Math.PI / 2;
        hub.add(arm);
      }
      mill.add(hub);
      this._windmillBlades.push(hub);

      mill.position.set(x, GROUND_Y, z);
      mill.lookAt(s.p.x, GROUND_Y, s.p.z);
      this.group.add(mill);
    });
  }

  // ══════════════════════════════════════════════════════════
  // desert — 황금 사막 오아시스
  // ══════════════════════════════════════════════════════════

  /** 붉은 사암 바위 메사 — 3색 InstancedMesh */
  _buildDesertRocks() {
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const colors = [0xc2764a, 0xa85f38, 0xd79a63];
    const insts = colors.map((color) => {
      const mat = new THREE.MeshToonMaterial({ color, gradientMap: this.grad });
      const inst = new THREE.InstancedMesh(geo, mat, 34);
      inst.frustumCulled = false;
      inst.castShadow = true;
      inst.receiveShadow = true;
      this.group.add(inst);
      return inst;
    });
    const counts = [0, 0, 0];
    const dummy = new THREE.Object3D();
    let placed = 0;
    let guard = 0;
    while (placed < 90 && guard < 900) {
      guard++;
      const u = Math.random();
      const s = this.track.sampleAt(u);
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 32 + Math.random() * 150;
      const x = s.p.x + s.l.x * side * dist + (Math.random() - 0.5) * 24;
      const z = s.p.z + s.l.z * side * dist + (Math.random() - 0.5) * 24;
      if (this.distToTrack(x, z) < 26) continue;
      const ci = placed % colors.length;
      if (counts[ci] >= 34) {
        placed++;
        continue;
      }
      const sc = 2.2 + Math.random() * 7.5;
      dummy.position.set(x, GROUND_Y + sc * 0.35, z);
      dummy.rotation.set(Math.random() * 0.5, Math.random() * Math.PI * 2, Math.random() * 0.4);
      dummy.scale.set(sc, sc * (0.7 + Math.random() * 0.9), sc * (0.8 + Math.random() * 0.5));
      dummy.updateMatrix();
      insts[ci].setMatrixAt(counts[ci]++, dummy.matrix);
      placed++;
    }
    insts.forEach((inst, i) => {
      inst.count = counts[i];
      inst.instanceMatrix.needsUpdate = true;
    });
  }

  /** 선인장(기둥 + 팔 2개) — 2 InstancedMesh */
  _buildCacti() {
    const trunkGeo = new THREE.CylinderGeometry(0.55, 0.75, 5.4, 8);
    const armGeo = new THREE.CylinderGeometry(0.34, 0.4, 2.2, 7);
    const mat = new THREE.MeshToonMaterial({ color: 0x2f855a, gradientMap: this.grad });
    const MAX = 70;
    const trunkInst = new THREE.InstancedMesh(trunkGeo, mat, MAX);
    const armInst = new THREE.InstancedMesh(armGeo, mat, MAX * 2);
    trunkInst.frustumCulled = false;
    armInst.frustumCulled = false;
    this.group.add(trunkInst, armInst);
    const dummy = new THREE.Object3D();
    let n = 0;
    let arms = 0;
    let guard = 0;
    while (n < MAX && guard < 800) {
      guard++;
      const s = this.track.sampleAt(Math.random());
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 22 + Math.random() * 90;
      const x = s.p.x + s.l.x * side * dist + (Math.random() - 0.5) * 12;
      const z = s.p.z + s.l.z * side * dist + (Math.random() - 0.5) * 12;
      if (this.distToTrack(x, z) < 20) continue;
      const sc = 0.7 + Math.random() * 0.8;
      const rotY = Math.random() * Math.PI * 2;
      dummy.position.set(x, GROUND_Y + 2.7 * sc, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(n++, dummy.matrix);

      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);
      for (const dir of [-1, 1]) {
        if (arms >= MAX * 2) break;
        dummy.position.set(x + cos * 0.75 * sc * dir, GROUND_Y + (2.2 + Math.random() * 1.1) * sc, z - sin * 0.75 * sc * dir);
        dummy.rotation.set(0.35 * dir, rotY, dir * 1.15);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        armInst.setMatrixAt(arms++, dummy.matrix);
      }
    }
    trunkInst.count = n;
    armInst.count = arms;
    trunkInst.instanceMatrix.needsUpdate = true;
    armInst.instanceMatrix.needsUpdate = true;
  }

  /** 오아시스 못 + 야자수(기둥/잎 2 InstancedMesh) */
  _buildOasisAndPalms() {
    const trunkGeo = new THREE.CylinderGeometry(0.38, 0.62, 7.4, 7);
    const trunkMat = new THREE.MeshToonMaterial({ color: 0x8b5a2b, gradientMap: this.grad });
    const frondGeo = new THREE.ConeGeometry(0.9, 4.6, 5, 1, true);
    const frondMat = new THREE.MeshToonMaterial({
      color: this.theme.treePalette?.[0] ?? 0x2f9e44,
      gradientMap: this.grad,
      side: THREE.DoubleSide,
    });
    const MAX_PALMS = 54;
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, MAX_PALMS);
    const frondInst = new THREE.InstancedMesh(frondGeo, frondMat, MAX_PALMS * 4);
    trunkInst.frustumCulled = false;
    frondInst.frustumCulled = false;
    trunkInst.castShadow = true;
    this.group.add(trunkInst, frondInst);

    const dummy = new THREE.Object3D();
    let n = 0;
    let fronds = 0;

    const pools = [
      { u: 0.17, side: -1, dist: 62, r: 15 },
      { u: 0.49, side: 1, dist: 70, r: 17 },
      { u: 0.81, side: -1, dist: 58, r: 13 },
    ];
    const waterMat = new THREE.MeshToonMaterial({ color: 0x38bdf8, gradientMap: this.grad });
    const sandMat = new THREE.MeshToonMaterial({ color: 0xf2dfae, side: THREE.DoubleSide, gradientMap: this.grad });
    const shoreGeo = new THREE.RingGeometry(1, 1.16, 32);
    shoreGeo.rotateX(-Math.PI / 2);
    const waterGeo = new THREE.CircleGeometry(1, 32);
    waterGeo.rotateX(-Math.PI / 2);

    for (const pool of pools) {
      const s = this.track.sampleAt(pool.u);
      const cx = s.p.x + s.l.x * pool.side * pool.dist;
      const cz = s.p.z + s.l.z * pool.side * pool.dist;
      if (this.distToTrack(cx, cz) < pool.r + 18) continue;

      const water = new THREE.Mesh(waterGeo, waterMat);
      water.position.set(cx, GROUND_Y + 0.08, cz);
      water.scale.setScalar(pool.r);
      this.group.add(water);

      const shore = new THREE.Mesh(shoreGeo, sandMat);
      shore.position.set(cx, GROUND_Y + 0.05, cz);
      shore.scale.setScalar(pool.r);
      this.group.add(shore);

      for (let k = 0; k < 9 && n < MAX_PALMS; k++) {
        const a = (k / 9) * Math.PI * 2 + Math.random() * 0.4;
        const rad = pool.r * (1.1 + Math.random() * 0.5);
        const x = cx + Math.cos(a) * rad;
        const z = cz + Math.sin(a) * rad;
        if (this.distToTrack(x, z) < 20) continue;
        const sc = 0.9 + Math.random() * 0.5;
        const lean = (Math.random() - 0.5) * 0.28;
        const rotY = Math.random() * Math.PI * 2;

        dummy.position.set(x, GROUND_Y + 3.7 * sc, z);
        dummy.rotation.set(lean, rotY, lean * 1.4);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(n++, dummy.matrix);

        for (let f = 0; f < 4 && fronds < MAX_PALMS * 4; f++) {
          const yaw = rotY + (f / 4) * Math.PI * 2;
          dummy.position.set(x, GROUND_Y + 7.4 * sc, z);
          dummy.rotation.set(Math.PI * 0.62, yaw, 0);
          dummy.scale.set(sc, sc * 1.1, sc);
          dummy.updateMatrix();
          frondInst.setMatrixAt(fronds++, dummy.matrix);
        }
      }
    }
    trunkInst.count = n;
    frondInst.count = fronds;
    trunkInst.instanceMatrix.needsUpdate = true;
    frondInst.instanceMatrix.needsUpdate = true;
  }

  /** 지평선 너머 거대한 피라미드 두 기 — 원경 깊이감 */
  _buildPyramids() {
    const sandMat = new THREE.MeshToonMaterial({ color: 0xd9b26d, gradientMap: this.grad });
    const capMat = new THREE.MeshToonMaterial({ color: 0xffd76a, gradientMap: this.grad });
    const spots = [
      { u: 0.3, side: 1, dist: 330, size: 120 },
      { u: 0.34, side: 1, dist: 430, size: 170 },
    ];
    for (const sp of spots) {
      const s = this.track.sampleAt(sp.u);
      const x = s.p.x + s.l.x * sp.side * sp.dist;
      const z = s.p.z + s.l.z * sp.side * sp.dist;
      const height = sp.size * 0.72;
      const pyramid = new THREE.Mesh(new THREE.ConeGeometry(sp.size, height, 4), sandMat);
      pyramid.position.set(x, GROUND_Y + height / 2 - 2, z);
      pyramid.rotation.y = Math.PI / 4;
      this.group.add(pyramid);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(sp.size * 0.14, height * 0.14, 4), capMat);
      cap.position.set(x, GROUND_Y + height - height * 0.07 - 2, z);
      cap.rotation.y = Math.PI / 4;
      this.group.add(cap);
    }
  }

  // ══════════════════════════════════════════════════════════
  // night — 별빛 밤하늘
  // ══════════════════════════════════════════════════════════

  /** 소나무 숲 — 기둥 + 3단 잎(4 InstancedMesh) */
  _buildPines() {
    const trunkGeo = new THREE.CylinderGeometry(0.36, 0.55, 3.4, 7);
    const trunkMat = new THREE.MeshToonMaterial({ color: 0x4a3423, gradientMap: this.grad });
    const coneGeo = new THREE.ConeGeometry(1, 3.4, 8);
    const palette = this.theme.treePalette;
    const MAX = 120;

    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, MAX);
    trunkInst.frustumCulled = false;
    this.group.add(trunkInst);

    const leafInsts = palette.map((color) => {
      const mat = new THREE.MeshToonMaterial({ color, gradientMap: this.grad });
      const inst = new THREE.InstancedMesh(coneGeo, mat, MAX * 3);
      inst.frustumCulled = false;
      this.group.add(inst);
      return inst;
    });
    const counts = palette.map(() => 0);

    const dummy = new THREE.Object3D();
    let n = 0;
    let guard = 0;
    while (n < MAX && guard < 1600) {
      guard++;
      const s = this.track.sampleAt(Math.random());
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 24 + Math.random() * 150;
      const x = s.p.x + s.l.x * side * dist + (Math.random() - 0.5) * 22;
      const z = s.p.z + s.l.z * side * dist + (Math.random() - 0.5) * 22;
      if (this.distToTrack(x, z) < 21) continue;
      const sc = 0.9 + Math.random() * 1.1;
      const rotY = Math.random() * Math.PI * 2;

      dummy.position.set(x, GROUND_Y + 1.7 * sc, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(n, dummy.matrix);

      const li = n % palette.length;
      for (let l = 0; l < 3; l++) {
        if (counts[li] >= MAX * 3) break;
        const w = (2.9 - l * 0.7) * sc;
        const h = (3.0 - l * 0.35) * sc;
        dummy.position.set(x, GROUND_Y + (3.1 + l * 2.05) * sc, z);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(w, h / 3.4, w);
        dummy.updateMatrix();
        leafInsts[li].setMatrixAt(counts[li]++, dummy.matrix);
      }
      n++;
    }
    trunkInst.count = n;
    trunkInst.instanceMatrix.needsUpdate = true;
    leafInsts.forEach((inst, i) => {
      inst.count = counts[i];
      inst.instanceMatrix.needsUpdate = true;
    });
  }

  /** 네온 창문이 빛나는 도시 타워 — InstancedMesh 2종(몸체/창문) */
  _buildCityTowers() {
    const bodyGeo = new THREE.BoxGeometry(1, 1, 1);
    const bodyMat = new THREE.MeshToonMaterial({ color: 0x22304d, gradientMap: this.grad });
    const winMat = new THREE.MeshBasicMaterial({ map: windowsTexture(), toneMapped: false, side: THREE.DoubleSide });
    const MAX = 46;
    const bodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, MAX);
    const winInst = new THREE.InstancedMesh(bodyGeo, winMat, MAX);
    bodyInst.frustumCulled = false;
    winInst.frustumCulled = false;
    bodyInst.castShadow = true;
    this.group.add(bodyInst, winInst);

    const dummy = new THREE.Object3D();
    let n = 0;
    let guard = 0;
    while (n < MAX && guard < 700) {
      guard++;
      const s = this.track.sampleAt(Math.random());
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 48 + Math.random() * 190;
      const x = s.p.x + s.l.x * side * dist + (Math.random() - 0.5) * 30;
      const z = s.p.z + s.l.z * side * dist + (Math.random() - 0.5) * 30;
      if (this.distToTrack(x, z) < 40) continue;
      const w = 10 + Math.random() * 14;
      const d = 10 + Math.random() * 14;
      const h = 22 + Math.random() * 58;
      const rotY = Math.random() * Math.PI * 2;

      dummy.position.set(x, GROUND_Y + h / 2, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      bodyInst.setMatrixAt(n, dummy.matrix);

      // 창문 면은 몸체보다 살짝 크게 덮어 빛나는 격자로 보이게
      dummy.scale.set(w * 1.008, h * 0.995, d * 1.008);
      dummy.updateMatrix();
      winInst.setMatrixAt(n, dummy.matrix);
      n++;
    }
    bodyInst.count = n;
    winInst.count = n;
    bodyInst.instanceMatrix.needsUpdate = true;
    winInst.instanceMatrix.needsUpdate = true;
  }

  /** 트랙을 따라 늘어선 네온 가로등 — 기둥/빛 막대 2 InstancedMesh */
  _buildNeonLamps() {
    const postGeo = new THREE.CylinderGeometry(0.16, 0.2, 6.4, 6);
    const postMat = new THREE.MeshToonMaterial({ color: 0x94a3b8, gradientMap: this.grad });
    const barGeo = new THREE.BoxGeometry(2.6, 0.28, 0.34);
    const colors = [0x22d3ee, 0xa78bfa, 0xf472b6];
    const MAX = 64;
    const postInst = new THREE.InstancedMesh(postGeo, postMat, MAX);
    postInst.frustumCulled = false;
    this.group.add(postInst);
    const barInsts = colors.map((c) => {
      const mat = new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
      const inst = new THREE.InstancedMesh(barGeo, mat, Math.ceil(MAX / 3) + 2);
      inst.frustumCulled = false;
      this.group.add(inst);
      return inst;
    });
    const counts = colors.map(() => 0);
    const dummy = new THREE.Object3D();
    let n = 0;
    const spacing = 1 / MAX;
    for (let i = 0; i < MAX; i++) {
      const u = i * spacing + spacing * 0.4;
      const side = i % 2 === 0 ? 1 : -1;
      const s = this.track.sampleAt(u);
      const x = s.p.x + s.l.x * side * 14.2;
      const z = s.p.z + s.l.z * side * 14.2;
      const yaw = Math.atan2(s.t.x, s.t.z);

      dummy.position.set(x, GROUND_Y + 3.2, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      postInst.setMatrixAt(n++, dummy.matrix);

      const ci = i % colors.length;
      dummy.position.set(x - s.l.x * side * 1.1, GROUND_Y + 6.5, z - s.l.z * side * 1.1);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      barInsts[ci].setMatrixAt(counts[ci]++, dummy.matrix);
    }
    postInst.count = n;
    postInst.instanceMatrix.needsUpdate = true;
    barInsts.forEach((inst, i) => {
      inst.count = counts[i];
      inst.instanceMatrix.needsUpdate = true;
    });
  }

  /** 달빛에 비친 바위 — 2색 InstancedMesh */
  _buildMoonRocks() {
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const colors = [0x33465f, 0x27374d];
    const insts = colors.map((color) => {
      const mat = new THREE.MeshToonMaterial({ color, gradientMap: this.grad });
      const inst = new THREE.InstancedMesh(geo, mat, 30);
      inst.frustumCulled = false;
      this.group.add(inst);
      return inst;
    });
    const counts = [0, 0];
    const dummy = new THREE.Object3D();
    let placed = 0;
    let guard = 0;
    while (placed < 56 && guard < 600) {
      guard++;
      const s = this.track.sampleAt(Math.random());
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 26 + Math.random() * 110;
      const x = s.p.x + s.l.x * side * dist + (Math.random() - 0.5) * 18;
      const z = s.p.z + s.l.z * side * dist + (Math.random() - 0.5) * 18;
      if (this.distToTrack(x, z) < 22) continue;
      const ci = placed % colors.length;
      if (counts[ci] >= 30) {
        placed++;
        continue;
      }
      const sc = 1.4 + Math.random() * 4.2;
      dummy.position.set(x, GROUND_Y + sc * 0.3, z);
      dummy.rotation.set(Math.random() * 0.4, Math.random() * Math.PI * 2, Math.random() * 0.3);
      dummy.scale.set(sc, sc * (0.6 + Math.random() * 0.7), sc);
      dummy.updateMatrix();
      insts[ci].setMatrixAt(counts[ci]++, dummy.matrix);
      placed++;
    }
    insts.forEach((inst, i) => {
      inst.count = counts[i];
      inst.instanceMatrix.needsUpdate = true;
    });
  }

  // ══════════════════════════════════════════════════════════
  // 랜드마크 — 구름 고개(트랙에서 가장 높은 곳)를 가로지르는 대문
  // ══════════════════════════════════════════════════════════
  _buildLandmarks() {
    const kind = this.theme.landmark?.kind || 'wall-gate';
    const u = this.track.crestU ?? 0.2;
    if (kind === 'stone-arch') this._buildStoneArch(u);
    else if (kind === 'aurora-gate') this._buildAuroraGate(u);
    else this._buildWallGate(u);
    this._buildCrestClouds(u);
  }

  /** 구름 고개 — 가장 높은 곳 옆으로 낮게 깔린 구름 (지나가면 구름 속을 달리는 느낌) */
  _buildCrestClouds(u) {
    const puffs = 26;
    const geo = new THREE.SphereGeometry(1, 10, 8);
    const mat = new THREE.MeshToonMaterial({
      color: this.theme.cloud?.color ?? 0xffffff,
      gradientMap: this.grad,
      transparent: true,
      opacity: 0.86,
      fog: true,
    });
    const inst = new THREE.InstancedMesh(geo, mat, puffs);
    inst.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const crestY = this.track.crestHeight ?? 20;
    let n = 0;
    for (let i = 0; i < puffs; i++) {
      const ss = this.track.sampleAt((u + (Math.random() - 0.5) * 0.05 + 1) % 1);
      const side = i % 2 === 0 ? 1 : -1;
      const lat = side * (26 + Math.random() * 62);
      const y = crestY + 0.5 + Math.random() * 11;
      const r = 3.6 + Math.random() * 6.4;
      dummy.position.set(ss.p.x + ss.l.x * lat, y, ss.p.z + ss.l.z * lat);
      dummy.rotation.set(0, Math.random() * Math.PI, 0);
      dummy.scale.set(r * 1.5, r * 0.62, r);
      dummy.updateMatrix();
      inst.setMatrixAt(n++, dummy.matrix);
    }
    inst.count = n;
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
  }

  /** 트랙을 따라 이어지는 성벽 조각 (InstancedMesh 1개) */
  _buildWallRun(u, lateral, { height = 7, thickness = 2.2, color = 0xeef1f6, span = 0.016, segments = 9, mat }) {
    const wallMat = mat || new THREE.MeshToonMaterial({ color, gradientMap: this.grad });
    const geo = new THREE.BoxGeometry(thickness, 1, 4.2);
    const inst = new THREE.InstancedMesh(geo, wallMat, segments * 2);
    inst.frustumCulled = false;
    inst.castShadow = true;
    const dummy = new THREE.Object3D();
    let n = 0;
    for (const dir of [-1, 1]) {
      for (let k = 1; k <= segments; k++) {
        const uu = u + dir * (span * (k / segments));
        const s = this.track.sampleAt(uu);
        const lat = lateral * dir; // 양쪽에 대칭으로
        dummy.position.set(s.p.x + s.l.x * lat, s.p.y + height / 2, s.p.z + s.l.z * lat);
        dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
        dummy.scale.set(1, height, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(n++, dummy.matrix);
      }
    }
    inst.count = n;
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
    return inst;
  }

  /** 아침 은혜 동산 — 하얀 성벽 관문 + 작은 종탑 + 열기구 */
  _buildWallGate(u) {
    const s = this.track.sampleAt(u);
    const g = new THREE.Group();
    g.position.copy(s.p);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
    this.group.add(g);

    const stone = new THREE.MeshToonMaterial({ color: 0xf7f8fb, gradientMap: this.grad });
    const accentMat = new THREE.MeshToonMaterial({ color: this.theme.landmark?.accent ?? 0xffd54f, gradientMap: this.grad });
    const gold = new THREE.MeshToonMaterial({ color: 0xffd54f, gradientMap: this.grad });
    const winMat = new THREE.MeshBasicMaterial({ color: 0xbfe6ff, toneMapped: false });
    const R = 19.5;
    const towerH = 16;

    for (const sign of [1, -1]) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(8.4, towerH, 8.4), stone);
      tower.position.set(sign * R, towerH / 2, 0);
      tower.castShadow = true;
      g.add(tower);

      const roof = new THREE.Mesh(new THREE.ConeGeometry(6.8, 5.2, 4), accentMat);
      roof.position.set(sign * R, towerH + 2.6, 0);
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      g.add(roof);

      const cv = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.6, 0.4), gold);
      cv.position.set(sign * R, towerH + 6.6, 0);
      const ch = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.4, 0.4), gold);
      ch.position.set(sign * R, towerH + 7.1, 0);
      g.add(cv, ch);

      const win = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 0.3, 16), winMat);
      win.rotation.x = Math.PI / 2;
      win.position.set(sign * R, towerH * 0.6, 4.25);
      g.add(win);
    }

    const arch = new THREE.Mesh(new THREE.TorusGeometry(R, 1.6, 10, 46, Math.PI), stone);
    arch.position.y = 0.1;
    arch.castShadow = true;
    g.add(arch);

    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(17, 3.8),
      new THREE.MeshBasicMaterial({ map: signTexture('☁️ 구름 고개 성문', 'CLOUD PASS GATE', '#38bdf8'), side: THREE.DoubleSide })
    );
    banner.position.set(0, R * 0.72, -0.3);
    banner.rotation.y = Math.PI;
    g.add(banner);

    // 성벽이 이어지는 느낌 — 탑 옆 짧은 벽 조각만
    for (const sign of [1, -1]) {
      for (const dz of [-1, 1]) {
        const stub = new THREE.Mesh(new THREE.BoxGeometry(2.6, 7.5, 6.4), stone);
        stub.position.set(sign * (R + 4.4), 3.75, dz * 6.2);
        stub.castShadow = true;
        g.add(stub);
      }
    }
    this._buildHotAirBalloons(u);
  }

  /** 황금 사막 — 거대한 사암 아치 + 부서진 고대 기둥 */
  _buildStoneArch(u) {
    const s = this.track.sampleAt(u);
    const g = new THREE.Group();
    g.position.copy(s.p);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
    this.group.add(g);

    const rockMat = new THREE.MeshToonMaterial({ color: 0xc2764a, gradientMap: this.grad });
    const rockDark = new THREE.MeshToonMaterial({ color: 0xa85f38, gradientMap: this.grad });
    const R = 20;
    const arch = new THREE.Mesh(new THREE.TorusGeometry(R, 3.2, 9, 30, Math.PI), rockMat);
    arch.position.y = 0.2;
    arch.castShadow = true;
    g.add(arch);

    // 발치 바위 무리
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    for (const sign of [1, -1]) {
      for (let k = 0; k < 4; k++) {
        const m = new THREE.Mesh(rockGeo, k % 2 ? rockDark : rockMat);
        const sc = 2.6 + Math.random() * 3.4;
        m.position.set(sign * (R - 1) + (Math.random() - 0.5) * 6, sc * 0.45, (Math.random() - 0.5) * 7);
        m.rotation.set(Math.random(), Math.random() * 3, Math.random());
        m.scale.set(sc, sc * 0.8, sc);
        m.castShadow = true;
        g.add(m);
      }
    }

    // 아치 안쪽 빛나는 띠 (모래빛 게이트)
    const glow = new THREE.Mesh(
      new THREE.TorusGeometry(R - 2.6, 0.35, 6, 28, Math.PI),
      new THREE.MeshBasicMaterial({ color: 0xffe9b0, transparent: true, opacity: 0.8, toneMapped: false })
    );
    glow.position.set(0, 0.2, 0.4);
    g.add(glow);

    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 3.4),
      new THREE.MeshBasicMaterial({ map: signTexture('🏜️ 바위 아치 고개', 'STONE ARCH PASS', '#f59e0b'), side: THREE.DoubleSide })
    );
    banner.position.set(0, R * 0.66, -0.6);
    banner.rotation.y = Math.PI;
    g.add(banner);

    this._buildBrokenColumns(u);
  }

  /** 부서진 고대 기둥 몇 개 — 사막 트랙 옆 볼거리 */
  _buildBrokenColumns(u) {
    const colMat = new THREE.MeshToonMaterial({ color: 0xe8cfa6, gradientMap: this.grad });
    const spots = [
      { u: u + 0.006, side: 1, dist: 26, h: 12, tilt: 0.05 },
      { u: u + 0.011, side: 1, dist: 31, h: 8, tilt: -0.12 },
      { u: u + 0.008, side: -1, dist: 27, h: 14, tilt: 0.03 },
      { u: u + 0.015, side: -1, dist: 34, h: 6, tilt: 0.16 },
    ];
    for (const sp of spots) {
      const s = this.track.sampleAt(sp.u);
      const x = s.p.x + s.l.x * sp.side * sp.dist;
      const z = s.p.z + s.l.z * sp.side * sp.dist;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.35, sp.h, 12), colMat);
      col.position.set(x, s.p.y + sp.h / 2 - 1, z);
      col.rotation.z = sp.tilt;
      col.castShadow = true;
      this.group.add(col);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.8, 3.4), colMat);
      cap.position.set(x + sp.tilt * sp.h, s.p.y + sp.h - 1, z);
      cap.rotation.z = sp.tilt;
      this.group.add(cap);
    }
  }

  /** 별빛 밤하늘 — 네온 대문 + 오로라 커튼 */
  _buildAuroraGate(u) {
    const s = this.track.sampleAt(u);
    const g = new THREE.Group();
    g.position.copy(s.p);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.t);
    this.group.add(g);

    const dark = new THREE.MeshToonMaterial({ color: 0x1f2b46, gradientMap: this.grad });
    const R = 19.5;
    const pylonH = 19;
    for (const sign of [1, -1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.6, pylonH, 2.6), dark);
      pylon.position.set(sign * R, pylonH / 2, 0);
      pylon.castShadow = true;
      g.add(pylon);
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, pylonH * 0.92, 0.5),
        new THREE.MeshBasicMaterial({ color: 0x22d3ee, toneMapped: false })
      );
      strip.position.set(sign * (R - 1.2), pylonH / 2, 1.3);
      g.add(strip);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 10), new THREE.MeshBasicMaterial({ color: 0xc4b5fd, toneMapped: false }));
      lamp.position.set(sign * R, pylonH + 0.6, 0);
      g.add(lamp);
    }

    const arch = new THREE.Mesh(
      new THREE.TorusGeometry(R, 0.55, 8, 40, Math.PI),
      new THREE.MeshBasicMaterial({ color: 0xa78bfa, toneMapped: false })
    );
    arch.position.y = 0.1;
    g.add(arch);

    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(17, 3.6),
      new THREE.MeshBasicMaterial({ map: signTexture('🌌 별빛 고개', 'STARLIT PASS', '#a78bfa'), side: THREE.DoubleSide })
    );
    banner.position.set(0, R * 0.7, -0.4);
    banner.rotation.y = Math.PI;
    g.add(banner);

    this._buildAurora(u, s);
  }

  /** 오로라 커튼 — 하늘에 떠 있는 반투명 빛 띠 */
  _buildAurora(u, s) {
    if (!this._auroraTex) this._auroraTex = auroraTexture();
    this._auroras = this._auroras || [];
    const specs = [
      { du: -0.02, side: 1, dist: 230, y: 150, w: 430, h: 150, tilt: 0.12, color: 0x7cf7d4, op: 0.3 },
      { du: 0.012, side: -1, dist: 300, y: 190, w: 560, h: 200, tilt: -0.06, color: 0xa78bfa, op: 0.26 },
      { du: 0.03, side: 1, dist: 400, y: 215, w: 470, h: 170, tilt: 0.18, color: 0x60a5fa, op: 0.22 },
    ];
    for (let i = 0; i < specs.length; i++) {
      const sp = specs[i];
      const base = this.track.sampleAt((u + sp.du + 1) % 1);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(sp.w, sp.h),
        new THREE.MeshBasicMaterial({
          map: this._auroraTex,
          color: sp.color,
          transparent: true,
          opacity: sp.op,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
          fog: false,
        })
      );
      mesh.position.set(
        base.p.x + base.l.x * sp.side * sp.dist,
        sp.y,
        base.p.z + base.l.z * sp.side * sp.dist
      );
      // 관문을 바라보게 두어 어느 쪽에서 달려도 하늘에 보인다
      mesh.lookAt(s.p.x, s.p.y + 40, s.p.z);
      mesh.rotation.z = sp.tilt;
      this.scene.add(mesh);
      this._auroras.push({ mesh, base: sp.op, phase: i * 1.7, tilt: sp.tilt });
    }
  }

  /** 열기구 두 대 — 둥실둥실 떠다니는 볼거리 */
  _buildHotAirBalloons(u) {
    this._balloons = this._balloons || [];
    const colors = [0xf472b6, 0x38bdf8];
    for (let i = 0; i < 2; i++) {
      const s = this.track.sampleAt((u + 0.02 + i * 0.05) % 1);
      const side = i % 2 === 0 ? 1 : -1;
      const group = new THREE.Group();
      const balloon = new THREE.Mesh(
        new THREE.SphereGeometry(6.4, 18, 14),
        new THREE.MeshToonMaterial({ color: colors[i], gradientMap: this.grad })
      );
      balloon.scale.set(1, 1.15, 1);
      group.add(balloon);
      const stripe = new THREE.Mesh(
        new THREE.TorusGeometry(6.2, 0.7, 8, 24),
        new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: this.grad })
      );
      stripe.rotation.x = Math.PI / 2;
      group.add(stripe);
      const basket = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.8, 2.4), new THREE.MeshToonMaterial({ color: 0xb45309, gradientMap: this.grad }));
      basket.position.y = -9.4;
      group.add(basket);
      for (const dx of [-0.9, 0.9]) {
        const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.2, 4), new THREE.MeshToonMaterial({ color: 0x94a3b8, gradientMap: this.grad }));
        rope.position.set(dx, -7.6, 0);
        group.add(rope);
      }
      const baseY = s.p.y + 58 + i * 16;
      const dist = 70 + i * 26;
      group.position.set(s.p.x + s.l.x * side * dist, baseY, s.p.z + s.l.z * side * dist);
      this.group.add(group);
      this._balloons.push({ group, baseY, phase: i * 2.1 });
    }
  }

  /** 테마 교체 시 이전 월드 GPU 자원 정리 */
  dispose() {
    for (const a of this._auroras || []) {
      this.scene.remove(a.mesh);
      a.mesh.geometry?.dispose?.();
      a.mesh.material?.dispose?.();
    }
    this._auroras = [];
    this._balloons = [];
    this._auroraTex?.dispose?.();
    this._auroraTex = null;
    this.group.traverse((o) => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) m.dispose?.();
    });
    this.scene.remove(this.group);
    this._samplePoints = [];
    this._windmillBlades = [];
  }
}
