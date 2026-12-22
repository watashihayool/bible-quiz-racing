/**
 * game/lobby.js — Google 로그인 + 방 생성/참가 + 4×5(20슬롯) 대기실 + 전용 커스터마이징 화면 컨트롤러
 */
import * as THREE from 'three';
import { room } from '../net/index.js';
import { createCarModel } from './car.js';
import { SHAPE_LIST, CHAR_LIST, ACC_LIST, generateCustomThumbnails } from './customThumbnails.js';
import { themeList, getTheme } from './themes.js';
import { renderQuizPicker, loadQuizSets, QuizStudio } from './quizStudio.js';
import { describeSelection } from './quizSets.js';

export class LobbyController {
  constructor(game) {
    this.game = game;
    this.ready = false;
    this.lastSnap = null;
    this.activeMatch = false;
    this._customReturnTo = 'start';

    this.custom = {
      bodyShape: 'classic',
      character: 'helmet',
      accessory: 'none',
      color: '#2bd2ff',
    };

    /** 운영자 입장 방식 — 'player'(직접 레이싱 참가) | 'spectator'(관전 모드) */
    this.entryMode = 'player';

    this.el = {
      startScreen: document.getElementById('start-screen'),
      customScreen: document.getElementById('custom-screen'),
      lobbyScreen: document.getElementById('lobby-screen'),
      authOut: document.getElementById('mp-auth-out'),
      authIn: document.getElementById('mp-auth-in'),
      btnLogin: document.getElementById('btn-google-login'),
      btnLogout: document.getElementById('btn-google-logout'),
      userName: document.getElementById('mp-user-name'),
      nickname: document.getElementById('mp-nickname'),
      btnOpenCustom: document.getElementById('btn-open-custom'),
      btnLobbyCustom: document.getElementById('btn-lobby-custom'),
      btnCustomSave: document.getElementById('btn-custom-save'),
      customSummary: document.getElementById('custom-summary-text'),
      shapeGrid: document.getElementById('custom-shape-grid'),
      charGrid: document.getElementById('custom-char-grid'),
      accGrid: document.getElementById('custom-acc-grid'),
      customSwatches: document.getElementById('custom-swatches'),
      lobbyPreview: document.getElementById('lobby-preview'),
      btnCreate: document.getElementById('btn-create-room'),
      btnJoin: document.getElementById('btn-join-room'),
      operatorMode: document.getElementById('mp-operator-mode'),
      entryModeBtns: document.querySelectorAll('[data-op-mode]'),
      hostModeBtns: document.querySelectorAll('[data-host-mode]'),
      hostModeHint: document.getElementById('host-mode-hint'),
      btnHostStartLabel: document.getElementById('btn-host-start-label'),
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
      themeOptions: document.getElementById('theme-options'),
      themeCurrent: document.getElementById('theme-current'),
      singleQuizPicker: document.getElementById('single-quiz-picker'),
      singleQuizSummary: document.getElementById('single-quiz-summary'),
      btnQuizRefresh: document.getElementById('btn-quiz-refresh'),
      btnQuizStudio: document.getElementById('btn-quiz-studio'),
      lobbyMapSelect: document.getElementById('lobby-map-select'),
      lobbyQuizPicker: document.getElementById('lobby-quiz-picker'),
      lobbyQuizSummary: document.getElementById('lobby-quiz-summary'),
      lobbyMapName: document.getElementById('lobby-map-name'),
      lobbyQuizName: document.getElementById('lobby-quiz-name'),
      titleCircuit: document.getElementById('title-circuit'),
      gameSub: document.getElementById('game-sub'),
    };

    this._buildCustomGrids();
    this._bind();
    this._syncEntryModeButtons();
    this._initAuth();
    this._initPreview();
    this._applyCustomization();

    // 맵 테마 · 퀴즈 세트 선택 UI
    this.themeId = game.themeId || 'morning-grace';
    this.singleSelection = { includeBase: true, setIds: [] };
    this.studio = new QuizStudio(game, { onChange: () => this._refreshQuizPickers() });
    this._buildThemeOptions();
    this._refreshQuizPickers();
    this._applyThemeLabels(this.themeId);
    document.addEventListener('bqr:theme', (e) => this._applyThemeLabels(e.detail?.id));
  }

