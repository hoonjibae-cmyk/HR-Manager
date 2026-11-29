// 위탁계약자의 서약서·동의서는 본인을 「근로자」, 계약을 「근로계약」으로 적지 않는다(v1.67.2).
//
// 위탁계약서를 쓴 사람을 회사가 내미는 서류가 근로자라 부르면 회사가 스스로 근로자성을 적는 셈이 된다.
// 서류가 잘못 나가면 사람이 서명한 뒤에야 드러나므로 규칙을 못박아 둔다 —
//  · 위탁계약자: 「수탁자」·「위탁계약」(강의위탁계약서 서명란과 같은 말),
//  · 근로계약자: 받아 오던 문구 **그대로**(한 글자도 달라지면 안 된다),
//  · 신규입사 패키지는 카드가 아니라 **그 계약의 조건**으로 고른다.
import { describe, it, expect } from "vitest";
import {
  consentPromotionHtml,
  pledgeSecurityHtml,
  pledgeServiceIIHtml,
  pledgeHarassmentHtml,
  newHirePackageBodies,
  type DocCompany,
  type DocContract,
  type DocEmployee,
  type DeptDocPolicy,
} from "./documents";

const company: DocCompany = {
  name: "주식회사 가상학원",
  ceo: "가상대표",
  bizNo: "000-00-00000",
  phone: "02-000-0000",
  address: "서울시 가상구 가상로 1",
  payday: 7,
  stamp: null,
};

function emp(over: Partial<DocEmployee> = {}): DocEmployee {
  return {
    name: "가상강사",
    rrn: "900101-1000000",
    birth: "1990-01-01",
    department: "교수부",
    position: "강사",
    duty: "강의",
    address: "서울시 가상구",
    phone: "010-0000-0000",
    hireDate: new Date(Date.UTC(2026, 2, 2)),
    resignDate: null,
    incomeType: "EMPLOYEE",
    payScheme: "MONTHLY",
    isContractor: false,
    ratioEmployee: false,
    baseWage: 3_000_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    schedule: "[]",
    ...over,
  } as DocEmployee;
}

function ct(over: Partial<DocContract> = {}): DocContract {
  return {
    stage: "SHORT_TERM_1",
    templateKey: "MONTHLY",
    startDate: new Date(Date.UTC(2026, 2, 2)),
    endDate: null,
    isProbation: false,
    probationMonths: 3,
    baseWage: 3_000_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    ...over,
  } as DocContract;
}

const text = (h: string) =>
  h
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");

/** 근로계약자(월급제 · 4대보험) */
const WORKER = emp();
/** 위탁계약 강사 — 완전비율제(강의위탁계약서) */
const CONTRACTOR = emp({ payScheme: "RATIO", incomeType: "FREELANCE", isContractor: true, baseWage: 0 });
/** 시급제에 위탁 체크를 켠 계약 */
const HOURLY_CONTRACTOR = emp({ payScheme: "HOURLY", incomeType: "FREELANCE", isContractor: true, baseWage: 30_000 });
/** 비율제 근로계약(4대보험) — 같은 완전비율제지만 근로자다 */
const RATIO_WORKER = emp({ payScheme: "RATIO", ratioEmployee: true, incomeType: "EMPLOYEE", baseWage: 0 });

describe("프로필 홍보 활용 동의서 — 본인을 가리키는 말", () => {
  const doc = (e: DocEmployee) => text(consentPromotionHtml({ employee: e, company }));

  it("근로계약자는 받아 오던 문구 그대로 「근로자」", () => {
    expect(doc(WORKER)).toContain('(이하 "갑") 과 근로자 가상강사 은(는) 아래와 같이 확인, 확약합니다.');
    expect(doc(WORKER)).not.toContain("수탁자");
  });

  it("위탁계약 강사는 「수탁자」 — 문서 어디에도 근로자라고 적지 않는다", () => {
    const t = doc(CONTRACTOR);
    expect(t).toContain('(이하 "갑") 과 수탁자 가상강사 은(는) 아래와 같이 확인, 확약합니다.');
    expect(t).not.toContain("근로자");
  });

  it("판정은 급여 엔진과 같다 — 시급제 위탁은 수탁자, 비율제 근로계약(4대보험)은 근로자", () => {
    expect(doc(HOURLY_CONTRACTOR)).toContain("수탁자 가상강사");
    expect(doc(RATIO_WORKER)).toContain("근로자 가상강사");
    // 세무구분(3.3%)만으로는 위탁이 아니다 — 3.3% 를 적용 중인 근로계약자는 근로자다
    expect(doc(emp({ incomeType: "FREELANCE" }))).toContain("근로자 가상강사");
  });
});

