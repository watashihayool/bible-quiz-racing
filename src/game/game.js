/**
 * game/game.js — 게임 오케스트레이터
 * 씬·트랙·차량·퀴즈·아이템·HUD를 연결하고 상태머신(menu/countdown/racing/paused/finished)을 돌린다.
 * AI 봇 없이 실제 접속자만 레이싱한다(솔로는 1인 타임어택).
 */
import * as THREE from 'three';
import { CONFIG } from '../config/gameConfig.js';
import { SceneRig } from './scene.js';
import { Track } from './track.js';
import { World } from './world.js';
import { Car } from './car.js';
import { CameraRig } from './camera.js';
import { HUD } from './hud.js';
import { Input } from './input.js';
import { Effects } from './effects.js';
import { QuizManager } from './quiz.js';
import { ItemSystem, ITEM_TYPES, ITEM_KEYS } from './items.js';
import { BananaField } from './bananaField.js';
import { computeBananaSpot, makeBananaId } from './bananas.js';
import { GameAudio } from './audio.js';
import { LobbyController } from './lobby.js';
import { PodiumStage } from './podium.js';
import { computeStandings, raceDistance } from './ranking.js';
import { SyncedQuiz, HostQuizDirector } from './quizSync.js';
import { buildQuestionPool, poolByKey, normalizeSets, normalizeSet, describeSelection } from './quizSets.js';
import { DEFAULT_THEME_ID, getTheme } from './themes.js';
import { insideProgressWindow, insideLateralWindow } from './airPhysics.js';
import { room, serverNow } from '../net/index.js';

const UP_V = new THREE.Vector3(0, 1, 0);