  // ── 맵 테마 선택 ───────────────────────────────────────────
  _buildThemeOptions() {
    const wrap = this.el.themeOptions;
    if (!wrap) return;
    wrap.innerHTML = themeList().map((t) => `
      <button type="button" class="theme-opt${t.id === this.themeId ? ' is-active' : ''}" data-theme="${t.id}" title="${t.tagline}">
        <span class="theme-emoji">${t.emoji}</span>
        <span class="theme-label">${t.label}</span>
      </button>`).join('');
    wrap.querySelectorAll('[data-theme]').forEach((btn) => {
      btn.addEventListener('click', () => this.chooseTheme(btn.dataset.theme));
    });
  }

  chooseTheme(id) {
    const applied = this.game.applyTheme(id);
    this.themeId = applied.id;
    this._buildThemeOptions();
    this._applyThemeLabels(applied.id);
    if (room.roomCode && room.isHost) room.setMap(applied.id).catch(() => {});
  }

  _applyThemeLabels(id) {
    const theme = getTheme(id || this.themeId);
    this.themeId = theme.id;
    if (this.el.themeCurrent) this.el.themeCurrent.textContent = `${theme.emoji} ${theme.label}`;
    if (this.el.titleCircuit) this.el.titleCircuit.textContent = `BIBLE QUIZ RACING · ${theme.circuitName}`;
    if (this.el.gameSub) this.el.gameSub.textContent = theme.subtitle;
    if (this.el.lobbyMapName) this.el.lobbyMapName.textContent = `${theme.emoji} ${theme.label}`;
    if (this.el.lobbyMapSelect && this.el.lobbyMapSelect.value !== theme.id) this.el.lobbyMapSelect.value = theme.id;
    this._buildThemeOptions();
  }

  // ── 퀴즈 세트 선택 ─────────────────────────────────────────
  _refreshQuizPickers() {
    const sets = this.game._quizSets || [];
    const gameSel = this.game._quizSelection || this.singleSelection;
    this.singleSelection = { includeBase: gameSel.includeBase, setIds: gameSel.setIds.slice() };
    renderQuizPicker(
      this.el.singleQuizPicker,
      { sets, selection: this.singleSelection },
      (sel) => {
        this.singleSelection = sel;
        this.game.setQuizSelection(sel);
        this._updateQuizSummaries();
        this._ensureQuizSets(sel.setIds);
      }
    );
    this._updateQuizSummaries();
    // 고른 세트를 아직 안 가지고 있으면(로그인 직후·느린 네트워크) 한 번 더 불러온다
    this._ensureQuizSets(this.singleSelection.setIds);
  }

  _updateQuizSummaries() {
    const sets = this.game._quizSets || [];
    const localLabel = describeSelection({
      includeBase: this.game._quizSelection.includeBase,
      sets,
      setIds: this.game._quizSelection.setIds,
    });
    // 방 안에서는 방장이 meta 에 기록한 라벨을 우선한다 — 참가자가 세트 목록을 아직 못 불러와도
    // 실제로 적용된 커스텀 세트 이름을 그대로 볼 수 있다.
    const metaLabel = String(this.lastSnap?.meta?.quizLabel || '').trim();
    const inRoom = !!room.roomCode;
    const label = inRoom && metaLabel && !room.isHost ? metaLabel : (localLabel || metaLabel);
    if (this.el.singleQuizSummary) this.el.singleQuizSummary.textContent = localLabel;
    if (this.el.lobbyQuizSummary) this.el.lobbyQuizSummary.textContent = label;
    if (this.el.lobbyQuizName) this.el.lobbyQuizName.textContent = `📚 ${label}`;
  }

  async _reloadQuizSets() {
    const res = await loadQuizSets(this.game);
    this._refreshQuizPickers();
    if (!res.ok) {
      this.game.hud.showToast('퀴즈 세트를 불러오지 못했습니다(기본 퀴즈로 진행)', 'warn', 2400);
    } else if (!res.sets.length) {
      this.game.hud.showToast('저장된 퀴즈 세트가 없습니다 — 기본 성경 퀴즈로 진행', '', 2000);
    }
    return res;
  }

