// 수습기간 급여 — 수습기간의 급여를 그 계약의 '원래 급여' 와 다르게 정한 계약 (순수 함수, 화면에서도 쓴다)
//
// 2026-12 요청(v1.83.0): 「수습기간에 급여가 원래 급여와 다른 조건으로 계약한 경우가 있으므로 해당 내용을
// 초기계약서에 반영할 수 있게」. 그 전에는 근로계약서 제1조가 「수습기간 중 급여는 100% 지급한다」로 고정이었고
// 급여도 수습과 무관하게 산정했다 — 수습 급여를 다르게 정한 사람은 계약서가 사실과 달랐고, 급여는 손으로 맞춰야 했다.
//
// **계약에 금액 하나를 더 적는다**(`Contract.probationWage`) — 수습기간 중의 월 급여 총액(월급제·월급+인센티브) 또는
// 시급(시급제). `baseWage` 의 짝이라 **같은 기준**이다(월급제는 식대·차량유지비·경업금지 보상금을 포함한 총액, 직책수당
// 제외). 비워 두면 수습기간에도 같은 급여(예전 그대로)다.
//  · **비율(%)로 받지 않고 금액으로 받는다.** 「90%」는 무엇의 90% 인지(총액·기본급·식대 포함 여부·직책수당)가 갈려
//    계약서만 보고 금액을 알 수 없다. 금액을 적으면 근로기준법 §17(임금의 구성항목·계산방법 서면 명시)이 요구하는
//    대로 계약서에 그 금액과 구성항목이 그대로 찍힌다. 화면은 90%·80%·70% 를 눌러 금액을 채울 수 있게만 한다.
//  · 식대·차량유지비·경업금지 보상금·포괄임금 약정시간·직책수당·인센티브 조건은 **그대로**다 — 달라지는 것은 총액(시급)
//    하나이고, 그 총액을 같은 함수(`inclusiveWageBreakdown`)로 다시 분해한다. 그래서 수습기간에는 통상시급도 그만큼 다르다.
//
// **수습기간이 끝나면 저절로 원래 급여로 넘어간다.** 계약을 새로 쓰지 않는다 — 보수조건을 날짜로 읽는 자리(급여의 그 달
// 조건·월중 구간·직원 카드 거울·퇴직급여 추산)가 그 계약을 **'수습 구간' 과 '수습 뒤 구간' 두 줄로 펴서**
// (`expandProbationPay`) 읽는다. 월중에 조건이 바뀌는 계약 갱신과 같은 길을 타므로, 수습이 한 달의 중간에 끝나면
// 그 달 급여는 역일수로 가중된다(11/6 개시 · 3개월 → 2/5 까지 수습 급여, 2/6 부터 원래 급여 → 2월은 5일 + 23일).
//  · 수습 마지막 날은 계약서 제1조·수습 종료 알림과 **같은 날**이다(`probationEndYmd` — 민법 §160).
//  · 계약이 수습 종료 전에 끝나거나 뒤 계약이 먼저 시작하면 '수습 뒤 구간' 은 생기지 않는다.
//  · ⚠ **펼친 목록은 보수조건을 읽을 때만 쓴다.** 계약 이력 화면·계약서 발급·재계약 알림·기간 정리(normalizeContractTimeline)
//    는 실제 계약 한 줄을 그대로 본다 — 펼친 줄을 넘기면 계약이 둘로 보인다.
//
// **대상은 수습이 있는 월급제·월급+인센티브·시급제 근로계약**이다(`probationWageApplies`).
//  · 위탁계약에는 수습이 없다. 완전비율제(근로계약 포함)는 매출 × 비율이라 정해 둘 '월 급여' 가 없다 — 수습기간의
//    비율을 다르게 두는 계약은 아직 지원하지 않는다(필요하면 비율 칸을 따로 만들어야 한다).
//  · 수습을 끄거나 대상이 아닌 계약으로 바꾸면 저장할 때 값을 지운다(`resolveProbationWage`).
//
// ⚠ **최저임금.** 수습기간의 임금도 최저임금 이상이어야 한다. 최저임금의 90% 까지 낮출 수 있는 것은 **1년 이상의 기간을
// 정한 근로계약**에서 **수습을 시작한 날부터 3개월 이내**이고 **단순노무업무(고용노동부 고시 직종)가 아닌** 경우뿐이다
// (최저임금법 §5② · 시행령 §3 — 2026-12 검색 인용으로 확인했고 법령 원문 페이지는 대조하지 못했다). 1년 미만 기간제
// 계약·3개월을 넘는 수습 구간은 100% 다. **최저임금 값은 코드에 두지 않는다**(해마다 바뀐다) — 화면이 비교용 시간당
// 임금을 보여 주고 규칙을 적는다(`PROBATION_WAGE_MIN_NOTE`). 막지는 않는다.
// ⚠ **이미 서명한 계약서.** 지금까지 뽑은 근로계약서는 「수습기간 중 급여는 100% 지급한다」고 적혀 있다. 서명이 끝난
// 계약에 이 값을 넣으면 다시 뽑는 계약서가 서명본과 달라지고, 서명본대로라면 100% 가 약정 임금이다 — 덜 주면 차액이
// 미지급 임금이 된다. 실제로 다르게 합의한 계약에만 넣고, 그 합의가 적힌 서명본을 계약 카드에 올려 둔다.

