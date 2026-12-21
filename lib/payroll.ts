// 유쌤에듀 급여 산정 엔진
// 엑셀 '임금산정식' / '갑근세' / '임금(4대보험)' / '임금(3.3%)' 로직을 재현한 순수 함수.
// DB에 의존하지 않으므로 단위 테스트가 용이합니다.

import { ScheduleDay, isContractorContract } from "./constants";
import { hoursLabel } from "./format";
import { unpaidLeaveCalcNote, type UnpaidLeaveMeta } from "./unpaid-leave";
import { countLabel, normalizeTiers, settleTier, type IncentiveTier } from "./incentive-tiers";

/** 근속연수 계산 등에서 쓰는 4.345주/월 */
export const WEEKS_PER_MONTH = 4.345;

export interface InsuranceRates {
  nationalPension: number; // 0.045
  employment: number; // 0.009
  health: number; // 0.03545
  longTermCare: number; // 0.1295 (건강보험료 대비)
  localIncomeTaxRate: number; // 0.1
  businessIncomeTax: number; // 0.03
  pensionBaseMin: number;
  pensionBaseMax: number;
  /**
   * **경업금지 보상금을 비과세로 처리**하는가 — 회사 설정(`Company.nonCompeteNonTax`, 설정 → 회사 정보).
   * 요율은 아니지만 '법정공제를 어떻게 잴 것인가' 의 방침이라 요율과 함께 싣는다 — 급여를 산정하는 자리
   * (일괄 산정·공제 재산출·미리보기)가 모두 이 객체를 받으므로 어느 한 자리도 빠지지 않는다(`getActiveRates`).
   * 켜면 근로계약(4대보험)의 보상금을 식대처럼 비과세로 보고 4대보험·근로소득세 기준에서 뺀다.
   * 위탁(3.3%)에는 닿지 않는다. 없거나 false 면 과세 급여에 넣는다(기본).
   */
  nonCompeteNonTax?: boolean;
}

export const DEFAULT_RATES_2025: InsuranceRates = {
  nationalPension: 0.045,
  employment: 0.009,
  health: 0.03545,
  longTermCare: 0.1295,
  localIncomeTaxRate: 0.1,
  businessIncomeTax: 0.03,
  pensionBaseMin: 390000,
  pensionBaseMax: 6170000,
};

/** 간이세액표 한 구간 */
export interface TaxBracketRow {
  lo: number; // 이상 (천원)
  hi: number | null; // 미만 (천원)
  tax: number[]; // 부양가족수 1~11 세액(원)
}

export interface EmployeePayInput {
  incomeType: "EMPLOYEE" | "FREELANCE";
  payScheme: "MONTHLY" | "HOURLY" | "INCENTIVE" | "RATIO";
  /**
   * 위탁계약(프리랜서) — 근로기준법 항목(주휴·연차·퇴직유보금·4대보험·법정가산)을 일절 적용하지 않고
   * 계약서의 시급 또는 비율로만 지급한다. 완전비율제(RATIO)는 플래그와 무관하게 항상 위탁으로 본다.
   */
  isContractor?: boolean | null;
  baseWage: number; // 월급제=월기본급, 시급제=시급
  positionAllow: number;
  // 식대·차량유지비(비과세) — 월급제·인센티브·**비율제 근로계약**은 총액(비율급) 안에 포함된 금액이고
  // (떼어 비과세로 구분할 뿐 얹지 않는다), 시급제·위탁(완전비율제)은 별도 가산이다
  mealAllow: number;
  carAllow: number;
  nonTaxTotal?: number; // 기타 비과세
  dependents: number; // 부양가족수(본인포함)
  schedule: ScheduleDay[];
  // 인센티브
  incThreshold?: number | null;
  incPerStudent?: number | null;
  /** 매출 비율 인센티브 (0.15 = 15%) — 담당 학생 수강료 매출의 %.
   *  인원 기준(incThreshold/incPerStudent)과 다른 갈래이고, 둘 다 있으면 더해진다. */
  incRevenuePercent?: number | null;
  /**
   * 구간표(lib/incentive-tiers.ts) — 있으면 인원 기준 인센티브를 `(학생수 − 기준) × 기준금액` 대신
   * **그 인원이 드는 구간의 금액**으로 낸다. 저장값(Json)을 그대로 넘겨도 된다(엔진이 정리해 읽는다).
   */
  incTiers?: IncentiveTier[] | unknown | null;
  /** 포괄임금 기본급 산정시간(월) — 계약서 '기본급 (209시간)'. 없으면 스케줄 환산시간 */
  fixedBaseHours?: number | null;
  /** 포괄임금 약정 시간외근로시간(월) — 월 급여에 미리 포함된 시간 */
  fixedOtHours?: number | null;
  /** 포괄임금 약정 야간근로시간(월) */
  fixedNightHours?: number | null;
  /**
   * 경업금지 보상금(월) — 월급제·인센티브만. **월 지급 총액(baseWage) 안에서** 떼어 따로 적고
   * 기본급이 그만큼 줄어든다(지급계는 그대로). **통상시급은 총액에서 보상금을 뺀 금액으로 낸다**(v1.59.3 —
   * 근로의 대가가 아니라 임금으로 다루지 않는다. lib/non-compete.ts).
   */
  nonCompetePay?: number | null;
  /**
   * 경업금지 보상금 비율(0.03 = 3%) — **완전비율제**(위탁·비율제 근로계약). 수수료·비율급과 같은 매출에
   * 곱해 그것과 **별도로** 더해 지급한다. 위탁이면 사업소득 3.3% 가 함께 걸리고, 비율제 근로자면
   * 근로계약서 제4조의 상한 안에 비율급과 함께 세되 **통상시급에는 넣지 않는다**(자동 공제 계산은 회사 설정에
   * 따라 과세 급여에 넣거나 뺀다 — `InsuranceRates.nonCompeteNonTax`). lib/non-compete.ts
   */
  nonCompeteRatio?: number | null;
  // 비율제
  ratioPercent?: number | null;
  /** 위탁 최저보장액(월) — 만근 시 수수료가 이에 못 미쳐도 보장 (계약서 제5조) */
  ratioMinGuarantee?: number | null;
  /**
   * 비율제 **근로계약** — 완전비율제(매출 × 비율)지만 위탁이 아니라 4대보험에 드는 근로자.
   * 있으면 RATIO 여도 위탁으로 보지 않는다(isContractorContract). lib/ratio-employee.ts
   */
  ratioEmployee?: boolean | null;
  /**
   * 근로소득 상한(월) — 비율제 근로자만. 비율급(① 산식 금액)과 경업금지 보상금의 합 중 이 금액까지만
   * 근로소득(4대보험·근로소득세)이고, 넘는 만큼 비율급에서 빼 **별도 사업장**이 지급하는 사업소득(3.3%)으로
   * 가른다(`splitRatioPay`). §47 보장급으로 올린 몫은 언제나 근로소득. 없으면 전액 근로소득.
   */
  ratioWageCap?: number | null;
}

/** 인센티브 퇴직유보금 요율 — 확인서 기준 '인센티브 원천액의 8.3%'(= 1/12) */
export const RETENTION_RATE = 1 / 12;

/* ───────────── 월중 계약 변경(갱신) 일할 가중 ───────────── */

/** 한 달 안에서 특정 계약 조건이 적용된 구간 (역일수 기준) */
export interface WageSegment {
  days: number; // 해당 월 중 이 조건으로 **정상 급여가 나간** 역일수 (재직기간과 교차한 일수 − 휴직·휴업일)
  /**
   * 그 조건이 적용된 날짜 구간(`YYYY-MM-DD`, 둘 다 포함. 재직 기간 안으로 자른 것) — 휴직·휴업일을 빼기 **전**이다.
   * 유급휴직·휴업의 원급여를 그 날짜의 계약 조건으로 세는 데 쓴다(`settleLeavePay`). 가중 계산에는 쓰지 않는다.
   */
  from?: string;
  to?: string;
  baseWage: number; // 월급제=월기본급, 시급제=시급
  positionAllow: number;
  mealAllow: number;
  carAllow: number;
  /** 경업금지 보상금(월) — 총액 안에서 떼는 몫이라 총액과 같이 역일수로 가중한다 */
  nonCompetePay?: number | null;
  /** 경업금지 보상금 비율(완전비율제) — 위탁·임금 비율과 같이 역일수로 가중한다 */
  nonCompeteRatio?: number | null;
  ratioPercent?: number | null;
  ratioMinGuarantee?: number | null;
  /**
   * 수습기간 급여 구간인가(lib/probation-pay.ts) — 표기용. 가중 계산은 다른 구간과 똑같이 한다.
   * 수습기간 급여가 없는 계약의 구간에는 키가 없다.
   */
  probation?: boolean;
}

export interface BlendedWage {
  baseWage: number;
  positionAllow: number;
  mealAllow: number;
  carAllow: number;
  nonCompetePay: number;
  /** 어느 구간에도 없으면 null (위탁 비율과 같은 규칙) */
  nonCompeteRatio: number | null;
  ratioPercent: number | null;
}

/**
 * 월중 계약 갱신 시 임금 조건을 역일수 가중평균으로 환산.
 * 예) 30일 월: 기본급 300만(1~15일) + 400만(16~30일) → 350만.
 * 시급제는 시급에 동일 규칙 적용. 입/퇴사 일할계산(prorationRatio)과는
 * 독립 — 분모는 구간 일수의 합이므로 이중 일할이 되지 않는다.
 */
export function blendWageTerms(segments: WageSegment[]): BlendedWage | null {
  const segs = segments.filter((s) => s.days > 0);
  const total = segs.reduce((a, s) => a + s.days, 0);
  if (!total) return null;
  const avg = (pick: (s: WageSegment) => number) =>
    Math.round(segs.reduce((a, s) => a + pick(s) * s.days, 0) / total);
  const hasRatio = segs.some((s) => s.ratioPercent != null);
  const hasNcRatio = segs.some((s) => s.nonCompeteRatio != null && s.nonCompeteRatio > 0);
  return {
    baseWage: avg((s) => s.baseWage),
    positionAllow: avg((s) => s.positionAllow),
    mealAllow: avg((s) => s.mealAllow),
    carAllow: avg((s) => s.carAllow),
    nonCompetePay: avg((s) => s.nonCompetePay ?? 0),
    nonCompeteRatio: hasNcRatio
      ? segs.reduce((a, s) => a + (s.nonCompeteRatio ?? 0) * s.days, 0) / total
      : null,
    ratioPercent: hasRatio
      ? segs.reduce((a, s) => a + (s.ratioPercent ?? 0) * s.days, 0) / total
      : null,
  };
}

