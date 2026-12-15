import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
vi.mock("./db", () => ({ prisma: {} }));
vi.mock("./payroll-service", () => ({ runPayrollMonth: vi.fn() }));
vi.mock("./activity", () => ({ logActivity: vi.fn() }));
import { headcountEligibility, incentiveEligibility, incentiveSourceHash, studentCardIncentivePayload, sourceSummary } from "./student-card-incentive";
import { importStudentCardIncentive, studentCardEligibility } from "./student-card-incentive-service";

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const contract = (extra: any = {}) => ({ id: 1, startDate: day("2026-01-01"), endDate: null, status: "ACTIVE",
  templateKey: "INCENTIVE", incScope: "OWN", incThreshold: 1, incPerStudent: 100_000, incRevenuePercent: null, ...extra });
const employee = (extra: any = {}) => ({ id: 101, name: "가상 선생님", hireDate: day("2025-01-01"), resignDate: null,
  payScheme: "MONTHLY", contracts: [contract()], ...extra });
function payload(extra: any = {}) {
  const snapshot = { month: "2026-11", teacher: "가상 선생님", students: [
    { studentId: 1, name: "가상 재원학생", className: "가상반", school: "가상중 2학년", status: "ENROLLED",
      enrollDate: null, withdrawDate: null, sessions: null, fullSessions: 8, sessionsIn: null, sessionsOut: null, note: "" },
    { studentId: 2, name: "가상 신규학생", className: "가상반", school: "가상중 2학년", status: "NEW",
      enrollDate: "2026-11-10", withdrawDate: null, sessions: 4, fullSessions: 8, sessionsIn: 4, sessionsOut: null, note: "가상 메모" },
  ] };
  return studentCardIncentivePayload.parse({ source: "student-card", requestId: randomUUID(), revision: 1,
    confirmedBy: "배지훈", confirmedAt: "2026-12-01T02:00:00.000Z", snapshot, sourceHash: incentiveSourceHash(snapshot), ...extra });
}
function fakeDb(emp: any = employee()) {
  const state: any = { receipt: null, roster: [], payrollStatus: null, revenue: false, employee: emp, upserts: 0 };
  const db: any = {
    employee: { findMany: vi.fn(async () => state.employee ? [state.employee] : []), findUnique: vi.fn(async () => state.employee) },
    payrollRecord: { findUnique: vi.fn(async () => state.payrollStatus ? { status: state.payrollStatus } : null) },
    incentiveStudent: {
      count: vi.fn(async () => state.revenue ? 1 : 0),
      deleteMany: vi.fn(async () => { state.roster = []; }),
      createMany: vi.fn(async ({ data }: any) => { state.roster = data; }),
    },
    studentCardIncentiveReview: {
      findUnique: vi.fn(async () => state.receipt && structuredClone(state.receipt)),
      upsert: vi.fn(async ({ create, update }: any) => { state.upserts++; state.receipt = state.receipt ? { ...state.receipt, ...update } : create; return structuredClone(state.receipt); }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        if (!state.receipt || state.receipt.requestId !== where.requestId) return { count: 0 };
        if (where.calculatedAt === null && (state.receipt.calculatedAt || state.receipt.calculatingAt)) return { count: 0 };
        Object.assign(state.receipt, data); return { count: 1 };
      }),
    },
    $queryRaw: vi.fn(async () => [{ ok: 1 }]),
    $transaction: vi.fn(async (fn: any) => {
      const saved = structuredClone(state);
      try { return await fn(db); } catch (e) { Object.assign(state, saved); throw e; }
    }),
  };
  return { db, state };
}

