/**
 * game/scene.js — 렌더러·카메라·조명·하늘·후처리(블룸)
 * "고품질" 인상의 절반은 여기서 나온다: ACES 톤매핑, 야간 안개,
 * 네온 블룸, 달빛 그림자(차량 추종), 반사용 환경맵.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CONFIG, PALETTE } from '../config/gameConfig.js';
import { nightEnvTexture, glowTexture } from './textures.js';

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
    this.renderer.setPixelRatio(low ? 0.7 : Math.min(window.devicePixelRatio || 1, CONFIG.maxPixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.renderer.shadowMap.enabled = !low;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // ── 씬 ────────────────────────────────────────────────
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05070f);
    this.scene.fog = new THREE.FogExp2(0x0a1024, 0.00145);

    // ── 카메라 ────────────────────────────────────────────
    this.camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.1, 4200);
    this.camera.position.set(0, 4, -12);

    this._buildEnvironment();
    this._buildSky();
    this._buildLights();
    if (!low) this._buildPost();
  }

  _buildEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const tex = nightEnvTexture();
    this.envMap = pmrem.fromEquirectangular(tex).texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = 0.9;
    tex.dispose();
    pmrem.dispose();
  }

  _buildSky() {
    // 그라데이션 하늘 돔
    const geo = new THREE.SphereGeometry(2600, 32, 24);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color(0x03040a) },
        mid: { value: new THREE.Color(0x0c1130) },
        horizon: { value: new THREE.Color(0x2a1150) },
        glow: { value: new THREE.Color(0x3ef2ff) },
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
        uniform vec3 glow;
        varying vec3 vWorld;
        void main() {
          float h = normalize(vWorld).y;
          float t = clamp(h * 1.4, 0.0, 1.0);
          vec3 col = mix(mid, top, smoothstep(0.0, 0.85, t));
          float band = exp(-pow((h - 0.015) * 9.0, 2.0));
          col = mix(col, horizon, band * 0.85);
          // 지평선 근처 시안 네온
          float horizonLine = exp(-pow(h * 26.0, 2.0));
          col += glow * horizonLine * 0.12;
          // 미세 그라데이션 노이즈
          float dither = fract(sin(dot(vWorld.xz, vec2(12.9898, 78.233))) * 43758.5453) * 0.012;
          gl_FragColor = vec4(col + dither, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.frustumCulled = false;
    this.scene.add(sky);

    // 별
    const starCount = 1600;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 1800 + Math.random() * 500;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.92); // 위쪽 반구
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi) + 120;
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xcfe4ff,
      size: 2.2,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      fog: false,
    });
    this.stars = new THREE.Points(starGeo, starMat);
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);

    // 달 + 후광
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(46, 32, 24),
      new THREE.MeshBasicMaterial({ color: 0xeef5ff, fog: false })
    );
    moon.position.set(-760, 620, -1250);
    this.scene.add(moon);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0x9fc8ff,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    halo.position.copy(moon.position);
    halo.scale.setScalar(380);
    this.scene.add(halo);

    // 지평선 도시 실루엣(원경)
    this._buildFarSkyline();
  }

  _buildFarSkyline() {
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0x0a1024, fog: false });
    const count = 90;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.02;
      const r = 1150 + Math.random() * 260;
      const h = 60 + Math.random() * 220;
      dummy.position.set(Math.cos(a) * r, h / 2 - 20, Math.sin(a) * r);
      dummy.scale.set(40 + Math.random() * 60, h, 40 + Math.random() * 60);
      dummy.rotation.y = Math.random() * Math.PI;
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);

    // 원경 네온 점
    const dotCount = 260;
    const pos = new Float32Array(dotCount * 3);
    const col = new Float32Array(dotCount * 3);
    const c = new THREE.Color();
    for (let i = 0; i < dotCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 1120 + Math.random() * 220;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 10 + Math.random() * 160;
      pos[i * 3 + 2] = Math.sin(a) * r;
      c.setHex(Math.random() > 0.5 ? PALETTE.cyan : PALETTE.magenta);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.PointsMaterial({
      size: 9,
      vertexColors: true,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    group.add(new THREE.Points(g, m));
    this.scene.add(group);
  }

  _buildLights() {
    // 달빛(그림자 방향)
    this.moonLight = new THREE.DirectionalLight(0xb6cfff, 2.6);
    this.moonLight.position.set(-90, 120, -60);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(CONFIG.shadowMapSize, CONFIG.shadowMapSize);
    const cam = 70;
    this.moonLight.shadow.camera.left = -cam;
    this.moonLight.shadow.camera.right = cam;
    this.moonLight.shadow.camera.top = cam;
    this.moonLight.shadow.camera.bottom = -cam;
    this.moonLight.shadow.camera.near = 1;
    this.moonLight.shadow.camera.far = 420;
    this.moonLight.shadow.bias = 0;
    this.moonLight.shadow.normalBias = 0.06;
    this.moonLight.shadow.camera.updateProjectionMatrix();
    this.scene.add(this.moonLight);
    this.scene.add(this.moonLight.target);

    // 하늘/지면 환경광
    this.hemi = new THREE.HemisphereLight(0x6f8cff, 0x161c2e, 1.25);
    this.scene.add(this.hemi);

    // 네온 도시의 색 번짐을 흉내내는 낮은 강도의 보조광
    this.fill = new THREE.DirectionalLight(0xff5fb4, 0.7);
    this.fill.position.set(120, 45, 140);
    this.scene.add(this.fill);

    this.ambient = new THREE.AmbientLight(0x243a66, 1.3);
    this.scene.add(this.ambient);

    // 시작 지점 근처 실제 광원 몇 개(블룸만으로는 부족한 근접 조명)
    const gateLightA = new THREE.PointLight(0x3ef2ff, 55, 55, 2);
    gateLightA.position.set(12, 7, 4);
    this.scene.add(gateLightA);
    const gateLightB = new THREE.PointLight(0xff3ea5, 40, 45, 2);
    gateLightB.position.set(-12, 6, -6);
    this.scene.add(gateLightB);
  }

  _buildPost() {
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(window.innerWidth, window.innerHeight);

    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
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
    this.moonLight.position.set(target.x - 85, target.y + 115, target.z - 55);
    this.moonLight.target.position.copy(target);
    this.moonLight.target.updateMatrixWorld();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.maxPixelRatio));
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  /** 성능이 부족할 때 해상도만 낮춘다(50fps 미만 지속 시 1회) */
  lowerQuality() {
    const pr = this.renderer.getPixelRatio();
    if (pr <= 1) return false;
    this.renderer.setPixelRatio(1);
    this.composer.setPixelRatio(1);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    return true;
  }

  render(dt) {
    if (this.lowQuality || !this.composer) this.renderer.render(this.scene, this.camera);
    else this.composer.render(dt);
  }
}
