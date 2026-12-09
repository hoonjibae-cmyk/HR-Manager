/**
 * **반차 사용시간** — 순수 함수, DB 무관 (테스트 lib/half-day-time.test.ts).
 *
 * 반차는 '그날 없다' 가 아니라 **'몇 시부터 몇 시까지 없다'** 가 알맹이인데, 신청서(`LeaveRequest`)에는 그 시간을
 * 담는 열이 따로 없다. 휴가신청서의 「반차일 경우 사용시간」 칸(슬랙 모달 · 포털)에 적은 값은 **사유 끝에
 * `(사용시간 14시~18시)` 로 붙어** 저장된다. 운영진 일일 안내(lib/daily-brief.ts)가 그 값을 되읽어 반차 줄에 적는다.
 *
 * **쓰는 쪽과 읽는 쪽을 한 파일에 둔다** — 붙이는 모양이 바뀌면 읽는 쪽이 조용히 못 읽고, 그러면 안내의 반차가
 * 전부 「사용시간 미기재」로 나간다. 열을 새로 만들지 않은 이유: 이미 저장된 신청서가 이 모양이라 어차피 읽어야 하고,
 * 승인 카드·기록·캘린더가 사유를 통째로 보여 주고 있어 사유에서 떼어 내면 그쪽에서 시간이 사라진다.
 *
 * 읽는 순서(`halfDayTimeOf`):
 *  ① 신청서 칸에 적은 값 — 사유의 `(사용시간 …)`
 *  ② 사유·메모에 적힌 **시각 범위**(`14시~18시` · `14:00-18:00` · `14~18시`) — 빠른 신청 명령(`/연차 반차 …`)과
 *     관리자 직접 반영에는 칸이 없어 사유·메모에 적는다
 *  ③ 옛 종류 오전반차·오후반차(통합 이전 기록) → 「오전」·「오후」
 *  ④ 어디에도 없으면 null — 부르는 쪽이 「사용시간 미기재」로 적는다(조용히 빼지 않는다)
 *
 * ⚠ **사유에서 넘겨짚지 않는다.** ②는 두 시각이 이어진 **범위**만 읽는다 — 시각 하나(「3시 병원 예약」)는 몇 시부터
 * 몇 시까지인지 알 수 없고, 날짜 범위(`12/9~12/10`)·길이(「2-3시간」)는 사용시간이 아니다. 틀린 시간을 적어 내는
 * 것보다 '미기재' 가 낫다(읽는 사람이 물어본다).
 */

/** 사유 끝에 붙는 꼬리표의 이름 — 휴가신청서의 「반차일 경우 사용시간」 칸 */
export const HALF_TIME_TAG = "사용시간";

/** 안내 한 줄에 적는 사용시간의 길이 상한 — 칸에 문장을 적어도 줄이 넘치지 않게 */
export const HALF_TIME_MAX = 40;

/** 시간을 어디에서도 찾지 못했을 때 안내에 적는 말 */
export const HALF_TIME_MISSING = `${HALF_TIME_TAG} 미기재`;

/**
 * 저장 — 사유에 사용시간을 붙인다: `병원 (사용시간 14시~18시)`. 적지 않았으면 사유 그대로.
 * 모양을 바꾸지 않는다(이미 저장된 신청서가 이 모양이다).
 */
export function withHalfTimeNote(reason: string, note?: string | null): string {
  return reason + (note ? ` (${HALF_TIME_TAG} ${note})` : "");
}

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * 읽기 ① — 사유에 붙은 `(사용시간 …)` 의 값. 없거나 비었으면 null.
 * 값 안에 괄호가 있어도(`14시~18시 (수업 전)`) 짝을 맞춰 읽고, 닫는 괄호가 잘렸으면 남은 데까지 읽는다.
 */
