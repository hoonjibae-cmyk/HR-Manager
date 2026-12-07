// 3.3%(사업소득 원천징수)로 맺는 계약의 위험 방지 장치 — 누구에게 적용하는가, 무엇이 저장되는가.
//  · 「4대보험 기준 시급」은 **조교팀**의 3.3% 시급제 근로계약에만 적는다.
//  · 「사업소득세(3.3%) 신청 확인서」는 3.3% 로 진행하는 **근로계약자**에게만 낸다(위탁계약자 제외).
// 계약서·확인서 문구는 lib/insured-wage-docs.test.ts 가 본다.
import { describe, it, expect } from "vitest";
import {
  defaultsToFreelance,
  defaultIncomeType,
  insuredWageApplies,
  bizIncomeConfirmApplies,
  insuredWageError,
  normalizeInsuredWage,
  resolveInsuredWage,
  insuredWageDiff,
  insuredWageWarning,
  mealAllowOnIncomeSwitch,
  incomeTypeOnDepartmentChange,
  INSURED_WAGE_REQUIRED_MESSAGE,
  BIZ_INCOME_CONFIRM_CONTRACTOR_MESSAGE,
  BIZ_INCOME_CONFIRM_NOTE,
  INSURED_MONTHLY_DEPT,
  insuredMonthlyApplies,
  insuredMonthlyError,
  resolveInsuredMonthly,
  insuredMonthlyTotal,
  insuredMonthlyWarning,
  INSURED_MONTHLY_REQUIRED_MESSAGE,
  INSURED_MONTHLY_NOTE,
} from "./insured-wage";
import { NON_COMPETE_REQUIRED_DEPT } from "./non-compete";

const HOURLY_33 = { payScheme: "HOURLY", incomeType: "FREELANCE", isContractor: false };
const TA = "조교팀";

describe("조교팀은 3.3%(사업소득)가 기본값이다", () => {
  it("부서 이름에 '조교' 가 들면 기본값이 3.3%", () => {
    expect(defaultsToFreelance("조교팀")).toBe(true);
    expect(defaultsToFreelance("수학 조교팀")).toBe(true);
    expect(defaultIncomeType("조교팀")).toBe("FREELANCE");
  });

  it("다른 부서·빈 부서는 예전 그대로 4대보험이 기본값", () => {
    for (const d of ["교수부", "교육운영팀", "경영지원", "", null, undefined]) {
      expect(defaultsToFreelance(d)).toBe(false);
      expect(defaultIncomeType(d)).toBe("EMPLOYEE");
    }
  });
});

describe("4대보험 기준 시급을 적는 계약 — 조교팀의 시급제 근로계약 + 세무구분 3.3%", () => {
  it("조교팀 · 시급제 · 3.3% · 위탁 아님이면 적는다", () => {
    expect(insuredWageApplies(TA, HOURLY_33)).toBe(true);
    expect(insuredWageApplies("수학 조교팀", HOURLY_33)).toBe(true);
    // 위탁 여부를 안 넘긴 것(null·undefined)은 위탁이 아닌 것으로 본다
    expect(insuredWageApplies(TA, { payScheme: "HOURLY", incomeType: "FREELANCE" })).toBe(true);
  });

  it("조교팀이 아니면 적지 않는다 — 전환 시 시급이 낮아지는 것은 조교팀에만 적용한다", () => {
    for (const d of ["교육운영팀", "교수부", "경영지원", "", null, undefined])
      expect(insuredWageApplies(d, HOURLY_33)).toBe(false);
  });

  it("4대보험 계약에는 적지 않는다 — 그 계약의 시급이 곧 4대보험 시급이다", () => {
    expect(insuredWageApplies(TA, { ...HOURLY_33, incomeType: "EMPLOYEE" })).toBe(false);
  });

  it("시급제가 아니면 적지 않는다(월급제·인센티브·완전비율제)", () => {
    for (const payScheme of ["MONTHLY", "INCENTIVE", "RATIO"])
      expect(insuredWageApplies(TA, { ...HOURLY_33, payScheme })).toBe(false);
  });

  it("위탁계약(프리랜서)에는 적지 않는다 — 4대보험으로 '진행' 할 근로관계가 아니다", () => {
    expect(insuredWageApplies(TA, { ...HOURLY_33, isContractor: true })).toBe(false);
  });

  it("세무구분을 모르면(null) 적지 않는다 — 넘겨짚어 3.3% 문구를 넣지 않는다", () => {
    expect(insuredWageApplies(TA, { payScheme: "HOURLY", incomeType: null })).toBe(false);
  });

  it("대상인 새 계약은 필수다 — 안내 문구가 무엇을 넣어야 하는지와 빼는 길을 함께 적는다", () => {
    expect(INSURED_WAGE_REQUIRED_MESSAGE).toContain("조교팀");
    expect(INSURED_WAGE_REQUIRED_MESSAGE).toContain("4대보험 기준 시급");
    expect(INSURED_WAGE_REQUIRED_MESSAGE).toContain("적지 않음");
  });
});

