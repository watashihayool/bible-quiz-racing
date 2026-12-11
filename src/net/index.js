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

const ALLOWED_DOMAIN = '@ya.or.kr';
const ADMIN_EMAIL = '2026h320@ya.or.kr';

function isAllowedEmail(email) {
  return String(email || '').trim().toLowerCase().endsWith(ALLOWED_DOMAIN);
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
    this.unsubRoom = null;
    this._snapshotCbs = new Set();
  }

  get enabled() {
    return firebaseEnabled;
  }

  isAdmin() {
    return String(this.user?.email || '').trim().toLowerCase() === ADMIN_EMAIL;
  }

  onAuth(cb, onDenied = null) {
    const { auth } = getFirebase();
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

  /** 운영자(2026h320@ya.or.kr 전용)로 새 방 생성 — 운영자는 경기에 참가하지 않음 */
  async createRoom({ laps = 3, mapId = 'morning-grace' } = {}) {
    if (!this.user) throw new Error('먼저 Google 로그인이 필요합니다.');
    if (!this.isAdmin()) throw new Error('방 만들기(운영자 역할)는 2026h320@ya.or.kr 계정만 가능합니다.');
    const { db } = getFirebase();
    const code = randomRoomCode();
    const metaRef = ref(db, `rooms/${code}/meta`);
    await set(metaRef, {
      hostUid: this.user.uid,
      hostName: this.user.displayName.slice(0, 12),
      mapId,
      laps,
      state: 'lobby',
      createdAt: serverTimestamp(),
    });
    this.roomCode = code;
    this.isHost = true;
    this._subscribeRoom(code);
    return code;
  }

  /** 플레이어로 방 참가 (4×5 = 20 슬롯 자동 배정) */
  async joinRoom({ roomCode, color = '#38bdf8', bodyShape = 'classic', character = 'helmet', accessory = 'none' }) {
    if (!this.user) throw new Error('먼저 Google 로그인이 필요합니다.');
    const code = String(roomCode || '').trim().toUpperCase();
    if (!code) throw new Error('방 코드를 입력해 주세요.');

    const { db } = getFirebase();
    const metaSnap = await get(ref(db, `rooms/${code}/meta`));
    if (!metaSnap.exists()) {
      throw new Error(`방 코드 '${code}'를 찾을 수 없습니다.`);
    }
    const meta = metaSnap.val();
    this.roomCode = code;
    this.isHost = meta.hostUid === this.user.uid && this.isAdmin();

    if (!this.isHost) {
      const playersSnap = await get(ref(db, `rooms/${code}/players`));
      const players = playersSnap.val() || {};
      const usedSlots = new Set(Object.values(players).map((p) => p.slot));
      let slot = -1;
      if (players[this.user.uid]) {
        slot = players[this.user.uid].slot;
      } else {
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
      const playerRef = ref(db, `rooms/${code}/players/${this.user.uid}`);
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
    }

    this._subscribeRoom(code);
    return { roomCode: code, isHost: this.isHost, meta };
  }

  async leaveRoom() {
    if (this.unsubRoom) {
      this.unsubRoom();
      this.unsubRoom = null;
    }
    if (this.roomCode && this.user && !this.isHost) {
      try {
        const { db } = getFirebase();
        await remove(ref(db, `rooms/${this.roomCode}/players/${this.user.uid}`));
      } catch {
        // ignore cleanup errors
      }
    }
    this.roomCode = null;
    this.isHost = false;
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
    if (!this.roomCode || !this.user || this.isHost) return;
    const { db } = getFirebase();
    await update(ref(db, `rooms/${this.roomCode}/players/${this.user.uid}`), {
      ready: !!ready,
      updatedAt: Date.now(),
    });
  }

  async updateCustomization({ color, bodyShape, character, accessory }) {
    if (!this.roomCode || !this.user || this.isHost) return;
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

  async hostCommand({ type }) {
    if (!this.roomCode || !this.isHost) return;
    const { db } = getFirebase();
    const metaRef = ref(db, `rooms/${this.roomCode}/meta`);
    if (type === 'start') {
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
      await update(metaRef, { gridOrder, state: 'racing', startedAt: Date.now() });
    } else if (type === 'pause') {
      await update(metaRef, { state: 'paused' });
    } else if (type === 'resume') {
      await update(metaRef, { state: 'racing' });
    } else if (type === 'end') {
      await update(metaRef, { state: 'finished' });
    } else if (type === 'reset') {
      await update(metaRef, { state: 'lobby' });
    }
  }

  async sendState({ lap, progress, dist, lateral, speed, yaw, finishedAt }) {
    if (!this.roomCode || !this.user || this.isHost) return;
    const { db } = getFirebase();
    const payload = {
      lap: Math.max(0, lap),
      progress: Math.max(0, Math.min(0.9999, progress)),
      lateral: Math.max(-75, Math.min(75, lateral)),
      speed: Math.max(0, Math.min(89, speed)),
      yaw: Math.max(-3.15, Math.min(3.15, yaw)),
      updatedAt: Date.now(),
    };
    // 진행 거리(완료 바퀴 + 진행도) — 출발 직후 음수(-0.014)도 허용해 순위를 정확히 맞춘다
    if (Number.isFinite(dist)) payload.dist = Math.round(Math.max(-1, Math.min(10.5, dist)) * 1000) / 1000;
    if (typeof finishedAt === 'number') payload.finishedAt = finishedAt;
    await update(ref(db, `rooms/${this.roomCode}/players/${this.user.uid}`), payload);
  }

  async sendEvent({ type, toUid = '' }) {
    if (!this.roomCode || !this.user) return;
    const { db } = getFirebase();
    await push(ref(db, `rooms/${this.roomCode}/events`), {
      type,
      fromUid: this.user.uid,
      toUid,
      at: Date.now(),
    });
  }

  async submitResult({ finishTime, correct, total, rank }) {
    if (!this.roomCode || !this.user || this.isHost) return;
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
