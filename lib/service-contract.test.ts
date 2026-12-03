// 조교팀 위탁용역업무계약 — 판정(lib/service-contract.ts). 서식은 lib/service-contract-docs.test.ts.
import { describe, it, expect } from "vitest";
import {
  defaultsToServiceContract,
  serviceContractApplies,
  contractorOnTermsChange,
  renewalContractorDefault,
  contractorIncomeType,
  contractorProbation,
  serviceDutyOf,
  DEFAULT_SERVICE_DUTY,
} from "./service-contract";

describe("defaultsToServiceContract — 조교팀 시급제의 새 계약은 위탁이 기본값", () => {
  it("조교팀 + 시급제", () => {
    expect(defaultsToServiceContract("조교팀", "HOURLY")).toBe(true);
    expect(defaultsToServiceContract("초등 조교팀", "HOURLY")).toBe(true); // 이름 부분일치(3.3% 기본값과 같다)
  });
  it("조교팀이라도 월급제·인센티브·완전비율제는 아니다 — 요청이 단시간(시급제) 근로계약서를 바꾸는 것", () => {
    expect(defaultsToServiceContract("조교팀", "MONTHLY")).toBe(false);
    expect(defaultsToServiceContract("조교팀", "INCENTIVE")).toBe(false);
    expect(defaultsToServiceContract("조교팀", "RATIO")).toBe(false);
  });
  it("다른 부서의 시급제는 아니다", () => {
    expect(defaultsToServiceContract("교수부", "HOURLY")).toBe(false);
    expect(defaultsToServiceContract("교육운영팀", "HOURLY")).toBe(false);
    expect(defaultsToServiceContract("", "HOURLY")).toBe(false);
    expect(defaultsToServiceContract(null, "HOURLY")).toBe(false);
  });
});

describe("serviceContractApplies — 위탁용역업무계약서로 내는 계약", () => {
  it("시급제 위탁", () => {
    expect(serviceContractApplies({ payScheme: "HOURLY", isContractor: true })).toBe(true);
  });
  it("시급제 근로계약(3.3% 포함)은 근로계약서 그대로", () => {
    expect(serviceContractApplies({ payScheme: "HOURLY", isContractor: false })).toBe(false);
    expect(serviceContractApplies({ payScheme: "HOURLY", isContractor: null })).toBe(false);
  });
  it("완전비율제 위탁은 강의위탁계약서, 비율제 근로계약은 근로계약서 — 이 서식이 아니다", () => {
    expect(serviceContractApplies({ payScheme: "RATIO", isContractor: true })).toBe(false);
    expect(serviceContractApplies({ payScheme: "RATIO", ratioEmployee: true })).toBe(false);
  });
  it("월급제·인센티브 위탁은 아직 전용 서식이 없다(예전처럼 근로계약서 서식)", () => {
    expect(serviceContractApplies({ payScheme: "MONTHLY", isContractor: true })).toBe(false);
    expect(serviceContractApplies({ payScheme: "INCENTIVE", isContractor: true })).toBe(false);
  });
});

describe("contractorOnTermsChange — 직원 등록 화면의 위탁 체크칸 기본값", () => {
  it("조교팀 시급제를 고르면 위탁으로 맞춘다(기본값)", () => {
    expect(contractorOnTermsChange({ department: "조교팀", payScheme: "HOURLY", isContractor: false, auto: true })).toEqual({
      isContractor: true,
      auto: true,
    });
  });
  it("기본값으로 들어간 위탁은 조교팀을 벗어나거나 시급제가 아니게 되면 되돌린다", () => {
    expect(contractorOnTermsChange({ department: "교수부", payScheme: "HOURLY", isContractor: true, auto: true })).toEqual({
      isContractor: false,
      auto: true,
    });
    expect(contractorOnTermsChange({ department: "조교팀", payScheme: "MONTHLY", isContractor: true, auto: true })).toEqual({
      isContractor: false,
      auto: true,
    });
  });
  it("손으로 고른 값은 건드리지 않는다", () => {
    expect(contractorOnTermsChange({ department: "교수부", payScheme: "HOURLY", isContractor: true, auto: false })).toEqual({
      isContractor: true,
      auto: false,
    });
    expect(contractorOnTermsChange({ department: "조교팀", payScheme: "HOURLY", isContractor: false, auto: false })).toEqual({
      isContractor: false,
      auto: false,
    });
  });
  it("완전비율제는 체크칸이 아니라 계약 형태가 정한다 — 손대지 않는다", () => {
    expect(contractorOnTermsChange({ department: "조교팀", payScheme: "RATIO", isContractor: true, auto: true })).toEqual({
      isContractor: true,
      auto: true,
    });
  });
});