describe("사업소득세(3.3%) 신청 확인서를 받는 사람 — 3.3% 로 진행하는 근로계약자", () => {
  const W = { incomeType: "FREELANCE", isContractor: false, ratioEmployee: false };

  it("3.3% 근로계약자는 급여형태와 무관하게 받는다 — 시급제 조교만이 아니라 일반 직원도", () => {
    for (const payScheme of ["HOURLY", "MONTHLY", "INCENTIVE"])
      expect(bizIncomeConfirmApplies({ ...W, payScheme })).toBe(true);
  });

  it("4대보험 계약자는 받지 않는다", () => {
    expect(bizIncomeConfirmApplies({ ...W, payScheme: "MONTHLY", incomeType: "EMPLOYEE" })).toBe(false);
  });

  it("위탁계약 강사는 받지 않는다 — 완전비율제(강의위탁)와 위탁 체크가 켜진 계약", () => {
    expect(bizIncomeConfirmApplies({ ...W, payScheme: "RATIO" })).toBe(false);
    expect(bizIncomeConfirmApplies({ ...W, payScheme: "RATIO", ratioEmployee: null })).toBe(false);
    expect(bizIncomeConfirmApplies({ ...W, payScheme: "HOURLY", isContractor: true })).toBe(false);
    expect(bizIncomeConfirmApplies({ ...W, payScheme: "MONTHLY", isContractor: true })).toBe(false);
  });

  it("세무구분을 모르거나 대상이 없으면 받지 않는다", () => {
    expect(bizIncomeConfirmApplies({ ...W, payScheme: "HOURLY", incomeType: null })).toBe(false);
    expect(bizIncomeConfirmApplies(null)).toBe(false);
    expect(bizIncomeConfirmApplies(undefined)).toBe(false);
  });

  it("거절 문구가 위탁계약자에게 맞는 서류를 가리킨다", () => {
    expect(BIZ_INCOME_CONFIRM_CONTRACTOR_MESSAGE).toContain("위탁계약");
    expect(BIZ_INCOME_CONFIRM_CONTRACTOR_MESSAGE).toContain("개인사업자 지위 확인서");
  });

  it("화면의 한계 안내는 확인서에 없는 조항(사업주 부담분)을 있는 것처럼 적지 않는다", () => {
    expect(BIZ_INCOME_CONFIRM_NOTE).toContain("사업주 부담분은 확인서에 적지 않습니다");
    expect(BIZ_INCOME_CONFIRM_NOTE).toContain("근로자 부담분");
  });

  it("화면의 한계 안내는 '지나간 기간은 소급을 요청할 수 없다' 가 당사자 사이의 확인일 뿐임을 적는다", () => {
    // 확인서에 그렇게 적었다고 소급 적용이 법으로 막히는 것이 아니다 — 담당자가 '소급은 불가능하다' 고 설명하지 않게
    expect(BIZ_INCOME_CONFIRM_NOTE).toContain("소급 적용을 요청할 수 없다");
    expect(BIZ_INCOME_CONFIRM_NOTE).toContain("막지 못합니다");
  });
});

