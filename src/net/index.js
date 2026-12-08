/**
 * net/index.js — 멀티플레이 네트워크 계층 "계약(contract)"만 정의하는 자리
 *
 * 1차 빌드에서는 실제 연결이 없다. 게임 코드는 이 인터페이스에만 의존하므로,
 * 다음 단계에서 Firebase Realtime Database 구현(RoomClientFirebase)을 끼워 넣으면
 * game/ 코드는 손대지 않고 20인 동기화로 확장된다.
 *
 * ── Realtime Database 구조(제안) ───────────────────────────────
 * rooms/{roomCode}/
 *   meta/        { hostUid, mapId, laps, state: 'lobby'|'ready'|'racing'|'finished', startedAt, serverNow }
 *   players/{uid}/ { nickname, slot, ready, carId, color, lap, progress, lateral, speed, updatedAt }
 *   quiz/        { id, question, choices, startedAt, endsAt, correctIndex(서버 전용), tick }
 *   answers/{uid}/{quizId}/ { choice, at, correct }        ← 서버(보안 규칙/Cloud Functions)만 correct 기록
 *   items/{uid}/ { slots: [type|null, type|null], updatedAt }
 *   events/      { pushId: { type, fromUid, toUid, at } }   ← CHANGE·추월·완주 알림
 *   results/{uid}/ { finishTime, correct, total, rank }
 *
 * ── 원칙 ──────────────────────────────────────────────────────
 * · 위치/입력은 클라이언트가 쓰되, 서버가 속도·랩·아이템 상한을 규칙으로 검증한다.
 * · 퀴즈 정답(correctIndex)은 클라이언트에 절대 먼저 내려보내지 않는다.
 * · CHANGE(위치 교환)는 두 플레이어의 progress를 한 트랜잭션으로 바꿔야 한다.
 */

export class NotConnectedError extends Error {
  constructor(method) {
    super(`[net] '${method}' — 아직 네트워크에 연결되지 않았습니다(1차 빌드).`);
    this.name = 'NotConnectedError';
  }
}

/**
 * RoomClient 계약.
 * 모든 메서드는 Promise를 돌려주며, 실연결 전에는 NotConnectedError를 던진다.
 */
export class RoomClient {
  /** @param {{roomCode: string, user: {uid: string, nickname: string}}} options */
  constructor(options = {}) {
    this.options = options;
    this.connected = false;
    this.handlers = new Map();
  }

  /** Google 로그인 + 방 입장. 다음 단계에서 signInWithPopup(auth, GoogleAuthProvider) */
  async connect() { throw new NotConnectedError('connect'); }

  /** 방에서 나가고 리스너를 해제한다. */
  async disconnect() { throw new NotConnectedError('disconnect'); }

  /** 대기실 슬롯(4×5 = 20) 배정. 서버가 빈 슬롯을 확정한다. */
  async joinRoom() { throw new NotConnectedError('joinRoom'); }

  /** READY / WAIT 토글 */
  async setReady(ready) { throw new NotConnectedError('setReady'); }

  /** 내 차량 상태 전송(10~15Hz 권장). progress는 0..1, lap은 정수. */
  async sendState(/* {lap, progress, lateral, speed, yaw} */) { throw new NotConnectedError('sendState'); }

  /** 현재 방 스냅샷 구독. cb({meta, players, quiz, events}) */
  onSnapshot(/* cb */) { throw new NotConnectedError('onSnapshot'); }

  /** 퀴즈 정답 제출 — 판정은 서버가 하고 결과만 돌려준다. */
  async submitAnswer(/* {quizId, choice} */) { throw new NotConnectedError('submitAnswer'); }

  /** 아이템 사용 요청 — 서버가 슬롯/쿨다운을 검증한 뒤 브로드캐스트한다. */
  async useItem(/* {itemIndex} */) { throw new NotConnectedError('useItem'); }

  /** CHANGE 대상 확정(바로 앞 상대) — 서버 트랜잭션 */
  async requestSwap(/* {targetUid} */) { throw new NotConnectedError('requestSwap'); }

  /** 운영자 전용: 경기 시작/일시정지/종료 */
  async hostCommand(/* {type, payload} */) { throw new NotConnectedError('hostCommand'); }
}

/** 기본 인스턴스(오프라인) — main.js가 이 객체를 보관한다. */
export const room = new RoomClient();