describe("학생카드 — 계약상 학생 수 인센티브만 허용", () => {
  it("직원 카드가 월급제여도 조회월 지배 계약이 인센티브면 허용한다", () => {
    expect(headcountEligibility(employee(), 2026, 11).eligible).toBe(true);
  });
  it.each([
    ["월급제", { templateKey: "MONTHLY" }], ["시급제", { templateKey: "HOURLY" }], ["완전비율제", { templateKey: "RATIO" }],
    ["학원 전체 인원", { incScope: "ACADEMY" }], ["모르는 인원 기준", { incScope: "OTHER" }],
    ["매출 비율", { incRevenuePercent: 0.15 }], ["기준 미설정", { incThreshold: null }],
    ["단가 미설정", { incPerStudent: null }], ["초안", { status: "DRAFT" }],
    ["계약 만료", { endDate: day("2026-10-31") }], ["미래 계약", { startDate: day("2026-12-01") }],
  ])("%s 계약은 자동 연동을 차단한다", (_name, extra) => {
    expect(headcountEligibility(employee({ payScheme: "INCENTIVE", contracts: [contract(extra)] }), 2026, 11).eligible).toBe(false);
  });
  it("과거월은 과거 계약, 새 달은 새 계약을 따른다", () => {
    const e = employee({ contracts: [contract(), contract({ id: 2, startDate: day("2026-12-01"), templateKey: "MONTHLY" })] });
    expect(headcountEligibility(e, 2026, 11).eligible).toBe(true);
    expect(headcountEligibility(e, 2026, 12).eligible).toBe(false);
  });
  it("퇴사자는 조회월에 재직한 경우에만 당시 조건으로 허용한다", () => {
    const e = employee({ resignDate: day("2026-11-20"), contracts: [contract({ endDate: day("2026-11-20") })] });
    expect(headcountEligibility(e, 2026, 11).eligible).toBe(true);
    expect(headcountEligibility(e, 2026, 12).eligible).toBe(false);
  });
  it("동명이인은 보류하고 이름을 추정해서 연결하지 않는다", async () => {
    const db = { employee: { findMany: async () => [employee(), employee({ id: 102 })] } };
    const result = await studentCardEligibility("2026-11", ["가상 선생님"], db);
    expect(result[0].eligible).toBe(false); expect(result[0].reason).toContain("여러 명");
  });
});

describe("학생카드 확인 자료 검증·반영", () => {
  it.each([{templateKey:'RATIO',ratioPercent:0.45},{incRevenuePercent:0.1}])('매출 계약은 확인 명단만 수신하고 최종확정 전 명단·급여를 변경하지 않는다 %j',async extra=>{
    const {db,state}=fakeDb(employee({contracts:[contract(extra)]})),calculate=vi.fn() as any;
    state.roster=[{name:'기존 확정 매출',revenue:100000}];state.revenue=true;
    expect(incentiveEligibility(state.employee,2026,11).kind).toBe('REVENUE');
    const p=payload();const r=await importStudentCardIncentive(p,{db,calculate});
    expect(r.kind).toBe('REVENUE');expect(state.receipt.kind).toBe('REVENUE');expect(state.roster).toEqual([{name:'기존 확정 매출',revenue:100000}]);
    expect(calculate).not.toHaveBeenCalled();await importStudentCardIncentive(p,{db,calculate});expect(state.upserts).toBe(1);
  });
  it("JSONB 키 순서와 무관한 해시를 쓰며 변조·중복 학생·회차 누락은 거절한다", () => {
    expect(incentiveSourceHash({ a: 1, b: { c: 2, d: 3 } })).toBe(incentiveSourceHash({ b: { d: 3, c: 2 }, a: 1 }));
    const p = payload();
    expect(studentCardIncentivePayload.safeParse({ ...p, sourceHash: "a".repeat(64) }).success).toBe(false);
    const duplicate = { ...p.snapshot, students: [p.snapshot.students[0], p.snapshot.students[0]] };
    expect(studentCardIncentivePayload.safeParse({ ...p, snapshot: duplicate, sourceHash: incentiveSourceHash(duplicate) }).success).toBe(false);
    const missing = { ...p.snapshot, students: [{ ...p.snapshot.students[1], sessions: null }] };
    expect(studentCardIncentivePayload.safeParse({ ...p, snapshot: missing, sourceHash: incentiveSourceHash(missing) }).success).toBe(false);
  });
  it("회차 비례 환산과 기존 산정 엔진의 기준 초과 인센티브를 그대로 쓴다", () => {
    const summary = sourceSummary(payload(), contract());
    expect(summary.units).toBe(1.5); expect(summary.amount).toBe(50_000);
  });
  it("명단·확인 근거를 저장하고 해당 선생님만 산정하며 재전송은 중복 반영하지 않는다", async () => {
    const { db, state } = fakeDb(), calculate = vi.fn(async () => ({})) as any, audit = vi.fn(async () => {});
    const p = payload();
    const result = await importStudentCardIncentive(p, { db, calculate, audit });
    expect(result.ok).toBe(true); expect(state.roster).toHaveLength(2); expect(state.roster[1].weight).toBe(0.5);
    expect(calculate).toHaveBeenCalledWith(2026, 11, {}, [101]);
    await importStudentCardIncentive(p, { db, calculate, audit });
    expect(state.upserts).toBe(1); expect(calculate).toHaveBeenCalledTimes(1); expect(audit).toHaveBeenCalledTimes(1);
  });
  it.each(["SENT", "INELIGIBLE", "REVENUE"])("%s 상황은 기존 명단을 건드리지 않는다", async mode => {
    const { db, state } = fakeDb();
    if (mode === "SENT") state.payrollStatus = "SENT";
    if (mode === "INELIGIBLE") state.employee.contracts = [contract({ templateKey: "MONTHLY" })];
    if (mode === "REVENUE") state.revenue = true;
    state.roster = [{ name: "기존 명단" }];
    const calculate = vi.fn();
    await expect(importStudentCardIncentive(payload(), { db, calculate: calculate as any })).rejects.toThrow();
    expect(state.roster).toEqual([{ name: "기존 명단" }]); expect(state.receipt).toBeNull(); expect(calculate).not.toHaveBeenCalled();
  });
  it("산정 실패 후 재시도는 저장된 명단을 보존하고 산정만 다시 진행한다", async () => {
    const { db, state } = fakeDb(), p = payload();
    const calculate = vi.fn().mockRejectedValueOnce(new Error("가상 산정 오류")).mockResolvedValue({}) as any;
    await expect(importStudentCardIncentive(p, { db, calculate })).rejects.toThrow("가상 산정 오류");
    expect(state.roster).toHaveLength(2); expect(state.receipt.calculatedAt).toBeNull();
    await importStudentCardIncentive(p, { db, calculate });
    expect(db.incentiveStudent.createMany).toHaveBeenCalledTimes(1); expect(calculate).toHaveBeenCalledTimes(2);
  });
  it("새 차수로 재확인하면 교체하되 이전 차수의 지연 요청은 거절한다", async () => {
    const { db, state } = fakeDb(), p = payload(), calculate = vi.fn(async () => ({})) as any;
    await importStudentCardIncentive(p, { db, calculate });
    const next = payload({ revision: 2 }); await importStudentCardIncentive(next, { db, calculate });
    expect(state.receipt.revision).toBe(2); expect(state.roster).toHaveLength(2);
    await expect(importStudentCardIncentive(p, { db, calculate })).rejects.toMatchObject({ status: 409 });
  });
  it("저장 중 오류가 나면 확인 근거·명단을 함께 롤백하고 산정하지 않는다", async () => {
    const { db, state } = fakeDb(), calculate = vi.fn(); state.roster = [{ name: "원래 명단" }];
    db.studentCardIncentiveReview.upsert.mockRejectedValueOnce(new Error("가상 저장 오류"));
    await expect(importStudentCardIncentive(payload(), { db, calculate: calculate as any })).rejects.toThrow("가상 저장 오류");
    expect(state.roster).toEqual([{ name: "원래 명단" }]); expect(calculate).not.toHaveBeenCalled();
  });
});

