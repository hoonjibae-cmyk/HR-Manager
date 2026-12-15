import { describe, it, expect } from "vitest";
import {
  HEADCOUNT_PATH,
  headcountChip,
  headcountHashSource,
  headcountKey,
  headcountKeyOf,
  headcountMissingText,
  headcountResponseProblem,
  headcountResponseSchema,
  headcountSubject,
  normalizeIncCount,
  snapshotAsOf,
  snapshotReady,
  snapshotScopeOf,
  usesSnapshot15,
  type HeadcountResponse,
} from "./student-headcount";

const response = (over: Partial<HeadcountResponse> = {}): HeadcountResponse => ({
  ok: true,
  version: 1,
  month: "2026-12",
  asOf: "2026-12-15",
  final: true,
  generatedAt: "2026-12-16T00:10:00.000Z",
  basis: { academy: "15일 현원", teacher: "15일 담당 재원생" },
  academy: { count: 652 },
  teachers: [
    {
      teacher: "가상강사",
      found: true,
      count: 2,
      students: [
        { studentId: 1, name: "가상학생1", className: "M4 화목 S", school: "가상중 2학년" },
        { studentId: 2, name: "가상학생2", className: "M4 화목 S", school: "" },
      ],
    },
  ],
  hash: "a".repeat(64),
  ...over,
});
const request = { month: "2026-12", teachers: ["가상강사"], academy: true };

describe("15일자 인원 — 언제 받을 수 있나", () => {
  it("기준일은 그 달 15일이다", () => {
    expect(snapshotAsOf(2026, 12)).toBe("2026-12-15");
    expect(snapshotAsOf(2027, 1)).toBe("2027-01-15");
  });

  it("15일이 지나야 받는다 — 당일의 숫자는 아직 움직인다", () => {
    expect(snapshotReady(2026, 12, "2026-12-14")).toBe(false);
    expect(snapshotReady(2026, 12, "2026-12-15")).toBe(false);
    expect(snapshotReady(2026, 12, "2026-12-16")).toBe(true);
    expect(snapshotReady(2026, 12, "2027-01-05")).toBe(true);
    expect(snapshotReady(2027, 1, "2027-01-05")).toBe(false);
  });

  it("받지 못한 까닭을 갈라 적는다", () => {
    expect(headcountMissingText(2026, 12, "2026-12-15")).toContain("12월 16일부터");
    expect(headcountMissingText(2026, 12, "2026-12-20")).toContain("미수신");
  });
});

describe("15일자 인원으로 산정하는 계약", () => {
  it("월급+인센티브이고 방식이 '매월 15일' 인 계약만이다", () => {
    expect(usesSnapshot15({ payScheme: "INCENTIVE", incCountMethod: "SNAPSHOT15" })).toBe(true);
    expect(usesSnapshot15({ payScheme: "INCENTIVE", incCountMethod: null })).toBe(false);
    expect(usesSnapshot15({ payScheme: "INCENTIVE", incCountMethod: "WEIGHTED" })).toBe(false);
    expect(usesSnapshot15({ payScheme: "MONTHLY", incCountMethod: "SNAPSHOT15" })).toBe(false);
    expect(usesSnapshot15({ payScheme: "RATIO", incCountMethod: "SNAPSHOT15" })).toBe(false);
  });

  it("대상은 학원 전체 아니면 담당 원생이다", () => {
    expect(snapshotScopeOf({ incScope: "ACADEMY" })).toBe("ACADEMY");
    expect(snapshotScopeOf({ incScope: null })).toBe("OWN");
    expect(snapshotScopeOf({ incScope: "OWN" })).toBe("OWN");
  });

  it("학원 전체는 한 줄, 담당 원생은 직원마다 한 줄로 저장한다", () => {
    expect(headcountKey("ACADEMY", 7)).toBe("ACADEMY");
    expect(headcountKey("OWN", 7)).toBe("T:7");
    expect(headcountKeyOf({ id: 9, incScope: "ACADEMY" })).toBe("ACADEMY");
    expect(headcountKeyOf({ id: 9, incScope: null })).toBe("T:9");
  });
});

