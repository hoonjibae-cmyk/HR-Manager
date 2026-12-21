// 수습기간 급여 — 대상 판정 · 입력 검사 · 미리보기 · '수습 구간 / 수습 뒤 구간' 펼치기
import { describe, it, expect } from "vitest";
import {
  expandProbationPay,
  normalizeProbationWage,
  probationPayOf,
  probationPayOn,
  probationWageApplies,
  probationWageError,
  probationWageLabel,
  probationWagePreview,
  resolveProbationWage,
  type ProbationWageTerms,
} from "./probation-pay";
import { governingContract, withContractTerms, monthTermsDate } from "./contracts";
import { inclusiveWageBreakdown } from "./payroll";
import type { ScheduleDay } from "./constants";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

// 14~22시 · 휴게 30분 — 주 37.5시간(월 195.525시간)
const schedule: ScheduleDay[] = (["mon", "tue", "wed", "thu", "fri"] as const)
  .map((day) => ({ day, work: true, start: "14:00", end: "22:00", breakH: 0.5 }) as ScheduleDay)
  .concat([
    { day: "sat", work: false, start: "00:00", end: "00:00", breakH: 0 },
    { day: "sun", work: false, start: "00:00", end: "00:00", breakH: 0 },
  ]);

const monthlyTerms = (over: Partial<ProbationWageTerms> = {}): ProbationWageTerms => ({
  payScheme: "MONTHLY",
  baseWage: 3_000_000,
  positionAllow: 0,
  mealAllow: 200_000,
  carAllow: 0,
  nonCompetePay: null,
  fixedBaseHours: null,
  fixedOtHours: null,
  fixedNightHours: null,
  schedule,
  ...over,
});

describe("probationWageApplies — 수습이 있는 월급제·인센티브·시급제 근로계약만", () => {
  it("월급제·월급+인센티브·시급제 근로계약에 수습이 있으면 대상", () => {
    for (const payScheme of ["MONTHLY", "INCENTIVE", "HOURLY"])
      expect(probationWageApplies({ payScheme, isProbation: true, isContractor: false })).toBe(true);
  });
  it("수습 조항이 없으면 대상이 아니다", () => {
    expect(probationWageApplies({ payScheme: "MONTHLY", isProbation: false })).toBe(false);
    expect(probationWageApplies({ payScheme: "MONTHLY" })).toBe(false);
  });
  it("위탁계약은 대상이 아니다 — 수습 자체가 없다", () => {
    expect(probationWageApplies({ payScheme: "HOURLY", isProbation: true, isContractor: true })).toBe(false);
    expect(probationWageApplies({ payScheme: "RATIO", isProbation: true })).toBe(false);
  });
  it("완전비율제는 근로계약이어도 대상이 아니다 — 정해 둘 월 급여가 없다", () => {
    expect(probationWageApplies({ payScheme: "RATIO", isProbation: true, ratioEmployee: true })).toBe(false);
  });
  it("이름은 급여형태를 따른다", () => {
    expect(probationWageLabel("HOURLY")).toBe("수습기간 시급");
    expect(probationWageLabel("MONTHLY")).toBe("수습기간 월 급여 총액");
    expect(probationWageLabel("INCENTIVE")).toBe("수습기간 월 급여 총액");
  });
});

describe("normalizeProbationWage", () => {
  it("대상이 아니면 값이 있어도 null", () => {
    expect(normalizeProbationWage(2_700_000, false)).toBeNull();
  });
  it("빈칸·0·숫자 아님은 null, 그 밖은 정수 원", () => {
    expect(normalizeProbationWage("", true)).toBeNull();
    expect(normalizeProbationWage(null, true)).toBeNull();
    expect(normalizeProbationWage(0, true)).toBeNull();
    expect(normalizeProbationWage("abc", true)).toBeNull();
    expect(normalizeProbationWage("2700000", true)).toBe(2_700_000);
  });
});

