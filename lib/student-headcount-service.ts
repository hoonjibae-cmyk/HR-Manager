/**
 * 매월 15일자 학생 수 — 학생카드에서 받아 저장하고 급여에 반영한다 (DB·네트워크 어댑터).
 * 판정·약속은 lib/student-headcount.ts(순수), 구간표 계산은 lib/incentive-tiers.ts.
 *
 * 받는 길은 셋이고 모두 `syncStudentHeadcounts` 하나를 탄다.
 *   ① 크론(매시) — 15일이 지난 달에 아직 못 받은 대상이 있을 때만 학생카드를 부른다
 *   ② 급여 일괄 산정 직전 — 저장된 값이 없으면 그 자리에서 받는다(못 받아도 산정은 한다)
 *   ③ 급여 화면의 「학생카드 15일자 인원」 — 사람이 눌러 다시 받는다(force)
 *
 * **받아 둔 값은 저절로 바뀌지 않는다**(①·②는 없는 것만 채운다). 학생카드의 배정·퇴원 이력이 뒤늦게
 * 고쳐지면 같은 15일의 인원도 달라질 수 있는데, 그때마다 조용히 따라가면 이미 산정한 급여의 근거가
 * 사라진다. 다시 받는 것은 사람이 누를 때뿐이고, 바뀐 숫자는 작업 이력에 앞뒤를 함께 남긴다.
 */
import { createHmac } from "node:crypto";
import { prisma } from "./db";
import { directoryApiKey } from "./directory-api-auth";
import { employeesWithMonthTerms } from "./contracts";
import { incentiveSourceHash } from "./student-card-incentive";
import { kstTodayYmd } from "./format";
import { logActivity } from "./activity";
import {
  HEADCOUNT_PATH,
  headcountHashSource,
  headcountKeyOf,
  headcountResponseProblem,
  headcountResponseSchema,
  monthKey,
  snapshotAsOf,
  snapshotReady,
  snapshotScopeOf,
  usesSnapshot15,
  type HeadcountRequest,
  type HeadcountResponse,
  type HeadcountScope,
} from "./student-headcount";

export class HeadcountError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** 요청 서명 — 학생카드가 같은 식으로 다시 계산해 대조한다(매출 연동과 같은 방식·같은 열쇠) */
export const headcountSignature = (key: string, timestamp: string, body: string) =>
  createHmac("sha256", key).update(`POST\n${HEADCOUNT_PATH}\n${timestamp}\n${body}`).digest("hex");

