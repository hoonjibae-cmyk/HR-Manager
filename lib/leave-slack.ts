// 슬랙 휴가 신청 공통 처리 (모달 제출 · 슬래시 명령이 함께 사용)
import { prisma } from "./db";
import {
  countLeaveDays,
  summarizeLeave,
  summarizeComp,
  isLeaveEligible,
  priorOverdraftPart,
  type LeaveTxn,
  type LeaveSummary,
  type CompSummary,
} from "./leave";
import { computeWeeklyHours } from "./payroll";
import { postMessage, approvalBlocks, preApprovalBlocks } from "./slack";
import { ymd } from "./format";
import { LEAVE_TYPE_LABEL, isHalfDayLeave, parseSchedule, isContractorContract } from "./constants";
import { preApproverFor } from "./leave-approval";
import { withHalfTimeNote } from "./half-day-time";
import { withEmployeeLeaveLock } from "./leave-lock";
import { recordHash } from "./vacation-hash";
import { logActivity } from "./activity";
import {
  affectsAnnualBalance,
  buildConsentRecord,
  checkAgainstPool,
  checkOverdraft,
  leavePoolFor,
  nextPeriodLine,
  asOfLeaveLine,
  parseConsentRecord,
  OVERDRAFT_CONSENT_REQUIRED,
  type ConsentChannel,
  type LeavePool,
  type NextPeriodInfo,
  OVERDRAFT_TYPES,
  showConsentUpfront,
  type OverdraftCheck,
} from "./leave-overdraft";

/** 연차 미적용 판정 근거 — 안내 문구에 사유를 정확히 쓰기 위해 함께 들고 다닌다 */
export interface LeaveEligibility {
  eligible: boolean;
  weeklyHours: number;
  /** 계약에서 미적용으로 못박은 경우 (근로시간 자동 판정과 구분) */
  forcedOff: boolean;
}

export async function leaveBalanceOf(emp: {
  id: number;
  hireDate: Date;
  schedule?: string | null;
  leaveEligible?: boolean | null;
}) {
  const txns = await prisma.leaveTransaction.findMany({ where: { employeeId: emp.id } });
  const mapped = txns.map((t) => ({
    date: t.date,
    days: t.days,
    type: t.type as any,
    category: (t as any).category ?? "STATUTORY",
  })) as LeaveTxn[];

  // 화면과 같은 규칙으로 판정한다 — 여기서 빠뜨리면 슬랙만 연차가 있는 것처럼 보인다
  const { weeklyContractual } = computeWeeklyHours(parseSchedule(emp.schedule ?? "[]"));
  const eligibility: LeaveEligibility = {
    eligible: isLeaveEligible(weeklyContractual, emp.leaveEligible),
    weeklyHours: weeklyContractual,
    forcedOff: emp.leaveEligible === false,
  };

  return {
    summary: summarizeLeave(emp.hireDate, new Date(), mapped, { eligible: eligibility.eligible }),
    comp: summarizeComp(mapped),
    eligibility,
    /** 사용 내역 표시용 원본 — leaveBalanceText 에 그대로 넘긴다 */
    txns: mapped,
  };
}

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

/**
 * 2026-07-29 → "2026.07.29 (수)".
 * 연차기간은 입사일 기준이라 두 해에 걸치는 게 보통(2025.11 ~ 2026.11)이라
 * 월/일만 쓰면 어느 해인지 알 수 없다. 앱의 다른 날짜 표기와도 같은 형식.
 */
function dayLine(d: Date): string {
  return `${ymd(d)} (${WEEK[d.getUTCDay()]})`;
}

/** 슬랙 사용 내역에 한 번에 보여줄 최대 줄 수 — 넘치면 오래된 쪽을 접는다 */
const MAX_USE_LINES = 12;

/**
 * 이번 연차기간에 쓴 내역을 날짜순으로 늘어놓는다.
 * 잔여 일수만 보면 "내가 언제 썼더라" 를 알 수 없어 직원 문의가 관리자에게 몰린다.
 * 줄 수가 넘치면 **최근 것을 남기고 오래된 쪽을 접는다** — 궁금한 건 방금 쓴 연차다.
 */
export function leaveUseLines(txns: LeaveTxn[], from: Date, to: Date): string[] {
  // 부호는 보지 않는다 — 집계(usedInPeriod)와 같은 기준으로 절댓값을 쓴다
  const uses = txns
    .filter((t) => t.type === "USE" || t.type === "PAYOUT")
    .filter((t) => t.date >= from && t.date <= to)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  const shown = uses.slice(-MAX_USE_LINES);
  const hidden = uses.length - shown.length;
  const lines = shown.map(
    (t) =>
      `• ${dayLine(t.date)} ${
        (t.category ?? "STATUTORY") === "COMP" ? "대휴" : "연차"
      } ${Math.abs(t.days)}일`
  );
  if (hidden > 0) lines.unshift(`• …이전 ${hidden}건 생략`);
  return lines;
}