describe("probationWageError — 입력 검사 (화면·서버 같은 함수)", () => {
  it("비어 있으면 통과 — 수습기간에도 같은 급여", () => {
    expect(probationWageError(monthlyTerms(), "")).toBeNull();
    expect(probationWageError(monthlyTerms(), null)).toBeNull();
    expect(probationWageError(monthlyTerms(), undefined)).toBeNull();
  });
  it("0 이하·소수·숫자 아님은 거른다", () => {
    for (const bad of [0, -1, 2_700_000.5, "abc"]) expect(probationWageError(monthlyTerms(), bad)).toMatch(/1원 이상/);
  });
  it("원래 급여와 같으면 거른다 — 다르지 않으면 비워 두는 값이다", () => {
    expect(probationWageError(monthlyTerms(), 3_000_000)).toMatch(/같습니다/);
    expect(probationWageError({ ...monthlyTerms(), payScheme: "HOURLY", baseWage: 12_000 }, 12_000)).toMatch(/같습니다/);
  });
  it("월급제에 시급만 한 금액, 시급제에 월급만 한 금액은 거른다 — 칸을 잘못 읽은 입력", () => {
    expect(probationWageError(monthlyTerms(), 12_000)).toMatch(/너무 작습니다/);
    expect(probationWageError({ ...monthlyTerms(), payScheme: "HOURLY", baseWage: 12_000 }, 2_700_000)).toMatch(/너무 큽니다/);
  });
  it("식대·보상금을 떼고 기본급이 남지 않으면 거른다", () => {
    const t = monthlyTerms({ nonCompetePay: 300_000 });
    // 식대 20만 + 보상금 30만 = 50만 — 딱 그 금액이면 기본급이 0
    expect(probationWageError(t, 500_000)).toMatch(/기본급이 남지 않습니다/);
    expect(probationWageError(t, 500_000)).toMatch(/식대/);
    expect(probationWageError(t, 500_000)).toMatch(/경업금지 보상금/);
    expect(probationWageError(t, 510_000)).toBeNull();
  });
  it("보통의 값은 통과한다 — 원래 급여보다 높아도 막지는 않는다", () => {
    expect(probationWageError(monthlyTerms(), 2_700_000)).toBeNull();
    expect(probationWageError(monthlyTerms(), 3_200_000)).toBeNull();
    expect(probationWageError({ ...monthlyTerms(), payScheme: "HOURLY", baseWage: 12_000 }, 10_500)).toBeNull();
  });
});

describe("probationWagePreview — 급여 엔진과 같은 분해", () => {
  it("★ 월 300만(식대 20만) · 수습 270만 → 기본급 250만, 원래 급여의 90%", () => {
    const p = probationWagePreview(monthlyTerms(), 2_700_000);
    expect(p.percent).toBe(90);
    expect(p.higher).toBe(false);
    expect(p.monthly!.basePay).toBe(2_500_000);
    expect(p.monthly!.mealAllow).toBe(200_000);
    expect(p.monthly!.total).toBe(2_700_000);
    expect(p.monthly!.short).toBe(false);
  });
  it("포괄임금 약정시간·보상금이 있어도 엔진 함수(inclusiveWageBreakdown)와 원 단위까지 같다", () => {
    const t = monthlyTerms({
      baseWage: 3_500_000,
      nonCompetePay: 300_000,
      fixedBaseHours: 209,
      fixedOtHours: 20,
      fixedNightHours: 10,
      positionAllow: 100_000,
    });
    const p = probationWagePreview(t, 3_150_000);
    const iw = inclusiveWageBreakdown({
      baseWage: 3_150_000,
      mealAllow: 200_000,
      carAllow: 0,
      baseHours: 209,
      otHours: 20,
      nightHours: 10,
      nonCompetePay: 300_000,
    });
    expect(p.monthly!.basePay).toBe(iw.basePay);
    expect(p.monthly!.overtimePay).toBe(iw.overtimePay);
    expect(p.monthly!.nightPay).toBe(iw.nightPay);
    expect(p.monthly!.hourlyWage).toBe(iw.hourlyWage);
    expect(p.monthly!.nonCompetePay).toBe(300_000);
    // 항목 합계 = 수습기간 월 급여 총액
    expect(p.monthly!.basePay + p.monthly!.overtimePay + p.monthly!.nightPay + 200_000 + 300_000).toBe(3_150_000);
    // 기준급여 꼴은 직책수당을 더한다(계약서 ① 과 같은 꼴)
    expect(p.monthly!.total).toBe(3_250_000);
    // 수습기간에는 통상시급도 낮다
    expect(p.monthly!.hourlyWage).toBeLessThan(p.monthly!.hourlyRegular);
  });
  it("최저임금 비교용 시간당 임금 = (기본급 + 직책수당 + 식대 + 차량유지비) ÷ 기본급 산정시간", () => {
    const p = probationWagePreview(monthlyTerms({ fixedBaseHours: 209 }), 2_299_000);
    // 기본급 2,099,000 + 식대 200,000 = 2,299,000 ÷ 209 = 11,000
    expect(p.monthly!.minWageHourly).toBe(11_000);
  });
  it("시급제는 분해가 없다 — 금액과 비율만", () => {
    const p = probationWagePreview({ ...monthlyTerms(), payScheme: "HOURLY", baseWage: 12_000 }, 10_800);
    expect(p.monthly).toBeNull();
    expect(p.percent).toBe(90);
  });
  it("원래 급여보다 높으면 higher", () => {
    expect(probationWagePreview(monthlyTerms(), 3_100_000).higher).toBe(true);
  });
});

