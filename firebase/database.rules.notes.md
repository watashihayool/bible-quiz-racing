# Realtime Database 보안 규칙 — 설계 노트

`firebase/database.rules.json`은 Firebase 콘솔 > Realtime Database > 규칙 탭에 그대로 붙여 넣는 JSON입니다.
**지금 DB는 잠금 모드(모든 읽기/쓰기 차단)이므로, 위 파일을 붙여 넣기 전까지는 아무것도 읽고 쓸 수 없습니다.**
(1차 빌드는 Firebase를 아예 초기화하지 않으므로 이 파일을 적용하지 않아도 게임은 로컬에서 정상 동작합니다.)

## 기본 원칙

| 경로 | 읽기 | 쓰기 | 비고 |
|---|---|---|---|
| 최상위 | 차단 | 차단 | 잠금 모드에서 출발 |
| `rooms/$roomCode` | 로그인 사용자 | (하위 규칙) | 방 코드를 아는 사람만 들어오게 하려면 `$roomCode`를 비밀 코드로 쓰고, 이후 `auth.token` 기반 초대 방식으로 좁힌다 |
| `rooms/$roomCode/meta` | 로그인 사용자 | 방장만 | 방장(hostUid)만 상태·맵·규칙 변경 |
| `.../players/$uid` | 로그인 사용자 | 본인만 | 위치/랩/속도는 본인만 쓰기 |
| `.../quiz/$quizId` | 로그인 사용자 | **서버만** | 문제·시작/종료 시각. `correctIndex`는 읽기조차 차단 |
| `.../answers/$uid/$quizId` | 본인만 | 본인만 | 제출 기록. `correct`는 서버만 기록 |
| `.../items/$uid` | 로그인 사용자 | 본인만 | 슬롯 2개, 사용 시각 |
| `.../events` | 로그인 사용자 | 로그인 사용자 | CHANGE·추월·완주 알림 (1회성) |
| `.../results/$uid` | 로그인 사용자 | (서버 권장) | 완주 시간·정답률·순위 |

## 규칙으로 막을 수 있는 것 / 없는 것

**막을 수 있음**
- 로그인하지 않은 접근, 남의 프로필·정답 기록 수정
- 랩/진행도/속도의 형식·범위(예: progress 0~1, speed ≤ 90m/s)
- 방장이 아닌 사람의 방 설정 변경
- 퀴즈 정답(`correctIndex`) 노출

**규칙만으로는 부족함 (중요)**
- **퀴즈 정답 판정**: 정답을 서버가 판정하려면 Cloud Functions(Blaze 요금제) 또는 별도 서버가 필요합니다. 무료 Spark에서는 클라이언트가 정답을 알고 판정하므로, 마음먹으면 속일 수 있습니다(교내 게임 수준에서는 허용 가능한 트레이드오프).
- **랩·순위 확정**: 클라이언트가 보낸 progress를 서버가 검증하려면 Functions가 필요합니다. 규칙은 "형식이 맞는지"만 봅니다.
- **CHANGE(위치 교환)**: 두 플레이어의 progress를 한 트랜잭션으로 바꿔야 하므로 서버가 필요합니다. Functions 없이 구현하려면 `events`에 교환 요청을 쓰고 양쪽 클라이언트가 같은 규칙으로 동시에 적용하는 방식(충돌 가능)을 써야 합니다.
- **아이템 지급 공정성**: 서버가 지급하면 좋지만, 현재는 클라이언트가 획득 판정을 합니다.

## 다음 단계 선택지

1. **Spark 유지 + 규칙/클라이언트 판정 (현재 제안)**
   - 비용 0원, 교내 사용에는 충분. 정답·순위 조작 가능성은 문서화하고 운영자가 신뢰하는 범위에서 사용.
2. **Blaze 전환 + Cloud Functions**
   - 퀴즈 정답 판정, 랩 검증, CHANGE 트랜잭션, 결과 확정을 서버에서 처리.
   - **결제 수단 등록이 필요하므로 사용자 동의 없이 진행하지 않는다.** (무료 한도 내 사용해도 카드 등록 자체가 필요)
3. **외부 무료 서버(예: Cloudflare Workers 무료 티어)**
   - Functions 없이 서버 판정만 분리. 다만 운영 계정·도메인이 하나 더 늘어난다.

## 콘솔 게시 상태 (2026-12-15)

- 콘솔에 실제로 게시된 규칙은 **`rooms`(meta·players·events·results) + `quizSets`** 입니다.
  `quizSets`(운영자 계정 2개 쓰기) 규칙은 2026-12-15에 게시했고, 규칙 플레이그라운드에서
  `2026h320@ya.or.kr`·`2026h117@ya.or.kr` 쓰기 **허용**, `2026h118@ya.or.kr` 쓰기 **거부**를 확인했습니다.
- 이 파일에 있는 나머지 부분(`rooms/{code}/quiz`·`answers`·`items`, `meta`의 `quizSetIds`·`gridOrder`·`quiz` 검증)은
  아직 콘솔에 게시되지 않았습니다. 그 경로의 읽기/쓰기를 열어야 할 때만 사용자 확인 후 붙여 넣으세요.
- 운영자 계정 목록의 단일 출처는 `src/config/operators.js` 입니다. 계정을 추가·삭제하면
  이 파일의 `quizSets.$setId..write` 이메일 조건도 같이 고치고 콘솔에 다시 게시해야 합니다.

## 2026-12-15 ② — `meta/quiz` 쓰기가 필요한 이유

멀티플레이 폭탄 퀴즈는 **방장(운영자)이 `rooms/{code}/meta/quiz` 한 칸만 update** 해서 동기화한다
(`src/net/index.js`의 `publishQuizRound`). 이 경로의 쓰기는 live 규칙의 `meta` `.write`
(`auth.uid == data.hostUid`) 를 그대로 상속하므로, `quizSetIds`·`gridOrder`·`quiz` 하위 검증을
게시하지 않았더라도 방장 계정이면 쓸 수 있다(자식 검증 규칙은 없으면 기본 허용).
클라이언트는 쓰기가 거부되면 경기 중 화면에 `퀴즈를 DB에 올리지 못했습니다 — Realtime Database 규칙 게시를 확인하세요`
토스트를 한 번 띄우므로, 그 메시지가 보이면 이 파일의 `rooms` 부분을 콘솔에 게시하면 된다.

## 콘솔에 적용하는 방법

1. https://console.firebase.google.com/project/bible-quiz-racing/database/bible-quiz-racing/rules
2. 위 `firebase/database.rules.json` 내용을 붙여 넣고 **게시**
3. 규칙 탭의 시뮬레이터로 `rooms/test/players/abc` 쓰기가 거부되는지 확인
4. Authentication > 설정 > 승인된 도메인에 GitHub Pages 도메인(`<아이디>.github.io`) 추가

> 참고: 지금은 DB가 잠금 모드이므로, 위 규칙을 게시하기 전에는 클라이언트에서 아무 요청도 성공하지 않습니다. 이는 의도된 상태입니다.
