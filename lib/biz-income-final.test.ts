// 사업소득세(3.3%) 신청 확인서 — 계약 종료 시(v1.76.0).
// 「3.3% 본인의지 중간확인서와 동일한 문구로 퇴직시점에 다시 한 번 작성하는 종료 확인서 — 퇴직일정이 잡힌 직원에 한해서」.
//
// 못박는 것:
//  · 조항이 계약 중 재확인과 **한 글자도 다르지 않다** — 때를 가리키는 말(머리말·2항·3항의 일부)만 다르다.
//  · 퇴직일을 적는다.
//  · 퇴사(예정)일이 없으면 발급하지 않는다(판정 함수 — 화면·서버가 같은 함수를 쓴다).
import { describe, it, expect } from "vitest";
import { confirmBusinessIncomeHtml, type DocCompany, type DocEmployee } from "./documents";
import {
  bizIncomeFinalBlock,
  bizIncomeFinalAsOf,
  isBizIncomeConfirmVariant,
  BIZ_INCOME_CONFIRM_LABEL,
  BIZ_INCOME_CONFIRM_DOC_TYPE,
  BIZ_INCOME_FINAL_NO_RESIGN_MESSAGE,
} from "./insured-wage";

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
    name: "가상조교",
    rrn: "000101-3000000",
    birth: "2000-01-01",
    department: "조교팀",
    position: "조교",
    duty: "학습 보조",
    address: "서울시 가상구",
    phone: "010-0000-0000",
    hireDate: new Date(Date.UTC(2026, 2, 2)),
    resignDate: new Date(Date.UTC(2027, 1, 28)),
    incomeType: "FREELANCE",
    payScheme: "HOURLY",
    isContractor: false,
    baseWage: 12_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    schedule: "[]",
    ...over,
  } as DocEmployee;
}

const date = new Date(Date.UTC(2027, 1, 20));
const render = (variant: "RECONFIRM" | "FINAL", e = emp(), insured: number | null = 11_000) =>
  confirmBusinessIncomeHtml({ employee: e, company, date, variant, insuredHourlyWage: insured, hourlyWage: 12_000 });
/** 번호 매긴 조항만 순서대로 */
const items = (h: string) => Array.from(h.matchAll(/<p class="list-num">(\d+)\. ([\s\S]*?)<\/p>/g)).map((m) => m[2]);

describe("계약 종료 시 확인서 — 계약 중 재확인과 같은 문구", () => {
  const re = items(render("RECONFIRM"));
  const fin = items(render("FINAL"));

  it("조항 수가 같다", () => {
    expect(fin).toHaveLength(re.length);
    expect(fin.length).toBe(9);
  });

  it("1항(요청 사실)·4항 이하(이의 제기·부담 조항·일부무효·민법)는 한 글자도 다르지 않다", () => {
    expect(fin[0]).toBe(re[0]);
    for (let i = 3; i < re.length; i++) expect(fin[i], `${i + 1}항`).toBe(re[i]);
  });

  it("2항 — 때를 가리키는 말만 다르다(퇴직일 · 마지막 지급분까지 같은 방식으로 정산)", () => {
    expect(re[1]).toContain("계약기간 중인 오늘 현재에도 같은 방식(사업소득세 3.3% 원천징수)을 유지하여 줄 것을");
    expect(fin[1]).toContain(
      "계약 종료(퇴직일 2027년 2월 28일)에 즈음한 오늘 현재에도 마지막 지급분까지 같은 방식(사업소득세 3.3% 원천징수)으로 정산하여 줄 것을"
    );
    // 앞뒤(자발성·다시 요청한다)는 그대로
    const head = "위 요청은 갑의 권유·요구나 강요에 의한 것이 아니라 <b>전적으로 본인의 자유로운 의사에 따른 자발적인 요청</b>이었으며, ";
    expect(re[1].startsWith(head)).toBe(true);
    expect(fin[1].startsWith(head)).toBe(true);
    expect(fin[1].endsWith("<b>본인의 의사로 다시 요청한다.</b>")).toBe(true);
  });

  it("3항 — '계약 종료 시까지' 만 더해진다(설명·전환 문구·4대보험 기준 시급 문장 그대로)", () => {
    expect(fin[2]).toBe(re[2].replace("현재의 방식을 유지할 것을 선택한다.", "계약 종료 시까지 현재의 방식을 유지할 것을 선택한다."));
    expect(fin[2]).toContain("요청한 시점 이후의 기간에 대하여만 적용");
    expect(fin[2]).toContain("4대보험 기준 시급 11,000원");
  });

  it("머리글 — '계약 종료 시 확인' 과 퇴직일을 적는다", () => {
    const h = render("FINAL");
    expect(h).toContain("(사업소득세 신청 — 계약 종료 시 확인)");
    expect(h).toContain("계약 종료(퇴직일 2027년 2월 28일)에 즈음하여 아래 사항을 다시 한 번 확인, 확약합니다.");
    expect(h).not.toContain("계약 중 재확인");
    expect(h).not.toContain("계약기간 중인 오늘");
  });

  it("계약 중 재확인의 머리글은 예전 그대로", () => {
    const h = render("RECONFIRM");
    expect(h).toContain("(사업소득세 신청 — 계약 중 재확인)");
    expect(h).toContain("계약기간 중인 오늘 아래 사항을 다시 한 번 확인, 확약합니다.");
    // 4항의 「계약 종료 후에도 … 이의 제기」는 두 확인서에 똑같이 있다 — 종료 시 확인서에만 있는 말을 본다
    expect(h).not.toContain("계약 종료(퇴직일");
    expect(h).not.toContain("계약 종료 시");
    expect(h).not.toContain("마지막 지급분");
  });

  it("사업주 부담분 문구가 없다(재확인과 같다)", () => {
    const h = render("FINAL");
    expect(h).not.toContain("사업주");
    expect(h).not.toContain("4대보험료 일체");
  });

  it("조교팀이 아니면 4대보험 기준 시급 문장이 빠진다(재확인과 같은 규칙)", () => {
    const h = render("FINAL", emp({ department: "교육운영팀" }));
    expect(h).not.toContain("4대보험 기준 시급");
  });

  it("마지막 조항 — 민법 + 읽고 이해해 자유의사로 서명(재확인과 같다)", () => {
    expect(fin[8]).toContain("「민법」에 따라 처리한다");
    expect(fin[8]).toContain("본인의 자유로운 의사에 따라 서명한다");
  });
});