/** 시간기록표 근거 — 계산에는 쓰이지 않고 명세서 표기용으로 breakdown 에 실려 간다 */
export interface TimesheetMeta {
  stayHours: number; // 학원 체류시간 (출근~퇴근)
  breakHours: number; // 차감 휴게시간
  netHours: number; // 순 근로시간 = 체류 − 휴게
  leaveHours: number; // 연차 유급 인정시간
  leaveDays: number;
  paidHours: number; // 급여 산정 기준 시간
  workedDays: number;
  breakPaid: boolean;
  dailyContractual: number;
}

export interface MonthlyInput {
  workedHours?: number | null; // 시급제 실근로시간(월). 없으면 스케줄로 추정
  weeklyHolidayHours?: number | null; // 시급제 주휴시간(월 합계) — 시간기록표 기반. 지정 시 스케줄 추정 대신 사용
  /** 시간기록표 근거 (명세서 표기용 — 금액 계산에는 쓰지 않는다) */
  timesheet?: TimesheetMeta | null;
  /**
   * 일할계산 비율 — **그 달 정상 급여가 나가는 역일수 ÷ 그 달 역일수**. 1=만근월.
   * 월중 입·퇴사와 휴직·휴업을 한 비율에 담는다(재직 역일수 − 휴직·휴업 역일수. lib/unpaid-leave.ts).
   * 월급·월 정액 수당·추정근로시간에 적용한다. 유급휴직·휴업일도 여기서는 빠진다 — 그 날의 돈은 `leavePay` 다.
   */
  prorationRatio?: number;
  /**
   * 그 달 휴직·휴업 근거 (표기용 — 금액은 `prorationRatio` 와 `leavePay` 가 이미 정한다).
   * 있으면 산정 근거가 「재직비율」이 아니라 휴직·휴업 일수·기간으로 적힌다.
   */
  unpaidLeave?: UnpaidLeaveMeta | null;
  /**
   * 유급휴직 급여·휴업수당(원) — 휴직·휴업 기간의 급여를 원급여 대비 비율(또는 직접 넣은 금액)로 따로
   * 지급하는 몫. **서비스가 정해서 넘긴다**(그 날짜의 계약 조건이 있어야 원급여가 나온다 —
   * `settleLeavePay`, lib/unpaid-leave.ts). 엔진은 지급 항목으로 싣기만 한다.
   */
  leavePay?: number;
  extraHours?: number; // 법내연장(월): 소정 외이나 1일8h·주40h 이내 — 가산 없음(×1.0)
  overtimeHours?: number; // 법정 연장근로(월): 1일8h·주40h 초과분 — ×1.5
  nightHours?: number; // 야간근로(월, 22~06시) — +0.5 가산
  holidayHours?: number; // 휴일근로(월, 주휴일·공휴일) 8시간 이내 — ×1.5
  holidayOverHours?: number; // 휴일근로 중 1일 8시간 초과분 — ×2.0 (근로기준법 §56②)
  studentCount?: number | null; // 인센티브용 (명단 없을 때 수동 입력 — 재원계수 소수 허용)
  /** 인센티브 가중 인원 — 학생 명단 기반. 월중 입학·전출·퇴원은 회차 비례(0~1)로
   *  환산되므로 소수. 지정 시 studentCount 대신 사용한다. */
  studentUnits?: number | null;
  /** 비율제용 반 매출액. **매출비율 인센티브의 산정 기준이기도 하다** —
   *  학생 명단(매출 기준)을 올리면 그 달 매출 합계가 여기 들어온다. */
  classRevenue?: number | null;
  bonus?: number; // 특별상여
  incentiveManual?: number; // 수동 인센티브 조정
  unusedLeaveDays?: number; // 연차미사용 일수
}

export interface PayrollResult {
  hourlyWage: number; // 통상시급
  weeklyContractual: number; // 주 소정근로시간
  weeklyHoliday: number; // 주휴시간
  monthlyStdHours: number; // 월 기본급 환산시간 (소정+주휴)*4.345

  // 지급
  /**
   * 기본급 자리 — 월급제·인센티브는 총액에서 비과세·약정수당·보상금을 뗀 잔액, 시급제는 시급 × 시간,
   * 위탁(완전비율제)은 수수료 전액. **비율제 근로계약은 비율급에서 식대·차량유지비(비과세)를 뗀 나머지**다
   * (별도 사업장 몫 `bizIncomeP` 는 이 안에 들어 있다) — 비율급 전체는 `ratioPayTotal`.
   */
  baseP: number;
  extraP: number; // 추가근로수당(법내연장, ×1.0)
  overtimeP: number;
  nightP: number;
  holidayP: number;
  weeklyHolidayP: number;
  positionP: number;
  /** 식대(비과세) — 월급제·인센티브·비율제 근로계약은 총액(비율급) **안에서** 뗀 몫, 시급제·위탁은 별도 가산 */
  mealP: number;
  /** 차량유지비(비과세) — 식대와 같은 규칙 */
  carP: number;
  /**
   * 비율제 근로자의 그 달 **비율급 전체**(근로계약서 제4조 ① 산식 금액 또는 §47 보장급) — 식대·차량유지비와
   * 별도 사업장 몫을 가르기 전의 금액이고 `baseP + mealP + carP` 와 같다. 비율제 근로자가 아니면 null.
   */
  ratioPayTotal: number | null;
  /**
   * 비율제 근로자의 **통상시급 산정 근거** — `wage`(그 달 이 회사가 지급하는 **임금**: 이 회사 몫 비율급[식대·차량유지비
   * 포함]. **경업금지 보상금은 들어가지 않는다** — 근로의 대가가 아니다) ÷ `hours`(월 환산시간 = (소정+주휴)×4.345,
   * 근로시간표가 비면 209). 근로계약서 제4조 ③ 이 적는 식이고, 명세서가 이 두 값을 그대로 적는다. 비율제 근로자가 아니면 null.
   */
  ratioHourlyBasis: { wage: number; hours: number } | null;
  /**
   * 경업금지 보상금 — 월급제는 총액에서 떼어 낸 몫(그만큼 baseP 가 줄었다), 완전비율제는 매출 × 비율(별도 가산).
   * 자동 공제 계산에서는 과세 급여에 넣는다(아래 `taxableGross`) — 회사 설정으로 비과세 처리를 켜면 뺀다
   * (`nonCompeteNonTaxP`).
   */
  nonCompeteP: number;
  /**
   * 이 산정에서 **비과세로 처리한 경업금지 보상금**(회사 설정 `rates.nonCompeteNonTax` 가 켜져 있고 4대보험에
   * 드는 근로계약일 때 `nonCompeteP`, 아니면 0). 그만큼 4대보험·근로소득세 기준에서 빠졌다 — 명세서·세무
   * 자료가 이 값을 보고 「비과세」로 적는다.
   */
  nonCompeteNonTaxP: number;
  incentiveP: number;
  /**
   * 구간표로 산정한 달의 근거 — 센 인원·든 구간·그 구간의 금액. 구간표가 없는 계약은 null.
   * 명세서가 이 값으로 「학생 43명 → 40명 이상 45명 미만 300,000원」을 적는다(다시 계산하지 않는다).
   */
  incentiveTier: { count: number; index: number; label: string; amount: number } | null;
  bonusP: number;
  /**
   * 유급휴직 급여·휴업수당 — 휴직·휴업 기간에 정상 급여 대신 따로 지급한 몫(없으면 0). 과세 근로소득이고
   * 임금이라 퇴직급여 산정기준에 든다. 통상시급에는 영향이 없다(통상시급은 월 금액끼리 나눈 값이다).
   */
  leavePayP: number;
  unusedLeaveP: number;
  gross: number;
  /**
   * 비율제 근로자의 **근로소득 상한 초과분** — `gross`(그리고 `baseP`) 안의 일부이고, 이 회사의 임금이
   * 아니라 별도 사업장이 지급하는 사업소득(3.3%)이다. 상한이 없거나 넘지 않으면 0.
   */
  bizIncomeP: number;

  // 공제
  pensionD: number;
  employmentD: number;
  healthD: number;
  longTermD: number;
  incomeTaxD: number;
  localTaxD: number;
  /** `bizIncomeP` 의 사업소득세(3%) — 법정공제(incomeTaxD)와 섞지 않는다(지급처가 다르다) */
  bizTaxD: number;
  /** `bizIncomeP` 의 지방소득세(사업소득세의 10%) */
  bizLocalTaxD: number;
  retentionD: number; // 퇴직유보금 (인센티브×8.3%)
  otherD: number;
  totalDeduct: number;

  net: number;
  taxableGross: number; // 과세 대상 급여 (비과세 제외)
  /** 4대보험·근로소득세의 기준 — 과세 급여에서 별도 사업장 몫(`bizIncomeP`)을 뺀 값 */
  wageTaxable: number;
  notes: string[];
}

/**
 * 10원 미만 절사 (Excel ROUNDDOWN(x,-1)).
 *
 * ⚠ **곱셈의 부동소수점 오차를 먼저 걷어내고 내린다.** 요율(0.009 · 0.03545 …)은 2진수로 정확히 담기지
 * 않아 `3,000,000 × 0.009` 가 26,999.999999999996 으로 계산된다 — 그대로 내리면 26,990원(정답 27,000원)이
 * 되어 **고용보험이 10원 덜 떼였다**(100만~800만원 급여의 절반가량. 2026-11 발견 — 테스트 주석은 27,000 을
 * 기대하고 있었는데 양쪽이 같은 함수를 써서 지나갔다). 원 단위 금액 × 소수 6자리 이내 요율의 참값은 소수
 * 6자리 안에서 끝나므로 그 자리에서 반올림해도 참값은 바뀌지 않고 오차만 사라진다.
 */
export function floor10(x: number): number {
  const exact = Math.round(x * 1e6) / 1e6;
  return Math.floor(exact / 10) * 10;
}

/**
 * **비율급을 근로소득(상한까지)과 사업소득(넘는 부분)으로 가른다** — 비율제 근로자 전용.
 *
 * 상한이 없거나(null·0 이하) 비율급이 상한 이하면 전부 근로소득이다.
 * `sharedWithin` 은 **상한 안에 함께 세는 이 회사의 다른 지급액** — 경업금지 보상금이다(2026-11 결정: 보상금까지
 * 합쳐 상한으로 묶는다). 상한은 비율급 + 보상금의 합에 걸리고, 넘는 만큼 **비율급에서** 빼 별도 사업장으로
 * 보낸다 — 보상금은 경업금지 약정의 당사자인 이 회사가 주는 돈이라 옮길 수 없다. 그래서 별도 사업장 몫은
 * 비율급을 넘지 않는다(보상금만으로 상한을 넘는 극단에서도 보상금은 그대로 이 회사 몫).
 * 연차수당·연장수당·상여·직책수당처럼 근로자라서 받는 돈은 상한과 무관하게 근로소득이라 여기 넣지 않는다.
 * 식대·차량유지비(비과세)는 비율급 **안에** 있어 따로 세지 않는다 — 가른 뒤 이 회사 몫(`wage`)에서 뗀다.
 */