describe("15일자 인원·구간표 계약과 수업횟수 명단 연동", () => {
  const tiers = [{ from: 40, amount: 300000 }, { from: 45, amount: 500000 }];

  it("매월 15일 현재 인원으로 산정하는 계약은 명단 연동 대상이 아니다 — 15일 인원을 회차 비례 인원이 덮지 않게", () => {
    const r = headcountEligibility(employee({ contracts: [contract({ incCountMethod: "SNAPSHOT15" })] }), 2026, 11);
    expect(r.eligible).toBe(false);
    expect(r.reason).toContain("매월 15일 현재 인원 기준 계약");
    const withTiers = headcountEligibility(
      employee({ contracts: [contract({ incCountMethod: "SNAPSHOT15", incTiers: tiers, incThreshold: null, incPerStudent: null })] }),
      2026,
      11
    );
    expect(withTiers.eligible).toBe(false);
  });

  it("구간표 계약(회차 비례)은 기준 인원·1인당 금액이 없어도 명단 연동이 된다", () => {
    const e = employee({ contracts: [contract({ incTiers: tiers, incThreshold: null, incPerStudent: null })] });
    expect(headcountEligibility(e, 2026, 11).eligible).toBe(true);
    expect(incentiveEligibility(e, 2026, 11).kind).toBe("HEADCOUNT");
  });

  it("구간표도 기준 인원도 없는 계약은 예전처럼 막는다", () => {
    const e = employee({ contracts: [contract({ incThreshold: null, incPerStudent: null })] });
    expect(headcountEligibility(e, 2026, 11).eligible).toBe(false);
    const broken = employee({ contracts: [contract({ incTiers: [{ from: 40, amount: "" }], incThreshold: null, incPerStudent: null })] });
    expect(headcountEligibility(broken, 2026, 11).eligible).toBe(false);
  });
});