describe("계약 저장값 정리 — 산정 대상·방식", () => {
  it("월급+인센티브가 아니면 둘 다 비운다", () => {
    expect(normalizeIncCount({ incentive: false, incScope: "ACADEMY", incCountMethod: "SNAPSHOT15" })).toEqual({
      incScope: null,
      incCountMethod: null,
    });
  });

  it("학원 전체는 방식을 안 고르면 '매월 15일' 이다(예전부터의 기본값)", () => {
    expect(normalizeIncCount({ incentive: true, incScope: "ACADEMY" })).toEqual({
      incScope: "ACADEMY",
      incCountMethod: "SNAPSHOT15",
    });
    expect(normalizeIncCount({ incentive: true, incScope: "ACADEMY", incCountMethod: "WEIGHTED" })).toEqual({
      incScope: "ACADEMY",
      incCountMethod: "WEIGHTED",
    });
  });

  it("담당 원생은 '매월 15일' 을 고른 때만 남긴다 — 그 밖에는 예전처럼 비운다", () => {
    expect(normalizeIncCount({ incentive: true, incScope: null, incCountMethod: "SNAPSHOT15" })).toEqual({
      incScope: null,
      incCountMethod: "SNAPSHOT15",
    });
    expect(normalizeIncCount({ incentive: true, incScope: "OWN", incCountMethod: "WEIGHTED" })).toEqual({
      incScope: null,
      incCountMethod: null,
    });
    expect(normalizeIncCount({ incentive: true })).toEqual({ incScope: null, incCountMethod: null });
    expect(normalizeIncCount({ incentive: true, incCountMethod: "아무값" })).toEqual({ incScope: null, incCountMethod: null });
  });
});

describe("학생카드 응답 — 물은 것에 대한 답인가", () => {
  it("모양이 맞는 응답을 읽는다", () => {
    expect(headcountResponseSchema.safeParse(response()).success).toBe(true);
    expect(headcountResponseProblem(request, response(), "2026-12-15")).toBeNull();
  });

  it("모양이 다르면 읽지 않는다", () => {
    expect(headcountResponseSchema.safeParse({ ...response(), ok: false }).success).toBe(false);
    expect(headcountResponseSchema.safeParse({ ...response(), version: 2 }).success).toBe(false);
    expect(headcountResponseSchema.safeParse({ ...response(), hash: "zz" }).success).toBe(false);
    expect(headcountResponseSchema.safeParse({ ...response(), academy: { count: -1 } }).success).toBe(false);
    expect(headcountResponseSchema.safeParse({ ...response(), academy: { count: 1.5 } }).success).toBe(false);
  });

  it("다른 달·다른 기준일의 답을 받지 않는다", () => {
    expect(headcountResponseProblem(request, response({ month: "2026-11" }), "2026-12-15")).toMatch(/다른 달/);
    expect(headcountResponseProblem(request, response({ asOf: "2026-12-14" }), "2026-12-15")).toMatch(/다른 달/);
  });

  it("15일이 지나지 않은 답을 받지 않는다", () => {
    expect(headcountResponseProblem(request, response({ final: false }), "2026-12-15")).toMatch(/15일이 지나지/);
  });

  it("물은 학원 전체 인원이 빠진 답을 받지 않는다", () => {
    expect(headcountResponseProblem(request, response({ academy: null }), "2026-12-15")).toMatch(/학원 전체/);
    expect(headcountResponseProblem({ ...request, academy: false }, response({ academy: null }), "2026-12-15")).toBeNull();
  });

  it("선생님 목록이 요청과 다르면 받지 않는다", () => {
    expect(headcountResponseProblem({ ...request, teachers: ["가상강사", "가상부장"] }, response(), "2026-12-15")).toMatch(
      /목록/
    );
    expect(headcountResponseProblem({ ...request, teachers: [] }, response(), "2026-12-15")).toMatch(/목록/);
  });

  it("인원과 명단 수가 다르거나 같은 학생이 두 번 있으면 받지 않는다", () => {
    const t = response().teachers[0];
    expect(headcountResponseProblem(request, response({ teachers: [{ ...t, count: 3 }] }), "2026-12-15")).toMatch(
      /명단 수가 다릅니다/
    );
    expect(
      headcountResponseProblem(request, response({ teachers: [{ ...t, students: [t.students[0], t.students[0]] }] }), "2026-12-15")
    ).toMatch(/두 번/);
  });

  it("해시에는 달·기준일·인원·명단만 들어간다(만든 시각은 넣지 않는다)", () => {
    const src = headcountHashSource(response());
    expect(Object.keys(src).sort()).toEqual(["academy", "asOf", "month", "teachers"]);
  });

  it("창구 경로는 학생카드와 맞춘 상수다", () => {
    expect(HEADCOUNT_PATH).toBe("/api/integrations/hr-incentive/headcount");
  });
});

describe("문구", () => {
  it("무엇의 인원인지 적는다", () => {
    expect(headcountSubject("OWN", "2026-12-15")).toBe("12월 15일 현재 담당 재원생");
    expect(headcountSubject("ACADEMY", "2027-01-15")).toBe("1월 15일 현재 학원 전체 재원생");
    expect(headcountChip(652)).toBe("15일 652명");
  });
});
