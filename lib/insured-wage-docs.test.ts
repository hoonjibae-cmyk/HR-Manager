// 3.3% 계약의 위험 방지 문구 — 근로계약서(시급제) 제4조의 「4대보험 기준 시급」과
// 「사업소득세(3.3%) 신청 확인서」(입사 시 · 계약 중 재확인). 판정은 lib/insured-wage.test.ts.
//
// 서류가 잘못 나가면 사람이 서명한 뒤에야 드러난다. 특히
//  · 값이 없는 계약서는 **예전과 한 글자도 달라지면 안 되고**(서명본과 같아야 한다),
//  · 4대보험 계약·위탁계약에는 3.3% 문구가 **새어 들어가면 안 된다**.
import { describe, it, expect } from "vitest";
import {
  contractHtml,
  confirmBusinessIncomeHtml,
  newHirePackageBodies,
  type DocCompany,
  type DocContract,
  type DocEmployee,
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
    hireDate: new Date(Date.UTC(2026, 2, 2)),
    resignDate: null,
    incomeType: "FREELANCE",
    payScheme: "HOURLY",
    isContractor: false,
    baseWage: 12_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    schedule: SCHED,
    ...over,
  } as DocEmployee;
}

function ct(over: Partial<DocContract> = {}): DocContract {
  return {
    stage: "PART",
    templateKey: "HOURLY",
    startDate: new Date(Date.UTC(2026, 2, 2)),
    endDate: new Date(Date.UTC(2027, 1, 28)),
    isProbation: false,
    probationMonths: 3,
    incomeType: "FREELANCE",
    isContractor: false,
    baseWage: 12_000,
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

const PRINTED = new Date(Date.UTC(2026, 2, 1));
const contract = (e: Partial<DocEmployee>, c: Partial<DocContract>) =>
  contractHtml({ employee: emp(e), contract: ct(c), company, printedAt: PRINTED });

describe("근로계약서(시급제) 제4조 — 4대보험 기준 시급", () => {
  it("3.3% 시급제 근로계약에 값이 있으면 ① 아래에 3.3% 기준임과 4대보험 기준 시급을 적는다", () => {
    const t = text(contract({}, { insuredHourlyWage: 11_000 }));
    expect(t).toContain('"을"의 시간급 임금은 12,000원 으로 하며');
    expect(t).toContain("3.3% 기준 시급");
    expect(t).toContain("4대보험으로 진행할 경우의 시급은 아래 기준을 따른다");
    expect(t).toContain("4대보험 기준 시급");
    expect(t).toContain("11,000원");
    // 낮춰 적은 시급이 최저임금 밑으로 내려가지 않게 계약서가 스스로 막는다
    expect(t).toContain("최저임금에 미달하는 때에는 최저임금을 적용한다");
  });

  it("본인의 요청에 따른 것임을 계약서에도 적는다", () => {
    expect(text(contract({}, { insuredHourlyWage: 11_000 }))).toContain(
      '"을"의 요청에 따라 사업소득세(3.3%)를 원천징수하는 것을 전제로 한'
    );
  });

  it("뒤 항의 번호가 밀리지 않는다 — ① 에 딸린 문단이라 ②~⑥ 과 '제③항' 참조가 그대로다", () => {
    const t = text(contract({}, { insuredHourlyWage: 11_000 }));
    expect(t).toContain("② 1일 근로 중 휴게시간 30분을 부여하며");
    expect(t).toContain("③ 주휴수당은 1주 실근로시간");
    expect(t).toContain("④ 제③항에 따라 주휴수당이 지급되는 경우");
    expect(t).toContain("⑥ \"을\"의 퇴직 시");
  });

  it("값이 없으면 계약서는 예전과 한 글자도 다르지 않다", () => {
    const base = contract({}, {});
    expect(base).not.toContain("3.3% 기준 시급");
    expect(base).not.toContain("4대보험 기준 시급");
    // 비어 있는 여러 모양이 모두 같은 문서를 낸다
    expect(contract({}, { insuredHourlyWage: null })).toBe(base);
    expect(contract({}, { insuredHourlyWage: 0 })).toBe(base);
  });

  it("4대보험 계약에는 값이 남아 있어도 적지 않는다 — 그 계약의 시급이 곧 4대보험 시급이다", () => {
    const insured = contract({ incomeType: "EMPLOYEE" }, { incomeType: "EMPLOYEE", insuredHourlyWage: 11_000 });
    expect(insured).toBe(contract({ incomeType: "EMPLOYEE" }, { incomeType: "EMPLOYEE" }));
    expect(insured).not.toContain("3.3%");
  });

  it("계약의 세무구분이 진실이다 — 카드가 3.3% 여도 계약이 4대보험이면 적지 않는다", () => {
    expect(contract({ incomeType: "FREELANCE" }, { incomeType: "EMPLOYEE", insuredHourlyWage: 11_000 })).not.toContain(
      "3.3% 기준 시급"
    );
    // 거꾸로 — 카드는 4대보험(오늘의 거울)인데 이 계약은 3.3% 면 적는다
    expect(contract({ incomeType: "EMPLOYEE" }, { incomeType: "FREELANCE", insuredHourlyWage: 11_000 })).toContain(
      "3.3% 기준 시급"
    );
  });

  it("계약에 세무구분이 없는 옛 계약은 카드의 세무구분으로 본다", () => {
    expect(contract({ incomeType: "FREELANCE" }, { incomeType: null, insuredHourlyWage: 11_000 })).toContain(
      "3.3% 기준 시급"
    );
    expect(contract({ incomeType: "EMPLOYEE" }, { incomeType: null, insuredHourlyWage: 11_000 })).not.toContain(
      "3.3% 기준 시급"
    );
  });

  it("위탁계약(프리랜서)에는 적지 않는다", () => {
    expect(contract({ isContractor: true }, { isContractor: true, insuredHourlyWage: 11_000 })).not.toContain(
      "4대보험 기준 시급"
    );
  });

  it("월급제 근로계약서에는 적지 않는다", () => {
    const m = contract(
      { payScheme: "MONTHLY", baseWage: 3_000_000 },
      { templateKey: "MONTHLY", baseWage: 3_000_000, insuredHourlyWage: 11_000 }
    );
    expect(m).not.toContain("4대보험 기준 시급");
    expect(m).not.toContain("3.3% 기준 시급");
  });
});

describe("사업소득세(3.3%) 신청 확인서 — 입사 시", () => {
  const doc = (over: Partial<Parameters<typeof confirmBusinessIncomeHtml>[0]> = {}) =>
    text(confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED, ...over }));

  it("요청 사실과 자발성 — 받아 오던 문구를 그대로 둔다", () => {
    const t = doc();
    expect(t).toContain("(사업소득세 신청)");
    expect(t).toContain(
      "개인사정으로 입사 시 4대보험(국민연금, 건강보험, 고용보험, 산재보험) 취득 신고를 하지 않고 사업소득세(3.3%)를 원천징수 하여 줄 것을 갑에게 요청하였음을 확인한다"
    );
    expect(t).toContain("이는 본인의 자발적인 요청에 기한 것으로 근로계약관계 중 또는 계약 종료 후에도");
    expect(t).not.toContain("계약 중 재확인");
  });

  it("당사자를 정의한다 — 뒤 조항이 '을' 을 가리킨다", () => {
    expect(doc()).toContain('근로자 가상조교 (이하 "을")');
  });

  it("4대보험 전환에 따른 행정상 비용은 모두 을의 부담 — 가산세·과태료·세무 수수료를 적는다", () => {
    const t = doc();
    expect(t).toContain("4대보험 전환(소급 적용을 포함한다)에 따른 각종 행정상 비용");
    expect(t).toContain("수정신고에 따른 가산세");
    expect(t).toContain("4대보험 납부지연 관련 과태료");
    expect(t).toContain("세무 관련 수수료 등 일체");
    expect(t).toContain('모두 "을"(본인)의 부담으로 한다');
  });

  it("보험료는 근로자 부담분과 사업주 부담분을 서로 다른 문단에 적는다 — 한쪽이 효력이 없어도 다른 쪽이 남게", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED });
    const subs = [...html.matchAll(/<p class="sub-item">([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
    expect(subs).toHaveLength(2);
    expect(subs[0]).toContain("가. 근로자 부담분");
    expect(subs[0]).toContain("전액 본인이 부담하며");
    expect(subs[0]).not.toContain("사업주 부담분");
    expect(subs[1]).toContain("나. ");
    expect(subs[1]).toContain("4대보험료 일체(사업주 부담분 포함)를 본인이 납부한다");
  });

  it("일부 조항이 효력이 없어도 나머지는 남는다는 조항을 둔다", () => {
    expect(doc()).toContain(
      "일부 조항이 관계 법령에 따라 효력이 없거나 제한되는 경우에도 나머지 조항의 효력에는 영향을 미치지 아니한다"
    );
  });

  it("설명을 듣고 이해했고 원하면 4대보험 가입(전환)을 요청할 수 있음을 적는다", () => {
    const t = doc();
    expect(t).toContain("갑의 설명을 듣고 이해하였으며");
    expect(t).toContain("4대보험 가입(전환)을 갑에게 요청할 수 있음");
  });

  it("4대보험 기준 시급이 있으면 두 시급을 함께 적는다", () => {
    const t = doc({ insuredHourlyWage: 11_000, hourlyWage: 12_000 });
    expect(t).toContain("4대보험 기준 시급 11,000원");
    expect(t).toContain("현재 시급 12,000원은 3.3% 기준 시급이다");
  });

  it("4대보험 기준 시급이 없으면 그 문장을 적지 않는다 — 빈칸을 남기지 않는다", () => {
    const t = doc();
    expect(t).not.toContain("4대보험 기준 시급");
    expect(t).not.toContain("3.3% 기준 시급");
  });

  it("조항 번호가 1부터 빠짐없이 이어진다", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED });
    const nums = [...html.matchAll(/<p class="list-num">(\d+)\. /g)].map((m) => Number(m[1]));
    expect(nums).toEqual(nums.map((_, i) => i + 1));
    expect(nums.length).toBeGreaterThanOrEqual(6);
  });

  it("주민등록번호는 가려서 적는다", () => {
    const t = doc();
    expect(t).not.toContain("000101-3000000");
    expect(t).toContain("000101-3");
  });
});

