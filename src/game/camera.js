/**
 * game/camera.js — 1인칭 / 3인칭 카메라 리그 (C 키 전환)
 * 속도에 따른 FOV, 부드러운 추적, 코너 롤, 부스트/피격 흔들림.
 * 1인칭은 차체 앞 범퍼 시점(시야를 가리지 않음), 3인칭은 추적 시점.
 */
import * as THREE from 'three';

export class CameraRig {
  constructor(camera, car) {
    this.camera = camera;
    this.car = car;
    this.mode = 'third';
    this.position = new THREE.Vector3();
    this.lookAt = new THREE.Vector3();
    this.shake = 0;
    this.baseFov = 74;
    this._smoothY = 0;
    this._initialized = false;
  }

  toggle() {
    this.mode = this.mode === 'first' ? 'third' : 'first';
    this._initialized = false;
    return this.mode;
  }

  setMode(mode) {
    this.mode = mode;
    this._initialized = false;
  }

  addShake(amount) {
    this.shake = Math.min(1.4, this.shake + amount);
  }

  update(dt, speedRatio = 0) {
    const car = this.car;
    const forward = new THREE.Vector3(Math.sin(car.yaw), 0, Math.cos(car.yaw));
    const pos = car.group.position;
    const first = this.mode === 'first';

    // 1인칭에서는 차체 비주얼을 통째로 숨긴다(전조등 스포트는 group에 남아 계속 켜짐)
    if (car.visuals) car.visuals.visible = !first;

    const targetFov = this.baseFov + Math.min(12, speedRatio * 10) + (car.isBoosting ? 4 : 0) + (car.airborne ? 4.5 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 3);
    this.camera.updateProjectionMatrix();

    if (first) {
      const desired = pos.clone().add(new THREE.Vector3(0, 1.05, 0)).addScaledVector(forward, 2.35);
      const look = pos.clone().add(new THREE.Vector3(0, 0.8, 0)).addScaledVector(forward, 52);
      if (!this._initialized) {
        this.camera.position.copy(desired);
        this.lookAt.copy(look);
        this._initialized = true;
      }
      this.camera.position.lerp(desired, 1 - Math.exp(-16 * dt));
      this.lookAt.lerp(look, 1 - Math.exp(-12 * dt));
      this.camera.lookAt(this.lookAt);
      this.camera.rotateZ(car.steerSmooth * -0.03);
    } else {
      const back = 6.9 + speedRatio * 0.9;
      if (!this._initialized) this._smoothY = pos.y;
      // 공중에서는 카메라가 차를 놓치지 않게 높이 추적을 조금 빠르게 한다
      this._smoothY += (pos.y - this._smoothY) * (1 - Math.exp(-(car.airborne ? 15 : 10) * dt));
      const smoothPos = new THREE.Vector3(pos.x, this._smoothY, pos.z);

      const desired = smoothPos.clone().add(new THREE.Vector3(0, 3.05, 0)).addScaledVector(forward, -back);
      desired.addScaledVector(new THREE.Vector3(Math.cos(car.yaw), 0, -Math.sin(car.yaw)), car.steerSmooth * -0.75);
      const look = smoothPos.clone().add(new THREE.Vector3(0, 1.35, 0)).addScaledVector(forward, 11.5);

      if (!this._initialized) {
        this.camera.position.copy(desired);
        this.lookAt.copy(look);
        this._initialized = true;
      }
      this.camera.position.lerp(desired, 1 - Math.exp(-9.5 * dt));
      this.lookAt.lerp(look, 1 - Math.exp(-12.5 * dt));
      this.camera.lookAt(this.lookAt);
      this.camera.rotateZ(car.steerSmooth * -0.018);
    }

    // 흔들림
    if (this.shake > 0.001) {
      this.shake *= Math.pow(0.08, dt);
      const s = this.shake;
      this.camera.position.x += (Math.random() - 0.5) * s * 0.6;
      this.camera.position.y += (Math.random() - 0.5) * s * 0.4;
      this.camera.rotation.z += (Math.random() - 0.5) * s * 0.02;
    } else {
      this.shake = 0;
    }
  }
}
