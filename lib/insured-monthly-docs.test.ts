// 교수부의 3.3% 월급제 근로계약 — 근로계약서 제4조의 「4대보험 기준 월 지급 총액」과
// 「사업소득세(3.3%) 신청 확인서」의 같은 문장(v1.78.0). 판정은 lib/insured-wage.test.ts.
//
// 요청(2026-12): 「3.3% 계약을 고집하는 선생님의 경우에 계약서 자체에 — 3.3% 대상일 때 받는 월지급총액과 별개로,
// 추후에 4대보험으로 소급 적용을 원할 경우에는 그 금액이 아닌 다른 금액으로 진행한다는 내용과 더불어서 얼마로
// 진행할 건지에 대한 언급」.
//
// 서류가 잘못 나가면 사람이 서명한 뒤에야 드러난다. 특히
//  · 값이 없는 계약서는 **예전과 한 글자도 달라지면 안 되고**(서명본과 같아야 한다),
//  · 4대보험 계약·위탁계약·**다른 부서의 계약**·시급제에는 이 문구가 **새어 들어가면 안 되며**,
//  · 함께 서명하는 확인서와 **같은 경우·같은 금액**을 적어야 한다(두 문서의 말이 갈리면 다툼이 된다).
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
    work: day !== "sat" && day !== "sun",
    start: "14:00",
    end: "22:00",
    breakH: 0.5,
  }))
);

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
    hireDate: new Date(Date.UTC(2026, 11, 1)),
    resignDate: null,
    incomeType: "FREELANCE",
    payScheme: "MONTHLY",
    isContractor: false,
    baseWage: 4_000_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    schedule: SCHED,
    ...over,
  } as DocEmployee;
}