describe("입력 검사 — 화면과 서버가 같은 함수를 쓴다", () => {
  it("비어 있으면 통과(필수 여부는 따로 본다)", () => {
    for (const v of [null, undefined, ""]) expect(insuredWageError(v)).toBeNull();
  });

  it("1원 이상의 정수만 받는다", () => {
    expect(insuredWageError(11000)).toBeNull();
    expect(insuredWageError("11000")).toBeNull();
    expect(insuredWageError(0)).toMatch(/1원 이상/);
    expect(insuredWageError(-100)).toMatch(/1원 이상/);
    expect(insuredWageError(10999.5)).toMatch(/정수/);
    expect(insuredWageError("만천원")).toMatch(/숫자/);
  });

  it("시급으로 보기에 너무 큰 값은 거른다 — 월 급여를 잘못 적은 것", () => {
    expect(insuredWageError(2_200_000)).toMatch(/시급/);
    expect(insuredWageError(1_000_000)).toBeNull();
  });

  it("정리 — 문자열 숫자는 정수로, 빈 값은 null", () => {
    expect(normalizeInsuredWage("11000")).toBe(11000);
    expect(normalizeInsuredWage(11000)).toBe(11000);
    expect(normalizeInsuredWage("")).toBeNull();
    expect(normalizeInsuredWage(null)).toBeNull();
    expect(normalizeInsuredWage(0)).toBeNull();
  });
});

describe("저장할 값 정하기 — 신규 계약·조건 수정·직원 등록이 같은 규칙", () => {
  it("대상 계약이면 넣은 값을 저장한다", () => {
    expect(resolveInsuredWage({ raw: "11000", fallback: null, ...HOURLY_33, department: TA })).toEqual({ value: 11000, error: null });
  });

  it("요청에 없으면(undefined) 기존 값을 잇는다 — 다른 칸만 고친 수정에서 지워지지 않게", () => {
    expect(resolveInsuredWage({ raw: undefined, fallback: 11000, ...HOURLY_33, department: TA })).toEqual({ value: 11000, error: null });
  });

  it("비워 보내면(null·빈 문자열) 지운다", () => {
    expect(resolveInsuredWage({ raw: null, fallback: 11000, ...HOURLY_33, department: TA }).value).toBeNull();
    expect(resolveInsuredWage({ raw: "", fallback: 11000, ...HOURLY_33, department: TA }).value).toBeNull();
  });

  it("대상이 아닌 계약으로 바꾸면 남은 값을 지운다 — 4대보험 계약서에 3.3% 문구가 남지 않게", () => {
    expect(resolveInsuredWage({ raw: 11000, fallback: 11000, ...HOURLY_33, department: TA, incomeType: "EMPLOYEE" })).toEqual({
      value: null,
      error: null,
    });
    expect(resolveInsuredWage({ raw: undefined, fallback: 11000, ...HOURLY_33, department: TA, payScheme: "MONTHLY" }).value).toBeNull();
    expect(resolveInsuredWage({ raw: undefined, fallback: 11000, ...HOURLY_33, department: TA, isContractor: true }).value).toBeNull();
  });

  it("조교팀이 아니면 넣은 값도 저장하지 않는다 — 다른 부서의 3.3% 시급제 계약에는 이 칸이 없다", () => {
    for (const department of ["교육운영팀", "", null, undefined]) {
      expect(resolveInsuredWage({ raw: 11000, fallback: null, ...HOURLY_33, department })).toEqual({
        value: null,
        error: null,
      });
      // 예전에 넣어 둔 값(칸이 선택이던 때)도 다음 저장에서 지운다 — 화면에 안 보이는 값이 남지 않게
      expect(resolveInsuredWage({ raw: undefined, fallback: 11000, ...HOURLY_33, department }).value).toBeNull();
    }
  });

  it("잘못된 값이면 저장하지 않고 이유를 돌려준다", () => {
    const r = resolveInsuredWage({ raw: -1, fallback: 11000, ...HOURLY_33, department: TA });
    expect(r.value).toBeNull();
    expect(r.error).toMatch(/1원 이상/);
  });

  it("대상이 아니면 잘못된 값이어도 그냥 지운다(막을 이유가 없다)", () => {
    expect(resolveInsuredWage({ raw: -1, fallback: null, ...HOURLY_33, department: TA, incomeType: "EMPLOYEE" })).toEqual({
      value: null,
      error: null,
    });
  });
});