export function splitRatioPay(
  ratioPay: number,
  cap: number | null | undefined,
  sharedWithin = 0
): { wage: number; biz: number } {
  const total = Math.round(ratioPay || 0);
  if (cap == null || !(cap > 0)) return { wage: total, biz: 0 };
  const room = Math.max(Math.round(cap) - Math.max(Math.round(sharedWithin || 0), 0), 0);
  if (total <= room) return { wage: total, biz: 0 };
  return { wage: room, biz: total - room };
}

/**
 * 사업소득 원천징수 — 소득세 3% + 지방소득세(소득세의 10%), 각각 10원 절사.
 * 위탁계약 공제(아래 computePayroll)와 같은 식이다. 0 이하면 떼지 않는다.
 */
export function businessWithholding(
  amount: number,
  rates: Pick<InsuranceRates, "businessIncomeTax" | "localIncomeTaxRate">
): { tax: number; local: number } {
  if (!(amount > 0)) return { tax: 0, local: 0 };
  const tax = floor10(amount * rates.businessIncomeTax);
  return { tax, local: floor10(tax * rates.localIncomeTaxRate) };
}
function round0(x: number): number {
  return Math.round(x);
}

/** "HH:MM" → 시(소수) */
function toHours(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((n) => parseInt(n, 10));
  return (h || 0) + (m || 0) / 60;
}

/** 스케줄에서 주 소정근로시간 / 주 연장 / 주휴시간 / 주 근무일수 계산 */
export function computeWeeklyHours(schedule: ScheduleDay[]) {
  let contractual = 0; // Σ min(일근로,8)
  let overtime = 0; // Σ max(일근로-8,0)
  let workDays = 0; // 주 근무일수 — 연차 1일의 유급 시간 산정에 쓴다
  for (const d of schedule) {
    if (!d.work) continue;
    let dur = toHours(d.end) - toHours(d.start) - (d.breakH || 0);
    if (dur <= 0) continue;
    contractual += Math.min(dur, 8);
    overtime += Math.max(dur - 8, 0);
    workDays += 1;
  }
  const weeklyRaw = contractual;
  const weeklyContractual = Math.min(weeklyRaw, 40);
  // 40시간 초과분도 연장으로
  overtime += Math.max(weeklyRaw - 40, 0);
  // 주휴시간: 주 15시간 미만이면 0, 아니면 주소정/5 (=주소정/40*8) 상한 8
  const weeklyHoliday =
    weeklyContractual < 15 ? 0 : Math.min(weeklyContractual / 5, 8);
  return { weeklyContractual, weeklyOvertime: overtime, weeklyHoliday, workDays };
}

/**
 * **연차 하루의 유급 시간** = 주 소정근로시간 ÷ 주 근무일수 (상한 8시간).
 *
 * 연차수당의 원칙은 1일 통상임금 = 통상시급 × **1일 소정근로시간**이다. 이 학원은
 * 14~22시 근무에 휴게 30분이라 1일 소정이 7.5시간인데, 8시간 고정으로 곱하면
 * 하루당 0.5시간분이 부풀려진다 — 지급(+)이면 더 주는 쪽이지만 **초과사용 정산(−)이면
 * 1일 통상임금보다 더 깎는 셈**이라 §43(전액불 원칙) 다툼의 소지가 된다.
 * 휴게시간은 근로시간이 아니므로(§54) 산입하지 않는다.
 *
 * 시급제의 연차 유급 인정(lib/timesheet.ts — 계약 주 근로시간 ÷ 주 근무일수)과 같은 규칙이다.
 * **근로시간표가 없으면 8시간**으로 본다 — 표가 없다고 수당을 0 으로 만들 수는 없고,
 * 그 경우 화면이 이미 '근로시간표 없음' 경고를 띄운다.
 */
export function dailyLeaveHours(schedule: ScheduleDay[]): number {
  const { weeklyContractual, workDays } = computeWeeklyHours(schedule);
  if (!workDays || weeklyContractual <= 0) return 8;
  return Math.min(weeklyContractual / workDays, 8);
}

/* ───────────── 포괄임금(고정OT) 분해 ───────────── */

/** 포괄임금 분해에 필요한 계약 조건 */
export interface InclusiveWageTerms {
  /** 월 지급 총액(기준급여) — 식대·차량유지비(비과세)가 이 안에 포함된다 */
  baseWage: number;
  mealAllow?: number | null;
  carAllow?: number | null;
  /** 기본급 산정시간(월). 계약서 '기본급 (209시간)'. 없으면 스케줄 환산시간 */
  baseHours: number;
  /** 약정(고정) 시간외근로시간(월) */
  otHours?: number | null;
  /** 약정(고정) 야간근로시간(월) */
  nightHours?: number | null;
  /**
   * 경업금지 보상금(월) — 총액 **안에서** 떼어 따로 적는다(근로계약서 제8조).
   * **통상시급의 분자에서 뺀다**(v1.59.3 — 그 전에는 총액 그대로 나눴다): 보상금은 근로의 대가가 아니라
   * 경업금지 의무의 대가라, 어떤 경우에도 임금(근로소득)의 모양으로 다루지 않는다.
   */
  nonCompetePay?: number | null;
  /** 일할계산 비율 (월중 입·퇴사). 기본 1 */
  prorate?: number;
}

/** 계약서 제4조 ① 의 임금 항목 분해 결과 */
export interface InclusiveWageBreakdown {
  hourlyWage: number; // 통상시급(표시용 반올림)
  exactHourly: number; // 반올림 전 — 분해에 사용
  /** 통상시급의 분자 = 기준급여 − 경업금지 보상금(월, 일할 전). 보상금이 없으면 기준급여 그대로 */
  hourlyBase: number;
  /** 통상시급의 분모(시간) = 기본급 산정시간 + 1.5×약정 시간외 + 0.5×약정 야간. `hourlyBase ÷ hourlyHours` = 통상시급 */
  hourlyHours: number;
  baseHours: number;
  otHours: number;
  nightHours: number;
  /** 약정(고정) 시간외근로수당 */
  overtimePay: number;
  /** 약정(고정) 야간근로수당 */
  nightPay: number;
  /** 기본급(과세) — 총액에서 비과세·약정수당·경업금지 보상금을 뺀 잔액 */
  basePay: number;
  nonTax: number; // 식대+차량유지비
  /**
   * 경업금지 보상금 지급액(일할 반영). 기본급이 음수가 되지 않게 남는 몫까지만 뗀다 —
   * 그래서 요청한 금액보다 작을 수 있다(`nonCompeteCapped`). 입력 검사가 미리 막는다.
   */
  nonCompetePay: number;
  /** 보상금이 남는 몫보다 커서 잘렸다 — 계약 조건을 고쳐야 한다 */
  nonCompeteCapped: boolean;
  hasFixed: boolean;
  /**
   * 이 분해가 맞춰야 할 월 지급 총액 = round0(기준급여 × 일할비율).
   * `basePay + nonTax(반올림분) + overtimePay + nightPay + nonCompetePay` 가 항상 이 값과 정확히 같다.
   */
  target: number;
}

/**
 * 포괄임금 분해 — 계약서에 적힌 '기준급여' 를 기본급·시간외·야간으로 되돌린다.
 *
 *   통상시급 = (기준급여 − 경업금지 보상금) ÷ (기본급 산정시간 + 1.5×약정 시간외 + 0.5×약정 야간)
 *   시간외(고정) = 통상시급 × 1.5 × 약정 시간외시간
 *   야간(고정)   = 통상시급 × 0.5 × 약정 야간시간
 *   기본급       = 기준급여 − 식대·차량유지비 − 시간외(고정) − 야간(고정) − 경업금지 보상금
 *
 * 기본급을 잔액으로 두므로 항목 합계는 언제나 기준급여와 정확히 일치한다.
 *
 * **경업금지 보상금은 통상시급의 분자에서 뺀다**(2026-11 결정 — v1.59.3. 그 전에는 총액 그대로 나눴다).
 * 보상금은 근로의 대가가 아니라 경업금지 의무의 대가라는 것이 계약의 입장이라(근로계약서 제4조·제8조),
 * 어떤 경우에도 임금(근로소득)의 모양으로 다루지 않는다 — 비율제 근로계약(v1.59.2)과 같은 원칙이다.
 *  · 그래서 보상금이 있으면 통상시급이 그만큼 낮고, 그 통상시급으로 내는 **약정 시간외·야간 금액도 함께 준다**
 *    (총액은 그대로이니 줄어든 만큼은 잔액인 기본급에 남는다). 연장·휴일·야간수당과 연차수당의 단가도 같이 내려간다.
 *  · 보상금이 없는 계약은 한 글자도 달라지지 않는다(실제 서명된 계약서를 원 단위까지 재현한다).
 *  ⚠ 뒤집어 보면: 보상금은 총액 안에서 떼어 낸 몫이라 임금으로 판단될 여지가 있고, 그때는 뺀 만큼이
 *    연장·휴일·야간·연차수당의 차액이 된다(노무 자문 대목).
 * 약정시간이 없으면 통상시급 = (기준급여 − 보상금) ÷ 기본급 산정시간.
 * 계약서·급여명세서·보강 화면·계약 폼 미리보기가 같은 결과를 쓰도록 모두 이 함수를 호출한다.
 */