/**
 * 위탁(완전비율제) 계약자 안내 — 슬래시 명령·채널 버튼·홈탭·신청 제출 네 곳이 같은 문구를 쓴다.
 * 초단시간 미적용과는 사유가 다르다: 그쪽은 근로자인데 연차만 안 생기는 것이고,
 * 이쪽은 애초에 근로기준법이 적용되지 않는 계약이다.
 */
export const RATIO_LEAVE_NOTICE =
  "📌 위탁계약(프리랜서·완전비율제)은 근로기준법상 연차휴가 적용 대상이 아닙니다.\n일정 조정은 관리자에게 문의해 주세요.";

/** 모달 오류칸처럼 한 줄로 보여야 하는 자리용 */
export const RATIO_LEAVE_NOTICE_INLINE =
  "위탁계약(프리랜서·완전비율제)은 근로기준법상 연차휴가 적용 대상이 아닙니다. 일정 조정은 관리자에게 문의해 주세요.";

/** 미적용 사유 한 줄 */
export function ineligibleReason(e: LeaveEligibility): string {
  return e.forcedOff
    ? "계약상 연차휴가가 적용되지 않는 근무형태입니다."
    : `1주 소정근로시간이 ${e.weeklyHours.toFixed(1)}시간(15시간 미만)이라 근로기준법 제18조 제3항에 따라 연차가 발생하지 않습니다.`;
}

/**
 * 미적용 직원이 신청을 시도할 때 돌려줄 안내. 신청할 수 있으면 null.
 * 관리자가 따로 부여한 연차나 대휴가 남아 있으면 그건 쓸 수 있으므로 막지 않는다.
 */
export function leaveBlockNotice(
  summary: LeaveSummary,
  comp: CompSummary,
  e: LeaveEligibility
): string | null {
  if (e.eligible) return null;
  if (summary.remaining > 0 || comp.remaining > 0) return null;
  return (
    `${ineligibleReason(e)}\n\n` +
    "신청할 수 있는 연차·대휴가 없습니다. 휴무가 필요하시면 관리자에게 문의해 주세요."
  );
}

/**
 * 직원에게 보여줄 연차 현황 문구.
 * 입사 후 누계는 체감이 안 되므로 '이번 연차기간(입사일 기준 1년)' 을 기준으로 보여주고,
 * 누계는 맨 아래 참고용 한 줄로만 남긴다.
 */
export function leaveBalanceText(
  name: string,
  summary: LeaveSummary,
  comp: CompSummary,
  eligibility?: LeaveEligibility,
  txns?: LeaveTxn[]
): string {
  const p = summary.period;
  const useLines = txns ? leaveUseLines(txns, p.start, p.end) : [];
  if (!summary.eligible) {
    // 주 15시간 미만 초단시간근로자·계약상 연차 미적용 (근로기준법 §18③)
    const reason = eligibility
      ? ineligibleReason(eligibility)
      : "현재 계약 기준으로는 법정 연차가 발생하지 않습니다.";
    const lines = [
      `*${name}님의 연차 현황* (근속 ${summary.serviceLabel})`,
      ``,
      `📌 ${reason}`,
    ];
    if (p.remaining > 0) lines.push(`• 관리자가 따로 부여한 연차 잔여 *${p.remaining}일*`);
    if (comp.remaining > 0) lines.push(`• 대휴보상연차 잔여 *${comp.remaining}일*`);
    if (useLines.length) lines.push(``, `*사용 내역* (${ymd(p.start)} ~ ${ymd(p.end)})`, ...useLines);
    lines.push(
      ``,
      p.remaining > 0 || comp.remaining > 0
        ? "위 잔여분은 `/연차 신청` 으로 사용할 수 있습니다."
        : "휴무가 필요하시면 관리자에게 문의해 주세요."
    );
    return lines.join("\n");
  }
  const lines = [
    `*${name}님의 연차 현황* (근속 ${summary.serviceLabel})`,
    ``,
    `*이번 연차기간* ${ymd(p.start)} ~ ${ymd(p.end)} · ${p.label}`,
    `• 발생 ${p.granted}${p.carriedOver ? ` (+이월 ${p.carriedOver})` : ""}${priorOverdraftPart(p)} · 사용 ${p.used} · *잔여 ${p.remaining}일*`,
  ];
  // 발생·사용만으로는 잔여가 안 맞아 보이는 까닭을 적는다 — 숫자만 보면 하루가 사라진 것처럼 읽힌다
  if (p.priorOverdraft > 0)
    lines.push(
      `• 지난 연차기간에 발생분보다 ${p.priorOverdraft}일을 더 사용해, 이번 기간 발생분에서 먼저 차감했습니다.`
    );
  if (summary.overdrawn > 0)
    lines.push(`• 발생분보다 ${summary.overdrawn}일을 더 사용한 상태입니다 — 다음에 발생하는 연차에서 먼저 차감됩니다.`);
  // 다음 연차기간 날짜로 미리 승인된 휴가 — 이번 기간 사용·잔여에 없으니 따로 적는다(승인됐는데 왜 안 줄었나)
  if (summary.deferredUsed > 0)
    lines.push(
      `• 다음 연차기간(${ymd(nextPeriodStart(summary))}~) 날짜로 승인된 연차 ${summary.deferredUsed}일은 그날 새로 발생하는 연차에서 차감됩니다.`
    );
  // 발생일 뒤 날짜로 미리 승인된 휴가(1년 미만) — 그 휴가일 전에 발생하는 연차가 덮는다. 사용·잔여에 아직 없으니 따로 적는다
  if (summary.awaitingUsed > 0)
    lines.push(
      `• 승인된 휴가 중 ${summary.awaitingUsed}일은 그 휴가일 전에 발생하는 연차에서 차감됩니다 — 위 사용·잔여에는 아직 들어 있지 않습니다.`
    );
  if (p.scheduled > 0) lines.push(`• 앞으로 ${p.scheduled}일 더 발생 예정 (매월 개근 시 1일씩)`);
  lines.push(`• 사용기한 ${ymd(p.end)} — 이 날짜까지 쓰지 않은 연차는 소멸됩니다.`);
  if (summary.nextGrantDate)
    lines.push(`• 다음 발생 ${ymd(summary.nextGrantDate)} (${summary.nextGrantDays}일)`);
  if (comp.granted > 0)
    lines.push(
      `• 대휴보상연차: 발생 ${comp.granted} · 사용 ${comp.used} · *잔여 ${comp.remaining}일* (기한 없음)`
    );
  // 언제 썼는지를 함께 보여준다 — 잔여 숫자만으로는 확인이 안 돼 관리자에게 되묻게 된다
  if (useLines.length) lines.push(``, `*사용 내역*`, ...useLines);
  else lines.push(``, `_이번 기간에 사용한 연차가 없습니다._`);
  // 입사 후 누계는 직원 화면에 넣지 않는다 — 지금 쓸 수 있는 일수와 무관해 혼선만 준다.
  // (누계·소멸 이력은 관리자 화면 '직원 상세 → 연차 현황' 에서 확인)
  return lines.join("\n");
}