describe("미리보기 — 두 시급의 차이", () => {
  it("차액과 비율을 낸다", () => {
    expect(insuredWageDiff(12000, 11000)).toEqual({ diff: -1000, pct: -8.3 });
    expect(insuredWageDiff(12000, 12000)).toEqual({ diff: 0, pct: 0 });
  });

  it("어느 한쪽이 없으면 내지 않는다", () => {
    expect(insuredWageDiff(0, 11000)).toBeNull();
    expect(insuredWageDiff(12000, null)).toBeNull();
  });

  it("4대보험 기준 시급이 3.3% 기준 시급보다 낮지 않으면 알린다(막지는 않는다)", () => {
    expect(insuredWageWarning(12000, 11000)).toBeNull();
    expect(insuredWageWarning(12000, 12000)).toMatch(/같습니다/);
    expect(insuredWageWarning(12000, 13000)).toMatch(/높습니다/);
    expect(insuredWageWarning(12000, null)).toBeNull();
  });
});

describe("세무구분을 바꿀 때의 식대 — 보이지 않는 칸에 값을 채우지 않는다", () => {
  it("월급제·인센티브는 예전 그대로 — 4대보험이면 20만원, 3.3% 면 0", () => {
    for (const payScheme of ["MONTHLY", "INCENTIVE"]) {
      expect(mealAllowOnIncomeSwitch({ to: "EMPLOYEE", payScheme, current: 0 })).toBe(200_000);
      expect(mealAllowOnIncomeSwitch({ to: "FREELANCE", payScheme, current: 200_000 })).toBe(0);
    }
  });

  it("시급제를 4대보험으로 바꿔도 식대를 채우지 않는다 — 칸이 없고, 엔진은 시급제의 식대를 시급 위에 더한다", () => {
    expect(mealAllowOnIncomeSwitch({ to: "EMPLOYEE", payScheme: "HOURLY", current: 0 })).toBe(0);
    expect(mealAllowOnIncomeSwitch({ to: "EMPLOYEE", payScheme: "HOURLY", current: "" })).toBe(0);
  });

  it("시급제에 이미 들어 있던 값은 그대로 둔다(조용히 지우지도 않는다)", () => {
    expect(mealAllowOnIncomeSwitch({ to: "EMPLOYEE", payScheme: "HOURLY", current: 100_000 })).toBe(100_000);
  });

  it("3.3% 로 바꾸면 급여형태와 무관하게 0", () => {
    expect(mealAllowOnIncomeSwitch({ to: "FREELANCE", payScheme: "HOURLY", current: 100_000 })).toBe(0);
  });
});

