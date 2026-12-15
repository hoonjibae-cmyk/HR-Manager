import { describe, it, expect } from "vitest";
import { computePayroll, DEFAULT_RATES_2025, type EmployeePayInput, type TaxBracketRow } from "./payroll";
import type { ScheduleDay } from "./constants";
import { withContractTerms } from "./contracts";
import { empToPayInput } from "./repo";

const schedule: ScheduleDay[] = (["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const).map((day) => ({
  day,
  work: day !== "sat" && day !== "sun",
  start: day !== "sat" && day !== "sun" ? "15:00" : "00:00",
  end: day !== "sat" && day !== "sun" ? "22:00" : "00:00",
  breakH: day !== "sat" && day !== "sun" ? 0.5 : 0,
}));

const tax: TaxBracketRow[] = [{ lo: 0, hi: null, tax: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }];

const TIERS = [
  { from: 40, amount: 300_000 },
  { from: 45, amount: 500_000 },
  { from: 50, amount: 800_000 },
];

const emp = (over: Partial<EmployeePayInput> = {}): EmployeePayInput => ({
  incomeType: "EMPLOYEE",
  payScheme: "INCENTIVE",
  baseWage: 3_000_000,
  positionAllow: 0,
  mealAllow: 0,
  carAllow: 0,
  dependents: 1,
  schedule,
  incTiers: TIERS,
  ...over,
});

const run = (e: EmployeePayInput, month: Parameters<typeof computePayroll>[1]) =>
  computePayroll(e, month, DEFAULT_RATES_2025, tax);

describe("급여 엔진 — 구간표 인센티브", () => {
  it("그 인원이 드는 구간의 금액이 그대로 인센티브다", () => {
    expect(run(emp(), { studentUnits: 39 }).incentiveP).toBe(0);
    expect(run(emp(), { studentUnits: 40 }).incentiveP).toBe(300_000);
    expect(run(emp(), { studentUnits: 47 }).incentiveP).toBe(500_000);
    expect(run(emp(), { studentUnits: 63 }).incentiveP).toBe(800_000);
  });

  it("지급액 계에 그대로 더해진다", () => {
    const r = run(emp(), { studentUnits: 47 });
    expect(r.gross).toBe(3_000_000 + 500_000);
  });

  it("구간표가 있으면 기준 인원·기준금액은 쓰지 않는다", () => {
    const r = run(emp({ incThreshold: 40, incPerStudent: 50_000 }), { studentUnits: 47 });
    expect(r.incentiveP).toBe(500_000);
  });

  it("산정 근거를 남긴다 — 센 인원·든 구간·금액", () => {
    const r = run(emp(), { studentUnits: 47 });
    expect(r.incentiveTier).toEqual({ count: 47, index: 1, label: "45명 이상 50명 미만", amount: 500_000 });
    expect(r.notes.join("\n")).toContain("인센티브(구간표): 학생 47명 → 45명 이상 50명 미만 500,000원");
  });

  it("첫 구간에 못 미친 달도 근거를 남긴다(0원)", () => {
    const r = run(emp(), { studentUnits: 31 });
    expect(r.incentiveP).toBe(0);
    expect(r.incentiveTier).toEqual({ count: 31, index: -1, label: "40명 미만", amount: 0 });
  });

  it("직접 넣은 학생 수(studentCount)로도 구간을 찾는다", () => {
    expect(run(emp(), { studentCount: 45 }).incentiveP).toBe(500_000);
  });

  it("학생 수가 없으면 0명으로 본다", () => {
    const r = run(emp(), {});
    expect(r.incentiveP).toBe(0);
    expect(r.incentiveTier?.count).toBe(0);
  });

  it("직접 입력분은 구간 금액 위에 더해진다", () => {
    expect(run(emp(), { studentUnits: 47, incentiveManual: 100_000 }).incentiveP).toBe(600_000);
  });

  it("매출 비율 인센티브와 함께 있으면 더한다", () => {
    const r = run(emp({ incRevenuePercent: 0.1 }), { studentUnits: 47, classRevenue: 1_000_000 });
    expect(r.incentiveP).toBe(500_000 + 100_000);
  });

  it("퇴직유보금은 다른 인센티브처럼 원천액의 1/12 이다", () => {
    const r = run(emp(), { studentUnits: 47 });
    expect(r.retentionD).toBe(Math.round(500_000 / 12));
  });

  it("저장된 JSON 문자열 그대로 넘겨도 읽는다", () => {
    expect(run(emp({ incTiers: JSON.stringify(TIERS) }), { studentUnits: 50 }).incentiveP).toBe(800_000);
  });

  it("읽을 수 없는 구간표는 없는 것으로 보고 예전 식으로 산정한다", () => {
    const r = run(emp({ incTiers: [{ from: 40, amount: "" }], incThreshold: 40, incPerStudent: 50_000 }), {
      studentUnits: 42,
    });
    expect(r.incentiveP).toBe(100_000);
    expect(r.incentiveTier).toBeNull();
  });

  it("구간표가 없는 계약은 한 푼도 달라지지 않는다", () => {
    const base = { incThreshold: 40, incPerStudent: 50_000, incTiers: null };
    const r = run(emp(base), { studentUnits: 42.5 });
    expect(r.incentiveP).toBe(125_000);
    expect(r.incentiveTier).toBeNull();
    expect(r.notes.join("\n")).toContain("인센티브: (학생 42.500명(가중) - 기준 40) × 50,000원");
  });

  it("월급제에는 구간표가 있어도 인센티브가 붙지 않는다", () => {
    const r = run(emp({ payScheme: "MONTHLY" }), { studentUnits: 60 });
    expect(r.incentiveP).toBe(0);
    expect(r.incentiveTier).toBeNull();
  });
});

