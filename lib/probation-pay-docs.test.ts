// 수습기간 급여가 문서에 찍히는 자리 — 근로계약서 제1조·제4조, 명세서의 「기본급 산출 근거」, 세무사무소 제출자료의 비고
//
// 요청(2026-12): 「수습기간에 급여가 원래 급여와 다른 조건으로 계약한 경우가 있으므로 해당 내용을 초기계약서에
// 반영할 수 있게」.
//
// 서류가 잘못 나가면 사람이 서명한 뒤에야 드러난다. 특히
//  · 값이 없는 계약서는 **예전과 한 글자도 달라지면 안 되고**(지금까지 서명한 계약서가 「100% 지급」이다),
//  · 수습이 없는 계약·위탁·비율급에는 이 문구가 **새어 들어가면 안 되며**,
//  · 계약서에 적힌 수습기간 급여의 구성항목은 **급여 엔진이 실제로 주는 금액과 원 단위까지 같아야** 한다.
import { describe, it, expect } from "vitest";
import { contractHtml, type DocCompany, type DocContract, type DocEmployee } from "./documents";
import { payslipHtml, type DocPayroll } from "./documents-pay";
import { buildExportRow, type ExportPayrollRecord } from "./payroll-export";
import { inclusiveWageBreakdown } from "./payroll";
import { probationPayNote, readProbationMeta } from "./probation-pay";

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
    name: "가상신입",
    rrn: "900101-1000000",
    birth: "1990-01-01",
    department: "교육운영팀",
    position: "사원",
    duty: "운영",
    address: "서울시 가상구",
    phone: "010-0000-0000",
    hireDate: new Date(Date.UTC(2026, 10, 6)),
    resignDate: null,
    incomeType: "EMPLOYEE",
    payScheme: "MONTHLY",
    isContractor: false,
    baseWage: 3_000_000,
    positionAllow: 0,
    mealAllow: 200_000,
    carAllow: 0,
    schedule: SCHED,
    ...over,
  } as DocEmployee;
}

/** 11/6 개시 · 월 300만(식대 20만 포함) · 수습 3개월 */
function ct(over: Partial<DocContract> = {}): DocContract {
  return {
    stage: "SHORT_TERM_1",
    templateKey: "MONTHLY",
    startDate: new Date(Date.UTC(2026, 10, 6)),
    endDate: new Date(Date.UTC(2027, 10, 5)),
    isProbation: true,
    probationMonths: 3,
    incomeType: "EMPLOYEE",
    isContractor: false,
    baseWage: 3_000_000,
    positionAllow: 0,
    mealAllow: 200_000,
    carAllow: 0,
    ...over,
  } as DocContract;
}

const text = (h: string) =>
  h
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");

const PRINTED = new Date(Date.UTC(2026, 10, 1));
const contract = (e: Partial<DocEmployee>, c: Partial<DocContract>) =>
  contractHtml({ employee: emp(e), contract: ct(c), company, printedAt: PRINTED });

