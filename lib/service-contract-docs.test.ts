// 위탁용역업무계약서 — 시급제 위탁(조교팀의 새 계약 · v1.76.0). 판정은 lib/service-contract.test.ts.
//
// 계약서가 잘못 나가면 사람이 서명한 뒤에야 드러난다. 특히
//  · 위탁 계약서에 **근로계약의 조항(주휴·연차·퇴직금·수습·4대보험 기준 시급)이 새어 들어가면 안 되고**,
//  · 시급제 **근로계약**(3.3% 포함)의 계약서는 예전 그대로여야 한다(이 서식으로 바뀌면 안 된다),
//  · 금액·시간 산정 문구는 급여 엔진과 같아야 한다(시간당 용역대금 × 수행시간, 휴게 30분 처리).
import { describe, it, expect } from "vitest";
import {
  contractHtml,
  contractGroups,
  contractDocTitle,
  newHirePackageBodies,
  type DocCompany,
  type DocContract,
  type DocEmployee,
} from "./documents";
import { DEFAULT_SERVICE_DUTY } from "./service-contract";

const company: DocCompany = {
  name: "주식회사 가상학원",
  ceo: "가상대표",
  bizNo: "000-00-00000",
  phone: "02-000-0000",
  address: "서울시 가상구 가상로 1",
  payday: 7,
  stamp: null,
};

const SCHED = JSON.stringify(
  ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => ({
    day,
    work: day === "mon" || day === "wed" || day === "fri",
    start: "17:00",
    end: "22:00",
    breakH: 0.5,
  }))
);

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
    hireDate: new Date(Date.UTC(2027, 2, 2)),
    resignDate: null,
    incomeType: "FREELANCE",
    payScheme: "HOURLY",
    isContractor: true,
    baseWage: 12_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    schedule: SCHED,
    breakPaid: false,
    ...over,
  } as DocEmployee;
}

function ct(over: Partial<DocContract> = {}): DocContract {
  return {
    stage: "PART",
    templateKey: "HOURLY",
    startDate: new Date(Date.UTC(2027, 2, 2)),
    endDate: new Date(Date.UTC(2028, 1, 29)),
    isProbation: false,
    probationMonths: 3,
    incomeType: "FREELANCE",
    isContractor: true,
    baseWage: 12_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    ...over,
  } as DocContract;
}

const printedAt = new Date(Date.UTC(2027, 1, 20));
const html = (e = emp(), c = ct()) => contractHtml({ employee: e, contract: c, company, printedAt });

