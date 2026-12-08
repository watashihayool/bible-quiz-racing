# 🏎️ 성경 퀴즈 레이싱 — 1차 빌드 (Milestone 1)

고품질 3D 성경 퀴즈 레이싱 게임의 **플레이 가능한 1차 빌드**입니다.
빌드 도구 없이 ES 모듈 + Three.js(CDN)로 동작하며, 이 폴더를 그대로 GitHub Pages에 올릴 수 있습니다.

- **현재 단계**: 3D 주행 · 퀴즈 · 아이템 · 랩/타이머/미니맵 · 결과 화면까지 로컬에서 동작
- **다음 단계**: Firebase 실연결(Google 로그인), 20인 Realtime 동기화, 운영자 화면
- Firebase 프로젝트(`bible-quiz-racing`, Spark 무료)와 설정값은 이미 준비되어 있고, 코드에서는 `src/config/firebase.js`의 stub만 채우면 됩니다.

## 배포 현황 (2026-12-08)

| 항목 | 값 |
|---|---|
| 저장소 | https://github.com/watashihayool/bible-quiz-racing (public) |
| 배포 브랜치 | `main`, `gh-pages` (같은 커밋으로 동기화 · 1차 빌드 `286847a`) |
| GitHub Pages | **활성** — source `gh-pages` / `/`, HTTPS 적용 |
| 접속 URL (확정 · HTTP 200 확인) | **https://watashihayool.github.io/bible-quiz-racing/** |

`gh-pages` 브랜치를 push하면 Pages가 자동으로 빌드합니다. 수정 사항은 `main`과 `gh-pages` 두 브랜치에 모두 올려야 사이트에 반영됩니다.

---

## 실행 방법

프로젝트 폴더에서 정적 서버를 하나 띄우면 됩니다(모듈 import 때문에 `file://`로는 열리지 않습니다).

```bash
cd projects/bible-quiz-racing
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080/index.html
```

> Node/npm 설치 불필요. Three.js는 `index.html`의 import map으로 unpkg에서 불러옵니다.
> 인터넷이 필요한 것은 Three.js CDN뿐이며, 텍스처·모델은 모두 코드로 생성합니다.

### 조작

| 키 | 기능 |
|---|---|
| `←` `→` (또는 `A` `D`) | 좌우 조향 · 자동 전진 |
| `F` | 아이템 사용 (첫 번째 슬롯) |
| `C` | 1인칭(범퍼) ↔ 3인칭 전환 |
| `1` ~ `4` | 퀴즈 정답 제출 |
| `R` | 트랙으로 복귀 |
| `Esc` / `P` | 일시정지 |
| `M` | 소리(효과음 + 한국어 TTS) 켜기/끄기 |

터치 기기에서는 화면 하단의 ◀ ▶ F 버튼으로 조작합니다.

### 품질 옵션

- 기본: 블룸 · 그림자 · 안티앨리어스를 켠 고품질 모드
- `?quality=low` : 저사양/원격 환경용(블룸·그림자 끔, 해상도 낮춤)
- `?view=third` : 3인칭으로 시작
- `?auto=1` : 시작 화면을 건너뛰고 바로 카운트다운 (개발/시연용)

프레임이 45fps 아래로 떨어지면 자동으로 픽셀 비율을 한 단계 낮춥니다.

---

## 폴더 구조

```
projects/bible-quiz-racing/
├─ index.html                 # HUD·시작/일시정지/결과 화면 마크업 + import map
├─ styles/main.css            # 다크 네온 UI (반응형 · 터치)
├─ src/
│  ├─ main.js                 # 진입점, WebGL 확인, 오류 안내
│  ├─ config/
│  │  ├─ firebase.js          # Firebase 설정값 + 초기화 stub(다음 단계에서 주석 해제)
│  │  └─ gameConfig.js        # 물리·퀴즈·아이템·렌더링 튜닝 값
│  ├─ data/quizzes.js         # 성경 4지선다 문제 20개(정답·해설)
│  ├─ net/index.js            # 멀티플레이 계약(인터페이스)만 정의 — Firebase 구현은 다음 단계
│  └─ game/
│     ├─ game.js              # 오케스트레이터(상태머신·랩·순위·결과)
│     ├─ scene.js             # 렌더러·카메라·조명·하늘·블룸 후처리
│     ├─ track.js             # CatmullRom 서킷 · 도로/연석/차선/가드레일/게이트
│     ├─ world.js             # 야간 네온 도시·가로등·나무·바위·사인
│     ├─ car.js               # 차량 3D 모델 + 아케이드 주행 물리
│     ├─ rivals.js            # 연습 AI 3명(멀티플레이 전 임시)
│     ├─ camera.js            # 1인칭/3인칭 카메라 리그
│     ├─ input.js             # 키보드·터치 입력
│     ├─ hud.js               # HUD 갱신, 미니맵/속도계 캔버스, 결과표
│     ├─ quiz.js              # 폭탄 퀴즈 상태머신(10초·4지선다·TTS)
│     ├─ items.js             # BOOST/ANSWER/CHANGE/AUTO 4종 상태머신(최대 2개)
│     ├─ pickups.js           # 트랙 위 아이템 상자(3D)
│     ├─ effects.js           # 파티클(부스트·폭발·먼지·획득) 셰이더 풀
│     ├─ audio.js             # WebAudio 절차적 엔진음·효과음
│     └─ textures.js          # 아스팔트/연석/체커/배너/창문/글로우 등 캔버스 텍스처
└─ firebase/
   ├─ database.rules.json     # 잠금 모드에서 출발하는 최소 권한 규칙(콘솔에 붙여 넣기)
   └─ database.rules.notes.md # 경로별 정책, 규칙으로 막을 수 있는 것/없는 것, 다음 선택지
```

