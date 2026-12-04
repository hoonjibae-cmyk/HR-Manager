// 급여명세서 예약 발송 — **시각·날짜 판단(순수 함수)**. DB·메일·PDF 를 끌어오지 않는다.
//
// `lib/scheduler.ts` 에서 갈라냈다(v1.77.0). 그 파일은 실제 발송(`runDueSchedules`)을 하느라 `lib/email` →
// PDF 렌더(puppeteer·@sparticuz/chromium)까지 끌어온다. '다음 발송이 언제인가' 만 알고 싶은 라우트·화면이
// 그 파일을 import 하면 **60MB 브라우저 압축본이 함수에 딸려 들어가고**(next.config.js 의 excludes 가 그 뒤처리다),
// 서로를 부르는 모듈끼리 순환 import 가 생긴다. 판단만 필요한 곳은 이 파일을 쓴다.
// (`lib/scheduler.ts` 가 여기 것을 그대로 다시 내보내므로 예전 import 는 그대로 동작한다.)
//
// 모든 시각 판단은 한국시간(KST, UTC+9) 기준. Vercel 런타임은 UTC 이므로
// Date 의 로컬 메서드를 쓰면 날짜가 어긋난다 → kstParts()로만 판단한다.

import { lastWorkdayOnOrBefore } from "./holidays";

export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface KstParts {
  year: number;
  month: number; // 1~12
  day: number;
  dow: number; // 0=일 .. 6=토
  hour: number;
  minute: number;
}

/** UTC Date → 한국시간 달력 값 */
export function kstParts(d: Date): KstParts {
  const k = new Date(d.getTime() + KST_OFFSET_MS);
  return {
    year: k.getUTCFullYear(),
    month: k.getUTCMonth() + 1,
    day: k.getUTCDate(),
    dow: k.getUTCDay(),
    hour: k.getUTCHours(),
    minute: k.getUTCMinutes(),
  };
}

/** 한국시간 벽시계 → UTC Date */
export function kstToUtc(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - KST_OFFSET_MS);
}

