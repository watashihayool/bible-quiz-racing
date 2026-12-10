/**
 * game/input.js — 키보드 + 터치 조작
 * 기본 키: ←/→(또는 A/D) 조향, F 아이템, C 시점, 1~4 정답, R 트랙 복귀,
 *          Esc/P 일시정지, M 음소거.
 */
export class Input {
  constructor({ onCamera, onItem, onChoice, onReset, onPause, onMute }) {
    this.left = false;
    this.right = false;
    this.touchLeft = false;
    this.touchRight = false;
    this.onCamera = onCamera;
    this.onItem = onItem;
    this.onChoice = onChoice;
    this.onReset = onReset;
    this.onPause = onPause;
    this.onMute = onMute;

    this._onKeyDown = (e) => this._key(e, true);
    this._onKeyUp = (e) => this._key(e, false);
    this._onBlur = () => { this.left = this.right = this.touchLeft = this.touchRight = false; };

    // 포커스가 버튼 등에 남아 있어도 조향·조작 키가 끊기지 않도록 capture 단계에서 수신
    window.addEventListener('keydown', this._onKeyDown, { capture: true });
    window.addEventListener('keyup', this._onKeyUp, { capture: true });
    window.addEventListener('blur', this._onBlur);

    this._bindTouch();
  }

  _key(e, down) {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;

    const code = e.code;
    const key = (e.key || '').toLowerCase();
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code) || ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) {
      e.preventDefault();
    }

    if (code === 'ArrowLeft' || code === 'KeyA' || key === 'arrowleft' || key === 'a' || key === 'ㅁ') {
      this.left = down;
      return;
    }
    if (code === 'ArrowRight' || code === 'KeyD' || key === 'arrowright' || key === 'd' || key === 'ㅇ') {
      this.right = down;
      return;
    }

    switch (code) {
      case 'KeyC':
        if (down) this.onCamera?.();
        break;
      case 'KeyF':
        if (down) this.onItem?.();
        break;
      case 'Digit1':
      case 'Numpad1':
        if (down) this.onChoice?.(0);
        break;
      case 'Digit2':
      case 'Numpad2':
        if (down) this.onChoice?.(1);
        break;
      case 'Digit3':
      case 'Numpad3':
        if (down) this.onChoice?.(2);
        break;
      case 'Digit4':
      case 'Numpad4':
        if (down) this.onChoice?.(3);
        break;
      case 'KeyR':
        if (down) this.onReset?.();
        break;
      case 'Escape':
      case 'KeyP':
        if (down) this.onPause?.();
        break;
      case 'KeyM':
        if (down) this.onMute?.();
        break;
      default:
        break;
    }
  }

  _bindTouch() {
    document.body.classList.toggle('is-touch', window.matchMedia('(hover: none)').matches);
    const bind = (selector, onDown, onUp) => {
      const el = document.querySelector(selector);
      if (!el) return;
      const down = (e) => { e.preventDefault(); onDown(); };
      const up = (e) => { e.preventDefault(); onUp?.(); };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
    };
    bind('[data-touch="left"]', () => { this.touchLeft = true; }, () => { this.touchLeft = false; });
    bind('[data-touch="right"]', () => { this.touchRight = true; }, () => { this.touchRight = false; });
    bind('[data-touch="item"]', () => this.onItem?.());
  }

  get steer() {
    const l = this.left || this.touchLeft;
    const r = this.right || this.touchRight;
    return (r ? 1 : 0) - (l ? 1 : 0);
  }

  destroy() {
    window.removeEventListener('keydown', this._onKeyDown, { capture: true });
    window.removeEventListener('keyup', this._onKeyUp, { capture: true });
    window.removeEventListener('blur', this._onBlur);
  }
}