describe("resolveProbationWage — 저장할 값", () => {
  const shape = { payScheme: "MONTHLY", isProbation: true, isContractor: false };
  it("요청에 없으면(undefined) 저장값을 잇는다", () => {
    expect(resolveProbationWage({ raw: undefined, fallback: 2_700_000, shape, terms: monthlyTerms() })).toEqual({
      value: 2_700_000,
      error: null,
    });
  });
  it("빈 값을 보내면 지운다", () => {
    expect(resolveProbationWage({ raw: null, fallback: 2_700_000, shape, terms: monthlyTerms() }).value).toBeNull();
    expect(resolveProbationWage({ raw: "", fallback: 2_700_000, shape, terms: monthlyTerms() }).value).toBeNull();
  });
  it("대상이 아닌 계약이면 남은 값을 지운다 — 수습을 끄거나 위탁·완전비율제로 바꾼 경우", () => {
    for (const s of [
      { ...shape, isProbation: false },
      { ...shape, isContractor: true },
      { payScheme: "RATIO", isProbation: true, ratioEmployee: true },
    ])
      expect(resolveProbationWage({ raw: undefined, fallback: 2_700_000, shape: s, terms: monthlyTerms() })).toEqual({
        value: null,
        error: null,
      });
  });
  it("저장값은 그대로인데 원래 급여를 같은 금액으로 고치면 거른다", () => {
    const r = resolveProbationWage({
      raw: undefined,
      fallback: 2_700_000,
      shape,
      terms: monthlyTerms({ baseWage: 2_700_000 }),
    });
    expect(r.error).toMatch(/같습니다/);
  });
});

/* ───────────── 계약 → 수습 구간 ───────────── */

const contract = (over: Record<string, any> = {}) => ({
  id: 1,
  startDate: d("2026-11-06"),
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
  isContractor: false,
  ratioEmployee: false,
  isProbation: true,
  probationMonths: 3,
  probationWage: 2_700_000 as number | null,
  status: "ACTIVE",
  ...over,
});

describe("probationPayOf — 계약의 수습기간 급여와 기간", () => {
  it("★ 11/6 개시 · 3개월 → 2/5 까지 (계약서 제1조·수습 종료 알림과 같은 날)", () => {
    expect(probationPayOf(contract())).toEqual({
      wage: 2_700_000,
      regular: 3_000_000,
      from: "2026-11-06",
      endYmd: "2027-02-05",
      to: "2027-02-05",
    });
  });
  it("계약이 수습 종료 전에 끝나면 적용 마지막 날은 계약 종료일", () => {
    const p = probationPayOf(contract({ endDate: d("2026-12-31") }))!;
    expect(p.endYmd).toBe("2027-02-05");
    expect(p.to).toBe("2026-12-31");
  });
  it("값이 없거나, 수습이 없거나, 위탁·완전비율제면 null — 남은 값을 쓰지 않는다", () => {
    expect(probationPayOf(contract({ probationWage: null }))).toBeNull();
    expect(probationPayOf(contract({ probationWage: 0 }))).toBeNull();
    expect(probationPayOf(contract({ isProbation: false }))).toBeNull();
    expect(probationPayOf(contract({ isContractor: true }))).toBeNull();
    expect(probationPayOf(contract({ templateKey: "RATIO", ratioEmployee: true }))).toBeNull();
  });
  it("원래 급여와 같으면 null — 가를 것이 없다", () => {
    expect(probationPayOf(contract({ probationWage: 3_000_000 }))).toBeNull();
  });
  it("probationPayOn — 수습 첫날부터 마지막 날까지만", () => {
    const c = contract();
    expect(probationPayOn(c, "2026-11-05")).toBeNull();
    expect(probationPayOn(c, "2026-11-06")?.wage).toBe(2_700_000);
    expect(probationPayOn(c, "2027-02-05")?.wage).toBe(2_700_000);
    expect(probationPayOn(c, "2027-02-06")).toBeNull();
  });
});