/**
 * 아직 승인되지 않은 연차 신청 일수(중간결재 대기 포함) — 승인되면 잔여에서 빠질 몫.
 * 잔여 초과 판정에 함께 넣는다(연달아 낸 신청이 각각은 잔여 안이어도 합치면 넘는다).
 */
export async function pendingAnnualDays(
  employeeId: number,
  client: any = prisma,
  opts: {
    /**
     * 이 날짜 **전에 시작하는** 신청만 센다 — 이번 연차기간 잔여에 비출 때는 다음 기간 첫날을 넘긴다.
     * 다음 기간 날짜의 신청은 그때 새로 발생하는 연차에서 빠지므로 이번 기간 잔여를 깎지 않는다.
     */
    before?: Date | null;
  } = {}
): Promise<number> {
  const rows: { days: number }[] = await client.leaveRequest.findMany({
    where: {
      employeeId,
      status: { in: ["PRE_PENDING", "PENDING"] },
      leaveType: { in: [...OVERDRAFT_TYPES] },
      ...(opts.before ? { startDate: { lt: opts.before } } : {}),
    },
    select: { days: true },
  });
  return rows.reduce((a, r) => a + r.days, 0);
}

/** 승인 대기(중간결재 대기 포함) 연차 신청의 시작일·일수 — 어느 연차기간을 겨냥했는지 가르려고 날짜째 읽는다 */
export async function pendingAnnualRequests(
  employeeId: number,
  client: any = prisma,
  opts: {
    /**
     * 이 신청보다 **먼저 접수된** 대기만 센다 — 이미 접수된 신청을 나중에 다시 비출 때 쓴다.
     * 뒤에 들어온 신청까지 빼면, 접수 때는 범위 안이던 신청이 남의 신청 때문에 '초과' 로 뒤집혀 보인다
     * (넘긴 것은 뒤에 낸 쪽이다 — 그쪽이 동의 절차를 탄다).
     */
    beforeId?: number;
  } = {}
): Promise<{ id: number; start: Date; days: number }[]> {
  const rows: { id: number; startDate: Date; days: number }[] = await client.leaveRequest.findMany({
    where: {
      employeeId,
      status: { in: ["PRE_PENDING", "PENDING"] },
      leaveType: { in: [...OVERDRAFT_TYPES] },
      ...(opts.beforeId ? { id: { lt: opts.beforeId } } : {}),
    },
    select: { id: true, startDate: true, days: true },
  });
  return rows.map((r) => ({ id: r.id, start: r.startDate, days: r.days }));
}

/** 다음 연차기간의 첫날(다음 입사기념일) — 이 날짜부터의 휴가는 새로 발생하는 연차에서 빠진다 */
export function nextPeriodStart(summary: LeaveSummary): Date {
  return new Date(summary.period.end.getTime() + 86400000);
}

/**
 * 그 날짜에 시작하는 휴가가 **어느 연차를 쓰는가**(이번 기간 잔여 / 다음 기간에 발생할 연차).
 * 엔진이 낸 잔여·원장과 승인 대기 목록을 `leavePoolFor`(순수 함수)에 넘길 뿐이다.
 */
