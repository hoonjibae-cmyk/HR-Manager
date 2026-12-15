import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHmac } from "node:crypto";

// DB·계약 조회·작업 이력을 가짜로 바꾼다 — 받아 오기의 판단(언제 부르고 무엇을 저장하나)만 본다
const store = vi.hoisted(() => ({
  employees: [] as any[],
  rows: [] as any[],
  payroll: [] as any[],
  logs: [] as any[],
  ran: [] as any[],
}));
vi.mock("./db", () => ({
  prisma: {
    employee: { findMany: async () => store.employees },
    studentHeadcount: {
      findMany: async ({ where }: any) => store.rows.filter((r) => r.year === where.year && r.month === where.month),
      upsert: async ({ where, update, create }: any) => {
        const k = where.year_month_key;
        const i = store.rows.findIndex((r) => r.year === k.year && r.month === k.month && r.key === k.key);
        if (i >= 0) store.rows[i] = { ...store.rows[i], ...update };
        else store.rows.push({ ...create });
      },
    },
    payrollRecord: {
      findMany: async ({ where }: any) =>
        store.payroll.filter((r) => where.employeeId.in.includes(r.employeeId) && r.status !== where.status.not),
    },
  },
}));
vi.mock("./contracts", () => ({ employeesWithMonthTerms: async (emps: any[]) => emps }));
vi.mock("./activity", () => ({ logActivity: async (x: any) => void store.logs.push(x) }));
vi.mock("./payroll-service", () => ({ runPayrollMonth: async (...a: any[]) => void store.ran.push(a) }));

import { incentiveSourceHash } from "./student-card-incentive";
import { HEADCOUNT_PATH, headcountHashSource } from "./student-headcount";
import {
  fetchStudentCardHeadcount,
  headcountSignature,
  recalcAfterHeadcount,
  runHeadcountSync,
  syncStudentHeadcounts,
} from "./student-headcount-service";

const KEY = "local-test-secret-local-test-secret";
const teacher = (id: number, name: string, over: any = {}) => ({
  id, name, payScheme: "INCENTIVE", incCountMethod: "SNAPSHOT15", incScope: null, ...over,
});

/** 학생카드 흉내 — 요청 본문을 보고 물은 만큼만 답한다 */
function card(counts: Record<string, number>, academy = 652, tweak: (r: any) => any = (r) => r) {
  const calls: any[] = [];
  const fetcher: any = async (url: URL, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), headers: init.headers, body, raw: init.body });
    const core = {
      month: body.month,
      asOf: `${body.month}-15`,
      academy: body.academy ? { count: academy } : null,
      teachers: body.teachers.map((t: string) => ({
        teacher: t,
        found: t in counts,
        count: counts[t] ?? 0,
        students: Array.from({ length: counts[t] ?? 0 }, (_, i) => ({ studentId: i + 1, name: `가상학생${i + 1}`, className: "가상반", school: "" })),
      })),
    };
    const res = tweak({
      ok: true, version: 1, final: true, generatedAt: "2026-12-16T00:10:00.000Z",
      basis: { academy: "가상 학원 기준", teacher: "가상 담임 기준" },
      ...core, hash: incentiveSourceHash(headcountHashSource(core as any)),
    });
    return new Response(JSON.stringify(res), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetcher, calls };
}

beforeEach(() => {
  store.employees = [];
  store.rows = [];
  store.payroll = [];
  store.logs = [];
  store.ran = [];
  vi.stubEnv("STUDENT_CARD_DIRECTORY_API_KEY", KEY);
  vi.stubEnv("STUDENT_CARD_URL", "https://card.example.test");
});
afterEach(() => vi.unstubAllEnvs());