describe("근로계약서(월급제) — 수습기간 급여", () => {
  it("★ 값이 없으면 예전 문구 그대로다 — 「수습기간 중 급여는 100% 지급한다」", () => {
    const t = text(contract({}, {}));
    expect(t).toContain("(수습기간 중 급여는 100% 지급한다.)");
    expect(t).not.toContain("중의 기준급여는");
    expect(t).not.toContain("제4조에서 따로 정한다");
  });

  it("값이 없는 계약서는 null·undefined·0 어느 쪽이어도 같은 문서다", () => {
    const a = contract({}, {});
    expect(contract({}, { probationWage: null })).toBe(a);
    expect(contract({}, { probationWage: 0 })).toBe(a);
  });

  it("★ 값이 있으면 제1조가 제4조를 가리키고, 제4조에 수습기간·금액·구성항목이 적힌다", () => {
    const t = text(contract({}, { probationWage: 2_700_000 }));
    // 제1조 — 100% 문구가 사라지고 제4조를 가리킨다
    expect(t).not.toContain("100% 지급한다");
    expect(t).toContain("(수습기간 중의 급여는 제4조에서 따로 정한다.)");
    // 제4조 ① 의 기준급여(원래 급여)는 그대로다
    expect(t).toContain('① "을"의 급여 산정 및 지급은 3,000,000원 을 기준급여로 하여');
    // 수습기간을 날짜로 — 계약 시작일 ~ 수습 마지막 날(민법 §160: 11/6 개시 · 3개월 → 2/5)
    // 금액과 달라지는 구성항목(기본급) — 식대처럼 같은 금액으로 남는 항목은 「위와 같다」로 가리킨다
    expect(t).toContain(
      "다만, 수습기간( 2026년 11월 6일 ~ 2027년 2월 5일 ) 중의 기준급여는 2,700,000원 (기본급 2,500,000원, 그 밖의 항목은 위와 같다)으로 하고 그 다음 날부터 위 기준급여를 적용하며, 수습기간이 일부인 달은 일할 계산한다."
    );
  });

  it("항 번호는 밀리지 않는다 — ① 에 딸린 문단이다", () => {
    const withPay = text(contract({}, { probationWage: 2_700_000 }));
    const without = text(contract({}, {}));
    for (const clause of [
      "② 위 급여는 제2, 3조에 따라 책정된 임금이며",
      '③ "을"의 임금은 매월 초일부터 말일까지 기산하여',
    ]) {
      expect(without).toContain(clause);
      expect(withPay).toContain(clause);
    }
  });

  it("★ 구성항목은 급여 엔진과 같은 금액이다 — 포괄임금 약정·보상금·직책수당이 있어도", () => {
    const c = {
      baseWage: 3_500_000,
      probationWage: 3_150_000,
      positionAllow: 100_000,
      nonCompetePay: 300_000,
      fixedBaseHours: 209,
      fixedOtHours: 20,
      fixedNightHours: 10,
    };
    const t = text(contract({ department: "교수부" }, c));
    const iw = inclusiveWageBreakdown({
      baseWage: 3_150_000,
      mealAllow: 200_000,
      carAllow: 0,
      baseHours: 209,
      otHours: 20,
      nightHours: 10,
      nonCompetePay: 300_000,
    });
    const won = (n: number) => n.toLocaleString("ko-KR");
    // 기준급여 꼴 = 수습기간 월 급여 총액 + 직책수당 (① 의 기준급여 3,600,000원과 같은 꼴)
    expect(t).toContain("3,600,000원 을 기준급여로 하여");
    expect(t).toContain(
      `중의 기준급여는 3,250,000원 (기본급 ${won(iw.basePay)}원 · 시간외근로(고정) ${won(iw.overtimePay)}원 · 야간근로(고정) ${won(
        iw.nightPay
      )}원 · 통상시급 ${won(iw.hourlyWage)}원, 그 밖의 항목은 위와 같다)으로 하고`
    );
    // 항목 합계 = 수습기간 월 급여 총액
    expect(iw.basePay + iw.overtimePay + iw.nightPay + 200_000 + 300_000).toBe(3_150_000);
  });

  it("약정시간이 없으면 통상시급은 적지 않는다(원래 급여의 통상시급도 계약서에 없다)", () => {
    expect(text(contract({}, { probationWage: 2_700_000 }))).not.toContain("통상시급");
  });

  it("같은 금액으로 남는 항목(식대·수당·보상금)이 없으면 「그 밖의 항목은 위와 같다」를 붙이지 않는다", () => {
    const t = text(contract({ mealAllow: 0 }, { mealAllow: 0, probationWage: 2_700_000 }));
    expect(t).toContain("중의 기준급여는 2,700,000원 (기본급 2,700,000원)으로 하고");
    expect(t).not.toContain("그 밖의 항목은 위와 같다");
  });

  it("월급+인센티브 계약도 같은 문구다", () => {
    const t = text(contract({ payScheme: "INCENTIVE" }, { templateKey: "INCENTIVE", probationWage: 2_700_000 }));
    expect(t).toContain("중의 기준급여는 2,700,000원");
    expect(t).toContain("(수습기간 중의 급여는 제4조에서 따로 정한다.)");
  });

  it("★ 수습 조항이 없는 계약에는 값이 남아 있어도 적지 않는다", () => {
    const t = text(contract({}, { isProbation: false, probationWage: 2_700_000 }));
    expect(t).not.toContain("중의 기준급여는");
    expect(t).not.toContain("수습기간");
    expect(contract({}, { isProbation: false, probationWage: 2_700_000 })).toBe(contract({}, { isProbation: false }));
  });

  it("원래 급여와 같은 값이면 적지 않는다 — 다르지 않으면 100% 다", () => {
    expect(contract({}, { probationWage: 3_000_000 })).toBe(contract({}, {}));
  });
});