describe("expandProbationPay — '수습 구간' 과 '수습 뒤 구간'", () => {
  it("수습기간 급여가 없는 계약은 같은 객체 그대로다 — 아무것도 달라지지 않는다", () => {
    const list = [contract({ probationWage: null }), contract({ id: 2, startDate: d("2027-11-06"), probationWage: null })];
    const out = expandProbationPay(list);
    expect(out).toBe(list);
  });

  it("★ 한 계약이 두 줄로 — 수습 구간(수습 급여) · 수습이 끝난 다음 날부터(원래 급여)", () => {
    const out = expandProbationPay([contract()]);
    expect(out).toHaveLength(2);
    expect(out[0].baseWage).toBe(2_700_000);
    expect(out[0].startDate).toEqual(d("2026-11-06"));
    expect(out[0].endDate).toEqual(d("2027-02-05"));
    expect(out[0].probationPay?.phase).toBe("PROBATION");
    expect(out[1].baseWage).toBe(3_000_000);
    expect(out[1].startDate).toEqual(d("2027-02-06"));
    expect(out[1].probationPay?.phase).toBe("AFTER");
    // 같은 계약에서 나온 두 줄이다
    expect(out.map((c) => c.id)).toEqual([1, 1]);
  });

  it("★ 지배 계약 — 수습 마지막 날까지 수습 급여, 그 다음 날부터 원래 급여", () => {
    const out = expandProbationPay([contract()]);
    expect(governingContract(out, d("2026-11-06"))!.baseWage).toBe(2_700_000);
    expect(governingContract(out, d("2027-02-05"))!.baseWage).toBe(2_700_000);
    expect(governingContract(out, d("2027-02-06"))!.baseWage).toBe(3_000_000);
    expect(governingContract(out, d("2028-01-01"))!.baseWage).toBe(3_000_000);
    // 계약 시작 전에는 지배 계약이 없다(펼쳐도 같다)
    expect(governingContract(out, d("2026-11-05"))).toBeNull();
  });

  it("원래 계약 객체는 건드리지 않는다", () => {
    const c = contract();
    expandProbationPay([c]);
    expect(c.baseWage).toBe(3_000_000);
    expect(c.startDate).toEqual(d("2026-11-06"));
    expect(c.endDate).toBeNull();
    expect((c as any).probationPay).toBeUndefined();
  });

  it("계약이 수습 종료 전에(또는 그 날에) 끝나면 수습 뒤 구간이 없다 — 계약 전체가 수습 급여", () => {
    for (const end of ["2026-12-31", "2027-02-05"]) {
      const out = expandProbationPay([contract({ endDate: d(end) })]);
      expect(out).toHaveLength(1);
      expect(out[0].baseWage).toBe(2_700_000);
      expect(out[0].endDate).toEqual(d(end));
    }
    // 수습이 끝난 다음 날 하루라도 이어지면 생긴다
    expect(expandProbationPay([contract({ endDate: d("2027-02-06") })])).toHaveLength(2);
  });

  it("★ 뒤 계약이 수습 중에 시작하면 수습 뒤 구간을 만들지 않는다 — 뒤 계약이 지배한다", () => {
    const next = contract({ id: 2, startDate: d("2027-01-01"), baseWage: 3_300_000, isProbation: false, probationWage: null });
    const out = expandProbationPay([contract({ endDate: d("2026-12-31") }), next]);
    expect(out).toHaveLength(2);
    expect(governingContract(out, d("2026-12-31"))!.baseWage).toBe(2_700_000);
    expect(governingContract(out, d("2027-01-01"))!.baseWage).toBe(3_300_000);
    // 수습이 끝났을 날짜에도 옛 계약의 원래 급여(300만)가 되살아나지 않는다
    expect(governingContract(out, d("2027-02-06"))!.baseWage).toBe(3_300_000);
    expect(governingContract(out, d("2027-06-01"))!.baseWage).toBe(3_300_000);
  });

  it("앞 계약의 종료일이 안 닫혀 있어도(정리 전 자료) 뒤 계약을 넘지 않는다", () => {
    const next = contract({ id: 2, startDate: d("2027-01-01"), baseWage: 3_300_000, isProbation: false, probationWage: null });
    const out = expandProbationPay([contract({ endDate: null }), next]);
    expect(governingContract(out, d("2027-03-01"))!.baseWage).toBe(3_300_000);
  });

  it("뒤 계약이 수습이 끝난 바로 다음 날 시작해도 수습 뒤 구간을 만들지 않는다", () => {
    const next = contract({ id: 2, startDate: d("2027-02-06"), baseWage: 3_100_000, isProbation: false, probationWage: null });
    const out = expandProbationPay([contract({ endDate: d("2027-02-05") }), next]);
    expect(out).toHaveLength(2);
    expect(governingContract(out, d("2027-02-06"))!.baseWage).toBe(3_100_000);
  });

  it("뒤 계약이 수습이 끝난 뒤에 시작하면 그 사이는 원래 급여다", () => {
    const next = contract({ id: 2, startDate: d("2027-11-06"), baseWage: 3_300_000, isProbation: false, probationWage: null });
    const out = expandProbationPay([contract({ endDate: d("2027-11-05") }), next]);
    expect(out).toHaveLength(3);
    expect(governingContract(out, d("2027-02-05"))!.baseWage).toBe(2_700_000);
    expect(governingContract(out, d("2027-02-06"))!.baseWage).toBe(3_000_000);
    expect(governingContract(out, d("2027-11-05"))!.baseWage).toBe(3_000_000);
    expect(governingContract(out, d("2027-11-06"))!.baseWage).toBe(3_300_000);
  });

  it("순서 없이 들어와도 같다", () => {
    const next = contract({ id: 2, startDate: d("2027-11-06"), baseWage: 3_300_000, isProbation: false, probationWage: null });
    const out = expandProbationPay([next, contract({ endDate: d("2027-11-05") })]);
    expect(governingContract(out, d("2027-01-15"))!.baseWage).toBe(2_700_000);
    expect(governingContract(out, d("2027-06-15"))!.baseWage).toBe(3_000_000);
    expect(governingContract(out, d("2027-12-15"))!.baseWage).toBe(3_300_000);
  });

  it("시급제도 같은 방식 — 시급이 갈린다", () => {
    const out = expandProbationPay([contract({ templateKey: "HOURLY", baseWage: 12_000, probationWage: 10_800 })]);
    expect(governingContract(out, d("2026-12-01"))!.baseWage).toBe(10_800);
    expect(governingContract(out, d("2027-02-06"))!.baseWage).toBe(12_000);
  });

  it("말일 개시(11/30) — 수습은 2/28 까지, 3/1 부터 원래 급여 (민법 §160)", () => {
    const out = expandProbationPay([contract({ startDate: d("2026-11-30") })]);
    expect(governingContract(out, d("2027-02-28"))!.baseWage).toBe(2_700_000);
    expect(governingContract(out, d("2027-03-01"))!.baseWage).toBe(3_000_000);
  });
});

