/**
 * game/podium.js — 3등 · 1등 · 2등 3D 시상대(포디움) 무대
 * 화려한 2단 단상, 금빛 트로피, 축하 아치, 콘페티 파티클과 함께
 * PC 화면에서는 단상이 왼쪽 절반에, 순위표가 오른쪽에 놓이도록 프레이밍한다.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createCarModel, createStandingCharacter } from './car.js';
import { toonGradient } from './textures.js';

function makeBadgeTexture(rankText, nameText, bgHex) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 12;
  ctx.strokeRect(10, 10, 492, 236);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 92px "Jua", "NanumSquareRound", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(rankText, 256, 94);

  ctx.font = 'bold 46px "NanumSquareRound", sans-serif';
  ctx.fillStyle = '#fef08a';
  ctx.fillText(nameText.slice(0, 12), 256, 190);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBannerTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 220;
  const ctx = c.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, '#0ea5e9');
  grad.addColorStop(0.5, '#6366f1');
  grad.addColorStop(1, '#ec4899');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 220);

  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 12;
  ctx.strokeRect(10, 10, 1004, 200);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 84px "Jua", "NanumSquareRound", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('🏆 CHAMPION PODIUM 🏆', 512, 114);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTrophy(colorHex = 0xfacc15) {
  const g = new THREE.Group();
  const gold = new THREE.MeshToonMaterial({ color: colorHex, gradientMap: toonGradient() });
  const dark = new THREE.MeshToonMaterial({ color: 0x334155, gradientMap: toonGradient() });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.16, 16), dark);
  base.position.y = 0.08;
  g.add(base);

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 0.28, 12), gold);
  stem.position.y = 0.3;
  g.add(stem);

  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.12, 0.36, 18), gold);
  cup.position.y = 0.6;
  g.add(cup);

  for (const side of [-1, 1]) {
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.03, 8, 16), gold);
    handle.position.set(side * 0.24, 0.62, 0);
    g.add(handle);
  }
  return g;
}

export class PodiumStage {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.origin = new THREE.Vector3(0, 180, 0);
    this.group.position.copy(this.origin);
    this.group.visible = false;
    this.scene.add(this.group);

    this._animators = [];
    this._confetti = [];
    this._haloStar = null;
    this._t = 0;
    this._ownedTextures = [];
  }

  /** 이전 시상대의 지오메트리/재질/텍스처를 해제해 재경기 시 GPU 메모리 누적을 막는다 */
  _clear() {
    const seenGeo = new Set();
    const seenMat = new Set();
    this.group.traverse((o) => {
      if (!o.isMesh && !o.isSprite) return;
      const g = o.geometry;
      if (g && !seenGeo.has(g)) {
        seenGeo.add(g);
        g.dispose?.();
      }
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || seenMat.has(m)) continue;
        seenMat.add(m);
        m.dispose?.();
      }
    });
    for (const t of this._ownedTextures) t.dispose?.();
    this._ownedTextures.length = 0;
    while (this.group.children.length) this.group.remove(this.group.children[0]);
  }

  build(top3 = []) {
    this._clear();
    this._animators = [];
    this._confetti = [];
    this._haloStar = null;
    this._t = 0;

    // 1) 아침 초원 + 로열 아이보리 광장 + 레드카펫 & 황금 테두리
    const stageFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(17.5, 18.5, 1.2, 48),
      new THREE.MeshToonMaterial({ color: 0x86efac, gradientMap: toonGradient() })
    );
    stageFloor.position.y = -0.6;
    stageFloor.receiveShadow = true;
    this.group.add(stageFloor);

    const innerPad = new THREE.Mesh(
      new THREE.CylinderGeometry(12.8, 13.0, 0.2, 48),
      new THREE.MeshToonMaterial({ color: 0xfffbeb, gradientMap: toonGradient() })
    );
    innerPad.position.y = 0.1;
    this.group.add(innerPad);

    const outerGoldRing = new THREE.Mesh(
      new THREE.TorusGeometry(12.9, 0.24, 14, 64),
      new THREE.MeshToonMaterial({ color: 0xfacc15, gradientMap: toonGradient() })
    );
    outerGoldRing.rotation.x = Math.PI / 2;
    outerGoldRing.position.y = 0.2;
    this.group.add(outerGoldRing);

    // 앞쪽 로열 레드카펫 + 양옆 황금 기둥 & 벨벳 로프
    const carpet = new THREE.Mesh(
      new RoundedBoxGeometry(5.6, 0.08, 7.2, 3, 0.03),
      new THREE.MeshToonMaterial({ color: 0xe11d48, gradientMap: toonGradient() })
    );
    carpet.position.set(0, 0.22, 6.4);
    this.group.add(carpet);

    const carpetTrim = new THREE.Mesh(
      new RoundedBoxGeometry(6.0, 0.05, 7.2, 2, 0.02),
      new THREE.MeshToonMaterial({ color: 0xfacc15, gradientMap: toonGradient() })
    );
    carpetTrim.position.set(0, 0.2, 6.4);
    this.group.add(carpetTrim);

    const goldMat = new THREE.MeshToonMaterial({ color: 0xfacc15, gradientMap: toonGradient() });
    const archMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient() });

    for (const side of [-1, 1]) {
      for (const pz of [4.2, 7.8]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 1.15, 12), goldMat);
        post.position.set(side * 3.25, 0.78, pz);
        this.group.add(post);
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), goldMat);
        ball.position.set(side * 3.25, 1.4, pz);
        this.group.add(ball);
      }
      const rope = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.055, 3.6, 10),
        new THREE.MeshToonMaterial({ color: 0xbe123c, gradientMap: toonGradient() })
      );
      rope.rotation.x = Math.PI / 2;
      rope.position.set(side * 3.25, 1.08, 6.0);
      this.group.add(rope);
    }

    // 2) 뒤쪽 그랜드 아치 + 스포트라이트 빔 + 금빛 십자가 + CHAMPION PODIUM 현수막
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.56, 7.8, 16), archMat);
      pillar.position.set(side * 9.3, 3.9, -3.7);
      this.group.add(pillar);

      const pRing = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.1, 10, 20), goldMat);
      pRing.rotation.x = Math.PI / 2;
      pRing.position.set(side * 9.3, 0.3, -3.7);
      this.group.add(pRing);

      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.68, 16, 12), goldMat);
      cap.position.set(side * 9.3, 8.0, -3.7);
      this.group.add(cap);

      // 반투명 스포트라이트 빛줄기
      const beam = new THREE.Mesh(
        new THREE.ConeGeometry(3.4, 9.2, 24, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xfef08a,
          transparent: true,
          opacity: 0.1,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      beam.position.set(side * 5.6, 4.6, -0.8);
      beam.rotation.z = side * 0.22;
      this.group.add(beam);
    }
    const topBeam = new THREE.Mesh(new RoundedBoxGeometry(19.6, 0.9, 0.9, 3, 0.16), archMat);
    topBeam.position.set(0, 7.6, -3.7);
    this.group.add(topBeam);

    const bannerTex = makeBannerTexture();
    this._ownedTextures.push(bannerTex);
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(11.4, 2.45),
      new THREE.MeshBasicMaterial({ map: bannerTex })
    );
    banner.position.set(0, 7.6, -3.2);
    this.group.add(banner);

    // 아치 중앙 꼭대기 금빛 십자가
    const crossV = new THREE.Mesh(new RoundedBoxGeometry(0.38, 1.85, 0.38, 3, 0.08), goldMat);
    crossV.position.set(0, 9.35, -3.7);
    this.group.add(crossV);
    const crossH = new THREE.Mesh(new RoundedBoxGeometry(1.18, 0.36, 0.38, 3, 0.08), goldMat);
    crossH.position.set(0, 9.6, -3.7);
    this.group.add(crossH);

    // 3) 3등(왼쪽) · 1등(가운데) · 2등(오른쪽) 팔각형 대리석 단상 + 발광 LED 링
    const slots = [
      { rank: 3, x: -5.8, h: 1.42, r: 2.75, col: 0xd97706, glow: 0xf59e0b, bg: '#b45309', label: '3등 🥉', trophyCol: 0xd97706 },
      { rank: 1, x: 0.0, h: 2.55, r: 3.15, col: 0xfacc15, glow: 0xfef08a, bg: '#ca8a04', label: '1등 👑', trophyCol: 0xfacc15 },
      { rank: 2, x: 5.8, h: 1.88, r: 2.75, col: 0xcbd5e1, glow: 0x93c5fd, bg: '#475569', label: '2등 🥈', trophyCol: 0xe2e8f0 },
    ];

    for (const s of slots) {
      const entry = top3.find((e) => e.rank === s.rank) || top3[s.rank - 1];

      // 2단 팔각형 계단식 받침대 + 네온 LED 링
      const stepBase = new THREE.Mesh(
        new THREE.CylinderGeometry(s.r + 0.38, s.r + 0.48, 0.32, 8),
        new THREE.MeshToonMaterial({ color: s.col, gradientMap: toonGradient() })
      );
      stepBase.position.set(s.x, 0.24, 0);
      stepBase.rotation.y = Math.PI / 8;
      this.group.add(stepBase);

      const ped = new THREE.Mesh(
        new THREE.CylinderGeometry(s.r, s.r * 1.05, s.h, 8),
        new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient() })
      );
      ped.position.set(s.x, s.h * 0.5 + 0.06, 0);
      ped.rotation.y = Math.PI / 8;
      ped.castShadow = true;
      ped.receiveShadow = true;
      this.group.add(ped);

      const topTrim = new THREE.Mesh(
        new THREE.CylinderGeometry(s.r + 0.14, s.r + 0.14, 0.22, 8),
        new THREE.MeshToonMaterial({ color: s.col, gradientMap: toonGradient() })
      );
      topTrim.position.set(s.x, s.h - 0.02, 0);
      topTrim.rotation.y = Math.PI / 8;
      this.group.add(topTrim);

      const ledRing = new THREE.Mesh(
        new THREE.TorusGeometry(s.r + 0.12, 0.06, 8, 32),
        new THREE.MeshBasicMaterial({ color: s.glow })
      );
      ledRing.rotation.x = Math.PI / 2;
      ledRing.position.set(s.x, s.h - 0.12, 0);
      this.group.add(ledRing);

      // 앞면 이름표 (받침대 앞면보다 앞에 배치해 1·2·3등 이름 모두 100% 선명하게 노출)
      const frontTex = makeBadgeTexture(s.label, entry?.name || `${s.rank}위`, s.bg);
      this._ownedTextures.push(frontTex);
      const yMin = 0.48;
      const yMax = s.h - 0.16;
      const signH = Math.min(1.45, Math.max(0.68, (yMax - yMin) * 0.92));
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(s.r * 1.24, signH),
        new THREE.MeshBasicMaterial({ map: frontTex })
      );
      sign.position.set(s.x, (yMin + yMax) * 0.5, s.r * 0.93 + 0.38);
      this.group.add(sign);

      if (entry) {
        const hex = typeof entry.color === 'number'
          ? entry.color
          : parseInt(String(entry.color || '#38bdf8').replace('#', ''), 16) || 0x38bdf8;

        // 카트
        const carModel = createCarModel({
          bodyColor: hex,
          bodyShape: entry.bodyShape || 'classic',
          character: entry.character || 'helmet',
          accessory: entry.accessory || 'none',
          isPlayer: false,
        });
        carModel.group.scale.setScalar(0.84);
        carModel.group.position.set(s.x - 0.65, s.h + 0.02, -0.12);
        carModel.group.rotation.y = 0.32;
        this.group.add(carModel.group);

        // 차 바로 옆 캐릭터 (카트 높이·폭과 조화로운 SD 레이서 크기)
        const driver = createStandingCharacter({
          character: entry.character || 'helmet',
          bodyColor: hex,
        });
        const baseY = s.h + 0.02;
        driver.scale.setScalar(0.82);
        driver.position.set(s.x + 1.38, baseY, 0.62);
        driver.rotation.y = -0.22;
        this.group.add(driver);

        // 옆에 금/은/동 트로피
        const trophy = createTrophy(s.trophyCol);
        trophy.position.set(s.x + 0.52, s.h + 0.02, 1.48);
        trophy.scale.setScalar(s.rank === 1 ? 1.15 : 0.9);
        this.group.add(trophy);

        if (s.rank === 1) {
          const haloRing = new THREE.Mesh(
            new THREE.TorusGeometry(2.6, 0.08, 8, 36),
            goldMat
          );
          haloRing.rotation.x = Math.PI / 2;
          haloRing.position.set(s.x, s.h + 3.4, 0);
          this.group.add(haloRing);
          this._haloStar = haloRing;
        }

        this._animators.push({
          driver,
          baseY,
          phase: s.rank * 1.4,
          amp: s.rank === 1 ? 0.32 : 0.16,
        });
      }
    }

    // 4) 반짝이는 3D 콘페티(색종이 가루) 파티클 — 재질 6개 공유로 draw call 대폭 절감
    const confColors = [0xfacc15, 0x38bdf8, 0xf472b6, 0x4ade80, 0xa78bfa, 0xfb923c];
    const confGeo = new THREE.PlaneGeometry(0.24, 0.14);
    const confMats = confColors.map((color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    for (let i = 0; i < 60; i++) {
      const m = new THREE.Mesh(confGeo, confMats[i % confMats.length]);
      const x = (Math.random() - 0.5) * 18;
      const y = 1.0 + Math.random() * 10.5;
      const z = (Math.random() - 0.5) * 9;
      m.position.set(x, y, z);
      this.group.add(m);
      this._confetti.push({
        mesh: m,
        speedY: 1.1 + Math.random() * 1.5,
        sway: 0.6 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2,
      });
    }

    this.group.visible = true;
  }

  hide() {
    this.group.visible = false;
  }

  update(dt, camera) {
    if (!this.group.visible) return;
    this._t += dt;

    for (const a of this._animators) {
      const hop = Math.abs(Math.sin(this._t * 4.4 + a.phase)) * a.amp;
      a.driver.position.y = a.baseY + hop;
      a.driver.rotation.z = Math.sin(this._t * 3.2 + a.phase) * 0.08;
    }

    if (this._haloStar) {
      this._haloStar.rotation.z = this._t * 0.8;
      this._haloStar.position.y = 2.45 + 3.35 + Math.sin(this._t * 2.4) * 0.15;
    }

    for (const c of this._confetti) {
      c.mesh.position.y -= c.speedY * dt;
      c.mesh.position.x += Math.sin(this._t * c.sway + c.phase) * 0.8 * dt;
      c.mesh.rotation.x += 3.2 * dt;
      c.mesh.rotation.y += 2.4 * dt;
      if (c.mesh.position.y < 0.2) {
        c.mesh.position.y = 11.2;
      }
    }

    if (camera) {
      const isWide = window.innerWidth > 860;
      const swayX = Math.sin(this._t * 0.32) * 1.1;
      if (isWide) {
        // 단상이 화면 왼쪽 절반에 크게 들어오고, 오른쪽 절반 순위표와 절대 겹치지 않도록 시선을 오른쪽으로 오프셋
        camera.position.set(this.origin.x + 2.4 + swayX, this.origin.y + 4.9, this.origin.z + 18.4);
        camera.lookAt(this.origin.x + 4.9, this.origin.y + 2.5, this.origin.z);
        camera.fov = 48;
      } else {
        camera.position.set(this.origin.x + swayX, this.origin.y + 5.2, this.origin.z + 17.2);
        camera.lookAt(this.origin.x, this.origin.y + 0.8, this.origin.z);
        camera.fov = 50;
      }
      camera.updateProjectionMatrix();
    }
  }
}
