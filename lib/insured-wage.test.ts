// 3.3%(사업소득 원천징수)로 맺는 시급제 근로계약의 「4대보험 기준 시급」 — 누구에게 적는가, 무엇이 저장되는가.
// 계약서 문구는 lib/insured-wage-docs.test.ts 가 본다.
import { describe, it, expect } from "vitest";
import {
  defaultsToFreelance,
  defaultIncomeType,
  insuredWageApplies,
  insuredWageRequired,
  insuredWageError,
  normalizeInsuredWage,
  resolveInsuredWage,
  insuredWageDiff,
  insuredWageWarning,
  mealAllowOnIncomeSwitch,
  incomeTypeOnDepartmentChange,
  INSURED_WAGE_REQUIRED_MESSAGE,
} from "./insured-wage";

const HOURLY_33 = { payScheme: "HOURLY", incomeType: "FREELANCE", isContractor: false };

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

describe("4대보험 기준 시급을 적는 계약 — 시급제 근로계약 + 세무구분 3.3%", () => {
  it("시급제 · 3.3% · 위탁 아님이면 적는다", () => {
    expect(insuredWageApplies(HOURLY_33)).toBe(true);
    // 위탁 여부를 안 넘긴 것(null·undefined)은 위탁이 아닌 것으로 본다
    expect(insuredWageApplies({ payScheme: "HOURLY", incomeType: "FREELANCE" })).toBe(true);
  });

  it("4대보험 계약에는 적지 않는다 — 그 계약의 시급이 곧 4대보험 시급이다", () => {
    expect(insuredWageApplies({ ...HOURLY_33, incomeType: "EMPLOYEE" })).toBe(false);
  });

  it("시급제가 아니면 적지 않는다(월급제·인센티브·완전비율제)", () => {
    for (const payScheme of ["MONTHLY", "INCENTIVE", "RATIO"])
      expect(insuredWageApplies({ ...HOURLY_33, payScheme })).toBe(false);
  });

  it("위탁계약(프리랜서)에는 적지 않는다 — 4대보험으로 '진행' 할 근로관계가 아니다", () => {
    expect(insuredWageApplies({ ...HOURLY_33, isContractor: true })).toBe(false);
  });

  it("세무구분을 모르면(null) 적지 않는다 — 넘겨짚어 3.3% 문구를 넣지 않는다", () => {
    expect(insuredWageApplies({ payScheme: "HOURLY", incomeType: null })).toBe(false);
  });
});

describe("조교팀의 새 계약은 필수", () => {
  it("조교팀 · 시급제 · 3.3% 면 필수", () => {
    expect(insuredWageRequired("조교팀", HOURLY_33)).toBe(true);
  });

  it("다른 부서는 선택 — 칸은 보이지만 비워도 된다", () => {
    expect(insuredWageRequired("교육운영팀", HOURLY_33)).toBe(false);
    expect(insuredWageRequired(null, HOURLY_33)).toBe(false);
  });

  it("조교팀이어도 대상이 아닌 계약(4대보험·월급제·위탁)이면 필수가 아니다", () => {
    expect(insuredWageRequired("조교팀", { ...HOURLY_33, incomeType: "EMPLOYEE" })).toBe(false);
    expect(insuredWageRequired("조교팀", { ...HOURLY_33, payScheme: "MONTHLY" })).toBe(false);
    expect(insuredWageRequired("조교팀", { ...HOURLY_33, isContractor: true })).toBe(false);
  });

  it("안내 문구가 무엇을 넣어야 하는지와 빼는 길을 함께 적는다", () => {
    expect(INSURED_WAGE_REQUIRED_MESSAGE).toContain("4대보험 기준 시급");
    expect(INSURED_WAGE_REQUIRED_MESSAGE).toContain("적지 않음");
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
    expect(resolveInsuredWage({ raw: "11000", fallback: null, ...HOURLY_33 })).toEqual({ value: 11000, error: null });
  });

  it("요청에 없으면(undefined) 기존 값을 잇는다 — 다른 칸만 고친 수정에서 지워지지 않게", () => {
    expect(resolveInsuredWage({ raw: undefined, fallback: 11000, ...HOURLY_33 })).toEqual({ value: 11000, error: null });
  });

  it("비워 보내면(null·빈 문자열) 지운다", () => {
    expect(resolveInsuredWage({ raw: null, fallback: 11000, ...HOURLY_33 }).value).toBeNull();
    expect(resolveInsuredWage({ raw: "", fallback: 11000, ...HOURLY_33 }).value).toBeNull();
  });

  it("대상이 아닌 계약으로 바꾸면 남은 값을 지운다 — 4대보험 계약서에 3.3% 문구가 남지 않게", () => {
    expect(resolveInsuredWage({ raw: 11000, fallback: 11000, ...HOURLY_33, incomeType: "EMPLOYEE" })).toEqual({
      value: null,
      error: null,
    });
    expect(resolveInsuredWage({ raw: undefined, fallback: 11000, ...HOURLY_33, payScheme: "MONTHLY" }).value).toBeNull();
    expect(resolveInsuredWage({ raw: undefined, fallback: 11000, ...HOURLY_33, isContractor: true }).value).toBeNull();
  });

  it("잘못된 값이면 저장하지 않고 이유를 돌려준다", () => {
    const r = resolveInsuredWage({ raw: -1, fallback: 11000, ...HOURLY_33 });
    expect(r.value).toBeNull();
    expect(r.error).toMatch(/1원 이상/);
  });

  it("대상이 아니면 잘못된 값이어도 그냥 지운다(막을 이유가 없다)", () => {
    expect(resolveInsuredWage({ raw: -1, fallback: null, ...HOURLY_33, incomeType: "EMPLOYEE" })).toEqual({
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
