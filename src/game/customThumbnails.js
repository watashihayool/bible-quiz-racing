/**
 * game/customThumbnails.js — 커스터마이징 카드용 3D 썸네일 생성기
 * 오프스크린 WebGLRenderer 1회 생성 후 차종·캐릭터·악세사리 썸네일을 dataURL로 찍고 즉시 해제한다.
 */
import * as THREE from 'three';
import { createCarModel, createStandingCharacter } from './car.js';

export const SHAPE_LIST = [
  { id: 'classic', label: '동글 클래식' },
  { id: 'sport', label: '스피드 스포츠' },
  { id: 'jeep', label: '몬스터 버기' },
  { id: 'formula', label: 'F1 포뮬러' },
  { id: 'truck', label: '미니 트럭' },
  { id: 'rocket', label: '로켓 셔틀' },
];

export const CHAR_LIST = [
  { id: 'helmet', label: '헬멧 레이서' },
  { id: 'bunny', label: '토끼 귀' },
  { id: 'crown', label: '금빛 왕관' },
  { id: 'angel', label: '천사 링' },
  { id: 'cat', label: '고양이 귀' },
  { id: 'bear', label: '곰돌이' },
  { id: 'wizard', label: '마법사' },
  { id: 'dino', label: '아기 공룡' },
];

export const ACC_LIST = [
  { id: 'none', label: '없음' },
  { id: 'wing', label: '천사 날개' },
  { id: 'flag', label: '응원 깃발' },
  { id: 'halo', label: '골드 링' },
  { id: 'antenna', label: '별 안테나' },
  { id: 'balloon', label: '풍선 다발' },
  { id: 'cape', label: '히어로 망토' },
  { id: 'rainbow', label: '무지개 꼬리' },
];

export function generateCustomThumbnails() {
  const out = { shapes: {}, chars: {}, accs: {} };
  const w = 160;
  const h = 112;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(w, h, false);
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  } catch {
    return out;
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, w / h, 0.1, 30);
  scene.add(new THREE.AmbientLight(0xffffff, 1.45));
  const dir = new THREE.DirectionalLight(0xfffbeb, 1.35);
  dir.position.set(4, 6, 5);
  scene.add(dir);

  const holder = new THREE.Group();
  scene.add(holder);

  const clear = () => {
    while (holder.children.length) holder.remove(holder.children[0]);
  };

  // 1) 자동차 모양 6종
  camera.position.set(2.9, 1.95, 3.2);
  camera.lookAt(0, 0.72, 0);
  for (const item of SHAPE_LIST) {
    clear();
    const m = createCarModel({
      bodyColor: 0x38bdf8,
      bodyShape: item.id,
      character: 'helmet',
      accessory: 'none',
      isPlayer: false,
    });
    holder.add(m.group);
    renderer.render(scene, camera);
    out.shapes[item.id] = renderer.domElement.toDataURL('image/png');
  }

  // 2) 캐릭터 7종
  camera.position.set(0.75, 1.48, 2.25);
  camera.lookAt(0, 1.05, 0);
  for (const item of CHAR_LIST) {
    clear();
    const ch = createStandingCharacter({
      character: item.id,
      bodyColor: 0xfb7185,
    });
    ch.rotation.y = 0.25;
    holder.add(ch);
    renderer.render(scene, camera);
    out.chars[item.id] = renderer.domElement.toDataURL('image/png');
  }

  // 3) 악세사리 8종 (뒤·측면 위쪽 각도)
  camera.position.set(-2.6, 2.2, -3.1);
  camera.lookAt(0, 1.15, -0.35);
  for (const item of ACC_LIST) {
    clear();
    const m = createCarModel({
      bodyColor: 0xa78bfa,
      bodyShape: 'classic',
      character: 'helmet',
      accessory: item.id,
      isPlayer: false,
    });
    holder.add(m.group);
    renderer.render(scene, camera);
    out.accs[item.id] = renderer.domElement.toDataURL('image/png');
  }

  clear();
  renderer.dispose();
  return out;
}
