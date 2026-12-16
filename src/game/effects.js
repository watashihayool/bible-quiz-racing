/**
 * game/effects.js — 파티클·폭발·부스트 연출
 * 하나의 Points 풀을 공유해 드로우콜을 아끼고, 셰이더로 크기/투명도/색을 제어한다.
 */
import * as THREE from 'three';
import { glowTexture } from './textures.js';

const MAX_PARTICLES = 900;

export class Effects {
  constructor(scene) {
    this.scene = scene;

    const geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.colors = new Float32Array(MAX_PARTICLES * 3);
    this.sizes = new Float32Array(MAX_PARTICLES);
    this.alphas = new Float32Array(MAX_PARTICLES);
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('pcolor', new THREE.BufferAttribute(this.colors, 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(this.sizes, 1));
    geometry.setAttribute('alpha', new THREE.BufferAttribute(this.alphas, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: glowTexture() },
        scale: { value: window.innerHeight / 2 },
      },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute float alpha;
        attribute vec3 pcolor;
        varying float vAlpha;
        varying vec3 vColor;
        uniform float scale;
        void main() {
          vAlpha = alpha;
          vColor = pcolor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / max(-mv.z, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec4 tex = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(vColor, 1.0) * tex * vAlpha;
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);

    this.particles = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        alive: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        size: 1,
        color: new THREE.Color(),
        gravity: 0,
        drag: 0.98,
        grow: 0,
      });
    }
    this.cursor = 0;

