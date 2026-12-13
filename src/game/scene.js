/**
 * game/scene.js — 렌더러·카메라·조명·하늘·구름·후처리
 * 테마(themes.js)에 따라 아침 초원 / 황금 사막 / 별빛 밤하늘의 분위기를 만든다.
 * 테마는 게임 중에도 applyTheme() 으로 바꿀 수 있다(대기실·시작 화면에서 선택).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CONFIG } from '../config/gameConfig.js';
import { morningEnvTexture, glowTexture, toonGradient } from './textures.js';
import { getTheme } from './themes.js';

/** 그룹 안의 지오메트리/머티리얼만 정리(공유 텍스처는 재사용하므로 건드리지 않는다) */
function disposeGroup(group) {
  if (!group) return;
  group.traverse((o) => {
    if (o.geometry) o.geometry.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) m.dispose?.();
  });
  group.parent?.remove(group);
}

export class SceneRig {
  constructor(canvas, { low = false, theme = getTheme() } = {}) {
    this.lowQuality = low;
    this.theme = theme;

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
    this.renderer.toneMappingExposure = theme.exposure ?? 1.18;
    this.renderer.shadowMap.enabled = !low;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.qualityStep = low ? 3 : 0;

    // ── 씬 ─────────────────────────────────────────────────
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(theme.sky.mid);
    this.scene.fog = new THREE.FogExp2(theme.fog.color, theme.fog.density);

    // ── 카메라 ────────────────────────────────────────────
    this.camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.1, 4200);
    this.camera.position.set(0, 4, -12);