export function poolFromBalance(
  bal: { summary: LeaveSummary; txns: LeaveTxn[] },
  start: Date,
  pendings: { start: Date; days: number }[]
): LeavePool {
  return leavePoolFor({
    start,
    hireDate: bal.summary.hireDate,
    now: bal.summary.asOf,
    eligible: bal.summary.eligible,
    // 판정은 '이미 승인된 휴가를 모두 뺀 값' 에서 시작한다 — 엔진은 휴가일 전에 발생할 연차로 덮이는 몫
    // (awaitingUsed)을 지금 잔여에서 빼지 않으므로 여기서 뺀다(그 발생분은 leavePoolFor 가 날짜로 다시 더한다)
    remaining: bal.summary.remaining - (bal.summary.awaitingUsed ?? 0),
    scheduled: bal.summary.period.scheduled,
    futureUses: bal.txns
      .filter((t) => (t.type === "USE" || t.type === "PAYOUT") && (t.category ?? "STATUTORY") !== "COMP")
      .map((t) => ({ date: t.date, days: t.days })),
    pendings,
  });
}

/**
 * 이미 접수된 신청을 지금 기준으로 비춰, 승인 카드·결재 DM·승인 알림에 붙일 줄을 낸다.
 * - `nextLine`: 다음 연차기간의 연차를 쓰는 신청이면 그 사실 한 줄(현재 잔여만 보고 '잔여도 없는데?' 하지 않게).
 * - `overdraftNext`: 동의를 받은 초과 신청이 **다음 기간 기준**이었으면 그 기간(카드가 어느 기간의 잔여인지 적는다).
 * 승인 대기는 **이 신청보다 먼저 접수된 것만** 뺀다 — 접수 때의 판정과 같은 순서로 다시 세는 것이다
 * (자기 자신과 뒤에 들어온 신청은 빼지 않는다).
 */
export async function requestPoolLines(
  reqRow: {
    id: number;
    startDate: Date;
    days: number;
    leaveType: string;
    overdraftConsentAt?: Date | null;
    overdraftConsent?: string | null;
  },
  emp: { id: number; hireDate: Date; schedule?: string | null; leaveEligible?: boolean | null }
): Promise<{ nextLine: string | null; overdraftNext: NextPeriodInfo | null; check: OverdraftCheck | null }> {
  if (!affectsAnnualBalance(reqRow.leaveType)) return { nextLine: null, overdraftNext: null, check: null };
  if (reqRow.overdraftConsentAt)
    return {
      nextLine: null,
      overdraftNext: parseConsentRecord(reqRow.overdraftConsent)?.figures.next ?? null,
      check: null,
    };
  const bal = await leaveBalanceOf(emp);
  const check = checkAgainstPool({
    leaveType: reqRow.leaveType,
    days: reqRow.days,
    pool: poolFromBalance(bal, reqRow.startDate, await pendingAnnualRequests(emp.id, prisma, { beforeId: reqRow.id })),
  });
  // 다음 기간의 연차면 그 줄, 이번 기간인데 휴가일 전에 발생하는 연차를 넣어 본 신청이면 그 줄
  return { nextLine: nextPeriodLine(check, { existing: true }) ?? asOfLeaveLine(check, { existing: true }), overdraftNext: null, check };
}

/**
 * 양식을 열 때부터 띄울 잔여 초과 안내 — 쓸 수 있는 연차가 이미 0 이하일 때만.
 * 연차 미적용 직원은 부여분 안에서만 신청할 수 있어 초과 자체가 막히므로 띄우지 않는다.
 *
 * 양식을 열 때는 날짜를 모른다 — **이번 기간 잔여**로 띄우되, 다음 기간 날짜의 휴가는 동의가 필요 없다는
 * 것을 함께 알린다(`nextPeriodFrom`). 승인 대기도 이번 기간 날짜의 것만 센다.
 */
export async function upfrontOverdraft(employeeId: number, summary: LeaveSummary) {
  if (!summary.eligible) return undefined;
  const from = nextPeriodStart(summary);
  const pending = await pendingAnnualDays(employeeId, prisma, { before: from });
  if (!showConsentUpfront(summary.remaining, pending)) return undefined;
  const c = checkOverdraft({ leaveType: "ANNUAL", remaining: summary.remaining, pending, days: 0 });
  // 1년 미만 — 다음 월 개근분이 발생하는 날. 그 뒤 날짜의 휴가는 그 연차를 넣어 판정하므로 초과가 아닐 수 있다
  const g = summary.nextGrantDate;
  const nextAccrualFrom =
    summary.period.serviceYear === 1 && summary.period.scheduled > 0 && g && g.getTime() < from.getTime()
      ? g.toISOString().slice(0, 10)
      : null;
  return { check: c, upfront: true, nextPeriodFrom: from.toISOString().slice(0, 10), nextAccrualFrom };
}

/** 모달 헤더에 넣을 이번 기간 요약 */
export function modalPeriod(summary: LeaveSummary) {
  return {
    start: ymd(summary.period.start),
    end: ymd(summary.period.end),
    granted: summary.period.granted + summary.period.carriedOver,
    used: summary.period.used,
    priorOverdraft: summary.period.priorOverdraft,
  };
}

