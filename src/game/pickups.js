/**
 * game/pickups.js — 트랙 위 동글동글 파스텔 아이템 상자
 * 순위에 따라 아이템 확률을 동적으로 조절한다(1등일 때는 체인지 미출현).
 * 정답을 알려 주는 아이템은 없고 부스터·체인지·오토 드라이브 3종만 나온다.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CONFIG } from '../config/gameConfig.js';
import { ITEM_TYPES, pickBalancedItem } from './items.js';
import { glowTexture, toonGradient } from './textures.js';

export { pickBalancedItem };

const SPOTS = [
  { u: 0.08, lat: 0 },
  { u: 0.255, lat: 6.2 },  // 갈림길 1 오른쪽(아이템 길)
  { u: 0.37, lat: -3.5 },
  { u: 0.51, lat: 3.5 },
  { u: 0.62, lat: 0 },
  { u: 0.695, lat: 6.2 },  // 갈림길 2 오른쪽(아이템 길)
  { u: 0.83, lat: -3.5 },
  { u: 0.94, lat: 2.5 },
];

const BOX_COLORS = ['#38bdf8', '#fbbf24', '#f472b6', '#4ade80'];

class Pickup {
  constructor(scene, track, spot, index) {
    this.track = track;
    this.spot = spot;
    this.index = index;
    this.cooldown = 0;
    this.spin = Math.random() * Math.PI * 2;

    const col = BOX_COLORS[index % BOX_COLORS.length];
    const grad = toonGradient();
    this.group = new THREE.Group();
    this.group.name = `pickup:mystery:${index}`;

    // 동글동글한 파스텔 선물 큐브
    this.boxMat = new THREE.MeshToonMaterial({
      color: col,
      gradientMap: grad,
    });
    this.box = new THREE.Mesh(new RoundedBoxGeometry(1.15, 1.15, 1.15, 5, 0.28), this.boxMat);
    this.box.castShadow = true;
    this.group.add(this.box);

    // 반짝이는 금빛 리본 링
    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.95, 0.08, 10, 28),
      new THREE.MeshToonMaterial({ color: 0xfef08a, gradientMap: grad })
    );
    this.ring.rotation.x = Math.PI / 2;
    this.group.add(this.ring);

    this.halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xfef08a,
        transparent: true,
        opacity: 0.35,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.halo.scale.setScalar(3.4);
    this.group.add(this.halo);

    this.basePos = track.pointAt(spot.u, spot.lat, 1.35);
    this.group.position.copy(this.basePos);
    scene.add(this.group);
  }

  update(dt, t) {
    if (this.cooldown > 0) {
      this.cooldown -= dt;
      if (this.cooldown <= 0) {
        this.group.visible = true;
      }
      return;
    }
    this.spin += dt * 1.6;
    this.box.rotation.y = this.spin;
    this.box.rotation.x = Math.sin(t * 1.1 + this.index) * 0.22;
    this.ring.rotation.z = this.spin * 1.4;
    const bob = Math.sin(t * 2.4 + this.index) * 0.2;
    this.group.position.copy(this.basePos).setY(this.basePos.y + bob);
    this.halo.material.opacity = 0.28 + Math.sin(t * 3 + this.index) * 0.1;
  }

  collect(rank) {
    this.cooldown = CONFIG.pickupCooldown;
    this.group.visible = false;
    return pickBalancedItem(rank);
  }
}

export class PickupField {
  constructor({ scene, track, effects }) {
    this.effects = effects;
    this.items = SPOTS.map((spot, i) => new Pickup(scene, track, spot, i));
    this.t = 0;
  }

  reset() {
    this.items.forEach((p) => {
      p.cooldown = 0;
      p.group.visible = true;
    });
  }

  update(dt, car, onCollect, rank = 1) {
    this.t += dt;
    for (const p of this.items) p.update(dt, this.t);

    if (!car || car.stunTimer > 0) return;
    const r2 = CONFIG.pickupRadius * CONFIG.pickupRadius;
    for (const p of this.items) {
      if (p.cooldown > 0 || !p.group.visible) continue;
      const dx = car.position.x - p.basePos.x;
      const dz = car.position.z - p.basePos.z;
      const dy = Math.abs(car.group.position.y - p.basePos.y);
      if (dx * dx + dz * dz < r2 && dy < 2.4) {
        const type = p.collect(rank);
        this.effects?.pickup(p.basePos, ITEM_TYPES[type].color);
        onCollect?.(type);
      }
    }
  }
}
