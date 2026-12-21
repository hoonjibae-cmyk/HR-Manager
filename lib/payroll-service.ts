import { prisma } from "./db";
import { pendingStudentCardRevenue } from './student-card-revenue-state';
import {
  computePayroll,
  blendWageTerms,
  leaveWageBasis,
  type MonthlyInput,
  type WageSegment,
  type EmployeePayInput,
} from "./payroll";
import { getActiveRates, getTaxTable, empToPayInput } from "./repo";
import { summarizeIncentive, isRevenueRoster, type RosterStudent } from "./incentive";
import { headcountKeyOf, snapshotScopeOf, usesSnapshot15 } from "./student-headcount";
import { overtimeInputsFor } from "./makeup-service";
import { mergeOvertimeHours, ledgerApplied } from "./overtime-inputs";
import { parkingDeductionOf, isContractorContract, isRatioEmployee } from "./constants";
import { holidayWorkFromEntries, type HolidayWork } from "./timesheet";
import {
  planSheetCleanup,
  employedInMonth,
  type SheetCleanupPlan,
} from "./payroll-roster";
import { logActivity } from "./activity";
import { withNonCompeteNonTax } from "./non-compete";
import { employeesWithMonthTerms } from "./contracts";
import { expandProbationPay, type MonthProbationPay, type ProbationPayContract } from "./probation-pay";
import {
  monthPayDays,
  leaveDaysBetween,
  settleLeavePay,
  leaveZeroBasis,
  LEAVE_ZERO_BASIS_NOTE,
  unpaidLeaveMetaOf,
  readUnpaidLeaveMeta,
  type UnpaidLeaveSpan,
  type WageBasisPiece,
  type LeaveWageTerms,
} from "./unpaid-leave";
import { unpaidLeavesInMonth, spansFromMeta } from "./unpaid-leave-service";

export interface PayrollInputMap {
  [employeeId: number]: MonthlyInput;
}

/**
 * 시급제 직원의 그 달 휴일근로(일요일·공휴일)를 저장된 일별 기록(TimesheetDay)에서 센다.
 * 그 달 기록이 하나도 없는 직원은 넣지 않는다 — 기록표 없이 추정 산정한 달에 휴일근로 0 을
 * 박아 두면 관리자가 손으로 넣은 값을 지워 버린다.
 * 위탁계약은 근로기준법 가산 대상이 아니라 뺀다(엔진도 0 으로 둔다).
 */
async function hourlyHolidayWorkFor(
  emps: Array<{ id: number; payScheme: string; isContractor?: boolean | null }>,
  year: number,
  month: number
): Promise<Map<number, HolidayWork>> {
  const out = new Map<number, HolidayWork>();
  const ids = emps.filter((e) => e.payScheme === "HOURLY" && !isContractorContract(e as any)).map((e) => e.id);
  if (!ids.length) return out;
  const from = new Date(Date.UTC(year, month - 1, 1));
  const to = new Date(Date.UTC(year, month, 0, 23, 59, 59));
  const [days, holidays] = await Promise.all([
    prisma.timesheetDay.findMany({
      where: { employeeId: { in: ids }, date: { gte: from, lte: to } },
      select: { employeeId: true, date: true, hours: true },
    }),
    prisma.holiday.findMany({ where: { date: { gte: from, lte: to } }, select: { date: true } }),
  ]);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const hol = holidays.map((h) => ymd(h.date));
  const byEmp = new Map<number, Array<{ date: string; hours: number }>>();
  for (const d of days) {
    const arr = byEmp.get(d.employeeId) ?? [];
    arr.push({ date: ymd(d.date), hours: d.hours });
    byEmp.set(d.employeeId, arr);
  }
  for (const [id, entries] of byEmp) out.set(id, holidayWorkFromEntries(entries, { year, month, holidays: hol }));
  return out;
}

/**
 * 월중 입/퇴사 일할계산 비율 = 해당 월 재직 역일수 / 해당 월 총 역일수.
 *
 * **재직 판정이다 — 휴직·휴업을 빼지 않는다.** 이 값이 0 인가로 '그 달 시트에 오르는가' 를 가르고
 * (`employedInMonth` 와 같은 판정이어야 한다), 휴직·휴업까지 뺀 **지급 비율**은 `monthPayDays()`
 * (lib/unpaid-leave.ts)가 낸다. 둘을 한 함수로 합치면 한 달을 통째로 쉰 재직자가 시트에서 사라진다.
 */
export function prorationRatioFor(
  year: number,
  month: number,
  hireDate: Date,
  resignDate: Date | null
): number {
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 0)); // 말일
  const daysInMonth = monthEnd.getUTCDate();

  const from = hireDate > monthStart ? hireDate : monthStart;
  const to = resignDate && resignDate < monthEnd ? resignDate : monthEnd;
  if (from > to) return 0; // 해당 월 재직일 없음

  const activeDays =
    Math.floor((to.getTime() - from.getTime()) / 86400000) + 1;
  const ratio = activeDays / daysInMonth;
  return Math.min(Math.max(ratio, 0), 1);
}

/**
 * 해당 월에 각 계약 조건이 적용된 역일수 구간을 산출 (월중 계약 갱신 일할가중용).
 * - 계약 i 의 적용기간은 [시작일, 다음 계약 시작일 전날] — 갱신 계약이 이전 계약을 대체.
 * - 재직기간(입사~퇴사)과 교차한 일수만 집계해 입/퇴사 일할계산과 이중 적용을 방지.
 * - **휴직·휴업일은 구간 일수에서 뺀다**(구분 무관 — 유급휴직·휴업일의 돈은 따로 선다) — 일수는
 *   '그 조건으로 정상 급여가 나간 날' 이어야 한다.
 *   가중 기본급 × 지급 비율 = Σ(조건ᵢ × 지급일수ᵢ) ÷ 그 달 역일수 가 되어, 옛 조건인 날만 쉬었는데
 *   새 조건의 급여까지 깎이는 일이 없다. 0일이 된 구간도 **지우지 않는다** — 지우면 한 구간만 남아
 *   가중을 건너뛰고 그 달 말일 계약(쉰 쪽) 조건으로 계산된다.
 *   `unpaid` 를 넘기지 않으면 지금 등록된 휴직을 읽는다. 공제만 다시 낼 때는 그 기록을 산정할 때의
 *   휴직을 넘긴다(`updateDeductions`).
 * - 구간마다 **날짜(`from`·`to`)를 함께 싣는다** — 유급휴직·휴업의 원급여를 그 날짜의 조건으로 센다
 *   (`leaveBasisPieces`). 이쪽은 휴직·휴업일을 빼기 전의 날짜다.
 * - DRAFT 계약은 제외.
 */
export interface MonthContractTerms {
  segs: WageSegment[];
  /** 이 달 이후에 시작하는(아직 발효 전) 계약의 최초 시작일 — 있으면 직원 카드가
   *  미래 조건으로 선반영된 상태이므로, 이 달은 계약 스냅샷 조건을 써야 한다.
   *  수습기간 급여가 있는 계약의 '수습 뒤 구간' 도 여기에 든다(수습이 이 달 뒤에 끝나는 경우). */
  futureStart: Date | null;
  /**
   * 이 달에 **수습기간 급여**로 정상 급여가 나간 날이 있으면 그 근거(lib/probation-pay.ts) — 명세서·급여 화면이
   * '왜 계약의 원래 급여와 다른가' 를 적는다. 없는 달은 키가 없다.
   */
  probation?: MonthProbationPay;
}

/** 월중 구간을 내는 데 필요한 계약의 모양 (Prisma Contract 가 그대로 들어온다) */
type SegContract = ProbationPayContract & {
  positionAllow: number;
  mealAllow: number;
  carAllow: number;
  nonCompetePay?: number | null;
  nonCompeteRatio?: number | null;
  ratioPercent: number | null;
  ratioMinGuarantee?: number | null;
};

