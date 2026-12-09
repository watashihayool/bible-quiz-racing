/**
 * game/lobby.js — Google 로그인 + 방 생성/참가 + 4×5(20슬롯) 대기실 + 운영자 모드 컨트롤러
 */
import * as THREE from 'three';
import { room } from '../net/index.js';
import { createCarModel } from './car.js';

export class LobbyController {
  constructor(game) {
    this.game = game;
    this.ready = false;
    this.lastSnap = null;
    this.activeMatch = false;

    this.el = {
      startScreen: document.getElementById('start-screen'),
      lobbyScreen: document.getElementById('lobby-screen'),
      authOut: document.getElementById('mp-auth-out'),
      authIn: document.getElementById('mp-auth-in'),
      btnLogin: document.getElementById('btn-google-login'),
      btnLogout: document.getElementById('btn-google-logout'),
      userName: document.getElementById('mp-user-name'),
      nickname: document.getElementById('mp-nickname'),
      customShape: document.getElementById('custom-shape'),
      customChar: document.getElementById('custom-char'),
      customAcc: document.getElementById('custom-acc'),
      customColor: document.getElementById('custom-color'),
      customSwatches: document.getElementById('custom-swatches'),
      lobbyShape: document.getElementById('lobby-shape'),
      lobbyChar: document.getElementById('lobby-char'),
      lobbyAcc: document.getElementById('lobby-acc'),
      lobbyColor: document.getElementById('lobby-color'),
      lobbyPreview: document.getElementById('lobby-preview'),
      btnCreate: document.getElementById('btn-create-room'),
      btnJoin: document.getElementById('btn-join-room'),
      roomCodeInput: document.getElementById('mp-room-code'),
      error: document.getElementById('mp-error'),
      lobbyCode: document.getElementById('lobby-code'),
      lobbyRole: document.getElementById('lobby-role-badge'),
      lobbyCount: document.getElementById('lobby-count'),
      lobbyGrid: document.getElementById('lobby-grid'),
      btnLeave: document.getElementById('btn-lobby-leave'),
      playerControls: document.getElementById('lobby-player-controls'),
      hostControls: document.getElementById('lobby-host-controls'),
      btnReady: document.getElementById('btn-toggle-ready'),
      btnHostStart: document.getElementById('btn-host-start'),
      btnHostPause: document.getElementById('btn-host-pause'),
      btnHostEnd: document.getElementById('btn-host-end'),
    };

    this._bind();
    this._initAuth();
    this._initPreview();
  }