describe("근로계약서(시급제) — 수습기간 시급", () => {
  const hourlyEmp = { payScheme: "HOURLY", baseWage: 12_000, mealAllow: 0, department: "교육운영팀" };
  const hourlyCt = { templateKey: "HOURLY", baseWage: 12_000, mealAllow: 0 };

  it("값이 없으면 예전 그대로", () => {
    const t = text(contract(hourlyEmp, hourlyCt));
    expect(t).toContain("(수습기간 중 급여는 100% 지급한다.)");
    expect(t).not.toContain("수습기간(");
  });

  it("★ 값이 있으면 ① 아래에 수습기간의 시급을 적는다", () => {
    const t = text(contract(hourlyEmp, { ...hourlyCt, probationWage: 10_800 }));
    expect(t).toContain('① "을"의 시간급 임금은 12,000원 으로 하며');
    expect(t).toContain(
      "다만, 수습기간( 2026년 11월 6일 ~ 2027년 2월 5일 ) 중의 시간급 임금은 10,800원 으로 하고 그 다음 날부터 위 시간급 임금을 적용한다."
    );
    expect(t).toContain("(수습기간 중의 급여는 제4조에서 따로 정한다.)");
    // 항 번호는 그대로다
    expect(t).toContain("② 1일 근로 중 휴게시간 30분을 부여하며");
  });
});

describe("수습기간 급여가 새어 들어가면 안 되는 계약서", () => {
  it("비율급 근로계약서 — 수습 조항은 예전 문구 그대로다(정해 둘 월 급여가 없다)", () => {
    const t = text(
      contract(
        { payScheme: "RATIO", ratioEmployee: true, baseWage: 0 },
        { templateKey: "RATIO", ratioEmployee: true, ratioPercent: 0.4, baseWage: 0, probationWage: 2_700_000 }
      )
    );
    expect(t).toContain("(수습기간 중 급여는 100% 지급한다.)");
    expect(t).not.toContain("중의 기준급여는");
    expect(t).not.toContain("제4조에서 따로 정한다");
  });

  it("위탁계약(강의위탁·위탁용역)에는 수습이라는 말 자체가 없다", () => {
    const ratio = text(
      contract(
        { payScheme: "RATIO", baseWage: 0, incomeType: "FREELANCE" },
        { templateKey: "RATIO", ratioPercent: 0.4, baseWage: 0, probationWage: 2_700_000, incomeType: "FREELANCE" }
      )
    );
    expect(ratio).not.toContain("수습");
    const service = text(
      contract(
        { payScheme: "HOURLY", baseWage: 12_000, isContractor: true, incomeType: "FREELANCE", department: "조교팀" },
        { templateKey: "HOURLY", baseWage: 12_000, isContractor: true, incomeType: "FREELANCE", isProbation: false, probationWage: 10_800 }
      )
    );
    expect(service).not.toContain("수습");
  });
});

/* ───────────── 명세서 ───────────── */

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const employee = (over: Partial<DocEmployee> = {}) =>
  ({
    name: "가상신입",
    empNo: "VT-1",
    department: "교육운영팀",
    position: "사원",
    hireDate: d("2026-11-06"),
    incomeType: "EMPLOYEE",
    payScheme: "MONTHLY",
    schedule: [],
    ...over,
  }) as unknown as DocEmployee;