export function halfTimeNoteOf(reason: string | null | undefined): string | null {
  const s = reason ?? "";
  const open = `(${HALF_TIME_TAG}`;
  // 저장하는 쪽은 끝에 붙이므로 뒤에서부터 찾는다
  for (let at = s.lastIndexOf(open); at >= 0; at = at > 0 ? s.lastIndexOf(open, at - 1) : -1) {
    const from = at + open.length;
    // 꼬리표 이름 바로 뒤는 공백·쌍점·닫는 괄호여야 한다 — 「(사용시간대 …)」 같은 다른 말과 가른다
    if (from < s.length && !/[\s:：)]/.test(s[from])) continue;
    let depth = 1;
    let to = from;
    for (; to < s.length; to++) {
      if (s[to] === "(") depth++;
      else if (s[to] === ")" && --depth === 0) break;
    }
    const value = tidy(s.slice(from, to).replace(/^[\s:：]+/, ""));
    if (value) return value;
  }
  return null;
}

/* ── 사유·메모에 적힌 시각 범위 ── */

// 앞이 숫자·날짜 구분자면 시각이 아니다(`12/9`, `2026-12-09`, `14:00:00` 의 뒷부분)
const START = String.raw`(?<![\d/.:])`;
const AMPM = String.raw`(?:(?:오전|오후)\s*)?`;
// 단위가 붙은 시각 — `14:00` · `14시` · `오후 2시 30분` · `18시반`. 「2-3시간」 의 '시간' 은 길이라 뺀다.
const UNIT = String.raw`${AMPM}\d{1,2}(?::\d{2}(?!\d)|\s*시(?!간)(?:\s*\d{1,2}\s*분|\s*반)?)`;
// 단위 없는 숫자 — 뒤 시각에 단위가 있을 때만 앞 시각으로 읽는다(`14~18시`)
const BARE = String.raw`${AMPM}\d{1,2}`;
const SEP = String.raw`\s*(?:[~\-–—∼〜～]|부터)\s*`;
const RANGE = new RegExp(`${START}(?:${UNIT}|${BARE})${SEP}${UNIT}(?:\\s*까지)?`);
// 이음표가 지워진 옛 빠른 신청 사유 — `14시 18시 병원`(v1.80.0 전에는 명령이 사유의 ~ 와 - 를 지웠다).
// 두 쪽 모두 단위가 붙어 있을 때만 읽는다.
const ADJACENT = new RegExp(`${START}(${UNIT})\\s+(${UNIT})`);

/**
 * 읽기 ② — 글에 적힌 **시각 범위**. 적은 그대로 돌려준다(`14시~18시` · `14:00-18:00` · `오후 2시~6시`).
 * 범위가 아니면(시각 하나 · 날짜 · 길이) null.
 */
export function timeRangeIn(text: string | null | undefined): string | null {
  const s = text ?? "";
  const range = RANGE.exec(s);
  if (range) return tidy(range[0]);
  const pair = ADJACENT.exec(s);
  if (pair) return `${tidy(pair[1])}~${tidy(pair[2])}`;
  return null;
}

const clip = (s: string) => (s.length > HALF_TIME_MAX ? `${s.slice(0, HALF_TIME_MAX - 1)}…` : s);

/**
 * 반차의 사용시간 — 안내에 적을 한 토막. 어디에도 없으면 null(부르는 쪽이 `HALF_TIME_MISSING` 을 적는다).
 * `note` 는 신청서의 사유(또는 관리자 직접 반영의 메모), `leaveType` 은 휴가 종류.
 *
 * 신청서 칸에 적은 값은 **시각이 아니어도 적은 그대로** 낸다(「수업 끝나고 바로」) — 본인이 그 칸에 적은 말이다.
 */
export function halfDayTimeOf(d: { leaveType?: string | null; note?: string | null }): string | null {
  const tagged = halfTimeNoteOf(d.note);
  if (tagged) return clip(tagged);
  const range = timeRangeIn(d.note);
  if (range) return clip(range);
  if (d.leaveType === "HALF_AM") return "오전";
  if (d.leaveType === "HALF_PM") return "오후";
  return null;
}
