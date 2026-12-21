// 수습기간 급여가 급여 산정에 닿는 자리 — 그 달 구간(monthContractTermsOf)·월중 가중(applyMidMonthBlend)·엔진(computePayroll)
import { describe, it, expect } from "vitest";
import { computePayroll, DEFAULT_RATES_2025, type EmployeePayInput, type TaxBracketRow } from "./payroll";
import { applyMidMonthBlend, leaveBasisPieces, monthContractTermsOf } from "./payroll-service";
import { withContractTerms, monthTermsDate } from "./contracts";
import { expandProbationPay } from "./probation-pay";
import { empToPayInput } from "./repo";
import { prorationRatioFor } from "./payroll-service";
import type { ScheduleDay } from "./constants";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

// 14~22시 · 휴게 30분 — 주 37.5시간
const schedule: ScheduleDay[] = (["mon", "tue", "wed", "thu", "fri"] as const)
  .map((day) => ({ day, work: true, start: "14:00", end: "22:00", breakH: 0.5 }) as ScheduleDay)
  .concat([
    { day: "sat", work: false, start: "00:00", end: "00:00", breakH: 0 },
    { day: "sun", work: false, start: "00:00", end: "00:00", breakH: 0 },
  ]);

const tax: TaxBracketRow[] = [
  { lo: 0, hi: 2000, tax: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { lo: 2000, hi: null, tax: [50000, 40000, 30000, 20000, 10000, 0, 0, 0, 0, 0, 0] },
];

const HIRE = d("2026-11-06");

/** 11/6 개시 · 월 300만(식대 20만 포함) · 수습 3개월 270만 → 수습 ~2027-02-05 */
const contract = (over: Record<string, any> = {}) => ({
  id: 1,
  startDate: HIRE,
  endDate: null as Date | null,
  templateKey: "MONTHLY",
  incomeType: "EMPLOYEE",
  baseWage: 3_000_000,
  positionAllow: 0,
  mealAllow: 200_000,
  carAllow: 0,
  incThreshold: null,
  incPerStudent: null,
  ratioPercent: null,
  ratioMinGuarantee: null,
  nonCompetePay: null,
  nonCompeteRatio: null,
  isContractor: false,
  ratioEmployee: false,
  isProbation: true,
  probationMonths: 3,
  probationWage: 2_700_000 as number | null,
  status: "ACTIVE",
  ...over,
});

/** 직원 카드 — 등록 때 적은 원래 급여가 남아 있다고 본다(급여는 카드가 아니라 그 달 계약을 읽는다) */
const card = (over: Record<string, any> = {}) => ({
  id: 9,
  name: "가상수습",
  hireDate: HIRE,
  resignDate: null as Date | null,
  incomeType: "EMPLOYEE",
  payScheme: "MONTHLY",
  baseWage: 3_000_000,
  positionAllow: 0,
  mealAllow: 200_000,
  carAllow: 0,
  dependents: 1,
  schedule: JSON.stringify(schedule),
  ...over,
});

/** 서비스(runPayrollMonth)가 하는 순서 그대로 — 그 달 조건 → 구간 → 가중 → 엔진 */
function payMonth(year: number, month: number, contracts = [contract()], emp = card()) {
  const monthEmp = withContractTerms(emp, expandProbationPay(contracts) as any, monthTermsDate(emp, year, month));
  const entry = monthContractTermsOf(emp, contracts as any, year, month) ?? undefined;
  const payInput: EmployeePayInput = empToPayInput(monthEmp);
  const blend = applyMidMonthBlend(payInput, entry);
  const r = computePayroll(
    payInput,
    { prorationRatio: prorationRatioFor(year, month, emp.hireDate, emp.resignDate) },
    DEFAULT_RATES_2025,
    tax
  );
  return { r, entry, blend, payInput };
}

describe("monthContractTermsOf — 그 달의 계약 구간", () => {
  it("★ 수습 중인 달(12월)은 한 구간 — 수습기간 급여 · 근거가 남는다", () => {
    const e = monthContractTermsOf(card(), [contract()] as any, 2026, 12)!;
    expect(e.segs).toHaveLength(1);
    expect(e.segs[0]).toMatchObject({ days: 31, from: "2026-12-01", to: "2026-12-31", baseWage: 2_700_000, probation: true });
    // 수습 뒤 구간이 '아직 발효 전' 으로 잡힌다
    expect(e.futureStart).toEqual(d("2027-02-06"));
    expect(e.probation).toEqual({
      wage: 2_700_000,
      regular: 3_000_000,
      from: "2026-11-06",
      to: "2027-02-05",
      days: 31,
      whole: true,
    });
  });

  it("입사한 달(11월)은 입사일부터 — 11/6~11/30 25일", () => {
    const e = monthContractTermsOf(card(), [contract()] as any, 2026, 11)!;
    expect(e.segs).toHaveLength(1);
    expect(e.segs[0]).toMatchObject({ days: 25, from: "2026-11-06", to: "2026-11-30", baseWage: 2_700_000 });
    expect(e.probation?.days).toBe(25);
    expect(e.probation?.whole).toBe(true);
  });

  it("★ 수습이 끝나는 달(2월)은 두 구간 — 2/1~2/5 수습 급여 · 2/6~2/28 원래 급여", () => {
    const e = monthContractTermsOf(card(), [contract()] as any, 2027, 2)!;
    expect(e.segs).toHaveLength(2);
    expect(e.segs[0]).toMatchObject({ days: 5, from: "2027-02-01", to: "2027-02-05", baseWage: 2_700_000, probation: true });
    expect(e.segs[1]).toMatchObject({ days: 23, from: "2027-02-06", to: "2027-02-28", baseWage: 3_000_000 });
    expect(e.segs[1].probation).toBeUndefined();
    expect(e.futureStart).toBeNull();
    expect(e.probation).toMatchObject({ days: 5, whole: false });
  });

  it("그 뒤(3월)는 원래 급여 한 구간 — 수습 근거가 없다", () => {
    const e = monthContractTermsOf(card(), [contract()] as any, 2027, 3)!;
    expect(e.segs).toHaveLength(1);
    expect(e.segs[0]).toMatchObject({ days: 31, baseWage: 3_000_000 });
    expect(e.futureStart).toBeNull();
    expect(e.probation).toBeUndefined();
  });

  it("★ 수습기간 급여가 없는 계약은 예전과 같다 — 구간에 수습 키가 없고 근거도 없다", () => {
    const e = monthContractTermsOf(card(), [contract({ probationWage: null })] as any, 2026, 12)!;
    expect(e).toEqual({
      segs: [
        {
          days: 31,
          from: "2026-12-01",
          to: "2026-12-31",
          baseWage: 3_000_000,
          positionAllow: 0,
          mealAllow: 200_000,
          carAllow: 0,
          nonCompetePay: null,
          nonCompeteRatio: null,
          ratioPercent: null,
          ratioMinGuarantee: null,
        },
      ],
      futureStart: null,
    });
  });

  it("뒤 계약이 수습 중에 시작하면 수습 뒤 구간이 없다 — 1월은 새 계약 한 구간", () => {
    const next = contract({ id: 2, startDate: d("2027-01-01"), baseWage: 3_300_000, isProbation: false, probationWage: null });
    const e = monthContractTermsOf(card(), [contract({ endDate: d("2026-12-31") }), next] as any, 2027, 1)!;
    expect(e.segs).toHaveLength(1);
    expect(e.segs[0].baseWage).toBe(3_300_000);
    expect(e.probation).toBeUndefined();
    // 2월에도 옛 계약의 원래 급여(300만)가 되살아나지 않는다
    const feb = monthContractTermsOf(card(), [contract({ endDate: d("2026-12-31") }), next] as any, 2027, 2)!;
    expect(feb.segs.map((s) => s.baseWage)).toEqual([3_300_000]);
  });

  it("무급휴직으로 수습 구간의 급여일이 0 이면 근거를 남기지 않는다(구간은 지우지 않는다)", () => {
    const e = monthContractTermsOf(card(), [contract()] as any, 2027, 2, [
      { startDate: d("2027-02-01"), endDate: d("2027-02-05") } as any,
    ])!;
    expect(e.segs.map((s) => s.days)).toEqual([0, 23]);
    expect(e.probation).toBeUndefined();
  });
});

describe("급여 — 수습기간 급여로 산정하고 수습이 끝나면 원래 급여로 넘어간다", () => {
  it("★ 수습 중인 달(12월): 지급액 270만 — 기본급 250만 + 식대 20만", () => {
    const { r, blend } = payMonth(2026, 12);
    expect(r.gross).toBe(2_700_000);
    expect(r.baseP).toBe(2_500_000);
    expect(r.mealP).toBe(200_000);
    expect(blend).toBeNull(); // 가중이 아니다 — 그 달 조건이 이미 수습 급여다
  });

  it("★ 입사한 달(11/6 입사): 수습 급여를 재직 일수로 일할 — 270만 × 25/30", () => {
    const { r } = payMonth(2026, 11);
    expect(r.gross).toBe(Math.round((2_700_000 * 25) / 30));
    expect(r.gross).toBe(2_250_000);
  });

  it("★ 수습이 끝나는 달(2월): 역일수 가중 — (270만 × 5 + 300만 × 23) ÷ 28", () => {
    const { r, blend, payInput } = payMonth(2027, 2);
    const expected = Math.round((2_700_000 * 5 + 3_000_000 * 23) / 28);
    expect(expected).toBe(2_946_429);
    expect(payInput.baseWage).toBe(expected);
    expect(r.gross).toBe(expected);
    expect(blend?.note).toContain("수습 종료 일할가중 적용");
    expect(blend?.note).toContain("수습 5일×2,700,000원");
    expect(blend?.info?.segments).toEqual([
      { days: 5, baseWage: 2_700_000, probation: true },
      { days: 23, baseWage: 3_000_000 },
    ]);
  });

  it("★ 그 뒤(3월): 원래 급여 300만", () => {
    const { r, blend } = payMonth(2027, 3);
    expect(r.gross).toBe(3_000_000);
    expect(r.baseP).toBe(2_800_000);
    expect(blend).toBeNull();
  });

  it("수습기간에는 통상시급도 수습 급여 기준이다 — 연장·휴일수당과 연차수당의 단가", () => {
    const dec = payMonth(2026, 12).r;
    const mar = payMonth(2027, 3).r;
    expect(dec.hourlyWage).toBeLessThan(mar.hourlyWage);
    expect(dec.hourlyWage).toBe(Math.round(2_700_000 / (37.5 * 1.2 * 4.345)));
  });

  it("★ 수습기간 급여가 없는 계약은 한 푼도 달라지지 않는다", () => {
    const plain = [contract({ probationWage: null })];
    for (const [y, m] of [
      [2026, 11],
      [2026, 12],
      [2027, 2],
      [2027, 3],
    ] as const) {
      const { r, blend, entry } = payMonth(y, m, plain);
      expect(r.gross).toBe(m === 11 ? Math.round((3_000_000 * 25) / 30) : 3_000_000);
      expect(blend).toBeNull();
      expect(entry?.probation).toBeUndefined();
    }
  });

  it("직책수당은 수습기간에도 그대로 얹힌다 — 달라지는 것은 월 급여 총액뿐", () => {
    const list = [contract({ positionAllow: 100_000 })];
    const emp = card({ positionAllow: 100_000 });
    expect(payMonth(2026, 12, list, emp).r.gross).toBe(2_800_000);
    expect(payMonth(2027, 3, list, emp).r.gross).toBe(3_100_000);
  });

  it("경업금지 보상금은 수습기간에도 같은 금액 — 그만큼 기본급이 준다", () => {
    const list = [contract({ nonCompetePay: 300_000 })];
    const emp = card({ nonCompetePay: 300_000 });
    const dec = payMonth(2026, 12, list, emp).r;
    expect(dec.gross).toBe(2_700_000);
    expect(dec.nonCompeteP).toBe(300_000);
    expect(dec.baseP).toBe(2_200_000);
  });

  it("시급제 — 수습 중인 달은 수습 시급, 끝난 뒤는 원래 시급", () => {
    const list = [contract({ templateKey: "HOURLY", baseWage: 12_000, probationWage: 10_800, mealAllow: 0 })];
    const emp = card({ payScheme: "HOURLY", baseWage: 12_000, mealAllow: 0 });
    expect(payMonth(2026, 12, list, emp).payInput.baseWage).toBe(10_800);
    expect(payMonth(2027, 3, list, emp).payInput.baseWage).toBe(12_000);
    // 수습이 끝나는 달은 시급을 역일수로 가중한다(월중 계약 변경과 같은 규칙)
    expect(payMonth(2027, 2, list, emp).payInput.baseWage).toBe(Math.round((10_800 * 5 + 12_000 * 23) / 28));
  });
});

describe("카드로 읽는 자리(보강 화면의 통상시급) — 지난 달을 나중에 봐도 그 달의 급여다", () => {
  it("수습이 끝난 뒤(카드 = 원래 급여)에 수습 중이던 달을 보면 그 달 구간이 수습 급여로 되돌린다", () => {
    const payInput = empToPayInput(card()); // 카드는 이미 원래 급여(300만)
    const entry = monthContractTermsOf(card(), [contract()] as any, 2027, 1)!;
    const r = applyMidMonthBlend(payInput, entry);
    expect(payInput.baseWage).toBe(2_700_000);
    expect(r?.note).toContain("수습기간 급여 적용");
    expect(r?.note).toContain("2027년 2월 6일");
  });
});

describe("유급휴직·휴업의 원급여 — 쉰 날짜의 급여로 센다", () => {
  it("수습이 끝나는 달의 구간별 월 기준액이 갈린다(수습 270만 · 그 뒤 300만)", () => {
    const emp = card();
    const monthEmp = withContractTerms(emp, expandProbationPay([contract()]) as any, monthTermsDate(emp, 2027, 2));
    const entry = monthContractTermsOf(emp, [contract()] as any, 2027, 2)!;
    const pieces = leaveBasisPieces(empToPayInput(monthEmp), entry);
    expect(pieces.map((p) => [p.from, p.to, p.monthly])).toEqual([
      ["2027-02-01", "2027-02-05", 2_700_000],
      ["2027-02-06", "2027-02-28", 3_000_000],
    ]);
  });
});