/**
 * 한 직원의 그 달 계약 조건 구간 (순수 함수 — `wageSegmentsFor` 의 알맹이).
 * `contracts` 는 그 직원의 DRAFT 가 아닌 계약 전부다. 재직일이 없는 달이나 계약이 없으면 null.
 *
 * **수습기간 급여가 따로 정해진 계약은 '수습 구간/수습 뒤 구간' 두 줄로 펴서 센다**(`expandProbationPay`) —
 * 수습이 이 달 안에서 끝나면 월중 계약 변경과 똑같이 두 구간이 되어 역일수로 가중된다.
 */
export function monthContractTermsOf(
  emp: { hireDate: Date; resignDate: Date | null },
  contracts: SegContract[],
  year: number,
  month: number,
  unpaid: UnpaidLeaveSpan[] = []
): MonthContractTerms | null {
  const all = expandProbationPay(contracts);
  if (!all.length) return null;
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 0));
  // 이 달을 지배하는 계약(시작일 <= 말일)과 아직 발효 전(미래 시작) 계약 분리
  const list = all.filter((c) => c.startDate <= monthEnd);
  const future = all.find((c) => c.startDate > monthEnd) ?? null;

  const winFrom = emp.hireDate > monthStart ? emp.hireDate : monthStart;
  const winTo = emp.resignDate && emp.resignDate < monthEnd ? emp.resignDate : monthEnd;
  if (winFrom > winTo) return null;

  const segs: WageSegment[] = [];
  let probation: MonthProbationPay | undefined;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const governEnd =
      i + 1 < list.length ? new Date(list[i + 1].startDate.getTime() - 86400000) : monthEnd;
    const from = c.startDate > winFrom ? c.startDate : winFrom;
    const to = governEnd < winTo ? governEnd : winTo;
    if (from > to) continue;
    const days =
      Math.floor((to.getTime() - from.getTime()) / 86400000) + 1 - leaveDaysBetween(from, to, unpaid);
    const onProbationPay = c.probationPay?.phase === "PROBATION";
    segs.push({
      days,
      from: from.toISOString().slice(0, 10),
      to: to.toISOString().slice(0, 10),
      baseWage: c.baseWage,
      positionAllow: c.positionAllow,
      mealAllow: c.mealAllow,
      carAllow: c.carAllow,
      nonCompetePay: c.nonCompetePay ?? null,
      nonCompeteRatio: c.nonCompeteRatio ?? null,
      ratioPercent: c.ratioPercent,
      ratioMinGuarantee: c.ratioMinGuarantee,
      // 수습기간 급여 구간 — 있는 구간에만 키를 단다(없는 달의 구간은 예전 모양 그대로)
      ...(onProbationPay ? { probation: true } : {}),
    });
    if (onProbationPay && days > 0 && c.probationPay)
      probation = {
        wage: c.probationPay.wage,
        regular: c.probationPay.regular,
        from: c.probationPay.from,
        to: c.probationPay.to,
        days: (probation?.days ?? 0) + days,
        whole: false,
      };
  }
  if (!segs.length && !future) return null;
  if (probation) probation.whole = segs.every((s) => s.days <= 0 || s.probation === true);
  return { segs, futureStart: future?.startDate ?? null, ...(probation ? { probation } : {}) };
}

export async function wageSegmentsFor(
  emps: Array<{ id: number; hireDate: Date; resignDate: Date | null }>,
  year: number,
  month: number,
  unpaid?: Map<number, UnpaidLeaveSpan[]>
): Promise<Map<number, MonthContractTerms>> {
  const result = new Map<number, MonthContractTerms>();
  if (!emps.length) return result;
  const unpaidMap =
    unpaid ??
    (await unpaidLeavesInMonth(
      emps.map((e) => e.id),
      year,
      month
    ));

  const contracts = await prisma.contract.findMany({
    where: {
      employeeId: { in: emps.map((e) => e.id) },
      status: { not: "DRAFT" },
    },
    orderBy: [{ startDate: "asc" }, { id: "asc" }],
  });
  const byEmp = new Map<number, typeof contracts>();
  for (const c of contracts) {
    const arr = byEmp.get(c.employeeId) ?? [];
    arr.push(c);
    byEmp.set(c.employeeId, arr);
  }

  for (const emp of emps) {
    const entry = monthContractTermsOf(emp, byEmp.get(emp.id) ?? [], year, month, unpaidMap.get(emp.id) ?? []);
    if (entry) result.set(emp.id, entry);
  }
  return result;
}

/**
 * 유급휴직·휴업의 원급여 재료만 추린다 — 역일수 기준의 월 기준액과 소정근로일 기준의 통상시급·1일 환산시간.
 * `settleLeavePay` 에 넘기는 모양(`LeaveWageTerms`)이다.
 */
export function leaveWageTermsOf(
  emp: Parameters<typeof leaveWageBasis>[0]
): LeaveWageTerms {
  const b = leaveWageBasis(emp);
  return { monthly: b.monthly, hourlyBase: b.hourlyBase, hourlyHours: b.hourlyHours, dailyHours: b.dailyHours };
}

/**
 * 유급휴직·휴업의 원급여를 세는 **계약 구간별 재료** — 그 달 안에서 계약이 바뀌면 둘 이상이다.
 * 월 기준액(역일수 기준)과 통상시급·1일 환산시간(소정근로일 기준)을 함께 싣는다.
 *
 * 구간의 조건(월 지급 총액·수당·보상금)을 `payInput` 위에 얹어 `leaveWageBasis()` 를 부른다 — 급여형태·
 * 근로시간표·포괄임금 약정시간처럼 구간이 싣지 않는 값은 그 달 조건을 그대로 쓴다(월중 가중 `blendWageTerms`
 * 와 같은 전제).
 * 날짜가 없는 구간(옛 호출부)은 넘어간다 — 그 날은 `settleLeavePay` 가 fallback 으로 센다.
 */
export function leaveBasisPieces(
  payInput: EmployeePayInput,
  entry: MonthContractTerms | undefined
): WageBasisPiece[] {
  const out: WageBasisPiece[] = [];
  for (const s of entry?.segs ?? []) {
    if (!s.from || !s.to) continue;
    out.push({
      from: s.from,
      to: s.to,
      ...leaveWageTermsOf({
        ...payInput,
        baseWage: s.baseWage,
        positionAllow: s.positionAllow,
        mealAllow: s.mealAllow,
        carAllow: s.carAllow,
        nonCompetePay: s.nonCompetePay ?? null,
      }),
    });
  }
  return out;
}

/** 저장된 인센티브 학생 명단 → 엔진 입력용 */
export function rosterToStudents(rows: any[]): RosterStudent[] {
  return rows.map((r) => ({
    seq: r.seq,
    status: r.status as RosterStudent["status"],
    name: r.name,
    className: r.className,
    school: r.school,
    enrollDate: r.enrollDate,
    withdrawDate: r.withdrawDate,
    sessions: r.sessions,
    fullSessions: r.fullSessions,
    revenue: r.revenue ?? null,
    sharePercent: r.sharePercent ?? null,
    // 저장된 재원계수를 그대로 되살린다 — 환산인원 양식은 시트가 적은 값이 계수의 진실이라,
    // 회차에서 다시 계산하면 저장·업로드 시점의 값과 미세하게 갈릴 수 있다.
    sheetUnits: r.weight ?? null,
  }));
}

/** 강사·월 인센티브 명단 조회 (없으면 null) */
export async function incentiveRosterFor(employeeId: number, year: number, month: number) {
  const rows = await prisma.incentiveStudent.findMany({
    where: { employeeId, year, month },
    orderBy: [{ seq: "asc" }, { id: "asc" }],
  });
  return rows.length ? rows : null;
}