function ct(over: Partial<DocContract> = {}): DocContract {
  return {
    stage: "SHORT_TERM_1",
    templateKey: "MONTHLY",
    startDate: new Date(Date.UTC(2026, 11, 1)),
    endDate: new Date(Date.UTC(2027, 10, 30)),
    isProbation: false,
    probationMonths: 3,
    incomeType: "FREELANCE",
    isContractor: false,
    baseWage: 4_000_000,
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

const PRINTED = new Date(Date.UTC(2026, 10, 25));
const contract = (e: Partial<DocEmployee>, c: Partial<DocContract>) =>
  contractHtml({ employee: emp(e), contract: ct(c), company, printedAt: PRINTED });

describe("근로계약서(월급제) 제4조 — 교수부 3.3% 계약의 4대보험 기준 월 지급 총액", () => {
  it("값이 있으면 임금 항목 표 아래에 3.3% 기준임과, 4대보험이 적용될 때의 금액을 적는다", () => {
    const t = text(contract({}, { insuredMonthlyWage: 3_600_000 }));
    // ① 의 기준급여(3.3% 로 받는 월 지급 총액)는 그대로다
    expect(t).toContain('① "을"의 급여 산정 및 지급은 4,000,000원 을 기준급여로 하여');
    expect(t).toContain("3.3% 기준 월 지급 총액");
    expect(t).toContain("4대보험 기준 월 지급 총액");
    expect(t).toContain("3,600,000원");
    // 낮춰 적은 금액이 최저임금 밑으로 내려가지 않게 계약서가 스스로 막는다
    expect(t).toContain("최저임금에 미달하는 때에는 최저임금을 적용한다");
  });

  it("그 금액이 아닌 다른 금액으로 진행한다고 적는다 — 요청한 내용 그대로", () => {
    const t = text(contract({}, { insuredMonthlyWage: 3_600_000 }));
    expect(t).toContain("위 금액이 아니라 아래의 4대보험 기준 월 지급 총액 을 기준급여로 하여 진행한다");
  });

  it("본인의 요청에 따른 3.3% 임을 계약서에도 적는다", () => {
    expect(text(contract({}, { insuredMonthlyWage: 3_600_000 }))).toContain(
      '위 기준급여는 "을"의 요청에 따라 사업소득세(3.3%)를 원천징수하는 것을 전제로 한'
    );
  });

  it("앞으로의 전환과 소급 적용을 함께 적는다 — 소급 적용되는 기간에도 그 금액이다", () => {
    const t = text(contract({}, { insuredMonthlyWage: 3_600_000 }));
    expect(t).toContain(
      '"을"의 요청에 따라 4대보험에 가입(전환)하는 경우 또는 사유를 불문하고 4대보험이 소급하여 적용되는 경우에는'
    );
    expect(t).toContain("4대보험이 적용되는 기간(소급하여 적용되는 기간을 포함한다)의 기준급여로 하며");
  });

  it("소급을 '을이 요청하면 된다' 로 적지 않는다 — 함께 서명하는 확인서가 지나간 기간의 소급을 요청할 수 없다고 적는다", () => {
    const t = text(contract({}, { insuredMonthlyWage: 3_600_000 }));
    expect(t).not.toContain("소급 적용을 요청");
    expect(t).not.toContain("소급 적용을 원하는");
    expect(t).not.toContain("소급 적용을 포함한다");
    // 확인서의 부담 조항과 같은 말로 경우를 적는다
    const c = text(confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED }));
    const TRIGGER = "가입(전환)하는 경우 또는 사유를 불문하고 4대보험이 소급하여 적용되는 경우";
    expect(t).toContain(TRIGGER);
    expect(c).toContain(TRIGGER);
  });

  it("차액의 정산·반환은 계약서에 적지 않는다 — 요청에 없던 의무를 지어내지 않는다", () => {
    // 보상금(제8조의 반환 조항)이 있는 계약에서도 본다 — 덧붙은 문단만 떼어 낸다
    const t = text(contract({}, { nonCompetePay: 300_000, insuredMonthlyWage: 3_600_000 }));
    const from = t.indexOf("위 기준급여는");
    const to = t.indexOf("최저임금을 적용한다.", from);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    const added = t.slice(from, to);
    expect(added).toContain("4대보험 기준 월 지급 총액");
    expect(added).not.toMatch(/차액|정산|반환|환수|공제|돌려/);
  });

  it("뒤 항의 번호가 밀리지 않는다 — ① 에 딸린 문단이라 ② 이하가 그대로다", () => {
    const base = text(contract({}, {}));
    const t = text(contract({}, { insuredMonthlyWage: 3_600_000 }));
    for (const line of [
      "② 위 급여는 제2, 3조에 따라 책정된 임금이며",
      '③ "을"의 임금은 매월 초일부터 말일까지 기산하여',
      '④ "을"의 퇴직 시',
      "⑥ 직책수당의 경우",
    ]) {
      expect(base).toContain(line);
      expect(t).toContain(line);
    }
    // 조 번호도 그대로다
    expect(t).toContain("제 8조 (기타사항)");
  });

  it("임금 항목 표와 그 아래 각주 다음, ② 앞에 놓인다", () => {
    const html = contract({ mealAllow: 0 }, { insuredMonthlyWage: 3_600_000 });
    const iTable = html.indexOf("직책수당");
    const iNote = html.indexOf("3.3% 기준 월 지급 총액");
    const iSecond = html.indexOf("② 위 급여는");
    expect(iTable).toBeGreaterThan(-1);
    expect(iNote).toBeGreaterThan(iTable);
    expect(iSecond).toBeGreaterThan(iNote);
  });

  it("값이 없으면 계약서는 예전과 한 글자도 다르지 않다", () => {
    const base = contract({}, {});
    expect(base).not.toContain("3.3% 기준 월 지급 총액");
    expect(base).not.toContain("4대보험 기준 월 지급 총액");
    expect(base).not.toContain("3.3%");
    // 비어 있는 여러 모양이 모두 같은 문서를 낸다
    expect(contract({}, { insuredMonthlyWage: null })).toBe(base);
    expect(contract({}, { insuredMonthlyWage: 0 })).toBe(base);
    expect(contract({}, { insuredMonthlyWage: undefined })).toBe(base);
  });

  it("월급+인센티브 계약에도 적는다 — 별지 조항은 그대로 따라온다", () => {
    const t = text(
      contract(
        { payScheme: "INCENTIVE" },
        { templateKey: "INCENTIVE", incThreshold: 40, incPerStudent: 50_000, insuredMonthlyWage: 3_600_000 }
      )
    );
    expect(t).toContain("4대보험 기준 월 지급 총액");
    expect(t).toContain("3,600,000원");
    expect(t).toContain("별지 「인센티브 산정 계약서」에 따른다");
  });

  it("직책수당이 있으면 두 금액 모두 직책수당을 더한 기준급여 꼴로 적는다 — 나란히 견줄 수 있게", () => {
    const t = text(contract({}, { positionAllow: 200_000, insuredMonthlyWage: 3_600_000 }));
    expect(t).toContain("4,200,000원 을 기준급여로 하여"); // 4,000,000 + 200,000
    expect(t).toContain("4대보험 기준 월 지급 총액 3,800,000원"); // 3,600,000 + 200,000
  });

  it("경업금지 보상금이 있는 계약 — 그 금액도 보상금을 포함한 것임을 적는다(① 의 기준급여가 그렇다)", () => {
    const withNc = text(contract({}, { nonCompetePay: 300_000, insuredMonthlyWage: 3_600_000 }));
    expect(withNc).toContain("이 중 경업금지 보상금 300,000원 은 제8조에 따른 경업금지 의무의 대가로서");
    expect(withNc).toContain("4대보험 기준 월 지급 총액 3,600,000원 (위 경업금지 보상금 포함)");
    // 보상금 조항(제8조)과 기타사항(제9조)은 그대로다
    expect(withNc).toContain("제 8조 (경업금지 및 경업금지 보상금)");
    expect(withNc).toContain("제 9조 (기타사항)");
    // 보상금이 없는 계약에는 그 말을 적지 않는다
    expect(text(contract({}, { insuredMonthlyWage: 3_600_000 }))).not.toContain("경업금지 보상금 포함");
  });

  it("보상금이 있는 계약도 값이 없으면 예전 그대로다", () => {
    const base = contract({}, { nonCompetePay: 300_000 });
    expect(contract({}, { nonCompetePay: 300_000, insuredMonthlyWage: null })).toBe(base);
    expect(base).not.toContain("4대보험 기준 월 지급 총액");
  });

  it("4대보험 계약에는 값이 남아 있어도 적지 않는다 — 그 계약의 월 급여 총액이 곧 4대보험 금액이다", () => {
    const insured = contract({ incomeType: "EMPLOYEE" }, { incomeType: "EMPLOYEE", insuredMonthlyWage: 3_600_000 });
    expect(insured).toBe(contract({ incomeType: "EMPLOYEE" }, { incomeType: "EMPLOYEE" }));
    expect(insured).not.toContain("3.3%");
  });

  it("계약의 세무구분이 진실이다 — 카드가 3.3% 여도 계약이 4대보험이면 적지 않는다", () => {
    expect(
      contract({ incomeType: "FREELANCE" }, { incomeType: "EMPLOYEE", insuredMonthlyWage: 3_600_000 })
    ).not.toContain("3.3% 기준 월 지급 총액");
    // 거꾸로 — 카드는 4대보험(오늘의 거울)인데 이 계약은 3.3% 면 적는다
    expect(
      contract({ incomeType: "EMPLOYEE" }, { incomeType: "FREELANCE", insuredMonthlyWage: 3_600_000 })
    ).toContain("3.3% 기준 월 지급 총액");
  });

  it("계약에 세무구분이 없는 옛 계약은 카드의 세무구분으로 본다", () => {
    expect(contract({ incomeType: "FREELANCE" }, { incomeType: null, insuredMonthlyWage: 3_600_000 })).toContain(
      "3.3% 기준 월 지급 총액"
    );
    expect(contract({ incomeType: "EMPLOYEE" }, { incomeType: null, insuredMonthlyWage: 3_600_000 })).not.toContain(
      "3.3% 기준 월 지급 총액"
    );
  });

  it("위탁 체크가 켜진 계약에는 적지 않는다 — 4대보험으로 진행할 근로관계가 아니다", () => {
    const c = contract({ isContractor: true }, { isContractor: true, insuredMonthlyWage: 3_600_000 });
    expect(c).toBe(contract({ isContractor: true }, { isContractor: true }));
    expect(c).not.toContain("4대보험 기준 월 지급 총액");
  });

  it("교수부가 아니면 값이 남아 있어도 적지 않는다", () => {
    for (const department of ["교육운영팀", "조교팀", "경영지원", ""]) {
      const withValue = contract({ department }, { insuredMonthlyWage: 3_600_000 });
      expect(withValue).toBe(contract({ department }, {}));
      expect(withValue).not.toContain("3.3% 기준 월 지급 총액");
      expect(withValue).not.toContain("4대보험 기준 월 지급 총액");
    }
  });

  it("시급제 근로계약서·강의위탁계약서·비율급 근로계약서에는 적지 않는다", () => {
    const hourly = contract(
      { payScheme: "HOURLY", baseWage: 12_000 },
      { templateKey: "HOURLY", baseWage: 12_000, insuredMonthlyWage: 3_600_000 }
    );
    expect(hourly).not.toContain("4대보험 기준 월 지급 총액");
    const ratio = contract(
      { payScheme: "RATIO", baseWage: 0 },
      { templateKey: "RATIO", baseWage: 0, ratioPercent: 0.4, isContractor: true, insuredMonthlyWage: 3_600_000 }
    );
    expect(ratio).not.toContain("4대보험 기준 월 지급 총액");
    const ratioWorker = contract(
      { payScheme: "RATIO", baseWage: 0, ratioEmployee: true, incomeType: "EMPLOYEE" },
      {
        templateKey: "RATIO",
        baseWage: 0,
        ratioPercent: 0.4,
        ratioEmployee: true,
        incomeType: "EMPLOYEE",
        insuredMonthlyWage: 3_600_000,
      }
    );
    expect(ratioWorker).not.toContain("4대보험 기준 월 지급 총액");
  });

  it("조교팀 시급제의 4대보험 기준 시급 문구는 그대로다 — 두 장치는 서로 건드리지 않는다", () => {
    const ta = { department: "조교팀", payScheme: "HOURLY", baseWage: 12_000 } as Partial<DocEmployee>;
    const c = { templateKey: "HOURLY", baseWage: 12_000, insuredHourlyWage: 11_000 } as Partial<DocContract>;
    const withBoth = contract(ta, { ...c, insuredMonthlyWage: 3_600_000 });
    expect(withBoth).toBe(contract(ta, c));
    expect(text(withBoth)).toContain("4대보험 기준 시급");
    expect(withBoth).not.toContain("4대보험 기준 월 지급 총액");
    // 거꾸로 — 교수부 월급제 계약에 시급 값이 남아 있어도 시급 문구는 나오지 않는다
    const monthly = contract({}, { insuredHourlyWage: 11_000, insuredMonthlyWage: 3_600_000 });
    expect(monthly).not.toContain("4대보험 기준 시급");
    expect(monthly).toBe(contract({}, { insuredMonthlyWage: 3_600_000 }));
  });
});

