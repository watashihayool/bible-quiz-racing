/**
 * game/bananaField.js — 바나나 껍질 3D 모델 + 트랙 위 배치/제거/애니메이션
 *
 * 밝고 동글동글한 카툰 3D 노란 바나나 껍질:
 * · TubeGeometry 3갈래 껍질(카툴롬 곡선) + Lathe/Sphere 중심 몸통 + 갈색 줄기
 * · 부드러운 바닥 그림자 + 노란 발광 링 + 글로우 스프라이트로 멀리서도 잘 보인다
 */
import * as THREE from 'three';
import { CONFIG } from '../config/gameConfig.js';
import { BananaStore } from './bananas.js';
import { glowTexture, toonGradient } from './textures.js';

let _assets = null;

function bananaAssets() {
  if (_assets) return _assets;
  const grad = toonGradient();
  const peelMat = new THREE.MeshToonMaterial({
    color: 0xffd21f,
    gradientMap: grad,
    emissive: 0x6b4a00,
    emissiveIntensity: 0.28,
  });
  const tipMat = new THREE.MeshToonMaterial({
    color: 0xffe066,
    gradientMap: grad,
    emissive: 0x5a4600,
    emissiveIntensity: 0.2,
  });
  const stemMat = new THREE.MeshToonMaterial({ color: 0x8a5a2b, gradientMap: grad });
  const coreMat = new THREE.MeshToonMaterial({
    color: 0xffc400,
    gradientMap: grad,
    emissive: 0x6b4a00,
    emissiveIntensity: 0.22,
  });

  // 3갈래로 벌어진 껍질 — 중심에서 위로 솟았다가 바닥으로 둥글게 말린다
  const peels = [];
  const tips = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.42;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.44, 0),
      new THREE.Vector3(dx * 0.28, 0.72, dz * 0.28),
      new THREE.Vector3(dx * 0.72, 0.48, dz * 0.72),
      new THREE.Vector3(dx * 1.08, 0.16, dz * 1.08),
      new THREE.Vector3(dx * 1.32, 0.09, dz * 1.32),
    ]);
    peels.push(new THREE.TubeGeometry(curve, 18, 0.14, 8, false));
    tips.push({ a, dx, dz });
  }

  const center = new THREE.SphereGeometry(0.34, 16, 12);
  const stem = new THREE.CylinderGeometry(0.065, 0.1, 0.42, 8);
  const tipGeo = new THREE.SphereGeometry(0.17, 10, 8);

  const shadowGeo = new THREE.CircleGeometry(1.5, 28);
  shadowGeo.rotateX(-Math.PI / 2);
  shadowGeo.scale(1, 1, 0.86);

  const ringGeo = new THREE.RingGeometry(1.22, 1.56, 36);
  ringGeo.rotateX(-Math.PI / 2);

  _assets = { peelMat, tipMat, stemMat, coreMat, peels, tips, center, stem, tipGeo, shadowGeo, ringGeo, halo: glowTexture() };
  return _assets;
}