function fmt(sec) {
  if (!isFinite(sec) || sec <= 0) return '--:--.--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = 'menu';
    this.raceTime = 0;
    this.countdownT = 0;
    this.lastCountdownBeep = -1;
    this._lastLap = 0;
    this._fpsAcc = 0;
    this._fpsFrames = 0;
    this._fpsChecked = false;
    this._frame = 0;
    this._lastTimestamp = performance.now();

    this._params = new URLSearchParams(window.location.search);
    // 테마: URL ?theme= > 저장된 선택 > 기본
    let savedTheme = null;
    try { savedTheme = localStorage.getItem('bqr-theme'); } catch { /* 프라이빗 모드 */ }
    this.theme = getTheme(this._params.get('theme') || savedTheme || DEFAULT_THEME_ID);
    this.themeId = this.theme.id;
    this.sceneRig = new SceneRig(canvas, { low: this._params.get('quality') === 'low', theme: this.theme });
    this.scene = this.sceneRig.scene;
    this.camera = this.sceneRig.camera;

    this.track = new Track(this.scene, this.theme);
    this.world = new World(this.scene, this.track, this.theme);
    this.effects = new Effects(this.scene);
    this.podium = new PodiumStage(this.scene);
    this.bananaField = new BananaField({ scene: this.scene, track: this.track });

    this.car = new Car({
      scene: this.scene,
      track: this.track,
      bodyColor: 0x2bd2ff,
      accentColor: 0x9ff7ff,
      isPlayer: true,
      name: '전하율',
    });
    this.audio = new GameAudio();
    this.quiz = new QuizManager({ onEvent: (e) => this._onQuizEvent(e) });
    this.quizPool = [];
    this.quizPoolMap = new Map();
    this._quizSets = [];
    this._quizSelection = { includeBase: true, setIds: [] };
    this._quizMode = 'local';
    this.syncQuiz = new SyncedQuiz({ onEvent: (e) => this._onSyncedQuizEvent(e) });
    this.hostQuiz = new HostQuizDirector({
      timing: {
        firstDelayMs: CONFIG.quizFirstDelay * 1000,
        intervalMs: CONFIG.quizInterval * 1000,
        limitMs: CONFIG.quizTimeLimit * 1000,
        feedbackMs: CONFIG.quizFeedbackTime * 1000,
      },
    });
    this._roomMeta = null;
    this._roomRound = null;
    this._roomQuizLabel = '';
    this._localQuizLabel = '';
    this._activeQuizLabel = '';
    this._syncRoundId = null;
    this._syncRoundStartedAt = null;
    this._quizSyncError = '';
    this._rebuildQuizPool(); // 기본 성경 퀴즈로 시작(로그인 후 저장된 세트를 합친다)
    this.items = new ItemSystem({ onToast: (msg) => this.hud?.showToast(msg) });
    this.items.attach({
      car: this.car,
      swapWithAhead: () => this.swapWithAhead(),
      placeBanana: () => this.placeBanana(),
      effects: {
        boostBurst: (car) => {
          this.effects.explosion(car.group.position);
          this.cameraRig?.addShake(0.35);
          this.audio.boost();
        },
      },
    });

    this.hud = new HUD({
      track: this.track,
      onChoice: (i) => this.answerQuiz(i),
      onStart: () => this.begin(),
      onResume: () => this.togglePause(false),
      onRestart: () => this.restart(),
      onAgain: () => this.restart(),
    });

    this.cameraRig = new CameraRig(this.camera, this.car);
    this.input = new Input({
      onCamera: () => this.toggleCamera(),
      onItem: () => this.useItem(),
      onChoice: (i) => this.answerQuiz(i),
      onReset: () => this.recover(),
      onPause: () => this.togglePause(),
      onMute: () => this.toggleMute(),
    });

    this.car.onFinish = () => this.finish();
    this.car.onLand = (airTime) => this._onCarLand(airTime);

    this._slipstreamT = 0;
    this._bumpCooldown = 0;
    this._menuAngle = 0.55;
    this._menuDragging = false;
    this._menuLastX = 0;
    this.isMultiplayer = false;
    // isSpectator: 이번 경기에 차를 두지 않고 관전만 한다(운영자가 '관전 모드'를 고른 경우)
    // isHostOperator: 방장(운영자) 권한 보유 — 참가 중에도 퀴즈 발행·일시정지·강제 종료를 할 수 있다
    this.isSpectator = false;
    this.isHostOperator = false;
    this.remoteCars = new Map();
    this._netSyncT = 0;
    this._myUid = '';
    // 바나나 아이템(2026-12-23)
    this._bananaSeq = 0;
    this._seenBananaEvents = new Set();
    this._bananaHits = new Set();
    this._lastEventsSig = '';
    this._lastBananaNetError = '';

    // 순위 계산 상태 (ranking.js 단일 기준)
    this._standings = [];
    this._myRank = 1;
    this._finalRank = 0;
    this._finishSeq = 0;
    this._myFinishOrder = 0;
    this._standingsT = 0;
    this._hudTotal = 0;

    // 매 프레임 임시 객체 재사용 (GC 스파이크 방지)
    this._tmpV1 = new THREE.Vector3();
    this._tmpV2 = new THREE.Vector3();
    this._tmpV3 = new THREE.Vector3();

    // 완주 대기/관전 · 1등 슬로우모션 리플레이 상태
    this._replayBuffer = [];
    this._replaySnapT = 0;
    this._winnerId = null;
    this._winnerName = '';
    this._winnerCrossedAt = null;
    this._winnerReplay = null;
    this._replayPlayT = 0;
    this._replayCut = 0;
    this._replayBurstDone = false;
    this._replayCutJustChanged = true;
    this._spectateIndex = -1; // -1 = 내 차(참가자) / 자동 추적
    this._spectateList = [];
    this._spectateMode = 'none'; // none | operator | post
    this._spectateAuto = false;
    this._spectateCam = 'chase'; // chase | drone | side
    this._spectateRosterT = 0;
    this._waitTimeoutT = 0;
    this._bindSpectateUI();
    this._bindMenuDrag();
    this._bindResize();
    this._bindVisibility();

    this.lobby = new LobbyController(this);

    // 시작 화면용 카메라 위치
    this._updateMenuCamera(0);

    this.hud.setHudVisible(false);
    this.hud.setItems(this.items, this.car);
    this.hud.hideLoading();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);

    // 디버그/스크린샷용 핸들
    window.__racing = this;

    if (this._params.get('view') === 'first') this.cameraRig.setMode('first');
    if (this._params.get('view') === 'third') this.cameraRig.setMode('third');
    if (this._params.get('auto') === '1') {
      setTimeout(() => this.begin(true), 250);
    }
  }

  // ── 상태 전환 ────────────────────────────────────────────
  begin(skipLoading = false) {
    if (this.state !== 'menu' && this.state !== 'custom' && this.state !== 'finished' && this.state !== 'podium') return;
    this._quizMode = 'local'; // 싱글 연습은 로컬 타이머
    if (!this.isMultiplayer) {
      // 싱글 타임어택은 그리드 1번(센터)에서 혼자 출발
      this._spawnLateral = 0;
      this._spawnRow = 0;
    }
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur?.();
    }
    this.audio.init();
    this.audio.resume();
    this.hud.showStart(false);
    this.hud.hideResult();
    this.hud.setHudVisible(true);
    this._updateActiveQuizLabel();
    this.startCountdown();
  }

  setMenuMode(mode) {
    if (this.state === 'menu' || this.state === 'custom') {
      this.state = mode === 'custom' ? 'custom' : 'menu';
    }
  }

  startCountdown() {
    this.state = 'countdown';
    this.countdownT = 3.9;
    this.lastCountdownBeep = -1;
    this._lastCountdown = null;
    this.raceTime = 0;
    this.quiz.reset();
    this.syncQuiz.reset();
    if (!this.isMultiplayer) this.hostQuiz.reset();
    this._syncRoundId = null;
    this._syncRoundStartedAt = null;
    this.car.reset(this._spawnLateral ?? 0, this._spawnRow ?? 0);
    if (this.isSpectator) this.car.group.visible = false; // 관전 전용이면 트랙에 내 차를 두지 않는다
    this.car.finishedAt = null;
    this.items.reset();
    this.bananaField.reset();
    this._bananaSeq = 0;
    this._bananaHits.clear();
    this.podium.hide();
    this._replayBuffer = [];
    this._replaySnapT = 0;
    this._winnerId = null;
    this._winnerName = '';
    this._winnerCrossedAt = null;
    this._winnerReplay = null;
    this._replayPlayT = 0;
    this._spectateIndex = -1;
    this._waitTimeoutT = 0;
    this._spectateMode = 'none';
    this._spectateAuto = false;
    this._spectateBarVisible = false;
    this._quizSyncWarned = false;
    this._showSpectateBar(false);
    this._showOperatorFloat(false);
    this.hud.setSpectatorMode?.(false);
    this._showReplayBanner(false);
    this._slipstreamT = 0;
    this._bumpCooldown = 0;
    this._finalRank = 0;
    this._finishSeq = 0;
    this._myFinishOrder = 0;
    this._standings = [];
    this._myRank = 1;
    this._lastLap = 0;
    for (const [uid, rc] of this.remoteCars) {
      rc.finishedAt = null;
      rc.finishOrder = 0;
      rc._finished = false;
      const g = this.track.gridSlot(this._gridIndexOf(uid, this._players?.[uid]?.slot));
      rc.targetLap = -1;
      rc.targetProgress = g.progress;
      rc.targetDist = g.progress - 1;
      rc.lateral = g.lateral;
      rc.setProgress(g.progress, -1);
    }
    this.hud.hideQuiz();
    this.hud.showPause(false);
    this.hud.showCountdown('3');
    this._updateActiveQuizLabel();
    this.cameraRig.setMode(this.cameraRig.mode);
    this.hud.pushEvent(
      this.isMultiplayer
        ? `3바퀴 · 폭탄 퀴즈를 피해 결승선까지! (${this._racerTotal()}명 레이스)`
        : '3바퀴 타임어택 · 폭탄 퀴즈를 피해 결승선까지!'
    );
  }

  restart() {
    this.hud.hideResult();
    this.startCountdown();
  }

  /**
   * 일시정지 토글.
   * · 홈·ESC 등 사용자가 누른 경우: 멀티플레이 방장이면 방 전체를 멈춘다(서버 meta 를 통해 전원 반영).
   * · `fromRoom: true` 는 방 스냅샷을 그대로 로컬에 적용하는 경로이므로 다시 서버로 보내지 않는다.
   */
  togglePause(force = null, { fromRoom = false } = {}) {
    if (!fromRoom && this.isMultiplayer && this.isHostOperator) {
      const wantPaused = force === null ? this.state !== 'paused' : !!force;
      if (wantPaused === (this.state === 'paused')) return; // 이미 그 상태
      if (wantPaused) room.clearQuizRound().catch(() => {});
      room.hostCommand({ type: wantPaused ? 'pause' : 'resume' }).catch(() => {});
      return;
    }
    if (this.state === 'racing' && force !== false) {
      this.state = 'paused';
      this.hud.showPause(true);
      this.audio.updateEngine(0, false, false);
      if (this.isHostOperator) room.clearQuizRound().catch(() => {});
    } else if (this.state === 'paused' && force !== true) {
      this.state = 'racing';
      this.hud.showPause(false);
      if (this._quizMode === 'sync' && this.isHostOperator) {
        this.hostQuiz.start(serverNow()); // 일시정지 뒤에는 격자를 새로 연다
      }
    }
  }

  toggleCamera() {
    const mode = this.cameraRig.toggle();
    this.hud.showToast(mode === 'first' ? '1인칭 시점' : '3인칭 시점', '', 1200);
  }

  toggleMute() {
    const muted = !this.audio.muted;
    this.audio.setMuted(muted);
    this.quiz.setVoiceEnabled(!muted);
    this.hud.showToast(muted ? '소리 끔' : '소리 켬', '', 1200);
  }

  useItem() {
    if (this.state !== 'racing') return;
    const result = this.items.use();
    if (!result.ok && result.message) this.hud.showToast(result.message, 'warn', 1500);
    else if (result.ok) {
      if (result.type === 'boost') this.effects.pickup(this.car.group.position, 0xffb44d);
      this.hud.pushEvent(result.message);
    }
    this.hud.setItems(this.items, this.car);
  }

  answerQuiz(index) {
    if (this.state !== 'racing') return;
    if (this._quizMode === 'sync') {
      if (this.isSpectator) return; // 관전 전용(차 없음)이면 답하지 않는다
      const sync = this.syncQuiz;
      if (!sync.active) return;
      const result = sync.submit(index, serverNow());
      if (result) {
        room.submitQuizAnswer({ quizId: result.roundId, choice: index }).catch(() => {});
        this.hud.setItems(this.items, this.car);
      }
      return;
    }
    if (!this.quiz.active) return;
    const result = this.quiz.submit(index);
    if (result) this.hud.setItems(this.items, this.car);
  }

  recover() {
    if (this.state !== 'racing') return;
    this.car.cancelAir();
    const s = this.track.sampleAt(this.car.progress);
    this.car.position.copy(s.p).addScaledVector(s.l, 0);
    this.car.lateral = 0;
    this.car.hintIndex = s.index;
    this.car.speed = Math.min(this.car.speed, CONFIG.cruiseSpeed * 0.6);
    this.car.stunTimer = 0;
    this.car.spinTimer = 0;
    this.car.spinDuration = 0;
    if (this.car.visuals) this.car.visuals.rotation.y = 0;
    this.hud.showToast('트랙으로 복귀했습니다', 'good', 1400);
  }

  swapWithAhead() {
    // AI 가 없으므로 실제 접속자(멀티플레이 원격 차량) 중 바로 앞 선수와 교환한다.
    let target = null;
    let bestGap = Infinity;
    if (this.isMultiplayer) {
      const myDist = this.car.raceDistance;
      for (const rc of this.remoteCars.values()) {
        const gap = rc.raceDistance - myDist;
        if (gap > 0.0005 && gap < bestGap) {
          bestGap = gap;
          target = rc;
        }
      }
    }
    if (!target) return { ok: false, message: '앞선 상대가 없어 축복 부스트로 발동!' };

    const myDist = this.car.raceDistance;
    // 상대 바로 앞 지점으로 내 진행도를 옮긴다 (내 차 상태만 바꾸므로 서버 정합성이 깨지지 않음)
    const nextDist = target.raceDistance + 0.002;
    this.car.setProgress(nextDist - Math.floor(nextDist), Math.floor(nextDist));
    this.car.boostTimer = Math.max(this.car.boostTimer, 0.6);

    this.effects.pickup(this.car.group.position, 0xff3ea5);
    this.hud.flashOverlay('boost', 380);
    this.cameraRig.addShake(0.7);
    this.audio.boost();
    void myDist;
    return { ok: true, message: `${target.name}님과(과) 위치 교환!` };
  }

  // ── 바나나 아이템 (2026-12-23) ───────────────────────────
  /**
   * 내 카트 바로 뒤(진행 반대 방향 약 3.5m) 같은 좌우 위치에 바나나 껍질 설치.
   * 멀티플레이에서는 rooms/{code}/events 에 banana 이벤트를 push 해 모든 참가자에게 동기화한다.
   */
  placeBanana() {
    if (this.state !== 'racing' || this.isSpectator) {
      return { ok: false, message: '지금은 바나나를 놓을 수 없어요' };
    }
    const now = Date.now();
    const spot = computeBananaSpot({
      progress: this.car.progress,
      lateral: this.car.lateral,
      trackLength: this.track.length,
      offset: CONFIG.bananaOffset,
    });
    const ownerUid = this.isMultiplayer ? (this._myUid || room.user?.uid || 'me') : (this._myUid || 'me');
    const bid = makeBananaId(ownerUid, ++this._bananaSeq, now);
    const lifetimeMs = (this.isMultiplayer ? CONFIG.bananaLifetime : CONFIG.bananaLifetimeSolo) * 1000;
    const evicted = this.bananaField.place({
      bid,
      u: spot.u,
      lat: spot.lat,
      ownerUid,
      placedAt: now,
      armAt: now + CONFIG.bananaArmDelay * 1000,
      expiresAt: now + lifetimeMs,
      yaw: this.car.yaw,
    });
    if (evicted.length) {
      this.hud.pushEvent('바나나가 너무 많아 가장 오래된 껍질이 사라졌어요');
    }
    const placed = this.bananaField.get(bid);
    if (placed) {
      this.effects.pickup({ x: placed.x, y: placed.y + 0.4, z: placed.z }, 0xffe14d);
    }
    if (this.isMultiplayer) {
      room.sendBananaPlace({ bid, u: spot.u, lat: spot.lat }).catch((err) => {
        this._lastBananaNetError = String(err?.message || err);
        this.hud.showToast('바나나를 서버에 올리지 못했습니다 — 연결·규칙을 확인하세요', 'warn', 5000);
        this.hud.pushEvent('⚠ 바나나 동기화 실패 — 다른 참가자에게 보이지 않을 수 있어요');
      });
    }
    return { ok: true, message: '바나나! 뒤에 껍질을 떨어뜨렸어요 🍌' };
  }

  _updateBananas(dt) {
    const now = Date.now();
    this.bananaField.update(dt);
    const expired = this.bananaField.expire(now);
    for (const b of expired) {
      if (b && Number.isFinite(b.x)) {
        this.effects.pickup({ x: b.x, y: b.y + 0.25, z: b.z }, 0xfff3a0);
      }
    }
    if (this.car.spinTimer > 0 || this.car.stunTimer > 0 || this.car.finished) return;
    const myUid = this._myUid || 'me';
    const carState = {
      x: this.car.position.x,
      y: this.car.position.y,
      z: this.car.position.z,
      airborne: this.car.airborne,
      airY: this.car.airY,
    };
    const hit = this.bananaField.findHit(carState, myUid, now);
    if (hit) this._onLocalBananaHit(hit);
  }

  _onLocalBananaHit(banana) {
    if (!banana) return;
    const removed = this.bananaField.remove(banana.bid);
    if (!removed) return;
    this._bananaHits.add(banana.bid);
    const dir = Math.random() < 0.5 ? -1 : 1;
    this.car.applySpinOut(CONFIG.bananaSpinDuration, { speedFactor: CONFIG.bananaHitSpeedFactor, dir });
    this.effects.pickup({ x: removed.x, y: removed.y + 0.4, z: removed.z }, 0xffe14d);
    this.effects.pickup({ x: removed.x, y: removed.y + 0.9, z: removed.z }, 0xfff3a0);
    this.cameraRig.addShake(0.45);
    this.audio.bananaHit?.();
    this.hud.showToast('🍌 바나나를 밟았어요!', 'warn', 2000);
    this.hud.pushEvent('🍌 바나나를 밟았어요! 스핀 아웃!');
    this.hud.flashOverlay('danger', 450);
    if (this.isMultiplayer) {
      room.sendBananaHit({ bid: removed.bid, ownerUid: removed.ownerUid }).catch((err) => {
        this._lastBananaNetError = String(err?.message || err);
        this.hud.showToast('바나나 피격을 서버에 올리지 못했습니다', 'warn', 4000);
      });
    }
  }

  /**
   * 방 스냅샷의 events 에서 바나나 설치/피격 이벤트를 반영한다(멀티플레이 실시간 동기화).
   * 각자 자기 카트의 피격을 판정하고, 이벤트로 모든 화면의 바나나를 제거한다.
   */
  applyRoomEvents(events) {
    if (!events || !this.isMultiplayer) return;
    const keys = Object.keys(events);
    const sig = `${keys.length}|${keys[0] || ''}|${keys[keys.length - 1] || ''}`;
    if (sig === this._lastEventsSig) return;
    this._lastEventsSig = sig;

    const myUid = this._myUid || room.user?.uid || '';
    const now = Date.now();
    const lifetimeMs = CONFIG.bananaLifetime * 1000;
    const raceStartedAt = Number(this._roomMeta?.startedAt);
    const inRace = this.state === 'racing' || this.state === 'paused' || this.state === 'waiting_finish' || this.state === 'countdown';
    for (const [eid, ev] of Object.entries(events)) {
      if (this._seenBananaEvents.has(eid)) continue;
      this._seenBananaEvents.add(eid);
      if (!ev || !inRace) continue;
      if (ev.type === 'banana') {
        const bid = String(ev.bid || '').slice(0, 48);
        const u = Number(ev.u);
        const lat = Number(ev.lat);
        if (!bid || !Number.isFinite(u) || !Number.isFinite(lat)) continue;
        if (this.bananaField.has(bid) || this._bananaHits.has(bid)) continue;
        if (String(ev.fromUid || '') === myUid) continue; // 내가 놓은 바나나는 이미 로컬에 있다
        const at = Number(ev.at) || now;
        if (now - at > lifetimeMs + 3000) continue; // 오래된 이벤트는 무시
        if (at - now > 10000) continue; // 미래 시각(시계 오차) 방어
        if (Number.isFinite(raceStartedAt) && raceStartedAt > 0 && at < raceStartedAt - 2000) continue; // 지난 경기에 놓인 바나나는 새 경기에 나오지 않게
        this.bananaField.place({
          bid,
          u,
          lat,
          ownerUid: String(ev.fromUid || ''),
          placedAt: at,
          armAt: at + CONFIG.bananaArmDelay * 1000,
          expiresAt: at + lifetimeMs,
        });
      } else if (ev.type === 'banana_hit') {
        const bid = String(ev.bid || '').slice(0, 48);
        if (!bid) continue;
        this._bananaHits.add(bid);
        const removed = this.bananaField.remove(bid);
        if (removed) {
          this.effects.pickup({ x: removed.x, y: removed.y + 0.4, z: removed.z }, 0xffe14d);
        }
        const victimUid = String(ev.fromUid || '');
        if (victimUid && victimUid !== myUid) {
          const rc = this.remoteCars.get(victimUid);
          if (rc) rc.applySpinOut(CONFIG.bananaSpinDuration, { visualOnly: true, dir: 1 });
          const name = rc?.name || this._players?.[victimUid]?.nickname || '다른 레이서';
          this.hud.pushEvent(`🍌 ${name}님이 바나나를 밟았어요!`);
        }
      }
    }
  }

  // ── 퀴즈 이벤트 ───────────────────────────────────────
  _onQuizEvent(e) {
    if (e.type === 'start') {
      this.hud.showQuiz(e.question, e.timeLimit);
      this.hud.setQuizSlot('폭탄 퀴즈! 10초 안에 정답', 1, true);
      this.hud.pushEvent('폭탄 퀴즈 — 숫자 1~4로 정답 제출');
    } else if (e.type === 'resolve') {
      this._applyQuizResolution(e);
    } else if (e.type === 'unavailable') {
      this._quizUnavailable();
    } else if (e.type === 'end') {
      this.hud.hideQuiz();
      this.hud.setQuizSlot('다음 퀴즈 준비', 0, false);
    }
  }

  /** 출제할 문제를 만들지 못했을 때 — 화면을 비워 둔 채 조용히 지나가지 않게 알린다 */
  _quizUnavailable() {
    this.hud.hideQuiz();
    this.hud.setQuizSlot('이번 문제를 불러오지 못했습니다 — 다음 문제로 넘어갑니다', 0, false);
    if (!this._quizUnavailableWarned) {
      this._quizUnavailableWarned = true;
      this.hud.showToast('퀴즈 문제를 불러오지 못했습니다 — 퀴즈 세트를 다시 골라 주세요', 'warn', 4200);
    }
  }

  /** 멀티플레이 공용(서버 동기화) 퀴즈 이벤트 */
  _onSyncedQuizEvent(e) {
    if (e.type === 'prep') {
      this.hud.setQuizSlot('폭탄 퀴즈 준비…', 1, true);
      return;
    }
    if (e.type === 'start') {
      this.hud.showQuiz(e.question, e.timeLimit || this.syncQuiz.timeLimitSec);
      this.hud.setQuizSlot(`폭탄 퀴즈! ${Math.ceil(e.timeLimit || this.syncQuiz.timeLimitSec)}초`, 1, true);
      this.hud.pushEvent('폭탄 퀴즈 — 모두 같은 문제! 숫자 1~4로 제출');
      return;
    }
    if (e.type === 'unavailable') {
      this._quizUnavailable();
      return;
    }
    if (e.type === 'resolve') {
      this._applyQuizResolution(e);
      return;
    }
    if (e.type === 'end') {
      this.hud.hideQuiz();
      this.hud.setQuizSlot(this._quizMode === 'sync' ? '다음 퀴즈를 기다리는 중' : '다음 퀴즈 준비', 0, false);
    }
  }

  /** 정답/오답 처리 — 싱글·멀티 공통(운영자 관전자는 보상·폭발 없음) */
  _applyQuizResolution(e) {
    this.hud.resolveQuiz(e);
    if (e.unscored || e.correctIndex < 0) {
      // 문제 원본을 모르는 라운드(다른 참가자가 없는 세트) — 채점·페널티 없음
      this.hud.setQuizSlot('채점할 수 없는 문제 — 넘어갑니다', 0, false);
      return;
    }
    const correctText = e.correct ? '정답! 아이템 지급' : e.reason === 'timeout' ? '시간 초과 — 폭발!' : '오답 — 폭발!';
    this.hud.setQuizSlot(correctText, 0, !e.correct);
    if (this.isSpectator) return; // 관전자는 경기 참가자가 아니다
    if (e.correct) {
      this._applyStreakBonus(e.streak);
      const type = ITEM_KEYS[Math.floor(Math.random() * ITEM_KEYS.length)];
      const granted = this.items.grant(type);
      if (!granted) {
        this.items.slots.shift();
        this.items.slots.push(type);
        this.hud.showToast(`아이템 교체 · ${ITEM_TYPES[type].name}`, 'good', 1400);
      }
      this.hud.setItems(this.items, this.car);
      this.hud.pushEvent(`퀴즈 정답 · ${ITEM_TYPES[type].name} 획득!`);
    } else {
      this.car.stun(CONFIG.quizStopTime);
      this.effects.explosion(this.car.group.position);
      this.hud.flashOverlay('danger', 700);
      this.hud.pushEvent(`${this.car.name} 폭발! ${CONFIG.quizStopTime}초 정지`);
      this.cameraRig.addShake(1.25);
    }
  }

  /** 현재 화면에 쓰는 퀴즈 상태(로컬 또는 동기화) */
  _quizView() {
    return this._quizMode === 'sync' ? this.syncQuiz : this.quiz;
  }

  /** 서버 스냅샷의 quiz 를 반영하고, 방장이면 15초 격자에 맞춰 새 라운드를 발행한다 */
  _syncQuizTick() {
    const now = serverNow();
    const raw = this._roomMeta?.quiz || null;
    const sync = this.syncQuiz;

    if (raw) {
      if (this._syncRoundId !== raw.id || this._syncRoundStartedAt !== raw.startedAt) {
        this._syncRoundId = raw.id || null;
        this._syncRoundStartedAt = raw.startedAt ?? null;
        sync.applyRound(raw, now);
      }
    } else if (this._syncRoundId !== null) {
      this._syncRoundId = null;
      this._syncRoundStartedAt = null;
      sync.applyRound(null, now);
    }
    sync.tick(now);

    if (this.isHostOperator && this.state === 'racing') {
      const round = this.hostQuiz.due(now);
      if (round) {
        room.publishQuizRound(round).catch((err) => {
          this._quizSyncError = String(err?.message || err);
          this.hud.setQuizSlot('퀴즈 동기화 오류 — 다음 문제로 넘어갑니다', 0, false);
          // 원인을 한 번만 크게 알린다(대개 Realtime Database 규칙 미게시 → 쓰기 거부)
          if (!this._quizSyncWarned) {
            this._quizSyncWarned = true;
            this.hud.showToast('퀴즈를 DB에 올리지 못했습니다 — Realtime Database 규칙 게시를 확인하세요', 'warn', 6000);
          }
        });
      }
    }
  }

  _applyStreakBonus(streak) {
    const tier = CONFIG.streakTiers.find((t) => t.count === streak);
    if (!tier) return;
    this.car.applyBoost(tier.boost, 1.12);
    this.hud.showToast(`${streak}연속 정답! ${tier.boost}초 부스트 🚀`, 'good', 2200);
    this.hud.pushEvent(`${streak}연속 정답 보너스 +${tier.boost}초`);
  }

  // ── 프레임 루프 ─────────────────────────────────────────
  _loop(now) {
    requestAnimationFrame(this._loop);
    let realDt = (now - this._lastTimestamp) / 1000;
    this._lastTimestamp = now;
    if (!isFinite(realDt) || realDt <= 0) realDt = 0.016;
    // 물리 계산은 프레임이 튈 때를 대비해 0.08초로 자른다.
    let dt = realDt > 0.08 ? 0.08 : realDt;
    // 경기 시간(타이머·퀴즈 주기)은 실제 흐른 시간을 쓴다 —
    // 프레임이 느린 기기에서 시간이 천천히 흘러 15초 퀴즈가 늦거나 아예 안 뜨던 문제를 막는다.
    this._realDt = Math.min(realDt, 0.5);
    this._frame++;

    this._updateFps(dt);
    // 기믹 장식(부스트 게이트 링·착지 표시) 애니메이션은 모든 화면에서 돈다
    this.track?.update?.(dt);

    if (this.state === 'menu' || this.state === 'custom') {
      this._updateMenuCamera(dt);
      this.effects.update(dt);
      this.sceneRig.followShadow(this.car.group.position);
      this.sceneRig.render(dt);
      return;
    }

    if (this.state === 'paused') {
      this.sceneRig.render(dt);
      return;
    }

    if (this.state === 'countdown') {
      this.countdownT -= dt;
      const display = this.countdownT > 2.9 ? '3' : this.countdownT > 1.9 ? '2' : this.countdownT > 0.9 ? '1' : 'GO!';
      if (display !== this._lastCountdown) {
        this._lastCountdown = display;
        this.hud.showCountdown(display);
        this.audio.countdown(display === 'GO!');
      }
      if (this.countdownT <= 0) {
        this.state = 'racing';
        this.hud.hideCountdown();
        if (this._quizMode === 'sync') {
          this.hostQuiz.reset();
          if (this.isHostOperator) this.hostQuiz.start(serverNow());
          if (this.isSpectator) this._beginOperatorSpectate();
          // 직접 참가하는 운영자: 경기 중에도 일시정지·강제 종료를 할 수 있는 미니 바
          this._showOperatorFloat(this.isMultiplayer && this.isHostOperator && !this.isSpectator);
        } else {
          this.quiz.start(0);
        }
        this.hud.pushEvent('레이스 시작!');
      }
      // 출발 직전 미세한 엔진 회전
      this.car.update(dt, { steer: 0 }, false);
      this.cameraRig.update(dt, 0);
      this._updateHudStatic();
      this.sceneRig.render(dt);
      return;
    }

    if (this.state === 'podium') {
      this.podium.update(dt, this.camera);
      this.sceneRig.followShadow(this.podium.origin);
      this.sceneRig.render(dt);
      return;
    }

    if (this.state === 'slowmo_replay') {
      this._updateSlowmoReplay(dt);
      this.sceneRig.render(dt);
      return;
    }

    this._updateRace(dt);
    this.sceneRig.render(dt);
  }

  _updateRace(dt) {
    const racing = this.state === 'racing';
    const waiting = this.state === 'waiting_finish';
    if (racing || waiting) this.raceTime += this._realDt || dt;

    if (racing) {
      if (this.isSpectator) {
        // 운영자(관전자)는 트랙에 차를 두지 않는다 — 완주 후 관전과 같은 카메라만 움직인다
      } else {
        const input = { steer: this.input.steer };
        this.car.update(dt, input, true);
      }
    } else if (waiting) {
      // 완주 후 내 차는 부드럽게 감속 정차
      this.car.speed *= Math.exp(-3.2 * dt);
      if (this.car.speed < 0.3) this.car.speed = 0;
      this.car.update(dt, { steer: 0 }, false);
    }

    if (racing && !this.isSpectator) {
      this._resolveCarCollisions(dt);
      this._updateBoostPads(dt);
      this._updateJumpRamps(dt);
      this._updateBoostGates(dt);
      this._updateSlipstream(dt);
      this._updateBumpers(dt);
      this._updateBananas(dt);
    } else if (racing && this.isSpectator) {
      this.bananaField.update(dt);
      this.bananaField.expire(Date.now());
    }
    this._smoothRemoteCars(dt);
    this.world.update(dt);

    // 1등 결승선 통과 감지 + 슬로우모션 리플레이 버퍼 기록
    this._recordReplayFrame(dt);
    this._checkWinnerCrossed();

    // 순위 계산 (20Hz — 매 프레임 객체 생성 줄이기)
    this._standingsT += dt;
    if (this._standingsT >= 0.05) {
      this._standingsT = 0;
      this._updateStandings();
    }

    // 랩 변화 알림
    if (this.car.lap !== this._lastLap) {
      this._lastLap = this.car.lap;
      if (this.car.lap > 0 && this.car.lap < CONFIG.laps) {
        this.audio.lap();
        this.hud.showToast(
          this.car.lap === CONFIG.laps - 1 ? '마지막 바퀴!' : `LAP ${this.car.lap + 1} / ${CONFIG.laps}`,
          'good',
          1800
        );
        this.hud.pushEvent(this.car.lap === CONFIG.laps - 1 ? '마지막 바퀴 진입!' : `${this.car.lap + 1}바퀴째 시작`);
      }
    }

    if (racing) {
      if (this._quizMode === 'sync') this._syncQuizTick();
      else this.quiz.update(dt, this.raceTime);
    }

    // 이펙트 (임시 벡터 재사용)
    if (this.car.isBoosting) {
      this._tmpV1.set(Math.sin(this.car.yaw), 0, Math.cos(this.car.yaw));
      this.effects.boostTrail(this.car.group.position, this._tmpV1);
      this._boostRingT = (this._boostRingT || 0) + dt;
      if (this._boostRingT >= 0.12) {
        this._boostRingT = 0;
        this.effects.boostRing(this.car.group.position, this._tmpV1, 0x9be8ff);
      }
      if (this.cameraRig.shake < 0.12) this.cameraRig.addShake(0.06);
    }
    if (this.car.offroad && Math.abs(this.car.speed) > 6) {
      this._tmpV1.set(Math.sin(this.car.yaw), 0, Math.cos(this.car.yaw));
      this.effects.dust(this.car.group.position, this._tmpV1);
    }
    this.effects.update(dt);

    // 카메라 (관전 중이면 선택된 선수 카메라, 아니면 내 차)
    const speedRatio = this.car.speed / CONFIG.cruiseSpeed;
    const spectating = this._spectateMode !== 'none' && (this._spectateBarVisible || this.isSpectator);
    if ((waiting || this.isSpectator) && spectating) {
      this._updateSpectateCamera(dt);
    } else {
      this.cameraRig.update(dt, speedRatio);
      this.sceneRig.followShadow(this.car.group.position);
    }

    if (waiting) {
      this._waitTimeoutT += dt;
      this._updateSpectateStatus();
      if (this._checkAllFinished() || this._waitTimeoutT > 24) {
        this._startSlowmoReplay();
      }
    } else if (this.isSpectator && racing) {
      this._updateSpectateStatus();
    }

    // HUD
    this._updateHudStatic();

    const quizView = this._quizView();
    if (quizView.active) {
      const limit = this._quizMode === 'sync' ? quizView.timeLimitSec : CONFIG.quizTimeLimit;
      this.hud.updateQuizTick(quizView.timeLeft, limit);
      const ratio = quizView.timeLeft / Math.max(1, limit);
      this.hud.setQuizSlot(`폭탄 퀴즈! ${Math.ceil(quizView.timeLeft)}초`, ratio, true);
    } else if (this._quizMode === 'local' && this.quiz.state === 'idle') {
      const remain = Math.max(0, this.quiz.nextAt - this.raceTime);
      this.hud.setQuizSlot(`다음 퀴즈까지 ${Math.ceil(remain)}초`, 1 - Math.min(1, remain / CONFIG.quizInterval), false);
    }
    // 엔진음
    this.audio.updateEngine(speedRatio, this.car.isBoosting, racing && this.car.stunTimer <= 0 && !this.isSpectator);

    // 온라인 멀티플레이 상태 전송 (8Hz · 변동분만 · 소수점 반올림으로 페이로드 축소)
    if (racing && this.isMultiplayer && !this.isSpectator) {
      this._netSyncT += dt;
      this._slowSyncT = (this._slowSyncT || 0) + dt;
      if (this._netSyncT >= 0.125) {
        this._netSyncT = 0;
        const snapDist = Math.round(this.car.raceDistance * 1000) / 1000;
        const snapLat = Math.round(this.car.lateral * 10) / 10;
        const snapSpeed = Math.round(this.car.speed * 10) / 10;
        const snapYaw = Math.round(this.car.yaw * 100) / 100;
        const key = `${snapDist}|${snapLat}|${snapSpeed}|${snapYaw}`;
        // 관전자(운영자·완주자)가 볼 수 있도록 연속 정답·보유 아이템은 1초에 한 번만 함께 보낸다
        const slowDue = this._slowSyncT >= 1;
        if (slowDue) this._slowSyncT = 0;
        if (key !== this._lastNetKey || slowDue) {
          this._lastNetKey = key;
          const payload = {
            lap: Math.max(0, this.car.lap),
            progress: this.car.progress,
            dist: snapDist,
            lateral: snapLat,
            speed: snapSpeed,
            yaw: snapYaw,
          };
          if (slowDue) {
            payload.streak = this._quizView().streak;
            payload.items = this.items.slots.filter(Boolean);
          }
          room.sendState(payload).catch(() => {});
        }
      }
    }

    // 자동 성능 조정
    this._autoQuality(dt);
  }

  /** 평균 FPS 를 보고 단계적으로 품질을 낮춘다 (한 번에 한 단계) */
  _autoQuality() {
    if (this._fpsChecked || !Number.isFinite(this._fpsAvg)) return;
    if (this._fpsAvg >= 48) {
      this._fpsBadWindows = 0;
      return;
    }
    this._fpsBadWindows = (this._fpsBadWindows || 0) + 1;
    if (this._fpsBadWindows < 2) return;
    this._fpsBadWindows = 0;
    const changed = this.sceneRig.lowerQuality();
    if (changed) {
      this.hud.showToast('성능에 맞춰 그래픽을 자동 조정했습니다', '', 2000);
      // 더 내릴 단계가 없으면 더 이상 확인하지 않는다
      if (!this.sceneRig.hasMoreQualitySteps?.()) this._fpsChecked = true;
    } else {
      this._fpsChecked = true;
    }
  }

  // ── 순위 계산 (ranking.js 단일 기준) ──────────────────────
  _racerEntries() {
    const laps = CONFIG.laps;
    const out = [];
    if (!this.isSpectator) {
      out.push({
        id: 'me',
        name: this.car.name,
        me: true,
        car: this.car,
        lap: this.car.lap,
        progress: this.car.progress,
        distance: raceDistance(this.car.lap, this.car.progress),
        finished: this.car.lap >= laps || !!this.car.finishedAt,
        finishTime: Number.isFinite(this.car.finishedAt) ? this.car.finishedAt : null,
        finishOrder: this._myFinishOrder,
        color: this.car.color,
      });
    }
    for (const [uid, rc] of this.remoteCars) {
      out.push({
        id: uid,
        name: rc.name,
        me: false,
        car: rc,
        lap: rc.lap,
        progress: rc.progress,
        distance: raceDistance(rc.lap, rc.progress),
        finished: rc.lap >= laps,
        finishTime: Number.isFinite(rc.finishedAt) ? rc.finishedAt : null,
        finishOrder: rc.finishOrder || 0,
        color: rc.color,
      });
    }
    return out;
  }

  _updateStandings() {
    const entries = this._racerEntries();
    // 원격 선수 완주 순서 보정 (기록이 없으면 발견 순서)
    for (const e of entries) {
      if (!e.me && e.finished && !e.finishOrder) e.finishOrder = ++this._finishSeq;
    }
    const standings = computeStandings(entries, CONFIG.laps);
    this._standings = standings;
    this._hudTotal = standings.length;
    const idx = standings.findIndex((r) => r.me);
    this._myRank = idx >= 0 ? idx + 1 : 0;
    return standings;
  }

  // ── 차체끼리 물리 충돌(범핑) ─────────────────────────────
  _resolveCarCollisions(dt) {
    if (this._bumpCooldown > 0) this._bumpCooldown -= dt;
    if (!this.isMultiplayer || this.isSpectator || this.remoteCars.size === 0) return;

    const minDist = 3.35;
    const minDist2 = minDist * minDist;
    const s = this._tmpSample || (this._tmpSample = { p: new THREE.Vector3(), t: new THREE.Vector3(), l: new THREE.Vector3() });

    for (const rc of this.remoteCars.values()) {
      if (rc.lap >= CONFIG.laps) continue;
      const rx = rc.group.position.x;
      const rz = rc.group.position.z;
      const dx = this.car.position.x - rx;
      const dz = this.car.position.z - rz;
      const d2 = dx * dx + dz * dz;
      if (d2 <= 0.0001 || d2 >= minDist2) continue;

      const d = Math.sqrt(d2);
      const nx = dx / d;
      const nz = dz / d;
      const overlap = minDist - d;
      this.car.position.x += nx * overlap * 0.9;
      this.car.position.z += nz * overlap * 0.9;
      this.car.clampToTrack?.();

      this.track.sampleAt(this.car.progress, s);
      const latPush = nx * s.l.x + nz * s.l.z;
      const alongPush = nx * s.t.x + nz * s.t.z;
      this.car._wallRoll = THREE.MathUtils.clamp(-latPush * 0.22, -0.22, 0.22);
      this.car.yaw -= latPush * 0.055;
      this.car.speed = Math.max(14, this.car.speed + alongPush * 2.5 - 2.2);

      if (this._bumpCooldown <= 0) {
        this._bumpCooldown = 0.22;
        this.cameraRig.addShake(0.26);
        this._tmpV2.set((this.car.position.x + rx) * 0.5, this.car.group.position.y + 0.5, (this.car.position.z + rz) * 0.5);
        this.effects.dust(this._tmpV2, this.car.forwardInto(this._tmpV1));
        this.audio.pickup?.();
      }
    }
  }

  // ── 도로 위 부스트(가속) 발판 ────────────────────────────
  _updateBoostPads(dt) {
    if (!this.track.boostPads) return;
    for (const pad of this.track.boostPads) {
      if (pad.cooldown > 0) {
        pad.cooldown -= dt;
        continue;
      }
      const dx = this.car.position.x - pad.position.x;
      const dz = this.car.position.z - pad.position.z;
      if (dx * dx + dz * dz < pad.radius * pad.radius) {
        pad.cooldown = 2.0;
        this.car.applyBoost(1.6, 1.28);
        this.effects.pickup(pad.position, '#38bdf8');
        this.cameraRig.addShake(0.2);
        this.audio.boost();
        this.hud.showToast('가속 발판! ⚡', 'good', 1100);
      }
    }
  }

  // ── 점프대(부스트 램프) ─────────────────────────────────
  /** 점프대를 밟으면 공중으로 날아오르고, 착지하면 먼지·충격파와 함께 짧은 부스트를 받는다 */
  _updateJumpRamps(dt) {
    const ramps = this.track.jumpRamps;
    if (!ramps || !ramps.length) return;
    const len = this.track.length;
    for (const ramp of ramps) {
      if (ramp.cooldown > 0) {
        ramp.cooldown -= dt;
        continue;
      }
      if (this.car.airborne || this.car.speed < 10) continue;
      if (!insideProgressWindow(this.car.progress, ramp.u, ramp.length, len)) continue;
      if (!insideLateralWindow(this.car.lateral, ramp.lat, ramp.halfWidth)) continue;
      if (!this.car.launch(CONFIG.jumpVelocity)) continue;
      ramp.cooldown = 1.4;
      this.effects.pickup(this.car.group.position, 0x7dd3fc);
      this.effects.boostRing(this.car.group.position, this.car.forwardInto(this._tmpV1), 0x9be8ff);
      this.cameraRig.addShake(0.32);
      this.audio.boost();
      this.hud.showToast('점프대! 🚀', 'good', 1000);
      this.hud.pushEvent('점프대 발사! 공중에서 착지 보너스를 노려요');
    }
  }

  /** 점프대 착지 연출 + 착지 보너스 */
  _onCarLand(airTime) {
    const pos = this.car.group.position;
    this.effects.landing(pos);
    this.cameraRig.addShake(Math.min(0.7, 0.22 + airTime * 0.35));
    this.audio.pickup?.();
    if (this.car.stunTimer <= 0) {
      this.car.applyBoost(CONFIG.jumpLandBoost, CONFIG.jumpLandBoostMultiplier);
    }
    const air = airTime >= 0.6 ? `에어 타임 ${airTime.toFixed(1)}초! ` : '';
    this.hud.showToast(`${air}착지 보너스 ⚡`, 'good', 1200);
  }

  // ── 부스트 게이트(링 통과 가속) ──────────────────────────
  _updateBoostGates(dt) {
    const gates = this.track.boostGates;
    if (!gates || !gates.length) return;
    const len = this.track.length;
    for (const gate of gates) {
      if (gate.cooldown > 0) {
        gate.cooldown -= dt;
        continue;
      }
      if (!insideProgressWindow(this.car.progress, gate.u, gate.length, len)) continue;
      if (!insideLateralWindow(this.car.lateral, gate.lat, gate.halfWidth)) continue;
      if (this.car.airborne) continue; // 공중에서 링을 지나면 통과로 치지 않는다
      gate.cooldown = 2.6;
      this.car.applyBoost(CONFIG.gateBoostDuration, CONFIG.gateBoostMultiplier);
      this.effects.boostRing(this.car.group.position, this.car.forwardInto(this._tmpV1), 0xfde047);
      this.effects.pickup(this.car.group.position, 0xfde047);
      this.cameraRig.addShake(0.24);
      this.audio.boost();
      this.hud.showToast('부스트 게이트 통과! ⚡⚡', 'good', 1300);
      this.hud.pushEvent('부스트 게이트 통과 — 추가 가속!');
    }
  }

  // ── 슬립스트림 (앞차 뒤 추격 가속) ───────────────────────
  _updateSlipstream(dt) {
    if (this.car.stunTimer > 0 || !this.isMultiplayer || this.isSpectator || this.remoteCars.size === 0) {
      this._slipstreamT = 0;
      return;
    }
    let drafting = false;
    const fwd = this.car.forwardInto(this._tmpV1);
    for (const rc of this.remoteCars.values()) {
      const dx = rc.group.position.x - this.car.position.x;
      const dz = rc.group.position.z - this.car.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 4.2 && dist < 18) {
        const dot = (dx * fwd.x + dz * fwd.z) / dist;
        if (dot > 0.92) {
          drafting = true;
          break;
        }
      }
    }
    if (drafting) {
      this._slipstreamT += dt;
      if (this._slipstreamT > 1.8) {
        this._slipstreamT = 0;
        this.car.applyBoost(1.4, 1.18);
        this.hud.showToast('슬립스트림 가속! 💨', 'good', 1200);
      }
    } else {
      this._slipstreamT = Math.max(0, this._slipstreamT - dt * 1.5);
    }
  }

  // ── 무빙 카툰 범퍼 (2026-12-23 맵 개편) ──────────────────
  /** 범퍼에 부딪히면 살짝 튕기고 잠깐 감속만 된다 — 끼이거나 트랙 밖으로 떨어지지 않는다 */
  _updateBumpers(dt) {
    const bumpers = this.track.bumpers;
    if (!bumpers || !bumpers.length) return;
    for (const b of bumpers) {
      if (b.cooldown > 0) {
        b.cooldown -= dt;
        continue;
      }
      if (this.car.airborne && this.car.airY > 1.0) continue;
      const dx = this.car.position.x - b.position.x;
      const dz = this.car.position.z - b.position.z;
      const r = (b.radius || 2.15) + 0.95;
      if (dx * dx + dz * dz > r * r) continue;
      if (Math.abs(this.car.position.y - b.position.y) > 1.8) continue;
      const d = Math.sqrt(Math.max(dx * dx + dz * dz, 0.0001));
      const nx = dx / d;
      const nz = dz / d;
      const push = r - d + 0.35;
      this.car.position.x += nx * push;
      this.car.position.z += nz * push;
      this.car.clampToTrack?.();
      this.car.speed = Math.max(16, this.car.speed * 0.7);
      const away = Math.sign(this.car.lateral - b.lateral) || (Math.random() < 0.5 ? -1 : 1);
      this.car.yaw -= away * 0.06;
      this.car.boostTimer = 0;
      b.cooldown = 0.9;
      this.cameraRig.addShake(0.32);
      this.effects.dust(this.car.group.position, this.car.forwardInto(this._tmpV1));
      this.audio.bumper?.();
      this.hud.showToast('통통 범퍼! 튕겨 나갔어요', 'warn', 1200);
      this.hud.pushEvent('통통 범퍼에 부딪혔어요 — 살짝 튕김!');
    }
  }

  /** 현재 레이스 참가자 수 (관전 전용 운영자는 제외) */
  _racerTotal() {
    if (this.isSpectator) return Math.max(0, this.remoteCars.size);
    return Math.max(1, this._hudTotal || 1 + this.remoteCars.size);
  }

  _updateHudStatic() {
    const total = this._racerTotal();
    const watch = this._spectateMode !== 'none' ? this._currentWatch() : null;

    // 관전 중이면 HUD도 "보고 있는 선수" 기준으로 표시한다
    if (watch && (this._spectateMode === 'operator' || !watch.me)) {
      const car = watch.car;
      const entry = this._standings.find((r) => r.id === watch.id);
      const rank = entry?.rank || 1;
      const lap = Math.max(1, Math.min((car?.lap ?? -1) + 1, CONFIG.laps));
      this.hud.setLap(lap, CONFIG.laps);
      this.hud.setTimer(this.raceTime);
      this.hud.setRank(rank, total);
      this.hud.setStreak(Number(car?.streak || 0));
      this.hud.setSpeed(Math.round((car?.speed || 0) * 3.6), false);
      this.hud.setItems({ slots: car?.items || [], lastUsed: null }, this.car);
      this.hud.drawSpeedo(Math.round((car?.speed || 0) * 3.6), false);
      this.hud.drawMinimap(
        { x: car?.group.position.x ?? 0, z: car?.group.position.z ?? 0, yaw: car?.yaw ?? 0, watched: true },
        this._minimapMarks(watch.id)
      );
      return;
    }

    const rank = this._finalRank || this._myRank || 1;
    this.hud.setLap(Math.max(1, Math.min(this.car.lap + 1, CONFIG.laps)), CONFIG.laps);
    this.hud.setTimer(this.raceTime);
    this.hud.setRank(rank, total);
    this.hud.setStreak(this._quizView().streak);
    this.hud.setSpeed(this.car.kmh, this.car.isBoosting);
    this.hud.setItems(this.items, this.car);
    // 캔버스 2D(속도계·미니맵)는 HUD 내부에서 스로틀해 그린다
    this.hud.drawSpeedo(this.car.kmh, this.car.isBoosting);
    this.hud.drawMinimap(
      { x: this.car.group.position.x, z: this.car.group.position.z, yaw: this.car.yaw },
      this._minimapMarks()
    );
  }

  _minimapMarks(watchedId = null) {
    if (this.remoteCars.size === 0) return null;
    const out = this._marks || (this._marks = []);
    out.length = 0;
    let i = 0;
    for (const [uid, rc] of this.remoteCars) {
      const slot = this._markPool?.[i] || ((this._markPool || (this._markPool = []))[i] = { x: 0, z: 0, color: '' });
      slot.x = rc.group.position.x;
      slot.z = rc.group.position.z;
      slot.color = rc.cssColor || '#ff3ea5';
      slot.watched = watchedId === uid;
      out.push(slot);
      i++;
    }
    return out;
  }

  _rank() {
    return this._finalRank || this._myRank || 1;
  }

  finish() {
    if (this.state === 'waiting_finish' || this.state === 'slowmo_replay' || this.state === 'podium' || this.state === 'finished') return;
    this.car.finishedAt = this.raceTime;
    this._myFinishOrder = ++this._finishSeq;
    this._updateStandings();
    this._finalRank = this._myRank || 1;

    // 리플레이 대상(1등) 확정 — 내가 1등이 아니어도 실제 1등의 결승선 통과 장면을 보여준다
    if (this._winnerId === null) {
      const top = this._standings[0];
      if (top) {
        this._winnerId = top.id;
        this._winnerName = top.name;
        this._winnerCrossedAt = Number.isFinite(top.finishTime) ? top.finishTime : this.raceTime;
      } else {
        this._winnerId = 'me';
        this._winnerName = this.car.name;
        this._winnerCrossedAt = this.raceTime;
      }
    }

    this.hud.hideQuiz();
    this.audio.updateEngine(0, false, false);
    this._showOperatorFloat(false);

    if (this.isMultiplayer && !this.isSpectator) {
      room.sendState({
        lap: CONFIG.laps,
        progress: 0,
        dist: CONFIG.laps,
        lateral: this.car.lateral,
        speed: 0,
        yaw: this.car.yaw,
        finishedAt: this.raceTime,
        streak: this._quizView().streak,
        items: this.items.slots.filter(Boolean),
      }).catch(() => {});
    }

    if (this._checkAllFinished()) {
      // 나 혼자(또는 마지막 완주자)라면 바로 리플레이 → 시상대
      this.state = 'waiting_finish';
      this.hud.showToast('결승선 통과!', 'good', 1800);
      this._startSlowmoReplay();
      return;
    }

    this.state = 'waiting_finish';
    this._spectateIndex = -1;
    this._waitTimeoutT = 0;
    this.hud.showToast(`결승선 통과! ${this._finalRank}위 · 다른 레이서를 기다리는 중…`, 'good', 2400);
    this._beginPostFinishSpectate();
  }

  // ── 관전 시스템 (운영자 관전 · 완주 후 관전 공통) ─────────────────
  _bindSpectateUI() {
    const on = (id, fn) => document.getElementById(id)?.addEventListener('click', fn);
    on('btn-spec-prev', () => this._cycleSpectate(-1));
    on('btn-spec-next', () => this._cycleSpectate(1));
    on('btn-spec-me', () => this._watchMe());
    on('btn-spec-auto', () => this._toggleAutoFollow());
    on('btn-spec-pause', () => this._operatorPauseToggle());
    on('btn-spec-end', () => this._operatorEndRace());
    // 직접 참가하는 운영자용 미니 바 (경기 중 일시정지·강제 종료)
    on('btn-op-pause', () => this._operatorPauseToggle());
    on('btn-op-end', () => this._operatorEndRace());
    document.querySelectorAll('[data-cam]').forEach((btn) => {
      btn.addEventListener('click', () => this._setSpectateCam(btn.dataset.cam));
    });
    const roster = document.getElementById('spectate-roster');
    roster?.addEventListener('click', (e) => {
      const chip = e.target?.closest?.('[data-watch]');
      if (!chip) return;
      this._watchId(chip.dataset.watch);
    });
    on('btn-replay-skip', () => {
      if (this.state === 'slowmo_replay') {
        this._showReplayBanner(false);
        this._enterPodium();
      }
    });
    // 키보드: 관전 중 ←/→ (또는 A/D) 로 대상을 바꾼다
    window.addEventListener('keydown', (e) => {
      if (this._spectateMode === 'none') return;
      const tag = String(e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'a' || k === 'A') this._cycleSpectate(-1);
      else if (k === 'ArrowRight' || k === 'd' || k === 'D') this._cycleSpectate(1);
      else return;
      e.preventDefault?.();
    }, { capture: true });
  }

  _bindMenuDrag() {
    const onDown = (clientX) => {
      if (this.state !== 'menu' && this.state !== 'custom') return;
      this._menuDragging = true;
      this._menuLastX = clientX;
    };
    const onMove = (clientX) => {
      if (!this._menuDragging) return;
      const dx = clientX - this._menuLastX;
      this._menuLastX = clientX;
      this._menuAngle -= dx * 0.012;
    };
    const onUp = () => { this._menuDragging = false; };
    this.canvas.addEventListener('pointerdown', (e) => onDown(e.clientX));
    window.addEventListener('pointermove', (e) => onMove(e.clientX));
    window.addEventListener('pointerup', onUp);
  }

  /** 직접 참가하는 운영자의 미니 제어 바 (경기 중 일시정지·강제 종료) */
  _showOperatorFloat(show) {
    const el = document.getElementById('op-float');
    if (!el) return;
    el.hidden = !show;
  }

  _showSpectateBar(show, { operator = false } = {}) {
    const bar = document.getElementById('spectate-bar');
    this._spectateBarVisible = !!show;
    if (!bar) return;
    bar.hidden = !show;
    bar.classList.toggle('is-operator', !!operator);
    const hostControls = document.getElementById('spectate-host-controls');
    if (hostControls) hostControls.hidden = !operator;
    const meBtn = document.getElementById('btn-spec-me');
    if (meBtn) meBtn.hidden = !!this.isSpectator;
  }

  _showReplayBanner(show, winnerName = '', cutText = '') {
    const banner = document.getElementById('replay-banner');
    const letterbox = document.getElementById('replay-letterbox');
    if (letterbox) letterbox.hidden = !show;
    if (!banner) return;
    banner.hidden = !show;
    const el = document.getElementById('replay-winner');
    const cutEl = document.getElementById('replay-cut');
    if (el && winnerName) el.textContent = `${winnerName} 1등 골인!`;
    if (cutEl) cutEl.textContent = cutText || '';
  }

  /** 관전 가능한 대상 — 순위 순서(관전 전용이면 참가자 목록만) */
  _watchList() {
    const list = [];
    if (!this.isSpectator) {
      list.push({ id: 'me', name: this.car.name, car: this.car, me: true, color: this.car.cssColor });
    }
    for (const [uid, rc] of this.remoteCars) {
      list.push({ id: uid, name: rc.name, car: rc, me: false, color: rc.cssColor });
    }
    const rankMap = new Map(this._standings.map((r) => [r.id, r.rank]));
    list.sort((a, b) => (rankMap.get(a.id) ?? 99) - (rankMap.get(b.id) ?? 99));
    this._spectateList = list;
    return list;
  }

  /** 지금 보고 있는 대상 (자동 추적이면 선두) */
  _currentWatch() {
    const list = this._watchList();
    if (!list.length) return null;
    if (this._spectateAuto) {
      const leaderId = this._standings[0]?.id || null;
      const idx = list.findIndex((w) => w.id === leaderId);
      return list[idx >= 0 ? idx : 0];
    }
    if (this._spectateIndex < 0) return list.find((w) => w.me) || list[0];
    return list[this._spectateIndex] || list[0];
  }

  _cycleSpectate(dir) {
    if (this._spectateMode === 'none') return;
    const list = this._watchList();
    if (!list.length) return;
    const cur = this._currentWatch();
    const curIdx = cur ? list.findIndex((w) => w.id === cur.id) : -1;
    this._spectateAuto = false;
    this._spectateIndex = (curIdx + dir + list.length) % list.length;
    this._setSpectateAutoButton();
    this._updateSpectateStatus(true);
  }

  _watchId(id) {
    const list = this._watchList();
    const idx = list.findIndex((w) => w.id === id);
    if (idx < 0) return;
    this._spectateAuto = false;
    this._spectateIndex = idx;
    this._setSpectateAutoButton();
    this._updateSpectateStatus(true);
  }

  _watchMe() {
    if (this.isSpectator) return;
    const list = this._watchList();
    const idx = list.findIndex((w) => w.me);
    this._spectateAuto = false;
    this._spectateIndex = idx >= 0 ? idx : -1;
    this._setSpectateAutoButton();
    this._updateSpectateStatus(true);
  }

  _toggleAutoFollow() {
    this._spectateAuto = !this._spectateAuto;
    if (this._spectateAuto) this._spectateIndex = -1;
    this._setSpectateAutoButton();
    this._updateSpectateStatus(true);
  }

  _setSpectateAutoButton() {
    const btn = document.getElementById('btn-spec-auto');
    if (btn) {
      btn.classList.toggle('is-active', !!this._spectateAuto);
      btn.textContent = this._spectateAuto ? '선두 추적 중 ●' : '선두 추적';
    }
  }

  _setSpectateCam(mode) {
    const allowed = ['chase', 'drone', 'side'];
    this._spectateCam = allowed.includes(mode) ? mode : 'chase';
    document.querySelectorAll('[data-cam]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.cam === this._spectateCam);
    });
    const label = { chase: '추격 시점', drone: '트랙 조감 시점', side: '시네마 시점' }[this._spectateCam];
    this.hud.showToast(`관전 카메라 · ${label}`, '', 1200);
  }

  _operatorPauseToggle() {
    if (!this.isHostOperator) return;
    const type = this.state === 'paused' ? 'resume' : 'pause';
    room.hostCommand({ type }).catch(() => {});
    if (type === 'pause') room.clearQuizRound().catch(() => {});
  }

  _operatorEndRace() {
    if (!this.isHostOperator) return;
    room.clearQuizRound().catch(() => {});
    room.hostCommand({ type: 'end' }).catch(() => {});
  }

  /** 운영자 관전 시작 — 차 없이 완주 후 관전과 같은 카메라/HUD (직접 참가 모드에서는 호출되지 않는다) */
  _beginOperatorSpectate() {
    this._spectateMode = 'operator';
    this._spectateAuto = true;
    this._spectateIndex = -1;
    this._spectateCam = 'drone';
    this._spectateRosterT = 0;
    // 관전 전용이면 출발 그리드·순위·시상대에 포함되지 않는다: 트랙의 내 차를 완전히 숨긴다
    if (this.car) {
      this.car.group.visible = false;
      this.car.speed = 0;
      this.car.boostTimer = 0;
      this.car.stunTimer = 0;
    }
    this._showSpectateBar(true, { operator: true });
    this._showOperatorFloat(false);
    this._setSpectateAutoButton();
    this._setSpectateCamButtonsOnly();
    this.hud.setSpectatorMode?.(true);
    this._updateSpectateStatus(true);
  }

  _beginPostFinishSpectate() {
    this._spectateMode = 'post';
    this._spectateAuto = false;
    this._spectateIndex = -1;
    this._spectateCam = 'chase';
    this._spectateRosterT = 0;
    this._showSpectateBar(true, { operator: this.isHostOperator });
    this._setSpectateAutoButton();
    this._setSpectateCamButtonsOnly();
    this.hud.setSpectatorMode?.(true);
    this._updateSpectateStatus(true);
  }

  _setSpectateCamButtonsOnly() {
    document.querySelectorAll('[data-cam]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.cam === this._spectateCam);
    });
  }

  _spectateLapText(car, me = false) {
    const lap = Math.max(1, Math.min(CONFIG.laps, (car?.lap ?? -1) + 1));
    void me;
    return `${lap}/${CONFIG.laps}`;
  }

  _updateSpectateStatus(force = false) {
    if (this._spectateMode === 'none') return;
    const now = performance.now();
    if (!force && now - (this._lastSpecT || 0) < 180) return;
    this._lastSpecT = now;

    const list = this._watchList();
    const target = this._currentWatch();
    const rankMap = new Map(this._standings.map((r) => [r.id, r.rank]));
    const total = Math.max(1, this.isSpectator ? this.remoteCars.size : this._racerTotal());
    const done = this._standings.filter((r) => r.finished).length;

    const statusEl = document.getElementById('spectate-status');
    if (statusEl) {
      statusEl.textContent = this._spectateMode === 'operator'
        ? `운영자 관전 · ${done}/${total}명 완주`
        : `🏁 완주 대기 (${done}/${total}명 완주)`;
    }
    const targetEl = document.getElementById('spectate-target');
    if (targetEl) targetEl.textContent = target ? `👁 ${target.name}` : '관전 대기';

    const car = target?.car;
    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== text) el.textContent = text;
    };
    setText('spec-rank', target ? `${rankMap.get(target.id) ?? '-'} / ${total}` : '-');
    setText('spec-lap', car ? this._spectateLapText(car, target?.me) : '-');
    setText('spec-speed', car ? `${Math.round((car.speed || 0) * 3.6)} km/h` : '-');
    setText('spec-streak', car ? `${Number(target?.me ? this._quizView().streak : car.streak || 0)}연속` : '-');
    const items = target?.me ? this.items.slots.filter(Boolean) : (car?.items || []);
    setText('spec-items', items && items.length ? items.map((t) => ITEM_TYPES[t]?.name || t).join(' · ') : '없음');

    // 참가자 로스터(1초에 한 번만 다시 그린다)
    if (force || now - (this._spectateRosterT || 0) > 1000) {
      this._spectateRosterT = now;
      this._renderSpectateRoster(list, target, rankMap);
    }
  }

  _renderSpectateRoster(list, target, rankMap) {
    const el = document.getElementById('spectate-roster');
    if (!el) return;
    el.innerHTML = list.map((w) => {
      const rank = rankMap.get(w.id) ?? '-';
      const active = target && w.id === target.id ? ' is-active' : '';
      const fin = w.car && (w.car.lap >= CONFIG.laps || w.car.finishedAt) ? ' 🏁' : '';
      return `<button type="button" class="spec-chip${active}" data-watch="${w.id}"><b>${rank}</b>${w.name}${fin}</button>`;
    }).join('');
  }

  _updateSpectateCamera(dt) {
    const target = this._currentWatch();
    const car = target?.car;
    if (!car) {
      this.cameraRig.update(dt, 0);
      return;
    }
    const pos = car.group.position;
    const yaw = car.yaw ?? car.group.rotation.y ?? 0;
    const fwd = this._tmpV1.set(Math.sin(yaw), 0, Math.cos(yaw));
    const side = this._replaySide || (this._replaySide = new THREE.Vector3());
    side.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const desired = this._tmpV2;
    const look = this._tmpV3;
    let fov = 70;

    if (this._spectateCam === 'drone') {
      const a = performance.now() * 0.00022;
      const dist = 26;
      desired.copy(pos).addScaledVector(fwd, Math.cos(a) * dist).addScaledVector(side, Math.sin(a) * dist);
      desired.y += 17;
      look.copy(pos).setY(pos.y + 0.8);
      fov = 58;
    } else if (this._spectateCam === 'side') {
      const a = 0.55 + Math.sin(performance.now() * 0.0004) * 0.35;
      desired.copy(pos).addScaledVector(fwd, -2.4).addScaledVector(side, 9.6 * Math.cos(a));
      desired.y += 2.6;
      look.copy(pos).setY(pos.y + 1.15).addScaledVector(fwd, 3.2);
      fov = 52;
    } else {
      desired.copy(pos).addScaledVector(UP_V, 3.3).addScaledVector(fwd, -8.2);
      look.copy(pos).addScaledVector(UP_V, 1.4).addScaledVector(fwd, 12);
      fov = 70;
    }

    const k = 1 - Math.exp(-(this._spectateCam === 'side' ? 6 : 9) * dt);
    this.camera.position.lerp(desired, k);
    this.camera.lookAt(look);
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 6);
    this.camera.updateProjectionMatrix();
    this.sceneRig.followShadow(pos);
  }

  _checkAllFinished() {
    const myDone = this.isSpectator || this.car.lap >= CONFIG.laps || !!this.car.finishedAt;
    if (!this.isMultiplayer) return myDone;
    const remotesDone = [...this.remoteCars.values()].every((rc) => rc.lap >= CONFIG.laps);
    return myDone && remotesDone;
  }

  /** 리플레이 기록용 스냅샷 — 매 프레임 Vector3 clone 대신 숫자만 뽑아 GC 부담을 줄인다 */
  _allRacersSnapshot() {
    const out = [];
    if (!this.isSpectator) {
      out.push({
        id: 'me',
        name: this.car.name,
        car: this.car,
        x: this.car.group.position.x,
        y: this.car.group.position.y,
        z: this.car.group.position.z,
        yaw: this.car.yaw,
        wheelSpin: this.car.wheelSpin,
        lap: this.car.lap,
      });
    }
    for (const [uid, rc] of this.remoteCars) {
      out.push({
        id: uid,
        name: rc.name,
        car: rc,
        x: rc.group.position.x,
        y: rc.group.position.y,
        z: rc.group.position.z,
        yaw: rc.yaw,
        wheelSpin: rc.wheelSpin,
        lap: rc.lap,
      });
    }
    return out;
  }

  _recordReplayFrame(dt) {
    this._replaySnapT += dt;
    if (this._replaySnapT < 0.033) return; // 30fps 링버퍼 (60fps 대비 복사/할당 절반)
    this._replaySnapT = 0;

    const cars = [];
    for (const c of this._allRacersSnapshot()) {
      cars.push({ id: c.id, x: c.x, y: c.y, z: c.z, yaw: c.yaw, wheelSpin: c.wheelSpin });
    }
    this._replayBuffer.push({ t: this.raceTime, cars });
    if (this._replayBuffer.length > 420) this._replayBuffer.shift();

    // 1등 도착 3.0초 전 ~ 통과 0.85초 후까지 저장
    if (this._winnerCrossedAt !== null && !this._winnerReplay && this.raceTime - this._winnerCrossedAt >= 0.85) {
      const fromT = this._winnerCrossedAt - 3.0;
      const sliced = this._replayBuffer.filter((f) => f.t >= fromT);
      this._winnerReplay = sliced.length >= 10 ? sliced : this._replayBuffer.slice(-200);
    }
  }

  _checkWinnerCrossed() {
    if (this._winnerId !== null) return;
    let best = null;
    for (const e of this._racerEntries()) {
      if (e.lap < CONFIG.laps) continue;
      if (!best) best = e;
      else if ((e.finishTime ?? Infinity) < (best.finishTime ?? Infinity)) best = e;
    }
    if (best) {
      this._winnerId = best.id;
      this._winnerName = best.name;
      this._winnerCrossedAt = this.raceTime;
    }
  }

  _getReplayCutSpec(cutIdx) {
    const frames = this._winnerReplay;
    const startT = frames[0].t;
    const endT = frames[frames.length - 1].t;
    const crossT = this._winnerCrossedAt ?? (endT - 0.65);

    if (cutIdx === 0) {
      return {
        from: startT,
        to: Math.max(startT + 0.9, crossT - 0.35),
        speed: 0.76,
        label: 'CUT 1/3 · 드론 추격 앵글 (도착 3초 전)',
      };
    }
    if (cutIdx === 1) {
      return {
        from: Math.max(startT, crossT - 1.15),
        to: Math.min(endT, crossT + 0.65),
        speed: 0.22,
        label: 'CUT 2/3 · 결승선 초슬로우모션',
      };
    }
    return {
      from: Math.max(startT, crossT - 0.75),
      to: endT,
      speed: 0.34,
      label: 'CUT 3/3 · 오빗 클로즈업 하이라이트',
    };
  }

  _startSlowmoReplay() {
    this._showSpectateBar(false);
    this._showOperatorFloat(false);
    this._spectateMode = 'none';
    this.hud.setSpectatorMode?.(false);
    this.hud.setHudVisible(false);
    this.audio.updateEngine(0, false, false);

    if (!this._winnerReplay && this._replayBuffer.length > 8) {
      const crossT = this._winnerCrossedAt ?? this._replayBuffer[this._replayBuffer.length - 1].t;
      const sliced = this._replayBuffer.filter((f) => f.t >= crossT - 3.0);
      this._winnerReplay = sliced.length >= 10 ? sliced : this._replayBuffer.slice(-240);
    }
    if (!this._winnerReplay || this._winnerReplay.length < 4) {
      this._enterPodium();
      return;
    }

    this.state = 'slowmo_replay';
    this._replayCut = 0;
    this._replayPlayT = 0;
    this._replayBurstDone = false;
    this._replayCutJustChanged = true;
    const spec = this._getReplayCutSpec(0);
    this._showReplayBanner(true, this._winnerName || '1위', spec.label);
  }

  _updateSlowmoReplay(dt) {
    const spec = this._getReplayCutSpec(this._replayCut);
    this._replayPlayT += dt * spec.speed;
    const frames = this._winnerReplay;
    const curT = spec.from + this._replayPlayT;

    if (curT >= spec.to) {
      if (this._replayCut < 2) {
        this._replayCut++;
        this._replayPlayT = 0;
        this._replayBurstDone = false;
        this._replayCutJustChanged = true;
        const nextSpec = this._getReplayCutSpec(this._replayCut);
        this._showReplayBanner(true, this._winnerName || '1위', nextSpec.label);
        return;
      }
      this._showReplayBanner(false);
      this._enterPodium();
      return;
    }

    // 가장 가까운 두 프레임 보간
    let f0 = frames[0];
    let f1 = frames[frames.length - 1];
    for (let i = 0; i < frames.length - 1; i++) {
      if (frames[i].t <= curT && frames[i + 1].t >= curT) {
        f0 = frames[i];
        f1 = frames[i + 1];
        break;
      }
    }
    const alpha = f1.t > f0.t ? (curT - f0.t) / (f1.t - f0.t) : 0;
    const racers = this._allRacersSnapshot();
    let winnerPos = null;
    let winnerYaw = 0;

    for (const r of racers) {
      const a = f0.cars.find((x) => x.id === r.id);
      const b = f1.cars.find((x) => x.id === r.id);
      if (a && b) {
        r.car.group.position.set(
          a.x + (b.x - a.x) * alpha,
          a.y + (b.y - a.y) * alpha,
          a.z + (b.z - a.z) * alpha
        );
        let dy = b.yaw - a.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        r.car.group.rotation.y = a.yaw + dy * alpha;
        r.car.group.visible = true;
        if (r.car.wheels?.length && typeof a.wheelSpin === 'number' && typeof b.wheelSpin === 'number') {
          const spin = a.wheelSpin + (b.wheelSpin - a.wheelSpin) * alpha;
          for (const w of r.car.wheels) w.spin.rotation.x = spin;
        }
        if (r.id === this._winnerId) {
          winnerPos = r.car.group.position.clone();
          winnerYaw = r.car.group.rotation.y;
          if (Math.random() < 0.45) {
            this.effects.boostTrail(winnerPos, new THREE.Vector3(Math.sin(winnerYaw), 0, Math.cos(winnerYaw)));
          }
        }
      }
    }

    if (winnerPos) {
      const fwd = new THREE.Vector3(Math.sin(winnerYaw), 0, Math.cos(winnerYaw));
      const side = new THREE.Vector3(Math.cos(winnerYaw), 0, -Math.sin(winnerYaw));
      const ratio = Math.min(1, Math.max(0, (curT - spec.from) / Math.max(0.1, spec.to - spec.from)));

      let camPos;
      let lookTarget = winnerPos.clone().add(new THREE.Vector3(0, 1.05, 0));
      let targetFov = 48;

      if (this._replayCut === 0) {
        // CUT 1: 헬리캠 드론 사선 추격 샷 (고공 → 저공 다이내믹 줌인)
        const angle = -0.75 + ratio * 1.15;
        const dist = 11.2 - ratio * 4.4;
        const height = 6.5 - ratio * 3.6;
        camPos = winnerPos.clone()
          .addScaledVector(fwd, -Math.cos(angle) * dist)
          .addScaledVector(side, Math.sin(angle) * dist)
          .add(new THREE.Vector3(0, height, 0));
        targetFov = 54 - ratio * 8;
      } else if (this._replayCut === 1) {
        // CUT 2: 결승선 노면 초저공 슬로우모션 트래킹
        const sideOff = 4.9 - ratio * 1.1;
        const fwdOff = 6.2 - ratio * 8.4;
        camPos = winnerPos.clone()
          .addScaledVector(fwd, fwdOff)
          .addScaledVector(side, sideOff)
          .add(new THREE.Vector3(0, 1.15 + Math.sin(ratio * Math.PI) * 0.45, 0));
        targetFov = 43;
        if (!this._replayBurstDone && this._winnerCrossedAt && curT >= this._winnerCrossedAt) {
          this._replayBurstDone = true;
          this.effects.pickup(winnerPos.clone().add(new THREE.Vector3(0, 1.2, 0)), 0xfacc15);
          this.effects.pickup(winnerPos.clone().addScaledVector(side, 2.2).add(new THREE.Vector3(0, 2.0, 0)), 0x38bdf8);
          this.effects.pickup(winnerPos.clone().addScaledVector(side, -2.2).add(new THREE.Vector3(0, 2.0, 0)), 0xf472b6);
          this.hud.flashOverlay('boost', 420);
        }
      } else {
        // CUT 3: 1등 카트를 반원으로 감싸 도는 오빗 클로즈업
        const orbit = -0.55 + ratio * 1.55;
        const dist = 6.6 - Math.sin(ratio * Math.PI) * 1.2;
        camPos = winnerPos.clone()
          .addScaledVector(fwd, Math.cos(orbit) * dist)
          .addScaledVector(side, Math.sin(orbit) * dist)
          .add(new THREE.Vector3(0, 1.75 + ratio * 0.5, 0));
        lookTarget = winnerPos.clone().add(new THREE.Vector3(0, 1.1, 0));
        targetFov = 42;
      }

      if (this._replayCutJustChanged) {
        this.camera.position.copy(camPos);
        this._replayCutJustChanged = false;
      } else {
        this.camera.position.lerp(camPos, 1 - Math.exp(-12 * dt));
      }

      this.camera.lookAt(lookTarget);
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
      this.effects.update(dt);
      this.sceneRig.followShadow(winnerPos);
    }
  }

  _enterPodium() {
    this.state = 'podium';
    this._showSpectateBar(false);
    this._showOperatorFloat(false);
    this._showReplayBanner(false);
    this.hud.setHudVisible(false);

    // 순위는 ranking.js 결과(완주자 우선 · 완주 기록 · 진행 거리)를 그대로 쓴다
    const standings = this._updateStandings();
    const entries = standings.map((e) => {
      const car = e.car;
      return {
        name: e.name,
        me: !!e.me,
        finished: !!e.finished,
        time: Number.isFinite(e.finishTime) ? e.finishTime : null,
        distance: e.distance,
        accuracy: e.me ? this._quizView().accuracy : null,
        color: e.color,
        bodyShape: car?.bodyShape,
        character: car?.character,
        accessory: car?.accessory,
        rank: e.rank,
      };
    });

    const top3 = entries.slice(0, 3);
    this.podium.build(top3);
    this.podium.update(0, this.camera);

    const myRank = entries.findIndex((e) => e.me) + 1;
    const rows = entries.map((e, i) => ({
      rank: i + 1,
      name: e.name,
      time: e.finished && Number.isFinite(e.time) ? fmt(e.time) : e.finished ? '완주' : '—',
      accuracy: e.accuracy === null ? '—' : `${e.accuracy}%`,
      me: e.me,
    }));

    const title = !this.isMultiplayer
      ? '🏆 완주 성공!'
      : myRank === 1
        ? '🏆 우승!'
        : myRank > 0
          ? `${myRank}위 완주`
          : '경기 종료';

    this.hud.showResult({
      title,
      sub: `기록 ${fmt(this.car.finishedAt || this.raceTime)} · 퀴즈 정답률 ${this._quizView().accuracy === null ? '—' : this._quizView().accuracy + '%'} · 최고 ${this._quizView().bestStreak}연속`,
      rows,
    });
  }

  // ── 메뉴/커마 카메라 (내 카트 & 캐릭터를 화면 왼쪽에 선명하게 클로즈업) ──
  _updateMenuCamera(dt) {
    if (!this._menuDragging) this._menuAngle += dt * 0.36;
    const target = this.car.group.position;
    const isCustom = this.state === 'custom';
    // 카드/패널이 화면 오른쪽 끝에 붙어 왼쪽 공간이 넓어졌으므로, 카트 전체가
    // 잘리지 않고 보이도록 카메라를 살짝 뒤로 물린다.
    const r = isCustom ? 8.2 : 7.4;
    const x = target.x + Math.cos(this._menuAngle) * r;
    const z = target.z + Math.sin(this._menuAngle) * r;
    const camY = target.y + (isCustom ? 2.8 : 2.4) + Math.sin(this._menuAngle * 0.8) * 0.18;
    this.camera.position.set(x, camY, z);

    // 카트가 화면 왼쪽에 보이도록 카메라 시선점을 오른쪽으로 이동
    const toTargetX = target.x - x;
    const toTargetZ = target.z - z;
    const len = Math.hypot(toTargetX, toTargetZ) || 1;
    const rightX = -toTargetZ / len;
    const rightZ = toTargetX / len;
    const shift = window.innerWidth > 860 ? (isCustom ? 1.7 : 1.45) : 0;
    this.camera.lookAt(target.x + rightX * shift, target.y + 1.05, target.z + rightZ * shift);
    this.camera.fov = isCustom ? 50 : 52;
    this.camera.updateProjectionMatrix();
  }

  _updateFps(dt) {
    this._fpsAcc += 1 / dt;
    this._fpsFrames++;
    // 최근 ~90프레임 평균만 유지 (자동 품질 조정 판단용)
    if (this._fpsFrames >= 90) {
      const avg = this._fpsAcc / this._fpsFrames;
      this._fpsAvg = avg;
      this._fpsAcc = 0;
      this._fpsFrames = 0;
    }
  }

  _bindResize() {
    window.addEventListener('resize', () => {
      this.sceneRig.resize();
      this.effects.points.material.uniforms.scale.value = window.innerHeight / 2;
    });
  }

  _bindVisibility() {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'racing' && !this.isMultiplayer) this.togglePause(true);
    });
  }

  // ── 커스터마이징 ──────────────────────────────────────────────
  setCustomization(opts) {
    this.car?.setCustomization(opts);
  }

  // ── 맵 테마 ───────────────────────────────────────────────────
  /**
   * 맵 테마(분위기)를 바꾼다. 트랙 모양·길이·차선은 그대로고 색/조명/주변 환경만 다시 만든다.
   * 경기 중에는 호출하지 않는다(대기실·시작 화면 전용).
   */
  applyTheme(themeId, { persist = true } = {}) {
    const theme = getTheme(themeId);
    if (theme.id === this.themeId && this.world?.group?.themeId === theme.id) {
      this.theme = theme;
      return theme;
    }
    if (['racing', 'paused', 'waiting_finish', 'slowmo_replay', 'podium'].includes(this.state)) {
      return this.theme;
    }

    this.themeId = theme.id;
    this.theme = theme;
    if (persist) {
      try { localStorage.setItem('bqr-theme', theme.id); } catch { /* 프라이빗 모드 */ }
    }

    this.sceneRig.applyTheme(theme);

    this.track?.dispose();
    this.world?.dispose();
    this.track = new Track(this.scene, theme);
    this.world = new World(this.scene, this.track, theme);
    if (this.bananaField) {
      this.bananaField.setTrack(this.track);
      this.bananaField.reset();
    }

    // 트랙을 참조하는 모든 시스템에 새 트랙을 연결
    if (this.car) {
      this.car.track = this.track;
      this.car.hintIndex = null;
    }
    for (const rc of this.remoteCars.values()) {
      rc.track = this.track;
      rc.hintIndex = null;
    }
    if (this.hud) {
      this.hud.track = this.track;
      this.hud.mapPoints = this.track.getMapPoints();
      this.hud._mapPath = null;
      this.hud._mapToXY = null;
    }

    this._boostRingT = 0;
    if (this.state === 'menu' || this.state === 'custom') {
      this._spawnLateral = 0;
      this._spawnRow = 0;
      this.car?.reset(0, 0);
    }

    try {
      document.dispatchEvent(new CustomEvent('bqr:theme', { detail: { id: theme.id } }));
    } catch { /* CustomEvent 미지원 환경 */ }
    return theme;
  }

  // ── 퀴즈 세트(운영자 제작) ───────────────────────────────────
  /** 로그인 후 불러온 저장 세트 목록을 게임에 반영 */
  setQuizSets(sets = []) {
    const list = Array.isArray(sets) ? sets : normalizeSets(sets);
    this._quizSets = list.map((s) => normalizeSet(s.id, s)).filter(Boolean);
    this._rebuildQuizPool();
  }

  /** 플레이할 퀴즈 세트 선택(기본 포함 여부 + 세트 id 배열) */
  setQuizSelection({ includeBase = true, setIds = [] } = {}) {
    this._quizSelection = {
      includeBase: includeBase !== false,
      setIds: Array.isArray(setIds) ? setIds.slice(0, 30) : [],
    };
    this._rebuildQuizPool();
  }

  get quizSelectionLabel() {
    return describeSelection({
      includeBase: this._quizSelection.includeBase,
      sets: this._quizSets,
      setIds: this._quizSelection.setIds,
    });
  }

  _rebuildQuizPool() {
    this.quizPool = buildQuestionPool({
      includeBase: this._quizSelection.includeBase,
      sets: this._quizSets,
      setIds: this._quizSelection.setIds,
    });
    this.quizPoolMap = poolByKey(this.quizPool);
    // 싱글: 로컬 퀴즈도 같은 풀을 쓴다(중복 없이 섞어 출제)
    this.quiz.setQuestions(this.quizPool);
    this.syncQuiz.setPool(this.quizPool);
    this.hostQuiz.setPool(this.quizPool);
    this._localQuizLabel = this.quizSelectionLabel;
    if (this.hud) this._updateActiveQuizLabel();
    try {
      document.dispatchEvent(new CustomEvent('bqr:quizpool', {
        detail: { size: this.quizPool.length, label: this.quizSelectionLabel },
      }));
    } catch { /* CustomEvent 미지원 환경 */ }
  }

  /** 방 스냅샷의 meta 를 반영 (테마 맵·퀴즈 세트·진행 중 라운드) */
  applyRoomMeta(meta) {
    this._roomMeta = meta || {};
    this._roomRound = this._roomMeta.quiz || null;
    if (this._roomMeta.quizLabel !== undefined) {
      this._roomQuizLabel = String(this._roomMeta.quizLabel || '').slice(0, 80);
    }
    if (this.hud) this._updateActiveQuizLabel();
  }

  /** 로비·경기 HUD 에 현재 적용된 퀴즈 세트 이름을 보여 준다 */
  _updateActiveQuizLabel() {
    const metaLabel = String(this._roomQuizLabel || this._roomMeta?.quizLabel || '').trim();
    const local = String(this._localQuizLabel || this.quizSelectionLabel || '').trim();
    const useMeta = this.isMultiplayer && !this.isHostOperator && metaLabel;
    const label = useMeta ? metaLabel : (local || metaLabel);
    this._activeQuizLabel = label;
    this.hud?.setActiveQuizSet?.(label);
  }

  // ── 2단계: 온라인 멀티플레이 연동 ──────────────────────────────
  startMultiplayer({ isHost, spectator = false, myUid, players, gridOrder = null, mapId = '', quizSetIds = null, includeBaseQuiz = true, quizLabel = '' }) {
    this.isMultiplayer = true;
    this._myUid = myUid || room.user?.uid || '';
    if (typeof quizLabel === 'string' && quizLabel.trim()) this._roomQuizLabel = quizLabel.trim().slice(0, 80);
    // 방장(운영자)이 '직접 참가'를 고르면 spectator=false → 일반 레이서와 똑같이 달린다
    this.isHostOperator = !!isHost;
    this.isSpectator = !!spectator;
    this._quizMode = 'sync';
    this._netSyncT = 0;
    this._players = players || {};
    this._gridOrder = gridOrder || null;

    // 방장이 고른 맵 테마·퀴즈 세트를 모든 참가자가 똑같이 적용
    if (mapId) this.applyTheme(mapId, { persist: false });
    if (Array.isArray(quizSetIds) || includeBaseQuiz === false) {
      this.setQuizSelection({ includeBase: includeBaseQuiz !== false, setIds: quizSetIds || [] });
    }
    this.syncQuiz.reset();
    this.hostQuiz.reset();
    this.hostQuiz.setPool(this.quizPool);
    this._updateActiveQuizLabel();

    this.audio.init();
    this.audio.resume();
    this.hud.showStart(false);
    this.hud.hideResult();
    this.hud.setHudVisible(true);

    const me = players?.[myUid];
    if (me?.nickname) this.car.name = me.nickname;
    // 시작 그리드: 방장이 섞은 순서(gridOrder) → 5열 × 4줄 위치
    const grid = this.track.gridSlot(this._gridIndexOf(myUid, me?.slot));
    this._spawnLateral = grid.lateral;
    this._spawnRow = grid.row;
    if (this.isSpectator) {
      this.car.group.visible = false;
      this.hud.pushEvent('운영자 관전 모드 — 경기에는 참가하지 않고 관전합니다');
    } else {
      this.car.group.visible = true;
      if (isHost) this.hud.pushEvent('운영자 참가 모드 — 이번 경기는 직접 달립니다');
    }

    this.syncRemotePlayers(players, myUid);
    this._hudTotal = Object.keys(players || {}).length || 1;
    this.startCountdown();
  }

  /** 참가자의 출발 그리드 번호 (0~19) — 방장이 섞은 순서 우선, 없으면 방 슬롯 */
  _gridIndexOf(uid, fallbackSlot = 0) {
    const fromShuffle = this._gridOrder?.[uid];
    if (Number.isFinite(fromShuffle)) return fromShuffle;
    return Number(fallbackSlot || 0);
  }


  syncRemotePlayers(players = {}, myUid = '') {
    const activeUids = new Set();
    for (const [uid, p] of Object.entries(players)) {
      if (uid === myUid) continue;
      activeUids.add(uid);
      let rc = this.remoteCars.get(uid);
      const hex = parseInt(String(p.color || '#38bdf8').replace('#', ''), 16) || 0x38bdf8;
      // lap 은 서버 규칙상 0 이상만 허용되므로, 진행 거리(dist)를 우선 사용한다
      const dist = Number.isFinite(Number(p.dist))
        ? Number(p.dist)
        : Number(p.lap || 0) + Number(p.progress || 0);
      const lap = Math.floor(dist);
      const progress = Math.min(0.9999, Math.max(0, dist - lap));

      if (!rc) {
        rc = new Car({
          scene: this.scene,
          track: this.track,
          bodyColor: hex,
          accentColor: 0xffffff,
          isPlayer: false,
          name: p.nickname || '레이서',
          bodyShape: p.carId || 'classic',
          character: p.character || 'helmet',
          accessory: p.accessory || 'none',
          lowDetail: true,   // 원격 차량은 경량 모델 + 그림자 없음 (20명 대비)
        });
        rc.cssColor = `#${hex.toString(16).padStart(6, '0')}`;
        rc.targetDist = dist;
        rc.targetProgress = progress;
        rc.targetLap = lap;
        rc.targetLateral = Number(p.lateral || 0);
        rc.targetYaw = typeof p.yaw === 'number' ? p.yaw : rc.yaw;
        rc.targetSpeed = Number(p.speed || 0);
        rc.streak = Number(p.streak || 0);
        rc.items = Array.isArray(p.items) ? p.items.slice(0, 2) : [];
        rc.lateral = rc.targetLateral;
        rc.setProgress(progress, lap);
        this.remoteCars.set(uid, rc);
      } else {
        rc.targetDist = dist;
        rc.targetProgress = progress;
        rc.targetLap = lap;
        rc.targetLateral = Number(p.lateral || 0);
        rc.targetSpeed = Number(p.speed || 0);
        if (typeof p.yaw === 'number') rc.targetYaw = p.yaw;
        rc.streak = Number(p.streak || 0);
        rc.items = Array.isArray(p.items) ? p.items.slice(0, 2) : [];
        rc.color = hex;
        rc.cssColor = `#${hex.toString(16).padStart(6, '0')}`;
        if (typeof p.finishedAt === 'number') rc.finishedAt = p.finishedAt;
      }
    }
    for (const [uid, rc] of this.remoteCars.entries()) {
      if (!activeUids.has(uid)) {
        this.scene.remove(rc.group);
        rc.group.traverse?.((o) => {
          if (!o.isMesh) return;
          o.geometry?.dispose?.();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) m?.dispose?.();
        });
        this.remoteCars.delete(uid);
      }
    }
  }


  _smoothRemoteCars(dt) {
    if (!this.isMultiplayer || this.remoteCars.size === 0) return;
    const k = Math.min(1, 14 * dt);
    for (const rc of this.remoteCars.values()) {
      // 완주한 원격 선수는 결승선 위치에 고정 (진행도가 넘치지 않게)
      if (rc.lap >= CONFIG.laps) continue;

      const targetDist = Number.isFinite(rc.targetDist) ? rc.targetDist : rc.lap + rc.progress;
      const curDist = rc.lap + rc.progress;
      const diff = targetDist - curDist;
      if (Math.abs(diff) > 0.15) {
        // 순간이동 수준의 차이(재접속·랙)는 보간 없이 즉시 반영
        rc.applyRemoteState(rc.targetLap, rc.targetProgress, rc.targetLateral ?? rc.lateral, 0);
      } else {
        const nextDist = curDist + diff * k;
        const lap = Math.floor(nextDist);
        const prog = Math.min(0.9999, Math.max(0, nextDist - lap));
        rc.lateral += ((rc.targetLateral ?? rc.lateral) - rc.lateral) * k;
        rc.speed += ((rc.targetSpeed ?? rc.speed) - rc.speed) * k;
        // project() 없이 진행도 기반으로 위치 갱신 (원격 차량 부하 절감)
        rc.applyRemoteState(lap, prog, rc.lateral, dt);
      }
    }
  }

  finishMultiplayer() {
    this.isMultiplayer = false;
    this.isSpectator = false;
    this.isHostOperator = false;
    this._showOperatorFloat(false);
    this._updateActiveQuizLabel();
    this._startSlowmoReplay();
  }
}