/** 같은 한국 날짜인지 */
export function sameKstDay(a: Date, b: Date): boolean {
  const x = kstParts(a);
  const y = kstParts(b);
  return x.year === y.year && x.month === y.month && x.day === y.day;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 지정일이 해당 월 말일을 넘으면 말일로 보정 (예: 31일 설정 + 2월 → 28/29일) */
export function effectiveDayOfMonth(year: number, month: number, dayOfMonth: number): number {
  return Math.min(Math.max(dayOfMonth, 1), daysInMonth(year, month));
}

const p2 = (n: number) => String(n).padStart(2, "0");
const ymdOf = (y: number, m: number, d: number) => `${y}-${p2(m)}-${p2(d)}`;

/**
 * **발송일이 토·일·공휴일이면 그 전 마지막 평일로 당긴다.**
 *
 * 급여명세서는 근로기준법 §48 의 교부 의무를 지키는 문서이고 임금 지급일과 함께 움직인다.
 * 쉬는 날 보내면 문의할 곳이 없어 하루 이틀 묵히게 되고, 은행 이체와도 어긋난다.
 * **늦추지 않고 당기는 것**은 지급일을 미루면 지연 지급이 되기 때문이다.
 *
 * ⚠ **달을 넘어가지 않는다**(`notBefore` = 그 달 1일). 대상 월을 '지금이 몇 월인가' 로
 * 정하므로(`targetYearMonth`) 1일 발송분이 지난달 말일로 밀리면 **한 달 전 명세서**를 보낸다.
 * 그만큼 연휴가 길면 옮기지 않고 원래 날짜에 보낸다 — 엉뚱한 달을 보내는 것보다 낫다.
 *
 * ⚠ **MONTHLY 에만 적용한다.** WEEKLY 는 사람이 요일을 골라 둔 것이라 토요일 발송을
 * 금요일로 당기면 고른 값을 조용히 뒤집는 셈이 된다(급여명세서는 원래 MONTHLY 다).
 */
export function payoutDayOfMonth(
  year: number,
  month: number,
  dayOfMonth: number,
  holidays: string[] = []
): number {
  const target = effectiveDayOfMonth(year, month, dayOfMonth);
  const moved = lastWorkdayOnOrBefore(ymdOf(year, month, target), holidays, {
    notBefore: ymdOf(year, month, 1),
  });
  return moved ? Number(moved.slice(8, 10)) : target;
}

export interface ScheduleLike {
  enabled: boolean;
  frequency: string; // MONTHLY | WEEKLY
  dayOfMonth: number;
  dayOfWeek: number;
  hour: number;
  minute: number;
  targetMonthOffset: number;
  lastRunAt?: Date | null;
}

/** 발송 대상 연·월 (한국시간 기준, offset: 0=당월분 / -1=전월분) */
export function targetYearMonth(now: Date, offset: number) {
  const p = kstParts(now);
  const d = new Date(Date.UTC(p.year, p.month - 1 + offset, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

/**
 * 지금 발송 조건을 충족하는지 (순수 판단 — DB 접근 없음).
 *
 * ⚠ `opts.holidays` 는 **반드시 넘긴다**(기본값을 두지 않았다). 안 넘기면 공휴일이
 * 평일로 잡혀 쉬는 날 명세서가 나가고, 그 사실이 조용히 묻힌다.
 */
export function scheduleDue(
  sched: ScheduleLike,
  now: Date,
  opts: { force?: boolean; ignoreClock?: boolean; holidays: string[] }
): { due: boolean; reason: string } {
  const { force = false, ignoreClock = false, holidays } = opts;
  if (force) return { due: true, reason: "강제 실행" };
  if (!sched.enabled) return { due: false, reason: "자동발송 비활성" };

  const k = kstParts(now);
  // 같은 한국 날짜에 이미 실행됨 → 중복 발송 방지
  if (sched.lastRunAt && sameKstDay(sched.lastRunAt, now))
    return { due: false, reason: "오늘 이미 실행됨" };

  if (sched.frequency === "MONTHLY") {
    const plain = effectiveDayOfMonth(k.year, k.month, sched.dayOfMonth);
    const target = payoutDayOfMonth(k.year, k.month, sched.dayOfMonth, holidays);
    if (k.day !== target)
      return {
        due: false,
        // 당겨진 달에는 **왜 그날인지**를 함께 적는다 — 로그만 보고 설정이 틀렸다고 오해한다
        reason:
          target === plain
            ? `날짜 불일치 (매월 ${plain}일)`
            : `날짜 불일치 (매월 ${plain}일 → 쉬는 날이라 이달은 ${target}일)`,
      };
  } else if (sched.frequency === "WEEKLY") {
    if (k.dow !== sched.dayOfWeek) return { due: false, reason: "요일 불일치" };
  }

  if (!ignoreClock) {
    const nowMin = k.hour * 60 + k.minute;
    const schedMin = sched.hour * 60 + sched.minute;
    // 예정 시각 이후면 발송 (당일 내 지각 실행도 허용 — lastRunAt 로 중복 방지)
    if (nowMin < schedMin)
      return {
        due: false,
        reason: `예정 시각 이전 (${String(sched.hour).padStart(2, "0")}:${String(sched.minute).padStart(2, "0")} KST)`,
      };
  }
  return { due: true, reason: "조건 충족" };
}

/**
 * 다음 발송 예정 시각 (UTC Date). 비활성이면 null.
 *
 * **여기도 당겨진 날짜로 답해야 한다** — 화면과 슬랙이 '다음 예정: 8월 7일' 이라고 적어 두고
 * 실제로는 5일에 나가면, 담당자가 6일에 급여를 고치고 있게 된다.
 */
export function computeNextRun(
  sched: ScheduleLike,
  holidays: string[],
  from: Date = new Date()
): Date | null {
  if (!sched.enabled) return null;
  const k = kstParts(from);
  const nowMin = k.hour * 60 + k.minute;
  const schedMin = sched.hour * 60 + sched.minute;

  if (sched.frequency === "WEEKLY") {
    for (let add = 0; add <= 7; add++) {
      const d = new Date(Date.UTC(k.year, k.month - 1, k.day + add));
      if (d.getUTCDay() !== sched.dayOfWeek) continue;
      if (add === 0 && nowMin >= schedMin) continue; // 오늘 시각 지남 → 다음 주
      return kstToUtc(
        d.getUTCFullYear(),
        d.getUTCMonth() + 1,
        d.getUTCDate(),
        sched.hour,
        sched.minute
      );
    }
    return null;
  }

  // MONTHLY — 이번 달 지정일(말일 보정)이 지났으면 다음 달
  for (let addMonth = 0; addMonth <= 12; addMonth++) {
    const base = new Date(Date.UTC(k.year, k.month - 1 + addMonth, 1));
    const y = base.getUTCFullYear();
    const m = base.getUTCMonth() + 1;
    const day = payoutDayOfMonth(y, m, sched.dayOfMonth, holidays);
    if (addMonth === 0) {
      if (day < k.day) continue;
      if (day === k.day && nowMin >= schedMin) continue;
    }
    return kstToUtc(y, m, day, sched.hour, sched.minute);
  }
  return null;
}

/**
 * **그 달분(귀속 연·월) 명세서의 예약 발송이 아직 남았는가** — 순수 판단.
 *
 * 발송 보류를 풀 때 "예약 발송에 포함된다" 와 "이미 지났으니 직접 보내야 한다" 를 갈라 알리는 근거이고,
 * 급여 화면이 '이 달분은 언제 자동으로 나가는가' 를 적는 데도 쓴다.
 *
 *  - `OFF`      자동발송이 꺼져 있다(설정이 없다) — 발송은 직접 한다
 *  - `UPCOMING` 그 달분이 나갈 예약 시각이 앞에 있다(`at`)
 *  - `DUE`      예정 시각이 지났는데 아직 실행 전이다 — 다음 점검(매시 정각) 때 나간다.
 *               크론이 정시보다 늦게 도는 틈에 '지났다' 고 답하면, 직접 보내려는 사이에 예약 발송이 나간다.
 *  - `PASSED`   그 달분의 예약 발송은 지나갔다 — 그 뒤에 푼 보류는 **저절로 나가지 않는다**.
 *               매월 주기면 지나간 발송 시각을 `at` 으로 준다(매주는 여러 번이라 주지 않는다).
 *
 * 그 달분이 나가는 달 = 귀속 월 − `targetMonthOffset`(전월분이면 다음 달).
 */
export type AutoSendState = "OFF" | "UPCOMING" | "DUE" | "PASSED";
export interface AutoSendOutlook {
  state: AutoSendState;
  at: Date | null;
}

export function autoSendOutlook(
  sched: ScheduleLike | null | undefined,
  holidays: string[],
  now: Date,
  year: number,
  month: number
): AutoSendOutlook {
  if (!sched || !sched.enabled) return { state: "OFF", at: null };
  const same = (t: { year: number; month: number }) => t.year === year && t.month === month;
  const offset = sched.targetMonthOffset;

  // ① 지금 실행 조건이 찼고 그 대상이 이 달이면 — 다음 점검 때 나간다
  if (scheduleDue(sched, now, { holidays }).due && same(targetYearMonth(now, offset)))
    return { state: "DUE", at: null };

  // ② 이 달분이 나가는 달의 첫 발송 — 아직 그 달이 안 왔으면 그 달 1일 직전부터 찾는다
  const run = new Date(Date.UTC(year, month - 1 - offset, 1));
  const runY = run.getUTCFullYear();
  const runM = run.getUTCMonth() + 1;
  const runStart = kstToUtc(runY, runM, 1, 0, 0);
  const from = now.getTime() > runStart.getTime() ? now : new Date(runStart.getTime() - 60_000);
  const next = computeNextRun(sched, holidays, from);
  if (next && same(targetYearMonth(next, offset))) return { state: "UPCOMING", at: next };

  // ③ 지나갔다
  const at =
    sched.frequency === "MONTHLY"
      ? kstToUtc(runY, runM, payoutDayOfMonth(runY, runM, sched.dayOfMonth, holidays), sched.hour, sched.minute)
      : null;
  return { state: "PASSED", at };
}

/** 위 판단을 화면·알림에 적는 한 줄 */
export function autoSendOutlookText(o: AutoSendOutlook): string {
  switch (o.state) {
    case "OFF":
      return "자동발송이 꺼져 있습니다 — 명세서는 직접 발송해야 합니다.";
    case "DUE":
      return "이 달분 예약 발송이 곧 실행됩니다(다음 정시 점검 때).";
    case "UPCOMING":
      return `이 달분 예약 발송 예정: ${o.at ? formatKst(o.at) : "-"} (KST)`;
    case "PASSED":
      return o.at
        ? `이 달분 예약 발송일(${formatKst(o.at)})은 지났습니다 — 남은 명세서는 직접 발송해야 합니다.`
        : "이 달분 예약 발송은 지났습니다 — 남은 명세서는 직접 발송해야 합니다.";
  }
}

/** 한국시간 표기 (YYYY-MM-DD HH:mm) */
export function formatKst(d: Date): string {
  const k = kstParts(d);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${k.year}-${p(k.month)}-${p(k.day)} ${p(k.hour)}:${p(k.minute)}`;
}