    this._buildEnvironment();
    this._buildSky();
    this._buildClouds();
    this._buildStars();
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
    const t = this.theme;
    // 하늘 그라데이션 돔 (테마 색은 applyTheme 에서 uniform 으로 갱신)
    const geo = new THREE.SphereGeometry(2600, 32, 24);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color(t.sky.top) },
        mid: { value: new THREE.Color(t.sky.mid) },
        horizon: { value: new THREE.Color(t.sky.horizon) },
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
    this.sky = sky;
    this.skyMat = mat;

    // 해 또는 달 + 후광
    const sunMat = new THREE.MeshBasicMaterial({ color: t.sun.color, fog: false });
    const sun = new THREE.Mesh(new THREE.SphereGeometry(t.sun.scale, 32, 24), sunMat);
    sun.position.set(...t.sun.position);
    this.scene.add(sun);
    this.sun = sun;

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: t.sun.halo,
        transparent: true,
        opacity: t.sun.haloOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    halo.position.copy(sun.position);
    halo.scale.setScalar(t.sun.haloScale);
    this.scene.add(halo);
    this.sunHalo = halo;

    // 원경 산/언덕 실루엣
    this._buildFarHills();
  }

  _buildFarHills() {
    if (this.farHills) {
      disposeGroup(this.farHills);
      this.farHills = null;
    }
    const group = new THREE.Group();
    group.name = 'farHills';
    const grad = toonGradient();
    const colors = this.theme.farHills;
    const geo = new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const perColor = 12;
    const dummy = new THREE.Object3D();

    colors.forEach((color, ci) => {
      const mat = new THREE.MeshToonMaterial({ color, gradientMap: grad, fog: true });
      const inst = new THREE.InstancedMesh(geo, mat, perColor);
      inst.frustumCulled = false;
      for (let i = 0; i < perColor; i++) {
        const idx = ci * perColor + i;
        const a = (idx / (perColor * colors.length)) * Math.PI * 2 + (Math.random() - 0.5) * 0.08;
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
      group.add(inst);
    });
    this.scene.add(group);
    this.farHills = group;
  }

  _buildClouds() {
    this._disposeClouds();
    const t = this.theme;
    const cloudMat = new THREE.MeshToonMaterial({
      color: t.cloud.color,
      gradientMap: toonGradient(),
      fog: false,
    });
    const puffGeo = new THREE.SphereGeometry(1, 12, 10);

    const specs = [];
    let total = 0;
    const count = t.cloud.count ?? 18;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.2;
      const dist = 360 + Math.random() * 680;
      const cx = Math.cos(angle) * dist;
      const cy = (t.cloud.yMin ?? 115) + Math.random() * ((t.cloud.yMax ?? 245) - (t.cloud.yMin ?? 115));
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
    this.clouds = inst;
  }

  _disposeClouds() {
    if (!this.clouds) return;
    this.clouds.geometry?.dispose?.();
    this.clouds.material?.dispose?.();
    this.scene.remove(this.clouds);
    this.clouds = null;
  }

  /** 밤 테마: 별이 빛나는 하늘 (Points 1 draw call) */
  _buildStars() {
    this._disposeStars();
    const spec = this.theme.stars;
    if (!spec) return;
    const count = spec.count || 1200;
    const radius = spec.radius || 2000;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const tint = new THREE.Color();
    for (let i = 0; i < count; i++) {
      // 반구(위쪽)에 고르게 뿌린다
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(1 - Math.random() * 0.97);
      const y = Math.cos(phi);
      const r = radius * (0.82 + Math.random() * 0.18);
      positions[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      positions[i * 3 + 1] = Math.max(spec.minY ?? 20, y * r);
      positions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
      const warm = Math.random();
      tint.setHSL(0.55 + (warm - 0.5) * 0.18, 0.55, 0.75 + Math.random() * 0.25);
      colors[i * 3] = tint.r;
      colors[i * 3 + 1] = tint.g;
      colors[i * 3 + 2] = tint.b;
      sizes[i] = 3 + Math.random() * 7;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: glowTexture() }, scale: { value: window.innerHeight / 2 } },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute vec3 pcolor;
        varying vec3 vColor;
        uniform float scale;
        void main() {
          vColor = pcolor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / max(-mv.z, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying vec3 vColor;
        void main() {
          vec4 tex = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(vColor, 1.0) * tex;
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const stars = new THREE.Points(geo, mat);
    stars.frustumCulled = false;
    stars.renderOrder = 1;
    this.scene.add(stars);
    this.stars = stars;
  }

  _disposeStars() {
    if (!this.stars) return;
    this.stars.geometry?.dispose?.();
    this.stars.material?.dispose?.();
    this.scene.remove(this.stars);
    this.stars = null;
  }

  _buildLights() {
    const t = this.theme.lights;
    // 해/달 방향 주광(그림자)
    this.moonLight = new THREE.DirectionalLight(t.dir.color, t.dir.intensity);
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

    this.hemi = new THREE.HemisphereLight(t.hemi.sky, t.hemi.ground, t.hemi.intensity);
    this.scene.add(this.hemi);

    this.fill = new THREE.DirectionalLight(t.fill.color, t.fill.intensity);
    this.fill.position.set(-100, 50, 120);
    this.scene.add(this.fill);

    this.ambient = new THREE.AmbientLight(t.ambient.color, t.ambient.intensity);
    this.scene.add(this.ambient);
  }

  /** 테마 적용 — 조명·하늘·안개·구름·별·원경을 한 번에 갱신한다 */
  applyTheme(theme) {
    this.theme = theme;
    this.scene.background = new THREE.Color(theme.sky.mid);
    this.scene.fog = new THREE.FogExp2(theme.fog.color, theme.fog.density);
    this.renderer.toneMappingExposure = theme.exposure ?? this.renderer.toneMappingExposure;

    this.skyMat?.uniforms.top.value.set(theme.sky.top);
    this.skyMat?.uniforms.mid.value.set(theme.sky.mid);
    this.skyMat?.uniforms.horizon.value.set(theme.sky.horizon);

    if (this.sun) {
      this.sun.material.color.set(theme.sun.color);
      this.sun.position.set(...theme.sun.position);
      this.sun.scale.setScalar((theme.sun.scale || 56) / 56);
    }
    if (this.sunHalo) {
      this.sunHalo.material.color.set(theme.sun.halo);
      this.sunHalo.material.opacity = theme.sun.haloOpacity;
      this.sunHalo.position.set(...theme.sun.position);
      this.sunHalo.scale.setScalar(theme.sun.haloScale);
    }

    const t = theme.lights;
    this.moonLight.color.set(t.dir.color);
    this.moonLight.intensity = t.dir.intensity;
    this.hemi.color.set(t.hemi.sky);
    this.hemi.groundColor.set(t.hemi.ground);
    this.hemi.intensity = t.hemi.intensity;
    this.fill.color.set(t.fill.color);
    this.fill.intensity = t.fill.intensity;
    this.ambient.color.set(t.ambient.color);
    this.ambient.intensity = t.ambient.intensity;

    this._buildFarHills();
    this._buildClouds();
    this._buildStars();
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
