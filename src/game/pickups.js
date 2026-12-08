/**
 * game/pickups.js — 트랙 위 아이템 상자
 * 네온 큐브 + 회전 링 + 빛기둥. 획득하면 잠시 사라졌다가 다른 아이템으로 재등장.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CONFIG } from '../config/gameConfig.js';
import { ITEM_TYPES, ITEM_KEYS } from './items.js';
import { glowTexture } from './textures.js';

const SPOTS = [
  { u: 0.055, lat: -5.5 },
  { u: 0.14, lat: 5.5 },
  { u: 0.27, lat: 0 },
  { u: 0.38, lat: -6 },
  { u: 0.47, lat: 5.5 },
  { u: 0.6, lat: -2.5 },
  { u: 0.71, lat: 6 },
  { u: 0.82, lat: -5.5 },
  { u: 0.9, lat: 2.5 },
];

class Pickup {
  constructor(scene, track, spot, index) {
    this.track = track;
    this.spot = spot;
    this.index = index;
    this.type = ITEM_KEYS[index % ITEM_KEYS.length];
    this.cooldown = 0;
    this.spin = Math.random() * Math.PI * 2;

    const def = ITEM_TYPES[this.type];
    this.group = new THREE.Group();
    this.group.name = `pickup:${this.type}:${index}`;

    this.boxMat = new THREE.MeshStandardMaterial({
      color: 0x101828,
      emissive: new THREE.Color(def.color),
      emissiveIntensity: 1.35,
      metalness: 0.6,
      roughness: 0.25,
      transparent: true,
      opacity: 0.92,
    });
    this.box = new THREE.Mesh(new RoundedBoxGeometry(1.05, 1.05, 1.05, 4, 0.14), this.boxMat);
    this.box.castShadow = true;
    this.group.add(this.box);

    this.edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.1, 1.1, 1.1)),
      new THREE.LineBasicMaterial({ color: def.color, toneMapped: false })
    );
    this.group.add(this.edges);

    this.ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.15, 0.05, 8, 40),
      new THREE.MeshBasicMaterial({ color: def.color, toneMapped: false })
    );
    this.ring.rotation.x = Math.PI / 2;
    this.group.add(this.ring);

    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.25, 1.6, 9, 20, 1, true),
      new THREE.MeshBasicMaterial({
        map: glowTexture(),
        color: def.color,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
    );
    this.beam.position.y = 4.2;
    this.group.add(this.beam);

    this.halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: def.color,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.halo.scale.setScalar(6);
    this.group.add(this.halo);

    this.basePos = track.pointAt(spot.u, spot.lat, 1.55);
    this.group.position.copy(this.basePos);
    scene.add(this.group);
  }

  setType(type) {
    this.type = type;
    const def = ITEM_TYPES[type];
    this.boxMat.emissive.set(def.color);
    this.edges.material.color.set(def.color);
    this.ring.material.color.set(def.color);
    this.beam.material.color.set(def.color);
    this.halo.material.color.set(def.color);
  }

  update(dt, t) {
    if (this.cooldown > 0) {
      this.cooldown -= dt;
      if (this.cooldown <= 0) {
        this.group.visible = true;
        this.setType(ITEM_KEYS[(Math.random() * ITEM_KEYS.length) | 0]);
      }
      return;
    }
    this.spin += dt * 1.4;
    this.box.rotation.y = this.spin;
    this.box.rotation.x = Math.sin(t * 0.9) * 0.18;
    this.edges.rotation.copy(this.box.rotation);
    this.ring.rotation.z = this.spin * 1.6;
    const bob = Math.sin(t * 2 + this.index) * 0.22;
    this.group.position.copy(this.basePos).setY(this.basePos.y + bob);
    this.halo.material.opacity = 0.4 + Math.sin(t * 3 + this.index) * 0.12;
  }

  collect() {
    this.cooldown = CONFIG.pickupCooldown;
    this.group.visible = false;
    return this.type;
  }
}

export class PickupField {
  constructor({ scene, track, effects }) {
    this.effects = effects;
    this.items = SPOTS.map((spot, i) => new Pickup(scene, track, spot, i));
    this.t = 0;
  }

  reset() {
    this.items.forEach((p, i) => {
      p.cooldown = 0;
      p.group.visible = true;
      p.setType(ITEM_KEYS[(i + 1) % ITEM_KEYS.length]);
    });
  }

  update(dt, car, onCollect) {
    this.t += dt;
    for (const p of this.items) p.update(dt, this.t);

    if (!car || car.stunTimer > 0) return;
    for (const p of this.items) {
      if (p.cooldown > 0 || !p.group.visible) continue;
      const dx = car.position.x - p.basePos.x;
      const dz = car.position.z - p.basePos.z;
      if (dx * dx + dz * dz < CONFIG.pickupRadius * CONFIG.pickupRadius) {
        const type = p.collect();
        this.effects?.pickup(p.basePos, ITEM_TYPES[type].color);
        onCollect?.(type);
      }
    }
  }
}
