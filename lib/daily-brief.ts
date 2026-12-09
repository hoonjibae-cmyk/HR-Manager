/**
 * **운영진 일일 안내** — 오늘 휴가와 오늘 보강을 슬랙 채널에 올린다 (순수 함수, DB 무관).
 *
 * 매일 정해진 시각(기본 14:00 KST)에 나간다. 학원이 14시에 문을 열므로 그때 자리에 없는
 * 사람과 그날 잡힌 보강을 한 번에 훑을 수 있어야 한다.
 *
 * **두 갈래를 한 통에 담지 않는다.** 휴가는 '오늘 누가 없나', 보강은 '오늘 무슨 수업이
 * 더 있나' 로 챙기는 사람도 할 일도 다르다. 한 통이면 스레드에서 한쪽만 이야기하기 어렵고,
 * 한쪽이 비었을 때 빈 자리를 남기게 된다.
 *
 * **낼 것이 없으면 보내지 않는다.** 매일 "오늘은 없습니다" 가 오면 곧 아무도 안 읽는다 —
 * 그러면 정작 있는 날의 알림도 같이 묻힌다. 그래서 두 함수 모두 **비면 `null`** 을 돌려주고,
 * 부르는 쪽이 그때만 발송한다.
 */

import { POOL_LABEL, LEAVE_DAY_STATUS_LABEL, type LeaveDay } from "./leave-calendar";
import { halfDayTimeOf, HALF_TIME_MISSING } from "./half-day-time";

/** 운영진 채널 — 설정 화면에서 바꿀 수 있다 */
export const DEFAULT_DAILY_CHANNEL = "C0AP5EWJR71";
/** 기본 발송 시각 — 학원이 문을 여는 14:00 KST */
export const DEFAULT_DAILY_TIMING = { enabled: true, hour: 14, minute: 0 };

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

/* ───────────────── 보내지 않는 날 ───────────────── */

/**
 * **학사일정에서 이 말이 들어간 일정은 학원이 쉬는 기간**으로 본다.
 * 「학원방학」·「7월 학원방학」·「학원방학 시작」 모두 잡히게 부분일치로 본다 —
 * 제목 표기가 사람 손에 달려 있어 정확히 일치를 요구하면 조용히 안 걸린다.
 */
export const SCHOOL_BREAK_KEYWORD = "학원방학";

export function isSchoolBreakTitle(title: string | null | undefined): boolean {
  return (title ?? "").replace(/\s+/g, "").includes(SCHOOL_BREAK_KEYWORD);
}

export type SkipReason = "WEEKEND" | "HOLIDAY" | "SCHOOL_BREAK";

export const SKIP_LABEL: Record<SkipReason, string> = {
  WEEKEND: "주말",
  HOLIDAY: "공휴일",
  SCHOOL_BREAK: "학원방학",
};

/**
 * **아예 보내지 않는 날인가.** 낼 것이 있고 없고보다 앞선다.
 *
 * 토·일·공휴일·학원방학에는 학원이 돌아가지 않으므로 운영진이 그날 챙길 일이 없다.
 * 그런 날 알림이 오면 '안 봐도 되는 알림' 이 되어, 정작 평일 알림까지 무뎌진다.
 *
 * ⚠ **학사일정을 못 읽었을 때는 막지 않는다** — 부르는 쪽이 `breakDates` 를 빈 배열로 넘긴다.
 * 모르는 것을 방학으로 단정해 조용히 거르면 멀쩡한 평일 알림이 통째로 사라진다.
 * 안 보내야 할 날 한 번 더 오는 쪽이 덜 나쁘다.
 */
export function skipReasonOf(
  dateYmd: string,
  opts: { holidays?: string[]; breakDates?: string[] } = {}
): SkipReason | null {
  const dow = new Date(`${dateYmd}T00:00:00Z`).getUTCDay();
  if (dow === 0 || dow === 6) return "WEEKEND";
  if ((opts.holidays ?? []).includes(dateYmd)) return "HOLIDAY";
  if ((opts.breakDates ?? []).includes(dateYmd)) return "SCHOOL_BREAK";
  return null;
}

/** 건너뛴 이유 한 줄 — 작업 이력·설정 화면에 그대로 쓴다 */
export function skipNotice(dateYmd: string, reason: SkipReason): string {
  return `${dayLabel(dateYmd)}은 ${SKIP_LABEL[reason]}이라 운영진 안내를 보내지 않습니다.`;
}