  _initPreview() {
    const canvas = this.el.lobbyPreview;
    if (!canvas) return;
    try {
      const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
      renderer.setSize(170, 112, false);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, 170 / 112, 0.1, 30);
      camera.position.set(0, 2.0, 4.9);
      camera.lookAt(0, 0.9, 0);
      scene.add(new THREE.AmbientLight(0xffffff, 1.35));
      const dir = new THREE.DirectionalLight(0xfffbeb, 1.4);
      dir.position.set(4, 6, 5);
      scene.add(dir);

      const holder = new THREE.Group();
      scene.add(holder);
      this._preview = { renderer, scene, camera, holder, angle: 0 };
      this._updatePreviewModel();

      const tick = () => {
        if (!this._preview) return;
        requestAnimationFrame(tick);
        if (this.el.lobbyScreen?.hidden) return;
        this._preview.angle += 0.018;
        this._preview.holder.rotation.y = this._preview.angle;
        this._preview.renderer.render(this._preview.scene, this._preview.camera);
      };
      requestAnimationFrame(tick);
    } catch {
      // WebGL 컨텍스트 제한 시 무시
    }
  }

  _updatePreviewModel() {
    if (!this._preview) return;
    const { holder } = this._preview;
    while (holder.children.length) holder.remove(holder.children[0]);
    const c = this._getCustomization();
    const hex = parseInt(c.color.replace('#', ''), 16) || 0x2bd2ff;
    const m = createCarModel({
      bodyColor: hex,
      bodyShape: c.bodyShape,
      character: c.character,
      accessory: c.accessory,
      isPlayer: false,
    });
    m.group.position.set(0, -0.1, 0);
    holder.add(m.group);
  }

  _showError(msg) {
    if (!this.el.error) return;
    if (!msg) {
      this.el.error.hidden = true;
      this.el.error.textContent = '';
    } else {
      this.el.error.hidden = false;
      this.el.error.textContent = msg;
    }
  }

  _initAuth() {
    try {
      room.onAuth(
        (user) => {
          if (user) {
            this.el.authOut.hidden = true;
            this.el.authIn.hidden = false;
            const isAdmin = room.isAdmin();
            this.el.userName.textContent = `👤 ${user.displayName} (${user.email})${isAdmin ? ' · 운영자' : ''}`;
            if (this.el.nickname) {
              this.el.nickname.value = user.displayName;
            }
            if (this.el.btnCreate) {
              this.el.btnCreate.hidden = !isAdmin;
            }
          } else {
            this.el.authOut.hidden = false;
            this.el.authIn.hidden = true;
            this.el.lobbyScreen.hidden = true;
          }
        },
        (deniedMsg) => {
          this._showError(deniedMsg);
        }
      );
    } catch (e) {
      this._showError(`Firebase 초기화 안내: ${e.message}`);
    }
  }

  _getCustomization() {
    return {
      bodyShape: this.el.customShape?.value || 'classic',
      character: this.el.customChar?.value || 'helmet',
      accessory: this.el.customAcc?.value || 'none',
      color: this.el.customColor?.value || '#2bd2ff',
    };
  }

  _applyCustomization(fromLobby = false) {
    if (fromLobby) {
      if (this.el.customShape && this.el.lobbyShape) this.el.customShape.value = this.el.lobbyShape.value;
      if (this.el.customChar && this.el.lobbyChar) this.el.customChar.value = this.el.lobbyChar.value;
      if (this.el.customAcc && this.el.lobbyAcc) this.el.customAcc.value = this.el.lobbyAcc.value;
      if (this.el.customColor && this.el.lobbyColor) this.el.customColor.value = this.el.lobbyColor.value;
    } else {
      if (this.el.lobbyShape && this.el.customShape) this.el.lobbyShape.value = this.el.customShape.value;
      if (this.el.lobbyChar && this.el.customChar) this.el.lobbyChar.value = this.el.customChar.value;
      if (this.el.lobbyAcc && this.el.customAcc) this.el.lobbyAcc.value = this.el.customAcc.value;
      if (this.el.lobbyColor && this.el.customColor) this.el.lobbyColor.value = this.el.customColor.value;
    }
    const c = this._getCustomization();
    const hex = parseInt(c.color.replace('#', ''), 16) || 0x2bd2ff;
    this.game.setCustomization({
      bodyColor: hex,
      bodyShape: c.bodyShape,
      character: c.character,
      accessory: c.accessory,
    });
    this._updatePreviewModel();
    if (room.roomCode && !room.isHost) {
      room.updateCustomization(c).catch(() => {});
    }
  }

  _bind() {
    this.el.customShape?.addEventListener('change', () => this._applyCustomization(false));
    this.el.customChar?.addEventListener('change', () => this._applyCustomization(false));
    this.el.customAcc?.addEventListener('change', () => this._applyCustomization(false));
    this.el.customColor?.addEventListener('input', () => this._applyCustomization(false));
    this.el.lobbyShape?.addEventListener('change', () => this._applyCustomization(true));
    this.el.lobbyChar?.addEventListener('change', () => this._applyCustomization(true));
    this.el.lobbyAcc?.addEventListener('change', () => this._applyCustomization(true));
    this.el.lobbyColor?.addEventListener('input', () => this._applyCustomization(true));
    this.el.customSwatches?.querySelectorAll('[data-col]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.el.customColor) this.el.customColor.value = btn.dataset.col;
        this._applyCustomization();
      });
    });

    this.el.btnLogin?.addEventListener('click', async () => {
      this._showError('');
      try {
        await room.signInWithGoogle();
      } catch (e) {
        const msg = String(e?.message || e);
        if (msg.includes('unauthorized-domain')) {
          this._showError('Firebase 콘솔의 승인된 도메인(watashihayool.github.io) 등록이 필요합니다.');
        } else {
          this._showError(`로그인 실패: ${msg}`);
        }
      }
    });

    this.el.btnLogout?.addEventListener('click', async () => {
      await room.signOutUser();
    });

    this.el.btnCreate?.addEventListener('click', async () => {
      this._showError('');
      try {
        const code = await room.createRoom({ laps: 3 });
        this._openLobby(code, true);
      } catch (e) {
        this._showError(e.message);
      }
    });

    this.el.btnJoin?.addEventListener('click', async () => {
      this._showError('');
      try {
        const c = this._getCustomization();
        const res = await room.joinRoom({
          roomCode: this.el.roomCodeInput.value,
          color: c.color,
          bodyShape: c.bodyShape,
          character: c.character,
          accessory: c.accessory,
        });
        this._openLobby(res.roomCode, res.isHost);
      } catch (e) {
        this._showError(e.message);
      }
    });

    this.el.btnLeave?.addEventListener('click', async () => {
      await room.leaveRoom();
      this.activeMatch = false;
      this.el.lobbyScreen.hidden = true;
      this.el.startScreen.hidden = false;
    });

    this.el.btnReady?.addEventListener('click', async () => {
      this.ready = !this.ready;
      this.el.btnReady.querySelector('span').textContent = this.ready ? '준비 취소 (WAIT)' : '준비 완료 (READY)';
      await room.setReady(this.ready);
    });

    this.el.btnHostStart?.addEventListener('click', async () => {
      await room.hostCommand({ type: 'start' });
    });

    this.el.btnHostPause?.addEventListener('click', async () => {
      const paused = this.lastSnap?.meta?.state === 'paused';
      await room.hostCommand({ type: paused ? 'resume' : 'pause' });
    });

    this.el.btnHostEnd?.addEventListener('click', async () => {
      await room.hostCommand({ type: 'end' });
    });

    room.onSnapshot((snap) => this._onSnapshot(snap));
  }

  _openLobby(code, isHost) {
    this.ready = false;
    this.el.startScreen.hidden = true;
    this.el.lobbyScreen.hidden = false;
    this.el.lobbyCode.textContent = code;
    this.el.lobbyRole.textContent = isHost ? '운영자 (HOST)' : '참가자';
    this.el.playerControls.hidden = isHost;
    this.el.hostControls.hidden = !isHost;
  }

  _onSnapshot(snap) {
    this.lastSnap = snap;
    const meta = snap.meta || {};
    const players = snap.players || {};
    const list = Object.entries(players).map(([uid, p]) => ({ uid, ...p }));
    const myUid = room.user?.uid;

    // 4×5 = 20 슬롯 렌더링
    if (this.el.lobbyGrid) {
      this.el.lobbyCount.textContent = `${list.length} / 20명`;
      const bySlot = new Map(list.map((p) => [p.slot, p]));
      let html = '';
      for (let i = 0; i < 20; i++) {
        const p = bySlot.get(i);
        if (!p) {
          html += `<div class="lobby-slot is-empty"><div class="slot-top"><span>#${i + 1}</span></div><div class="slot-name">빈 자리</div></div>`;
        } else {
          const isMe = p.uid === myUid;
          const cls = ['lobby-slot', isMe ? 'is-me' : '', p.ready ? 'is-ready' : ''].filter(Boolean).join(' ');
          const kickBtn = room.isHost ? `<button class="slot-kick" data-kick="${p.uid}">강퇴</button>` : '';
          const shapeMap = { classic: '클래식', sport: '스포츠', jeep: '버기', formula: '포뮬러', truck: '트럭', rocket: '로켓' };
          const charMap = { helmet: '헬멧', bunny: '토끼', crown: '왕관', angel: '천사', cat: '고양이', bear: '곰돌이', wizard: '마법사' };
          const look = `${shapeMap[p.carId] || '클래식'} · ${charMap[p.character] || '헬멧'}`;
          html += `
            <div class="${cls}">
              ${kickBtn}
              <div class="slot-top"><span>#${i + 1}</span><span class="slot-color" style="background:${p.color || '#38bdf8'}"></span></div>
              <div class="slot-name">${p.nickname}</div>
              <div class="slot-look">${look}</div>
              <div class="slot-state">${p.ready ? 'READY' : 'WAIT'}</div>
            </div>`;
        }
      }
      this.el.lobbyGrid.innerHTML = html;
      if (room.isHost) {
        this.el.lobbyGrid.querySelectorAll('[data-kick]').forEach((btn) => {
          btn.addEventListener('click', () => room.kickPlayer(btn.dataset.kick));
        });
      }
    }

    // 경기 상태 동기화
    if (meta.state === 'racing' && !this.activeMatch) {
      this.activeMatch = true;
      this.el.lobbyScreen.hidden = true;
      this.game.startMultiplayer({
        isHost: room.isHost,
        myUid,
        players,
      });
    } else if (meta.state === 'paused' && this.activeMatch) {
      this.game.togglePause(true);
    } else if (meta.state === 'racing' && this.activeMatch && this.game.state === 'paused') {
      this.game.togglePause(false);
    } else if (meta.state === 'finished' && this.activeMatch) {
      this.activeMatch = false;
      this.game.finishMultiplayer();
    }

    if (this.activeMatch) {
      this.game.syncRemotePlayers(players, myUid);
    }
  }
}
