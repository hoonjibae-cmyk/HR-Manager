import { createHash } from "node:crypto";
import { hasTiers } from "./incentive-tiers";
import { z } from "zod";
import { governingContract, monthTermsDate } from "./contracts";
import { summarizeIncentive, type RosterStudent } from "./incentive";

const stable = (v: any): any => Array.isArray(v) ? v.map(stable)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
export const incentiveSourceHash = (snapshot: unknown) => createHash("sha256").update(JSON.stringify(stable(snapshot))).digest("hex");
const date = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine(v => !Number.isNaN(Date.parse(v)));
export const reportMonth = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const student = z.object({
  studentId: z.number().int().positive(), name: z.string().trim().min(1).max(120),
  className: z.string().max(1000), school: z.string().max(200),
  status: z.enum(["ENROLLED", "NEW", "RETURNED", "TRANSFERRED_IN", "TRANSFERRED", "WITHDRAWN"]),
  enrollDate: date.nullable(), withdrawDate: date.nullable(),
  sessions: z.number().int().min(0).max(198).nullable(), fullSessions: z.literal(8),
  sessionsIn: z.number().int().min(0).max(99).nullable(), sessionsOut: z.number().int().min(0).max(99).nullable(),
  note: z.string().max(200),
}).strict();
export const studentCardIncentivePayload = z.object({
  source: z.literal("student-card"), requestId: z.string().uuid(), revision: z.number().int().min(1),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/), confirmedBy: z.literal("배지훈"),
  confirmedAt: z.string().datetime({ offset: true }),
  snapshot: z.object({ month: reportMonth, teacher: z.string().trim().min(1).max(100), students: z.array(student).min(1).max(2000) }).strict(),
}).strict().superRefine((p, ctx) => {
  if (incentiveSourceHash(p.snapshot) !== p.sourceHash) ctx.addIssue({ code: "custom", message: "확인한 자료의 해시가 일치하지 않습니다." });
  if (new Set(p.snapshot.students.map(s => s.studentId)).size !== p.snapshot.students.length)
    ctx.addIssue({ code: "custom", message: "한 선생님 명단에 같은 학생이 중복되어 있습니다." });
  if (p.snapshot.students.some(s => s.status !== "ENROLLED" && s.sessions === null))
    ctx.addIssue({ code: "custom", message: "중도 입·퇴원·이동 학생의 수업횟수가 필요합니다." });
});
export type StudentCardIncentivePayload = z.infer<typeof studentCardIncentivePayload>;

/** 직원 카드의 오늘 조건이 아니라 조회월 마지막 재직일의 지배 계약으로 판정한다. */
export function headcountEligibility(employee: any, year: number, month: number) {
  const no = (reason: string) => ({ eligible: false as const, reason, contract: null });
  if (!employee) return no("HR Manager에서 선생님을 찾지 못했습니다.");
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  if (employee.hireDate > end || (employee.resignDate && employee.resignDate < start)) return no("조회월에 재직 기록이 없습니다.");
  const at = monthTermsDate(employee, year, month);
  const contract = governingContract<any>((employee.contracts || []).filter((c: any) => c.status !== "DRAFT"), at);
  if (!contract || (contract.endDate && contract.endDate < at)) return no("조회월에 적용되는 계약을 확인해 주세요.");
  if (contract.templateKey !== "INCENTIVE") return no("계약상 학생 수 기준 인센티브 대상이 아닙니다.");
  if (contract.incScope === "ACADEMY") return no("학원 전체 인원 기준 계약이므로 개인별 명단 연동 대상이 아닙니다.");
  if (contract.incScope && contract.incScope !== "OWN") return no("계약의 인센티브 산정 대상을 확인해 주세요.");
  // 매월 15일 현재 인원으로 산정하는 계약은 수업횟수 명단이 아니라 15일자 인원으로 산정한다(lib/student-headcount.ts).
  // 명단까지 받으면 회차 비례 인원이 15일자 인원을 덮는다.
  if (contract.incCountMethod === "SNAPSHOT15")
    return no("매월 15일 현재 인원 기준 계약이므로 수업횟수 명단 연동 대상이 아닙니다. 15일자 인원은 HR Manager가 따로 받아 갑니다.");
  if ((contract.incRevenuePercent ?? 0) > 0) return no("매출 비율이 설정된 계약은 이번 학생 수 자동 연동 대상에서 제외됩니다.");
  // 구간표 계약은 기준 인원·1인당 금액이 없다 — 가중 인원만 받아 구간표로 산정한다(lib/incentive-tiers.ts).
  if (!hasTiers(contract.incTiers)
    && (!Number.isInteger(contract.incThreshold) || contract.incThreshold < 0 || !(contract.incPerStudent > 0)))
    return no("계약의 기준 인원과 1인당 인센티브 금액을 확인해 주세요.");
  return { eligible: true as const, reason: "", contract };
}

export function sourceRoster(payload: StudentCardIncentivePayload): RosterStudent[] {
  return payload.snapshot.students.map((s, i) => ({
    seq: i + 1, name: s.name, className: s.className, school: s.school, status: s.status,
    enrollDate: s.enrollDate ? new Date(`${s.enrollDate}T00:00:00Z`) : null,
    withdrawDate: s.withdrawDate ? new Date(`${s.withdrawDate}T00:00:00Z`) : null,
    sessions: s.sessions, fullSessions: s.fullSessions,
  }));
}

export function incentiveEligibility(employee: any, year: number, month: number) {
  const headcount = headcountEligibility(employee,year,month);
  if (headcount.eligible) return { ...headcount, kind: 'HEADCOUNT' as const };
  const no = (reason: string) => ({ eligible: false as const, reason, contract: null, kind: null });
  if (!employee) return no(headcount.reason);
  const start = new Date(Date.UTC(year,month-1,1)), end = new Date(Date.UTC(year,month,0));
  if (employee.hireDate > end || employee.resignDate && employee.resignDate < start) return no(headcount.reason);
  const at = monthTermsDate(employee,year,month);
  const contract = governingContract<any>((employee.contracts || []).filter((c: any) => c.status !== 'DRAFT'),at);
  if (!contract || contract.endDate && contract.endDate < at) return no(headcount.reason);
  const percent = contract.templateKey === 'RATIO' ? contract.ratioPercent
    : contract.templateKey === 'INCENTIVE' ? contract.incRevenuePercent : 0;
  if (percent > 0 && percent <= 1) return { eligible: true as const, reason: '', contract, kind: 'REVENUE' as const };
  return no(headcount.reason);
}

export const revenueContractHash = (contract: any) => incentiveSourceHash(JSON.parse(JSON.stringify(contract)));

export function sourceSummary(payload: StudentCardIncentivePayload, contract: any) {
  return summarizeIncentive(sourceRoster(payload), { threshold: contract.incThreshold, perStudent: contract.incPerStudent });
}
