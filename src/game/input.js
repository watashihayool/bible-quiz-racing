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

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);

    this._bindTouch();
  }

  _key(e, down) {
    const code = e.code;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) e.preventDefault();

    switch (code) {
      case 'ArrowLeft':
      case 'KeyA':
        this.left = down;
        break;
      case 'ArrowRight':
      case 'KeyD':
        this.right = down;
        break;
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
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
  }
}