describe("사업소득세(3.3%) 신청 확인서 — 계약 중 재확인", () => {
  const doc = (over: Partial<Parameters<typeof confirmBusinessIncomeHtml>[0]> = {}) =>
    text(confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED, variant: "RECONFIRM", ...over }));

  it("계약 중 재확인임을 제목에 밝힌다", () => {
    expect(doc()).toContain("(사업소득세 신청 — 계약 중 재확인)");
  });

  it("처음의 요청과 지금까지의 원천징수 사실을 적는다(입사일 포함)", () => {
    const t = doc();
    expect(t).toContain("입사일 2026년 3월 2일");
    expect(t).toContain("현재까지 사업소득세(3.3%)가 원천징수되어 왔음을 확인한다");
  });

  it("본인의 자의적인 요청임을 거듭 강조한다 — 권유·강요가 아니고, 지금도 같은 방식을 스스로 요청한다", () => {
    const t = doc();
    expect(t).toContain("갑의 권유·요구나 강요에 의한 것이 아니라 전적으로 본인의 자유로운 의사에 따른 자발적인 요청");
    expect(t).toContain("계약기간 중인 오늘 현재에도 같은 방식(사업소득세 3.3% 원천징수)을 유지하여 줄 것을 본인의 의사로 다시 요청한다");
    expect(t).toContain("본인의 자유로운 의사에 따라 서명한다");
  });

  it("전환할 수 있음을 알면서도 지금 방식을 고른다는 것을 적는다", () => {
    const t = doc();
    expect(t).toContain("4대보험 가입(전환)을 갑에게 요청할 수 있음을 알고 있으며");
    expect(t).toContain("현재의 방식을 유지할 것을 선택한다");
  });

  it("입사 시 확인서와 같은 부담 조항이 모두 들어간다", () => {
    const t = doc();
    expect(t).toContain("가. 근로자 부담분");
    expect(t).toContain("4대보험료 일체(사업주 부담분 포함)를 본인이 납부한다");
    expect(t).toContain("수정신고에 따른 가산세");
    expect(t).toContain('모두 "을"(본인)의 부담으로 한다');
    expect(t).toContain("나머지 조항의 효력에는 영향을 미치지 아니한다");
    expect(t).toContain("행정적, 민·형사상 이의 제기를 일체 하지 아니하며");
  });

  it("4대보험 기준 시급이 있으면 함께 적는다 — 옛 계약서에 그 문구가 없는 재직자는 이 확인서가 그 합의다", () => {
    const t = doc({ insuredHourlyWage: 11_000, hourlyWage: 12_000 });
    expect(t).toContain("4대보험 기준 시급 11,000원");
    expect(t).toContain("현재 시급 12,000원은 3.3% 기준 시급이다");
    expect(doc()).not.toContain("4대보험 기준 시급");
  });

  it("조항 번호가 1부터 빠짐없이 이어진다", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED, variant: "RECONFIRM" });
    const nums = [...html.matchAll(/<p class="list-num">(\d+)\. /g)].map((m) => Number(m[1]));
    expect(nums).toEqual(nums.map((_, i) => i + 1));
  });
});