/** 월중 계약변경 가중 결과 — 명세서 산출 근거 표시용 구조화 데이터 */
export interface BlendInfo {
  totalDays: number;
  /** `probation` 은 수습기간 급여 구간에만 붙는다 — 없는 구간·옛 기록은 키가 없다 */
  segments: Array<{ days: number; baseWage: number; probation?: boolean }>;
  baseWage: number; // 가중평균 기본급(시급)
}

/**
 * 이 달에 적용할 임금 조건을 계약 이력 기준으로 결정해 payInput 에 반영.
 * - 조건이 다른 구간 2개 이상: 역일수 가중평균(월중 계약 변경).
 * - 단일 구간 + 미래 시작 계약 존재: 직원 카드는 미래 조건으로 선반영된 상태이므로
 *   이 달을 지배하는 계약의 스냅샷 조건으로 되돌려 계산 (발효 전 선지급 방지).
 * - 그 외(계약 없음/미래 계약 없음): 직원 카드 값 유지.
 */
export function applyMidMonthBlend(
  payInput: EmployeePayInput,
  entry: MonthContractTerms | undefined
): { note: string; info: BlendInfo | null } | null {
  if (!entry || !entry.segs.length) return null;
  const { segs, futureStart } = entry;

  const applySeg = (s: WageSegment) => {
    payInput.baseWage = s.baseWage;
    payInput.positionAllow = s.positionAllow;
    payInput.mealAllow = s.mealAllow;
    payInput.carAllow = s.carAllow;
    // 경업금지 보상금은 총액(baseWage) 안의 몫이라 총액과 늘 함께 옮긴다
    payInput.nonCompetePay = s.nonCompetePay ?? null;
    // 위탁의 보상금 비율도 그 계약의 값으로 — 없는 계약이면 지운다(옛 계약엔 보상금이 없다)
    payInput.nonCompeteRatio = s.nonCompeteRatio ?? null;
    if (s.ratioPercent != null) payInput.ratioPercent = s.ratioPercent;
    if (s.ratioMinGuarantee != null) payInput.ratioMinGuarantee = s.ratioMinGuarantee;
  };

  if (segs.length >= 2) {
    const differs = segs.some(
      (s) =>
        s.baseWage !== segs[0].baseWage ||
        s.positionAllow !== segs[0].positionAllow ||
        s.mealAllow !== segs[0].mealAllow ||
        s.carAllow !== segs[0].carAllow ||
        (s.nonCompetePay ?? 0) !== (segs[0].nonCompetePay ?? 0) ||
        (s.nonCompeteRatio ?? 0) !== (segs[0].nonCompeteRatio ?? 0) ||
        (s.ratioPercent ?? null) !== (segs[0].ratioPercent ?? null)
    );
    if (!differs) return null;
    const b = blendWageTerms(segs);
    if (!b) return null;
    const before = payInput.baseWage;
    payInput.baseWage = b.baseWage;
    payInput.positionAllow = b.positionAllow;
    payInput.mealAllow = b.mealAllow;
    payInput.carAllow = b.carAllow;
    payInput.nonCompetePay = b.nonCompetePay || null;
    payInput.nonCompeteRatio = b.nonCompeteRatio;
    if (b.ratioPercent != null) payInput.ratioPercent = b.ratioPercent;
    // 수습기간 급여 구간은 '수습' 이라고 적는다 — 계약이 바뀐 것이 아니라 수습이 끝나 원래 급여로 넘어간 달이다
    const segDesc = segs
      .map((s) => `${s.probation ? "수습 " : ""}${s.days}일×${s.baseWage.toLocaleString()}원`)
      .join(" + ");
    // 급여가 나간 날이 있는 구간만 명세서에 적는다 — 무급휴직으로 0일이 된 구간이 「0일 × 400만원」으로
    // 찍히면 식만 어지럽다. 그런 구간을 빼고 하나만 남으면 가중이 아니라 그 조건 그대로라 근거를 남기지 않는다.
    const paid = segs.filter((s) => s.days > 0);
    // 이 달의 구간 변화가 수습 종료 하나뿐인가 — 계약 갱신이 함께 낀 달은 예전 말(월중 계약변경)을 쓴다
    const probationOnly = segs.length === 2 && segs[0].probation === true && !segs[1].probation;
    return {
      note: `${probationOnly ? "수습 종료 일할가중 적용" : "월중 계약변경 일할가중 적용"}: ${segDesc} → 기본급(시급) ${b.baseWage.toLocaleString()}원 (변경 전 기준 ${before.toLocaleString()}원)`,
      info:
        paid.length >= 2
          ? {
              totalDays: paid.reduce((a, s) => a + s.days, 0),
              segments: paid.map((s) => ({
                days: s.days,
                baseWage: s.baseWage,
                ...(s.probation ? { probation: true } : {}),
              })),
              baseWage: b.baseWage,
            }
          : null,
    };
  }

  // 단일 구간 — 미래 시작 계약이 있으면 이 달은 기존(지배) 계약 조건으로 계산
  if (futureStart) {
    const s = segs[0];
    const changed =
      s.baseWage !== payInput.baseWage ||
      s.positionAllow !== payInput.positionAllow ||
      s.mealAllow !== payInput.mealAllow ||
      s.carAllow !== payInput.carAllow ||
      (s.nonCompetePay ?? 0) !== (payInput.nonCompetePay ?? 0) ||
      (s.nonCompeteRatio ?? 0) !== (payInput.nonCompeteRatio ?? 0) ||
      (s.ratioPercent != null && s.ratioPercent !== (payInput.ratioPercent ?? null));
    if (!changed) return null;
    const cardBase = payInput.baseWage;
    applySeg(s);
    const d = futureStart;
    const ymdStr = `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
    return {
      note: s.probation
        ? `수습기간 급여 적용 — 이 달은 수습기간 급여(${s.baseWage.toLocaleString()}원)로 계산. 수습 종료 후 급여(${cardBase.toLocaleString()}원)는 ${ymdStr}부터 적용됩니다.`
        : `변경 계약 발효 전 — 이 달은 기존 계약 조건(기본급 ${s.baseWage.toLocaleString()}원) 적용. 변경 계약(기본급 ${cardBase.toLocaleString()}원)은 ${ymdStr}부터 적용됩니다.`,
      info: null,
    };
  }
  return null;
}

/** 저장된 레코드의 공제 최종본 조립 + 합계 재계산 */
/** 엔진 결과에서 법정공제 6개 필드만 추출 */
function statutoryOf(r: {
  pensionD: number;
  employmentD: number;
  healthD: number;
  longTermD: number;
  incomeTaxD: number;
  localTaxD: number;
}) {
  return {
    pensionD: r.pensionD,
    employmentD: r.employmentD,
    healthD: r.healthD,
    longTermD: r.longTermD,
    incomeTaxD: r.incomeTaxD,
    localTaxD: r.localTaxD,
  };
}

function assembleDeductions(args: {
  deductMode: string;
  auto: {
    pensionD: number;
    employmentD: number;
    healthD: number;
    longTermD: number;
    incomeTaxD: number;
    localTaxD: number;
  };
  manual: {
    pensionD: number;
    employmentD: number;
    healthD: number;
    longTermD: number;
    incomeTaxD: number;
    localTaxD: number;
  };
  retentionD: number;
  parkingD: number;
  expenseD: number;
  otherD: number;
  /**
   * 비율제 근로자의 상한 초과분(별도 사업장 사업소득)에 대한 원천징수 — **공제모드와 무관하게 늘 자동**이다.
   * 세무사가 지정하는 법정공제(근로소득분)와 지급처가 달라 수동값에 섞지 않는다.
   */
  bizTaxD?: number;
  bizLocalTaxD?: number;
  gross: number;
}) {
  const statutory = args.deductMode === "AUTO" ? args.auto : args.manual;
  const bizTaxD = args.bizTaxD ?? 0;
  const bizLocalTaxD = args.bizLocalTaxD ?? 0;
  const totalDeduct =
    statutory.pensionD +
    statutory.employmentD +
    statutory.healthD +
    statutory.longTermD +
    statutory.incomeTaxD +
    statutory.localTaxD +
    bizTaxD +
    bizLocalTaxD +
    args.retentionD +
    args.parkingD +
    args.expenseD +
    args.otherD;
  return {
    ...statutory,
    bizTaxD,
    bizLocalTaxD,
    retentionD: args.retentionD,
    parkingD: args.parkingD,
    expenseD: args.expenseD,
    otherD: args.otherD,
    totalDeduct,
    net: args.gross - totalDeduct,
  };
}

export interface PayrollRunOptions {
  /**
   * `onlyEmployeeIds` 로 지목한 직원을 **재직 기간과 무관하게** 시트에 올린다.
   * 퇴직 뒤에 확정된 보강 수당·미사용 연차수당·인센티브 정산처럼 마지막 급여
   * 이후에 지급할 몫이 생겼을 때 쓴다. 기록에 표시가 남아 배치가 다시 내리지 않는다.
   */
  manualAdd?: boolean;
}

export interface PayrollRunResult {
  records: any[];
  /** 재직 기간이 없어 시트에서 내린 기록 */
  plan: SheetCleanupPlan;
}

/**
 * 한 달치 급여를 (활성 직원 전원 또는 지정 직원) 계산하여 upsert.
 * - 공제모드 기본 MANUAL: 법정공제(4대보험·소득세)는 세무사 지정값을 직접 입력(공제 편집).
 *   재계산 시 기존 수동 공제값·주차비·실비·기타공제는 보존된다.
 * - AUTO 모드 레코드는 법정공제를 엔진으로 재산출.
 * - 퇴직유보금(인센티브×8.3%)은 모드와 무관하게 자동 산출.
 * - 월중 입/퇴사자는 일할계산 자동 적용.
 * - **전월 자 퇴직자는 시트에 올리지 않고, 남아 있던 기록도 내린다**(전체 산정일 때).
 *   단 `manualAdd` 로 올려 둔 기록은 그대로 둔다.
 */
export async function runPayrollMonth(
  year: number,
  month: number,
  inputs: PayrollInputMap = {},
  onlyEmployeeIds?: number[],
  opts: PayrollRunOptions = {}
): Promise<PayrollRunResult> {
  const [rates, tax] = await Promise.all([getActiveRates(), getTaxTable()]);
  // 이미 수동으로 올려 둔 사람 — 재직 기간이 없어도 계속 시트에 남고 다시 계산된다.
  // (배치가 이 표시를 못 읽으면 다음 산정에서 조용히 사라진다)
  const manualIds = new Set(
    (
      await prisma.payrollRecord.findMany({
        where: { year, month, manualAdd: true },
        select: { employeeId: true },
      })
    ).map((r) => r.employeeId)
  );
  if (opts.manualAdd) for (const id of onlyEmployeeIds ?? []) manualIds.add(id);

  const where: any = {
    OR: [
      { active: true },
      // 해당 월에 퇴사한 직원도 그 달 급여는 계산
      {
        resignDate: {
          gte: new Date(Date.UTC(year, month - 1, 1)),
          lte: new Date(Date.UTC(year, month, 0)),
        },
      },
      ...(manualIds.size ? [{ id: { in: [...manualIds] } }] : []),
    ],
  };
  if (onlyEmployeeIds && onlyEmployeeIds.length)
    where.id = { in: onlyEmployeeIds };
  // 보수조건은 카드가 아니라 **그 달 계약**에서 읽는다 — 카드는 '오늘' 의 거울이라
  // 발효일 전에 미리 만든 계약이 빠져 있거나(김지연 9월 기준인원), 지난달 재산정에 새 조건이 들어간다.
  const emps = await employeesWithMonthTerms(
    await prisma.employee.findMany({ where }),
    year,
    month
  );
  // 휴직·휴업 — 그 달에 걸친 것만. 지급 비율과 월중 계약 가중(구간 일수)이 **같은 등록**을 봐야 한다
  const unpaidMap = await unpaidLeavesInMonth(
    emps.map((e) => e.id),
    year,
    month
  );
  // 월중 계약 갱신 대비: 이 달에 적용된 계약 조건 구간(역일수) 일괄 조회
  const segMap = await wageSegmentsFor(emps, year, month, unpaidMap);
  // 보강 사전신청 중 '실근무 확정' 된 건 → 연장/휴일/야간 시간 자동 산출
  // (완전비율제는 overtimeInputsFor 가 알아서 뺀다)
  const otMap = await overtimeInputsFor(
    year,
    month,
    emps.map((e) => e.id)
  );
  // 시급제 휴일근로(일요일·공휴일) — 저장된 일별 출퇴근 기록에서 **산정 때마다 다시 센다**.
  // 그래서 기록표를 다시 올리지 않아도 일괄 산정만 다시 누르면 반영된다.
  const holidayWorkMap = await hourlyHolidayWorkFor(emps, year, month);
  // 학생 명단 일괄 조회 — 월급+인센티브(인원 기준·매출 기준)와 완전비율제(사업소득 매출) 둘 다.
  const incEmpIds = emps
    .filter((e) => e.payScheme === "INCENTIVE" || e.payScheme === "RATIO")
    .map((e) => e.id);
  const rosterMap = new Map<number, any[]>();
  if (incEmpIds.length) {
    const rosterRows = await prisma.incentiveStudent.findMany({
      where: { employeeId: { in: incEmpIds }, year, month },
      orderBy: [{ seq: "asc" }, { id: "asc" }],
    });
    for (const r of rosterRows) {
      const arr = rosterMap.get(r.employeeId) ?? [];
      arr.push(r);
      rosterMap.set(r.employeeId, arr);
    }
  }

  // 매월 15일자 인원(학생카드에서 받아 둔 값) — 인원 산정 방식이 "매월 15일 현재 인원" 인 계약의 학생 수다
  // (lib/student-headcount.ts). 받아 오는 일은 여기서 하지 않는다 — 산정은 저장된 값만 읽는다.
  const headcountMap = new Map<string, any>();
  if (emps.some((e) => usesSnapshot15(e))) {
    const rows = await prisma.studentHeadcount.findMany({ where: { year, month } });
    for (const r of rows) headcountMap.set(r.key, r);
  }

  const results = [];
  const pendingRevenue = await pendingStudentCardRevenue(prisma,year,month,incEmpIds,true);
  for (const emp of emps) {
    const existing = await prisma.payrollRecord.findUnique({
      where: { employeeId_year_month: { employeeId: emp.id, year, month } },
    });
    // 발송(SENT)된 기록만 잠금 — 명세서 발송 전까지는 자유롭게 재계산 가능
    if (existing && existing.status === "SENT") {
      results.push(existing);
      continue;
    }
    // 확인 명단은 받았어도 매출을 건별 최종확정하기 전에는 이전 급여를 덮어쓰지 않는다.
    if (pendingRevenue.has(emp.id)) {
      if (existing) results.push(existing);
      continue;
    }

    const mInput = { ...(inputs[emp.id] ?? {}) };
    // 시간기록표로 입력된 실근로/주휴시간은 일반 재계산 시 보존 (새 값이 오면 교체)
    if (mInput.workedHours === undefined)
      mInput.workedHours = existing?.workedHours ?? null;
    if (mInput.weeklyHolidayHours === undefined)
      mInput.weeklyHolidayHours = existing?.weeklyHolidayHours ?? null;
    // 시간기록표 근거도 배치 재실행 시 보존 (새로 올리면 그때 교체)
    if (mInput.timesheet === undefined) {
      try {
        mInput.timesheet = existing?.breakdown
          ? JSON.parse(existing.breakdown)?.timesheet ?? null
          : null;
      } catch {
        mInput.timesheet = null;
      }
    }
    // 오버타임 시간: **명시 입력 > 원장(실근무 확정분) > 기존 저장값 > 0** (lib/overtime-inputs.ts).
    // 화면은 관리자가 실제로 고친 항목만 보내므로, 저장된 0 이 명시 입력으로 둔갑해
    // 나중에 확정된 원장 시간을 막는 일이 없다(김수민 8월 — 별첨에는 나오는데 지급액에는 없었다).
    const ot = otMap.get(emp.id);
    const otHours = mergeOvertimeHours(mInput as any, ot ?? null, existing);
    Object.assign(mInput, otHours);
    // 시급제는 보강 원장에서 빠지고(출퇴근 기록이 원본) 휴일근로시간은 **기록표에서** 온다 —
    // 관리자가 그 칸을 직접 고쳐 보냈으면 그 값이 이긴다(명시 입력 > 기록표 > 기존 저장값).
    const holidayWork = holidayWorkMap.get(emp.id) ?? null;
    const explicitHoliday =
      inputs[emp.id]?.holidayHours != null || inputs[emp.id]?.holidayOverHours != null;
    if (holidayWork && !explicitHoliday) {
      mInput.holidayHours = holidayWork.hours;
      mInput.holidayOverHours = holidayWork.overHours;
    }
    // 재직비율 — **시트에 오르는가**는 이 값으로만 정한다(휴직·휴업과 무관하다)
    const employedRatio = prorationRatioFor(
      year,
      month,
      emp.hireDate,
      emp.resignDate
    );
    // 그 달 재직 기간이 없으면 시트에 올리지 않는다 — 다만 관리자가 일부러 올린 건은
    // 남긴다(기본급은 일할 0% 라 0 원이고, 직접 넣은 항목만 지급된다).
    const manualAdd = manualIds.has(emp.id) && !employedInMonth(emp, year, month);
    if (employedRatio === 0 && !manualAdd) continue;
    // 지급 비율 — 재직 역일수에서 휴직·휴업 역일수를 뺀다(lib/unpaid-leave.ts).
    // 한 달을 통째로 쉬어도 재직자라 건너뛰지 않는다: 0원 행으로 남아야 세무 자료에서 사람이 사라지지 않고,
    // 상여·연차수당처럼 따로 줄 몫을 넣을 자리가 있다. 휴직·휴업이 없는 달은 재직비율 그대로다.
    const payDays = monthPayDays(
      year,
      month,
      emp.hireDate,
      emp.resignDate,
      unpaidMap.get(emp.id) ?? []
    );

    // 월중 계약 갱신 시 기본급(시급)·수당을 역일수 가중평균으로 치환
    const payInput = empToPayInput(emp);
    // 유급휴직·휴업의 원급여 — **가중하기 전에** 계약 구간별로 뽑는다(쉰 날짜의 계약 조건으로 센다.
    // 가중 평균은 '정상 급여가 나간 날' 로 낸 값이라 쉰 날의 조건이 아니다). 계약 구간에 덮이지 않은 날은
    // 그 달 조건(카드·말일 계약)으로 센다.
    const basisPieces = leaveBasisPieces(payInput, segMap.get(emp.id));
    const basisFallback = leaveWageTermsOf(payInput);
    const blend = applyMidMonthBlend(payInput, segMap.get(emp.id));

    // 휴직·휴업 — 정상 급여의 지급 비율과, 유급 구간의 지급액(유급휴직 급여·휴업수당)
    const settled = settleLeavePay(payDays, basisPieces, basisFallback);
    const unpaidMeta = unpaidLeaveMetaOf(settled);
    mInput.prorationRatio = unpaidMeta ? payDays.ratio : employedRatio;
    // 호출부가 실어 보낸 값은 쓰지 않는다 — 근거와 금액은 언제나 지금 등록된 휴직·휴업에서 다시 세운다
    mInput.unpaidLeave = unpaidMeta;
    mInput.leavePay = settled.leavePay;

    // 학생 명단은 두 갈래다 — 매출 열이 있으면 매출 기준, 없으면 회차 비례 가중 인원.
    // 매출 기준이면 그 달 매출 합계가 곧 산정 기준이므로 classRevenue 로 넣는다
    // (완전비율제의 사업소득, 월급+인센티브의 매출비율 인센티브가 같은 값을 쓴다).
    const roster = rosterMap.get(emp.id);
    const rosterStudents = roster?.length ? rosterToStudents(roster) : null;
    const rosterRevenue =
      rosterStudents && isRevenueRoster(rosterStudents)
        ? rosterStudents.reduce((a, s) => a + Math.round(s.revenue ?? 0), 0)
        : null;
    if (rosterRevenue != null) mInput.classRevenue = rosterRevenue;

    let incSummary: ReturnType<typeof summarizeIncentive> | null = null;
    // 15일자 인원으로 산정하는 계약 — 받아 둔 값이 있으면 그 숫자가 그 달의 학생 수다. 수업횟수 명단이
    // 남아 있어도(산정 방식을 바꾼 달) 쓰지 않는다. 아직 못 받았으면 비워 둔다 — 그때는 화면에서 직접
    // 넣은 학생 수(studentCount)로 산정되고, 급여 화면이 '미수신' 을 띄운다.
    // **직접 넣은 학생 수가 있으면 그 값이 이긴다**(받은 인원은 쓰지 않는다) — 환산 인원처럼 학생카드의
    // 머릿수와 다르게 세기로 한 계약을 사람이 맞출 길이 있어야 하고, 넣어 둔 값이 조용히 뒤집히면 안 된다.
    // 자동으로 돌아가려면 학생 칸을 비운다. 화면이 어느 쪽으로 산정했는지 적는다.
    const snapshotContract = usesSnapshot15(emp);
    const headcount = snapshotContract ? headcountMap.get(headcountKeyOf(emp)) ?? null : null;
    let headcountOverride: number | null = null;
    if (emp.payScheme === "INCENTIVE") {
      if (snapshotContract) {
        if (mInput.studentCount === undefined) mInput.studentCount = existing?.studentCount ?? null;
        headcountOverride = headcount && mInput.studentCount != null ? Number(mInput.studentCount) : null;
        mInput.studentUnits = headcount && headcountOverride === null ? headcount.count : null;
      } else if (rosterStudents && rosterRevenue == null) {
        incSummary = summarizeIncentive(rosterStudents, {
          threshold: payInput.incThreshold ?? 0,
          perStudent: payInput.incPerStudent ?? 0,
        });
        mInput.studentUnits = incSummary.units;
      } else if (mInput.studentUnits === undefined) {
        mInput.studentUnits = existing?.studentUnits ?? null;
      }
      // 직접 넣은 학생수·인센티브 금액도 배치 재실행 때 잃지 않는다
      // (화면은 매번 전부 보내지만, 입력 없이 API 를 부르면 0 으로 지워졌었다)
      if (mInput.studentCount === undefined)
        mInput.studentCount = existing?.studentCount ?? null;
      if (mInput.incentiveManual === undefined)
        mInput.incentiveManual = existing?.incentiveManual ?? 0;
    }
    // 매출도 마찬가지로 보존한다 — 명단이 없는 달에 강사 한 명만 지목해 재산정하면
    // (`runPayrollMonth(y, m, {}, [id])`) 화면이 보낸 값이 없어 매출이 0 으로 지워졌었다.
    if (mInput.classRevenue === undefined)
      mInput.classRevenue = existing?.classRevenue ?? null;
    // 상여·미사용연차도 같은 이유로 보존한다. 특히 **수동 추가한 퇴직자 행**은 기본급이
    // 0 원이라 이 두 칸이 지급액의 전부다 — 화면을 거치지 않는 재산정에서 지워지면
    // 정산분이 통째로 사라진다. (화면은 빈칸도 0 으로 명시해 보내므로 지우는 길은 그대로 있다)
    if (mInput.bonus === undefined) mInput.bonus = existing?.bonus ?? 0;
    if (mInput.unusedLeaveDays === undefined)
      mInput.unusedLeaveDays = existing?.unusedLeaveDays ?? 0;

    const r = computePayroll(payInput, mInput, rates, tax);

    // 공제 기본모드: 4대보험(EMPLOYEE)=MANUAL(세무사 지정값 입력),
    // 사업소득(FREELANCE)=AUTO(3.3% 기계적 계산이므로 자동)
    // 기존 레코드가 '수동인데 아무 값도 입력 안 된 프리랜서'면 AUTO 로 승격(치유)
    const untouchedFreelance =
      !!existing &&
      existing.deductMode === "MANUAL" &&
      emp.incomeType === "FREELANCE" &&
      existing.pensionD === 0 &&
      existing.employmentD === 0 &&
      existing.healthD === 0 &&
      existing.longTermD === 0 &&
      existing.incomeTaxD === 0 &&
      existing.localTaxD === 0;
    const deductMode = untouchedFreelance
      ? "AUTO"
      : existing?.deductMode ??
        (emp.incomeType === "FREELANCE" ? "AUTO" : "MANUAL");
    const fin = assembleDeductions({
      deductMode,
      auto: statutoryOf(r),
      manual: {
        pensionD: existing?.pensionD ?? 0,
        employmentD: existing?.employmentD ?? 0,
        healthD: existing?.healthD ?? 0,
        longTermD: existing?.longTermD ?? 0,
        incomeTaxD: existing?.incomeTaxD ?? 0,
        localTaxD: existing?.localTaxD ?? 0,
      },
      // 퇴직유보금은 인센티브 계약자에게 늘 자동(위탁계약은 엔진이 제외한다)
      retentionD: r.retentionD,
      // 월 정기주차 공제 = 직원 정보의 월 주차비 × 50%.
      // 이미 값이 들어 있으면(사람이 고쳤거나 앞선 기본값) 그대로 두고, 0 일 때만 기본값을 채운다 —
      // 직원 정보에 주차비를 나중에 넣어도 다음 산정에서 자동으로 반영되게 하기 위함이다.
      parkingD: existing?.parkingD || parkingDeductionOf((emp as any).parkingFee),
      expenseD: existing?.expenseD ?? 0,
      otherD: existing?.otherD ?? 0,
      // 별도 사업장 사업소득의 3.3% — 수동 공제모드여도 엔진 값을 그대로 쓴다
      bizTaxD: r.bizTaxD,
      bizLocalTaxD: r.bizLocalTaxD,
      gross: r.gross,
    });

    const data = {
      employeeId: emp.id,
      year,
      month,
      incomeType: emp.incomeType,
      payScheme: emp.payScheme,
      // 같은 RATIO 라도 위탁/근로를 기록만 보고 가를 수 있게 산정 시점 값을 새긴다
      ratioEmployee: isRatioEmployee(emp as any),
      workedHours: mInput.workedHours ?? null,
      weeklyHolidayHours: mInput.weeklyHolidayHours ?? null,
      extraHours: mInput.extraHours ?? 0,
      overtimeHours: mInput.overtimeHours ?? 0,
      nightHours: mInput.nightHours ?? 0,
      holidayHours: mInput.holidayHours ?? 0,
      holidayOverHours: mInput.holidayOverHours ?? 0,
      studentCount: mInput.studentCount ?? null,
      studentUnits: mInput.studentUnits ?? null,
      classRevenue: mInput.classRevenue ?? null,
      bonus: mInput.bonus ?? 0,
      incentiveManual: mInput.incentiveManual ?? 0,
      unusedLeaveDays: mInput.unusedLeaveDays ?? 0,
      prorationRatio: mInput.prorationRatio,
      baseP: r.baseP,
      extraP: r.extraP,
      overtimeP: r.overtimeP,
      nightP: r.nightP,
      holidayP: r.holidayP,
      weeklyHolidayP: r.weeklyHolidayP,
      positionP: r.positionP,
      mealP: r.mealP,
      carP: r.carP,
      nonCompeteP: r.nonCompeteP,
      incentiveP: r.incentiveP,
      bonusP: r.bonusP,
      leavePayP: r.leavePayP,
      unusedLeaveP: r.unusedLeaveP,
      gross: r.gross,
      bizIncomeP: r.bizIncomeP,
      deductMode,
      ...fin,
      hourlyWage: r.hourlyWage,
      // 배치 재실행 시 기타공제 세부 항목 보존 (합계 otherD 는 fin 에서 보존됨)
      otherItems: existing?.otherItems ?? null,
      breakdown: JSON.stringify({
        notes: [
          ...(blend ? [blend.note] : []),
          ...r.notes,
          // 비율 지급인데 원급여를 낼 수 없어 0원이 된 휴직·휴업 — 조용히 0원이 나가지 않게 근거에 남긴다
          // (급여 화면이 같은 판정으로 그 행에 띄운다)
          ...(leaveZeroBasis(unpaidMeta) ? [LEAVE_ZERO_BASIS_NOTE] : []),
        ],
        taxableGross: r.taxableGross,
        // 명세서 '기본급 산출 근거' 표기용: 이 달 계산에 실제 사용된 기본급(시급)과
        // 월중 계약변경 가중 내역
        baseApplied: payInput.baseWage,
        blend: blend?.info ?? null,
        // 수습기간 급여 — 이 달에 수습 급여로 정상 급여가 나간 날이 있으면 그 근거(금액·기간·일수). 명세서·급여 화면·
        // 세무 자료가 '왜 계약의 원래 급여와 다른가' 를 다시 짓지 않고 이 값을 적는다. 없는 달은 키가 없다.
        ...(segMap.get(emp.id)?.probation ? { probation: segMap.get(emp.id)!.probation } : {}),
        // 포괄임금 약정시간 — 명세서에 '계약서 어느 항목이 얼마인지' 를 그대로 비추기 위함
        fixed:
          payInput.fixedOtHours || payInput.fixedNightHours
            ? {
                baseHours: payInput.fixedBaseHours ?? null,
                otHours: payInput.fixedOtHours ?? null,
                nightHours: payInput.fixedNightHours ?? null,
              }
            : null,
        // 위탁 경업금지 보상금 근거 — 명세서 각주가 '매출 × 비율 = 보상금' 을 그대로 적는다
        nonCompete:
          payInput.payScheme === "RATIO" && (payInput.nonCompeteRatio ?? 0) > 0 && r.nonCompeteP
            ? { ratio: payInput.nonCompeteRatio, revenue: mInput.classRevenue ?? 0 }
            : null,
        // 근로소득 상한(비율제 근로계약) — 그 달 실제로 가른 기준. 명세서·사업소득 지급명세서·산정 내역서가
        // '상한 X원(보상금 포함 여부)' 을 다시 짓지 않고 이 값을 적는다 — 나중에 계약이 바뀌어도 그 달 기준이 남는다
        wageCap:
          r.bizIncomeP > 0
            ? { cap: payInput.ratioWageCap ?? null, withNonCompete: (r.nonCompeteP ?? 0) > 0 }
            : null,
        // 회사 설정에 따라 보상금을 자동 공제 기준에서 제외했는지 기록한다.
        // 문서의 항목명·판관비 분류와는 별개인 내부 산정 이력이다.
        ...(r.nonCompeteNonTaxP > 0 ? { nonCompeteNonTax: true } : {}),
        // 비율제 근로계약의 그 달 비율급 전체(식대·차량유지비와 별도 사업장 몫을 가르기 전) — 기록의 baseP 는
        // 비과세분을 뗀 나머지라, 명세서가 '이 달 비율급 X원' 을 적을 때 이 값을 쓴다. **이 값이 있는 기록은
        // 식대가 비율급 안에 든 기록**이다(v1.58.2 부터. 그 전 기록은 식대를 비율급 위에 얹었다 — ratioPayTotalOf)
        // `hourlyBase`·`hourlyHours` — 통상시급의 분자(그 달 이 회사가 지급하는 금액: 비율급[식대 포함] + 경업금지
        // 보상금)와 분모(월 환산시간). 명세서가 「통상시급 = X원 ÷ N시간」을 다시 짓지 않고 이 값을 적는다
        ratioPay:
          r.ratioPayTotal != null
            ? {
                total: r.ratioPayTotal,
                ...(r.ratioHourlyBasis
                  ? { hourlyBase: r.ratioHourlyBasis.wage, hourlyHours: r.ratioHourlyBasis.hours }
                  : {}),
              }
            : null,
        // 휴직·휴업 근거 — **이 달 산정에 실제로 쓴** 일수·기간, 그리고 유급 구간의 원급여·비율·지급액.
        // 명세서·세무 자료·화면이 지금의 등록이 아니라 이 값을 적고, 급여 화면은 이 값과 지금 등록을 견줘
        // 「다시 산정 필요」를 띄운다. 휴직·휴업이 없는 달은 키를 두지 않는다(그런 기록은 예전과 같은 모양이다).
        // 키 이름이 unpaidLeave 인 것은 v1.63(무급휴직만 있던 때)의 기록을 그대로 읽기 위해서다
        ...(unpaidMeta ? { unpaidLeave: unpaidMeta } : {}),
        // 시간기록표 근거 — 명세서의 체류/휴게/순 근로/연차 구분 표기용
        timesheet: mInput.timesheet ?? null,
        // 시급제 휴일근로 근거(날짜별) — 명세서가 어느 날 몇 시간에 가산이 붙었는지 적는다
        holidayWork: holidayWork && !explicitHoliday && holidayWork.days.length ? holidayWork : null,
        // 보강 오버타임 산정 내역 — 명세서 첨부 '오버타임 산정 내역서' 가 이걸 그대로 쓴다.
        // **원장 시간을 그대로 산정에 썼을 때만** 남긴다 — 관리자가 시간을 직접 고쳐
        // 원장과 다르게 산정한 달에 원장 내역서를 붙이면 별첨과 지급액이 어긋난 문서가 나간다.
        overtime: ledgerApplied(otHours, ot ?? null) && ot?.detail?.length
          ? {
              extraHours: ot.extraHours,
              overtimeHours: ot.overtimeHours,
              holidayHours: ot.holidayHours,
              holidayOverHours: ot.holidayOverHours,
              nightHours: ot.nightHours,
              lines: ot.detail,
              excluded: ot.excluded,
            }
          : null,
        // 구간표로 산정한 달의 근거(센 인원·든 구간·금액) — 명세서가 다시 계산하지 않고 이 값을 적는다
        incentiveTier: r.incentiveTier ?? null,
        // 15일자 인원으로 산정한 달 — 무엇의 인원을 언제 기준으로 받았는지. 못 받은 달은 received=false 로 남긴다
        // (그 달은 직접 넣은 학생 수로 산정된 것이다 — 화면이 '미수신' 을 띄우는 근거).
        headcount: snapshotContract
          ? headcount
            ? {
                received: true,
                scope: snapshotScopeOf(emp as any),
                asOf: headcount.asOf,
                count: headcount.count,
                found: headcount.found,
                fetchedAt: headcount.fetchedAt,
                basis: headcount.basis,
                // 직접 넣은 학생 수로 산정했으면 그 값 — 받은 인원(count)은 쓰이지 않았다
                ...(headcountOverride !== null ? { override: headcountOverride } : {}),
              }
            : { received: false, scope: snapshotScopeOf(emp as any) }
          : null,
        // 인센티브 명단 산정 요약 (상세는 IncentiveStudent 테이블)
        incentive: incSummary
          ? {
              threshold: incSummary.threshold,
              perStudent: incSummary.perStudent,
              perSession: incSummary.perSession,
              standardSessions: incSummary.standardSessions,
              units: incSummary.units,
              over: incSummary.over,
              amount: incSummary.amount,
              fullCount: incSummary.fullCount,
              partialCount: incSummary.partialCount,
              totalCount: incSummary.totalCount,
            }
          : null,
      }),
      status: "DRAFT",
      manualAdd,
    };

    const rec = await prisma.payrollRecord.upsert({
      where: { employeeId_year_month: { employeeId: emp.id, year, month } },
      update: data,
      create: data,
    });
    results.push(rec);
  }

  // 전체 산정일 때만 훑는다 — 한 사람만 지목해 저장했는데 남의 행이 사라지면
  // 무슨 일이 일어난 건지 알 수 없다.
  const plan =
    onlyEmployeeIds && onlyEmployeeIds.length
      ? { remove: [], locked: [], kept: [] }
      : await pruneResignedFromSheet(year, month);

  return { records: results, plan };
}

/**
 * 그 달 시트에서 **재직 기간이 없는 기록을 내린다**(전월 자 퇴직자·미입사자).
 *
 * - 발송(SENT)된 기록은 건드리지 않는다 — 명세서가 이미 직원에게 갔으므로
 *   사유를 남기는 '발송 잠금 해제' 를 거쳐야 한다. 대신 결과에 실어 알린다.
 * - 관리자가 올린 기록(`manualAdd`)은 그대로 둔다.
 * - **지운 금액을 작업 이력에 남긴다** — 퇴직일 오타 하나로 공제 입력값까지
 *   사라지므로, 무엇이 얼마짜리였는지 사람이 되짚을 수 있어야 한다.
 */
export async function pruneResignedFromSheet(
  year: number,
  month: number
): Promise<SheetCleanupPlan> {
  const records = await prisma.payrollRecord.findMany({
    where: { year, month },
    include: { employee: { select: { id: true, name: true, hireDate: true, resignDate: true } } },
  });
  const plan = planSheetCleanup(
    records.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      status: r.status,
      manualAdd: r.manualAdd,
      gross: r.gross,
      net: r.net,
    })),
    records.map((r) => r.employee),
    year,
    month
  );
  if (!plan.remove.length) return plan;

  await prisma.payrollRecord.deleteMany({
    where: { id: { in: plan.remove.map((e) => e.recordId) } },
  });
  await logActivity({
    action: "PAYROLL_PRUNE",
    target: `${year}-${String(month).padStart(2, "0")}`,
    summary:
      `${year}년 ${month}월 급여 시트에서 재직 기간이 없는 ${plan.remove.length}명을 제외했습니다. ` +
      plan.remove.map((e) => e.name).join(", "),
    meta: { removed: plan.remove },
  });
  return plan;
}

export interface OtherDeductItem {
  name: string;
  amount: number;
}

export interface DeductionPatch {
  deductMode?: "MANUAL" | "AUTO";
  pensionD?: number;
  employmentD?: number;
  healthD?: number;
  longTermD?: number;
  incomeTaxD?: number;
  localTaxD?: number;
  retentionD?: number;
  parkingD?: number;
  expenseD?: number;
  otherD?: number;
  /** 기타공제 세부 항목 — 전달 시 otherD 는 항목 합계로 자동 산출 */
  otherItems?: OtherDeductItem[];
}

/**
 * 발송 잠금 해제 — 이미 보낸 명세서에 잘못이 드러났을 때 되돌린다.
 *
 * 발송(SENT)은 되돌리기 어려운 작업이라 잠가 두지만, 실무에서 정정은 생긴다.
 * 잠근 채로 두면 고칠 길이 아예 없어 DB 를 직접 만지게 되고 그러면 기록이 남지 않는다.
 * 그래서 **사유를 반드시 받고** 감사기록을 남긴 뒤 DRAFT 로 되돌린다.
 *
 * 되돌려도 **직원 메일함의 옛 명세서는 사라지지 않는다** — 그래서 정정 차수
 * (`reissueCount`)를 올려 두고, 다시 보낸 명세서에 '정정 발급' 과 최초 발급일을 찍는다.
 * 어느 것이 최종본인지 문서에 드러나야 하기 때문(근로기준법 §48 교부).
 */
export async function unlockPayroll(payrollId: number, reason: string) {
  const rec = await prisma.payrollRecord.findUnique({
    where: { id: payrollId },
    include: { employee: true },
  });
  if (!rec) throw new Error("급여기록 없음");
  if (rec.status !== "SENT") throw new Error("발송 완료된 기록만 잠금을 해제할 수 있습니다");
  const why = reason.trim();
  if (why.length < 2) throw new Error("잠금 해제 사유를 남겨야 합니다");

  return prisma.payrollRecord.update({
    where: { id: payrollId },
    data: {
      status: "DRAFT",
      // 최초 발송 시각은 한 번만 새긴다 — emailedAt 은 다시 보낼 때마다 덮인다
      firstSentAt: rec.firstSentAt ?? rec.emailedAt,
      reissueCount: rec.reissueCount + 1,
      unlockReason: why,
    },
  });
}

/** 공제 편집 저장: 모드 전환/수동값/자체공제 반영 후 합계·실수령 재계산 */
export async function updateDeductions(payrollId: number, patch: DeductionPatch) {
  const rec = await prisma.payrollRecord.findUnique({
    where: { id: payrollId },
    include: { employee: true },
  });
  if (!rec) throw new Error("급여기록 없음");
  if (rec.status === "SENT") throw new Error("발송 완료된 기록은 수정할 수 없습니다");

  const deductMode = patch.deductMode ?? (rec.deductMode as "MANUAL" | "AUTO");

  // AUTO 모드면 법정공제를 엔진으로 재산출 (저장된 월 입력값 사용)
  let auto = statutoryOf(rec);
  let retentionAuto = rec.retentionD;
  let breakdownFixed: string | null | undefined = undefined; // undefined = 변경 없음
  if (deductMode === "AUTO") {
    const [rates, tax] = await Promise.all([getActiveRates(), getTaxTable()]);
    // 월중 계약 갱신이 있었던 달이면 동일한 가중 조건으로 재산출.
    // 휴직·휴업은 **이 기록을 산정할 때 쓴 것**을 넘긴다 — 저장된 지급 비율(prorationRatio)과 짝이 맞아야 한다.
    // 그 사이 등록이 바뀌었다면 급여 화면이 「다시 산정 필요」로 따로 알린다.
    // 보수조건은 카드가 아니라 **그 달 계약**에서 읽는다(runPayrollMonth 와 같은 길) — 구간표처럼 카드에 거울이
    // 없는 조건은 카드로는 아예 안 보이고, 그대로 재산출하면 인센티브가 0 이 되어 공제·유보금이 덜 잡힌다.
    const [monthEmp] = await employeesWithMonthTerms([rec.employee], rec.year, rec.month);
    const payInput = empToPayInput(monthEmp);
    const unpaidMeta = readUnpaidLeaveMeta(rec.breakdown);
    const segMap = await wageSegmentsFor(
      [rec.employee],
      rec.year,
      rec.month,
      new Map([[rec.employeeId, spansFromMeta(unpaidMeta)]])
    );
    applyMidMonthBlend(payInput, segMap.get(rec.employeeId));
    const r = computePayroll(
      payInput,
      {
        workedHours: rec.workedHours,
        weeklyHolidayHours: rec.weeklyHolidayHours,
        extraHours: rec.extraHours,
        overtimeHours: rec.overtimeHours,
        nightHours: rec.nightHours,
        holidayHours: rec.holidayHours,
        // 휴일 8시간 초과분·명단 기반 가중 인원도 산정 때와 같이 넘긴다 — 빠지면 재산출한 과세 급여가
        // 저장된 지급액보다 적어져 자동 공제가 덜 떼인다
        holidayOverHours: rec.holidayOverHours,
        studentCount: rec.studentCount,
        studentUnits: rec.studentUnits,
        classRevenue: rec.classRevenue,
        bonus: rec.bonus,
        incentiveManual: rec.incentiveManual,
        unusedLeaveDays: rec.unusedLeaveDays,
        prorationRatio: rec.prorationRatio,
        unpaidLeave: unpaidMeta,
        // 유급휴직 급여·휴업수당은 **산정 때 정한 금액**을 그대로 — 여기서 다시 정하면 그 사이 바뀐
        // 등록·계약으로 저장된 지급액과 다른 금액에서 공제가 나온다
        leavePay: rec.leavePayP,
      },
      rates,
      tax
    );
    auto = statutoryOf(r);
    retentionAuto = r.retentionD;
    // 방금 재산출한 방식(경업금지 보상금 비과세 처리 여부)을 기록의 표시에 맞춘다 — 일괄 산정 뒤에 설정을
    // 바꾸고 이 행만 자동 계산으로 돌리면 공제는 새 방식인데 명세서 라벨은 옛 방식으로 남는다
    breakdownFixed = withNonCompeteNonTax(rec.breakdown, r.nonCompeteNonTaxP > 0);
  }

  const num = (v: number | undefined, fallback: number) =>
    v == null || isNaN(v) ? fallback : Math.round(v);

  // 기타공제 세부 항목: 전달되면 정제 후 합계를 otherD 로 사용
  let otherItemsJson: string | null | undefined = undefined; // undefined = 변경 없음
  let otherDVal = num(patch.otherD, rec.otherD);
  if (patch.otherItems !== undefined) {
    const items = (patch.otherItems ?? [])
      .map((it) => ({
        name: String(it?.name ?? "").trim(),
        amount: Math.round(Number(it?.amount) || 0),
      }))
      .filter((it) => it.name !== "" || it.amount !== 0);
    otherItemsJson = items.length ? JSON.stringify(items) : null;
    otherDVal = items.reduce((a, it) => a + it.amount, 0);
  }

  const fin = assembleDeductions({
    deductMode,
    auto,
    manual: {
      pensionD: num(patch.pensionD, rec.pensionD),
      employmentD: num(patch.employmentD, rec.employmentD),
      healthD: num(patch.healthD, rec.healthD),
      longTermD: num(patch.longTermD, rec.longTermD),
      incomeTaxD: num(patch.incomeTaxD, rec.incomeTaxD),
      localTaxD: num(patch.localTaxD, rec.localTaxD),
    },
    retentionD: num(patch.retentionD, retentionAuto),
    parkingD: num(patch.parkingD, rec.parkingD),
    expenseD: num(patch.expenseD, rec.expenseD),
    otherD: otherDVal,
    // 별도 사업장 사업소득의 원천징수는 산정 때 정해진 값 그대로(공제 편집 대상이 아니다)
    bizTaxD: rec.bizTaxD,
    bizLocalTaxD: rec.bizLocalTaxD,
    gross: rec.gross,
  });

  return prisma.payrollRecord.update({
    where: { id: payrollId },
    data: {
      deductMode,
      ...fin,
      ...(otherItemsJson !== undefined ? { otherItems: otherItemsJson } : {}),
      ...(typeof breakdownFixed === "string" && breakdownFixed !== rec.breakdown ? { breakdown: breakdownFixed } : {}),
    },
  });
}