export function inclusiveWageBreakdown(t: InclusiveWageTerms): InclusiveWageBreakdown {
  const otHours = Math.max(t.otHours ?? 0, 0);
  const nightHours = Math.max(t.nightHours ?? 0, 0);
  const hasFixed = otHours > 0 || nightHours > 0;
  const prorate = t.prorate ?? 1;
  const nonTax = (t.mealAllow || 0) + (t.carAllow || 0);

  const divisor = t.baseHours + 1.5 * otHours + 0.5 * nightHours;
  // 통상시급의 분자 — 기준급여에서 경업금지 보상금을 뺀 금액(월 금액끼리. 일할은 지급액에만 건다)
  const hourlyBase = Math.max((t.baseWage || 0) - Math.max(t.nonCompetePay || 0, 0), 0);
  const exactHourly = divisor > 0 ? hourlyBase / divisor : 0;

  const overtimePay = round0(exactHourly * 1.5 * otHours * prorate);
  const nightPay = round0(exactHourly * 0.5 * nightHours * prorate);

  // 기본급은 '잔액' — **이미 반올림한** 항목들을 뺀 나머지로 둔다.
  // 반올림 전 값으로 빼면 각 항목이 흘린 소수점 잔차가 기본급에 남지 않고 합계에 새어
  // 계약 총액과 1원씩 어긋난다(3,400,000 → 3,399,999). 잔차는 전부 기본급이 흡수한다.
  //
  // 비과세(식대·차량유지비)도 급여 산정과 **같은 식**으로 반올림해야 맞물린다 —
  // computePayroll 의 mealP/carP 가 각각 round0(수당 × prorate) 이므로 여기서도 따로 반올림한다.
  const target = round0(t.baseWage * prorate); // 이 계약이 그 달에 지급해야 할 총액
  const nonTaxPaid =
    round0((t.mealAllow || 0) * prorate) + round0((t.carAllow || 0) * prorate);
  const beforeNonCompete = Math.max(target - nonTaxPaid - overtimePay - nightPay, 0);
  // 경업금지 보상금도 같은 자리에서 반올림해 뗀다(일할 포함). 기본급이 음수가 되면 합계가
  // 총액을 넘으므로 남는 몫까지만 뗀다 — 그런 계약은 입력 검사(lib/non-compete.ts)가 먼저 막는다.
  const wantedNonCompete = Math.max(round0((t.nonCompetePay || 0) * prorate), 0);
  const nonCompetePay = Math.min(wantedNonCompete, beforeNonCompete);
  const basePay = beforeNonCompete - nonCompetePay;

  return {
    hourlyWage: round0(exactHourly),
    exactHourly,
    hourlyBase,
    hourlyHours: divisor,
    baseHours: t.baseHours,
    otHours,
    nightHours,
    overtimePay,
    nightPay,
    basePay,
    nonTax,
    nonCompetePay,
    nonCompeteCapped: nonCompetePay < wantedNonCompete,
    hasFixed,
    /** 이 분해가 맞춰야 할 월 지급 총액 (기본급 + 비과세 + 약정 시간외 + 약정 야간 + 경업금지 보상금) */
    target,
  };
}

/* ───────────── 유급휴직·휴업의 원급여 ───────────── */

/** 원급여를 낼 수 없는 까닭 */
export type LeaveWageBasisGap = "CONTRACTOR" | "RATIO" | "NO_SCHEDULE";

export interface LeaveWageBasis {
  /** 월 기준액(원) — 휴직·휴업이 없었다면 한 달에 받았을 계약상 임금. 낼 수 없으면 0 */
  monthly: number;
  /** 기준액에서 뺀 경업금지 보상금(월) — 화면이 '왜 월 지급 총액보다 적은지' 를 적는다 */
  nonCompeteExcluded: number;
  /** 낼 수 없는 까닭 — 있으면 비율 지급을 쓸 수 없다(금액을 직접 넣는다) */
  gap: LeaveWageBasisGap | null;
  /**
   * ── 소정근로일 기준(v1.65)의 재료 — 통상시급 = `hourlyBase` ÷ `hourlyHours` ──
   * 통상시급의 분자(원). 월급제·인센티브: 월 지급 총액 − 경업금지 보상금. 시급제: 시급. 낼 수 없으면 0
   */
  hourlyBase: number;
  /** 통상시급의 분모(시간) — 월급제·인센티브: 기본급 산정시간 + 1.5×약정 시간외 + 0.5×약정 야간. 시급제: 1 */
  hourlyHours: number;
  /** 1일 환산 소정근로시간 = 주 소정근로시간 ÷ 5 (상한 8) */
  dailyHours: number;
  /** 소정근로일 기준을 쓸 수 없는 까닭 — **월급제도 근로시간표가 비면 낼 수 없다**(1일 환산시간이 없다) */
  dailyGap: LeaveWageBasisGap | null;
}

/**
 * 유급휴직·휴업의 **원급여(월 기준액)** — 「원급여의 70%」가 무엇의 70% 인가.
 *
 *   유급휴직 급여·휴업수당 = 월 기준액 × (그 기간 역일수 ÷ 그 달 역일수) × 지급 비율
 *
 * 휴직·휴업이 없었다면 한 달에 받았을 **계약상 월 임금**이다. 그래서 비율 100% 면 정상 급여(일할)와 더해
 * 휴직이 없던 달과 같은 금액이 된다.
 *  · 월급제·인센티브 = 월 지급 총액(식대·차량유지비·포괄임금 약정분 포함) − 경업금지 보상금 + 직책수당
 *  · 시급제 = 시급 × (주 소정 + 주휴) × 4.345 + 식대·차량유지비·직책수당(시급제는 별도 가산이다)
 *  · 완전비율제 — 매출에 달려 정해진 월 임금이 없다 → 낼 수 없다(금액 지정만)
 *
 * **경업금지 보상금은 넣지 않는다.** 근로의 대가가 아니라 임금으로 다루지 않는다는 원칙이고(통상시급·퇴직급여
 * 산정기준과 같다 — v1.59.3), 휴업수당·유급휴직 급여는 임금이다. 보상금 자체는 근로계약서 제8조 ② 대로
 * 일할한다 — 쉰 날의 몫은 정상 급여와 함께 빠진다. 다르게 주려면 금액을 직접 넣는다.
 * **인센티브·상여·그 달 발생한 연장수당도 넣지 않는다**(달마다 다른 돈이라 '월 급여' 가 아니다).
 *
 * 퇴직급여의 계약 추산(`estimateContractBase`, lib/severance.ts)과 **같은 금액**이다 — 둘 다 '계약서에 합의된
 * 월 급여총액' 이라 갈리면 안 된다(테스트로 묶어 둔다).
 *
 * ## 소정근로일 기준의 재료 (v1.65)
 *
 *   유급휴직 급여·휴업수당 = 통상시급 × 1일 환산시간 × 그 기간의 평일 수 × 지급 비율
 *
 * 통상임금으로 세는 방식이다(1일 통상임금 × 날 수). **통상시급은 급여 엔진과 같은 값**이어야 한다 — 명세서의
 * 통상시급·연차수당·연장수당과 다른 숫자로 휴업수당을 내면 같은 사람의 문서끼리 어긋난다(테스트로 묶어 둔다).
 *  · 월급제·인센티브: (월 지급 총액 − 경업금지 보상금) ÷ (기본급 산정시간 + 1.5×약정 시간외 + 0.5×약정 야간)
 *    — `inclusiveWageBreakdown` 의 분자·분모 그대로. 직책수당은 엔진의 통상시급에 들지 않으므로 여기도 넣지 않는다.
 *  · 시급제: 시급(나눌 것이 없어 분모 1). 월 정액 수당은 통상시급에 들지 않는다.
 *  · 1일 환산시간 = 주 소정근로시간 ÷ 5 (상한 8) — 주휴시간과 같은 식이다. 근무 요일이 어떻게 짜여 있든 평일을
 *    세면 한 주에 주 소정근로시간만큼이 된다(단시간근로자의 1일 소정근로시간 환산과 같은 방식).
 *  · **근로시간표가 비면 낼 수 없다**(`dailyGap: "NO_SCHEDULE"`) — 엔진은 통상시급을 209시간으로 어림하지만,
 *    1일 환산시간까지 8시간으로 지어내면 단시간근로자에게 과지급이 된다. 등록 검사가 먼저 막는다.
 * 분자·분모를 **따로** 돌려준다 — 명세서가 「월 3,200,000원 ÷ 93.852시간」을 그대로 적어야 손으로 다시 계산된다.
 */
export function leaveWageBasis(
  emp: Pick<
    EmployeePayInput,
    | "payScheme"
    | "isContractor"
    | "ratioEmployee"
    | "baseWage"
    | "positionAllow"
    | "mealAllow"
    | "carAllow"
    | "nonCompetePay"
    | "schedule"
    | "fixedBaseHours"
    | "fixedOtHours"
    | "fixedNightHours"
  >
): LeaveWageBasis {
  const none = { hourlyBase: 0, hourlyHours: 0, dailyHours: 0 };
  if (isContractorContract(emp))
    return { monthly: 0, nonCompeteExcluded: 0, gap: "CONTRACTOR", ...none, dailyGap: "CONTRACTOR" };
  if (emp.payScheme === "RATIO")
    return { monthly: 0, nonCompeteExcluded: 0, gap: "RATIO", ...none, dailyGap: "RATIO" };
  const position = Math.max(round0(emp.positionAllow || 0), 0);
  const { weeklyContractual, weeklyHoliday } = computeWeeklyHours(emp.schedule);
  const dailyHours = weeklyContractual > 0 ? Math.min(weeklyContractual / 5, 8) : 0;
  if (emp.payScheme === "HOURLY") {
    // 근로시간표가 비면 월 급여를 어림할 길이 없다 — 수당만으로 원급여를 지어내지 않는다
    if (weeklyContractual <= 0)
      return { monthly: 0, nonCompeteExcluded: 0, gap: "NO_SCHEDULE", ...none, dailyGap: "NO_SCHEDULE" };
    return {
      monthly:
        round0((emp.baseWage || 0) * (weeklyContractual + weeklyHoliday) * WEEKS_PER_MONTH) +
        Math.max(round0(emp.mealAllow || 0), 0) +
        Math.max(round0(emp.carAllow || 0), 0) +
        position,
      nonCompeteExcluded: 0,
      gap: null,
      hourlyBase: Math.max(emp.baseWage || 0, 0),
      hourlyHours: 1,
      dailyHours,
      dailyGap: null,
    };
  }
  const total = Math.max(round0(emp.baseWage || 0), 0);
  // 보상금은 총액 안의 몫이라 총액보다 클 수 없다(입력 검사가 먼저 막는다 — lib/non-compete.ts)
  const nc = Math.min(Math.max(round0(emp.nonCompetePay || 0), 0), total);
  const monthly = { monthly: total - nc + position, nonCompeteExcluded: nc, gap: null };
  if (weeklyContractual <= 0) return { ...monthly, ...none, dailyGap: "NO_SCHEDULE" };
  // 통상시급의 분자·분모 — computePayroll 이 넘기는 것과 같은 값으로 inclusiveWageBreakdown 을 부른다
  const stdHours = Math.max(weeklyContractual + weeklyHoliday, 0) * WEEKS_PER_MONTH;
  const bd = inclusiveWageBreakdown({
    baseWage: emp.baseWage || 0,
    baseHours: emp.fixedBaseHours ? emp.fixedBaseHours : stdHours,
    otHours: emp.fixedOtHours ?? 0,
    nightHours: emp.fixedNightHours ?? 0,
    nonCompetePay: emp.nonCompetePay,
  });
  return {
    ...monthly,
    hourlyBase: bd.hourlyBase,
    hourlyHours: bd.hourlyHours,
    dailyHours,
    dailyGap: bd.hourlyBase > 0 && bd.hourlyHours > 0 ? null : "NO_SCHEDULE",
  };
}

