// 3.3% 계약의 위험 방지 문구 — 근로계약서(시급제) 제4조의 「4대보험 기준 시급」과
// 「사업소득세(3.3%) 신청 확인서」(입사 시 · 계약 중 재확인). 판정은 lib/insured-wage.test.ts.
//
// 서류가 잘못 나가면 사람이 서명한 뒤에야 드러난다. 특히
//  · 값이 없는 계약서는 **예전과 한 글자도 달라지면 안 되고**(서명본과 같아야 한다),
//  · 4대보험 계약·위탁계약·**다른 부서의 계약**에는 3.3% 문구가 **새어 들어가면 안 된다**
//    (4대보험 기준 시급은 조교팀 전용이다),
//  · 확인서는 **사업주 부담분을 본인이 낸다고 적지 않고**, 위탁계약 강사에게는 나가지 않는다.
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

  it("조교팀이 아니면 값이 남아 있어도 적지 않는다 — 전환 시 시급이 낮아지는 것은 조교팀에만 적용한다", () => {
    for (const department of ["교육운영팀", "교수부", ""]) {
      const withValue = contract({ department }, { insuredHourlyWage: 11_000 });
      expect(withValue).toBe(contract({ department }, {}));
      expect(withValue).not.toContain("3.3% 기준 시급");
      expect(withValue).not.toContain("4대보험 기준 시급");
    }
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

  it("4대보험 전환 또는 소급 적용에 따른 행정상 비용은 모두 을의 부담 — 가산세·과태료·세무 수수료를 적는다", () => {
    const t = doc();
    expect(t).toContain("4대보험 전환 또는 소급 적용에 따른 각종 행정상 비용");
    // 「전환(소급 적용을 포함한다)」는 전환 자체를 소급해서도 할 수 있다는 말로 읽힌다 — 둘을 갈라 적는다
    expect(t).not.toContain("소급 적용을 포함한다");
    expect(t).toContain("수정신고에 따른 가산세");
    expect(t).toContain("4대보험 납부지연 관련 과태료");
    expect(t).toContain("세무 관련 수수료 등 일체");
    expect(t).toContain('모두 "을"(본인)의 부담으로 한다');
  });

  it("보험료는 근로자 부담분만 적는다 — 사업주 부담분을 본인이 낸다는 문구는 없다", () => {
    const t = doc();
    // (굵은 글씨 태그가 걷히며 '근로자 부담분' 뒤에 공백이 생긴다 — 두 토막으로 본다)
    expect(t).toContain("그에 따라 납부하여야 하는 4대보험료 중 근로자 부담분");
    expect(t).toContain("(국민연금·건강보험·장기요양보험·고용보험의 본인 부담분)은 소급분을 포함하여 전액 본인이 부담하며");
    expect(t).toContain("본인의 급여에서 공제하는 방법으로 정산할 것을 서약한다.");
    // 「(사업주 부담분 포함)」만 지우고 「4대보험료 일체」를 남기면 여전히 사업주 몫까지 가리킨다 — 둘 다 없어야 한다
    expect(t).not.toContain("사업주 부담분");
    expect(t).not.toContain("사업주");
    expect(t).not.toContain("4대보험료 일체");
  });

  it("불이익이 생기면 본인이 책임진다는 문장은 그대로 둔다 — 받아 오던 문구", () => {
    expect(doc()).toContain("만일 향후 갑에 자의 또는 타의에 의한 불이익이 발생하는 경우 모든 책임을 본인이 부담한다");
  });

  it("보험료·행정비용·일반 책임을 서로 다른 항에 적는다 — 한 조항이 효력이 없어도 다른 조항이 남게", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED });
    const items = [...html.matchAll(/<p class="list-num">([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
    const idx = (needle: string) => items.findIndex((x) => x.includes(needle));
    const premium = idx("4대보험료 중 근로자 부담분");
    const admin = idx("각종 행정상 비용");
    const general = idx("모든 책임을 본인이 부담한다");
    expect(premium).toBeGreaterThan(-1);
    expect(admin).toBeGreaterThan(-1);
    expect(general).toBeGreaterThan(-1);
    expect(new Set([premium, admin, general]).size).toBe(3);
    // 가./나. 로 나누던 하위 문단은 없어졌다
    expect(html).not.toContain('class="sub-item"');
  });

  it("일부 조항이 효력이 없어도 나머지는 남는다는 조항을 둔다", () => {
    expect(doc()).toContain(
      "일부 조항이 관계 법령에 따라 효력이 없거나 제한되는 경우에도 나머지 조항의 효력에는 영향을 미치지 아니한다"
    );
  });

  it("설명을 듣고 이해했고, 전환은 요청한 시점부터이며 지나간 기간은 소급을 요청할 수 없음을 적는다", () => {
    const t = doc();
    expect(t).toContain("갑의 설명을 듣고 이해하였으며");
    expect(t).toContain("본인이 원하면 앞으로 언제든지 4대보험 가입(전환)을 갑에게 요청할 수 있으나");
    // (굵은 글씨 태그가 걷히며 그 자리에 공백이 생긴다 — 토막으로 본다)
    expect(t).toContain("요청한 시점 이후의 기간에 대하여만 적용");
    expect(t).toContain("이미 지나간 기간에 대하여는 소급 적용을 요청할 수 없음");
    expect(t).toContain("을 확인한다.");
    // 「장래에 향하여 … 요청할 수 있음」은 '나중에 소급해서도 된다' 로 읽힐 수 있었다
    expect(t).not.toContain("장래에 향하여");
  });

  it("어느 조항도 '본인의 요청으로 소급 적용' 을 말하지 않는다 — 소급은 요청과 무관하게 적용되는 경우로만 적는다", () => {
    const t = doc();
    expect(t).toContain(
      "본인의 요청에 따라 4대보험에 가입(전환)하는 경우 또는 사유를 불문하고 4대보험이 소급하여 적용되는 경우"
    );
    expect(t).not.toContain("본인의 요청 또는 그 밖의 사유로");
  });

  it("보험료 조항은 서약으로 끝맺는다", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED });
    const items = [...html.matchAll(/<p class="list-num">([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
    const premium = items.find((x) => x.includes("4대보험료 중 근로자 부담분"))!;
    expect(premium.startsWith("4. ")).toBe(true);
    expect(premium.endsWith("정산할 것을 서약한다.")).toBe(true);
  });

  it("마지막 조항 — 지키지 않으면 민법에 따라 처리한다", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED });
    const items = [...html.matchAll(/<p class="list-num">([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
    expect(items[items.length - 1]).toBe(
      "8. 본인이 본 확인서의 내용을 지키지 아니하는 경우에는 「민법」에 따라 처리한다."
    );
    // 금액·위약금을 미리 정하지 않는다(근로기준법 제20조 — 위약 예정의 금지)
    expect(items[items.length - 1]).not.toMatch(/위약금|원을 배상|배상액/);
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

  it("조교팀이 아니면 값이 넘어와도 시급 문장을 적지 않는다 — 일반 직원에게는 전환 시 급여를 정해 두지 않는다", () => {
    const others: Partial<DocEmployee>[] = [
      { department: "교육운영팀" }, // 시급제 · 3.3% 지만 조교팀이 아니다
      { department: "교육운영팀", payScheme: "MONTHLY", baseWage: 2_500_000 }, // 3.3% 를 적용 중인 월급제 직원
      { payScheme: "MONTHLY", baseWage: 2_500_000 }, // 조교팀이어도 시급제가 아니면 '시급' 이 없다
    ];
    for (const over of others) {
      const t = doc({ employee: emp(over), insuredHourlyWage: 11_000, hourlyWage: 12_000 });
      expect(t).not.toContain("4대보험 기준 시급");
      expect(t).not.toContain("3.3% 기준 시급");
      // 나머지 조항은 그대로 나간다
      expect(t).toContain("4대보험 가입(전환)을 갑에게 요청할 수 있으나");
      expect(t).toContain("4대보험료 중 근로자 부담분");
    }
  });

  it("조항 번호가 1부터 빠짐없이 이어진다", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED });
    const nums = [...html.matchAll(/<p class="list-num">(\d+)\. /g)].map((m) => Number(m[1]));
    expect(nums).toEqual(nums.map((_, i) => i + 1));
    expect(nums).toHaveLength(8);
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

  it("전환할 수 있음을 알면서도 지금 방식을 고른다는 것을 적는다 — 전환은 요청한 시점부터, 지나간 기간은 소급 불가", () => {
    const t = doc();
    expect(t).toContain("본인이 원하면 앞으로 언제든지 4대보험 가입(전환)을 갑에게 요청할 수 있으나");
    expect(t).toContain("요청한 시점 이후의 기간에 대하여만 적용");
    expect(t).toContain("이미 지나간 기간에 대하여는 소급 적용을 요청할 수 없음");
    expect(t).toContain("을 알고 있으며, 그럼에도 본인의 사정에 따라 현재의 방식을 유지할 것을 선택한다");
    // 「장래에 향하여 … 요청할 수 있음」은 '나중에 소급해서도 된다' 로 읽힐 수 있었다
    expect(t).not.toContain("장래에 향하여");
    expect(t).not.toContain("본인의 요청 또는 그 밖의 사유로");
    expect(t).not.toContain("소급 적용을 포함한다");
  });

  it("5항(보험료 — 근로자 부담분)은 서약으로 끝맺는다", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED, variant: "RECONFIRM" });
    const items = [...html.matchAll(/<p class="list-num">([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
    expect(items[4].startsWith("5. 본인의 요청에 따라 4대보험에 가입(전환)하는 경우 또는 사유를 불문하고")).toBe(true);
    expect(items[4]).toContain("4대보험료 중 근로자 부담분");
    expect(items[4].endsWith("본인의 급여에서 공제하는 방법으로 정산할 것을 서약한다.")).toBe(true);
  });

  it("마지막 조항에 '지키지 않으면 민법에 따라 처리한다' 가 들어간다 — 읽고 이해해 자유의사로 서명한다는 말과 함께", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED, variant: "RECONFIRM" });
    const items = [...html.matchAll(/<p class="list-num">([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
    expect(items[items.length - 1]).toBe(
      "9. 본인이 본 확인서의 내용을 지키지 아니하는 경우에는 「민법」에 따라 처리한다. 본인은 본 확인서의 내용을 충분히 읽고 이해하였으며, 본인의 자유로운 의사에 따라 서명한다."
    );
    // 입사 시 확인서와 같은 문장이다
    const initial = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED });
    expect(text(initial)).toContain("본인이 본 확인서의 내용을 지키지 아니하는 경우에는 「민법」에 따라 처리한다.");
  });

  it("입사 시 확인서와 같은 부담 조항이 모두 들어간다 — 사업주 부담분 문구는 없다", () => {
    const t = doc();
    expect(t).toContain("4대보험료 중 근로자 부담분");
    expect(t).toContain("만일 향후 갑에 자의 또는 타의에 의한 불이익이 발생하는 경우 모든 책임을 본인이 부담한다");
    expect(t).not.toContain("사업주");
    expect(t).not.toContain("4대보험료 일체");
    expect(t).toContain("수정신고에 따른 가산세");
    expect(t).toContain('모두 "을"(본인)의 부담으로 한다');
    expect(t).toContain("나머지 조항의 효력에는 영향을 미치지 아니한다");
    expect(t).toContain("행정적, 민·형사상 이의 제기를 일체 하지 아니하며");
  });

  it("조교팀은 4대보험 기준 시급이 있으면 함께 적는다 — 옛 계약서에 그 문구가 없는 재직자는 이 확인서가 그 합의다", () => {
    const t = doc({ insuredHourlyWage: 11_000, hourlyWage: 12_000 });
    expect(t).toContain("4대보험 기준 시급 11,000원");
    expect(t).toContain("현재 시급 12,000원은 3.3% 기준 시급이다");
    expect(doc()).not.toContain("4대보험 기준 시급");
  });

  it("3.3% 를 적용 중인 일반 직원의 재확인서에는 전환 시 급여를 적지 않는다", () => {
    // 재확인서는 시급제 조교만이 아니라 3.3% 를 적용 중인 일반 직원에게도 받는다 — 그쪽에는 낮아지는 시급이 없다
    const staff = emp({ department: "교육운영팀", position: "사원", payScheme: "MONTHLY", baseWage: 2_500_000 });
    const t = doc({ employee: staff, insuredHourlyWage: 11_000, hourlyWage: 12_000 });
    expect(t).toContain("(사업소득세 신청 — 계약 중 재확인)");
    expect(t).not.toContain("4대보험 기준 시급");
    expect(t).not.toContain("3.3% 기준 시급");
    expect(t).not.toContain("시급");
    // 전환할 수 있음을 알고도 지금 방식을 고른다는 문장은 시급 문장 없이 끝난다
    expect(t).toContain("현재의 방식을 유지할 것을 선택한다. 4. 본인은");
  });

  it("조항 번호가 1부터 빠짐없이 이어진다", () => {
    const html = confirmBusinessIncomeHtml({ employee: emp(), company, date: PRINTED, variant: "RECONFIRM" });
    const nums = [...html.matchAll(/<p class="list-num">(\d+)\. /g)].map((m) => Number(m[1]));
    expect(nums).toEqual(nums.map((_, i) => i + 1));
    expect(nums).toHaveLength(9);
  });
});

describe("신규입사 패키지 — 누가 확인서를 받고, 무엇이 실리는가", () => {
  const POLICY = { docPledgeServiceII: false, docPromotion: false, docHealth: false, docNonCompete: false };
  const pkg = (c: Partial<DocContract>, e: Partial<DocEmployee> = {}) =>
    newHirePackageBodies({ employee: emp(e), contract: ct(c), company, deptPolicy: POLICY });
  const confirm = (bodies: string[]) => bodies.find((b) => b.includes("(사업소득세 신청)"));

  it("조교팀의 3.3% 시급제 계약에 값이 있으면 계약서와 확인서가 같은 금액을 적는다", () => {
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

  it("조교팀이 아닌 3.3% 직원은 확인서는 받되 시급 문장은 없다 — 계약서에도 그 문구가 없다", () => {
    const bodies = pkg({ insuredHourlyWage: 11_000 }, { department: "교육운영팀" });
    expect(text(bodies[0])).not.toContain("4대보험 기준 시급");
    const c = text(confirm(bodies)!);
    expect(c).toContain("사업소득세(3.3%)를 원천징수 하여 줄 것을 갑에게 요청하였음을 확인한다");
    expect(c).not.toContain("4대보험 기준 시급");
  });

  it("3.3% 를 적용하는 월급제 직원도 확인서를 받는다", () => {
    const bodies = pkg(
      { templateKey: "MONTHLY", baseWage: 2_500_000 },
      { department: "교육운영팀", payScheme: "MONTHLY", baseWage: 2_500_000 }
    );
    expect(confirm(bodies)).toBeDefined();
  });

  it("4대보험 직원에게는 확인서가 나가지 않는다(예전 그대로)", () => {
    expect(confirm(pkg({ incomeType: "EMPLOYEE", insuredHourlyWage: 11_000 }, { incomeType: "EMPLOYEE" }))).toBeUndefined();
  });

  it("위탁계약 강사에게는 확인서가 나가지 않는다 — 강의위탁(완전비율제)", () => {
    const bodies = pkg(
      { templateKey: "RATIO", baseWage: 0, ratioPercent: 0.4, isContractor: true },
      { department: "교수부", position: "강사", payScheme: "RATIO", baseWage: 0, isContractor: true }
    );
    expect(confirm(bodies)).toBeUndefined();
    // 위탁계약자의 서류는 그대로 나간다
    expect(bodies.some((b) => b.includes("개인사업자 지위 확인서"))).toBe(true);
  });

  it("시급제라도 위탁계약이면 확인서가 나가지 않는다", () => {
    const bodies = pkg({ isContractor: true, insuredHourlyWage: 11_000 }, { isContractor: true });
    expect(confirm(bodies)).toBeUndefined();
    expect(bodies.some((b) => b.includes("개인사업자 지위 확인서"))).toBe(true);
  });

  it("그 계약의 조건이 진실이다 — 카드는 4대보험(오늘의 거울)이어도 이 계약이 3.3% 면 확인서가 나간다", () => {
    expect(confirm(pkg({ incomeType: "FREELANCE" }, { incomeType: "EMPLOYEE" }))).toBeDefined();
    // 거꾸로 — 카드가 3.3% 여도 이 계약이 4대보험이면 나가지 않는다
    expect(confirm(pkg({ incomeType: "EMPLOYEE" }, { incomeType: "FREELANCE" }))).toBeUndefined();
    // 계약에 세무구분이 없는 옛 계약은 카드로 본다
    expect(confirm(pkg({ incomeType: null }, { incomeType: "FREELANCE" }))).toBeDefined();
    expect(confirm(pkg({ incomeType: null }, { incomeType: "EMPLOYEE" }))).toBeUndefined();
  });
});
