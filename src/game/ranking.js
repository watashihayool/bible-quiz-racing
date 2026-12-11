/**
 * game/ranking.js — 순위 계산 단일 기준
 *
 * 주행 중 HUD 순위 · 관전 목록 · 최종 순위표 · 3D 시상대가 모두 이 모듈을 쓴다.
 * 규칙:
 *  1) 진행 거리(distance) = 완료한 바퀴(lap) + 현재 바퀴 진행도(progress).
 *     출발 그리드가 결승선 바로 뒤(progress 0.986)라서 출발 직후 lap 은 -1 이며
 *     distance 는 -0.014 처럼 음수가 될 수 있다(정상).
 *  2) 결승선을 넘어 완주한 선수(finished)는 아직 달리는 선수보다 항상 앞 순위.
 *  3) 완주자끼리는 결승선을 먼저 통과한 순서(finishTime, 같으면 finishOrder).
 *  4) 미완주자끼리는 진행 거리가 큰 순서.
 *  5) 값이 없거나 NaN 이면 뒤로 밀되, 정렬 결과가 흔들리지 않도록 tieBreak 를 둔다.
 */

/** 진행도를 0~1 범위로 정규화 (음수/1 이상 wrap-around 허용) */
export function normProgress(progress) {
  const p = Number(progress);
  if (!Number.isFinite(p)) return 0;
  return ((p % 1) + 1) % 1;
}

/** 완료 바퀴 + 진행도 = 총 진행 거리 */
export function raceDistance(lap, progress) {
  const l = Number(lap);
  const l2 = Number.isFinite(l) ? l : 0;
  return l2 + normProgress(progress);
}

/** 랩 진행: 이전 진행도와 현재 진행도를 비교해 랩 증감을 판정한다. */
export function lapDelta(prevProgress, prevLap, nextProgress) {
  const prev = normProgress(prevProgress);
  const next = normProgress(nextProgress);
  const dp = next - prev;
  if (dp < -0.5) return Number.isFinite(prevLap) ? prevLap + 1 : 1; // 결승선 정방향 통과
  if (dp > 0.5) return Number.isFinite(prevLap) ? prevLap - 1 : -1; // 역주행으로 되돌아감
  return Number.isFinite(prevLap) ? prevLap : 0;
}

function timeValue(t) {
  return Number.isFinite(t) && t >= 0 ? t : Infinity;
}

/**
 * 두 선수의 순위 비교 (정렬 comparator).
 * @param {{finished?:boolean, finishTime?:number|null, finishOrder?:number, distance?:number, tieBreak?:number}} a
 */
export function compareRacers(a, b) {
  const af = !!a.finished;
  const bf = !!b.finished;

  // 1) 완주자가 미완주자보다 항상 앞
  if (af !== bf) return af ? -1 : 1;

  if (af && bf) {
    // 2) 완주자끼리: 빠른 기록 순, 동일하면 도착 판정 순서
    const at = timeValue(a.finishTime);
    const bt = timeValue(b.finishTime);
    if (at !== bt) return at < bt ? -1 : 1;
    const ao = Number.isFinite(a.finishOrder) ? a.finishOrder : Infinity;
    const bo = Number.isFinite(b.finishOrder) ? b.finishOrder : Infinity;
    if (ao !== bo) return ao - bo;
  } else {
    // 3) 미완주자끼리: 진행 거리 내림차순
    const ad = Number.isFinite(a.distance) ? a.distance : -Infinity;
    const bd = Number.isFinite(b.distance) ? b.distance : -Infinity;
    if (ad !== bd) return bd - ad;
  }

  // 4) 완전 동률 → 고정 tieBreak (없으면 0)
  const atb = Number.isFinite(a.tieBreak) ? a.tieBreak : 0;
  const btb = Number.isFinite(b.tieBreak) ? b.tieBreak : 0;
  return atb - btb;
}

/**
 * 선수 목록을 순위대로 정렬해 rank 를 붙여 돌려준다 (원본 배열은 건드리지 않는다).
 * @param {Array<object>} racers - { finished, finishTime, finishOrder, distance, ... }
 * @param {number} laps - 총 바퀴 수
 */
export function computeStandings(racers, laps = 3) {
  const total = Math.max(1, Number(laps) || 3);
  const list = (racers || []).map((r, i) => {
    const lap = Number(r.lap);
    const lapSafe = Number.isFinite(lap) ? lap : 0;
    return {
      ...r,
      lap: lapSafe,
      distance: Number.isFinite(r.distance) ? r.distance : raceDistance(lapSafe, r.progress),
      finished: !!r.finished || lapSafe >= total,
      tieBreak: Number.isFinite(r.tieBreak) ? r.tieBreak : i,
    };
  });
  list.sort(compareRacers);
  return list.map((r, i) => ({ ...r, rank: i + 1 }));
}

/** 내 순위 (1부터). 목록에 없으면 0 */
export function rankOf(standings, isMe) {
  const idx = (standings || []).findIndex(isMe);
  return idx >= 0 ? idx + 1 : 0;
}