/* ───────────── 포괄임금 약정분 ↔ 그 달 변동분 가르기 ───────────── */

/**
 * 휴일근로 배수 — **시급제는 가산분만** 붙인다.
 *
 * 월급제·인센티브는 휴일근로시간이 월급 밖이라 시간 전체를 ×1.5(8시간 초과분 ×2.0)로 준다.
 * 시급제는 그 시간이 이미 출퇴근 기록의 실근로시간으로 **×1.0 지급**되므로, 여기서 ×1.5 를 또
 * 주면 2.5배가 된다. 그래서 시급제의 `holidayHours`·`holidayOverHours` 는 '이미 지급된 휴일근로
 * 시간' 이고 가산분 +0.5(초과분 +1.0)만 더한다 — 합치면 법정 ×1.5·×2.0 이 된다(§56②).
 * 엔진·세무 시트·퇴직급여·명세서가 이 함수 하나를 쓴다.
 */
export function holidayMultipliers(payScheme?: string | null): { within8: number; over8: number; premiumOnly: boolean } {
  return payScheme === "HOURLY"
    ? { within8: 0.5, over8: 1, premiumOnly: true }
    : { within8: 1.5, over8: 2, premiumOnly: false };
}

/** 시간 기반 오버타임을 다시 세우는 데 필요한 값 */
export interface VariableOvertimeInput {
  extraHours?: number;
  overtimeHours?: number;
  nightHours?: number;
  holidayHours?: number;
  holidayOverHours?: number;
  hourlyWage?: number;
  /** 시급제면 휴일근로를 가산분만 센다(`holidayMultipliers`) */
  payScheme?: string | null;
}

/**
 * **그 달에 새로 생긴 초과근로분만** 금액으로 다시 센다.
 *
 * 급여 레코드의 `overtimeP`·`nightP` 에는 **포괄임금 약정분(계약서 제4조의 고정 시간외·야간)이
 * 섞여 있다.** 그건 계약된 월 급여의 일부라 매달 같은 금액이고, 초과근로로 새로 생긴 돈이 아니다.
 * 그래서 금액을 그대로 쓰지 않고 **그 달 입력·확정된 시간에서 배수대로 다시 세운다** —
 * 관리자가 급여 화면에 손으로 넣었거나 보강·오버타임에서 실근무 확정한 시간만 여기 남는다.
 *
 * 반대로 **약정분 = 오버타임 지급액 합계 − 이 값** 이다(`fixedOvertimeOf`).
 * 세무 시트('오버타임수당' 열)와 퇴직급여 산정이 **같은 판정을 써야** 두 문서가 어긋나지 않는다.
 */
export function variableOvertimeOf(r: VariableOvertimeInput): number {
  const hw = r.hourlyWage || 0;
  const round0 = (x: number) => Math.round(x);
  return (
    round0((r.extraHours || 0) * hw) + // 법내연장 — 가산 없음(×1.0)
    round0((r.overtimeHours || 0) * hw * 1.5) +
    round0((r.nightHours || 0) * hw * 0.5) + // 야간은 가산분만
    round0((r.holidayHours || 0) * hw * holidayMultipliers(r.payScheme).within8) +
    round0((r.holidayOverHours || 0) * hw * holidayMultipliers(r.payScheme).over8) // 휴일 8시간 초과분
  );
}

/**
 * 포괄임금 약정분 — **계약서에 합의된 월 급여에 이미 들어 있는** 고정 시간외·야간 금액.
 *
 * 지급된 오버타임 총액에서 그 달 변동분을 뺀 나머지다. 포괄임금 계약이 아니면
 * 총액과 변동분이 같아져 0이 된다(약정한 시간이 없으니 당연하다).
 * 반올림 잔차로 음수가 나오지 않게 0에서 자른다.
 */
export function fixedOvertimeOf(
  r: VariableOvertimeInput & { extraP?: number; overtimeP?: number; nightP?: number; holidayP?: number }
): number {
  const paid = (r.extraP || 0) + (r.overtimeP || 0) + (r.nightP || 0) + (r.holidayP || 0);
  return Math.max(paid - variableOvertimeOf(r), 0);
}

/** 간이세액표 조회 */
export function lookupIncomeTax(
  taxableMonthly: number,
  dependents: number,
  table: TaxBracketRow[]
): number {
  if (taxableMonthly <= 0 || table.length === 0) return 0;
  const thousands = Math.floor(taxableMonthly / 1000);
  const depIdx = Math.min(Math.max(dependents, 1), 11) - 1;
  // 정렬되어 있다고 가정하고 선형/이진 탐색
  let found: TaxBracketRow | undefined;
  for (const b of table) {
    const hi = b.hi ?? Infinity;
    if (thousands >= b.lo && thousands < hi) {
      found = b;
      break;
    }
  }
  if (!found) {
    // 최고 구간(초과) — 표의 마지막 수치 구간 사용
    found = table[table.length - 1];
  }
  const v = found.tax[depIdx];
  return typeof v === "number" && isFinite(v) ? v : 0;
}

/**
 * **시급제인데 실근로시간이 없어 '어림' 으로 산출한 달인가.**
 *
 * 시급제 기본급은 `시급 × 그 달 근로시간` 인데, 시간기록표를 올리지도 근로시간을
 * 직접 넣지도 않으면 계약 근로시간표로 **만근을 가정해** 추정한다. 결근·지각·조퇴가
 * 하나도 반영되지 않은 값이라 **실제보다 많이 나오는 쪽으로 틀린다** — 그대로 이체하면
 * 과지급이 된다. 그래서 화면이 이 달의 지급액을 붉게 표시한다.
 *
 * 판정을 여기 둔 이유: `computePayroll` 이 이 함수로 추정 여부를 가리므로 화면과
 * 엔진이 **같은 답**을 낸다. 화면이 따로 판정하면 언젠가 갈라져, 추정인데 검게 나오거나
 * 실제 기록이 있는데 붉게 나온다.
 */
export function isEstimatedHourly(rec: {
  payScheme: string;
  workedHours?: number | null;
}): boolean {
  if (rec.payScheme !== "HOURLY") return false;
  return !(rec.workedHours != null && rec.workedHours > 0);
}

/**
 * 월 급여/사업소득 산정.
 * 반환값의 모든 금액은 '원' 단위 정수.
 */
