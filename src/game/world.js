/**
 * game/world.js — 상쾌한 아침 성경 동산(귀여운 카툰 스타일)
 * 초원·언덕·아기자기한 교회당·언덕 위 십자가·몽글몽글 나무·양떼·하얀 비둘기·말씀 표지판.
 * 트랙 중심선과의 거리를 계산해 도로 위에 오브젝트가 올라가지 않게 배치한다.
 */
import * as THREE from 'three';
import { toonGradient } from './textures.js';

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

export class World {
  constructor(scene, track) {
    this.scene = scene;
    this.track = track;
    this.group = new THREE.Group();
    this.group.name = 'world';
    scene.add(this.group);
    this.grad = toonGradient();

    this._samplePoints = [];
    for (let i = 0; i < track.N; i += 3) this._samplePoints.push(track.samples[i].p);

    this._buildGround();
    this._buildHills();
    this._buildChurches();
    this._buildHillCrosses();
    this._buildTrees();
    this._buildSheep();
    this._buildDoves();
    this._buildWindmills();
    this._buildSigns();
  }

  update(dt) {
    if (!this._windmillBlades) return;
    for (const blade of this._windmillBlades) {
      blade.rotation.z += dt * 0.95;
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

  _buildGround() {
    const geo = new THREE.PlaneGeometry(3400, 3400, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshToonMaterial({
      color: 0x7ee068,
      gradientMap: this.grad,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.position.y = GROUND_Y;
    ground.receiveShadow = true;
    this.group.add(ground);
  }

  _buildHills() {
    const hillGeo = new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const hillColors = [0x6fd45b, 0x8be874, 0x62c750];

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

      const hill = new THREE.Mesh(
        hillGeo,
        new THREE.MeshToonMaterial({ color: hillColors[placed % hillColors.length], gradientMap: this.grad })
      );
      hill.position.set(x, GROUND_Y - 1, z);
      hill.scale.set(r, 8 + Math.random() * 16, r * (0.8 + Math.random() * 0.4));
      hill.receiveShadow = true;
      this.group.add(hill);
      placed++;
    }
  }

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

      // 본당
      const body = new THREE.Mesh(new THREE.BoxGeometry(11, 7.5, 14), wallMat);
      body.position.y = 3.75;
      body.castShadow = true;
      body.receiveShadow = true;
      church.add(body);

      // 삼각 지붕
      const roof = new THREE.Mesh(new THREE.ConeGeometry(9.6, 5.2, 4), roofMat);
      roof.position.y = 10.0;
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      church.add(roof);

      // 종탑
      const tower = new THREE.Mesh(new THREE.BoxGeometry(4.2, 12.5, 4.2), wallMat);
      tower.position.set(0, 6.25, 6.2);
      tower.castShadow = true;
      church.add(tower);

      const spire = new THREE.Mesh(new THREE.ConeGeometry(3.5, 4.8, 4), roofMat);
      spire.position.set(0, 14.9, 6.2);
      spire.rotation.y = Math.PI / 4;
      church.add(spire);

      // 종탑 위 금색 십자가
      const cv = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.8, 0.42), goldMat);
      cv.position.set(0, 18.4, 6.2);
      const ch = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.42, 0.42), goldMat);
      ch.position.set(0, 18.9, 6.2);
      church.add(cv, ch);

      // 아치형 문 & 창문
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

  /** 몽글몽글한 귀여운 툰 나무 & 꽃 */
  _buildTrees() {
    const trunkGeo = new THREE.CylinderGeometry(0.42, 0.62, 3.2, 8);
    const trunkMat = new THREE.MeshToonMaterial({ color: 0x9c6644, gradientMap: this.grad });
    const leafGeo = new THREE.SphereGeometry(1, 12, 10);
    const leafPalette = [0x4ade80, 0x86efac, 0xf9a8d4, 0x34d399];
    const leafMats = leafPalette.map((c) => new THREE.MeshToonMaterial({ color: c, gradientMap: this.grad }));

    const flowerGeo = new THREE.SphereGeometry(0.45, 8, 6);
    const flowerColors = [0xfef08a, 0xf9a8d4, 0xffffff, 0x93c5fd];
    const flowerMats = flowerColors.map((c) => new THREE.MeshToonMaterial({ color: c, gradientMap: this.grad }));

    let placed = 0;
    let guard = 0;
    while (placed < 130 && guard < 1800) {
      guard++;
      const u = Math.random();
      const s = this.track.sampleAt(u);
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = 21 + Math.random() * 145;
      const x = s.p.x + s.l.x * side * dist + (Math.random() - 0.5) * 20;
      const z = s.p.z + s.l.z * side * dist + (Math.random() - 0.5) * 20;
      if (this.distToTrack(x, z) < 19) continue;

      const tree = new THREE.Group();
      const sc = 0.85 + Math.random() * 0.9;
      tree.position.set(x, GROUND_Y, z);
      tree.scale.setScalar(sc);

      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 1.6;
      trunk.castShadow = true;
      tree.add(trunk);

      const lmat = leafMats[placed % leafMats.length];
      const c1 = new THREE.Mesh(leafGeo, lmat);
      c1.scale.set(2.3, 2.0, 2.3);
      c1.position.y = 4.2;
      c1.castShadow = true;
      const c2 = new THREE.Mesh(leafGeo, lmat);
      c2.scale.set(1.6, 1.5, 1.6);
      c2.position.set(1.1, 3.6, 0.6);
      const c3 = new THREE.Mesh(leafGeo, lmat);
      c3.scale.set(1.5, 1.4, 1.5);
      c3.position.set(-1.1, 3.7, -0.5);
      tree.add(c1, c2, c3);

      this.group.add(tree);

      // 나무 옆에 작은 꽃 몇 송이
      if (placed % 2 === 0) {
        const fm = flowerMats[placed % flowerMats.length];
        const fl = new THREE.Mesh(flowerGeo, fm);
        fl.position.set(x + (Math.random() - 0.5) * 4, GROUND_Y + 0.3, z + (Math.random() - 0.5) * 4);
        this.group.add(fl);
      }
      placed++;
    }
  }