describe("등록 화면에서 부서를 바꿀 때의 세무구분", () => {
  it("조교팀으로 들어가면 3.3% 로 맞추고 '기본값으로 들어갔다' 고 표시한다", () => {
    expect(incomeTypeOnDepartmentChange({ to: "조교팀", incomeType: "EMPLOYEE", auto: false })).toEqual({
      incomeType: "FREELANCE",
      auto: true,
    });
  });

  it("기본값으로 들어간 3.3% 는 조교팀을 벗어나면 4대보험으로 되돌린다 — 부서를 잘못 골랐다 고친 경우", () => {
    expect(incomeTypeOnDepartmentChange({ to: "교수부", incomeType: "FREELANCE", auto: true })).toEqual({
      incomeType: "EMPLOYEE",
      auto: false,
    });
  });

  it("손으로 고른 3.3% 는 부서를 바꿔도 그대로다", () => {
    expect(incomeTypeOnDepartmentChange({ to: "교수부", incomeType: "FREELANCE", auto: false })).toEqual({
      incomeType: "FREELANCE",
      auto: false,
    });
    // 손으로 3.3% 를 고른 뒤 조교팀을 골라도 '기본값' 으로 바꿔 적지 않는다 — 다시 벗어나도 3.3% 가 남는다
    const inTa = incomeTypeOnDepartmentChange({ to: "조교팀", incomeType: "FREELANCE", auto: false });
    expect(inTa).toEqual({ incomeType: "FREELANCE", auto: false });
    expect(incomeTypeOnDepartmentChange({ to: "교육운영팀", ...inTa }).incomeType).toBe("FREELANCE");
  });

  it("조교팀에서 손으로 4대보험을 고른 뒤 부서를 바꾸면 4대보험 그대로", () => {
    expect(incomeTypeOnDepartmentChange({ to: "교수부", incomeType: "EMPLOYEE", auto: false })).toEqual({
      incomeType: "EMPLOYEE",
      auto: false,
    });
  });

  it("조교팀이 아닌 부서끼리 옮기면 아무것도 바꾸지 않는다", () => {
    expect(incomeTypeOnDepartmentChange({ to: "경영지원", incomeType: "EMPLOYEE", auto: false })).toEqual({
      incomeType: "EMPLOYEE",
      auto: false,
    });
    expect(incomeTypeOnDepartmentChange({ to: "", incomeType: "EMPLOYEE", auto: false }).incomeType).toBe("EMPLOYEE");
  });
});

/* ───────────── 교수부의 3.3% 월급제 근로계약 — 4대보험 기준 월 지급 총액 (v1.78.0) ───────────── */
//
// 「3.3% 계약을 고집하는 선생님」의 계약서에 — 3.3% 로 받는 월 지급 총액과 별개로, 4대보험이 (소급해서라도) 적용되면
// 그 금액이 아니라 얼마로 진행하는지를 적는다. 조교팀의 4대보험 기준 시급과 같은 틀의 월급제 짝이다.
// 계약서·확인서 문구는 lib/insured-monthly-docs.test.ts 가 본다.

const MONTHLY_33 = { payScheme: "MONTHLY", incomeType: "FREELANCE", isContractor: false };
const FACULTY = "교수부";

