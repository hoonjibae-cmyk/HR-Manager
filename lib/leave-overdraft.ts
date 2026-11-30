// 연차 초과 사용(잔여 마이너스) 신청 — 판정과 안내 문구.
//
// 연차는 **발생한 범위 안에서만** 쓸 수 있는 권리다(근로기준법 §60). 잔여가 0 이하인데 더 쓰면
// 앞으로 발생할 연차를 미리 당겨 쓰는 셈이고, 그대로 퇴직하면 초과분은 회사가 준 적 없는
// 유급휴가가 된다. 그래서 초과분을 **퇴직월 급여에서 공제한다는 동의**를 신청 시점에 받는다.
// 임금 공제는 §43(전액불) 때문에 근로자의 **명시적 동의**가 근거여야 하므로, 신청마다 체크를
// 받고 그 시각을 신청서에 새긴다(임금공제 동의서의 연차 초과사용 정산 조항과 같은 내용이다).
//
// ⚠ **무엇을 '초과' 로 볼지는 휴가 날짜가 정한다 — 신청한 날이 아니다.** 휴가 시작일이 다음
// 연차기간(다음 입사기념일 이후)이면 그날에는 새 연차가 이미 발생해 있으므로 미리 당겨 쓰는 것이
// 아니다. 그 전에 퇴사하면 새 연차가 생기지 않지만 그 휴가도 쓸 일이 없다. 그래서 그런 신청은
// **그 기간에 새로 발생할 연차**로 판정하고(`leavePoolFor`), 그 안이면 동의를 받지 않고 알리기만 한다
// (`nextPeriodNoticeText`). 예전엔 날짜와 무관하게 이번 기간 잔여로만 판정해, 기념일 직전에 다음
// 기간 휴가를 낸 사람에게 「초과사용 급여공제 동의」를 받았다(2026-11 — 잔여 0 − 5일 → −5).
//
// **같은 원칙이 1년 미만의 월 개근분에도 걸린다**(2026-11 — v1.68). 12/23 에 1일이 더 발생하는 직원의 12/24
// 휴가는 그날 이미 생겨 있는 연차를 쓰는 것이라 미리 당겨 쓰는 것이 아니다. 그래서 이번 기간 안의 휴가도
// **휴가일까지 발생하는 월 개근분**을 넣어 판정한다(`leavePoolFor` 의 `asOfLeave`). 그 전에는 지금 잔여로만 봐서
// 잔여 0.5일인 직원의 발생일 다음 날 휴가를 초과로 판정했다(방학 공고 경로는 그것을 아예 막았다).

import { annualLeaveDays, currentLeavePeriod, generateGrants } from "./leave";

/** 연차 잔여에서 차감되는 종류 — 대휴(COMP)는 별도 잔여, 병가·경조사는 차감하지 않는다 */
export const OVERDRAFT_TYPES = ["ANNUAL", "HALF", "HALF_AM", "HALF_PM"] as const;

export function affectsAnnualBalance(leaveType: string): boolean {
  return (OVERDRAFT_TYPES as readonly string[]).includes(leaveType);
}

export interface OverdraftCheck {
  /** 이번 신청으로 잔여가 0 밑으로 내려가는가 (이미 마이너스인 경우 포함) */
  overdrawn: boolean;
  /** 지금 잔여 (승인된 사용분만 반영) */
  remaining: number;
  /** 아직 승인되지 않은 연차 신청 일수 — 승인되면 잔여에서 빠진다 */
  pending: number;
  /** 이번 신청 일수 */
  days: number;
  /** 모두 승인되면 남는 잔여 (음수면 초과 사용) */
  after: number;
  /**
   * **다음 연차기간의 연차로 판정한 신청**이면 그 기간과 근거. 없으면 이번 기간(지금 잔여) 기준이다.
   * 이때 remaining·pending·after 는 모두 그 기간의 수치다.
   */
  next?: NextPeriodInfo;
  /**
   * **휴가일 기준으로 판정한 신청**(1년 미만 — 휴가일 전에 발생하는 월 개근분을 넣었다)이면 그 근거.
   * 이때 remaining 은 지금 잔여가 아니라 **그 시점에 쓸 수 있는 일수**다. 없으면 지금 잔여 기준(예전과 같다).
   */
  asOfLeave?: AsOfLeave;
}

/** 휴가일 기준 판정의 근거 — 지금 잔여에 무엇을 더해 봤는가 */
export interface AsOfLeave {
  /** 지금 뒤 ~ 판정 시점까지 새로 발생해 넣은 월 개근 연차(일) */
  accrued: number;
  /** 그 발생일들 (YYYY-MM-DD, 오름차순) */
  dates: string[];
  /**
   * 판정 시점 **뒤** 날짜로 이미 승인된 사용 — 지금 잔여에서는 벌써 빠져 있지만 그때 가서 쓰는 것이라
   * 되돌려 봤다(그 휴가가 쓸 연차는 그 날짜의 판정에서 따로 본다). 없으면 0.
   */
  later: number;
  /**
   * 가장 빠듯한 시점이 **이 휴가일이 아니라 그 뒤에 이미 잡혀 있는 휴가(승인·대기)의 날짜**일 때 그 날짜.
   * 이 휴가 자체는 그날 연차로 덮이지만, 넣고 나면 뒤의 그 휴가가 쓸 연차가 모자라게 된다는 뜻이다.
   * 수치(remaining·dates)는 그 날짜 기준이다. 휴가일이 곧 판정 시점이면 키가 없다.
   */
  at?: string;
}