describe("그 달 계약의 구간표가 급여 입력까지 간다", () => {
  const card = {
    id: 1,
    payScheme: "INCENTIVE",
    incomeType: "EMPLOYEE",
    baseWage: 3_000_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    incThreshold: null,
    incPerStudent: null,
    schedule: JSON.stringify(schedule),
  };
  const contract = (over: Record<string, any> = {}) => ({
    startDate: new Date("2026-01-01T00:00:00Z"),
    endDate: null,
    templateKey: "INCENTIVE",
    baseWage: 3_000_000,
    positionAllow: 0,
    mealAllow: 0,
    carAllow: 0,
    incThreshold: null,
    incPerStudent: null,
    ratioPercent: null,
    status: "ACTIVE",
    ...over,
  });

  it("카드에는 거울이 없으므로 계약에서 얹는다", () => {
    const e = withContractTerms(
      card,
      [contract({ incScope: "ACADEMY", incCountMethod: "SNAPSHOT15", incTiers: TIERS })],
      new Date("2026-12-31T00:00:00Z")
    ) as any;
    expect(e.incTiers).toEqual(TIERS);
    expect(e.incScope).toBe("ACADEMY");
    expect(e.incCountMethod).toBe("SNAPSHOT15");
    expect(run(empToPayInput(e), { studentUnits: 46 }).incentiveP).toBe(500_000);
  });

  it("월중에 계약이 바뀌면 그 달 마지막 날의 계약 구간표를 쓴다", () => {
    const e = withContractTerms(
      card,
      [
        contract({ endDate: new Date("2026-12-14T00:00:00Z"), incTiers: [{ from: 40, amount: 1 }] }),
        contract({ startDate: new Date("2026-12-15T00:00:00Z"), incTiers: TIERS }),
      ],
      new Date("2026-12-31T00:00:00Z")
    ) as any;
    expect(e.incTiers).toEqual(TIERS);
  });

  it("구간표가 없는 계약은 null 로 얹는다(카드에 남은 값이 새지 않게)", () => {
    const e = withContractTerms({ ...card, incTiers: TIERS }, [contract()], new Date("2026-12-31T00:00:00Z")) as any;
    expect(e.incTiers).toBeNull();
    expect(e.incCountMethod).toBeNull();
  });

  it("계약이 없으면 카드 그대로다", () => {
    const e = withContractTerms(card, [], new Date("2026-12-31T00:00:00Z")) as any;
    expect(e).toBe(card);
  });
});