  /**
   * 방장이 고른 세트를 내 쪽에 가지고 있지 않으면 한 번 더 불러온다.
   * (내가 만든 세트가 아니거나, 로그인 뒤 세트 목록을 못 받은 참가자가
   *  커스텀 문제를 "채점 불가"로 보거나 빈 화면을 보는 일을 막는다)
   */
  _ensureQuizSets(ids = []) {
    if (this._ensuringSets) return;
    const have = new Set((this.game._quizSets || []).map((s) => s.id));
    this._ensureTried = this._ensureTried || new Set();
    // 불러온 뒤에는 다시 시도할 수 있게 기록을 비운다(네트워크가 늦었던 경우 대비)
    for (const id of have) this._ensureTried.delete(id);
    const fresh = (Array.isArray(ids) ? ids : []).filter((id) => id && !have.has(id) && !this._ensureTried.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => this._ensureTried.add(id));
    this._ensuringSets = true;
    loadQuizSets(this.game)
      .then(() => this._refreshQuizPickers())
      .catch(() => {})
      .finally(() => { this._ensuringSets = false; });
  }

  _buildCustomGrids() {
    const renderCards = (container, list, imgMap, key) => {
      if (!container) return;
      container.innerHTML = list.map((item) => {
        const src = imgMap ? imgMap[item.id] || '' : '';
        const active = this.custom[key] === item.id ? 'is-active' : '';
        return `
          <button type="button" class="custom-thumb-card ${active}" data-key="${key}" data-val="${item.id}">
            ${src ? `<img src="${src}" alt="${item.label}" />` : '<span class="thumb-loading"></span>'}
            <span>${item.label}</span>
          </button>`;
      }).join('');

      container.querySelectorAll('.custom-thumb-card').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.custom[key] = btn.dataset.val;
          container.querySelectorAll('.custom-thumb-card').forEach((b) => b.classList.remove('is-active'));
          btn.classList.add('is-active');
          this._applyCustomization();
        });
      });
    };

    // 카드 뼀대는 즉시 그리고, 3D 썸네일은 첫 프레임 이후 유휴 시간에 생성한다(초기 로딩 렉 방지)
    renderCards(this.el.shapeGrid, SHAPE_LIST, null, 'bodyShape');
    renderCards(this.el.charGrid, CHAR_LIST, null, 'character');
    renderCards(this.el.accGrid, ACC_LIST, null, 'accessory');

    const fill = () => {
      const thumbs = generateCustomThumbnails();
      const applyImgs = (container, imgMap) => {
        if (!container || !imgMap) return;
        container.querySelectorAll('.custom-thumb-card').forEach((btn) => {
          const src = imgMap[btn.dataset.val];
          if (!src) return;
          const img = document.createElement('img');
          img.src = src;
          img.alt = btn.textContent.trim();
          btn.querySelector('.thumb-loading')?.replaceWith(img);
        });
      };
      applyImgs(this.el.shapeGrid, thumbs.shapes);
      applyImgs(this.el.charGrid, thumbs.chars);
      applyImgs(this.el.accGrid, thumbs.accs);
    };
    const schedule = window.requestIdleCallback
      ? (fn) => window.requestIdleCallback(fn, { timeout: 2500 })
      : (fn) => setTimeout(fn, 350);
    schedule(fill);
  }

  _openCustomScreen(returnTo) {
    this._customReturnTo = returnTo;
    if (this.el.startScreen) this.el.startScreen.hidden = true;
    if (this.el.lobbyScreen) this.el.lobbyScreen.hidden = true;
    if (this.el.customScreen) this.el.customScreen.hidden = false;
    this.game.setMenuMode('custom');
  }

  _closeCustomScreen() {
    if (this.el.customScreen) this.el.customScreen.hidden = true;
    this.game.setMenuMode('menu');
    if (this._customReturnTo === 'lobby' && !this.activeMatch) {
      if (this.el.lobbyScreen) this.el.lobbyScreen.hidden = false;
    } else {
      if (this.el.startScreen) this.el.startScreen.hidden = false;
    }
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
        // 대기실이 화면에 없을 때는 렌더 루프를 멈춘다(백그라운드 WebGL 렌더 방지)
        if (this.el.lobbyScreen?.hidden) {
          this._previewTimer = setTimeout(() => requestAnimationFrame(tick), 500);
          return;
        }
        requestAnimationFrame(tick);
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
    const c = this.custom;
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
            if (this.el.operatorMode) this.el.operatorMode.hidden = !isAdmin;
            if (this.el.btnQuizStudio) this.el.btnQuizStudio.hidden = !isAdmin;
            this._reloadQuizSets();
          } else {
            this.el.authOut.hidden = false;
            this.el.authIn.hidden = true;
            this.el.lobbyScreen.hidden = true;
            if (this.el.operatorMode) this.el.operatorMode.hidden = true;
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
    return { ...this.custom };
  }

  _applyCustomization() {
    const c = this.custom;
    const hex = parseInt(c.color.replace('#', ''), 16) || 0x2bd2ff;
    this.game.setCustomization({
      bodyColor: hex,
      bodyShape: c.bodyShape,
      character: c.character,
      accessory: c.accessory,
    });

    if (this.el.customSummary) {
      const s = SHAPE_LIST.find((x) => x.id === c.bodyShape)?.label || c.bodyShape;
      const ch = CHAR_LIST.find((x) => x.id === c.character)?.label || c.character;
      const a = ACC_LIST.find((x) => x.id === c.accessory)?.label || c.accessory;
      this.el.customSummary.textContent = `${s} · ${ch} · ${a}`;
    }

    this._updatePreviewModel();
    if (room.isParticipant) {
      room.updateCustomization(c).catch(() => {});
    }
  }

  _bind() {
    // 운영자 입장 방식 토글 (시작 화면: 방 만들기·참가에 함께 적용)
    this.el.entryModeBtns?.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.entryMode = btn.dataset.opMode === 'spectator' ? 'spectator' : 'player';
        this._syncEntryModeButtons();
      });
    });
    // 대기실: 방장이 경기 시작 전에 참가 ↔ 관전을 바꿀 수 있다
    this.el.hostModeBtns?.forEach((btn) => {
      btn.addEventListener('click', () => this._switchHostMode(btn.dataset.hostMode));
    });

    this.el.btnOpenCustom?.addEventListener('click', () => this._openCustomScreen('start'));
    this.el.btnLobbyCustom?.addEventListener('click', () => this._openCustomScreen('lobby'));
    this.el.btnCustomSave?.addEventListener('click', () => {
      this._applyCustomization();
      this._closeCustomScreen();
    });

    this.el.customSwatches?.querySelectorAll('[data-col]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.custom.color = btn.dataset.col;
        this.el.customSwatches?.querySelectorAll('[data-col]').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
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
        const sel = this.game._quizSelection;
        const c = this._getCustomization();
        const code = await room.createRoom({
          laps: 3,
          mapId: this.themeId,
          quizSetIds: sel.setIds,
          includeBaseQuiz: sel.includeBase,
          quizLabel: this.game.quizSelectionLabel,
          asPlayer: this.entryMode === 'player',
          color: c.color,
          bodyShape: c.bodyShape,
          character: c.character,
          accessory: c.accessory,
        });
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
          spectator: this.entryMode === 'spectator',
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
      const sel = this.game._quizSelection || { includeBase: true, setIds: [] };
      await room.hostCommand({
        type: 'start',
        selection: { includeBase: sel.includeBase, setIds: sel.setIds.slice() },
        quizLabel: this.game.quizSelectionLabel,
      });
    });

    this.el.btnHostPause?.addEventListener('click', async () => {
      const paused = this.lastSnap?.meta?.state === 'paused';
      await room.hostCommand({ type: paused ? 'resume' : 'pause' });
    });

    this.el.btnHostEnd?.addEventListener('click', async () => {
      await room.clearQuizRound().catch(() => {});
      await room.hostCommand({ type: 'end' });
    });

    // 퀴즈 세트: 불러오기 / 운영자 편집기
    this.el.btnQuizRefresh?.addEventListener('click', () => this._reloadQuizSets());
    this.el.btnQuizStudio?.addEventListener('click', () => this.studio.show());

    // 대기실: 방장 맵·퀴즈 세트 변경은 meta 에 기록해 모든 참가자에게 반영
    if (this.el.lobbyMapSelect) {
      this.el.lobbyMapSelect.innerHTML = themeList().map((t) => `<option value="${t.id}">${t.emoji} ${t.label}</option>`).join('');
      this.el.lobbyMapSelect.value = this.themeId;
      this.el.lobbyMapSelect.addEventListener('change', () => {
        this.chooseTheme(this.el.lobbyMapSelect.value);
        room.setMap(this.el.lobbyMapSelect.value).catch(() => {});
      });
    }

    room.onSnapshot((snap) => this._onSnapshot(snap));
  }

  _syncEntryModeButtons() {
    this.el.entryModeBtns?.forEach((btn) => {
      const on = (btn.dataset.opMode === 'spectator' ? 'spectator' : 'player') === this.entryMode;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  /** 대기실에서 방장이 참가 ↔ 관전을 바꾼다 */
  async _switchHostMode(mode) {
    if (!room.roomCode || !room.isHost || this.activeMatch) return;
    const c = this._getCustomization();
    try {
      const next = await room.setHostMode(mode, {
        color: c.color,
        bodyShape: c.bodyShape,
        character: c.character,
        accessory: c.accessory,
      });
      this.game.hud.showToast(
        next === 'player' ? '🏁 직접 참가로 바꿨습니다 — 이번 경기에 함께 달립니다' : '👁 관전 모드로 바꿨습니다 — 차 없이 경기를 운영합니다',
        'good',
        2400
      );
    } catch (e) {
      this.game.hud.showToast(`입장 방식 변경 실패: ${e.message}`, 'warn', 2800);
    }
    this._refreshLobbyModeUI();
  }

  /** 대기실의 역할 배지·버튼 상태를 현재 mode 에 맞춘다 */
  _refreshLobbyModeUI() {
    const isHost = room.isHost;
    const participating = room.isParticipant;
    if (this.el.lobbyRole) {
      this.el.lobbyRole.textContent = isHost
        ? (participating ? '운영자 · 직접 참가' : '운영자 · 관전')
        : '참가자';
    }
    if (this.el.playerControls) this.el.playerControls.hidden = !participating;
    if (this.el.hostControls) this.el.hostControls.hidden = !isHost;
    this.el.hostModeBtns?.forEach((btn) => {
      const on = (btn.dataset.hostMode === 'spectator' ? 'spectator' : 'player') === (participating ? 'player' : 'spectator');
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (this.el.btnHostStartLabel) {
      this.el.btnHostStartLabel.textContent = participating ? '경기 시작 (나도 참가)' : '경기 시작 (관전 모드)';
    }
    if (this.el.hostModeHint) {
      this.el.hostModeHint.textContent = participating
        ? '나도 레이서로 달립니다. 준비된 참가자와 함께 5×4 그리드에서 출발합니다.'
        : '운영자는 트랙에 차를 두지 않고, 완주 후 관전과 같은 시점으로 경기를 지켜봅니다.';
    }
  }

  _openLobby(code, isHost) {
    this.ready = false;
    this.el.startScreen.hidden = true;
    this.el.lobbyScreen.hidden = false;
    this.el.lobbyCode.textContent = code;
    this._refreshLobbyModeUI();
    this._lobbySelection = {
      includeBase: this.game._quizSelection.includeBase,
      setIds: this.game._quizSelection.setIds.slice(),
    };
    this._renderLobbyQuizPicker(isHost);
    this._updateQuizSummaries();
    this._applyThemeLabels(this.themeId);
  }

  /** 대기실 퀴즈 선택 — 방장은 변경 가능, 참가자는 방장이 고른 세트를 보기만 한다 */
  _renderLobbyQuizPicker(isHost) {
    const container = this.el.lobbyQuizPicker;
    if (!container) return;
    const sets = this.game._quizSets || [];
    if (isHost) {
      renderQuizPicker(container, { sets, selection: this._lobbySelection }, (sel) => {
        this._lobbySelection = sel;
        this.game.setQuizSelection(sel);
        this._updateQuizSummaries();
        // room.setQuizSets 는 { includeBase, setIds }(UI) 와 { includeBaseQuiz, quizSetIds } 둘 다 받는다
        room.setQuizSets({ includeBase: sel.includeBase, setIds: sel.setIds.slice(), quizLabel: this.game.quizSelectionLabel }).catch(() => {});
      });
    } else {
      const meta = this.lastSnap?.meta || {};
      const sel = {
        includeBase: meta.includeBaseQuiz !== false,
        setIds: Array.isArray(meta.quizSetIds) ? meta.quizSetIds : [],
      };
      renderQuizPicker(container, { sets, selection: sel }, null);
      container.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    }
  }

  _onSnapshot(snap) {
    this.lastSnap = snap;
    const meta = snap.meta || {};
    const players = snap.players || {};
    const list = Object.entries(players).map(([uid, p]) => ({ uid, ...p }));
    const myUid = room.user?.uid;

    // 진행 중 퀴즈 라운드·맵·퀴즈 세트를 게임에 반영 (테마·퀴즈 동기화의 입구)
    this.game.applyRoomMeta(meta);

    // 맵·퀴즈 세트 라벨/선택 상태를 방장·참가자 모두에게 동기화
    if (meta.mapId && meta.mapId !== this.themeId) {
      this.game.applyTheme(meta.mapId, { persist: false });
      this._applyThemeLabels(meta.mapId);
    }
    if (this.el.lobbyMapSelect && meta.mapId && this.el.lobbyMapSelect.value !== meta.mapId) {
      this.el.lobbyMapSelect.value = meta.mapId;
    }
    if (room.roomCode) {
      const metaSel = {
        includeBase: meta.includeBaseQuiz !== false,
        setIds: Array.isArray(meta.quizSetIds) ? meta.quizSetIds : [],
      };
      const mine = this.game._quizSelection;
      const same = metaSel.includeBase === mine.includeBase
        && JSON.stringify(metaSel.setIds) === JSON.stringify(mine.setIds);
      if (!same) this.game.setQuizSelection(metaSel);
      this._ensureQuizSets(metaSel.setIds);
      if (room.isHost && !same) this._lobbySelection = { ...metaSel, setIds: metaSel.setIds.slice() };
      this._updateQuizSummaries();
      if (!room.isHost && !this.activeMatch) {
        // 참가자 화면: 방장이 고른 세트가 바뀔 때만 다시 그린다(스냅샷 8Hz 폭주 방지)
        const sig = JSON.stringify(metaSel);
        if (sig !== this._lastRenderedQuizSig) {
          this._lastRenderedQuizSig = sig;
          this._renderLobbyQuizPicker(false);
        }
      }
    }

    // 경기 중이거나 대기실이 화면에 없으면 20칸 그리드를 다시 그리지 않는다 (초당 수십 번 innerHTML 방지)
    const lobbyVisible = this.el.lobbyScreen && !this.el.lobbyScreen.hidden && !this.activeMatch;
    const now = performance.now();
    if (this.el.lobbyGrid && lobbyVisible && now - (this._lastGridT || 0) >= 150) {
      this._lastGridT = now;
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
          const kickBtn = room.isHost && !isMe ? `<button class="slot-kick" data-kick="${p.uid}">강퇴</button>` : '';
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

    if (meta.state === 'racing' && !this.activeMatch) {
      this.activeMatch = true;
      this.el.lobbyScreen.hidden = true;
      this.el.customScreen.hidden = true;
      this.game.startMultiplayer({
        isHost: room.isHost,
        spectator: room.mode !== 'player',
        myUid,
        players,
        gridOrder: meta.gridOrder || null,
        mapId: meta.mapId || 'morning-grace',
        quizSetIds: Array.isArray(meta.quizSetIds) ? meta.quizSetIds : [],
        includeBaseQuiz: meta.includeBaseQuiz !== false,
        quizLabel: meta.quizLabel || '',
      });
    } else if (meta.state === 'paused' && this.activeMatch) {
      this.game.togglePause(true, { fromRoom: true });
    } else if (meta.state === 'racing' && this.activeMatch && this.game.state === 'paused') {
      this.game.togglePause(false, { fromRoom: true });
    } else if (meta.state === 'finished' && this.activeMatch) {
      this.activeMatch = false;
      this.game.finishMultiplayer();
    }

    // 바나나 설치/피격 등 1회성 이벤트 동기화 (rooms/{code}/events) — 경기 상태 전환 뒤에 처리
    if (this.activeMatch) this.game.applyRoomEvents?.(snap.events);

    // 원격 참가자 동기화는 초당 15회로 제한 (보간이 사이를 채운다)
    if (this.activeMatch && now - (this._lastSyncT || 0) >= 66) {
      this._lastSyncT = now;
      this.game.syncRemotePlayers(players, myUid);
    }
  }
}