function createBananaGroup() {
  const A = bananaAssets();
  const group = new THREE.Group();
  group.name = 'banana';

  // 부드러운 바닥 그림자
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x10223a,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
  });
  const shadow = new THREE.Mesh(A.shadowGeo, shadowMat);
  shadow.position.y = 0.025;
  group.add(shadow);

  // 노란 발광 링 (가시성)
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffd21f,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
  });
  const ring = new THREE.Mesh(A.ringGeo, ringMat);
  ring.position.y = 0.05;
  group.add(ring);

  // 동그란 중심 몸통
  const core = new THREE.Mesh(A.center, A.coreMat);
  core.position.set(0, 0.36, 0);
  core.scale.set(1.06, 0.86, 1.06);
  core.castShadow = true;
  group.add(core);

  // 3갈래 껍질 + 밝은 끝
  for (let i = 0; i < A.peels.length; i++) {
    const peel = new THREE.Mesh(A.peels[i], A.peelMat);
    peel.castShadow = true;
    group.add(peel);
    const t = A.tips[i];
    const tip = new THREE.Mesh(A.tipGeo, A.tipMat);
    tip.position.set(t.dx * 1.32, 0.1, t.dz * 1.32);
    tip.scale.set(1.12, 0.55, 1.12);
    group.add(tip);
  }

  // 갈색 줄기 꼭지
  const stem = new THREE.Mesh(A.stem, A.stemMat);
  stem.position.set(0, 0.74, 0);
  stem.rotation.z = 0.2;
  group.add(stem);

  // 은은한 노란 글로우
  const haloMat = new THREE.SpriteMaterial({
    map: A.halo,
    color: 0xffc800,
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Sprite(haloMat);
  halo.position.set(0, 0.5, 0);
  halo.scale.setScalar(2.9);
  group.add(halo);

  return { group, ring, halo, shadow, ringMat, haloMat, shadowMat };
}

export class BananaField {
  constructor({ scene, track }) {
    this.scene = scene;
    this.track = track;
    this.store = new BananaStore();
    this._entries = new Map();
    this.group = new THREE.Group();
    this.group.name = 'bananas';
    scene.add(this.group);
    this.t = 0;
  }

  setTrack(track) {
    this.track = track;
  }

  get count() {
    return this.store.size;
  }

  has(bid) {
    return this.store.has(bid);
  }

  get(bid) {
    return this.store.get(bid);
  }

  values() {
    return this.store.values();
  }

  /**
   * 트랙 진행도(u)와 좌우(lat)에 바나나를 설치한다.
   * 트랙 노면 높이(s.p.y)에 정확히 안착시킨다.
   */
  place({ bid, u, lat, ownerUid = '', placedAt = Date.now(), armAt, expiresAt, yaw = null } = {}) {
    if (!bid || !this.track || this.store.has(bid)) return [];
    const uu = ((Number(u) % 1) + 1) % 1;
    if (!Number.isFinite(uu)) return [];
    const rawLat = Number(lat);
    if (!Number.isFinite(rawLat)) return [];
    const guideLimit = CONFIG.roadWidth / 2 - 1.9;
    const ll = Math.max(-guideLimit, Math.min(guideLimit, rawLat));

    const s = this.track.sampleAt(uu);
    const x = s.p.x + s.l.x * ll;
    const z = s.p.z + s.l.z * ll;
    const y = s.p.y; // 도로 노면 높이
    const heading = yaw === null || !Number.isFinite(Number(yaw)) ? Math.atan2(s.t.x, s.t.z) : Number(yaw);

    const visual = createBananaGroup();
    visual.group.position.set(x, y + 0.02, z);
    visual.group.rotation.y = heading;
    this.group.add(visual.group);

    const now = Date.now();
    const banana = {
      bid,
      u: uu,
      lat: ll,
      x, y, z,
      yaw: heading,
      ownerUid: String(ownerUid || ''),
      placedAt: Number(placedAt) || now,
      armAt: Number.isFinite(Number(armAt)) ? Number(armAt) : now + CONFIG.bananaArmDelay * 1000,
      expiresAt: Number.isFinite(Number(expiresAt)) ? Number(expiresAt) : now + CONFIG.bananaLifetime * 1000,
      phase: Math.random() * Math.PI * 2,
      visual,
    };
    this._entries.set(bid, banana);
    const evicted = this.store.add(banana);
    for (const oldBid of evicted) {
      const old = this._entries.get(oldBid);
      if (old) {
        this._dropVisual(old);
        this._entries.delete(oldBid);
      }
    }
    return evicted;
  }

  _dropVisual(banana) {
    if (!banana || !banana.visual) return;
    this.group.remove(banana.visual.group);
    banana.visual.ringMat.dispose();
    banana.visual.haloMat.dispose();
    banana.visual.shadowMat.dispose();
    banana.visual = null;
  }

  remove(bid) {
    const b = this.store.remove(bid);
    const entry = this._entries.get(bid) || b;
    if (entry) {
      this._dropVisual(entry);
      this._entries.delete(bid);
    }
    return entry || null;
  }

  /** 만료된 바나나 제거(목록 반환) */
  expire(now = Date.now()) {
    const expired = this.store.expire(now);
    for (const b of expired) {
      const entry = this._entries.get(b.bid) || b;
      this._dropVisual(entry);
      this._entries.delete(b.bid);
    }
    return expired;
  }

  findHit(car, carId = '', now = Date.now(), radius = CONFIG.bananaHitRadius) {
    return this.store.findHit(car, carId, now, radius);
  }

  reset() {
    for (const b of Array.from(this._entries.values())) this._dropVisual(b);
    this._entries.clear();
    this.store.clear();
  }

  update(dt = 0) {
    this.t += Math.max(0, Math.min(0.1, dt || 0));
    const t = this.t;
    for (const b of this.store.values()) {
      const entry = this._entries.get(b.bid);
      const v = entry?.visual;
      if (!v) continue;
      const pulse = 0.5 + Math.sin(t * 4.2 + b.phase) * 0.5;
      v.ringMat.opacity = 0.55 + pulse * 0.3;
      v.ring.scale.setScalar(0.96 + pulse * 0.06);
      v.haloMat.opacity = 0.08 + pulse * 0.1;
      v.group.position.y = b.y + 0.02 + Math.sin(t * 2.4 + b.phase) * 0.018;
      v.group.rotation.y = b.yaw + Math.sin(t * 1.3 + b.phase) * 0.1;
    }
  }
}