describe("4대보험 기준 월 지급 총액을 적는 계약 — 교수부의 월급제·인센티브 근로계약 + 세무구분 3.3%", () => {
  it("교수부 · 월급제(또는 월급+인센티브) · 3.3% · 위탁 아님이면 적는다", () => {
    expect(insuredMonthlyApplies(FACULTY, MONTHLY_33)).toBe(true);
    expect(insuredMonthlyApplies(FACULTY, { ...MONTHLY_33, payScheme: "INCENTIVE" })).toBe(true);
    expect(insuredMonthlyApplies("수학 교수부", MONTHLY_33)).toBe(true);
    // 위탁 여부를 안 넘긴 것(null·undefined)은 위탁이 아닌 것으로 본다
    expect(insuredMonthlyApplies(FACULTY, { payScheme: "MONTHLY", incomeType: "FREELANCE" })).toBe(true);
  });

  it("교수부가 아니면 적지 않는다 — 다른 부서의 3.3% 월급제 직원에게는 전환 시 급여를 정해 두지 않는다", () => {
    for (const d of ["교육운영팀", "조교팀", "경영지원", "", null, undefined])
      expect(insuredMonthlyApplies(d, MONTHLY_33)).toBe(false);
  });

  it("대상 부서는 근로계약서에 경업금지 조항이 들어가는 부서와 같다 — 부서 이름을 바꾸면 둘 다 고친다", () => {
    expect(INSURED_MONTHLY_DEPT).toBe(NON_COMPETE_REQUIRED_DEPT);
  });

  it("4대보험 계약에는 적지 않는다 — 그 계약의 월 급여 총액이 곧 4대보험 금액이다", () => {
    expect(insuredMonthlyApplies(FACULTY, { ...MONTHLY_33, incomeType: "EMPLOYEE" })).toBe(false);
  });

  it("시급제·완전비율제에는 적지 않는다 — '월 지급 총액' 이 없다", () => {
    for (const payScheme of ["HOURLY", "RATIO"])
      expect(insuredMonthlyApplies(FACULTY, { ...MONTHLY_33, payScheme })).toBe(false);
  });

  it("위탁계약(프리랜서)에는 적지 않는다 — 4대보험으로 '진행' 할 근로관계가 아니다", () => {
    expect(insuredMonthlyApplies(FACULTY, { ...MONTHLY_33, isContractor: true })).toBe(false);
  });

  it("세무구분을 모르면(null) 적지 않는다 — 넘겨짚어 3.3% 문구를 넣지 않는다", () => {
    expect(insuredMonthlyApplies(FACULTY, { payScheme: "MONTHLY", incomeType: null })).toBe(false);
  });

  it("시급제의 짝(조교팀 4대보험 기준 시급)과 한 계약에 함께 걸리지 않는다 — 급여형태가 가른다", () => {
    // 부서 이름에 두 낱말이 다 들어 있어도 한 계약에는 둘 중 하나만 적는다
    for (const payScheme of ["HOURLY", "MONTHLY", "INCENTIVE", "RATIO"]) {
      const c = { ...MONTHLY_33, payScheme };
      expect(insuredWageApplies("교수부 조교팀", c) && insuredMonthlyApplies("교수부 조교팀", c)).toBe(false);
    }
  });

  it("대상인 새 계약은 필수다 — 안내 문구가 무엇을 넣어야 하는지와 빼는 길을 함께 적는다", () => {
    expect(INSURED_MONTHLY_REQUIRED_MESSAGE).toContain("교수부");
    expect(INSURED_MONTHLY_REQUIRED_MESSAGE).toContain("4대보험 기준 월 급여 총액");
    expect(INSURED_MONTHLY_REQUIRED_MESSAGE).toContain("소급 적용");
    expect(INSURED_MONTHLY_REQUIRED_MESSAGE).toContain("적지 않음");
  });

  it("화면의 한계 안내는 소급 기간의 차액 정산을 계약서가 적지 않는다는 것과 그 까닭을 적는다", () => {
    expect(INSURED_MONTHLY_NOTE).toContain("소급 적용 기간");
    expect(INSURED_MONTHLY_NOTE).toContain("차액");
    expect(INSURED_MONTHLY_NOTE).toContain("정산·반환을 적지 않습니다");
    expect(INSURED_MONTHLY_NOTE).toContain("최저임금");
  });
});