describe("학생카드에 묻기 — 서명과 응답 검사", () => {
  const req = { month: "2026-12", teachers: ["가상강사"], academy: true };

  it("본문을 서명해 보낸다(매출 연동과 같은 방식)", async () => {
    const { fetcher, calls } = card({ 가상강사: 3 });
    const res = await fetchStudentCardHeadcount(req, "2026-12-15", fetcher);
    expect(res.teachers[0].count).toBe(3);
    const c = calls[0];
    expect(c.url).toBe(`https://card.example.test${HEADCOUNT_PATH}`);
    expect(c.headers["x-hr-timestamp"]).toMatch(/^\d{13}$/);
    expect(c.headers["x-hr-signature"]).toBe(
      createHmac("sha256", KEY).update(`POST\n${HEADCOUNT_PATH}\n${c.headers["x-hr-timestamp"]}\n${c.raw}`).digest("hex")
    );
    expect(headcountSignature(KEY, "1", "{}")).toMatch(/^[a-f0-9]{64}$/);
  });

  it("연동 키가 없으면 부르지 않는다", async () => {
    vi.stubEnv("STUDENT_CARD_DIRECTORY_API_KEY", "");
    vi.stubEnv("DIRECTORY_API_KEY", "");
    const { fetcher, calls } = card({});
    await expect(fetchStudentCardHeadcount(req, "2026-12-15", fetcher)).rejects.toThrow(/연동 키/);
    expect(calls).toHaveLength(0);
  });

  it("https 가 아닌 주소로는 보내지 않는다", async () => {
    vi.stubEnv("STUDENT_CARD_URL", "http://card.example.test");
    const { fetcher, calls } = card({});
    await expect(fetchStudentCardHeadcount(req, "2026-12-15", fetcher)).rejects.toThrow(/연결 주소/);
    expect(calls).toHaveLength(0);
  });

  it("해시가 안 맞는 답은 받지 않는다", async () => {
    const { fetcher } = card({ 가상강사: 3 }, 652, (r) => ({ ...r, academy: { count: 700 } }));
    await expect(fetchStudentCardHeadcount(req, "2026-12-15", fetcher)).rejects.toThrow(/해시/);
  });

  it("모양이 다른 답·다른 달의 답은 받지 않는다", async () => {
    await expect(
      fetchStudentCardHeadcount(req, "2026-12-15", card({}, 1, (r) => ({ ...r, version: 2 })).fetcher)
    ).rejects.toThrow(/올바르지 않은/);
    await expect(fetchStudentCardHeadcount(req, "2026-11-15", card({ 가상강사: 1 }).fetcher)).rejects.toThrow(/다른 달/);
  });

  it("창구가 없으면(404) 무엇을 해야 하는지 답한다", async () => {
    const fetcher: any = async () => new Response("{}", { status: 404 });
    await expect(fetchStudentCardHeadcount(req, "2026-12-15", fetcher)).rejects.toThrow(/최신 버전으로 배포/);
    const denied: any = async () => new Response("{}", { status: 401 });
    await expect(fetchStudentCardHeadcount(req, "2026-12-15", denied)).rejects.toThrow(/연동 키를 확인/);
  });

  it("연결하지 못하면 던지되 까닭을 적는다", async () => {
    const fetcher: any = async () => {
      throw new Error("ECONNREFUSED");
    };
    await expect(fetchStudentCardHeadcount(req, "2026-12-15", fetcher)).rejects.toThrow(/연결하지 못했습니다/);
  });
});