/** 2026년 12월 · 수습기간 급여 270만(식대 20만 포함) */
const payroll = (over: Partial<DocPayroll> = {}): DocPayroll => ({
  year: 2026,
  month: 12,
  incomeType: "EMPLOYEE",
  payScheme: "MONTHLY",
  baseP: 2_500_000,
  extraP: 0,
  overtimeP: 0,
  nightP: 0,
  holidayP: 0,
  weeklyHolidayP: 0,
  positionP: 0,
  mealP: 200_000,
  carP: 0,
  incentiveP: 0,
  bonusP: 0,
  unusedLeaveP: 0,
  gross: 2_700_000,
  pensionD: 0,
  employmentD: 0,
  healthD: 0,
  longTermD: 0,
  incomeTaxD: 0,
  localTaxD: 0,
  retentionD: 0,
  parkingD: 0,
  expenseD: 0,
  otherD: 0,
  totalDeduct: 0,
  net: 2_700_000,
  hourlyWage: 13_809,
  prorationRatio: 1,
  ...over,
});

const PROBATION = { wage: 2_700_000, regular: 3_000_000, from: "2026-11-06", to: "2027-02-05" };
const slip = (p: Partial<DocPayroll>) => text(payslipHtml({ employee: employee(), payroll: payroll(p), company }));

describe("명세서 — 수습기간 급여로 산정한 달", () => {
  it("★ 수습 중인 달: 왜 원래 급여보다 적은지를 산출 근거에 적는다", () => {
    const t = slip({
      breakdown: JSON.stringify({
        notes: [],
        baseApplied: 2_700_000,
        blend: null,
        probation: { ...PROBATION, days: 31, whole: true },
      }),
    });
    expect(t).toContain(
      "수습기간 급여 — 근로계약서 제4조에 따라 수습기간(2026-11-06 ~ 2027-02-05) 중에는 월 급여총액 2,700,000원 을 적용합니다 (수습이 끝난 다음 날부터 3,000,000원)"
    );
  });

  it("★ 수습이 끝나는 달: 가중 식에 '수습' 을 적고 계약 변경이라고 하지 않는다", () => {
    const t = slip({
      year: 2027,
      month: 2,
      baseP: 2_746_429,
      gross: 2_946_429,
      net: 2_946_429,
      breakdown: JSON.stringify({
        notes: [],
        baseApplied: 2_946_429,
        blend: {
          totalDays: 28,
          segments: [
            { days: 5, baseWage: 2_700_000, probation: true },
            { days: 23, baseWage: 3_000_000 },
          ],
          baseWage: 2_946_429,
        },
        probation: { ...PROBATION, days: 5, whole: false },
      }),
    });
    expect(t).toContain("수습 종료에 따른 급여 변경 — 적용 월 기본급(역일수 가중평균): ( 수습 5일 × 2,700,000원 + 23일 × 3,000,000원 ) ÷ 28일 = 2,946,429원");
    expect(t).toContain("수습기간 2027-02-05 까지 수습기간 급여, 그 다음 날부터 원래 급여");
    expect(t).not.toContain("월중 계약 변경");
    // 같은 내용을 두 번 적지 않는다
    expect(t).not.toContain("수습기간 급여 — 근로계약서 제4조에 따라");
  });

  it("★ 수습기간 급여가 없는 달의 명세서는 예전 그대로다 — 월중 계약 변경 문구도", () => {
    const plain = slip({ baseP: 2_800_000, gross: 3_000_000, net: 3_000_000, breakdown: JSON.stringify({ notes: [], baseApplied: 3_000_000, blend: null }) });
    expect(plain).not.toContain("수습");
    const changed = slip({
      breakdown: JSON.stringify({
        notes: [],
        baseApplied: 2_854_839,
        blend: { totalDays: 31, segments: [{ days: 15, baseWage: 2_700_000 }, { days: 16, baseWage: 3_000_000 }], baseWage: 2_854_839 },
      }),
    });
    expect(changed).toContain("월중 계약 변경 — 적용 월 기본급(역일수 가중평균): ( 15일 × 2,700,000원 + 16일 × 3,000,000원 ) ÷ 31일");
    expect(changed).not.toContain("수습");
  });

  it("시급제는 「시급」이라고 적는다", () => {
    const t = text(
      payslipHtml({
        employee: employee({ payScheme: "HOURLY" }),
        payroll: payroll({
          payScheme: "HOURLY",
          breakdown: JSON.stringify({
            notes: [],
            baseApplied: 10_800,
            blend: null,
            probation: { wage: 10_800, regular: 12_000, from: "2026-11-06", to: "2027-02-05", days: 31, whole: true },
          }),
        }),
        company,
      })
    );
    expect(t).toContain("수습기간(2026-11-06 ~ 2027-02-05) 중에는 시급 10,800원 을 적용합니다");
  });
});