import { isContractorContract, type ScheduleDay } from "./constants";
import { computeWeeklyHours, inclusiveWageBreakdown, WEEKS_PER_MONTH } from "./payroll";
import { probationEndYmd } from "./probation";

/* ───────────── 대상 판정 ───────────── */

export interface ProbationPayShape {
  /** 계약의 급여형태 (MONTHLY | INCENTIVE | HOURLY | RATIO) */
  payScheme?: string | null;
  isContractor?: boolean | null;
  /** 비율제 근로계약 — 위탁 판정(isContractorContract)에 함께 넘긴다 */
  ratioEmployee?: boolean | null;
  /** 그 계약에 수습 조항이 있는가 */
  isProbation?: boolean | null;
}

/**
 * 수습기간 급여를 따로 둘 수 있는 계약인가 — **수습이 있는 월급제·월급+인센티브·시급제 근로계약**.
 * 화면이 칸을 보이는 자리·서버가 값을 남기는 자리·계약서가 문구를 적는 자리가 모두 이 함수다.
 */
export function probationWageApplies(c: ProbationPayShape): boolean {
  if (!c.isProbation) return false;
  if (isContractorContract(c)) return false; // 위탁에는 수습이 없다(완전비율제 위탁 포함)
  return c.payScheme === "MONTHLY" || c.payScheme === "INCENTIVE" || c.payScheme === "HOURLY";
}

/** 월급제 계열인가 — 금액이 '월 급여 총액' 이다(시급제는 '시급') */
const isMonthlyScheme = (payScheme?: string | null) => payScheme === "MONTHLY" || payScheme === "INCENTIVE";

/** 칸·문서에 적는 이름 — 급여형태에 따라 「수습기간 월 급여 총액」/「수습기간 시급」 */
export function probationWageLabel(payScheme?: string | null): string {
  return payScheme === "HOURLY" ? "수습기간 시급" : "수습기간 월 급여 총액";
}

/**
 * 저장할 값으로 다듬는다 — 대상이 아니면 null, 빈칸·0 도 null(수습기간에도 같은 급여).
 * 음수·숫자 아님은 `probationWageError` 가 먼저 거른다.
 */