describe("renewalContractorDefault — 신규 계약 작성(갱신) 폼의 위탁 기본값", () => {
  it("조교팀의 3.3% 시급제 근로계약은 이번 계약부터 위탁으로 권한다", () => {
    expect(
      renewalContractorDefault({ department: "조교팀", payScheme: "HOURLY", incomeType: "FREELANCE", isContractor: false })
    ).toBe(true);
  });
  it("4대보험으로 바꾼 조교는 되돌리지 않는다(갱신은 지금 계약의 세무구분을 잇는다)", () => {
    expect(
      renewalContractorDefault({ department: "조교팀", payScheme: "HOURLY", incomeType: "EMPLOYEE", isContractor: false })
    ).toBe(false);
  });
  it("지금 계약이 위탁이면 부서와 무관하게 그대로 잇는다(예전 그대로)", () => {
    expect(
      renewalContractorDefault({ department: "교수부", payScheme: "HOURLY", incomeType: "FREELANCE", isContractor: true })
    ).toBe(true);
    expect(
      renewalContractorDefault({ department: "조교팀", payScheme: "MONTHLY", incomeType: "EMPLOYEE", isContractor: true })
    ).toBe(true);
  });
  it("조교팀이라도 월급제 근로계약은 근로계약 그대로", () => {
    expect(
      renewalContractorDefault({ department: "조교팀", payScheme: "MONTHLY", incomeType: "FREELANCE", isContractor: false })
    ).toBe(false);
  });
  it("다른 부서의 3.3% 시급제 근로계약은 근로계약 그대로", () => {
    expect(
      renewalContractorDefault({ department: "교육운영팀", payScheme: "HOURLY", incomeType: "FREELANCE", isContractor: false })
    ).toBe(false);
  });
});

describe("contractorIncomeType · contractorProbation — 위탁 계약의 저장값", () => {
  it("시급제·월급제 위탁은 사업소득(3.3%)으로 맞춘다", () => {
    expect(contractorIncomeType({ payScheme: "HOURLY", isContractor: true, incomeType: "EMPLOYEE" })).toBe("FREELANCE");
    expect(contractorIncomeType({ payScheme: "MONTHLY", isContractor: true, incomeType: "EMPLOYEE" })).toBe("FREELANCE");
  });
  it("근로계약은 고른 세무구분 그대로", () => {
    expect(contractorIncomeType({ payScheme: "HOURLY", isContractor: false, incomeType: "EMPLOYEE" })).toBe("EMPLOYEE");
    expect(contractorIncomeType({ payScheme: "HOURLY", isContractor: false, incomeType: "FREELANCE" })).toBe("FREELANCE");
  });
  it("완전비율제는 계약 형태가 정한다 — 손대지 않는다", () => {
    expect(contractorIncomeType({ payScheme: "RATIO", isContractor: true, incomeType: "EMPLOYEE" })).toBe("EMPLOYEE");
  });
  it("위탁 계약에는 수습이 없다", () => {
    expect(contractorProbation(true, true)).toBe(false);
    expect(contractorProbation(false, true)).toBe(true);
    expect(contractorProbation(false, false)).toBe(false);
  });
});

describe("serviceDutyOf — 계약서 제2조의 위탁 업무", () => {
  it("업무 → 직책 → 기본 문구 순서", () => {
    expect(serviceDutyOf({ duty: "학습 보조", position: "조교" })).toBe("학습 보조");
    expect(serviceDutyOf({ duty: " ", position: "조교" })).toBe("조교");
    expect(serviceDutyOf({ duty: null, position: null })).toBe(DEFAULT_SERVICE_DUTY);
  });
});