describe("사업소득세(3.3%) 신청 확인서 — 교수부 월급제의 4대보험 기준 월 지급 총액", () => {
  const doc = (over: Partial<Parameters<typeof confirmBusinessIncomeHtml>[0]> = {}) =>
    text(confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED, ...over }));
  const LINE =
    "4대보험에 가입(전환)하는 경우 또는 사유를 불문하고 4대보험이 소급하여 적용되는 경우의 월 지급 총액은 4대보험 기준 월 지급 총액 3,600,000원 으로 한다(현재 월 지급 총액 4,000,000원은 3.3% 기준 금액이다).";

  it("값이 있으면 두 금액을 함께 적는다 — 입사 시 · 계약 중 재확인 · 계약 종료 시 모두", () => {
    expect(doc({ insuredMonthlyWage: 3_600_000, monthlyWage: 4_000_000 })).toContain(LINE);
    expect(doc({ variant: "RECONFIRM", insuredMonthlyWage: 3_600_000, monthlyWage: 4_000_000 })).toContain(LINE);
    expect(
      doc({
        variant: "FINAL",
        employee: emp({ resignDate: new Date(Date.UTC(2027, 1, 28)) }),
        insuredMonthlyWage: 3_600_000,
        monthlyWage: 4_000_000,
      })
    ).toContain(LINE);
  });

  it("전환을 말하는 항에 이어 적는다 — 지나간 기간의 소급은 요청할 수 없다는 말 바로 뒤다", () => {
    const html = confirmBusinessIncomeHtml({
      employee: emp(),
      company,
      date: PRINTED,
      insuredMonthlyWage: 3_600_000,
      monthlyWage: 4_000_000,
    });
    const items = [...html.matchAll(/<p class="list-num">([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
    const item = items.find((x) => x.includes("4대보험 기준 월 지급 총액"))!;
    expect(item.startsWith("3. ")).toBe(true);
    expect(item).toContain("이미 지나간 기간에 대하여는 소급 적용을 요청할 수 없음 을 확인한다. 4대보험에 가입(전환)하는 경우 또는");
    // 조항 수는 그대로다(문장을 덧붙일 뿐 항을 늘리지 않는다)
    expect(items).toHaveLength(8);
  });

  it("생략하면 현재 금액은 직원 카드의 월 급여 총액이다", () => {
    expect(doc({ employee: emp({ baseWage: 4_100_000 }), insuredMonthlyWage: 3_600_000 })).toContain(
      "현재 월 지급 총액 4,100,000원은 3.3% 기준 금액이다"
    );
  });

  it("직책수당이 있으면 계약서와 같은 수 — 두 금액에 똑같이 더한다", () => {
    const t = doc({ insuredMonthlyWage: 3_600_000, monthlyWage: 4_000_000, positionAllow: 200_000 });
    expect(t).toContain("4대보험 기준 월 지급 총액 3,800,000원");
    expect(t).toContain("현재 월 지급 총액 4,200,000원은 3.3% 기준 금액이다");
  });

  it("값이 없으면 그 문장을 적지 않는다 — 확인서는 예전과 한 글자도 다르지 않다", () => {
    for (const variant of ["INITIAL", "RECONFIRM"] as const) {
      const base = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED, variant });
      expect(base).not.toContain("4대보험 기준 월 지급 총액");
      for (const insuredMonthlyWage of [null, 0, undefined])
        expect(
          confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED, variant, insuredMonthlyWage, monthlyWage: 4_000_000 })
        ).toBe(base);
    }
  });

  it("교수부가 아니거나 월급제가 아니면 값이 넘어와도 적지 않는다", () => {
    const others: Partial<DocEmployee>[] = [
      { department: "교육운영팀" }, // 3.3% 를 적용 중인 다른 부서의 월급제 직원
      { department: "조교팀" },
      { payScheme: "HOURLY", baseWage: 12_000 }, // 교수부여도 시급제는 '월 지급 총액' 이 없다
      { isContractor: true },
    ];
    for (const over of others) {
      const t = doc({ employee: emp(over), insuredMonthlyWage: 3_600_000, monthlyWage: 4_000_000 });
      expect(t).not.toContain("4대보험 기준 월 지급 총액");
      // 나머지 조항은 그대로 나간다
      expect(t).toContain("4대보험 가입(전환)을 갑에게 요청할 수 있으나");
    }
  });

  it("조교팀 시급제의 시급 문장과 한 문서에 함께 실리지 않는다", () => {
    const ta = doc({
      employee: emp({ department: "조교팀", payScheme: "HOURLY", baseWage: 12_000 }),
      insuredHourlyWage: 11_000,
      hourlyWage: 12_000,
      insuredMonthlyWage: 3_600_000,
      monthlyWage: 4_000_000,
    });
    expect(ta).toContain("4대보험 기준 시급 11,000원");
    expect(ta).not.toContain("4대보험 기준 월 지급 총액");
  });
});