export interface LeaveSubmitInput {
  leaveType: string; // ANNUAL | HALF | COMP | SICK | SPECIAL
  start: Date;
  end: Date;
  reason: string;
  halfTimeNote?: string;
  /** 업무조치사항 — 부재 중 수업·업무 처리 계획 */
  workPlan?: string;
  channel?: string; // 승인 카드를 게시할 채널 (미지정 시 SLACK_APPROVAL_CHANNEL)
  source?: string;
  /** 잔여 초과 시 퇴직월 급여 공제 동의 — 초과 신청은 이것 없이 만들어지지 않는다 */
  overdraftConsent?: boolean;
  /** 동의를 받은 경로·계정 — 동의 기록 원문에 함께 새긴다(분쟁 때 누가 어디서 체크했는지) */
  consentBy?: { channel: ConsentChannel; account: string | null };
}

export interface LeaveSubmitResult {
  ok: boolean;
  /** 실패 시 사용자에게 보여줄 사유 (모달 필드 오류로도 사용) */
  error?: string;
  field?: "start" | "end" | "kind" | "consent";
  /**
   * 잔여를 넘는 신청인데 동의가 없어 만들지 않았다 — 부르는 쪽이 안내와 동의란을 띄운다.
   * (모달은 양식을 다시 그리고, 포털은 이 값으로 확인창을 띄운다)
   */
  overdraft?: OverdraftCheck;
  /** 동의를 받아 만든 초과 신청이면 true */
  overdrawn?: boolean;
  /** 초과 신청의 동의 시각 (신청서·동의 기록에 새긴 값) */
  consentAt?: Date | null;
  /**
   * **다음 연차기간의 연차를 미리 신청한 건** — 초과 사용이 아니라 동의 없이 접수했다.
   * 부르는 쪽이 `nextPeriodNoticeText` 로 신청자에게 알린다.
   */
  nextPeriod?: OverdraftCheck;
  days?: number;
  remaining?: number;
  poolLabel?: string;
  requestId?: number;
  /** 중간결재를 거치는 신청이면 결재자 이름 — 신청자 DM 문구가 갈린다 */
  preApproverName?: string;
  /**
   * **같은 기간·같은 종류의 살아 있는 신청이 이미 있어 새로 만들지 않았다.**
   * 슬랙이 3초 안에 응답을 못 받으면 오류를 띄우고 다시 제출하게 하는데, 첫 제출은 이미
   * 저장된 뒤라 그대로 두 건이 됐다(보강 신청과 같은 원인). 재제출이면 알림도 반복하지 않는다.
   */
  duplicate?: boolean;
  /**
   * 승인 요청 발송(중간결재자 DM 또는 승인 채널 카드) — `ok && !duplicate` 일 때만 있다.
   * **슬랙 응답(3초)을 돌려준 뒤에 부른다**(waitUntil). DM 실패 시 직행 전환까지 여기서
   * 처리하므로, 신청자 안내 문구는 이 함수가 돌려주는 **최종** preApproverName 으로 갈라야
   * 한다(결과의 preApproverName 은 발송 전 예정값이다).
   */
  notify?: () => Promise<{ preApproverName: string | null }>;
}

/**
 * 운영진 승인 카드 게시 — 신규 신청(직행)과 중간결재 확인 뒤, 두 경로가 같은 카드를 쓴다.
 * 따로 만들면 한쪽만 문구를 고쳐 '같은 신청서' 로 안 읽힌다.
 */
export async function postLeaveApprovalCard(args: {
  requestId: number;
  name: string;
  dept: string;
  start: Date;
  end: Date;
  days: number;
  typeLabel: string;
  reason: string;
  remaining: number;
  workPlan?: string | null;
  preApprovedBy?: string | null;
  fallbackChannel?: string | null;
  /** 잔여 초과 동의 신청이면 승인 뒤 잔여 (LeaveRequest.overdraftAfter) */
  overdraftAfter?: number | null;
  /** 그 초과가 다음 연차기간 기준이면 그 기간 — 카드가 어느 기간의 잔여인지 적는다 */
  overdraftNext?: { start: string } | null;
  /** 다음 연차기간의 연차를 쓰는 신청이면 그 사실 한 줄 (`nextPeriodLine`) */
  nextLine?: string | null;
}): Promise<boolean> {
  const channel = process.env.SLACK_APPROVAL_CHANNEL || args.fallbackChannel;
  if (!channel) return false;
  const posted: any = await postMessage(
    channel,
    `${args.typeLabel} 신청: ${args.name} ${args.days}일`,
    approvalBlocks({
      requestId: args.requestId,
      name: args.name,
      dept: args.dept,
      start: args.start,
      end: args.end,
      days: args.days,
      reason: args.reason,
      remaining: args.remaining,
      workPlan: args.workPlan ?? undefined,
      preApprovedBy: args.preApprovedBy ?? undefined,
      overdraftAfter: args.overdraftAfter ?? null,
      overdraftNext: args.overdraftNext ?? null,
      nextLine: args.nextLine ?? null,
    })
  ).catch(() => null);
  if (posted?.ok) {
    await prisma.leaveRequest.update({
      where: { id: args.requestId },
      data: { slackChannel: posted.channel, slackTs: posted.ts },
    });
    return true;
  }
  return false;
}