describe("시급제 위탁 계약은 위탁용역업무계약서로 나간다", () => {
  it("제목·당사자 — 근로계약서가 아니다", () => {
    const h = html();
    expect(h).toContain(`<div class="doc-title">위탁용역업무계약서</div>`);
    expect(h).toContain("위탁용역업무계약을 체결하고");
    expect(h).not.toContain("근 로 계 약 서");
    expect(h).not.toContain("근로계약서 (");
    expect(h).not.toContain("근로자 <b>");
  });

  it("서명란의 갑은 위탁자, 을은 수탁자 — '사용자'·'근로자' 라고 적지 않는다", () => {
    const h = html();
    expect(h).toContain(`"갑" (위탁자)`);
    expect(h).toContain(`"을" (수탁자)`);
    expect(h).not.toContain(`"갑" (사용자)`);
    expect(h).not.toContain(`"을" (근로자)`);
    expect(h).not.toContain("'사용자'와 '근로자'");
  });

  it("근로계약의 조항이 새어 들어가지 않는다 — 주휴·연차·퇴직금·수습·휴일·근로시간표", () => {
    const h = html(emp(), ct({ isProbation: true }));
    for (const word of [
      "주휴일 (",
      "연차유급휴가",
      "퇴직급여보장법",
      "법정 퇴직금",
      "수습기간",
      "소정근로시간",
      "근로시간 및 휴게시간",
      "시업시각",
      "연장, 야간, 무급휴무일 근로를 지시",
      "급여명세서를 이메일로",
    ])
      expect(h, word).not.toContain(word);
  });

  it("경업금지·위약금을 두지 않는다", () => {
    const h = html();
    expect(h).not.toContain("경업금지");
    expect(h).not.toContain("위약금");
    expect(h).not.toContain("위약벌");
  });

  it("4대보험 기준 시급 문구가 없다 — 값이 남아 있어도(근로계약에만 적는다)", () => {
    const h = html(emp(), ct({ insuredHourlyWage: 11_000 }));
    expect(h).not.toContain("4대보험 기준 시급");
    expect(h).not.toContain("3.3% 기준 시급");
  });

  it("독립된 사업자 · 지휘·감독 없음 · 취업규칙 미적용을 적는다", () => {
    const h = html();
    expect(h).toContain("근로기준법상 근로자의 지위에 해당하지 아니한다");
    expect(h).toContain(`"갑"의 지휘·감독을 받지 아니한다`);
    expect(h).toContain("취업규칙 및 기타 인사·복지 관련 규정을 적용받지 아니하며");
  });

  it("용역대금 — 시간당 용역대금 × 그 달 실제 수행시간, 3.3% 공제, 익월 지급일(급여 엔진과 같은 식)", () => {
    const h = html();
    expect(h).toContain("1시간당 <b>12,000원</b>");
    expect(h).toContain("실제로 위탁 업무를 수행한 시간을 합산하여 산정한다");
    expect(h).toContain("다음 달 7일에 사업소득세(3.0%)와 지방소득세(0.3%)를 공제");
    expect(h).toContain("각종 수당(주휴수당, 연장·야간·휴일근로 가산수당 등)과 퇴직금 등을");
  });

  it("휴게 30분 처리는 직원 정보의 「휴게 30분 유급」과 같다(시간기록표 산정 규칙)", () => {
    expect(html(emp({ breakPaid: false }))).toContain("업무를 수행한 날마다 30분(식사 등 업무를 수행하지 아니한 시간)을 제외");
    const paid = html(emp({ breakPaid: true }));
    expect(paid).toContain("업무 수행 시작 시각부터 종료 시각까지의 시간으로 산정한다");
    expect(paid).not.toContain("30분(");
  });

  it("위탁 업무 — 직원 정보의 업무, 없으면 직책, 둘 다 없으면 기본 문구", () => {
    expect(html()).toContain("<th>위탁 업무</th><td colspan=\"3\"><b>학습 보조</b>");
    expect(html(emp({ duty: null }))).toContain("<b>조교</b>");
    expect(html(emp({ duty: null, position: null }))).toContain(`<b>${DEFAULT_SERVICE_DUTY}</b>`);
  });

  it("계약 체결 때 협의한 일정 — 요일마다 시간이 같으면 한 번, 다르면 요일별로", () => {
    expect(html()).toContain("[요일 : 월·수·금] [시간 : 17:00 ~ 22:00]");
    const mixed = JSON.stringify([
      { day: "mon", work: true, start: "15:00", end: "22:00", breakH: 0.5 },
      { day: "wed", work: true, start: "17:00", end: "22:00", breakH: 0.5 },
    ]);
    expect(html(emp({ schedule: mixed }))).toContain("[월 15:00 ~ 22:00 · 수 17:00 ~ 22:00]");
    expect(html(emp({ schedule: "[]" }))).toContain("[요일 : &nbsp;");
  });

  it("계약기간 — 종료일이 없으면 자필 기재칸, 해지 통보는 부서 규칙(조교팀 30일)", () => {
    const h = html();
    expect(h).toContain("<b>2027년 3월 2일</b> 부터 <b>2028년 2월 29일</b> 까지 위탁용역업무계약을 체결한 것으로 한다");
    expect(h).toContain("해지성립일 <b>30일 전</b>에 서면으로");
    expect(html(emp(), ct({ endDate: null }))).toContain(`부터 <span class="fill">`);
  });

  it("작성일자는 근로계약서와 같은 규칙 — min(발급일, 시작일)", () => {
    expect(html()).toContain(`<div class="date-center">2027년 2월 20일</div>`);
  });

  it("지급명세서 이메일 교부 동의를 받는다(근로계약서의 '급여명세서' 대신)", () => {
    expect(html()).toContain("지급명세서를 이메일로 교부 받는 것에 동의한다");
  });
});