---

## 구현된 것

**3D 그래픽**
- 절차 생성 야간 네온 도시: 창문 발광 빌딩 60여 동(3 클래스), 외벽 네온 밴드, 옥상 안테나·항공 장애등, 원경 스카이라인
- 곡선 서킷: 아스팔트 텍스처, 빨강/흰 연석, 시안·마젠타 네온 엣지, 차선, 가드레일, 체커 시작선, 시작 게이트(배너·조명), 체크포인트 아치, 방향 화살표
- 차량: Extrude 측면 실루엣 차체 + 유리 캐빈 + 5-스포크 휠(타이어/림/디스크/캘리퍼) + 스포일러·디퓨저·미러·라이트·언더글로우·부스트 화염
- 조명: ACES 톤매핑, 달빛 그림자(차량 추종), 반사용 환경맵, 안개, 블룸, 가로등 불빛 웅덩이
- 이펙트: 부스트 꼬리, 폭발(파티클 130+충격파+섬광), 먼지, 아이템 획득 반짝임

**게임플레이**
- 자동 전진 + 좌우 조향, 오프트랙 감속, 가드레일 충돌, `R` 복귀
- 3바퀴 랩 판정, 타이머, 실시간 순위(연습 AI 3명 포함), 연속 정답 보너스(3/5/10연속 → 2/3/5초 부스트)
- 1인칭(범퍼)/3인칭 카메라, 속도 FOV, 흔들림
- 폭탄 퀴즈: 13초 후 첫 문제, 이후 25초 간격, 10초 제한, 한국어 TTS, 정답/오답 피드백·해설, 오답 시 폭발 + 4초 정지
- 아이템 4종 실제 발동: 부스터(4초), 정답 공개(다음 문제), 체인지(앞 상대와 위치 교환), 오토 드라이브(5초 자동 조향)
- 아이템 상자 9개(재등장 쿨다운), 최대 2개 보유
- HUD: 랩·타이머·순위·연속 정답·속도계·미니맵(코스/플레이어/AI)·아이템 슬롯·이벤트 피드·퀴즈 알림 자리
- 결과 화면: 순위·이름·완주 시간·정답률 표, 다시 도전
- 모바일 HUD/터치 조작

**확인한 것 (헤드리스 Chromium + 실제 WebGL로 렌더링)**
- 콘솔 에러 0건으로 부팅·주행·퀴즈·아이템·폭발·완주·재시작 동작
- 스크린샷으로 메뉴/1인칭/3인칭/퀴즈/결과/모바일 화면 확인

---

## 아직 구현하지 않은 것 (다음 단계)

1. **Firebase 실연결**: Google 로그인, 방 생성/입장, 닉네임, 20인 상태 동기화
   - 시작점: `src/config/firebase.js`의 `CONNECTING_STEPS` 주석, `src/net/index.js`의 `RoomClient` 계약
2. **서버 판정**: 퀴즈 정답·랩·CHANGE 트랜잭션. Spark에서는 클라이언트 판정(문서화된 한계) → `firebase/database.rules.notes.md` 참고
3. **운영자 화면**: 방 코드, 맵 선택, 문제 편집, 참가자 관리, 시작/일시정지/강제 종료, 관전
4. **대기실/커스터마이징**: 4×5 슬롯, READY, 캐릭터·차량 외형(3D)
5. **멀티 맵**: 사막 협곡·숲/산악·우주 트랙 등 맵 ID 체계
6. **알림 이벤트**: "5~10초 간격 랜덤 이벤트" 전체 공지, 추월 알림
7. **키 리매핑/계정 저장**, 결과 서버 저장·재접속 복구

### 알려진 제한 (1차 빌드 기준)
- 연습 AI 3명은 멀티플레이 대체물입니다(서버 없음).
- 퀴즈 정답 판정은 클라이언트에서 이루어집니다(Spark 한계).
- 완주 시간은 클라이언트 측정값입니다.
- 실제 20인 동시 접속 테스트는 하지 않았습니다.

---

## Firebase 연결 체크리스트

- [ ] `notes/firebase_config.json` 값이 `src/config/firebase.js`와 같은지 확인
- [ ] `firebase/database.rules.json`을 콘솔 Realtime Database > 규칙에 게시
- [ ] Authentication > 승인된 도메인에 GitHub Pages 도메인 추가 (`watashihayool.github.io`)
- [ ] `index.html` import map에 firebase SDK 추가, `getFirebase()` 주석 해제
- [ ] `net/index.js`의 `RoomClient`를 Firebase 구현으로 교체
- [ ] (선택) Blaze + Cloud Functions로 서버 판정 — **결제 수단 등록 전 사용자 동의 필요**

## GitHub Pages 배포

이미 배포되어 있습니다(2026-12-08). 이후 수정할 때:

1. `work/bible-quiz-racing-deploy/`(또는 이 폴더)를 저장소 체크아웃에 복사
2. `main`과 `gh-pages` 브랜치에 모두 push (Pages는 `gh-pages` / `/`를 바라봄)
3. 1~2분 뒤 Pages 빌드가 끝나면 https://watashihayool.github.io/bible-quiz-racing/ 에 반영
4. `index.html`·`src/`·`styles/`의 경로는 모두 상대 경로라서 하위 경로 배포에도 그대로 동작합니다.

배포 스크립트: `work/bible-quiz-racing-deploy/push.sh` (main + gh-pages push 후 Pages 상태 출력)

---

© 예닮 레이싱 프로젝트 · Three.js r169 · 1차 빌드 2026-12-08