/* ───────────── 근거 읽기 · 세무 자료 ───────────── */

describe("readProbationMeta · probationPayNote", () => {
  it("없거나 모양이 다르면 null", () => {
    expect(readProbationMeta(null)).toBeNull();
    expect(readProbationMeta("{깨진 json")).toBeNull();
    expect(readProbationMeta(JSON.stringify({ notes: [] }))).toBeNull();
    expect(readProbationMeta({ probation: { wage: 0, regular: 1, from: "a", to: "b" } })).toBeNull();
  });
  it("문자열·객체 어느 쪽이든 읽는다", () => {
    const meta = { ...PROBATION, days: 31, whole: true };
    expect(readProbationMeta(JSON.stringify({ probation: meta }))).toEqual(meta);
    expect(readProbationMeta({ probation: meta })).toEqual(meta);
  });
  it("한 줄 요약 — 그 달 전체가 수습인 달과 수습이 끝난 달을 갈라 적는다", () => {
    expect(probationPayNote({ ...PROBATION, days: 31, whole: true })).toBe("수습기간 급여 2,700,000원 적용(~2/5)");
    expect(probationPayNote({ ...PROBATION, days: 5, whole: false })).toBe("수습 5일분 급여 2,700,000원 적용(~2/5)");
  });
});

describe("세무사무소 제출자료 — 비고", () => {
  const rec = (over: Partial<ExportPayrollRecord> = {}): ExportPayrollRecord =>
    ({
      incomeType: "EMPLOYEE",
      baseP: 2_500_000,
      extraP: 0,
      overtimeP: 0,
      nightP: 0,
      holidayP: 0,
      extraHours: 0,
      overtimeHours: 0,
      nightHours: 0,
      holidayHours: 0,
      holidayOverHours: 0,
      hourlyWage: 13_809,
      weeklyHolidayP: 0,
      positionP: 0,
      mealP: 200_000,
      carP: 0,
      incentiveP: 0,
      bonusP: 0,
      unusedLeaveP: 0,
      gross: 2_700_000,
      pensionD: 0,
      employmentD: 0,
      healthD: 0,
      longTermD: 0,
      incomeTaxD: 0,
      localTaxD: 0,
      retentionD: 0,
      parkingD: 0,
      expenseD: 0,
      otherD: 0,
      net: 2_700_000,
      payScheme: "MONTHLY",
      employee: { name: "가상신입", rrn: "900101-1000000", resignDate: null },
      ...over,
    }) as unknown as ExportPayrollRecord;

  it("★ 수습기간 급여로 산정한 달은 비고에 적는다 — 세전급여가 왜 계약보다 적은지 시트에 남는다", () => {
    const row = buildExportRow(
      rec({ breakdown: JSON.stringify({ notes: [], probation: { ...PROBATION, days: 31, whole: true } }) }),
      "1월 07일"
    );
    expect(row.note).toBe("4대보험(근로소득) · 수습기간 급여 2,700,000원 적용(~2/5)");
  });
  it("수습기간 급여가 없는 달의 비고는 예전 그대로다", () => {
    expect(buildExportRow(rec(), "1월 07일").note).toBe("4대보험(근로소득)");
  });
});
