/**
 * net/index.js — Firebase Auth + Realtime Database 20인 멀티플레이 클라이언트
 */
import {
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import {
  ref,
  set,
  get,
  update,
  remove,
  push,
  onValue,
  onDisconnect,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js';
import { getFirebase, firebaseEnabled } from '../config/firebase.js';
import { isOperatorEmail, OPERATOR_LABEL } from '../config/operators.js';
import { normalizeSelection } from '../game/quizSets.js';

const ALLOWED_DOMAIN = '@ya.or.kr';

// ── 서버 시각 보정 ─────────────────────────────────────────────
// Firebase 의 /.info/serverTimeOffset(ms) 를 구독해 두면, 클라이언트 PC·폰의 시계가
// 서로 달라도 모든 참가자가 같은 순간에 같은 퀴즈를 본다.
let _serverOffsetMs = 0;
let _clockStarted = false;

/** 보정된 서버 기준 현재 시각(ms) — 멀티 퀴즈 동기화의 단일 시간 기준 */
export function serverNow() {
  return Date.now() + _serverOffsetMs;
}

export function serverOffsetMs() {
  return _serverOffsetMs;
}

function startServerClock(db) {
  if (_clockStarted || !db) return;
  _clockStarted = true;
  try {
    onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
      const v = Number(snap.val());
      if (Number.isFinite(v)) _serverOffsetMs = v;
    }, () => {
      // 시간 보정을 못 받아도 로컬 시계로 계속 동작한다
      _clockStarted = false;
    });
  } catch {
    _clockStarted = false;
  }
}

function isAllowedEmail(email) {
  return String(email || '').trim().toLowerCase().endsWith(ALLOWED_DOMAIN);
}

/**
 * 관전 전용 입장이 허용되는지 판정한다.
 * 방장(운영자)만 자기 방을 관전 전용으로 열 수 있고, 그 외에는 항상 레이서로 들어간다.
 */
export function resolveJoinMode({ isHost = false, spectator = false } = {}) {
  return isHost && spectator ? 'spectator' : 'player';
}

function randomRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export class RoomClient {
  constructor() {
    this.user = null;
    this.roomCode = null;
    this.isHost = false;
    /** 이 방에서의 내 역할 — 'player'(레이서로 참가) | 'spectator'(관전 전용) | null(입장 전) */
    this.mode = null;
    this.unsubRoom = null;
    this._snapshotCbs = new Set();
  }

  get enabled() {
    return firebaseEnabled;
  }

  /** 운영자 계정 여부 — 목록은 `src/config/operators.js`(단일 출처)가 기준 */
  isAdmin() {
    return isOperatorEmail(this.user?.email);
  }

  /**
   * 내가 이 방에서 레이서로 참가 중인지.
   * · 일반 참가자: 항상 true
   * · 운영자(방장): '직접 레이싱 참가'를 고른 경우 true, '관전 모드'를 고른 경우 false
   * 이 값이 true 일 때만 players/{uid} 기록을 쓰고 주행·퀴즈 답안·결과를 서버에 올린다.
   */
  get isParticipant() {
    return !!this.roomCode && !!this.user && this.mode === 'player';
  }

  /** 관전 전용으로 들어왔는지(운영자만 가능) */
  get isSpectator() {
    return !!this.roomCode && this.mode === 'spectator';
  }

  onAuth(cb, onDenied = null) {
    const { auth, db } = getFirebase();
    startServerClock(db);
    return onAuthStateChanged(auth, async (u) => {
      if (u && !isAllowedEmail(u.email)) {
        await signOut(auth);
        this.user = null;
        cb(null);
        onDenied?.('@ya.or.kr 학교 Google 계정으로만 로그인할 수 있습니다.');
        return;
      }
      this.user = u
        ? {
            uid: u.uid,
            email: u.email || '',
            displayName: u.displayName || u.email?.split('@')[0] || '레이서',
            photoURL: u.photoURL || '',
          }
        : null;
      cb(this.user);
    });
  }

  async signInWithGoogle() {
    const { auth, provider } = getFirebase();
    const res = await signInWithPopup(auth, provider);
    const u = res.user;
    if (!isAllowedEmail(u.email)) {
      await signOut(auth);
      this.user = null;
      throw new Error('@ya.or.kr 학교 Google 계정으로만 로그인할 수 있습니다.');
    }
    this.user = {
      uid: u.uid,
      email: u.email || '',
      displayName: u.displayName || u.email?.split('@')[0] || '레이서',
      photoURL: u.photoURL || '',
    };
    return this.user;
  }

  async signOutUser() {
    await this.leaveRoom();
    const { auth } = getFirebase();
    await signOut(auth);
    this.user = null;
  }

  /**
   * 운영자 계정으로 새 방 생성.
   * `asPlayer: true` 면 방장도 일반 레이서로 참가한다(차량·출발 그리드·퀴즈·순위·시상대에 포함).
   * `asPlayer: false`(기본)면 예전과 같은 관전 전용 방장.
   */
  async createRoom({
    laps = 3,
    mapId = 'morning-grace',
    quizSetIds = null,
    includeBaseQuiz = true,
    quizLabel = '',
    asPlayer = false,
    color = '#38bdf8',
    bodyShape = 'classic',
    character = 'helmet',
    accessory = 'none',
  } = {}) {
    if (!this.user) throw new Error('먼저 Google 로그인이 필요합니다.');
    if (!this.isAdmin()) throw new Error(`방 만들기(운영자 역할)는 운영자 계정(${OPERATOR_LABEL})만 가능합니다.`);
    const { db } = getFirebase();
    startServerClock(db);
    const code = randomRoomCode();
    const metaRef = ref(db, `rooms/${code}/meta`);
    const payload = {
      hostUid: this.user.uid,
      hostName: this.user.displayName.slice(0, 12),
      mapId,
      laps,
      state: 'lobby',
      createdAt: serverTimestamp(),
    };
    // 선택한 퀴즈 세트(배열)와 기본 성경 퀴즈 포함 여부 — 참가자도 같은 풀을 만든다
    const sel = normalizeSelection({ includeBase: includeBaseQuiz !== false, setIds: Array.isArray(quizSetIds) ? quizSetIds : [] });
    if (sel.setIds.length) payload.quizSetIds = sel.setIds;
    if (sel.includeBase === false) payload.includeBaseQuiz = false;
    if (typeof quizLabel === 'string' && quizLabel.trim()) payload.quizLabel = quizLabel.trim().slice(0, 80);
    await set(metaRef, payload);
    this.roomCode = code;
    this.isHost = true;
    this.mode = asPlayer ? 'player' : 'spectator';
    if (asPlayer) {
      await this._writePlayerRecord({ color, bodyShape, character, accessory });
    }
    this._subscribeRoom(code);
    return code;
  }

  /**
   * 내 참가 기록(players/{uid})을 만든다.
   * · 방장이 '직접 참가'를 고를 때도 이 경로를 쓴다 → 다른 참가자 화면에 내 차가 그대로 보인다.
   * · 이미 기록이 있으면 슬롯을 유지한 채 커스터마이징만 갱신한다.
   */
  async _writePlayerRecord({ color = '#38bdf8', bodyShape = 'classic', character = 'helmet', accessory = 'none' } = {}) {
    if (!this.roomCode || !this.user) return;
    const { db } = getFirebase();
    const playersSnap = await get(ref(db, `rooms/${this.roomCode}/players`));
    const players = playersSnap.val() || {};
    const mine = players[this.user.uid];
    let slot = mine && Number.isFinite(mine.slot) ? mine.slot : -1;
    if (slot < 0) {
      const usedSlots = new Set(Object.values(players).map((p) => p.slot));
      for (let i = 0; i < 20; i++) {
        if (!usedSlots.has(i)) {
          slot = i;
          break;
        }
      }
    }
    if (slot < 0) throw new Error('방 정원(20명)이 가득 찼습니다.');

    // 계정 이름으로만 플레이 가능
    const safeNick = String(this.user.displayName || '레이서').trim().slice(0, 16) || '레이서';
    // 참가 시점의 기본 그리드 위치 (경기 시작 시 방장이 섞은 gridOrder 로 다시 배정된다)
    const cols = 5;
    const col = slot % cols;
    const row = Math.floor(slot / cols);
    const gridLateral = (col - (cols - 1) / 2) * 5.5;
    const gridProgress = 0.986 - row * 0.004;
    const playerRef = ref(db, `rooms/${this.roomCode}/players/${this.user.uid}`);
    await set(playerRef, {
      nickname: safeNick,
      slot,
      ready: false,
      carId: bodyShape,
      character,
      accessory,
      color,
      lap: 0,
      progress: gridProgress,
      dist: Math.round((gridProgress - 1) * 1000) / 1000,
      lateral: gridLateral,
      speed: 0,
      yaw: Math.PI / 2,
      updatedAt: Date.now(),
    });
    onDisconnect(playerRef).remove();
    return slot;
  }

  /**
   * 방장(운영자)이 대기실에서 '직접 참가 ↔ 관전' 을 바꾼다.
   * 참가로 바꾸면 내 참가 기록을 만들고, 관전으로 바꾸면 지운다.
   * (다른 참가자는 players 목록만 보고 내 차·인원 수를 판단하므로 별도 플래그가 필요 없다)
   */
  async setHostMode(mode, customization = {}) {
    if (!this.roomCode || !this.user || !this.isHost) return this.mode;
    const want = mode === 'player' ? 'player' : 'spectator';
    if (this.mode === want) return this.mode;
    const { db } = getFirebase();
    if (want === 'player') {
      await this._writePlayerRecord(customization);
      this.mode = 'player';
    } else {
      const playerRef = ref(db, `rooms/${this.roomCode}/players/${this.user.uid}`);
      try { await onDisconnect(playerRef).cancel(); } catch { /* 무시 */ }
      await remove(playerRef);
      this.mode = 'spectator';
    }
    return this.mode;
  }

  /**
   * 방 참가 (4×5 = 20 슬롯 자동 배정).
   * `spectator: true` 는 자기 방에 다시 들어오는 운영자(방장)만 쓸 수 있고, 그때는 차 없이 관전 전용으로 들어간다.
   */
  async joinRoom({
    roomCode,
    color = '#38bdf8',
    bodyShape = 'classic',
    character = 'helmet',
    accessory = 'none',
    spectator = false,
  }) {
    if (!this.user) throw new Error('먼저 Google 로그인이 필요합니다.');
    const code = String(roomCode || '').trim().toUpperCase();
    if (!code) throw new Error('방 코드를 입력해 주세요.');

    const { db } = getFirebase();
    startServerClock(db);
    const metaSnap = await get(ref(db, `rooms/${code}/meta`));
    if (!metaSnap.exists()) {
      throw new Error(`방 코드 '${code}'를 찾을 수 없습니다.`);
    }
    const meta = metaSnap.val();
    this.roomCode = code;
    this.isHost = meta.hostUid === this.user.uid && this.isAdmin();

    // 관전 전용 입장은 운영자(방장)만 — 일반 참가자는 항상 레이서로 들어간다
    this.mode = resolveJoinMode({ isHost: this.isHost, spectator });
    if (this.mode === 'player') {
      await this._writePlayerRecord({ color, bodyShape, character, accessory });
    }

    this._subscribeRoom(code);
    return { roomCode: code, isHost: this.isHost, mode: this.mode, meta };
  }

  async leaveRoom() {
    if (this.unsubRoom) {
      this.unsubRoom();
      this.unsubRoom = null;
    }
    if (this.roomCode && this.user && this.isParticipant) {
      try {
        const { db } = getFirebase();
        const playerRef = ref(db, `rooms/${this.roomCode}/players/${this.user.uid}`);
        try { await onDisconnect(playerRef).cancel(); } catch { /* 무시 */ }
        await remove(playerRef);
      } catch {
        // ignore cleanup errors
      }
    }
    this.roomCode = null;
    this.isHost = false;
    this.mode = null;
  }

  _subscribeRoom(code) {
    if (this.unsubRoom) this.unsubRoom();
    const { db } = getFirebase();
    const roomRef = ref(db, `rooms/${code}`);
    this.unsubRoom = onValue(roomRef, (snap) => {
      const val = snap.val() || {};
      for (const cb of this._snapshotCbs) cb(val);
    });
  }

  onSnapshot(cb) {
    this._snapshotCbs.add(cb);
    return () => this._snapshotCbs.delete(cb);
  }

  async setReady(ready) {
    if (!this.isParticipant) return;
    const { db } = getFirebase();
    await update(ref(db, `rooms/${this.roomCode}/players/${this.user.uid}`), {
      ready: !!ready,
      updatedAt: Date.now(),
    });
  }

  async updateCustomization({ color, bodyShape, character, accessory }) {
    if (!this.isParticipant) return;
    const { db } = getFirebase();
    await update(ref(db, `rooms/${this.roomCode}/players/${this.user.uid}`), {
      color,
      carId: bodyShape,
      character,
      accessory,
      updatedAt: Date.now(),
    });
  }

  async kickPlayer(targetUid) {
    if (!this.roomCode || !this.isHost) return;
    const { db } = getFirebase();
    await remove(ref(db, `rooms/${this.roomCode}/players/${targetUid}`));
  }

  /** 운영자가 방의 맵 테마를 바꾼다 (대기실에서만) */
  async setMap(mapId) {
    if (!this.roomCode || !this.isHost) return;
    const id = String(mapId || '').slice(0, 32);
    if (!id) return;
    const { db } = getFirebase();
    await update(ref(db, `rooms/${this.roomCode}/meta`), { mapId: id });
  }

  /**
   * 운영자가 방의 출제 퀴즈 세트를 바꾼다 (대기실에서만).
   * UI 는 { includeBase, setIds } 로, 예전 코드는 { includeBaseQuiz, quizSetIds } 로 넘겼는데
   * 이름이 어긋나 선택이 빈 배열로 덮이던 버그가 있었다 — normalizeSelection 으로 둘 다 받는다.
   */
  async setQuizSets(selection = {}) {
    if (!this.roomCode || !this.isHost) return;
    const { db } = getFirebase();
    const sel = normalizeSelection(selection);
    const payload = {
      quizSetIds: sel.setIds,
      includeBaseQuiz: sel.includeBase,
    };
    const label = selection && typeof selection.quizLabel === 'string' ? selection.quizLabel.trim() : '';
    if (label) payload.quizLabel = label.slice(0, 80);
    await update(ref(db, `rooms/${this.roomCode}/meta`), payload);
  }

  // ── 운영자 전용: 퀴즈 세트 저장소 ─────────────────────────────
  /** 로그인한 누구나 읽을 수 있는 퀴즈 세트 목록 */
  async loadQuizSets() {
    const { db } = getFirebase();
    const snap = await get(ref(db, 'quizSets'));
    return snap.val() || {};
  }

  /** 운영자만 저장 가능(보안 규칙으로 강제) */
  async saveQuizSet({ id = '', name, questions }) {
    if (!this.user) throw new Error('먼저 Google 로그인이 필요합니다.');
    if (!this.isAdmin()) throw new Error(`퀴즈 세트 저장은 운영자 계정(${OPERATOR_LABEL})만 가능합니다.`);
    const { db } = getFirebase();
    let setId = String(id || '').trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(setId)) setId = push(ref(db, 'quizSets')).key;
    await set(ref(db, `quizSets/${setId}`), {
      name: String(name || '').slice(0, 40),
      questions: (questions || []).slice(0, 60).map((q) => ({
        q: String(q.q || '').slice(0, 180),
        choices: (q.choices || []).slice(0, 4).map((c) => String(c || '').slice(0, 90)),
        answer: Number(q.answer) || 0,
        explanation: String(q.explanation || '').slice(0, 240),
      })),
      ownerUid: this.user.uid,
      updatedAt: Date.now(),
    });
    return setId;
  }

  async deleteQuizSet(setId) {
    if (!this.user || !this.isAdmin()) throw new Error('퀴즈 세트 삭제는 운영자만 가능합니다.');
    const id = String(setId || '').trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return;
    const { db } = getFirebase();
    await remove(ref(db, `quizSets/${id}`));
  }

  /**
   * 운영자: 퀴즈 라운드 발행.
   * meta 아래에 쓰는 이유 — 현재 게시된 보안 규칙에서 `rooms/{code}/quiz` 는 `write: false`(서버 전용)라
   * 클라이언트가 쓸 수 없다. meta 는 방장만 쓸 수 있으므로 규칙 변경 없이 동기화가 가능하다.
   */
  async publishQuizRound(round) {
    if (!this.roomCode || !this.isHost || !round?.id) return;
    const { db } = getFirebase();
    const payload = {
      id: String(round.id),
      seq: Number(round.seq) || 0,
      key: String(round.key || `base:${Number(round.problemId) || 0}`).slice(0, 64),
      problemId: Number(round.problemId) || 0,
      choiceOrder: Array.isArray(round.choiceOrder) ? round.choiceOrder.slice(0, 6) : [],
      q: String(round.q || '').slice(0, 180),
      choices: Array.isArray(round.choices) ? round.choices.slice(0, 6).map((c) => String(c).slice(0, 90)) : [],
      // 방장이 고른 문제 원본 스냅샷 — 참가자가 /quizSets 를 못 읽거나 아직 못 불러왔어도
      // 정확히 같은 문제를 같은 정답으로 채점할 수 있게 정답 인덱스·해설·세트 이름을 함께 발행한다.
      answer: Number.isInteger(Number(round.answer)) ? Number(round.answer) : -1,
      explanation: String(round.explanation || '').slice(0, 240),
      sourceName: String(round.sourceName || '').slice(0, 40),
      startedAt: Number(round.startedAt),
      endsAt: Number(round.endsAt),
    };
    await update(ref(db, `rooms/${this.roomCode}/meta/quiz`), payload);
  }

  /** 운영자: 진행 중인 퀴즈 라운드를 지운다(일시정지·경기 종료) */
  async clearQuizRound() {
    if (!this.roomCode || !this.isHost) return;
    const { db } = getFirebase();
    try {
      await set(ref(db, `rooms/${this.roomCode}/meta/quiz`), null);
    } catch {
      // 규칙/네트워크 문제로 지우지 못해도 다음 라운드가 덮어쓴다
    }
  }

  /** 참가자: 내가 고른 답을 기록 (정답 판정은 클라이언트, 기록은 본인 경로에만) */
  async submitQuizAnswer({ quizId, choice }) {
    if (!this.isParticipant) return;
    if (!quizId) return;
    const c = Number(choice);
    if (!Number.isFinite(c) || c < 0 || c > 3) return;
    const { db } = getFirebase();
    await set(ref(db, `rooms/${this.roomCode}/answers/${this.user.uid}/${quizId}`), {
      choice: c,
      at: Math.round(serverNow()),
    });
  }

  async hostCommand({ type, selection = null, quizLabel = '' } = {}) {
    if (!this.roomCode || !this.isHost) return;
    const { db } = getFirebase();
    const metaRef = ref(db, `rooms/${this.roomCode}/meta`);
    if (type === 'start') {
      // 지난 경기의 퀴즈 라운드가 남아 있으면 지우고 새로 시작한다
      try { await set(ref(db, `rooms/${this.roomCode}/meta/quiz`), null); } catch { /* 무시 */ }
      // 참가 순서를 무작위로 섞어 5×4 출발 그리드(1~20번)를 정해 모든 클라이언트가 같은 위치에서 출발
      const playersSnap = await get(ref(db, `rooms/${this.roomCode}/players`));
      const players = playersSnap.val() || {};
      const uids = Object.keys(players).sort((a, b) => (players[a].slot ?? 0) - (players[b].slot ?? 0));
      for (let i = uids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [uids[i], uids[j]] = [uids[j], uids[i]];
      }
      const gridOrder = {};
      uids.forEach((uid, idx) => { gridOrder[uid] = idx; });
      const patch = { gridOrder, state: 'racing', startedAt: Date.now() };
      // 선택한 커스텀 퀴즈를 시작과 같은 쓰기로 확정한다(대기실 칩 변경과 시작이 겹쳐도 안전)
      if (selection) {
        const sel = normalizeSelection(selection);
        patch.quizSetIds = sel.setIds;
        patch.includeBaseQuiz = sel.includeBase;
        if (typeof quizLabel === 'string' && quizLabel.trim()) patch.quizLabel = quizLabel.trim().slice(0, 80);
      }
      await update(metaRef, patch);
    } else if (type === 'pause') {
      await update(metaRef, { state: 'paused' });
    } else if (type === 'resume') {
      await update(metaRef, { state: 'racing' });
    } else if (type === 'end') {
      try { await set(ref(db, `rooms/${this.roomCode}/meta/quiz`), null); } catch { /* 무시 */ }
      await update(metaRef, { state: 'finished' });
    } else if (type === 'reset') {
      await update(metaRef, { state: 'lobby' });
    }
  }

  async sendState({ lap, progress, dist, lateral, speed, yaw, finishedAt, streak, items }) {
    if (!this.isParticipant) return;
    const { db } = getFirebase();
    const payload = {
      lap: Math.max(0, lap),
      progress: Math.max(0, Math.min(0.9999, progress)),
      lateral: Math.max(-75, Math.min(75, lateral)),
      speed: Math.max(0, Math.min(89, speed)),
      yaw: Math.max(-3.15, Math.min(3.15, yaw)),
      updatedAt: Date.now(),
    };
    // 관전 HUD용(1초에 한 번) — 연속 정답·보유 아이템
    if (Number.isFinite(streak)) payload.streak = Math.max(0, Math.min(999, Math.round(streak)));
    if (Array.isArray(items)) payload.items = items.slice(0, 2).map((t) => String(t).slice(0, 12));
    // 진행 거리(완료 바퀴 + 진행도) — 출발 직후 음수(-0.014)도 허용해 순위를 정확히 맞춘다
    if (Number.isFinite(dist)) payload.dist = Math.round(Math.max(-1, Math.min(10.5, dist)) * 1000) / 1000;
    if (typeof finishedAt === 'number') payload.finishedAt = finishedAt;
    await update(ref(db, `rooms/${this.roomCode}/players/${this.user.uid}`), payload);
  }

  /**
   * 1회성 방 이벤트를 rooms/{code}/events 에 push 한다.
   * 게시된 보안 규칙: events 는 로그인 사용자 누구나 쓰기 가능하고
   * type(≤24자)·fromUid(auth.uid)·toUid·at 네 필드를 검증한다.
   * 바나나 위치처럼 추가 정보가 필요하면 extra 로 넘긴다(규칙상 자식 검증이 없어 그대로 허용).
   */
  async sendEvent({ type, toUid = '', extra = null, ...rest }) {
    if (!this.roomCode || !this.user) return;
    const { db } = getFirebase();
    const payload = {
      type: String(type || '').slice(0, 24),
      fromUid: this.user.uid,
      toUid: String(toUid || '').slice(0, 64),
      at: Date.now(),
    };
    const fields = { ...(extra && typeof extra === 'object' ? extra : {}), ...rest };
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'type' || k === 'fromUid' || k === 'toUid' || k === 'at') continue;
      if (typeof v === 'string') payload[k] = v.slice(0, 48);
      else if (typeof v === 'number' && Number.isFinite(v)) payload[k] = Math.round(v * 10000) / 10000;
      else if (typeof v === 'boolean') payload[k] = v;
    }
    await push(ref(db, `rooms/${this.roomCode}/events`), payload);
  }

  /** 바나나 설치 이벤트 — 위치(진행도 u, 좌우 lat)와 고유 id 를 events 에 기록 */
  async sendBananaPlace({ bid, u, lat }) {
    return this.sendEvent({ type: 'banana', extra: { bid, u, lat } });
  }

  /** 바나나 피격 이벤트 — 밟은 사람(fromUid)이 설치한 사람(toUid)에게 알리고 양쪽에서 제거 */
  async sendBananaHit({ bid, ownerUid = '' }) {
    return this.sendEvent({ type: 'banana_hit', toUid: ownerUid || '', extra: { bid } });
  }

  async submitResult({ finishTime, correct, total, rank }) {
    if (!this.isParticipant) return;
    const { db } = getFirebase();
    await set(ref(db, `rooms/${this.roomCode}/results/${this.user.uid}`), {
      finishTime,
      correct,
      total,
      rank,
    });
  }
}

export const room = new RoomClient();