describe("신규입사 패키지 — 계약서와 확인서가 같은 금액을 적는다", () => {
  const POLICY = { docPledgeServiceII: false, docPromotion: false, docHealth: false, docNonCompete: true };
  const pkg = (c: Partial<DocContract>, e: Partial<DocEmployee> = {}) =>
    newHirePackageBodies({ employee: emp(e), contract: ct(c), company, deptPolicy: POLICY });
  const confirm = (bodies: string[]) => bodies.find((b) => b.includes("(사업소득세 신청)"));

  it("교수부의 3.3% 월급제 계약에 값이 있으면 계약서와 확인서가 같은 두 금액을 적는다", () => {
    const bodies = pkg({ insuredMonthlyWage: 3_600_000 });
    const k = text(bodies[0]);
    expect(k).toContain("4,000,000원 을 기준급여로 하여");
    expect(k).toContain("4대보험 기준 월 지급 총액 3,600,000원");
    const c = text(confirm(bodies)!);
    expect(c).toContain("4대보험 기준 월 지급 총액 3,600,000원");
    expect(c).toContain("현재 월 지급 총액 4,000,000원은 3.3% 기준 금액이다");
  });

  it("현재 금액·직책수당은 카드가 아니라 그 계약의 값이다", () => {
    const bodies = pkg(
      { insuredMonthlyWage: 3_600_000, baseWage: 4_100_000, positionAllow: 200_000 },
      { baseWage: 3_900_000, positionAllow: 0 } // 카드는 '오늘' 의 거울이라 미리 만든 계약과 다를 수 있다
    );
    const c = text(confirm(bodies)!);
    expect(c).toContain("현재 월 지급 총액 4,300,000원은 3.3% 기준 금액이다");
    expect(c).toContain("4대보험 기준 월 지급 총액 3,800,000원");
    expect(text(bodies[0])).toContain("4대보험 기준 월 지급 총액 3,800,000원");
  });

  it("값이 없으면 패키지는 예전 그대로다 — 계약서에도 확인서에도 그 문장이 없다", () => {
    const bodies = pkg({});
    expect(bodies.join("")).not.toContain("4대보험 기준 월 지급 총액");
    expect(pkg({ insuredMonthlyWage: null })).toEqual(bodies);
  });

  it("4대보험 계약의 패키지에는 확인서도 그 문구도 없다", () => {
    const bodies = pkg({ incomeType: "EMPLOYEE", insuredMonthlyWage: 3_600_000 }, { incomeType: "EMPLOYEE" });
    expect(confirm(bodies)).toBeUndefined();
    expect(bodies.join("")).not.toContain("4대보험 기준 월 지급 총액");
  });

  it("그 계약의 조건이 진실이다 — 카드는 4대보험이어도 이 계약이 3.3% 면 계약서·확인서 모두 적는다", () => {
    const bodies = pkg({ incomeType: "FREELANCE", insuredMonthlyWage: 3_600_000 }, { incomeType: "EMPLOYEE" });
    expect(text(bodies[0])).toContain("4대보험 기준 월 지급 총액 3,600,000원");
    expect(text(confirm(bodies)!)).toContain("4대보험 기준 월 지급 총액 3,600,000원");
  });
});
