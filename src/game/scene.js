/**
 * game/scene.js — 렌더러·카메라·아침 조명·하늘·구름·후처리
 * 상쾌한 아침 햇살과 몽글몽글한 구름이 있는 귀여운 카트 레이싱 무대.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CONFIG } from '../config/gameConfig.js';
import { morningEnvTexture, glowTexture, toonGradient } from './textures.js';

export class SceneRig {
  constructor(canvas, { low = false } = {}) {
    this.lowQuality = low;
    // ── 렌더러 ──────────────────────────────────────────────
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !low,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this._maxPixelRatio = Math.min(window.devicePixelRatio || 1, CONFIG.maxPixelRatio);
    this.renderer.setPixelRatio(low ? 0.7 : this._maxPixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = !low;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.qualityStep = low ? 3 : 0;

    // ── 씬 (상쾌한 아침 하늘) ───────────────────────────────
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x8cd8ff);
    this.scene.fog = new THREE.FogExp2(0xdcf3ff, CONFIG.fogDensity);

    // ── 카메라 ────────────────────────────────────────────
    this.camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.1, 4200);
    this.camera.position.set(0, 4, -12);

    this._buildEnvironment();
    this._buildSky();
    this._buildClouds();
    this._buildLights();
    if (!low) this._buildPost();
  }

  _buildEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const tex = morningEnvTexture();
    this.envMap = pmrem.fromEquirectangular(tex).texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = 0.75;
    tex.dispose();
    pmrem.dispose();
  }

  _buildSky() {
    // 맑은 아침 하늘 그라데이션 돔
    const geo = new THREE.SphereGeometry(2600, 32, 24);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color(0x3f9fff) },
        mid: { value: new THREE.Color(0x98dcff) },
        horizon: { value: new THREE.Color(0xfff1c9) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 top;
        uniform vec3 mid;
        uniform vec3 horizon;
        varying vec3 vWorld;
        void main() {
          float h = normalize(vWorld).y;
          float t = clamp(h * 1.35, 0.0, 1.0);
          vec3 col = mix(mid, top, smoothstep(0.0, 0.85, t));
          float band = exp(-pow(max(h, 0.0) * 5.2, 2.0));
          col = mix(col, horizon, band * 0.88);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.frustumCulled = false;
    this.scene.add(sky);

    // 따스한 아침 태양 + 후광
    const sun = new THREE.Mesh(
      new THREE.SphereGeometry(56, 32, 24),
      new THREE.MeshBasicMaterial({ color: 0xfff8d6, fog: false })
    );
    sun.position.set(760, 520, -1100);
    this.scene.add(sun);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xffe49e,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    halo.position.copy(sun.position);
    halo.scale.setScalar(460);
    this.scene.add(halo);

    // 원경 파스텔 초록 언덕 실루엣
    this._buildFarHills();
  }

  _buildFarHills() {
    const grad = toonGradient();
    const colors = [0x8ee27a, 0x76d668, 0xa2eb8d];
    const geo = new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const perColor = 12;
    const dummy = new THREE.Object3D();

    // 색상별 InstancedMesh 3개(3 draw call)로 원경 언덕 36개를 처리
    colors.forEach((color, ci) => {
      const mat = new THREE.MeshToonMaterial({ color, gradientMap: grad, fog: true });
      const inst = new THREE.InstancedMesh(geo, mat, perColor);
      inst.frustumCulled = false;
      for (let i = 0; i < perColor; i++) {
        const idx = ci * perColor + i;
        const a = (idx / 36) * Math.PI * 2 + (Math.random() - 0.5) * 0.08;
        const r = 1080 + Math.random() * 280;
        const w = 160 + Math.random() * 140;
        const h = 70 + Math.random() * 110;
        dummy.position.set(Math.cos(a) * r, -10, Math.sin(a) * r);
        dummy.rotation.set(0, Math.random() * Math.PI, 0);
        dummy.scale.set(w, h, w * (0.75 + Math.random() * 0.4));
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.scene.add(inst);
    });
  }

  _buildClouds() {
    const cloudMat = new THREE.MeshToonMaterial({
      color: 0xffffff,
      gradientMap: toonGradient(),
      fog: false,
    });
    const puffGeo = new THREE.SphereGeometry(1, 12, 10);

    const specs = [];
    let total = 0;
    for (let i = 0; i < 20; i++) {
      const angle = (i / 20) * Math.PI * 2 + Math.random() * 0.2;
      const dist = 360 + Math.random() * 680;
      const cx = Math.cos(angle) * dist;
      const cy = 115 + Math.random() * 130;
      const cz = Math.sin(angle) * dist;
      const rotY = Math.random() * Math.PI * 2;
      const puffs = 4 + Math.floor(Math.random() * 3);
      const items = [];
      for (let j = 0; j < puffs; j++) {
        const r = 14 + Math.random() * 14;
        items.push({
          ox: (j - puffs / 2) * 16 + (Math.random() - 0.5) * 6,
          oy: (Math.random() - 0.3) * 6,
          oz: (Math.random() - 0.5) * 10,
          sx: r * 1.25,
          sy: r * 0.85,
          sz: r,
        });
      }
      specs.push({ cx, cy, cz, rotY, items });
      total += items.length;
    }

    const inst = new THREE.InstancedMesh(puffGeo, cloudMat, total);
    inst.frustumCulled = false;
    const dummy = new THREE.Object3D();
    let n = 0;
    for (const s of specs) {
      const cos = Math.cos(s.rotY);
      const sin = Math.sin(s.rotY);
      for (const it of s.items) {
        dummy.position.set(s.cx + it.ox * cos + it.oz * sin, s.cy + it.oy, s.cz - it.ox * sin + it.oz * cos);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.set(it.sx, it.sy, it.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(n++, dummy.matrix);
      }
    }
    inst.count = n;
    inst.instanceMatrix.needsUpdate = true;
    this.scene.add(inst);
  }

  _buildLights() {
    // 따뜻한 아침 태양광(그림자 방향)
    this.moonLight = new THREE.DirectionalLight(0xfff3d4, 2.25);
    this.moonLight.position.set(95, 130, -85);
    this.moonLight.castShadow = !this.lowQuality;
    this.moonLight.shadow.mapSize.set(CONFIG.shadowMapSize, CONFIG.shadowMapSize);
    const cam = 52;
    this.moonLight.shadow.camera.left = -cam;
    this.moonLight.shadow.camera.right = cam;
    this.moonLight.shadow.camera.top = cam;
    this.moonLight.shadow.camera.bottom = -cam;
    this.moonLight.shadow.camera.near = 1;
    this.moonLight.shadow.camera.far = 320;
    this.moonLight.shadow.bias = -0.0005;
    this.moonLight.shadow.normalBias = 0.06;
    this.moonLight.shadow.camera.updateProjectionMatrix();
    this.scene.add(this.moonLight);
    this.scene.add(this.moonLight.target);

    // 맑은 하늘/연두 초원 환경광
    this.hemi = new THREE.HemisphereLight(0xbbe8ff, 0x76d666, 1.45);
    this.scene.add(this.hemi);

    // 부드러운 반대편 반사광
    this.fill = new THREE.DirectionalLight(0xbbe4ff, 0.55);
    this.fill.position.set(-100, 50, 120);
    this.scene.add(this.fill);

    this.ambient = new THREE.AmbientLight(0xe4f5ff, 0.65);
    this.scene.add(this.ambient);
  }

  _buildPost() {
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(window.innerWidth, window.innerHeight);

    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(
      // 블룸은 반해상도로 계산 (화면 전체 픽셀 수 1/4 — 육안 차이 거의 없음)
      new THREE.Vector2(Math.max(1, Math.round(window.innerWidth / 2)), Math.max(1, Math.round(window.innerHeight / 2))),
      CONFIG.bloomStrength,
      CONFIG.bloomRadius,
      CONFIG.bloomThreshold
    );
    this.composer.addPass(this.bloom);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  /** 그림자 카메라가 플레이어를 따라가도록 */
  followShadow(target) {
    this.moonLight.position.set(target.x + 85, target.y + 120, target.z - 75);
    this.moonLight.target.position.copy(target);
    this.moonLight.target.updateMatrixWorld();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const pr = this.qualityStep >= 1 ? 1 : this._maxPixelRatio;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.composer?.setPixelRatio(pr);
    this.composer?.setSize(w, h);
  }

  /** 남은 품질 단계가 있는지 */
  hasMoreQualitySteps() {
    return this.qualityStep < 3;
  }

  /**
   * 성능이 부족할 때 단계적으로 품질을 낮춘다.
   * 1단계: 해상도 상한 → 1.0 / 2단계: 실시간 그림자 끔 / 3단계: 블룸(후처리) 끔
   */
  lowerQuality() {
    if (this.qualityStep >= 3) return false;
    this.qualityStep += 1;
    if (this.qualityStep === 1) {
      this.renderer.setPixelRatio(1);
      this.composer?.setPixelRatio(1);
      this.composer?.setSize(window.innerWidth, window.innerHeight);
    } else if (this.qualityStep === 2) {
      this.renderer.shadowMap.enabled = false;
      if (this.moonLight) this.moonLight.castShadow = false;
    } else if (this.qualityStep === 3) {
      this.composer = null;
      this.lowQuality = true;
    }
    return true;
  }

  render(dt) {
    if (this.lowQuality || !this.composer) this.renderer.render(this.scene, this.camera);
    else this.composer.render(dt);
  }
}