describe("bizIncomeFinalBlock — 퇴사(예정)일이 정해진 직원에게만", () => {
  it("퇴사(예정)일이 있으면 발급한다(앞으로의 날짜도, 지난 날짜도)", () => {
    expect(bizIncomeFinalBlock({ hireDate: new Date(Date.UTC(2026, 2, 2)), resignDate: new Date(Date.UTC(2027, 1, 28)) })).toBeNull();
    expect(bizIncomeFinalBlock({ hireDate: "2026-03-02", resignDate: "2026-08-31" })).toBeNull();
  });
  it("퇴사(예정)일이 없으면 막는다 — 재직상태만 '퇴직' 이어도 날짜를 지어내지 않는다", () => {
    expect(bizIncomeFinalBlock({ hireDate: "2026-03-02", resignDate: null })).toBe(BIZ_INCOME_FINAL_NO_RESIGN_MESSAGE);
    expect(bizIncomeFinalBlock({ hireDate: "2026-03-02" })).toBe(BIZ_INCOME_FINAL_NO_RESIGN_MESSAGE);
  });
  it("퇴사일이 입사일보다 빠르면 막는다(입력 오류)", () => {
    expect(bizIncomeFinalBlock({ hireDate: "2026-03-02", resignDate: "2026-03-01" })).toContain("입사일보다 빠릅니다");
  });
});

describe("bizIncomeFinalAsOf — 어느 계약으로 보는가", () => {
  const now = new Date(Date.UTC(2027, 1, 20));
  it("퇴직자는 퇴사일(마지막 계약)", () => {
    const resign = new Date(Date.UTC(2026, 7, 31));
    expect(bizIncomeFinalAsOf(resign, now)).toBe(resign);
  });
  it("퇴사 예정자는 오늘(지금 계약) — 퇴사일 뒤에 시작하도록 미리 써 둔 계약이 끼어들지 않는다", () => {
    const resign = new Date(Date.UTC(2027, 1, 28));
    expect(bizIncomeFinalAsOf(resign, now)).toBe(now);
  });
});

describe("종류·이름·기록", () => {
  it("FINAL 을 받는다", () => {
    expect(isBizIncomeConfirmVariant("FINAL")).toBe(true);
    expect(isBizIncomeConfirmVariant("END")).toBe(false);
  });
  it("이름과 기록 종류가 따로다 — 마지막으로 받은 날을 갈라 본다", () => {
    expect(BIZ_INCOME_CONFIRM_LABEL.FINAL).toBe("사업소득세 신청 확인서(계약 종료 시)");
    expect(BIZ_INCOME_CONFIRM_DOC_TYPE).toEqual({
      INITIAL: "CONFIRM_BIZ_INCOME",
      RECONFIRM: "CONFIRM_BIZ_INCOME_RE",
      FINAL: "CONFIRM_BIZ_INCOME_END",
    });
  });
});