describe("받아 저장하기", () => {
  const opts = (fetcher: any, over: any = {}) => ({ fetcher, today: "2026-12-16", ...over });

  it("대상 계약이 없으면 부르지 않는다", async () => {
    store.employees = [teacher(1, "가상강사", { incCountMethod: null }), { id: 2, name: "가상월급", payScheme: "MONTHLY" }];
    const { fetcher, calls } = card({});
    const r = await syncStudentHeadcounts(2026, 12, opts(fetcher));
    expect(r.status).toBe("NO_TARGETS");
    expect(calls).toHaveLength(0);
  });

  it("15일이 지나기 전에는 부르지 않는다", async () => {
    store.employees = [teacher(1, "가상강사")];
    const { fetcher, calls } = card({ 가상강사: 43 });
    const r = await syncStudentHeadcounts(2026, 12, opts(fetcher, { today: "2026-12-15" }));
    expect(r.status).toBe("NOT_READY");
    expect(r.message).toContain("12월 16일부터");
    expect(calls).toHaveLength(0);
    expect(store.rows).toHaveLength(0);
  });

  it("담당 원생과 학원 전체를 한 번에 묻고 저장한다", async () => {
    store.employees = [teacher(1, "가상강사"), teacher(2, "가상부장", { incScope: "ACADEMY" })];
    const { fetcher, calls } = card({ 가상강사: 43 }, 652);
    const r = await syncStudentHeadcounts(2026, 12, opts(fetcher));
    expect(r.status).toBe("SYNCED");
    expect(calls[0].body).toEqual({ month: "2026-12", teachers: ["가상강사"], academy: true });
    const own = store.rows.find((x) => x.key === "T:1");
    const academy = store.rows.find((x) => x.key === "ACADEMY");
    expect(own).toMatchObject({ year: 2026, month: 12, employeeId: 1, teacher: "가상강사", asOf: "2026-12-15", count: 43, found: true, basis: "가상 담임 기준" });
    expect(own.students).toHaveLength(43);
    expect(academy).toMatchObject({ employeeId: null, teacher: "", count: 652, basis: "가상 학원 기준" });
    expect(academy.students).toBeUndefined();
    expect(r.changedEmployeeIds.sort()).toEqual([1, 2]);
    expect(store.logs[0]).toMatchObject({ action: "HEADCOUNT_SYNC" });
    expect(store.logs[0].summary).toContain("가상강사 43명");
    expect(store.logs[0].summary).toContain("학원 전체 652명");
  });

  it("학원 전체는 대상 직원이 여럿이어도 한 줄이고, 모두 다시 산정 대상이다", async () => {
    store.employees = [teacher(2, "가상부장", { incScope: "ACADEMY" }), teacher(3, "가상부원장", { incScope: "ACADEMY" })];
    const r = await syncStudentHeadcounts(2026, 12, opts(card({}, 600).fetcher));
    expect(store.rows.filter((x) => x.key === "ACADEMY")).toHaveLength(1);
    expect(r.saved).toHaveLength(1);
    expect(r.changedEmployeeIds.sort()).toEqual([2, 3]);
  });

  it("받아 둔 값은 다시 부르지 않는다 — 없는 것만 채운다", async () => {
    store.employees = [teacher(1, "가상강사"), teacher(4, "가상강사둘")];
    store.rows = [{ year: 2026, month: 12, key: "T:1", count: 43 }];
    const { fetcher, calls } = card({ 가상강사: 99, 가상강사둘: 20 });
    const r = await syncStudentHeadcounts(2026, 12, opts(fetcher));
    expect(calls[0].body.teachers).toEqual(["가상강사둘"]);
    expect(store.rows.find((x) => x.key === "T:1").count).toBe(43);
    expect(store.rows.find((x) => x.key === "T:4").count).toBe(20);
    expect(r.changedEmployeeIds).toEqual([4]);

    const again = await syncStudentHeadcounts(2026, 12, opts(fetcher));
    expect(again.status).toBe("UP_TO_DATE");
    expect(calls).toHaveLength(1);
  });

  it("사람이 다시 받으면(force) 받아 둔 값도 새로 받고, 바뀐 사람만 다시 산정 대상이다", async () => {
    store.employees = [teacher(1, "가상강사"), teacher(4, "가상강사둘")];
    store.rows = [
      { year: 2026, month: 12, key: "T:1", count: 43 },
      { year: 2026, month: 12, key: "T:4", count: 20 },
    ];
    const r = await syncStudentHeadcounts(2026, 12, opts(card({ 가상강사: 44, 가상강사둘: 20 }).fetcher, { force: true, actorName: "가상관리자" }));
    expect(r.status).toBe("SYNCED");
    expect(store.rows.find((x) => x.key === "T:1")).toMatchObject({ count: 44, fetchedBy: "가상관리자" });
    expect(r.changedEmployeeIds).toEqual([1]);
    expect(r.saved.find((s) => s.key === "T:1")).toMatchObject({ before: 43, count: 44 });
    expect(r.message).toContain("가상강사 44명 (이전 43명)");
  });

  it("학생카드에 그 이름의 담임이 없으면 0명으로 저장하되 표시를 남긴다", async () => {
    store.employees = [teacher(1, "가상강사")];
    const r = await syncStudentHeadcounts(2026, 12, opts(card({}).fetcher));
    expect(store.rows[0]).toMatchObject({ count: 0, found: false });
    expect(r.message).toContain("학생카드에 그 이름의 담임 없음");
  });

  it("학생카드를 못 불러도 던지지 않고 까닭을 돌려준다 — 저장된 값은 그대로다", async () => {
    store.employees = [teacher(1, "가상강사")];
    const fetcher: any = async () => new Response("{}", { status: 404 });
    const r = await syncStudentHeadcounts(2026, 12, opts(fetcher));
    expect(r.status).toBe("FAILED");
    expect(r.message).toContain("최신 버전으로 배포");
    expect(store.rows).toHaveLength(0);
    expect(store.logs).toHaveLength(0);
  });
});