describe("보안서약서 3항 — 계약을 가리키는 말", () => {
  const doc = (e: DocEmployee) => text(pledgeSecurityHtml({ employee: e, company, nonCompete: true }));

  it("근로계약자는 「근로계약 종료 후」 그대로", () => {
    expect(doc(WORKER)).toContain("본인은 근로계약 종료 후 6개월 동안 다음 각 호의 행위를 하지 아니한다.");
  });

  it("위탁계약자는 「위탁계약 종료 후」 — 그 사람에게는 근로계약이 없다", () => {
    const t = doc(CONTRACTOR);
    expect(t).toContain("본인은 위탁계약 종료 후 6개월 동안 다음 각 호의 행위를 하지 아니한다.");
    expect(t).not.toContain("근로계약");
    // 조항의 내용(범위)은 그대로다
    expect(t).toContain("회사 반경 2km 내에서 동일직종에 취업 또는 경영하는 행위");
  });
});

describe("복무서약서-II 1항 — 강의 범위를 정한 계약", () => {
  const doc = (e: DocEmployee) => text(pledgeServiceIIHtml({ employee: e, company }));

  it("근로계약자는 받아 오던 문구 그대로", () => {
    expect(doc(WORKER)).toContain("1. 본인은 근로계약서 정해진 근로계약범위 내에서 진행되는 강의와 관련한");
  });

  it("위탁계약자는 「위탁계약서에 정해진 위탁계약 범위」", () => {
    const t = doc(CONTRACTOR);
    expect(t).toContain("1. 본인은 위탁계약서에 정해진 위탁계약 범위 내에서 진행되는 강의와 관련한");
    expect(t).not.toContain("근로계약");
  });
});

describe("직장 내 괴롭힘 근절 서약서 2항 — 함께 일하는 사람을 가리키는 말", () => {
  const doc = (e: DocEmployee) => text(pledgeHarassmentHtml({ employee: e, company }));

  it("근로계약자는 「동료 근로자 등 이해 관계자」 그대로", () => {
    expect(doc(WORKER)).toContain("'동료 근로자 등 이해 관계자'의 인권을 존중한다");
  });

  it("위탁계약자는 「동료 강사·직원 등 이해 관계자」 — '동료 근로자' 는 본인도 근로자라는 말이 된다", () => {
    const t = doc(CONTRACTOR);
    expect(t).toContain("'동료 강사·직원 등 이해 관계자'의 인권을 존중한다");
    expect(t).not.toContain("근로자");
    // 회사의 조사·보호 의무를 적은 각주는 그대로다(법 이름이지 본인을 가리키는 말이 아니다)
    expect(t).toContain("근로기준법 제76조의2");
  });
});