describe("위탁계약자에게 나가는 확인서 — '근로자' 로 적지 않는다", () => {
  const contractor = emp({ payScheme: "RATIO", isContractor: true, department: "교수부", baseWage: 0 });
  const both = (["INITIAL", "RECONFIRM"] as const).map((variant) =>
    text(
      confirmBusinessIncomeHtml({
        employee: contractor,
        company,
        date: PRINTED,
        variant,
        insuredHourlyWage: 11_000,
        hourlyWage: 12_000,
      })
    )
  );

  it("당사자를 '근로자' 가 아니라 '수탁자' 로, 관계를 '위탁계약관계' 로 적는다", () => {
    for (const t of both) {
      expect(t).toContain('수탁자 가상조교 (이하 "을")');
      expect(t).not.toContain("근로자 가상조교");
      expect(t).toContain("위탁계약관계 중 또는 계약 종료 후에도");
      expect(t).not.toContain("근로계약관계");
    }
  });

  it("'근로자 부담분' 대신 '본인 부담분', '급여' 대신 '지급액' 으로 적는다", () => {
    for (const t of both) {
      expect(t).toContain("가. 본인 부담분");
      expect(t).not.toContain("근로자 부담분");
      expect(t).toContain("본인의 지급액에서 공제하는 방법");
    }
  });

  it("4대보험 기준 시급은 값이 넘어와도 적지 않는다 — 위탁에는 그 시급이 없다", () => {
    for (const t of both) expect(t).not.toContain("4대보험 기준 시급");
  });
});