describe("근로계약은 예전 서식 그대로 — 이 서식으로 바뀌지 않는다", () => {
  it("시급제 근로계약(3.3%)은 근로계약서", () => {
    const h = html(emp({ isContractor: false }), ct({ isContractor: false }));
    expect(h).toContain("근 로 계 약 서");
    expect(h).not.toContain("위탁용역업무계약서");
  });
  it("계약의 위탁 여부가 진실이다 — 카드가 위탁이어도 계약이 근로계약이면 근로계약서", () => {
    const h = html(emp({ isContractor: true }), ct({ isContractor: false }));
    expect(h).toContain("근 로 계 약 서");
  });
  it("완전비율제 위탁은 강의위탁계약서 그대로", () => {
    const h = html(
      emp({ payScheme: "RATIO", department: "교수부" }),
      ct({ templateKey: "RATIO", ratioPercent: 0.4, isContractor: true })
    );
    expect(h).toContain("강의위탁계약서");
    expect(h).not.toContain("위탁용역업무계약서");
  });
  it("월급제 위탁은 아직 전용 서식이 없다 — 예전처럼 근로계약서 서식", () => {
    const h = html(
      emp({ payScheme: "MONTHLY", department: "교육운영팀" }),
      ct({ templateKey: "MONTHLY", baseWage: 3_000_000 })
    );
    expect(h).toContain("근 로 계 약 서");
  });
});

describe("계약서 세트 — 시급제 위탁에 붙는 확인서", () => {
  const groups = contractGroups({ employee: emp(), contract: ct(), company, printedAt });
  const bodies = groups.flatMap((g) => g.bodies);

  it("위탁용역업무계약서 + 개인사업자 지위 확인서 — 퇴직유보금 확인서는 없다", () => {
    expect(groups).toHaveLength(2);
    expect(bodies[0]).toContain("위탁용역업무계약서");
    expect(bodies[1]).toContain("개인사업자 지위 확인서");
    expect(bodies.join("")).not.toContain("퇴직유보금");
  });

  it("개인사업자 지위 확인서는 '강사' 가 아니라 그 위탁 업무를 적고, '입사' 라고 적지 않는다", () => {
    expect(bodies[1]).toContain(`"학습 보조" 용역 분야에 종사`);
    expect(bodies[1]).toContain("위탁 용역을 수행함에 있어서");
    expect(bodies[1]).not.toContain(`"강사"`);
    expect(bodies[1]).not.toContain("입사함에 있어서");
  });

  it("위탁 강사(완전비율제)의 확인서는 원문 그대로", () => {
    const ratio = contractGroups({
      employee: emp({ payScheme: "RATIO", department: "교수부" }),
      contract: ct({ templateKey: "RATIO", ratioPercent: 0.4 }),
      company,
      printedAt,
    }).flatMap((g) => g.bodies);
    const sole = ratio.find((b) => b.includes("개인사업자 지위 확인서"))!;
    expect(sole).toContain(`"강사" 서비스 분야에 종사`);
    expect(sole).toContain("수행하기 위하여 입사함에 있어서");
  });
});

describe("신규입사 패키지 — 위탁 조교", () => {
  const bodies = newHirePackageBodies({
    employee: emp(),
    contract: ct(),
    company,
    deptPolicy: { docPledgeServiceII: false, docPromotion: false, docHealth: false, docNonCompete: false },
  });
  it("3.3% 신청 확인서(근로계약자용)는 붙지 않는다 — 위탁은 개인사업자 지위 확인서가 맡는다", () => {
    const all = bodies.join("");
    expect(all).not.toContain("사업소득세 신청");
    expect(all).toContain("개인사업자 지위 확인서");
  });
  it("서약서·동의서는 위탁계약자의 말(수탁자·위탁계약)로 나간다", () => {
    const privacy = bodies.find((b) => b.includes("개인정보"))!;
    expect(privacy).toBeTruthy();
    const all = bodies.slice(2).join("");
    expect(all).toContain("수탁자");
  });
});

describe("contractDocTitle — 파일 이름", () => {
  it("시급제 위탁 → 위탁용역업무계약서", () => {
    expect(contractDocTitle(ct(), emp())).toBe("위탁용역업무계약서");
  });
  it("완전비율제 위탁 → 강의위탁계약서, 비율제 근로계약 → 근로계약서", () => {
    expect(contractDocTitle(ct({ templateKey: "RATIO" }), emp({ payScheme: "RATIO" }))).toBe("강의위탁계약서");
    expect(
      contractDocTitle(ct({ templateKey: "RATIO", isContractor: false, ratioEmployee: true }), emp({ payScheme: "RATIO" }))
    ).toBe("근로계약서");
  });
  it("근로계약 → 근로계약서", () => {
    expect(contractDocTitle(ct({ isContractor: false }), emp({ isContractor: false }))).toBe("근로계약서");
    expect(contractDocTitle(ct({ templateKey: "MONTHLY", isContractor: false }), emp())).toBe("근로계약서");
  });
});