export function normalizeProbationWage(v: unknown, applies: boolean): number | null {
  if (!applies || v === "" || v == null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/* ───────────── 입력 검사·미리보기 ───────────── */

/** 수습기간 급여의 검사·미리보기에 쓰는 계약 조건 — 수습기간에도 그대로인 값들 */
export interface ProbationWageTerms {
  payScheme: string;
  /** 원래 급여 — 월급제·인센티브는 월 급여 총액, 시급제는 시급 */
  baseWage: number;
  positionAllow?: number | null;
  mealAllow?: number | null;
  carAllow?: number | null;
  /** 경업금지 보상금(월) — 총액 안에서 떼는 몫. 수습기간에도 같은 금액이다 */
  nonCompetePay?: number | null;
  fixedBaseHours?: number | null;
  fixedOtHours?: number | null;
  fixedNightHours?: number | null;
  /** 직원 근로시간표 — 기본급 산정시간을 따로 안 적은 계약은 여기서 환산한다(엔진과 같다) */
  schedule: ScheduleDay[];
}

/** 엔진(computePayroll)·계약서와 같은 기본급 산정시간 */
function baseHoursOf(t: ProbationWageTerms): number {
  if (t.fixedBaseHours && t.fixedBaseHours > 0) return t.fixedBaseHours;
  const { weeklyContractual, weeklyHoliday } = computeWeeklyHours(t.schedule);
  const std = Math.max(weeklyContractual + weeklyHoliday, 0) * WEEKS_PER_MONTH;
  return std > 0 ? std : 209;
}

export interface ProbationWagePreview {
  /** 수습기간 급여(월 급여 총액 또는 시급) */
  wage: number;
  /** 원래 급여 대비 비율(%) — 소수 첫째 자리까지. 원래 급여가 0 이면 null */
  percent: number | null;
  /** 원래 급여보다 높다 — 막지는 않고 화면이 알린다 */
  higher: boolean;
  /**
   * 월급제·인센티브만 — 수습기간 월 급여 총액을 **급여 엔진과 같은 함수**로 분해한 임금 항목.
   * 계약서 제4조의 수습기간 줄·명세서와 원 단위까지 같다. 시급제는 null.
   */
  monthly: {
    baseHours: number;
    basePay: number;
    overtimePay: number;
    nightPay: number;
    otHours: number;
    nightHours: number;
    mealAllow: number;
    carAllow: number;
    nonCompetePay: number;
    positionAllow: number;
    /** 기준급여 꼴 = 수습기간 월 급여 총액 + 직책수당 (계약서 ① 의 기준급여와 같은 꼴) */
    total: number;
    /** 수습기간의 통상시급 */
    hourlyWage: number;
    /** 원래 급여의 통상시급 */
    hourlyRegular: number;
    hasFixed: boolean;
    /** 떼고 남는 기본급이 없다 — 입력 검사가 거른다 */
    short: boolean;
    /**
     * 최저임금 비교용 시간당 임금 = (기본급 + 직책수당 + 식대 + 차량유지비) ÷ 기본급 산정시간.
     * 약정 시간외·야간수당과 경업금지 보상금은 넣지 않는다(lib/non-compete.ts 의 같은 값과 같은 식).
     */
    minWageHourly: number;
  } | null;
}

/** 수습기간 급여를 넣었을 때의 모습 — 계약 폼 미리보기·입력 검사·계약서가 같은 값을 본다 */
export function probationWagePreview(t: ProbationWageTerms, wage: number): ProbationWagePreview {
  const w = Math.max(Math.round(wage || 0), 0);
  const regular = Math.max(Math.round(t.baseWage || 0), 0);
  const percent = regular > 0 ? Math.round((w / regular) * 1000) / 10 : null;
  if (!isMonthlyScheme(t.payScheme)) return { wage: w, percent, higher: w > regular, monthly: null };

  const baseHours = baseHoursOf(t);
  const shared = {
    mealAllow: t.mealAllow ?? 0,
    carAllow: t.carAllow ?? 0,
    baseHours,
    otHours: t.fixedOtHours,
    nightHours: t.fixedNightHours,
    nonCompetePay: t.nonCompetePay ?? 0,
  };
  const iw = inclusiveWageBreakdown({ ...shared, baseWage: w });
  const reg = inclusiveWageBreakdown({ ...shared, baseWage: regular });
  const positionAllow = Math.max(t.positionAllow ?? 0, 0);
  const minWageBase = iw.basePay + positionAllow + (t.mealAllow ?? 0) + (t.carAllow ?? 0);
  return {
    wage: w,
    percent,
    higher: w > regular,
    monthly: {
      baseHours,
      basePay: iw.basePay,
      overtimePay: iw.overtimePay,
      nightPay: iw.nightPay,
      otHours: iw.otHours,
      nightHours: iw.nightHours,
      mealAllow: t.mealAllow ?? 0,
      carAllow: t.carAllow ?? 0,
      nonCompetePay: iw.nonCompetePay,
      positionAllow,
      total: w + positionAllow,
      hourlyWage: iw.hourlyWage,
      hourlyRegular: reg.hourlyWage,
      hasFixed: iw.hasFixed,
      // 보상금이 잘렸거나(남는 몫이 모자람) 기본급이 0 이하 — 수습 급여가 총액 안의 고정 몫을 못 덮는다
      short: iw.nonCompeteCapped || iw.basePay <= 0,
      minWageHourly: baseHours > 0 ? Math.round(minWageBase / baseHours) : 0,
    },
  };
}

/** 월 급여 총액으로 보기엔 너무 작은 값 — 시급이나 만원 단위로 잘못 적은 것(4대보험 기준 월 급여 총액과 같은 기준) */
const MONTHLY_MIN = 100_000;
/** 시급으로 보기엔 너무 큰 값 — 월 급여를 시급 칸에 적은 것 */
const HOURLY_MAX = 100_000;

/**
 * 입력 검사 — 문제가 있으면 화면에 띄울 문구, 없으면 null. 화면과 서버가 같은 함수를 쓴다.
 * 비어 있으면 통과(수습기간에도 같은 급여). 원래 급여보다 **높은 값은 막지 않는다**(화면이 알린다).
 */
export function probationWageError(t: ProbationWageTerms, wage: unknown): string | null {
  if (wage === "" || wage == null) return null;
  const n = Number(wage);
  const label = probationWageLabel(t.payScheme);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return `${label}은 1원 이상의 금액(원)으로 넣어 주세요.`;
  const regular = Math.round(t.baseWage || 0);
  if (n === regular)
    return `${label}이 원래 ${t.payScheme === "HOURLY" ? "시급" : "월 급여 총액"}과 같습니다 — 수습기간에도 같은 급여면 비워 두세요.`;
  if (!isMonthlyScheme(t.payScheme)) {
    if (n >= HOURLY_MAX)
      return `수습기간 시급(${n.toLocaleString()}원)이 시급으로 보기에 너무 큽니다 — 시간당 금액으로 넣어 주세요.`;
    return null;
  }
  if (n < MONTHLY_MIN)
    return `수습기간 월 급여 총액(${n.toLocaleString()}원)이 너무 작습니다 — 한 달 금액(원)으로 넣어 주세요.`;
  const p = probationWagePreview(t, n);
  if (p.monthly?.short) {
    const carved = [
      (t.mealAllow ?? 0) > 0 ? "식대" : "",
      (t.carAllow ?? 0) > 0 ? "차량유지비" : "",
      (t.fixedOtHours ?? 0) > 0 || (t.fixedNightHours ?? 0) > 0 ? "약정 시간외·야간수당" : "",
      (t.nonCompetePay ?? 0) > 0 ? "경업금지 보상금" : "",
    ].filter(Boolean);
    const what = carved.join("·") || "고정 항목";
    // 조사 — 마지막 글자에 받침이 있으면 '을', 없으면 '를'(식대를 · 보상금을)
    const last = what.charCodeAt(what.length - 1);
    const josa = last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 === 0 ? "를" : "을";
    return (
      `수습기간 월 급여 총액(${n.toLocaleString()}원)에서 ${what}${josa} 떼면 기본급이 남지 않습니다 — ` +
      `수습기간에도 식대·보상금 등은 같은 금액이라 그보다 큰 금액이어야 합니다.`
    );
  }
  return null;
}

/**
 * 계약을 저장할 때(API) 수습기간 급여를 정하고 검사한다 — 직원 등록·신규 계약·조건 수정이 같은 규칙을 쓴다.
 *  · `raw` 가 undefined(요청에 없음)면 `fallback`(조건 수정 = 저장값, 새 계약 = null)을 쓴다.
 *  · 대상이 아닌 계약(수습 없음·위탁·완전비율제)이면 남은 값을 지운다(null).
 *  · 검사에 걸리면 error. **수습기간 급여를 그대로 두고 원래 급여만 고친 수정도 다시 본다** — 둘이 같아지거나
 *    떼고 남는 기본급이 없어질 수 있다.
 */
export function resolveProbationWage(args: {
  raw: unknown;
  fallback: number | null | undefined;
  shape: ProbationPayShape;
  terms: ProbationWageTerms;
}): { value: number | null; error: string | null } {
  if (!probationWageApplies(args.shape)) return { value: null, error: null };
  const candidate = args.raw === undefined ? args.fallback : args.raw;
  const error = probationWageError(args.terms, candidate);
  if (error) return { value: null, error };
  return { value: normalizeProbationWage(candidate, true), error: null };
}

/* ───────────── 계약 → 수습 구간 ───────────── */

/** 수습기간 급여를 읽는 데 필요한 계약의 모양 (Prisma Contract 가 그대로 들어온다) */
export interface ProbationPayContract {
  id?: number;
  startDate: Date;
  endDate?: Date | null;
  templateKey: string;
  baseWage: number;
  isContractor?: boolean | null;
  ratioEmployee?: boolean | null;
  isProbation?: boolean | null;
  probationMonths?: number | null;
  probationWage?: number | null;
}

const DAY = 86400000;
const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
const dateOf = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const dayStart = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

/** 그 계약에 걸린 수습기간 급여 — 없으면(또는 원래 급여와 같으면) null */
export interface ProbationPayTerms {
  /** 수습기간 급여(월 급여 총액 또는 시급) */
  wage: number;
  /** 원래 급여 */
  regular: number;
  /** 수습 첫날 = 계약 시작일 (YYYY-MM-DD) */
  from: string;
  /** 수습 마지막 날 — 계약서 제1조·수습 종료 알림과 같은 날(민법 §160) */
  endYmd: string;
  /** 수습기간 급여가 실제로 적용되는 마지막 날 — 계약이 수습 종료 전에 끝나면 계약 종료일 */
  to: string;
}

/**
 * 계약의 수습기간 급여와 그 기간. 대상이 아닌 계약(수습 없음·위탁·완전비율제)에 남은 값은 쓰지 않는다 —
 * 저장할 때 지우지만(`resolveProbationWage`), 읽는 쪽도 같은 판정으로 다시 거른다.
 */
export function probationPayOf(c: ProbationPayContract): ProbationPayTerms | null {
  const wage = Math.round(c.probationWage ?? 0);
  if (!(wage > 0) || !c.isProbation) return null;
  if (c.templateKey === "RATIO" || c.isContractor === true) return null;
  if (wage === c.baseWage) return null; // 다르지 않으면 가를 것이 없다
  const from = ymdOf(c.startDate);
  const endYmd = probationEndYmd(from, c.probationMonths ?? 0);
  if (!endYmd) return null;
  const contractEnd = c.endDate ? ymdOf(c.endDate) : null;
  return { wage, regular: c.baseWage, from, endYmd, to: contractEnd && contractEnd < endYmd ? contractEnd : endYmd };
}

/** 그 날짜(YYYY-MM-DD)에 이 계약의 수습기간 급여가 적용되는가 — 화면의 「수습 급여 적용 중」 표시용 */
export function probationPayOn(c: ProbationPayContract, ymd: string): ProbationPayTerms | null {
  const p = probationPayOf(c);
  return p && p.from <= ymd && ymd <= p.to ? p : null;
}

/** 펼친 줄에 붙는 표시 — 어느 구간인지와 그 계약의 수습기간 급여 */
export interface ProbationPayMark extends ProbationPayTerms {
  phase: "PROBATION" | "AFTER";
}

/**
 * 수습기간 급여가 따로 정해진 계약을 **'수습 구간' 과 '수습 뒤 구간' 두 줄로 편다** (순수 함수).
 *
 *   계약(11/6 ~ , 월 300만 · 수습 3개월 270만)
 *     → 수습 구간  : 시작 11/6, baseWage 270만 (`probationPay.phase = "PROBATION"`)
 *     → 수습 뒤 구간: 시작 2/6,  baseWage 300만 (`probationPay.phase = "AFTER"`)
 *
 * 편 목록을 `governingContract`·월중 구간 산출에 넘기면 수습 종료가 **월중 계약 변경과 같은 길**을 탄다 — 그 달
 * 조건·역일수 가중·통상시급·휴업수당의 원급여가 모두 날짜에 맞는 급여를 읽는다. 수습기간 급여가 없는 계약은
 * **같은 객체 그대로** 돌려준다(아무것도 달라지지 않는다).
 *
 * '수습 뒤 구간' 은 계약이 수습 종료 뒤까지 이어질 때만 만든다:
 *  · 계약이 수습 마지막 날 이전에 끝나면 만들지 않는다(계약 전체가 수습 급여다).
 *  · **뒤 계약이 수습이 끝난 다음 날 이전에 시작하면 만들지 않는다** — `governingContract` 는 시작일이 가장 늦은
 *    줄을 고르므로, 만들면 이미 뒤 계약이 지배하는 날짜를 옛 계약의 '수습 뒤' 조건이 도로 가져간다.
 *
 * ⚠ 보수조건을 날짜로 읽는 자리 전용이다 — 계약 이력·계약서 발급·재계약 알림·기간 정리에는 넘기지 않는다.
 * DRAFT 계약은 부르는 쪽이 먼저 걸러 넘긴다(뒤 계약 판정에 DRAFT 가 끼면 안 된다).
 */
export function expandProbationPay<T extends ProbationPayContract>(
  contracts: T[]
): Array<T & { probationPay?: ProbationPayMark }> {
  type Out = T & { probationPay?: ProbationPayMark };
  if (!contracts.some((c) => (c.probationWage ?? 0) > 0)) return contracts as Out[];
  const sorted = [...contracts].sort(
    (a, b) => dayStart(a.startDate) - dayStart(b.startDate) || (a.id ?? 0) - (b.id ?? 0)
  );
  const out: Out[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    const p = probationPayOf(c);
    if (!p) {
      out.push(c as Out);
      continue;
    }
    const after = new Date(dateOf(p.endYmd).getTime() + DAY); // 수습이 끝난 다음 날
    const next = sorted[i + 1];
    const endsFirst = !!c.endDate && dayStart(c.endDate) < after.getTime();
    const superseded = !!next && dayStart(next.startDate) <= after.getTime();
    const continues = !endsFirst && !superseded;
    out.push({
      ...c,
      baseWage: p.wage,
      // 수습 구간은 수습 마지막 날에 닫힌다(뒤 구간이 있을 때) — 펼친 목록 안에서 기간이 겹치지 않게
      ...(continues ? { endDate: dateOf(p.endYmd) } : {}),
      probationPay: { ...p, phase: "PROBATION" },
    });
    if (continues) out.push({ ...c, startDate: after, probationPay: { ...p, phase: "AFTER" } });
  }
  return out;
}

/* ───────────── 급여 기록에 남긴 근거 ───────────── */

/** 그 달 수습기간 급여의 근거 — 급여 기록(`breakdown.probation`)에 그대로 남는다(lib/payroll-service.ts 가 만든다) */
export interface MonthProbationPay {
  /** 수습기간 급여(월 급여 총액 또는 시급) */
  wage: number;
  /** 원래 급여 */
  regular: number;
  /** 수습 첫날(계약 시작일)·수습기간 급여가 적용되는 마지막 날 (YYYY-MM-DD) */
  from: string;
  to: string;
  /** 이 달에 수습기간 급여로 정상 급여가 나간 역일수 */
  days: number;
  /** 이 달의 정상 급여가 모두 수습기간 급여인가 — false 면 수습이 이 달 안에서 끝났다(가중) */
  whole: boolean;
}

/**
 * 급여 기록의 `breakdown`(JSON 문자열 또는 객체)에서 그 달 수습기간 급여 근거를 읽는다.
 * **지금의 계약이 아니라 산정할 때 남긴 값**이다 — 산정한 뒤에 계약을 고쳐도 그 달 문서가 따라 바뀌지 않는다.
 * 없거나 모양이 다르면 null(수습기간 급여가 없는 달·이 기능 전의 기록).
 */
export function readProbationMeta(breakdown: unknown): MonthProbationPay | null {
  let bd: any = breakdown;
  if (typeof bd === "string") {
    try {
      bd = JSON.parse(bd);
    } catch {
      return null;
    }
  }
  const p = bd?.probation;
  if (!p || typeof p !== "object") return null;
  if (!(typeof p.wage === "number" && p.wage > 0) || typeof p.regular !== "number") return null;
  if (typeof p.from !== "string" || typeof p.to !== "string") return null;
  return {
    wage: p.wage,
    regular: p.regular,
    from: p.from,
    to: p.to,
    days: typeof p.days === "number" ? p.days : 0,
    whole: p.whole === true,
  };
}

/** `2027-02-05` → `2/5` */
const mdOf = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

/**
 * 한 줄 요약 — 세무 자료 비고·급여 화면의 행 표시가 같은 말을 쓴다.
 *  · 그 달 전체가 수습: `수습기간 급여 2,700,000원 적용(~2/5)`
 *  · 수습이 그 달 안에서 끝남: `수습 5일분 급여 2,700,000원 적용(~2/5)`
 */
export function probationPayNote(m: MonthProbationPay): string {
  const amount = `${m.wage.toLocaleString("ko-KR")}원`;
  return m.whole ? `수습기간 급여 ${amount} 적용(~${mdOf(m.to)})` : `수습 ${m.days}일분 급여 ${amount} 적용(~${mdOf(m.to)})`;
}

/* ───────────── 문구 ───────────── */

/** 화면 안내 — 최저임금. 값은 코드에 두지 않고 규칙만 적는다 */
export const PROBATION_WAGE_MIN_NOTE =
  "수습기간의 임금도 그해 최저임금 이상이어야 합니다. 최저임금의 90%까지 낮출 수 있는 것은 1년 이상의 기간을 정한 근로계약에서 " +
  "수습을 시작한 날부터 3개월 이내이고 단순노무업무가 아닌 경우뿐입니다(최저임금법 제5조제2항) — 1년 미만 기간제 계약과 " +
  "3개월을 넘는 수습 구간은 최저임금 100% 이상이어야 합니다.";

/** 화면 안내 — 이미 서명한 계약에 넣을 때 */
export const PROBATION_WAGE_SIGNED_NOTE =
  "지금까지 발급한 근로계약서에는 「수습기간 중 급여는 100% 지급한다」고 적혀 있습니다. 서명이 끝난 계약에 이 금액을 넣으면 " +
  "다시 뽑는 계약서가 서명본과 달라집니다 — 실제로 다르게 합의한 계약에만 넣고, 그 합의가 적힌 서명본을 계약 카드에 올려 두세요.";