describe("4대보험 기준 월 급여 총액 — 입력 검사와 저장", () => {
  it("비어 있으면 통과(필수 여부는 따로 본다)", () => {
    for (const v of [null, undefined, ""]) expect(insuredMonthlyError(v)).toBeNull();
  });

  it("1원 이상의 정수만 받는다", () => {
    expect(insuredMonthlyError(3_600_000)).toBeNull();
    expect(insuredMonthlyError("3600000")).toBeNull();
    expect(insuredMonthlyError(0)).toMatch(/1원 이상/);
    expect(insuredMonthlyError(-100)).toMatch(/1원 이상/);
    expect(insuredMonthlyError(3_600_000.5)).toMatch(/정수/);
    expect(insuredMonthlyError("삼백육십만원")).toMatch(/숫자/);
  });

  it("월 금액으로 보기에 너무 작은 값은 거른다 — 시급이나 만원 단위로 잘못 적은 것", () => {
    expect(insuredMonthlyError(11_000)).toMatch(/너무 작습니다/); // 시급
    expect(insuredMonthlyError(360)).toMatch(/너무 작습니다/); // 만원 단위
    expect(insuredMonthlyError(99_999)).toMatch(/너무 작습니다/);
    expect(insuredMonthlyError(100_000)).toBeNull();
  });

  it("대상 계약이면 넣은 값을 저장한다", () => {
    expect(resolveInsuredMonthly({ raw: "3600000", fallback: null, ...MONTHLY_33, department: FACULTY })).toEqual({
      value: 3_600_000,
      error: null,
    });
  });

  it("요청에 없으면(undefined) 기존 값을 잇는다 — 다른 칸만 고친 수정에서 지워지지 않게", () => {
    expect(resolveInsuredMonthly({ raw: undefined, fallback: 3_600_000, ...MONTHLY_33, department: FACULTY })).toEqual({
      value: 3_600_000,
      error: null,
    });
  });

  it("비워 보내면(null·빈 문자열) 지운다", () => {
    expect(resolveInsuredMonthly({ raw: null, fallback: 3_600_000, ...MONTHLY_33, department: FACULTY }).value).toBeNull();
    expect(resolveInsuredMonthly({ raw: "", fallback: 3_600_000, ...MONTHLY_33, department: FACULTY }).value).toBeNull();
  });

  it("대상이 아닌 계약으로 바꾸면 남은 값을 지운다 — 4대보험 계약서에 3.3% 문구가 남지 않게", () => {
    const base = { raw: 3_600_000 as unknown, fallback: 3_600_000, ...MONTHLY_33, department: FACULTY as string | null };
    expect(resolveInsuredMonthly({ ...base, incomeType: "EMPLOYEE" })).toEqual({ value: null, error: null });
    expect(resolveInsuredMonthly({ ...base, raw: undefined, payScheme: "HOURLY" }).value).toBeNull();
    expect(resolveInsuredMonthly({ ...base, raw: undefined, payScheme: "RATIO" }).value).toBeNull();
    expect(resolveInsuredMonthly({ ...base, raw: undefined, isContractor: true }).value).toBeNull();
    // 다른 부서 — 넣은 값도 저장하지 않는다(그 부서의 계약에는 이 칸이 없다)
    for (const department of ["교육운영팀", "조교팀", "", null])
      expect(resolveInsuredMonthly({ ...base, department })).toEqual({ value: null, error: null });
  });

  it("잘못된 값이면 저장하지 않고 이유를 돌려준다 — 대상이 아니면 그냥 지운다", () => {
    const bad = resolveInsuredMonthly({ raw: 11_000, fallback: 3_600_000, ...MONTHLY_33, department: FACULTY });
    expect(bad.value).toBeNull();
    expect(bad.error).toMatch(/너무 작습니다/);
    expect(
      resolveInsuredMonthly({ raw: 11_000, fallback: null, ...MONTHLY_33, department: FACULTY, incomeType: "EMPLOYEE" })
    ).toEqual({ value: null, error: null });
  });
});

describe("4대보험 기준 월 지급 총액 — 계약서에 찍는 금액과 미리보기", () => {
  it("계약서의 기준급여와 같은 꼴 — 직책수당을 더한다", () => {
    expect(insuredMonthlyTotal(3_600_000, 0)).toBe(3_600_000);
    expect(insuredMonthlyTotal(3_600_000, 200_000)).toBe(3_800_000);
    expect(insuredMonthlyTotal(3_600_000, null)).toBe(3_600_000);
  });

  it("값이 없으면 0 — 직책수당만으로 금액을 지어내지 않는다", () => {
    for (const v of [null, undefined, 0]) expect(insuredMonthlyTotal(v, 200_000)).toBe(0);
  });

  it("차액과 비율은 시급제와 같은 함수로 낸다", () => {
    expect(insuredWageDiff(4_000_000, 3_600_000)).toEqual({ diff: -400_000, pct: -10 });
  });

  it("4대보험 기준 금액이 3.3% 기준 금액보다 낮지 않으면 알린다(막지는 않는다)", () => {
    expect(insuredMonthlyWarning(4_000_000, 3_600_000)).toBeNull();
    expect(insuredMonthlyWarning(4_000_000, 4_000_000)).toMatch(/같습니다/);
    expect(insuredMonthlyWarning(4_000_000, 4_200_000)).toMatch(/높습니다/);
    expect(insuredMonthlyWarning(4_000_000, null)).toBeNull();
  });
});