/** 다음(또는 그 뒤) 연차기간 — 휴가 시작일이 속한 기간과 그 기간에서 쓸 수 있는 연차의 근거 */
export interface NextPeriodInfo {
  /** 그 기간의 첫날(입사기념일 — 새 연차가 발생하는 날) · 마지막 날, YYYY-MM-DD */
  start: string;
  end: string;
  /** 그날 새로 발생하는 연차 일수 */
  grant: number;
  /** 이번 기간이 마이너스로 끝나 넘어갈 것으로 보이는 초과사용 — 새 발생분에서 먼저 빠진다 */
  debt: number;
  /** 그 기간 날짜로 이미 승인된 사용 */
  used: number;
}

/** 이 신청이 어느 연차를 쓰는가 — 판정에 넣을 잔여와 승인 대기 */
export interface LeavePool {
  /** CURRENT = 이번 연차기간(지금 잔여) · NEXT = 휴가 시작일이 속한 뒤 기간(그때 새로 발생하는 연차) */
  scope: "CURRENT" | "NEXT";
  /** 이 풀에서 쓸 수 있는 일수 (승인된 것만 반영) */
  remaining: number;
  /** 이 풀을 겨냥한 승인 대기 일수 */
  pending: number;
  next?: NextPeriodInfo;
  /** 휴가일 기준으로 본 풀이면 그 근거(1년 미만의 월 개근분). 없으면 지금 잔여 그대로다 */
  asOfLeave?: AsOfLeave;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const DAY_MS = 86400000;
const ymdUtc = (d: Date) => d.toISOString().slice(0, 10);

/**
 * **휴가 시작일로 어느 연차기간의 몫인지 가린다.**
 *
 * - 시작일이 이번 기간 안이면 지금 잔여로 본다(예전과 같다). 다만 승인 대기는 **이번 기간 날짜의 것만**
 *   센다 — 다음 기간을 겨냥한 대기 5일이 이번 기간의 하루짜리 신청을 '초과' 로 만들면 안 된다.
 *   · **1년 미만은 휴가일까지 발생하는 월 개근분을 넣어 본다**(`asOfLeave`). 판정은 '그 휴가일과 그 뒤에 잡힌
 *     휴가(승인·대기)의 날짜마다, 그날까지 발생한 연차가 그날까지 쓴 연차를 덮는가' 다 — 휴가일 뒤에 잡힌
 *     휴가가 같은 발생분을 쓰고 있으면 초과이고, 더 나중 발생분으로 덮이면 아니다. 가장 빠듯한 시점의 수치를
 *     풀로 낸다. 발생 예정분이 없으면(1년 이상·마지막 달·미적용) 이 계산을 타지 않아 **예전 수치 그대로**다.
 * - 시작일이 다음 입사기념일 이후면 **그 기간에 새로 발생하는 연차**(`annualLeaveDays`)로 본다:
 *   `발생 예정 − 넘어갈 초과사용 − 그 기간 날짜로 이미 승인된 사용`.
 *   · **넘어갈 초과사용** = 이번 기간이 마이너스로 끝날 때 그 크기. 지금 잔여에 기념일 전까지 더 생길 월
 *     개근분(1년 미만의 `scheduled`)을 더하고 이번 기간 날짜의 승인 대기를 뺀 값이 0 밑이면 그만큼이다.
 *     남는 쪽(+)은 넘어가지 않는다 — 기간 만료로 소멸(또는 수당·이월)하는 몫이다.
 *   · 두 기간 넘게 뒤의 날짜도 그 날짜가 속한 기간으로 보되 넘어갈 초과사용은 셈하지 않는다(그 사이 발생분이 갚는다).
 * - **판정 단위는 시작일이다** — 승인하면 원장에 시작일 날짜로 한 줄이 적히고(lib/leave-service.ts) 엔진이
 *   그 날짜로 기간을 가르므로, 기념일을 걸친 신청은 시작일이 속한 기간의 것으로 통째로 센다.
 * - 연차 미적용 직원은 법정 발생분이 없어 기간 개념이 없다 — 언제나 지금 잔여(관리자 부여분)다.
 *
 * 날짜는 앱의 다른 날짜와 같이 UTC 자정으로 넘긴다(`2026-12-15T00:00:00Z`).
 */
export function leavePoolFor(input: {
  /** 휴가 시작일 */
  start: Date;
  hireDate: Date;
  /** 판정 시점 */
  now: Date;
  eligible: boolean;
  /** 지금 잔여 — 엔진의 `summary.remaining` */
  remaining: number;
  /** 1년 미만: 기념일 전까지 더 발생할 월 개근분 — `summary.period.scheduled` */
  scheduled?: number;
  /** 원장의 연차 사용 줄(날짜·일수). 기간으로 여기서 거르므로 전부 넘겨도 된다 */
  futureUses: { date: Date; days: number }[];
  /** 승인 대기(중간결재 대기 포함) 연차 신청 — 시작일·일수 */
  pendings: { start: Date; days: number }[];
}): LeavePool {
  const cur = currentLeavePeriod(input.hireDate, input.now);
  const curEnd = cur.endExclusive.getTime();
  const sum = (xs: number[]) => r2(xs.reduce((a, n) => a + Math.abs(n), 0));
  const pendingCurrent = sum(input.pendings.filter((p) => p.start.getTime() < curEnd).map((p) => p.days));

  if (!input.eligible || input.start.getTime() < curEnd) {
    // 미적용 직원은 기간이 없으니 대기도 전부 센다(부여분 하나를 두고 다투는 신청들이다)
    const pending = input.eligible ? pendingCurrent : sum(input.pendings.map((p) => p.days));
    const flat: LeavePool = { scope: "CURRENT", remaining: r2(input.remaining), pending };

    // 1년 미만 — 지금 뒤에 발생할 월 개근분(엔진과 같은 날짜: 입사일 + m개월). 없으면 예전 그대로다
    const nowT = input.now.getTime();
    const accruals =
      input.eligible && cur.serviceYear === 1
        ? generateGrants(input.hireDate, new Date(curEnd - DAY_MS))
            .filter((l) => l.source === "MONTHLY" && l.grantDate.getTime() > nowT)
            .map((l) => l.grantDate.getTime())
        : [];
    if (!accruals.length) return flat;

    // 지난 날짜의 신청은 지금 기준으로 본다 — 그때까지의 발생분은 벌써 잔여에 들어 있다
    const startT = Math.max(input.start.getTime(), nowT);
    // 지금 뒤 날짜로 이미 승인된 사용 — 엔진이 지금 잔여에서 벌써 뺐다
    const uses = input.futureUses
      .map((u) => ({ t: u.date.getTime(), days: Math.abs(u.days) }))
      .filter((u) => u.t > nowT && u.t < curEnd);
    const pend = input.pendings.map((p) => ({ t: p.start.getTime(), days: Math.abs(p.days) })).filter((p) => p.t < curEnd);
    const times = [
      ...new Set([startT, ...uses.filter((u) => u.t > startT).map((u) => u.t), ...pend.filter((p) => p.t > startT).map((p) => p.t)]),
    ].sort((a, b) => a - b);
    const add = (xs: { days: number }[]) => xs.reduce((a, x) => a + x.days, 0);
    let best: { v: number; t: number; remaining: number; pending: number; acc: number[]; later: number } | null = null;
    for (const t of times) {
      const acc = accruals.filter((a) => a <= t);
      const later = add(uses.filter((u) => u.t > t)); // 이 시점 뒤에 쓰는 것 — 아직 쓰지 않았다
      const remaining = input.remaining + acc.length + later;
      const pendingAt = add(pend.filter((p) => p.t <= t));
      const v = r2(remaining - pendingAt);
      // 같으면 **앞 시점**(휴가일 쪽)을 고른다 — 그래야 넣은 발생분이 모두 '휴가일 전' 의 것이라 문구가 사실과 맞는다.
      // 뒤 시점은 그보다 더 빠듯할 때만 고른다(그때는 `at` 으로 어느 날짜 기준인지 밝힌다)
      if (!best || v < best.v) best = { v, t, remaining, pending: pendingAt, acc, later };
    }
    const b = best!;
    // 더해 본 것이 없으면(발생 전 날짜이고 나중 승인분도 없다) 예전 모양 그대로 돌려준다
    if (!b.acc.length && !b.later && b.t === startT) return { scope: "CURRENT", remaining: r2(b.remaining), pending: r2(b.pending) };
    return {
      scope: "CURRENT",
      remaining: r2(b.remaining),
      pending: r2(b.pending),
      asOfLeave: {
        accrued: b.acc.length,
        dates: b.acc.map((t) => ymdUtc(new Date(t))),
        later: r2(b.later),
        ...(b.t > startT ? { at: ymdUtc(new Date(b.t)) } : {}),
      },
    };
  }

  const tp = currentLeavePeriod(input.hireDate, input.start); // 휴가 시작일이 속한 기간
  const from = tp.start.getTime();
  const to = tp.endExclusive.getTime();
  const within = (t: number) => t >= from && t < to;
  const grant = annualLeaveDays(tp.serviceYear - 1);
  // 바로 다음 기간일 때만 넘어갈 초과사용을 셈한다
  const projected = r2(input.remaining + Math.max(0, input.scheduled ?? 0) - pendingCurrent);
  const debt = from === curEnd ? r2(Math.max(0, -projected)) : 0;
  const used = sum(input.futureUses.filter((u) => within(u.date.getTime())).map((u) => u.days));
  const pending = sum(input.pendings.filter((p) => within(p.start.getTime())).map((p) => p.days));
  return {
    scope: "NEXT",
    remaining: r2(grant - debt - used),
    pending,
    next: { start: ymdUtc(tp.start), end: ymdUtc(new Date(to - DAY_MS)), grant, debt, used },
  };
}

/** 풀(`leavePoolFor`)에 비춰 이번 신청을 판정한다 — 다음 기간이면 그 근거를 판정값에 싣는다 */
export function checkAgainstPool(input: { leaveType: string; days: number; pool: LeavePool }): OverdraftCheck {
  const c = checkOverdraft({
    leaveType: input.leaveType,
    remaining: input.pool.remaining,
    pending: input.pool.pending,
    days: input.days,
  });
  return {
    ...c,
    ...(input.pool.next ? { next: input.pool.next } : {}),
    ...(input.pool.asOfLeave ? { asOfLeave: input.pool.asOfLeave } : {}),
  };
}

/**
 * 이번 신청이 잔여를 넘는지 판정한다.
 *
 * **승인 대기 중인 신청도 함께 뺀다** — 잔여 1일인 사람이 1일짜리를 두 번 연달아 내면 각각은
 * 잔여 안이지만 둘 다 승인되면 −1일이 된다. 승인 전 잔여만 보면 두 번째 신청에서 동의를
 * 받을 기회가 사라진다.
 */
export function checkOverdraft(input: {
  leaveType: string;
  remaining: number;
  pending: number;
  days: number;
}): OverdraftCheck {
  const remaining = r2(input.remaining);
  const pending = r2(Math.max(0, input.pending));
  const days = r2(input.days);
  const after = r2(remaining - pending - days);
  return {
    overdrawn: affectsAnnualBalance(input.leaveType) && days > 0 && after < 0,
    remaining,
    pending,
    days,
    after,
  };
}

/**
 * 양식을 열 때부터 동의란을 보여 줄지 — 쓸 수 있는 연차가 이미 없으면(0 이하) 어떤 연차
 * 신청이든 초과가 되므로 처음부터 띄운다. 잔여가 남아 있으면 제출 때 판정해 필요할 때만 띄운다.
 */
export function showConsentUpfront(remaining: number, pending: number): boolean {
  return r2(remaining - Math.max(0, pending)) <= 0;
}

const d = (n: number) => `${n}일`;

type NoticeFigures = Pick<OverdraftCheck, "remaining" | "pending" | "days" | "after"> & {
  next?: NextPeriodInfo;
  asOfLeave?: AsOfLeave;
};

/** 「 (2026-12-23 발생 예정 1일 포함)」 — 휴가일 기준 수치에 무엇을 넣었는지. 넣은 것이 없으면 빈 문자열 */
export function asOfLeaveBasisText(a: AsOfLeave): string {
  const parts = [
    a.accrued > 0 ? `${a.dates.join("·")} 발생 예정 ${d(a.accrued)} 포함` : "",
    a.later > 0 ? `그 뒤 날짜로 이미 승인된 ${d(a.later)}은 아직 쓰지 않은 것이라 빼지 않음` : "",
  ].filter(Boolean);
  return parts.length ? ` (${parts.join(" · ")})` : "";
}

/**
 * 어느 날짜 기준의 수치인가 — 보통은 「휴가일 기준」. 가장 빠듯한 시점이 그 뒤에 이미 잡혀 있는 휴가의
 * 날짜면 그 날짜를 밝힌다(이 신청을 넣으면 그날 쓸 연차가 모자라게 된다).
 */
export function asOfLeaveBasisLabel(a: Pick<AsOfLeave, "at">): string {
  return a.at ? `이미 잡혀 있는 ${a.at} 휴가 기준` : "휴가일 기준";
}

/**
 * 초과 신청 안내의 **본문**(수치 줄 아래) — 원칙과 두 가지 처리. 휴가신청서와 방학 공고의 연차 신청서가
 * 같은 말을 쓴다(동의하는 내용이 경로마다 다르면 안 된다).
 */
export const OVERDRAFT_TERMS =
  `근로기준법상 연차휴가는 이미 발생한 일수 안에서 사용하는 것이 원칙이라, 잔여가 마이너스(−)가 되는 ` +
  `연차는 그대로는 사용할 수 없습니다. 다만 아래 내용에 동의하시면 *앞으로 발생할 연차를 미리 당겨 쓰는 것*으로 처리해 신청할 수 있습니다.\n` +
  `• 이후 발생하는 연차로 초과분이 먼저 채워집니다.\n` +
  `• 퇴직 시점까지 다 채워지지 않은 초과분은 *초과 일수 × 1일 통상임금*으로 계산해 *퇴직월 급여에서 공제*합니다.`;

/** 「발생 예정 15일 − 이번 기간 초과사용 2일 − 이미 승인된 3일」 — 뺄 것이 없으면 「발생 예정 15일」 만 */
function nextBasisText(n: NextPeriodInfo): string {
  return (
    `발생 예정 ${d(n.grant)}` +
    (n.debt > 0 ? ` − 이번 기간 초과사용 ${d(n.debt)}` : "") +
    (n.used > 0 ? ` − 이미 승인된 ${d(n.used)}` : "")
  );
}

/**
 * 모달·포털에 띄울 안내 (mrkdwn — `*굵게*`).
 * - `c.next` 가 있으면 **다음 연차기간 기준의 초과**다 — 그 기간에 새로 발생할 연차까지 넘는 신청이라 수치를 그 기간으로 적는다.
 * - `nextPeriodFrom`(양식을 열 때) — 그 날짜 이후의 휴가는 새로 발생하는 연차에서 빠져 동의가 필요 없다고 알린다.
 *   양식을 열 때는 날짜를 모르므로 이번 기간 잔여만으로 띄우는데, 그대로 두면 다음 기간 휴가를 내려는
 *   사람도 동의란을 체크해야 하는 줄 안다.
 */
export function overdraftNoticeText(
  c: NoticeFigures,
  opts?: { upfront?: boolean; nextPeriodFrom?: string | null; nextAccrualFrom?: string | null }
): string {
  const figures = c.next
    ? `다음 연차기간(${c.next.start} ~ ${c.next.end}) 사용 가능 *${d(c.remaining)}*` +
      (c.next.debt > 0 || c.next.used > 0 ? ` (${nextBasisText(c.next)})` : "") +
      `${c.pending > 0 ? ` − 승인 대기 ${d(c.pending)}` : ""} − 이번 신청 ${d(c.days)} → *신청 후 ${d(c.after)}*`
    : c.asOfLeave
      ? // 휴가일 기준 — 지금 잔여가 아니라 그 시점에 쓸 수 있는 일수다(휴가일 전에 발생하는 연차를 넣었다)
        `${asOfLeaveBasisLabel(c.asOfLeave)} 사용 가능 *${d(c.remaining)}*${asOfLeaveBasisText(c.asOfLeave)}` +
        `${c.pending > 0 ? ` − 승인 대기 ${d(c.pending)}` : ""} − 이번 신청 ${d(c.days)} → *신청 후 ${d(c.after)}*`
      : opts?.upfront
        ? `현재 잔여 연차 *${d(c.remaining)}*${c.pending > 0 ? ` (승인 대기 ${d(c.pending)} 반영 시 *${d(r2(c.remaining - c.pending))}*)` : ""}`
        : `현재 잔여 *${d(c.remaining)}*${c.pending > 0 ? ` − 승인 대기 ${d(c.pending)}` : ""} − 이번 신청 ${d(c.days)} → *신청 후 ${d(c.after)}*`;
  return (
    `⚠️ *사용할 수 있는 연차를 초과한 신청입니다*\n${figures}\n\n` +
    OVERDRAFT_TERMS +
    // 양식을 열 때는 날짜를 모른다 — 다음 발생일 뒤의 휴가는 그 연차를 넣어 판정한다는 것을 미리 알린다(1년 미만)
    (opts?.upfront && opts.nextAccrualFrom && !c.next
      ? `\n\nℹ️ *${opts.nextAccrualFrom}* 에 연차가 새로 발생합니다 — 그 날짜 이후의 휴가는 그날까지 발생하는 연차를 넣어 ` +
        `판정하므로, 그 안이면 초과 사용이 아니고 아래 동의 없이 그대로 제출하면 됩니다.`
      : "") +
    (opts?.upfront && opts.nextPeriodFrom && !c.next
      ? `\n\nℹ️ *${opts.nextPeriodFrom} 이후 날짜*의 휴가는 그날 새로 발생하는 연차에서 차감되므로 초과 사용이 아닙니다 — ` +
        `그런 신청은 아래 동의 없이 그대로 제출하면 됩니다.`
      : "")
  );
}

/**
 * **다음 연차기간의 연차를 미리 신청한 건** — 초과 사용이 아니라 동의를 받지 않는다. 알리기만 한다.
 * 해당하지 않으면(이번 기간의 신청이거나 그 기간 발생분까지 넘는 신청) null.
 */
export function nextPeriodNoticeText(c: NoticeFigures & { overdrawn?: boolean }): string | null {
  if (!c.next || c.overdrawn || c.after < 0) return null;
  const n = c.next;
  return (
    `ℹ️ *다음 연차기간의 연차를 미리 신청한 건입니다*\n` +
    `휴가 시작일이 다음 연차기간(${n.start} ~ ${n.end})에 들어, 그날 새로 발생하는 연차 ${d(n.grant)}에서 차감됩니다 — ` +
    `이번 기간 잔여와 무관하고 초과 사용이 아닙니다.\n` +
    `• ${nextBasisText(n)}${c.pending > 0 ? ` − 승인 대기 ${d(c.pending)}` : ""} − 이번 신청 ${d(c.days)} → 승인 시 그 기간 잔여 *${d(c.after)}*`
  );
}

/**
 * 승인 카드·결재 DM·접수 안내에 붙는 한 줄 — 현재 잔여만 보고 '잔여도 없는데?' 하지 않게.
 *
 * `existing` 은 **이미 접수된 신청을 나중에 다시 비출 때**(중간결재 뒤 카드·승인 직전) 켠다. 접수 때는 그 기간
 * 발생분 안이었는데 그 뒤 관리자 직접 반영 등으로 넘게 된 경우에도 줄을 지우지 않고 사실대로 적는다 —
 * 지우면 승인자가 다음 기간의 신청이라는 것조차 모른다. 접수 때(`existing` 없음)는 넘으면 동의 절차라 null.
 */
export function nextPeriodLine(
  c: NoticeFigures & { overdrawn?: boolean },
  opts: { existing?: boolean } = {}
): string | null {
  if (!c.next) return null;
  if (c.after < 0)
    return opts.existing
      ? `ℹ️ *다음 연차기간 연차* — ${c.next.start} 에 새로 발생하는 ${d(c.next.grant)}에서 차감 · ` +
          `승인 시 그 기간 잔여 ${d(c.after)} — 그 기간 발생분을 넘으니 확인이 필요합니다`
      : null;
  return (
    `ℹ️ *다음 연차기간 연차* — ${c.next.start} 에 새로 발생하는 ${d(c.next.grant)}에서 차감 · ` +
    `승인 시 그 기간 잔여 ${d(c.after)} (현재 잔여와 무관 · 초과 사용 아님)`
  );
}

/**
 * **휴가일 전에 발생하는 연차를 넣어 판정한 신청** — 승인 카드·결재 DM 에 붙는 한 줄.
 * 카드의 「현재 잔여연차」는 지금 값이라, 이 줄이 없으면 잔여 0.5일에 1일짜리가 초과 표시도 없이 올라온 것처럼 보인다.
 * 신청자에게 띄우는 경고가 아니다(초과가 아니면 신청자에게는 아무것도 띄우지 않는다).
 * - 발생 예정분이 들지 않았으면 null(알릴 것이 없다). 다음 기간의 신청은 `nextPeriodLine` 이 맡는다.
 * - 그래도 넘는 신청: 접수 때는 동의 절차라 null, 이미 접수된 것을 다시 비출 때(`existing`)는 사실대로 적는다.
 */
export function asOfLeaveLine(c: NoticeFigures & { overdrawn?: boolean }, opts: { existing?: boolean } = {}): string | null {
  const a = c.asOfLeave;
  if (!a || c.next || a.accrued <= 0) return null;
  const head =
    `ℹ️ *휴가일 전에 발생하는 연차 반영* — ${a.dates.join("·")} 발생 예정 ${d(a.accrued)} 포함 · ` +
    `승인 시 ${asOfLeaveBasisLabel(a)} 잔여 ${d(c.after)}`;
  if (c.after < 0) return opts.existing ? `${head} — 발생 예정분을 넣어도 넘으니 확인이 필요합니다` : null;
  return `${head} (초과 사용 아님)`;
}

/**
 * 승인 결과 카드·기록 채널·승인 알림에 붙는 짧은 말 — 「반영 후 잔여」가 그대로인 까닭.
 * 승인은 이미 접수된 신청에 하는 일이라 그 기간 잔여가 마이너스여도 그대로 적는다(숨기지 않는다).
 */
export function nextPeriodShortNote(c: NoticeFigures): string | null {
  if (!c.next) return null;
  return `다음 연차기간(${c.next.start}~) 발생분에서 차감 · 그 기간 잔여 ${d(c.after)} 예정`;
}

/**
 * 그 전 기준(날짜와 무관하게 이번 기간 잔여로 판정)으로 받아 둔 동의 기록에 다는 알림.
 * 신청 시점에 이미 **다음 연차기간 날짜**였고 그 기간에 발생할 연차 안이었다면, 지금 기준으로는 동의가
 * 필요 없던 신청이다. 기록은 그때 보인 문구 그대로 남기되(고치지 않는다) 읽는 사람이 오해하지 않게 적는다.
 * 해당하지 않으면 null — 새 기준으로 받은 기록(`figures.next` 가 있다)은 진짜 초과라 달지 않는다.
 */
export function legacyNextPeriodNote(a: {
  hireDate: Date;
  consentAt: Date;
  start: Date;
  days: number;
  eligible: boolean;
  /** 기록에 다음 기간 근거가 있는가 — 있으면 새 기준으로 받은 동의다 */
  hasNextFigures: boolean;
}): string | null {
  if (!a.eligible || a.hasNextFigures) return null;
  const pool = leavePoolFor({
    start: a.start,
    hireDate: a.hireDate,
    now: a.consentAt,
    eligible: true,
    remaining: 0,
    futureUses: [],
    pendings: [],
  });
  if (!pool.next || a.days > pool.next.grant) return null;
  return (
    `신청 시점 기준 다음 연차기간(${pool.next.start} ~ ${pool.next.end})의 휴가입니다 — 그날 새로 발생하는 연차 ` +
    `${d(pool.next.grant)}에서 차감되므로 초과 사용이 아닙니다. 지금은 이런 신청에 동의를 받지 않으며, ` +
    `이 기록은 그 전 기준(신청일의 잔여로 판정)으로 받은 것입니다.`
  );
}

/** 동의 체크박스 문구 (plain_text — 슬랙 체크박스 라벨은 150자 이내) */
export const OVERDRAFT_CONSENT_LABEL =
  "위 내용을 확인했으며, 퇴직 시 남은 연차 초과분을 퇴직월 급여에서 공제하는 데 동의합니다.";

/** 동의 없이 제출했을 때 모달 오류칸 한 줄 */
export const OVERDRAFT_CONSENT_REQUIRED =
  "잔여 연차를 초과하는 신청입니다. 안내를 확인하고 동의란에 체크해야 제출할 수 있습니다.";

/** 승인 카드·결재 DM 에 붙는 한 줄 — 승인자가 초과 신청임을 모르고 누르지 않게 */
export function overdraftApprovalLine(after: number, next?: Pick<NextPeriodInfo, "start"> | null): string {
  // 다음 연차기간 기준의 초과면 어느 기간의 잔여인지 적는다 — 그냥 '잔여' 라 적으면 현재 잔여로 읽힌다
  return next
    ? `⚠️ *잔여 초과 신청* — 다음 연차기간(${next.start}~) 기준, 승인 시 그 기간 잔여 ${d(after)} · 신청자가 퇴직 시 초과분 급여 공제에 동의함`
    : `⚠️ *잔여 초과 신청* — 승인 시 잔여 ${d(after)} · 신청자가 퇴직 시 초과분 급여 공제에 동의함`;
}

/* ============================== 동의 기록 ============================== */
//
// 동의는 **나중에 다툼이 생겼을 때 꺼내 보일 수 있어야** 뜻이 있다. 체크 시각만 남기면
// '무엇에 동의했는가' 를 증명할 수 없다 — 그래서 신청 순간 화면에 보인 안내문·동의 문구와
// 그때의 잔여·승인 대기·신청 일수, 어느 경로(본인 슬랙 계정·포털)로 냈는지를 **원문 그대로**
// 신청서에 새기고(`LeaveRequest.overdraftConsent`), 무결성 점검용 지문을 함께 둔다.
// 문구가 나중에 바뀌어도 옛 신청의 기록은 그때 문구로 남는다(다시 만들지 않는다).

export type ConsentChannel = "SLACK_MODAL" | "PORTAL" | "SLACK_VACATION";

export const CONSENT_CHANNEL_LABEL: Record<ConsentChannel, string> = {
  SLACK_MODAL: "슬랙 휴가신청서 (본인 슬랙 계정)",
  PORTAL: "직원 포털 (본인 로그인)",
  SLACK_VACATION: "슬랙 방학 근무·연차 공고의 연차 신청서 (본인 슬랙 계정 · 성명 직접 입력)",
};

export interface OverdraftConsentRecord {
  v: 1;
  /** 동의(=신청 접수) 시각, ISO */
  agreedAt: string;
  channel: ConsentChannel;
  /** 요청 서명으로 확인된 슬랙 사용자 ID */
  account: string | null;
  employee: { id: number; name: string; department: string | null };
  leave: { type: string; typeLabel: string; start: string; end: string; days: number };
  /**
   * 신청 시점 수치 — 잔여(승인분만) · 승인 대기 · 이번 신청 · 모두 승인 시 잔여.
   * `next` 가 있으면 **다음 연차기간 기준**으로 판정한 초과다(그 기간에 발생할 연차까지 넘는 신청).
   * `asOfLeave` 가 있으면 **휴가일 기준**이다(휴가일 전에 발생하는 월 개근분을 넣고도 넘는 신청) — 그때 remaining 은
   * 지금 잔여가 아니라 그 시점에 쓸 수 있는 일수다.
   */
  figures: { remaining: number; pending: number; days: number; after: number; next?: NextPeriodInfo; asOfLeave?: AsOfLeave };
  /** 신청자에게 보인 안내문 (서식 기호를 뺀 평문) */
  notice: string;
  /** 신청자가 체크한 동의 문구 */
  label: string;
}

const ymdOf = (d: Date) => d.toISOString().slice(0, 10);

export function buildConsentRecord(input: {
  check: Pick<OverdraftCheck, "remaining" | "pending" | "days" | "after" | "next" | "asOfLeave">;
  channel: ConsentChannel;
  account: string | null;
  employee: { id: number; name: string; department: string | null };
  leave: { type: string; typeLabel: string; start: Date; end: Date; days: number };
  at: Date;
  /**
   * 신청자에게 실제로 보인 안내문(mrkdwn) — 방학 공고의 연차 신청서처럼 **여러 날짜를 한 화면에서** 동의받는
   * 경로는 그 화면의 문구를 그대로 넘긴다. 없으면 휴가신청서의 안내문을 수치로 다시 만든다(예전과 같다).
   */
  notice?: string;
}): OverdraftConsentRecord {
  const { remaining, pending, days, after, next, asOfLeave } = input.check;
  return {
    v: 1,
    agreedAt: input.at.toISOString(),
    channel: input.channel,
    account: input.account,
    employee: { id: input.employee.id, name: input.employee.name, department: input.employee.department ?? null },
    leave: { type: input.leave.type, typeLabel: input.leave.typeLabel, start: ymdOf(input.leave.start), end: ymdOf(input.leave.end), days: input.leave.days },
    // 이번 기간 기준의 기록은 예전과 같은 모양이다(next·asOfLeave 키가 없다) — 지문·문서가 달라지지 않는다
    figures: { remaining, pending, days, after, ...(next ? { next } : {}), ...(asOfLeave ? { asOfLeave } : {}) },
    notice: (input.notice ?? overdraftNoticeText({ remaining, pending, days, after, next, asOfLeave })).replaceAll("*", ""),
    label: OVERDRAFT_CONSENT_LABEL,
  };
}

export function parseConsentRecord(json: string | null | undefined): OverdraftConsentRecord | null {
  if (!json) return null;
  try {
    const r = JSON.parse(json);
    return r && r.v === 1 && typeof r.agreedAt === "string" && typeof r.label === "string" ? r : null;
  } catch {
    return null;
  }
}

/** 원문 저장 전 신청의 경로 — LeaveRequest.source 를 사람이 읽는 말로 */
export function legacySourceLabel(source: string | null | undefined): string {
  return source === "PORTAL" ? "직원 포털" : source === "SLACK" || !source ? "슬랙" : source;
}

/** 동의 기록을 저장하기 전(v1.43.1 이하)에 접수된 신청 — 시각과 신청 후 잔여만 있다 */
export const LEGACY_CONSENT_NOTE =
  "이 신청은 동의 원문을 저장하기 전에 접수되어 동의 시각과 '승인 시 잔여'만 기록되어 있습니다. " +
  "당시 신청 화면의 동의 문구는 현재와 같습니다(도입 v1.42.0 이후 변경 없음).";

/** 2026-09-28T05:07:09Z → 2026-09-28 14:07:09 (KST) */
export function kstStamp(iso: string | Date): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)} (KST)`;
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * 동의 기록 문서(PDF 본문). 저장된 기록을 그대로 옮길 뿐 새로 판정하지 않는다.
 * 기록이 없는 옛 신청은 남은 것(시각·신청 후 잔여)만 적고 그 사실을 밝힌다.
 */
export function consentRecordHtml(args: {
  companyName: string;
  requestId: number;
  status: string;
  record: OverdraftConsentRecord | null;
  hash: string | null;
  legacy?: { agreedAt: Date; after: number | null; employeeName: string; department: string | null; typeLabel: string; start: Date; end: Date; days: number; source: string | null };
  printedAt: Date;
}): string {
  const r = args.record;
  const L = args.legacy;
  const name = r?.employee.name ?? L?.employeeName ?? "";
  const dept = r?.employee.department ?? L?.department ?? null;
  const leave = r
    ? `${r.leave.typeLabel} · ${r.leave.start}${r.leave.end !== r.leave.start ? ` ~ ${r.leave.end}` : ""} (${r.leave.days}일)`
    : L
      ? `${L.typeLabel} · ${ymdOf(L.start)}${L.end.getTime() !== L.start.getTime() ? ` ~ ${ymdOf(L.end)}` : ""} (${L.days}일)`
      : "-";
  const row = (k: string, v: string) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`;
  const nx = r?.figures.next;
  const figures = r
    ? (nx
        ? row("판정 기준", `다음 연차기간 ${esc(nx.start)} ~ ${esc(nx.end)} — ${esc(nextBasisText(nx))}`) +
          row("그 기간 사용 가능", `${r.figures.remaining}일 (승인된 사용분만 반영)`)
        : r.figures.asOfLeave
          ? row(
              "판정 기준",
              r.figures.asOfLeave.at
                ? `${esc(asOfLeaveBasisLabel(r.figures.asOfLeave))} — 이 신청을 넣으면 그날 쓸 연차가 모자라게 된다(그날까지 발생하는 연차를 넣어 판정)`
                : `휴가일 기준 — 휴가일까지 발생하는 연차를 넣어 판정`
            ) +
            row(`${esc(asOfLeaveBasisLabel(r.figures.asOfLeave))} 사용 가능`, `${r.figures.remaining}일${esc(asOfLeaveBasisText(r.figures.asOfLeave))}`)
          : row("신청 시점 잔여", `${r.figures.remaining}일 (승인된 사용분만 반영)`)) +
      row("승인 대기 중인 연차", `${r.figures.pending}일`) +
      row("이번 신청", `${r.figures.days}일`) +
      row("모두 승인 시 잔여", `<b>${r.figures.after}일</b>`)
    : row("승인 시 잔여", L?.after != null ? `<b>${L.after}일</b>` : "기록 없음");
  return `<div class="doc">
  <h1 class="doc-title">연차 초과사용 급여공제 동의 기록</h1>
  <p class="small muted" style="text-align:right">신청번호 ${args.requestId} · 출력 ${esc(kstStamp(args.printedAt))}</p>
  <table class="kv"><tbody>
    ${row("사업장", esc(args.companyName))}
    ${row("성명 · 소속", `${esc(name)} · ${esc(dept ?? "-")}`)}
    ${row("신청 휴가", esc(leave))}
    ${row("현재 처리 상태", esc(args.status))}
  </tbody></table>

  <h3>동의 당시 수치</h3>
  <table class="kv"><tbody>${figures}</tbody></table>

  <h3>신청자에게 보인 안내문</h3>
  ${
    r
      ? r.notice
          .split("\n")
          .filter((t) => t.trim())
          .map((t) => `<p class="small">${esc(t)}</p>`)
          .join("")
      : `<p class="small muted">${esc(LEGACY_CONSENT_NOTE)}</p>`
  }

  <h3>동의 문구 (신청자가 직접 체크)</h3>
  <p><b>☑ ${esc(r?.label ?? OVERDRAFT_CONSENT_LABEL)}</b></p>

  <h3>동의 확인</h3>
  <table class="kv"><tbody>
    ${row("동의 시각", esc(kstStamp(r?.agreedAt ?? L!.agreedAt)))}
    ${row("신청 경로", esc(r ? CONSENT_CHANNEL_LABEL[r.channel] ?? r.channel : legacySourceLabel(L?.source)))}
    ${r?.account ? row("신청 계정", `슬랙 사용자 ${esc(r.account)}`) : ""}
    ${args.hash ? row("무결성 점검값", `<span style="font-size:8pt;word-break:break-all">SHA-256 ${esc(args.hash)}</span>`) : ""}
  </tbody></table>
  <p class="small muted">이 문서는 신청 시점에 저장한 기록을 그대로 옮긴 것입니다. 무결성 점검값은 기록이 저장 뒤 바뀌지 않았는지 대조하는 용도이며 법적 효력을 보증하지 않습니다.
  공제의 근거는 이 동의와 임금공제 동의서의 연차 초과사용 정산 조항이며, 실제 공제액은 퇴직 시점의 초과 일수 × 1일 통상임금으로 산정합니다.</p>
</div>`;
}
