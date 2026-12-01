import { prisma } from "./db";
import { incentiveEligibility, sourceRoster, sourceSummary, type StudentCardIncentivePayload } from "./student-card-incentive";
import { studentWeight } from "./incentive";
import { runPayrollMonth } from "./payroll-service";
import { logActivity } from "./activity";

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });
const select = { id: true, name: true, hireDate: true, resignDate: true, contracts: { where: { status: { not: "DRAFT" } } } } as const;
export async function studentCardEligibility(month: string, teachers: string[], db: any = prisma) {
  const [year, n] = month.split("-").map(Number);
  const employees = await db.employee.findMany({ where: { name: { in: teachers } }, select });
  return teachers.map(teacher => {
    const matches = employees.filter((e: any) => e.name === teacher);
    const check = matches.length > 1 ? { eligible: false, reason: "HR Manager에 같은 이름의 직원이 여러 명이어서 자동 연동을 차단했습니다." }
      : incentiveEligibility(matches[0], year, n);
    return { teacher, eligible: check.eligible, reason: check.reason, kind: 'kind' in check ? check.kind : null };
  });
}

/** 한 직원의 반영을 직렬화하고 명단·확인 근거를 같은 트랜잭션으로 저장한다. */
export async function importStudentCardIncentive(payload: StudentCardIncentivePayload,
  { db = prisma as any, calculate = runPayrollMonth, audit = logActivity } = {}) {
  const [year, month] = payload.snapshot.month.split("-").map(Number);
  const matches = await db.employee.findMany({ where: { name: payload.snapshot.teacher }, select: { id: true } });
  if (matches.length !== 1) throw fail(422, matches.length ? "같은 이름의 직원이 여러 명이라 자동 연동할 수 없습니다." : "HR Manager에서 선생님을 찾지 못했습니다.");
  const employeeId = matches[0].id;
  const receipt = await db.$transaction(async (tx: any) => {
    await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(71011::int, ${employeeId}::int)`;
    const key = { employeeId_year_month: { employeeId, year, month } };
    const previous = await tx.studentCardIncentiveReview.findUnique({ where: key });
    const employee = await tx.employee.findUnique({ where: { id: employeeId }, select });
    const check = incentiveEligibility(employee, year, month);
    if (!check.eligible) throw fail(422, check.reason);
    if (previous?.requestId === payload.requestId) {
      if (previous.sourceHash !== payload.sourceHash) throw fail(409, "같은 요청 ID에 다른 자료가 들어왔습니다.");
      if ((previous.kind || 'HEADCOUNT') === check.kind && (previous.calculatedAt || check.kind === 'REVENUE')) return previous;
    }
    if (previous && previous.requestId !== payload.requestId && payload.revision <= previous.revision) throw fail(409, "이미 더 최근 확인 자료가 반영되어 있습니다.");
    const payroll = await tx.payrollRecord.findUnique({ where: key, select: { status: true } });
    if (payroll?.status === "SENT") throw fail(409, "이미 급여명세서가 발송된 월입니다. HR Manager에서 정정 절차를 먼저 진행해 주세요.");
    if (check.kind === 'HEADCOUNT' && await tx.incentiveStudent.count({ where: { employeeId, year, month, revenue: { not: null } } }))
      throw fail(409, "해당 월에 매출 기준 명단이 있어 학생 수 명단으로 덮어쓸 수 없습니다.");
    if (previous?.requestId === payload.requestId && (previous.kind || 'HEADCOUNT') === check.kind) return previous;
    const units = sourceRoster(payload).reduce((n,s) => n + studentWeight(s),0);
    const summary = check.kind === 'HEADCOUNT' ? sourceSummary(payload, check.contract) : { units };
    const roster = sourceRoster(payload);
    if (check.kind === 'HEADCOUNT') {
      await tx.incentiveStudent.deleteMany({ where: { employeeId, year, month } });
      await tx.incentiveStudent.createMany({ data: roster.map(s => ({ ...s, employeeId, year, month, weight: studentWeight(s) })) });
    }
    const data = { requestId: payload.requestId, revision: payload.revision, sourceHash: payload.sourceHash,
      snapshot: payload.snapshot, confirmedBy: payload.confirmedBy, confirmedAt: new Date(payload.confirmedAt),
      studentCount: roster.length, units: summary.units, kind: check.kind, importedAt: new Date(), calculatedAt: null, calculatingAt: null };
    return tx.studentCardIncentiveReview.upsert({ where: key, create: { ...data, employeeId, year, month }, update: data });
  }, { timeout: 20_000, maxWait: 10_000 });
  // 기존 엑셀 반영과 같은 산정 경로. 실패하면 명단은 보존하고 재시도 시 산정만 이어 간다.
  if (receipt.kind !== 'REVENUE' && !receipt.calculatedAt) {
    const claimed = await db.studentCardIncentiveReview.updateMany({ where: { requestId: payload.requestId, calculatedAt: null,
      OR: [{ calculatingAt: null }, { calculatingAt: { lt: new Date(Date.now() - 120_000) } }] }, data: { calculatingAt: new Date() } });
    if (claimed.count !== 1) throw fail(409, "해당 확인 건의 인센티브 산정이 진행 중입니다. 잠시 후 다시 시도해 주세요.");
    try {
      await calculate(year, month, {}, [employeeId]);
      await db.studentCardIncentiveReview.updateMany({ where: { requestId: payload.requestId, sourceHash: payload.sourceHash }, data: { calculatedAt: new Date(), calculatingAt: null } });
    } catch (err) {
      await db.studentCardIncentiveReview.updateMany({ where: { requestId: payload.requestId }, data: { calculatingAt: null } });
      throw err;
    }
    await audit({ action: "PAYROLL_INCENTIVE", actor: "INTEGRATION", actorName: payload.confirmedBy,
      employeeId, summary: `${payload.snapshot.month} ${payload.snapshot.teacher} 학생카드 부원장 확인 명단 반영`,
      meta: { source: "student-card", requestId: payload.requestId, revision: payload.revision, studentCount: receipt.studentCount, units: receipt.units } });
  }
  return { ok: true, requestId: payload.requestId, sourceHash: payload.sourceHash, employeeId, studentCount: receipt.studentCount, units: receipt.units, kind: receipt.kind || 'HEADCOUNT' };
}