  /** 초원 위 귀여운 양떼(선한 목자 느낌) */
  _buildSheep() {
    const woolMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: this.grad });
    const faceMat = new THREE.MeshToonMaterial({ color: 0x334155, gradientMap: this.grad });
    const puffGeo = new THREE.SphereGeometry(0.9, 10, 8);
    const headGeo = new THREE.SphereGeometry(0.5, 10, 8);

    const flockSpots = [0.12, 0.27, 0.52, 0.64, 0.81];
    flockSpots.forEach((u, idx) => {
      const s = this.track.sampleAt(u);
      const side = idx % 2 === 0 ? -1 : 1;
      const bx = s.p.x + s.l.x * side * 24;
      const bz = s.p.z + s.l.z * side * 24;

      for (let k = 0; k < 4; k++) {
        const sx = bx + (Math.random() - 0.5) * 10;
        const sz = bz + (Math.random() - 0.5) * 10;
        if (this.distToTrack(sx, sz) < 18) continue;

        const sheep = new THREE.Group();
        const body = new THREE.Mesh(puffGeo, woolMat);
        body.scale.set(1.2, 0.95, 1.4);
        body.position.y = 1.0;
        const head = new THREE.Mesh(headGeo, faceMat);
        head.position.set(0, 1.25, 1.05);
        sheep.add(body, head);
        sheep.position.set(sx, GROUND_Y, sz);
        sheep.rotation.y = Math.random() * Math.PI * 2;
        this.group.add(sheep);
      }
    });
  }

  /** 하늘을 나는 하얀 비둘기 */
  _buildDoves() {
    const whiteMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: this.grad });
    const bodyGeo = new THREE.SphereGeometry(0.6, 8, 6);
    const wingGeo = new THREE.BoxGeometry(2.4, 0.12, 0.8);

    for (let i = 0; i < 14; i++) {
      const s = this.track.sampleAt(i / 14);
      const dove = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, whiteMat);
      body.scale.set(0.8, 0.7, 1.5);
      const wingL = new THREE.Mesh(wingGeo, whiteMat);
      wingL.position.set(-1.1, 0.15, 0);
      wingL.rotation.z = 0.25;
      const wingR = new THREE.Mesh(wingGeo, whiteMat);
      wingR.position.set(1.1, 0.15, 0);
      wingR.rotation.z = -0.25;
      dove.add(body, wingL, wingR);

      dove.position.set(
        s.p.x + (Math.random() - 0.5) * 35,
        16 + Math.random() * 14,
        s.p.z + (Math.random() - 0.5) * 35
      );
      dove.rotation.y = Math.atan2(s.t.x, s.t.z);
      this.group.add(dove);
    }
  }

  /** 카트라이더 마을 느낌의 귀여운 회전 풍차 */
  _buildWindmills() {
    this._windmillBlades = [];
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

  /** 귀여운 아침 말씀/응원 표지판 */
  _buildSigns() {
    const signs = [
      { u: 0.12, side: 1, text: '☀️ 좋은 아침! 말씀과 함께 달려요', sub: 'MORNING GRACE RACING', accent: '#38bdf8' },
      { u: 0.36, side: -1, text: '✝️ 두려워 말라 내가 함께 함이라', sub: '이사야 41:10', accent: '#fbbf24' },
      { u: 0.62, side: 1, text: '🕊️ 지혜의 길을 달리는 중!', sub: '퀴즈 맞히고 부스터 받자', accent: '#4ade80' },
      { u: 0.88, side: -1, text: '🌈 끝까지 완주해요 화이팅!', sub: 'BIBLE QUIZ RACING', accent: '#f472b6' },
    ];
    const postMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: this.grad });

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

      const board = new THREE.Mesh(
        new THREE.BoxGeometry(11.6, 3.1, 0.45),
        postMat
      );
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
}