/** `2026-08-12` → `8월 12일 (수)` */
export function dayLabel(dateYmd: string): string {
  const d = new Date(`${dateYmd}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${WEEK[d.getUTCDay()]})`;
}

/** KST 벽시계로 저장된 시각 → `14:00` */
export function hhmm(d: Date): string {
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/* ─────────────────────────── 오늘 휴가 ─────────────────────────── */

/**
 * 직원이 적은 글자를 슬랙 본문에 실을 때 — `<` `>` `&` 가 슬랙 명령으로 읽히지 않게 한다.
 * 그대로 실으면 사용시간 칸에 `<!channel>` 을 적은 것만으로 운영진 채널 전체가 불린다.
 */
const slackText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * 그날 자리를 비우는 사람 한 줄.
 *
 * 종류(연차/반차/대휴/병가·경조/휴무)를 **그대로 적는다** — 운영진이 챙길 일이 갈린다.
 * 휴무는 연차가 아니지만(근무일을 옮긴 것) '오늘 자리에 없다' 는 같아서 함께 낸다.
 *
 * **반차는 사용시간을 함께 적는다**(2026-12 — v1.80.0. `halfDayTimeOf`, lib/half-day-time.ts). 반차는 '오늘 없다' 가
 * 아니라 '몇 시부터 몇 시까지 없다' 라서, 종류만 적으면 그 사람이 지금 자리에 있는지를 안내만 보고는 알 수 없다.
 * 시간은 신청서의 「반차일 경우 사용시간」 칸(사유 끝의 `(사용시간 …)`)에서 읽고, 없으면 사유·메모에 적힌 시각
 * 범위를 본다. **어디에도 없으면 「사용시간 미기재」라고 적는다** — 조용히 '반차' 만 나가면 안 적은 것인지 못 읽은
 * 것인지 알 수 없다. 사유 자체는 채널에 올리지 않는다(꺼내는 것은 시간뿐이다).
 */
function leaveLine(d: LeaveDay): string {
  const who = d.department ? `${d.name} (${d.department})` : d.name;
  const half = d.days === 0.5;
  const kind = half ? "반차" : POOL_LABEL[d.pool];
  // 종일 휴가에는 붙이지 않는다 — 칸에 뭔가 적혀 있어도 하루 전체다
  const time = half ? ` · ${slackText(halfDayTimeOf(d) ?? HALF_TIME_MISSING)}` : "";
  // `span.index` 는 **첫날이 1** 이다(lib/leave-calendar.ts — 달력 툴팁도 그대로 적는다).
  // 여기서 1 을 또 더해 이틀짜리 둘째 날이 「2일 중 3일째」 로 나간 적이 있다(2026-10).
  const span = d.span && d.span.total > 1 ? ` · ${d.span.total}일 중 ${d.span.index}일째` : "";
  return `• ${who} — ${kind}${time}${span}`;
}

/**
 * 오늘 휴가 안내. 낼 것이 없으면 `null`.
 *
 * **승인 대기는 따로 모아 아래에 붙인다** — 결재가 안 된 채 오늘이 된 건이 가장 급한데
 * 승인분과 섞어 놓으면 그냥 쉬는 사람으로 읽힌다.
 */
export function leaveBriefText(days: LeaveDay[], dateYmd: string): string | null {
  const today = days.filter((d) => d.date === dateYmd);
  if (!today.length) return null;

  const sorted = [...today].sort((a, b) => a.name.localeCompare(b.name, "ko"));
  const isPend = (s: string) => s === "PENDING" || s === "PRE_PENDING" || s === "CANCEL_PENDING";
  const settled = sorted.filter((d) => !isPend(d.status));
  const pending = sorted.filter((d) => isPend(d.status));

  const lines = [`🌴 *오늘 휴가* — ${dayLabel(dateYmd)} · ${today.length}명`];
  if (settled.length) lines.push(...settled.map(leaveLine));
  if (pending.length) {
    lines.push("");
    lines.push(`⚠️ *아직 결재되지 않은 건 ${pending.length}건*`);
    lines.push(
      ...pending.map((d) => `${leaveLine(d)} · ${LEAVE_DAY_STATUS_LABEL[d.status]}`)
    );
  }
  return lines.join("\n");
}

/* ─────────────────────────── 오늘 보강 ─────────────────────────── */

export interface BriefSession {
  id: number;
  name: string;
  department: string | null;
  category: string;
  status: string;
  planStart: Date;
  planEnd: Date;
  targetClass: string | null;
  headcount: number | null;
}

/** 안내에 낼 건인가 — 취소·미실시는 그날 일이 없어진 것이라 뺀다 */
export function isBriefable(s: { status: string }): boolean {
  return s.status !== "CANCELED" && s.status !== "NOSHOW";
}

/**
 * 오늘 보강·주말근무 안내. 낼 것이 없으면 `null`.
 *
 * 시각 순으로 세운다 — 운영진은 '몇 시에 누가 남아 있나' 를 시간 축으로 본다.
 */
export function makeupBriefText(
  sessions: BriefSession[],
  dateYmd: string,
  categoryLabel: Record<string, string>
): string | null {
  const rows = sessions.filter(isBriefable);
  if (!rows.length) return null;

  const sorted = [...rows].sort(
    (a, b) => a.planStart.getTime() - b.planStart.getTime() || a.name.localeCompare(b.name, "ko")
  );
  const lines = [`📚 *오늘 보강·주말근무* — ${dayLabel(dateYmd)} · ${rows.length}건`];
  for (const s of sorted) {
    const who = s.department ? `${s.name} (${s.department})` : s.name;
    const bits = [
      `${hhmm(s.planStart)}~${hhmm(s.planEnd)}`,
      who,
      categoryLabel[s.category] ?? s.category,
    ];
    if (s.targetClass) bits.push(s.targetClass);
    if (s.headcount) bits.push(`${s.headcount}명`);
    lines.push(`• ${bits.join(" · ")}`);
  }
  return lines.join("\n");
}
