/**
 * game/items.js — 아이템 3종 상태머신 (최대 2개 보유 · F 사용)
 *
 * BOOST   : 4초 속도 증가
 * CHANGE  : 바로 앞 상대와 위치 교환 (1위 사용 불가)
 * AUTO    : 5초 자동 주행 + 추월
 *
 * 정답을 알려 주는 아이템(정답 공개)은 2026-12-16 운영자 요청으로 게임에서 완전히 제거했다.
 * 실제 발동 효과는 Car / Game 에 연결되어 즉시 동작한다.
 * 다음 단계에서는 net.useItem() 로 서버 검증 후 브로드캐스트한다.
 */
import { CONFIG } from '../config/gameConfig.js';

export const ITEM_TYPES = {
  boost: { key: 'boost', name: '부스터', icon: '🔥', className: 'boost', color: '#ffb44d', desc: '4초간 속도 폭발' },
  change: { key: 'change', name: '체인지', icon: '⇄', className: 'change', color: '#ff3ea5', desc: '앞 상대와 위치 교환' },
  auto: { key: 'auto', name: '오토 드라이브', icon: '🤖', className: 'auto', color: '#8f7bff', desc: '5초 자동 주행' },
};

export const ITEM_KEYS = Object.keys(ITEM_TYPES);

/**
 * 순위별 아이템 드롭 확률표 — 1등은 체인지가 나오지 않고, 뒤일수록 체인지가 늘어난다.
 * (정답 공개 아이템이 빠지면서 부스터·오토 드라이브 쪽으로 확률을 다시 나눴다)
 */
export const DROP_TABLE_BY_RANK = {
  leader: [['boost', 0.80], ['auto', 0.20]],
  second: [['boost', 0.45], ['change', 0.25], ['auto', 0.30]],
  third: [['boost', 0.40], ['change', 0.35], ['auto', 0.25]],
  behind: [['change', 0.45], ['boost', 0.35], ['auto', 0.20]],
};

/** 순위(1부터)에 맞는 아이템 하나를 뽑는다. Three.js/DOM 에 의존하지 않는 순수 함수. */
export function pickBalancedItem(rank = 1) {
  const r = Number(rank) || 1;
  const table = r <= 1
    ? DROP_TABLE_BY_RANK.leader
    : r === 2
      ? DROP_TABLE_BY_RANK.second
      : r === 3
        ? DROP_TABLE_BY_RANK.third
        : DROP_TABLE_BY_RANK.behind;
  const roll = Math.random();
  let acc = 0;
  for (const [key, weight] of table) {
    acc += weight;
    if (roll <= acc) return key;
  }
  return table[0][0];
}

export class ItemSystem {
  constructor({ onToast = () => {} } = {}) {
    this.slots = new Array(CONFIG.itemSlots).fill(null);
    this.context = null;
    this.onToast = onToast;
    this.lastUsed = null;
    this.usedCount = 0;
  }

  /** game.js가 연결: { car, quiz, swapWithAhead, effects } */
  attach(context) {
    this.context = context;
  }

  reset() {
    this.slots.fill(null);
    this.lastUsed = null;
    this.usedCount = 0;
  }

  get isFull() {
    return this.slots.every((s) => s !== null);
  }

  get count() {
    return this.slots.filter(Boolean).length;
  }

  /** 아이템 획득 — 가득 차 있으면 false */
  grant(type) {
    if (!ITEM_TYPES[type]) return false;
    const idx = this.slots.indexOf(null);
    if (idx === -1) return false;
    this.slots[idx] = type;
    this.onToast(`아이템 획득 · ${ITEM_TYPES[type].name}`);
    return true;
  }

  /** F 키: 첫 번째 슬롯부터 사용, 사용 후 앞으로 당김 */
  use() {
    if (!this.context) return { ok: false, message: '준비 중' };
    const type = this.slots[0];
    if (!type) return { ok: false, message: '아이템이 없어요' };

    const { car, swapWithAhead, effects } = this.context;
    let result = { ok: true, type, message: '' };

    switch (type) {
      case 'boost':
        car.applyBoost(CONFIG.boostDuration);
        effects?.boostBurst?.(car);
        result.message = '부스터! 4초 질주';
        break;
      case 'change': {
        const swap = swapWithAhead?.();
        if (!swap || !swap.ok) {
          // 1등이라 앞 상대가 없을 때는 자동으로 1위 축복 부스트로 대체 발동
          car.applyBoost(2.5, 1.32);
          effects?.boostBurst?.(car);
          result.message = '1위 체인지 보너스! 2.5초 축복 부스트';
          break;
        }
        result.message = swap.message;
        break;
      }
      case 'auto':
        car.applyAutoDrive(CONFIG.autoDriveDuration);
        result.message = '오토 드라이브! 5초 자동 주행';
        break;
      default:
        return { ok: false, message: '알 수 없는 아이템' };
    }

    this.slots.shift();
    this.slots.push(null);
    this.lastUsed = type;
    this.usedCount += 1;
    this.onToast(result.message);
    return result;
  }

  /** 현재 발동 중인 효과(오버레이 표시용) */
  getActiveEffect(car) {
    if (!car) return null;
    if (car.isBoosting) return { name: '부스터', left: car.boostTimer, total: CONFIG.boostDuration, color: '#ffb44d' };
    if (car.isAutoDriving) return { name: '오토 드라이브', left: car.autoTimer, total: CONFIG.autoDriveDuration, color: '#8f7bff' };
    return null;
  }
}