    // 폭발 충격파 링 풀
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.7, 1, 48);
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: 0xffb066,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        })
      );
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      scene.add(m);
      this.rings.push({ mesh: m, t: 0, active: false });
    }

    // 폭발 섬광
    this.flash = new THREE.PointLight(0xff8a3c, 0, 60, 2);
    scene.add(this.flash);
    this.flashTime = 0;

    // 부스트 3D 충격파 링 풀 (진행 방향에 수직인 토러스가 퍼져 나간다)
    this.boostRings = [];
    const boostRingGeo = new THREE.TorusGeometry(1, 0.085, 8, 26);
    for (let i = 0; i < 5; i++) {
      const mesh = new THREE.Mesh(
        boostRingGeo,
        new THREE.MeshBasicMaterial({
          color: 0x9be8ff,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        })
      );
      mesh.visible = false;
      scene.add(mesh);
      this.boostRings.push({ mesh, t: 0, active: false });
    }
    this._boostRingCursor = 0;
    this._zAxis = new THREE.Vector3(0, 0, 1);

    // 폭발 3D 파편 풀 — 점 파티클과 달리 실제 입체 조각이 튀어 오른다
    this.debris = [];
    const debrisGeo = new THREE.BoxGeometry(0.44, 0.28, 0.58);
    const debrisColors = [0xff8a33, 0xffd08a, 0x8a93a8, 0xff3b2f];
    for (let i = 0; i < 20; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: debrisColors[i % debrisColors.length], transparent: true, toneMapped: false });
      const mesh = new THREE.Mesh(debrisGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.debris.push({
        mesh,
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        t: 0,
        life: 1,
        active: false,
      });
    }

    this._tmpColor = new THREE.Color();
    this._tmpPos = new THREE.Vector3();
    this._tmpVel = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
    this._aliveCount = 0;
  }

  _spawn(pos, vel, life, size, color, { gravity = 0, drag = 0.98, grow = 0 } = {}) {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    p.alive = true;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.life = life;
    p.maxLife = life;
    p.size = size;
    p.color.set(color);
    p.gravity = gravity;
    p.drag = drag;
    p.grow = grow;
  }

  /** 부스트 꼬리 — 매 프레임 조금씩 */
  boostTrail(position, forward, color = 0x5ce9ff) {
    const pos = this._tmpPos;
    const vel = this._tmpVel;
    for (let i = 0; i < 3; i++) {
      pos.copy(position).addScaledVector(forward, -2.1);
      pos.x += (Math.random() - 0.5) * 0.7;
      pos.y += 0.25 + Math.random() * 0.2;
      pos.z += (Math.random() - 0.5) * 0.7;
      vel.copy(forward).multiplyScalar(-8 - Math.random() * 5);
      vel.x += (Math.random() - 0.5) * 1.2;
      vel.y += (Math.random() - 0.5) * 0.6;
      this._spawn(pos, vel, 0.35 + Math.random() * 0.3, 0.55, i === 0 ? 0xffd08a : color, { drag: 0.94, grow: 1.2 });
    }
  }

  /** 부스트 3D 충격파 — 차 뒤에서 링이 퍼져 나가 속도감을 만든다 */
  boostRing(position, forward, color = 0x9be8ff) {
    const r = this.boostRings[this._boostRingCursor++ % this.boostRings.length];
    if (!r) return;
    r.active = true;
    r.t = 0;
    r.mesh.visible = true;
    r.mesh.position.copy(position).addScaledVector(forward, 2.3);
    r.mesh.position.y += 0.5;
    r.mesh.quaternion.setFromUnitVectors(this._zAxis, forward);
    r.mesh.scale.setScalar(0.55);
    r.mesh.material.color.setHex(color);
    r.mesh.material.opacity = 0.85;
  }

  /** 오프로드 먼지 */
  dust(position, forward) {
    if (Math.random() > 0.55) return;
    const pos = this._tmpPos.copy(position);
    pos.y += 0.15;
    this._tmpVel.set((Math.random() - 0.5) * 2, 0.8 + Math.random(), (Math.random() - 0.5) * 2)
      .addScaledVector(forward, -3);
    this._spawn(pos, this._tmpVel, 0.9, 0.9, 0x8a93a8, { gravity: -0.6, drag: 0.96, grow: 2.2 });
  }

  /** 점프대 착지 — 둥글게 퍼지는 먼지 + 수평 충격파 링 */
  landing(position, color = 0xdfe9ff) {
    const pos = this._tmpPos.copy(position);
    pos.y += 0.14;
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + Math.random() * 0.4;
      const speed = 3 + Math.random() * 5.5;
      this._tmpVel.set(Math.cos(a) * speed, 0.5 + Math.random() * 1.8, Math.sin(a) * speed);
      this._spawn(pos, this._tmpVel, 0.45 + Math.random() * 0.4, 0.85, color, {
        gravity: -1.6,
        drag: 0.92,
        grow: 2.6,
      });
    }
    for (let i = 0; i < 8; i++) {
      this._tmpDir.set(Math.random() - 0.5, 0.2 + Math.random() * 0.5, Math.random() - 0.5).normalize();
      this._tmpVel.copy(this._tmpDir).multiplyScalar(2 + Math.random() * 4);
      this._spawn(pos, this._tmpVel, 0.6 + Math.random() * 0.4, 1.2, 0xfff3c4, { gravity: 0.4, drag: 0.95, grow: 2.0 });
    }
    const ring = this.rings.find((r) => !r.active) || this.rings[0];
    ring.active = true;
    ring.t = 0;
    ring.mesh.position.copy(position);
    ring.mesh.position.y += 0.14;
    ring.mesh.visible = true;
    ring.mesh.scale.setScalar(0.3);
    ring.mesh.material.color.setHex(color);
  }

  /** 자동차 폭발 */
  explosion(position) {
    const base = this._tmpPos.copy(position);
    base.y += 0.8;
    const palette = [0xffd08a, 0xff8a33, 0xff3b2f, 0x66e8ff, 0xffffff];
    for (let i = 0; i < 130; i++) {
      const dir = this._tmpDir.set(Math.random() - 0.5, Math.random() * 0.95, Math.random() - 0.5).normalize();
      const speed = 4 + Math.random() * 16;
      this._tmpVel.copy(dir).multiplyScalar(speed);
      this._tmpVel.y += 3 + Math.random() * 6;
      this._spawn(
        base,
        this._tmpVel,
        0.7 + Math.random() * 0.9,
        0.8 + Math.random() * 1.6,
        palette[(Math.random() * palette.length) | 0],
        { gravity: -9.8, drag: 0.965, grow: 2.4 }
      );
    }
    // 연기
    for (let i = 0; i < 26; i++) {
      this._tmpDir.set(Math.random() - 0.5, Math.random() * 0.4, Math.random() - 0.5).normalize();
      this._tmpVel.copy(this._tmpDir).multiplyScalar(2 + Math.random() * 4);
      this._spawn(
        base,
        this._tmpVel,
        1.6 + Math.random(),
        1.8 + Math.random() * 2,
        0x4c5266,
        { gravity: 0.4, drag: 0.94, grow: 3.5 }
      );
    }
    const ring = this.rings.find((r) => !r.active) || this.rings[0];
    ring.active = true;
    ring.t = 0;
    ring.mesh.position.copy(position);
    ring.mesh.position.y += 0.12;
    ring.mesh.visible = true;
    ring.mesh.scale.setScalar(0.4);

    this.flash.position.copy(position);
    this.flash.position.y += 2;
    this.flash.intensity = 900;
    this.flashTime = 0.5;

    // 3D 파편 — 회전하며 튀어 오르는 입체 조각
    for (const d of this.debris) {
      if (d.active) continue;
      d.active = true;
      d.t = 0;
      d.life = 0.8 + Math.random() * 0.7;
      d.mesh.visible = true;
      d.mesh.position.copy(base);
      d.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      d.mesh.scale.setScalar(0.7 + Math.random() * 0.9);
      d.mesh.material.opacity = 1;
      d.vel.set((Math.random() - 0.5) * 15, 5 + Math.random() * 11, (Math.random() - 0.5) * 15);
      d.spin.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
    }
  }

  /** 아이템 획득 반짝임 */
  pickup(position, color) {
    const pos = this._tmpPos.copy(position);
    pos.y += 1.1;
    for (let i = 0; i < 26; i++) {
      this._tmpDir.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize();
      this._tmpVel.copy(this._tmpDir).multiplyScalar(3 + Math.random() * 6);
      this._spawn(
        pos,
        this._tmpVel,
        0.5 + Math.random() * 0.4,
        0.7,
        color,
        { gravity: -2, drag: 0.95, grow: 1.5 }
      );
    }
  }

  update(dt) {
    let alive = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      const i3 = i * 3;
      if (!p.alive) {
        if (this._aliveCount > 0 && this.alphas[i] !== 0) {
          this.alphas[i] = 0;
          this.sizes[i] = 0;
        }
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.alive = false;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        continue;
      }
      alive++;
      p.vel.y += p.gravity * dt;
      p.vel.multiplyScalar(Math.pow(p.drag, dt * 60));
      p.pos.addScaledVector(p.vel, dt);
      p.size += p.grow * dt;

      const t = p.life / p.maxLife;
      this.positions[i3] = p.pos.x;
      this.positions[i3 + 1] = p.pos.y;
      this.positions[i3 + 2] = p.pos.z;
      this.colors[i3] = p.color.r;
      this.colors[i3 + 1] = p.color.g;
      this.colors[i3 + 2] = p.color.b;
      this.sizes[i] = p.size;
      this.alphas[i] = Math.min(1, t * 1.6) * 0.85;
    }

    // 살아있는 파티클이 없으면 GPU 업로드를 건너뛴다
    if (alive > 0 || this._aliveCount > 0) {
      this.points.geometry.attributes.position.needsUpdate = true;
      this.points.geometry.attributes.pcolor.needsUpdate = true;
      this.points.geometry.attributes.size.needsUpdate = true;
      this.points.geometry.attributes.alpha.needsUpdate = true;
    }
    this._aliveCount = alive;

    for (const r of this.rings) {
      if (!r.active) continue;
      r.t += dt;
      const k = r.t / 0.7;
      r.mesh.scale.setScalar(0.4 + k * 9);
      r.mesh.material.opacity = Math.max(0, 1 - k);
      if (k >= 1) {
        r.active = false;
        r.mesh.visible = false;
      }
    }

    if (this.flashTime > 0) {
      this.flashTime -= dt;
      this.flash.intensity = Math.max(0, this.flash.intensity * Math.pow(0.02, dt));
    } else {
      this.flash.intensity = 0;
    }

    // 부스트 충격파 링
    for (const r of this.boostRings) {
      if (!r.active) continue;
      r.t += dt;
      const k = r.t / 0.42;
      r.mesh.scale.setScalar(0.55 + k * 3.1);
      r.mesh.material.opacity = Math.max(0, 0.85 * (1 - k));
      if (k >= 1) {
        r.active = false;
        r.mesh.visible = false;
      }
    }

    // 폭발 파편
    for (const d of this.debris) {
      if (!d.active) continue;
      d.t += dt;
      const k = d.t / d.life;
      if (k >= 1) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      d.vel.y -= 22 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.rotation.x += d.spin.x * dt;
      d.mesh.rotation.y += d.spin.y * dt;
      d.mesh.rotation.z += d.spin.z * dt;
      d.mesh.material.opacity = Math.max(0, 1 - Math.pow(k, 2));
    }
  }
}