describe("신규입사 패키지 — 위탁계약 강사", () => {
  const POLICY_ALL: DeptDocPolicy = {
    docPledgeServiceII: true,
    docPromotion: true,
    docHealth: true,
    docNonCompete: true,
  };
  const pkg = (e: DocEmployee, c: Partial<DocContract>) =>
    newHirePackageBodies({ employee: e, contract: ct(c), company, deptPolicy: POLICY_ALL });
  const RATIO_CT = { templateKey: "RATIO", baseWage: 0, ratioPercent: 0.4, isContractor: true, incomeType: "FREELANCE" };
  const find = (bodies: string[], mark: string) => text(bodies.find((b) => b.includes(mark)) ?? "");

  it("계약서 뒤의 서류 어디에도 「근로자」·「근로계약」이 없다", () => {
    const bodies = pkg(CONTRACTOR, RATIO_CT);
    // 첫 장은 강의위탁계약서 — 그 뒤가 확인서·서약서·동의서다(부서 서류를 모두 켠 가장 긴 묶음)
    expect(bodies[0]).toContain("강의위탁계약서");
    expect(bodies.length).toBeGreaterThanOrEqual(10);
    for (const b of bodies.slice(1)) {
      const t = text(b);
      expect(t).not.toContain("근로자");
      expect(t).not.toContain("근로계약");
    }
  });

  it("강의위탁계약서가 '근로자' 를 말하는 곳은 근로자가 아니라는 문장뿐이다", () => {
    const t = text(pkg(CONTRACTOR, RATIO_CT)[0]);
    expect(t).toContain("근로기준법상 근로자의 지위에 해당되지 않는다");
    expect(t).toContain('"을" (수탁자)');
    expect(t).not.toContain("근로자 가상강사");
    expect(t).not.toContain("근로계약");
  });

  it("근로계약자의 패키지는 받아 오던 말 그대로다", () => {
    const bodies = pkg(WORKER, {});
    expect(find(bodies, "(프로필 홍보 활용 동의)")).toContain("근로자 가상강사");
    expect(find(bodies, "보 안 서 약 서")).toContain("근로계약 종료 후 6개월");
    expect(find(bodies, "복무서약서 - II")).toContain("근로계약서 정해진 근로계약범위");
    expect(find(bodies, "(직장 내 괴롭힘 근절)")).toContain("동료 근로자 등 이해 관계자");
    // ('수탁자'·'위탁계약' 이라는 낱말 자체는 개인정보 동의서의 처리위탁 고지에도 나온다 — 본인을 가리키는 자리만 본다)
    for (const b of bodies) {
      const t = text(b);
      expect(t).not.toContain("수탁자 가상강사");
      expect(t).not.toContain("위탁계약 종료 후 6개월");
      expect(t).not.toContain("위탁계약서에 정해진");
      expect(t).not.toContain("동료 강사·직원 등 이해 관계자");
    }
  });

  it("그 계약의 조건으로 고른다 — 카드는 근로계약자(오늘의 거울)여도 이 계약이 위탁이면 위탁의 말로 적는다", () => {
    const bodies = pkg(WORKER, RATIO_CT);
    expect(find(bodies, "(프로필 홍보 활용 동의)")).toContain("수탁자 가상강사");
    expect(find(bodies, "보 안 서 약 서")).toContain("위탁계약 종료 후 6개월");
    expect(find(bodies, "복무서약서 - II")).toContain("위탁계약서에 정해진 위탁계약 범위");
    // 임금공제 동의서도 같은 조건을 따른다 — 위탁계약자에게 4대보험을 적지 않는다
    const deduction = find(bodies, "임 금 공 제 동 의 서");
    expect(deduction).toContain("사업소득세 및 지방소득세");
    expect(deduction).not.toContain("4대보험");
  });

  it("거꾸로 — 카드는 위탁이어도 이 계약이 근로계약이면 근로계약의 말로 적는다", () => {
    // 위탁 강사가 근로계약(월급제 · 4대보험)으로 바꾸는 계약을 미리 만들어 패키지를 뽑는 경우
    const monthly = pkg(CONTRACTOR, { templateKey: "MONTHLY", incomeType: "EMPLOYEE", isContractor: false });
    expect(find(monthly, "(프로필 홍보 활용 동의)")).toContain("근로자 가상강사");
    expect(find(monthly, "보 안 서 약 서")).toContain("근로계약 종료 후 6개월");
    expect(find(monthly, "임 금 공 제 동 의 서")).toContain("4대보험");
    // 비율제 근로계약(4대보험)도 근로자다
    const ratioWorker = pkg(CONTRACTOR, {
      templateKey: "RATIO",
      baseWage: 0,
      ratioPercent: 0.4,
      ratioEmployee: true,
      isContractor: false,
      incomeType: "EMPLOYEE",
    });
    expect(find(ratioWorker, "(프로필 홍보 활용 동의)")).toContain("근로자 가상강사");
    expect(find(ratioWorker, "복무서약서 - II")).toContain("근로계약서 정해진 근로계약범위");
  });

  it("시급제에 위탁 체크를 켠 계약도 서약서는 위탁의 말로 적는다", () => {
    const bodies = pkg(HOURLY_CONTRACTOR, { templateKey: "HOURLY", baseWage: 30_000, isContractor: true, incomeType: "FREELANCE" });
    expect(find(bodies, "(프로필 홍보 활용 동의)")).toContain("수탁자 가상강사");
    expect(find(bodies, "(직장 내 괴롭힘 근절)")).toContain("동료 강사·직원 등 이해 관계자");
  });
});