describe("신규입사 패키지 — 확인서에 그 계약의 4대보험 기준 시급이 실린다", () => {
  const POLICY = { docPledgeServiceII: false, docPromotion: false, docHealth: false, docNonCompete: false };
  const pkg = (c: Partial<DocContract>, e: Partial<DocEmployee> = {}) =>
    newHirePackageBodies({ employee: emp(e), contract: ct(c), company, deptPolicy: POLICY });
  const confirm = (bodies: string[]) => bodies.find((b) => b.includes("(사업소득세 신청)"));

  it("3.3% 시급제 계약에 값이 있으면 계약서와 확인서가 같은 금액을 적는다", () => {
    const bodies = pkg({ insuredHourlyWage: 11_000 });
    expect(text(bodies[0])).toContain("11,000원");
    const c = text(confirm(bodies)!);
    expect(c).toContain("4대보험 기준 시급 11,000원");
    // 현재 시급은 카드가 아니라 그 계약의 시급이다
    expect(text(confirm(pkg({ insuredHourlyWage: 11_000, baseWage: 12_500 }))!)).toContain(
      "현재 시급 12,500원은 3.3% 기준 시급이다"
    );
  });

  it("값이 없으면 확인서에 시급 문장이 없다", () => {
    expect(text(confirm(pkg({}))!)).not.toContain("4대보험 기준 시급");
  });

  it("4대보험 직원에게는 확인서가 나가지 않는다(예전 그대로)", () => {
    expect(confirm(pkg({ incomeType: "EMPLOYEE", insuredHourlyWage: 11_000 }, { incomeType: "EMPLOYEE" }))).toBeUndefined();
  });
});