/** 학생카드에 15일자 인원을 묻는다. 물은 것과 다른 답·깨진 답은 받지 않는다. */
export async function fetchStudentCardHeadcount(
  req: HeadcountRequest,
  asOf: string,
  fetcher: typeof fetch = fetch,
  timeoutMs = 45_000
): Promise<HeadcountResponse> {
  const base = process.env.STUDENT_CARD_URL || "https://card.yussam.com";
  let url: URL;
  try {
    url = new URL(HEADCOUNT_PATH, base);
  } catch {
    throw new HeadcountError(503, "학생카드 연결 주소를 확인해 주세요.");
  }
  if (
    url.protocol !== "https:" &&
    !(process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname))
  )
    throw new HeadcountError(503, "학생카드 연결 주소를 확인해 주세요.");
  const key = directoryApiKey("student-card");
  if (!key) throw new HeadcountError(503, "학생카드 연동 키가 설정되지 않았습니다.");
  const body = JSON.stringify({ month: req.month, teachers: req.teachers, academy: req.academy });
  const timestamp = String(Date.now());
  let res: Response;
  try {
    res = await fetcher(url, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-hr-timestamp": timestamp,
        "x-hr-signature": headcountSignature(key, timestamp, body),
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new HeadcountError(502, "학생카드에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // 404 는 대개 학생카드가 아직 이 창구를 배포하지 않은 것이다 — 무엇을 해야 하는지 적는다
    if (res.status === 404)
      throw new HeadcountError(502, "학생카드에 15일자 인원 창구가 없습니다. 학생카드를 최신 버전으로 배포해 주세요.");
    if (res.status === 401) throw new HeadcountError(502, "학생카드가 연동 인증을 거절했습니다. 두 프로그램의 연동 키를 확인해 주세요.");
    throw new HeadcountError(
      res.status >= 400 && res.status < 500 ? res.status : 502,
      String(data?.error || "학생카드에서 15일자 인원을 받지 못했습니다.").slice(0, 300)
    );
  }
  const parsed = headcountResponseSchema.safeParse(data);
  if (!parsed.success) throw new HeadcountError(502, "학생카드가 올바르지 않은 인원 자료를 돌려주었습니다.");
  // 해시는 **받은 그대로의 본문**으로 대조한다 — 검사를 거친 값으로 하면 학생카드가 줄에 칸을 하나 더해도
  // (검사가 모르는 칸을 버려) 해시가 어긋나 멀쩡한 응답을 통째로 거절하게 된다.
  if (incentiveSourceHash(headcountHashSource(data as any)) !== parsed.data.hash)
    throw new HeadcountError(502, "학생카드 인원 자료의 해시가 일치하지 않습니다.");
  const problem = headcountResponseProblem(req, parsed.data, asOf);
  if (problem) throw new HeadcountError(502, problem);
  return parsed.data;
}

export interface HeadcountTarget {
  employeeId: number;
  name: string;
  scope: HeadcountScope;
  key: string;
}

/** 그 달 15일자 인원이 필요한 직원 — **그 달 계약**으로 판정한다(카드가 아니라). 재직 기간이 그 달에 걸친 사람만 */
export async function headcountTargets(year: number, month: number): Promise<HeadcountTarget[]> {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  const emps = await prisma.employee.findMany({
    where: { hireDate: { lte: end }, OR: [{ resignDate: null }, { resignDate: { gte: start } }] },
    orderBy: { empNo: "asc" },
  });
  const withTerms = await employeesWithMonthTerms(emps, year, month);
  return withTerms
    .filter((e: any) => usesSnapshot15(e))
    .map((e: any) => ({ employeeId: e.id, name: e.name, scope: snapshotScopeOf(e), key: headcountKeyOf(e) }));
}

/** 크론이 학생카드를 부르는 간격(시간) — KST 0시부터 센다 */
export const HEADCOUNT_CRON_EVERY_HOURS = 6;

export type HeadcountSyncStatus = "NO_TARGETS" | "NOT_READY" | "UP_TO_DATE" | "SYNCED" | "FAILED";

export interface HeadcountSaved {
  key: string;
  scope: HeadcountScope;
  /** 담당 원생이면 선생님 이름, 학원 전체면 빈 값 */
  teacher: string;
  count: number;
  /** 이전에 받아 둔 값(없었으면 null) */
  before: number | null;
  found: boolean;
}

export interface HeadcountSyncResult {
  status: HeadcountSyncStatus;
  year: number;
  month: number;
  asOf: string;
  message: string;
  targets: HeadcountTarget[];
  saved: HeadcountSaved[];
  /** 숫자가 새로 생겼거나 바뀌어 급여를 다시 산정해야 하는 직원 */
  changedEmployeeIds: number[];
}

export interface HeadcountSyncOptions {
  /** 이미 받은 값도 다시 받는다(사람이 누른 때만) */
  force?: boolean;
  actor?: "ADMIN" | "CRON";
  actorName?: string | null;
  today?: string;
  fetcher?: typeof fetch;
  /** 학생카드를 기다리는 한도(ms) — 급여 산정 직전에는 짧게 준다(그 때문에 산정이 오래 멈추면 안 된다) */
  timeoutMs?: number;
}

/**
 * 15일자 인원을 받아 저장한다. **학생카드를 못 불러도 던지지 않는다** — 결과의 status 로 답한다
 * (크론과 급여 산정이 이 때문에 멈추면 안 된다). 부르는 쪽이 message 를 그대로 보여 준다.
 */
export async function syncStudentHeadcounts(
  year: number,
  month: number,
  opts: HeadcountSyncOptions = {}
): Promise<HeadcountSyncResult> {
  const asOf = snapshotAsOf(year, month);
  const base = { year, month, asOf, saved: [] as HeadcountSaved[], changedEmployeeIds: [] as number[] };
  const targets = await headcountTargets(year, month);
  if (!targets.length)
    return { ...base, status: "NO_TARGETS", targets, message: `${month}월에 15일자 인원으로 산정하는 인센티브 계약이 없습니다.` };
  if (!snapshotReady(year, month, opts.today ?? kstTodayYmd()))
    return {
      ...base,
      status: "NOT_READY",
      targets,
      message: `${month}월 15일이 지난 뒤(${month}월 16일부터) 받아 올 수 있습니다.`,
    };
  const stored = new Map(
    (await prisma.studentHeadcount.findMany({ where: { year, month } })).map((r) => [r.key, r])
  );
  const ask = opts.force ? targets : targets.filter((t) => !stored.has(t.key));
  if (!ask.length)
    return { ...base, status: "UP_TO_DATE", targets, message: "15일자 인원을 이미 받아 두었습니다." };

  const req: HeadcountRequest = {
    month: monthKey(year, month),
    teachers: [...new Set(ask.filter((t) => t.scope === "OWN").map((t) => t.name))].sort(),
    academy: ask.some((t) => t.scope === "ACADEMY"),
  };
  let res: HeadcountResponse;
  try {
    res = await fetchStudentCardHeadcount(req, asOf, opts.fetcher, opts.timeoutMs);
  } catch (e: any) {
    const message = e instanceof HeadcountError ? e.message : "학생카드에서 15일자 인원을 받지 못했습니다.";
    if (!(e instanceof HeadcountError)) console.error("[headcount] 받기 실패:", e?.message ?? e);
    return { ...base, status: "FAILED", targets, message };
  }

  const saved: HeadcountSaved[] = [];
  const changed = new Set<number>();
  const seen = new Set<string>();
  for (const t of ask) {
    const row = t.scope === "ACADEMY" ? null : res.teachers.find((x) => x.teacher === t.name)!;
    const count = t.scope === "ACADEMY" ? res.academy!.count : row!.count;
    const found = t.scope === "ACADEMY" ? true : row!.found;
    const before = stored.get(t.key)?.count ?? null;
    if (before === null || before !== count) changed.add(t.employeeId);
    // 학원 전체는 대상 직원이 여럿이어도 한 줄이다
    if (seen.has(t.key)) continue;
    seen.add(t.key);
    const data = {
      employeeId: t.scope === "ACADEMY" ? null : t.employeeId,
      teacher: t.scope === "ACADEMY" ? "" : t.name,
      asOf,
      count,
      found,
      basis: t.scope === "ACADEMY" ? res.basis.academy : res.basis.teacher,
      sourceHash: res.hash,
      students: t.scope === "ACADEMY" ? undefined : (row!.students as any),
      generatedAt: res.generatedAt,
      fetchedAt: new Date(),
      fetchedBy: opts.actor === "CRON" ? "자동" : opts.actorName || "관리자",
    };
    await prisma.studentHeadcount.upsert({
      where: { year_month_key: { year, month, key: t.key } },
      update: data,
      create: { year, month, key: t.key, ...data },
    });
    saved.push({ key: t.key, scope: t.scope, teacher: data.teacher, count, before, found });
  }

  const line = (s: HeadcountSaved) =>
    `${s.scope === "ACADEMY" ? "학원 전체" : s.teacher} ${s.count}명${
      s.before !== null && s.before !== s.count ? ` (이전 ${s.before}명)` : ""
    }${s.found ? "" : " · 학생카드에 그 이름의 담임 없음"}`;
  await logActivity({
    action: "HEADCOUNT_SYNC",
    actor: opts.actor ?? "ADMIN",
    actorName: opts.actorName ?? null,
    target: `${monthKey(year, month)} 15일자 인원`,
    summary: `학생카드 ${month}월 15일자 인원 수신 — ${saved.map(line).join(", ")}`,
    meta: { year, month, asOf, force: !!opts.force, hash: res.hash, saved },
  });
  return {
    ...base,
    status: "SYNCED",
    targets,
    saved,
    changedEmployeeIds: [...changed],
    message: `${month}월 15일자 인원을 받았습니다 — ${saved.map(line).join(", ")}`,
  };
}

/**
 * 크론이 부른다 — 15일이 지난 이번 달과, 아직 못 받은 지난달(급여는 다음 달 초에 산정한다)을 챙긴다.
 * 없는 것만 채우므로 다 받은 뒤에는 학생카드를 부르지 않는다. 받아 온 뒤 이미 산정해 둔 급여가 있으면
 * 다시 산정한다(발송된 달은 runPayrollMonth 가 건드리지 않는다).
 */
export async function runHeadcountSync(now: Date = new Date()) {
  // 크론은 매시 돌지만 **6시간에 한 번(KST 0·6·12·18시)** 만 묻는다. 학생카드가 아직 창구를 배포하지 않았거나
  // 잠시 내려가 있으면 못 받은 대상이 남아 있는 동안 매시 실패하는 요청을 보내게 된다. 15일이 지난 첫 시각(16일 0시)은
  // 그대로 잡히고, 급한 때는 급여 산정 직전과 «다시 받아 오기» 가 그 자리에서 받는다.
  if (((now.getUTCHours() + 9) % 24) % HEADCOUNT_CRON_EVERY_HOURS !== 0) return [];
  const today = kstTodayYmd(now);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const prev = m === 1 ? { year: y - 1, month: 12 } : { year: y, month: m - 1 };
  const out: Array<{ year: number; month: number; status: HeadcountSyncStatus; message: string; recalculated: number }> = [];
  for (const p of [prev, { year: y, month: m }]) {
    const r = await syncStudentHeadcounts(p.year, p.month, { actor: "CRON", today });
    let recalculated = 0;
    if (r.status === "SYNCED") recalculated = await recalcAfterHeadcount(p.year, p.month, r.changedEmployeeIds);
    if (r.status === "SYNCED" || r.status === "FAILED")
      out.push({ year: p.year, month: p.month, status: r.status, message: r.message, recalculated });
  }
  return out;
}

/**
 * 인원이 새로 들어왔거나 바뀐 직원의 급여를 다시 산정한다 — **이미 산정해 둔(발송 전) 기록이 있는 사람만**.
 * 기록이 없는 달은 건드리지 않는다(급여 일괄 산정이 저장된 인원을 읽는다). 다시 산정한 인원 수를 돌려준다.
 */
export async function recalcAfterHeadcount(year: number, month: number, employeeIds: number[]): Promise<number> {
  if (!employeeIds.length) return 0;
  const recs = await prisma.payrollRecord.findMany({
    where: { year, month, employeeId: { in: employeeIds }, status: { not: "SENT" } },
    select: { employeeId: true },
  });
  const ids = recs.map((r) => r.employeeId);
  if (!ids.length) return 0;
  // 순환 import 를 피하려고 여기서 부른다(급여 서비스는 저장된 인원만 읽고 이 파일을 모른다)
  const { runPayrollMonth } = await import("./payroll-service");
  await runPayrollMonth(year, month, {}, ids);
  return ids.length;
}

/** 급여 화면용 — 그 달의 대상과 받아 둔 값 */
export async function headcountStatus(year: number, month: number) {
  const [targets, rows] = await Promise.all([
    headcountTargets(year, month),
    prisma.studentHeadcount.findMany({ where: { year, month } }),
  ]);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return {
    year,
    month,
    asOf: snapshotAsOf(year, month),
    ready: snapshotReady(year, month, kstTodayYmd()),
    targets: targets.map((t) => {
      const r = byKey.get(t.key);
      return {
        ...t,
        received: !!r,
        count: r?.count ?? null,
        found: r?.found ?? null,
        basis: r?.basis ?? "",
        fetchedAt: r?.fetchedAt ?? null,
        fetchedBy: r?.fetchedBy ?? "",
        students: (r?.students as any) ?? null,
      };
    }),
  };
}