describe("받은 뒤 급여 다시 산정", () => {
  it("이미 산정해 둔(발송 전) 기록이 있는 사람만 다시 산정한다", async () => {
    store.payroll = [
      { employeeId: 1, status: "DRAFT" },
      { employeeId: 2, status: "SENT" },
    ];
    expect(await recalcAfterHeadcount(2026, 12, [1, 2, 3])).toBe(1);
    expect(store.ran).toEqual([[2026, 12, {}, [1]]]);
  });

  it("기록이 없으면 아무것도 하지 않는다", async () => {
    expect(await recalcAfterHeadcount(2026, 12, [1])).toBe(0);
    expect(await recalcAfterHeadcount(2026, 12, [])).toBe(0);
    expect(store.ran).toHaveLength(0);
  });
});

describe("크론 — 6시간에 한 번만 묻는다", () => {
  it("KST 0·6·12·18시가 아니면 학생카드를 부르지 않는다", async () => {
    store.employees = [teacher(1, "가상강사")];
    const { fetcher, calls } = card({ 가상강사: 43 });
    vi.stubGlobal("fetch", fetcher);
    // 04:00Z = 13시 KST, 20:30Z = 05시 30분 KST
    expect(await runHeadcountSync(new Date("2027-01-05T04:00:00Z"))).toEqual([]);
    expect(await runHeadcountSync(new Date("2027-01-05T20:30:00Z"))).toEqual([]);
    expect(calls).toHaveLength(0);
    // 15:00Z = 16일 0시 KST — 15일이 지난 첫 시각에 받는다
    const out = await runHeadcountSync(new Date("2026-12-15T15:00:00Z"));
    vi.unstubAllGlobals();
    expect(calls.map((c) => c.body.month)).toEqual(["2026-11", "2026-12"]);
    expect(out.map((o) => o.status)).toEqual(["SYNCED", "SYNCED"]);
  });
});

describe("크론 — 지난달과 이번 달을 챙긴다", () => {
  it("15일이 지난 달만 받는다(1월 5일이면 12월분만)", async () => {
    store.employees = [teacher(1, "가상강사")];
    const { fetcher, calls } = card({ 가상강사: 43 });
    vi.stubGlobal("fetch", fetcher);
    const out = await runHeadcountSync(new Date("2027-01-05T03:00:00Z"));
    vi.unstubAllGlobals();
    expect(calls.map((c) => c.body.month)).toEqual(["2026-12"]);
    expect(out).toEqual([expect.objectContaining({ year: 2026, month: 12, status: "SYNCED" })]);
  });
});