/**
 * 휴가 신청 생성 + 관리자 승인 카드 게시.
 * 잔여 검증(대휴), 근무일 산정, 완전비율제 제외를 여기서 일괄 처리한다.
 */
export async function submitLeaveRequest(
  emp: {
    id: number;
    name: string;
    hireDate: Date;
    department: string | null;
    payScheme: string;
    schedule?: string | null;
    leaveEligible?: boolean | null;
  },
  input: LeaveSubmitInput
): Promise<LeaveSubmitResult> {
  if (isContractorContract(emp)) {
    return { ok: false, error: RATIO_LEAVE_NOTICE_INLINE };
  }
  if (input.end < input.start) {
    return { ok: false, error: "종료일이 시작일보다 빠릅니다.", field: "end" };
  }

  // 중복 방어 — 같은 직원·같은 기간·같은 종류의 살아 있는 신청(반려·취소 제외)이 있으면
  // 새로 만들지 않는다. 슬랙 3초 타임아웃 뒤 재제출이 두 건이 되는 것을 막는다(보강과 같은
  // 원인·같은 방식). 반려·취소된 신청을 같은 날짜로 다시 내는 것은 정상 경로라 그대로 된다.
  const dup = await prisma.leaveRequest.findFirst({
    where: {
      employeeId: emp.id,
      startDate: input.start,
      endDate: input.end,
      leaveType: input.leaveType,
      status: { notIn: ["REJECTED", "CANCELED"] },
    },
  });
  if (dup) return { ok: true, duplicate: true, requestId: dup.id, days: dup.days };

  const isHalf = isHalfDayLeave(input.leaveType);
  const holidays = (await prisma.holiday.findMany()).map((h) => h.date);
  const days = countLeaveDays(input.start, input.end, { half: isHalf, holidays });
  if (days <= 0) {
    return {
      ok: false,
      error: "신청 기간에 근무일이 없습니다 (주말·공휴일 제외). 날짜를 확인하세요.",
      field: "start",
    };
  }

  const bal = await leaveBalanceOf(emp);
  const { summary, comp, eligibility } = bal;
  const isComp = input.leaveType === "COMP";
  const poolRemaining = isComp ? comp.remaining : summary.remaining;
  const poolLabel = isComp ? "대휴보상연차" : "연차";

  // 연차 미적용인데 쓸 수 있는 잔여도 없으면 신청 자체를 만들지 않는다
  const blocked = leaveBlockNotice(summary, comp, eligibility);
  if (blocked) return { ok: false, error: blocked, field: "kind" };

  // 미적용 직원이 연차를 신청하면 관리자 부여분 안에서만 허용한다
  if (!eligibility.eligible && !isComp && summary.remaining < days) {
    return {
      ok: false,
      error:
        `${ineligibleReason(eligibility)}\n` +
        `관리자가 따로 부여한 연차 잔여 ${summary.remaining}일 안에서만 신청할 수 있습니다 (신청 ${days}일).`,
      field: "kind",
    };
  }

  if (isComp && comp.remaining < days) {
    return {
      ok: false,
      error: `대휴보상연차 잔여(${comp.remaining}일)가 신청일수(${days}일)보다 부족합니다.`,
      field: "kind",
    };
  }

  // 잔여 초과(마이너스) — 동의가 있어야만 만든다. 동의 없이 들어오면 만들지 않고 판정값을
  // 돌려줘 부르는 쪽이 안내·동의란을 띄우게 한다(슬랙 모달은 양식을 다시 그린다).
  // **무엇에 비춰 초과인지는 휴가 시작일이 정한다** — 다음 연차기간 날짜의 휴가는 그때 새로 발생하는
  // 연차에서 빠지므로, 이번 기간 잔여가 0 이어도 초과가 아니다(lib/leave-overdraft.ts 의 leavePoolFor).
  const judge = async (client?: any): Promise<OverdraftCheck | null> =>
    affectsAnnualBalance(input.leaveType)
      ? checkAgainstPool({
          leaveType: input.leaveType,
          days,
          pool: poolFromBalance(bal, input.start, await pendingAnnualRequests(emp.id, client)),
        })
      : null;
  const overdraft = await judge();
  if (overdraft?.overdrawn && !input.overdraftConsent) {
    return {
      ok: false,
      error: OVERDRAFT_CONSENT_REQUIRED,
      field: "consent",
      overdraft,
      days,
    };
  }

  // 반차 사용시간은 사유 끝에 붙여 저장한다 — 붙이는 모양은 읽는 쪽(운영진 일일 안내)과 한 파일에 둔다
  // (lib/half-day-time.ts. 여기서 따로 붙이면 모양이 갈려 안내가 조용히 못 읽는다)
  const reasonFull = withHalfTimeNote(input.reason, input.halfTimeNote);

  // 부서에 중간결재자가 지정돼 있으면 운영진 승인 전에 그 사람의 확인을 먼저 거친다.
  // 본인 신청·퇴사자·슬랙 미연동 결재자는 preApproverFor 가 걸러 직행시킨다.
  const dept = emp.department
    ? await prisma.department
        .findUnique({
          where: { name: emp.department },
          include: {
            leaveApprover: {
              select: { id: true, name: true, active: true, slackUserId: true },
            },
          },
        })
        .catch(() => null)
    : null;
  const preApprover = preApproverFor(dept?.leaveApprover ?? null, emp.id);

  const typeLabel = LEAVE_TYPE_LABEL[input.leaveType] ?? "연차";
  // 생성은 **직원 단위 잠금 안에서** 중복·겹침·잔여를 다시 본 뒤에 한다 — 같은 사람이 슬랙·포털·
  // 방학 공고로 동시에 내도 한 줄로 서서 두 건이 되거나 잔여 판정이 엇갈리지 않는다.
  const locked = await withEmployeeLeaveLock(emp.id, async (tx) => {
    const again = await tx.leaveRequest.findFirst({
      where: {
        employeeId: emp.id,
        startDate: input.start,
        endDate: input.end,
        leaveType: input.leaveType,
        status: { notIn: ["REJECTED", "CANCELED"] },
      },
    });
    if (again) return { dup: again };
    // 방학 근무·연차 공고로 이미 낸 날과 겹치면 새로 만들지 않는다(같은 날 두 번 차감 방지)
    const vac = await tx.leaveRequest.findFirst({
      where: {
        employeeId: emp.id,
        vacationAssignmentId: { not: null },
        status: { notIn: ["REJECTED", "CANCELED"] },
        startDate: { lte: input.end },
        endDate: { gte: input.start },
      },
    });
    if (vac) return { conflict: vac };
    // 판정·기록은 **잠금 안에서 다시 본 수치**로 한다 — 잠금 밖 판정과 그사이 달라졌다면 실제로
    // 통과한 쪽이 이 수치다(동의 기록에 적힌 숫자와 신청서가 어긋나지 않게).
    const c = await judge(tx);
    if (c?.overdrawn && !input.overdraftConsent) return { overdraft: c };
    // 초과가 아니면 동의란을 체크했더라도 동의로 남기지 않는다 — 초과 사용이 없는데 「급여 공제 동의」
    // 기록만 생기면 나중에 읽는 사람이 초과 신청으로 오해한다(양식을 열 때 뜬 동의란을 습관처럼 체크한 경우).
    const over = c?.overdrawn ? c : null;
    const agreedAt = new Date();
    const record = over
      ? buildConsentRecord({
          check: over,
          channel: input.consentBy?.channel ?? (input.source === "PORTAL" ? "PORTAL" : "SLACK_MODAL"),
          account: input.consentBy?.account ?? null,
          employee: { id: emp.id, name: emp.name, department: emp.department },
          leave: { type: input.leaveType, typeLabel: LEAVE_TYPE_LABEL[input.leaveType] ?? input.leaveType, start: input.start, end: input.end, days },
          at: agreedAt,
        })
      : null;
    const row = await tx.leaveRequest.create({
      data: {
        employeeId: emp.id,
        startDate: input.start,
        endDate: input.end,
        days,
        leaveType: input.leaveType,
        reason: reasonFull || "개인사유",
        workPlan: input.workPlan?.trim() || null,
        status: preApprover ? "PRE_PENDING" : "PENDING",
        source: input.source ?? "SLACK",
        overdraftConsentAt: over ? agreedAt : null,
        overdraftAfter: over ? over.after : null,
        overdraftConsent: record ? JSON.stringify(record) : null,
        overdraftConsentHash: record ? recordHash(record) : null,
      },
    });
    // 초과가 아닌데 현재 잔여만으로는 설명이 안 되는 신청(다음 기간의 연차 · 휴가일 전에 발생하는 연차) — 결재 카드에 한 줄
    return { row, over, record, next: c && !c.overdrawn && (c.next || c.asOfLeave?.accrued) ? c : null };
  });
  if ("dup" in locked && locked.dup)
    return { ok: true, duplicate: true, requestId: locked.dup.id, days: locked.dup.days };
  if ("conflict" in locked && locked.conflict)
    return {
      ok: false,
      error: `이 기간에 「방학 근무·연차」 공고로 이미 신청한 연차가 있습니다 (${ymd(locked.conflict.startDate)}). 공고 신청 내역에서 확인해 주세요.`,
      field: "start",
    };
  if ("overdraft" in locked && locked.overdraft)
    return { ok: false, error: OVERDRAFT_CONSENT_REQUIRED, field: "consent", overdraft: locked.overdraft, days };
  const reqRow = (locked as any).row;
  const over: OverdraftCheck | null = (locked as any).over ?? null;
  const overdraftAfter = over ? over.after : null;
  // 다음 연차기간의 연차를 쓰는 신청 — 동의 대신 알리기만 한다(신청자·결재자·운영진)
  const nextCheck: OverdraftCheck | null = (locked as any).next ?? null;
  const nextLine = nextCheck ? nextPeriodLine(nextCheck) ?? asOfLeaveLine(nextCheck) : null;
  const overdraftNext = over?.next ?? null;
  // 동의는 작업 이력에도 남긴다 — 신청서가 지워져도(입사 취소 등) 무엇에 동의했는지가 남는다
  if ((locked as any).record)
    await logActivity({
      action: "LEAVE_OVERDRAFT_CONSENT",
      actor: input.source === "PORTAL" ? "PORTAL" : "SLACK",
      actorName: emp.name,
      employeeId: emp.id,
      target: emp.name,
      summary: `${emp.name}님이 잔여 초과 연차(${days}일, 승인 시 잔여 ${over!.after}일)를 신청하며 퇴직 시 초과분 급여 공제에 동의했습니다.`,
      meta: { requestId: reqRow.id, hash: reqRow.overdraftConsentHash, record: (locked as any).record },
    });

  // **발송은 여기서 하지 않고 notify 로 미룬다** — 슬랙 모달·슬래시 명령은 3초 안에 응답해야
  // 하는데, 중간결재 DM·승인 카드 게시가 응답 앞에 있으면 그 시간만큼 3초를 갉아먹어
  // 타임아웃 → 재제출 → 중복의 원인이 됐다. 저장까지 끝났으므로 발송이 잠시 늦어도
  // 신청은 이미 화면 승인 대기 목록에 있다(발송이 아예 실패해도 관리자가 거기서 처리할 수 있다).
  const notify = async (): Promise<{ preApproverName: string | null }> => {
    if (preApprover) {
      // 중간결재자 DM — 확인·반려 버튼. slackChannel/slackTs 에는 이 DM 을 담아 두고,
      // 확인되면 승인 채널 카드로 갈아 끼운다(단계마다 '지금 버튼이 살아 있는 메시지' 하나만 가리킨다).
      const posted: any = await postMessage(
        preApprover.slackUserId!,
        `연차 중간결재 요청: ${emp.name} ${days}일`,
        preApprovalBlocks({
          requestId: reqRow.id,
          name: emp.name,
          dept: emp.department ?? "",
          start: input.start,
          end: input.end,
          days,
          reason: `[${typeLabel}] ${reasonFull || "개인사유"}`,
          remaining: poolRemaining,
          workPlan: input.workPlan,
          overdraftAfter,
          overdraftNext,
          nextLine,
        })
      ).catch(() => null);
      if (posted?.ok) {
        await prisma.leaveRequest.update({
          where: { id: reqRow.id },
          data: { slackChannel: posted.channel, slackTs: posted.ts },
        });
        return { preApproverName: preApprover.name };
      }
      // DM 을 못 보냈으면(연동 계정 삭제 등) 중간결재에 걸어 두지 않고 직행으로 되돌린다 —
      // 아무도 못 받는 결재함에 넣어 두면 신청이 조용히 멈춘다.
      await prisma.leaveRequest.update({ where: { id: reqRow.id }, data: { status: "PENDING" } });
    }

    await postLeaveApprovalCard({
      requestId: reqRow.id,
      name: emp.name,
      dept: emp.department ?? "",
      start: input.start,
      end: input.end,
      days,
      typeLabel,
      reason: `[${typeLabel}] ${reasonFull || "개인사유"}`,
      remaining: poolRemaining,
      workPlan: input.workPlan,
      fallbackChannel: input.channel,
      overdraftAfter,
      overdraftNext,
      nextLine,
    });
    return { preApproverName: null };
  };

  return {
    ok: true,
    days,
    remaining: poolRemaining,
    poolLabel,
    requestId: reqRow.id,
    preApproverName: preApprover?.name,
    overdrawn: !!over,
    ...(over ? { overdraft: over, consentAt: reqRow.overdraftConsentAt } : {}),
    ...(nextCheck ? { nextPeriod: nextCheck } : {}),
    notify,
  };
}

/** 표시용 기간 라벨 */
export function rangeLabel(start: Date, end: Date, days: number): string {
  return days > 1 ? `${ymd(start)} ~ ${ymd(end)}` : ymd(start);
}

/**
 * 직원이 취소 신청할 수 있는 휴가 목록.
 * 승인 완료(APPROVED) + 종료일이 오늘(KST) 이후인 건만.
 */
export async function cancelableLeaves(employeeId: number) {
  const todayKst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const today = new Date(
    Date.UTC(todayKst.getUTCFullYear(), todayKst.getUTCMonth(), todayKst.getUTCDate())
  );
  const rows = await prisma.leaveRequest.findMany({
    where: { employeeId, status: "APPROVED", endDate: { gte: today } },
    orderBy: { startDate: "asc" },
    take: 50,
  });
  return rows.map((r) => ({
    row: r,
    id: r.id,
    label: `${rangeLabel(r.startDate, r.endDate, r.days)} · ${
      LEAVE_TYPE_LABEL[r.leaveType] ?? "연차"
    } ${r.days}일`,
  }));
}