export function computePayroll(
  emp: EmployeePayInput,
  month: MonthlyInput,
  rates: InsuranceRates,
  taxTable: TaxBracketRow[]
): PayrollResult {
  const notes: string[] = [];
  const { weeklyContractual, weeklyOvertime, weeklyHoliday } =
    computeWeeklyHours(emp.schedule);

  // --- 위탁계약(프리랜서) — 근로기준법 항목을 일절 싣지 않는다 ---
  // 주휴(§55)·연차·퇴직유보금·4대보험·법정가산(§56)이 모두 빠지고 계약서의 시급/비율로만 지급한다.
  // 주 15시간을 넘겨도 마찬가지 — 15시간은 '근로자' 일 때 따지는 기준이다.
  const contractor = isContractorContract(emp);
  // 비율제 근로자 — 매출 × 비율로 받되 근로자(4대보험). 통상시급·가산·연차수당은 근로자 규칙을 따른다.
  const ratioWorker = emp.payScheme === "RATIO" && !contractor;
  // 4대보험·근로소득세를 떼는가 — 위탁이거나 세무구분이 사업소득(3.3%)이면 아니다
  const insured = !(emp.incomeType === "FREELANCE" || contractor);
  // 비율제 근로자의 근로소득 상한 초과분(별도 사업장 사업소득) — 아래 비율제 분기에서 정한다
  let bizIncomeP = 0;

  const monthlyStdHours =
    Math.max(weeklyContractual + weeklyHoliday, 0) * WEEKS_PER_MONTH;

  // --- 포괄임금 약정시간 (월급제/인센티브만) ---
  // 위탁계약은 법정가산 자체가 없어 포괄임금(고정OT) 개념도 성립하지 않는다.
  const isMonthlyScheme =
    !contractor && (emp.payScheme === "MONTHLY" || emp.payScheme === "INCENTIVE");
  const fixedOt = isMonthlyScheme ? emp.fixedOtHours ?? 0 : 0;
  const fixedNight = isMonthlyScheme ? emp.fixedNightHours ?? 0 : 0;
  const hasFixed = fixedOt > 0 || fixedNight > 0;
  // 기본급 산정시간 — 계약서에 적힌 값(예 209시간)이 있으면 그대로, 없으면 스케줄 환산
  let baseHours =
    isMonthlyScheme && emp.fixedBaseHours ? emp.fixedBaseHours : monthlyStdHours;
  // 근로시간표가 비어 있으면(소정 0시간) 통상시급 분모가 0 이 되어 **오버타임·연차수당이
  // 전부 0원**으로 나간다 — 시간이 시트에 실리고 별첨 내역서까지 붙는데 지급액만 0 이라
  // 아무도 눈치채지 못한다(김수민 8월). 조용히 덜 주는 쪽으로 틀리므로 법정 기준
  // 209시간(주 40시간, (40+8)×4.345)으로 환산한다. 보강 화면·슬랙 DM 이 쓰는
  // hourlyWageOf(lib/makeup-service.ts)와 같은 폴백이라 두 자리의 통상시급이 갈라지지 않는다.
  if (isMonthlyScheme && baseHours <= 0) {
    baseHours = 209;
    notes.push(
      "⚠️ 근로시간표가 비어 있어 통상시급을 209시간(주 40시간 기준)으로 환산했습니다. " +
        "직원 정보에 근로시간표를 채우면 계약 소정근로시간 기준으로 다시 계산됩니다."
    );
  }

  // --- 일할계산 비율 (월중 입/퇴사·휴직·휴업). 비율제는 매출 기반이라 미적용 ---
  const rawRatio = month.prorationRatio ?? 1;
  const prorate =
    emp.payScheme === "RATIO" ? 1 : Math.min(Math.max(rawRatio, 0), 1);
  // 휴직·휴업이 낀 달은 '재직비율' 이라고 적지 않는다 — 재직은 했고 정상 급여만 안 나간 날이다.
  // 무엇이 줄었는지는 급여형태마다 다르다(완전비율제는 그대로, 시급제 실근로 기록은 수당만).
  // 유급휴직 급여·휴업수당이 있으면 같은 줄이 그 금액을 함께 적는다(아래 leavePayP).
  const unpaid = month.unpaidLeave ?? null;
  if (unpaid)
    notes.push(
      unpaidLeaveCalcNote(
        unpaid,
        emp.payScheme === "RATIO"
          ? "RATIO"
          : emp.payScheme === "HOURLY" &&
              !isEstimatedHourly({ payScheme: emp.payScheme, workedHours: month.workedHours })
            ? "HOURLY_ACTUAL"
            : "PRORATED"
      )
    );
  else if (prorate < 1) notes.push(`일할계산 적용 (재직비율 ${(prorate * 100).toFixed(1)}%)`);

  // --- 포괄임금 분해 (월급제/인센티브) — 계약서 제4조와 같은 계산을 쓴다 ---
  const inclusive = inclusiveWageBreakdown({
    baseWage: emp.baseWage,
    mealAllow: emp.mealAllow,
    carAllow: emp.carAllow,
    baseHours,
    otHours: fixedOt,
    nightHours: fixedNight,
    // 경업금지 보상금은 월급제·인센티브 근로계약에만 있다(시급제·위탁은 계약서 양식이 다르다)
    nonCompetePay: isMonthlyScheme ? emp.nonCompetePay : 0,
    prorate,
  });
  // 경업금지 보상금 — 근로계약은 총액 안에서 뗀 몫(여기), 위탁(완전비율제)은 매출 × 비율(아래 RATIO 분기)
  let nonCompeteP = isMonthlyScheme ? inclusive.nonCompetePay : 0;
  // 비율제 근로계약 — 식대·차량유지비(비과세)는 비율급 **안에서** 뗀다(아래 RATIO 분기). 그 밖은 null.
  let ratioMealP: number | null = null;
  let ratioCarP: number | null = null;
  let ratioPayTotal: number | null = null;
  let ratioHourlyBasis: { wage: number; hours: number } | null = null;

  // --- 통상시급 ---
  let hourlyWage = 0;
  if (emp.payScheme === "HOURLY") {
    hourlyWage = emp.baseWage; // 시급 자체
  } else if (emp.payScheme === "RATIO") {
    // 위탁은 통상시급 개념이 없다. 비율제 근로자는 그 달 비율급이 나와야 정해지므로 아래 분기에서 정한다.
    hourlyWage = 0;
  } else {
    // 월급제/인센티브: 기준급여 ÷ (소정 + 1.5×약정연장 + 0.5×약정야간).
    // 포괄임금 약정이 없으면 분모가 소정시간뿐이라 기존 계산과 같다.
    hourlyWage = inclusive.hourlyWage;
  }

  // --- 기본급 ---
  let baseP = 0;
  let weeklyHolidayP = 0;
  if (emp.payScheme === "HOURLY") {
    // 시간기록표를 올렸으면 그 실근로시간, 아니면 계약 근로시간표로 **추정**한다.
    // 추정치는 결근·지각·추가근무가 하나도 반영되지 않은 '만근 가정' 값이므로 명세서에 반드시 남긴다.
    const estimated = isEstimatedHourly({
      payScheme: emp.payScheme,
      workedHours: month.workedHours,
    });
    const monthHours = estimated
      ? weeklyContractual * WEEKS_PER_MONTH * prorate // 스케줄 기반 추정
      : month.workedHours!; // 실제 근로시간 입력 시 그대로 사용(일할 이미 반영됨)
    baseP = round0(emp.baseWage * monthHours);
    if (estimated)
      notes.push(
        `⚠️ 시간기록표 미반영 — 계약 근로시간표로 추정했습니다 ` +
          `(주 ${weeklyContractual}시간 × ${WEEKS_PER_MONTH}주 = ${monthHours.toFixed(2)}시간, 만근 가정). ` +
          `실제 출퇴근 기록을 올리면 실근로 기준으로 다시 계산됩니다.`
      );
    // 시급제 주휴수당 — 요건은 lib/timesheet.ts 에서 **1주 단위**로 판정한다
    // (주5일 계약=계약 근무요일 개근 / 주2~4일=그 주 실근로 15시간, 둘 다 1주 근로관계 존속 필요)
    if (contractor) {
      // 위탁계약: 근로자가 아니므로 주휴 자체가 없다. 주 15시간을 넘겨도 마찬가지.
      weeklyHolidayP = 0;
      notes.push("위탁계약(프리랜서) — 주휴수당 미적용 (계약 시급으로만 지급)");
    } else if (month.weeklyHolidayHours != null) {
      weeklyHolidayP = round0(emp.baseWage * month.weeklyHolidayHours);
      notes.push(
        month.weeklyHolidayHours > 0
          ? `주휴수당: 주휴시간 ${month.weeklyHolidayHours.toFixed(2)}시간 (요건을 갖춘 주만 부여)`
          : "주휴수당: 요건을 갖춘 주가 없어 미발생 (계약 근무요일 개근 또는 주 15시간 이상)"
      );
    } else {
      weeklyHolidayP = round0(emp.baseWage * weeklyHoliday * WEEKS_PER_MONTH * prorate);
      if (weeklyHoliday === 0)
        notes.push("주휴수당: 계약 주 소정근로가 15시간 미만이라 미발생 (§18③ 초단시간)");
      else
        notes.push(
          `주휴수당: 계약 근로시간표 기준 추정 — 매주 요건을 갖춘 것으로 보고 ` +
            `주 ${weeklyHoliday}시간 × ${WEEKS_PER_MONTH}주로 계산했습니다. ` +
            `시간기록표를 올리면 주별로 다시 판정합니다.`
        );
    }
  } else if (emp.payScheme === "RATIO") {
    const rev = month.classRevenue ?? 0;
    const pct = emp.ratioPercent ?? 0;
    const fee = round0(rev * pct);
    const floor = emp.ratioMinGuarantee ?? 0;
    baseP = Math.max(fee, floor);
    notes.push(`비율제: 매출 ${rev.toLocaleString()}원 × ${(pct * 100).toFixed(1)}%`);
    if (floor > 0) {
      notes.push(
        baseP > fee
          ? `최저보장 적용: 산출 수수료 ${fee.toLocaleString()}원 → 보장액 ${floor.toLocaleString()}원 (만근 조건 충족 시)`
          : `최저보장 ${floor.toLocaleString()}원 — 산출 수수료가 이를 넘어 그대로 지급`
      );
    }
    // 경업금지 보상금 — 같은 매출에 보상금 비율을 곱해 수수료·비율급과 **별도로** 더한다.
    // 최저보장은 수수료·비율급에만 걸린다 — 보상금은 언제나 매출 × 비율이다.
    //  · 위탁: 강의위탁계약서 제5조·제7조(사업소득 3.3% 가 함께 걸린다).
    //  · 비율제 근로계약: 근로계약서 제4조·제8조. **상한 안에 함께 센다**(아래).
    //    경업금지 약정의 당사자가 이 회사라 보상금 자체는 언제나 이 회사가 준다.
    //    **통상시급에는 넣지 않는다**(아래 통상시급 — 보상금은 근로의 대가가 아니다).
    const ncr = emp.nonCompeteRatio ?? 0;
    if (ncr > 0) {
      nonCompeteP = round0(rev * ncr);
      notes.push(
        `경업금지 보상금: 매출 ${rev.toLocaleString()}원 × ${(ncr * 100).toFixed(1)}% = ${nonCompeteP.toLocaleString()}원 ` +
          (ratioWorker
            ? `(비율급과 별도 · 근로계약서 제8조 — 제4조의 상한은 비율급과 합쳐 재고, 통상시급에는 넣지 않는다)`
            : `(용역수수료와 별도 · 강의위탁계약서 제5조·제7조)`)
      );
    }
    if (ratioWorker) {
      // ── 비율제 근로계약 ──
      // 근로소득 상한: 4대보험에 드는 경우에만 가른다(세무구분이 사업소득이면 어차피 전액 3.3%).
      //  · **① 산식 금액(매출 × 비율)과 경업금지 보상금의 합**에 건다(2026-11 결정 — 보상금까지 합쳐 상한).
      //    넘는 만큼 ① 금액에서 빼 별도 사업장이 지급한다 — 근로계약서 제4조·용역위탁계약서 제3조와 같은 식.
      //  · §47 보장급으로 올려 준 몫(baseP − fee)은 언제나 이 회사의 임금이다(근로자에게 보장한 임금이라
      //    다른 사업자에게 넘길 수 없다). 그래서 baseP 가 아니라 fee 를 가른다.
      const split = insured ? splitRatioPay(fee, emp.ratioWageCap, nonCompeteP) : { wage: fee, biz: 0 };
      bizIncomeP = split.biz;
      // 그 달 비율급 전체(① 산식 금액 또는 §47 보장급) — 아래에서 식대·차량유지비를 떼기 전의 금액
      const ratioTotal = baseP;
      // 이 회사가 주는 비율급 — 별도 사업장 몫을 뺀 나머지(보장급으로 올려 준 몫 포함)
      const ownWage = Math.max(ratioTotal - split.biz, 0);
      ratioPayTotal = ratioTotal;
      if (split.biz > 0)
        notes.push(
          // 보상금까지 합쳐 재는 상한은 '근로소득 상한' 이라고 적지 않는다 — 보상금을 근로소득으로 읽히게 한다
          `${nonCompeteP > 0 ? "근로계약서 제4조의 상한" : "근로소득 상한"} ${Math.round(
            emp.ratioWageCap ?? 0
          ).toLocaleString()}원 — 비율급 ${ratioTotal.toLocaleString()}원` +
            (nonCompeteP > 0 ? `과 경업금지 보상금 ${nonCompeteP.toLocaleString()}원의 합계` : "") +
            ` 중 ${(ownWage + nonCompeteP).toLocaleString()}원은 이 회사가 지급하고, ` +
            `넘는 ${split.biz.toLocaleString()}원은 비율급에서 빼 별도 사업장이 지급하는 사업소득(3.3%)으로 나눴습니다.`
        );
      // 식대·차량유지비(비과세) — 비율급 **안에** 있다(2026-11 정정. 근로계약서 제4조 「제①항의 임금에는 식대가
      // 포함되어 있다」). 월급제가 월 급여 총액에서 떼는 것과 같다: 비율급에서 떼어 비과세로 구분할 뿐 얹지 않으므로
      // 지급액 계는 그대로이고 과세 대상만 준다. 그 전에는 비율급 위에 얹어 계약보다 식대만큼 더 지급했다.
      //  · **이 회사가 주는 몫 안에서만** 뗀다 — 별도 사업장 몫은 사업소득이라 식대(근로소득 비과세)가 설 자리가 없다.
      //  · 이 회사 몫이 식대보다 적은 달은 그 몫만큼만 잡는다(비율급보다 많은 식대는 없다).
      const wantMeal = Math.max(round0(emp.mealAllow || 0), 0);
      const wantCar = Math.max(round0(emp.carAllow || 0), 0);
      ratioMealP = Math.min(wantMeal, ownWage);
      ratioCarP = Math.min(wantCar, ownWage - ratioMealP);
      baseP = ratioTotal - ratioMealP - ratioCarP;
      if (ratioMealP + ratioCarP > 0)
        notes.push(
          `비율급 ${ratioTotal.toLocaleString()}원에 비과세 ${(ratioMealP + ratioCarP).toLocaleString()}원(식대·차량유지비)이 ` +
            `포함되어 있습니다 — 근로계약서 제4조. 지급액 계는 그대로이고 과세 대상만 줄어듭니다.`
        );
      if (ratioMealP + ratioCarP < wantMeal + wantCar)
        notes.push(
          `⚠️ 이 회사가 지급하는 비율급(${ownWage.toLocaleString()}원)이 계약의 식대·차량유지비(${(
            wantMeal + wantCar
          ).toLocaleString()}원)보다 적어 비과세분을 ${(ratioMealP + ratioCarP).toLocaleString()}원만 잡았습니다.`
        );
      // 통상시급 — 도급(비율)제 임금은 '그 달 임금 총액 ÷ 총 근로시간'(근로기준법 시행령 §6②6).
      // 비율급에 주휴일 임금이 포함된 것으로 약정하므로(근로계약서 제4조) 월급제와 같은 월 환산시간
      // (소정+주휴)×4.345 로 나눈다. 별도 사업장 몫은 이 회사의 임금이 아니라 분자에서 뺀다.
      // 식대·차량유지비는 이 회사 몫 비율급(ownWage) 안에 이미 들어 있다 — 월급제가 총액으로 나누는 것과 같다.
      //
      // **경업금지 보상금은 넣지 않는다**(2026-11 결정 — v1.59.2. 그 전에는 넣었다). 보상금은 근로의 대가가 아니라
      // 경업금지 의무의 대가라는 것이 이 계약의 입장이다(근로계약서 제4조 「임금과 별도로」·제8조). 통상시급에 넣으면
      // 회사가 스스로 보상금을 임금(근로소득)으로 다루는 셈이라, 어떤 경우에도 근로소득의 모양으로 보이지 않게 한다.
      // 그래서 상한이 걸린 달의 분자는 상한액이 아니라 **상한액 − 보상금**이다(500만 − 45만 = 455만).
      //  ⚠ 뒤집어 보면: 보상금이 임금으로 판단되면 뺀 만큼이 연장·휴일·야간·연차수당의 차액이 된다(노무 자문 대목).
      //  월급제(총액 안에서 뗀 보상금)도 같은 원칙이다 — `inclusiveWageBreakdown` 이 총액에서 보상금을 뺀 금액으로 나눈다(v1.59.3).
      let hours = monthlyStdHours;
      if (hours <= 0) {
        hours = 209;
        notes.push(
          "⚠️ 근로시간표가 비어 있어 통상시급을 209시간(주 40시간 기준)으로 환산했습니다. " +
            "직원 정보에 근로시간표를 채우면 계약 소정근로시간 기준으로 다시 계산됩니다."
        );
      }
      // 분자 = 그 달 이 회사가 지급하는 **임금**(이 회사 몫 비율급 — 식대·차량유지비 포함). 근로계약서 제4조 ③ 과 같은 식.
      const wageBase = ownWage;
      hourlyWage = wageBase > 0 ? round0(wageBase / hours) : 0;
      ratioHourlyBasis = { wage: wageBase, hours };
      const included = [ratioMealP > 0 ? "식대" : "", ratioCarP > 0 ? "차량유지비" : ""].filter(Boolean);
      notes.push(
        `통상시급: 그 달 이 회사가 지급하는 임금 ${wageBase.toLocaleString()}원${
          included.length ? `(${included.join("·")} 포함)` : ""
        } ÷ ${hoursLabel(hours)}시간 = ${hourlyWage.toLocaleString()}원 ` +
          `(근로계약서 제4조 · 근로기준법 시행령 §6②6. 연장·휴일·야간수당과 연차수당의 기준` +
          (nonCompeteP > 0 ? ` — 경업금지 보상금은 근로의 대가가 아니라 넣지 않습니다` : "") +
          `)`
      );
    }
  } else {
    // MONTHLY / INCENTIVE — 포괄임금.
    // baseWage 는 '월 지급 총액'이며 식대·차량유지비(비과세)가 그 안에 포함돼 있다.
    // 명세서에는 과세 대상분만 기본급으로 싣고 비과세분은 아래에서 따로 표시한다.
    // (합계는 그대로 baseWage — 비과세 항목을 떼어내 세금만 줄이는 구조)
    const inclusiveNonTax = inclusive.nonTax;
    if (hasFixed) {
      // 포괄임금: 약정 시간외·야간분을 먼저 떼고 남는 것이 기본급.
      // (합계가 계약 총액과 정확히 맞도록 기본급을 잔액으로 둔다)
      baseP = inclusive.basePay;
      notes.push(
        `포괄임금 분해: 통상시급 ${hourlyWage.toLocaleString()}원 (기본급 산정 ${baseHours.toFixed(
          1
        )}시간` +
          (fixedOt ? ` · 약정 시간외 ${fixedOt}시간` : "") +
          (fixedNight ? ` · 약정 야간 ${fixedNight}시간` : "") +
          ")"
      );
      if (inclusiveNonTax > 0)
        notes.push(
          `기본급 ${emp.baseWage.toLocaleString()}원에 비과세 ${inclusiveNonTax.toLocaleString()}원(식대·차량유지비)이 포함되어 있습니다.`
        );
    } else if (inclusiveNonTax > emp.baseWage) {
      notes.push(
        `식대·차량유지비 합계(${inclusiveNonTax.toLocaleString()}원)가 기본급(${emp.baseWage.toLocaleString()}원)보다 큽니다 — 계약 조건을 확인하세요.`
      );
    } else if (inclusiveNonTax > 0) {
      notes.push(
        `기본급 ${emp.baseWage.toLocaleString()}원에 비과세 ${inclusiveNonTax.toLocaleString()}원(식대·차량유지비)이 포함되어 있어, 과세 대상 기본급은 ${(
          emp.baseWage - inclusiveNonTax
        ).toLocaleString()}원입니다.`
      );
    }
    if (!hasFixed) baseP = inclusive.basePay;
    if (nonCompeteP > 0)
      notes.push(
        // 과세 여부는 적지 않는다 — 회사 설정 스위치가 정하고(아래 nonCompeteNonTaxP), 통상시급에서는 언제나 뺀다
        `경업금지 보상금 ${nonCompeteP.toLocaleString()}원은 월 지급 총액에 포함된 금액으로, ` +
          `근로계약서 제8조에 따라 임금 항목과 구분해 지급합니다 — 근로의 대가가 아니라 통상시급에는 넣지 않습니다` +
          `(통상시급 ${hourlyWage.toLocaleString()}원 = 총액에서 보상금을 뺀 ${inclusive.hourlyBase.toLocaleString()}원 기준).`
      );
    if (inclusive.nonCompeteCapped)
      notes.push(
        `⚠️ 경업금지 보상금이 기본급으로 남는 금액보다 커서 ${nonCompeteP.toLocaleString()}원까지만 구분했습니다 — 계약 조건을 확인하세요.`
      );
  }

  // --- 인센티브 ---
  // 두 갈래가 있고 둘 다 정해져 있으면 더한다.
  //  ① 인원 기준: (가중 인원 − 기준 인원) × 기준금액
  //  ② 매출 비율: 담당 학생 수강료 매출 × 배분율 (명단 업로드로 매출이 들어온 달)
  let incentiveP = 0;
  let incentiveTier: PayrollResult["incentiveTier"] = null;
  if (emp.payScheme === "INCENTIVE") {
    const th = emp.incThreshold ?? 0;
    const per = emp.incPerStudent ?? 0;
    // 명단 기반 가중 인원(월중 입학·전출·퇴원 회차 비례)이 있으면 우선 사용
    const cnt = month.studentUnits ?? month.studentCount ?? 0;
    // 구간표가 있는 계약은 구간표로만 산정한다 — 그 인원이 드는 구간의 금액 그대로(lib/incentive-tiers.ts)
    const tiers = normalizeTiers(emp.incTiers);
    if (tiers) {
      const settled = settleTier(tiers, cnt);
      incentiveP = settled.amount;
      incentiveTier = { count: cnt, ...settled };
      notes.push(
        `인센티브(구간표): 학생 ${countLabel(cnt)}명 → ${settled.label} ${settled.amount.toLocaleString()}원`
      );
    } else {
      const over = Math.max(cnt - th, 0);
      incentiveP = round0(over * per);
      if (over > 0) {
        const cntTxt = Number.isInteger(cnt) ? String(cnt) : cnt.toFixed(3);
        notes.push(
          `인센티브: (학생 ${cntTxt}${month.studentUnits != null ? "명(가중)" : ""} - 기준 ${th}) × ${per.toLocaleString()}원`
        );
      }
    }
    // 매출 비율 인센티브 — 첨부되는 「인센티브 산정 내역서」와 같은 자리에서 반올림한다
    const revPct = emp.incRevenuePercent ?? 0;
    const rev = month.classRevenue ?? 0;
    if (revPct > 0 && rev > 0) {
      const revInc = round0(rev * revPct);
      incentiveP += revInc;
      notes.push(
        `인센티브(매출 비율): 매출 ${rev.toLocaleString()}원 × ${(revPct * 100).toFixed(1)}% = ${revInc.toLocaleString()}원`
      );
    }
  }
  // 학생수 자동산정 위에 관리자가 직접 넣은 금액을 더한다 (둘 중 하나만 써도 된다)
  const incManual = month.incentiveManual ?? 0;
  if (emp.payScheme === "INCENTIVE" && incManual !== 0) {
    incentiveP += incManual;
    notes.push(
      incentiveP === incManual
        ? `인센티브: 직접 입력 ${incManual.toLocaleString()}원`
        : `인센티브 직접 입력 ${incManual > 0 ? "+" : ""}${incManual.toLocaleString()}원 (자동산정분에 가산)`
    );
  } else {
    incentiveP += incManual;
  }

  // --- 추가(법내연장)/연장/야간/휴일 (월 입력) ---
  // 위탁계약은 §56 가산 대상이 아니라 시간이 입력돼 있어도 수당으로 잡지 않는다.
  const exH = contractor ? 0 : month.extraHours ?? 0;
  const otH = contractor ? 0 : month.overtimeHours ?? 0;
  const nightH = contractor ? 0 : month.nightHours ?? 0;
  const holH = contractor ? 0 : month.holidayHours ?? 0;
  const holOverH = contractor ? 0 : month.holidayOverHours ?? 0;
  const extraP = round0(exH * hourlyWage); // 법내연장 — 가산 없음
  // 포괄임금 약정분은 매월 고정 지급(일할 적용), 실적분은 그 위에 추가 가산
  const overtimeP = inclusive.overtimePay + round0(otH * hourlyWage * 1.5);
  const nightP = inclusive.nightPay + round0(nightH * hourlyWage * 0.5);
  // 휴일근로는 8시간까지 ×1.5, 그 초과분은 ×2.0 (근로기준법 §56②).
  // 시급제는 그 시간이 이미 실근로로 ×1.0 지급돼 있어 가산분(+0.5 / +1.0)만 더한다.
  const holMul = holidayMultipliers(emp.payScheme);
  const holidayP = round0(holH * hourlyWage * holMul.within8) + round0(holOverH * hourlyWage * holMul.over8);
  if (holMul.premiumOnly && holidayP > 0)
    notes.push(
      `휴일근로 가산: 일요일·공휴일 근로 ${holH}시간 × 시급 × 0.5` +
        (holOverH ? ` + 1일 8시간 초과 ${holOverH}시간 × 시급 × 1.0` : "") +
        ` (기본 시급분은 근로시간에 이미 포함 — 근로기준법 §56②)`
    );

  // --- 수당 (월 정액 수당은 일할 적용) ---
  // 식대·차량유지비는 월급제/인센티브에서는 기본급에서 이미 빼 두었으므로 여기서 더해도
  // 합계는 계약 총액 그대로다. **비율제 근로계약도 같다** — 위 RATIO 분기에서 비율급에서 떼어 두었다
  // (ratioMealP·ratioCarP). 시급제·위탁(완전비율제)은 기본급 개념이 달라 별도 가산으로 둔다.
  const positionP = round0((emp.positionAllow || 0) * prorate);
  const mealP = ratioMealP ?? round0((emp.mealAllow || 0) * prorate);
  const carP = ratioCarP ?? round0((emp.carAllow || 0) * prorate);
  const bonusP = month.bonus ?? 0;

  // --- 유급휴직 급여·휴업수당 ---
  // 휴직·휴업일의 정상 급여는 위에서 일할로 이미 빠졌다(`prorate`). 그 기간의 급여를 원급여 대비 비율이나
  // 직접 넣은 금액으로 **따로** 준다 — 금액은 서비스가 그 날짜의 계약 조건으로 정해 넘긴다(lib/unpaid-leave.ts).
  // 위탁계약은 근로자가 아니라 휴직·휴업 자체가 없다(등록도 막는다).
  const leavePayP = contractor ? 0 : Math.max(round0(month.leavePay ?? 0), 0);

  // --- 연차미사용수당 = 1일 통상임금(통상시급 × 1일 소정근로시간) × 미사용일수 ---
  // 위탁계약은 연차(§60) 자체가 없어 미사용수당도 없다.
  // 1일 소정근로시간은 근로시간표에서 뽑는다(주 소정 ÷ 근무일수, 상한 8) — 휴게 30분 체계라
  // 7.5시간인 직원에게 8 을 곱하면 초과사용 정산(음수) 때 1일 통상임금보다 더 깎게 된다.
  const unusedLeaveP = contractor
    ? 0
    : round0((month.unusedLeaveDays ?? 0) * hourlyWage * dailyLeaveHours(emp.schedule));

  const gross =
    baseP +
    extraP +
    overtimeP +
    nightP +
    holidayP +
    weeklyHolidayP +
    positionP +
    mealP +
    carP +
    nonCompeteP +
    incentiveP +
    bonusP +
    leavePayP +
    unusedLeaveP;

  // 비과세 총액 (식대 + 차량유지비 + 기타).
  // **경업금지 보상금은 기본으로 여기 넣지 않는다** — 자동 공제 계산(AUTO)은 보상금을 과세 급여로 보고
  // 4대보험·소득세를 잰다(소득세법 §12 3호의 비과세 근로소득은 열거된 항목뿐이라 덜 떼는 쪽으로 틀리지 않게).
  // **회사 설정으로 비과세 처리를 켜면**(v1.59 — `rates.nonCompeteNonTax`) 식대처럼 넣는다. 4대보험에 드는
  // 근로계약만이다 — 위탁·사업소득(3.3%)은 지급총액에 그대로 3.3% 가 걸려 비과세 근로소득이 설 자리가 없다.
  // 통상시급·퇴직급여 산정기준·지급액 계는 그대로다(세무 처리만 달라진다).
  const nonCompeteNonTaxP = rates.nonCompeteNonTax === true && insured ? Math.max(nonCompeteP, 0) : 0;
  if (nonCompeteNonTaxP > 0)
    notes.push(
      `경업금지 보상금 ${nonCompeteNonTaxP.toLocaleString()}원을 자동 공제 산정 기준에서 제외했습니다 — 회사 설정` +
        `(4대보험·근로소득세 기준에서 제외).`
    );
  const nonTax = mealP + carP + (emp.nonTaxTotal ?? 0) + nonCompeteNonTaxP;
  const taxableGross = Math.max(gross - nonTax, 0);

  // --- 공제 ---
  let pensionD = 0,
    employmentD = 0,
    healthD = 0,
    longTermD = 0,
    incomeTaxD = 0,
    localTaxD = 0;

  // 비율제 근로자의 상한 초과분 — 별도 사업장이 지급하는 사업소득이라 법정공제(근로소득)와 따로 뗀다
  let bizTaxD = 0,
    bizLocalTaxD = 0;
  // 4대보험·근로소득세의 기준 — 별도 사업장 몫은 이 회사의 보수가 아니다
  const wageTaxable = Math.max(taxableGross - bizIncomeP, 0);

  // 위탁계약은 근로자가 아니라 4대보험 가입 대상이 아니므로, 세무구분이 실수로
  // EMPLOYEE 로 남아 있어도 보험료를 떼지 않는다 (사업소득 3.3% 로 처리).
  if (!insured) {
    // 사업소득 3.3% (지급총액 기준)
    incomeTaxD = floor10(gross * rates.businessIncomeTax);
    localTaxD = floor10(incomeTaxD * rates.localIncomeTaxRate);
    if (contractor && emp.incomeType !== "FREELANCE")
      notes.push(
        "위탁계약(프리랜서)이라 4대보험을 공제하지 않고 사업소득 3.3%로 처리했습니다 — " +
          "계약의 세무구분을 '사업소득(3.3%)'으로 맞춰 주세요."
      );
  } else {
    // 4대보험 (보수월액 = 과세급여 기준). 비율제 근로자의 상한 초과분은 빼고 잰다(wageTaxable).
    const pensionBase = Math.min(
      Math.max(wageTaxable, rates.pensionBaseMin),
      rates.pensionBaseMax
    );
    pensionD = floor10(pensionBase * rates.nationalPension);
    employmentD = floor10(wageTaxable * rates.employment);
    healthD = floor10(wageTaxable * rates.health);
    longTermD = floor10(healthD * rates.longTermCare);
    incomeTaxD = lookupIncomeTax(wageTaxable, emp.dependents, taxTable);
    localTaxD = floor10(incomeTaxD * rates.localIncomeTaxRate);
    if (bizIncomeP > 0) {
      ({ tax: bizTaxD, local: bizLocalTaxD } = businessWithholding(bizIncomeP, rates));
      notes.push(
        `별도 사업장 사업소득 ${bizIncomeP.toLocaleString()}원 — 사업소득세 ${bizTaxD.toLocaleString()}원 + ` +
          `지방소득세 ${bizLocalTaxD.toLocaleString()}원 원천징수 (4대보험·근로소득세 대상에서 제외)`
      );
    }
  }

  // --- 퇴직유보금: 인센티브 계약은 **인센티브 원천액**의 1/12(8.3%)를 별도통장 송금(공제) ---
  // 확인서 제6조. 위탁계약은 퇴직급여 대상이 아니므로 유보하지 않는다.
  //
  // **상여금(`bonusP`)은 대상이 아니다** — 이 칸은 비정기 특별상여 자리라 평균임금에
  // 들어가지 않는 경우가 많다. 인센티브는 `인센티브` 칸(학생수 자동산정 + 직접 입력)에 넣는다.
  //
  // 다른 공제와 달리 **10원 절사를 하지 않고 원 단위로 반올림**한다 — 세무사무소에 넘기던
  // 기존 시트가 그렇게 적립해 왔다(200,000원 → 16,667원. 절사하면 16,660원이 되어 어긋난다).
  // 유보금은 법정공제가 아니라 직원 몫으로 떼어 두는 돈이라 깎지 않는 쪽이 맞기도 하다.
  let retentionD = 0;
  if (!contractor && emp.payScheme === "INCENTIVE" && incentiveP > 0) {
    retentionD = round0(incentiveP * RETENTION_RATE);
    notes.push(
      `퇴직유보금: 인센티브 ${incentiveP.toLocaleString()}원 × 1/12(8.3%) = ${retentionD.toLocaleString()}원 (별도통장 송금)`
    );
  }

  const otherD = 0;
  const totalDeduct =
    pensionD +
    employmentD +
    healthD +
    longTermD +
    incomeTaxD +
    localTaxD +
    bizTaxD +
    bizLocalTaxD +
    retentionD +
    otherD;
  const net = gross - totalDeduct;

  return {
    hourlyWage,
    weeklyContractual,
    weeklyHoliday,
    monthlyStdHours: round0(monthlyStdHours),
    baseP,
    extraP,
    overtimeP,
    nightP,
    holidayP,
    weeklyHolidayP,
    positionP,
    mealP,
    carP,
    ratioPayTotal,
    ratioHourlyBasis,
    nonCompeteP,
    nonCompeteNonTaxP,
    incentiveP,
    incentiveTier,
    bonusP,
    leavePayP,
    unusedLeaveP,
    gross,
    bizIncomeP,
    pensionD,
    employmentD,
    healthD,
    longTermD,
    incomeTaxD,
    localTaxD,
    bizTaxD,
    bizLocalTaxD,
    retentionD,
    otherD,
    totalDeduct,
    net,
    taxableGross,
    wageTaxable,
    notes,
  };
}
