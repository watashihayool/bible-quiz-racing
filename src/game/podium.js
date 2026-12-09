/**
 * game/podium.js — 3등 · 1등 · 2등 3D 시상대(포디움) 무대
 * 각 단상 위에 1·2·3등 카트와 그 옆에 서 있는 캐릭터를 함께 배치하고 기뻐하는 모션을 재생한다.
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

  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 492, 236);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 96px "Jua", "NanumSquareRound", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(rankText, 256, 98);

  ctx.font = 'bold 46px "NanumSquareRound", sans-serif';
  ctx.fillStyle = '#fef08a';
  ctx.fillText(nameText.slice(0, 12), 256, 192);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class PodiumStage {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    // 트랙과 겹치지 않는 공중(하늘 위) 밝은 잔디·구름 광장 위치
    this.origin = new THREE.Vector3(0, 180, 0);
    this.group.position.copy(this.origin);
    this.group.visible = false;
    this.scene.add(this.group);

    this._animators = [];
    this._t = 0;
  }

  build(top3 = []) {
    while (this.group.children.length) this.group.remove(this.group.children[0]);
    this._animators = [];
    this._t = 0;

    // 밝은 아침 잔디 무대 바닥
    const stageFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(16, 17, 1.2, 48),
      new THREE.MeshToonMaterial({ color: 0x86efac, gradientMap: toonGradient() })
    );
    stageFloor.position.y = -0.6;
    stageFloor.receiveShadow = true;
    this.group.add(stageFloor);

    const innerPad = new THREE.Mesh(
      new THREE.CylinderGeometry(11.5, 11.5, 0.16, 48),
      new THREE.MeshToonMaterial({ color: 0xfef9c3, gradientMap: toonGradient() })
    );
    innerPad.position.y = 0.08;
    this.group.add(innerPad);

    // 3등(왼쪽) · 1등(가운데) · 2등(오른쪽)
    const slots = [
      { rank: 3, x: -6.0, h: 0.95, w: 4.9, d: 4.5, col: 0xd97706, bg: '#b45309', label: '3등' },
      { rank: 1, x: 0.0, h: 2.15, w: 5.4, d: 4.8, col: 0xfacc15, bg: '#ca8a04', label: '1등 👑' },
      { rank: 2, x: 6.0, h: 1.45, w: 4.9, d: 4.5, col: 0xcbd5e1, bg: '#64748b', label: '2등' },
    ];

    for (const s of slots) {
      const entry = top3.find((e) => e.rank === s.rank) || top3[s.rank - 1];
      const ped = new THREE.Mesh(
        new RoundedBoxGeometry(s.w, s.h, s.d, 4, 0.14),
        new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonGradient() })
      );
      ped.position.set(s.x, s.h * 0.5, 0);
      ped.castShadow = true;
      ped.receiveShadow = true;
      this.group.add(ped);

      const trim = new THREE.Mesh(
        new RoundedBoxGeometry(s.w + 0.16, 0.22, s.d + 0.16, 3, 0.08),
        new THREE.MeshToonMaterial({ color: s.col, gradientMap: toonGradient() })
      );
      trim.position.set(s.x, s.h - 0.1, 0);
      this.group.add(trim);

      const frontTex = makeBadgeTexture(s.label, entry?.name || `${s.rank}위`, s.bg);
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(s.w * 0.82, Math.min(1.5, s.h * 0.78)),
        new THREE.MeshBasicMaterial({ map: frontTex })
      );
      sign.position.set(s.x, s.h * 0.46, s.d * 0.5 + 0.03);
      this.group.add(sign);

      if (entry) {
        const hex = typeof entry.color === 'number'
          ? entry.color
          : parseInt(String(entry.color || '#38bdf8').replace('#', ''), 16) || 0x38bdf8;

        // 단상 위 카트 (왼쪽 약간 비스듬히 배치)
        const carModel = createCarModel({
          bodyColor: hex,
          bodyShape: entry.bodyShape || 'classic',
          character: entry.character || 'helmet',
          accessory: entry.accessory || 'none',
          isPlayer: false,
        });
        carModel.group.scale.setScalar(0.84);
        carModel.group.position.set(s.x - 0.62, s.h + 0.02, -0.1);
        carModel.group.rotation.y = 0.28;
        this.group.add(carModel.group);

        // 차 바로 옆에 서 있는 캐릭터!
        const driver = createStandingCharacter({
          character: entry.character || 'helmet',
          bodyColor: hex,
        });
        const baseY = s.h + 0.02;
        driver.scale.setScalar(0.95);
        driver.position.set(s.x + 1.38, baseY, 0.65);
        driver.rotation.y = -0.18;
        this.group.add(driver);

        this._animators.push({
          driver,
          baseY,
          phase: s.rank * 1.4,
          amp: s.rank === 1 ? 0.26 : 0.14,
        });
      }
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
      const hop = Math.abs(Math.sin(this._t * 4.2 + a.phase)) * a.amp;
      a.driver.position.y = a.baseY + hop;
      a.driver.rotation.z = Math.sin(this._t * 3.1 + a.phase) * 0.07;
    }

    if (camera) {
      const swayX = Math.sin(this._t * 0.35) * 1.8;
      camera.position.set(this.origin.x + swayX, this.origin.y + 5.1, this.origin.z + 15.8);
      // 하단 순위표 카드가 아래를 가리므로 시선을 단상 중앙보다 살짝 아래로 두어 단상이 화면 위쪽에 시원하게 보이게 함
      camera.lookAt(this.origin.x, this.origin.y + 0.4, this.origin.z);
      camera.fov = 48;
      camera.updateProjectionMatrix();
    }
  }
}