describe("그 달 계약 조건(withContractTerms) — 펼친 목록을 읽으면 달마다 맞는 급여가 나온다", () => {
  const card = { id: 9, name: "가상수습", payScheme: "MONTHLY", baseWage: 3_000_000, resignDate: null as Date | null };
  const termsFor = (year: number, month: number, list = [contract()]) =>
    withContractTerms(card, expandProbationPay(list) as any, monthTermsDate(card, year, month));

  it("수습 중인 달(12월·1월)은 수습 급여", () => {
    expect(termsFor(2026, 12).baseWage).toBe(2_700_000);
    expect(termsFor(2027, 1).baseWage).toBe(2_700_000);
  });
  it("수습이 끝나는 달(2월)의 말일 조건은 원래 급여 — 월중 가중은 구간이 따로 한다", () => {
    expect(termsFor(2027, 2).baseWage).toBe(3_000_000);
  });
  it("그 뒤는 원래 급여", () => {
    expect(termsFor(2027, 3).baseWage).toBe(3_000_000);
  });
  it("펼치지 않으면(수습기간 급여가 없는 계약) 예전 그대로다", () => {
    expect(termsFor(2026, 12, [contract({ probationWage: null })]).baseWage).toBe(3_000_000);
  });
  it("식대·보상금·급여형태 같은 다른 조건은 두 구간이 같다", () => {
    const list = [contract({ templateKey: "INCENTIVE", nonCompetePay: 300_000, incThreshold: 40, incPerStudent: 20_000 })];
    const dec = termsFor(2026, 12, list) as any;
    const mar = termsFor(2027, 3, list) as any;
    for (const k of ["payScheme", "mealAllow", "nonCompetePay", "incThreshold", "incPerStudent", "incomeType"])
      expect(dec[k]).toEqual(mar[k]);
    expect(dec.payScheme).toBe("INCENTIVE");
  });
});
