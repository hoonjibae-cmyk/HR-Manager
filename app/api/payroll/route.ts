import { NextResponse } from "next/server";
import { isAuthed } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { unpaidFlagsFor } from "@/lib/unpaid-leave-service";
import { payslipHoldsFor } from "@/lib/payslip-hold-service";
import { formatKst } from "@/lib/schedule-time";
import { readProbationMeta } from "@/lib/probation-pay";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const year = Number(searchParams.get("year"));
  const month = Number(searchParams.get("month"));
  if (!year || !month) return NextResponse.json({ error: "year/month 필요" }, { status: 400 });
  const recs = await prisma.payrollRecord.findMany({
    where: { year, month },
    include: { employee: true },
    orderBy: { employee: { empNo: "asc" } },
  });
  // 무급휴직 표시 — 산정에 쓴 휴직과, **산정한 뒤에 휴직 등록이 바뀌었는지**(다시 산정 필요).
  // 휴직을 등록·수정·삭제해도 이미 만든 급여 기록은 저절로 바뀌지 않으므로 화면이 짚어 줘야 한다.
  // 못 읽어도 급여 목록은 그대로 내준다(표시만 빠진다).
  const flags = await unpaidFlagsFor(year, month, recs).catch((e: any) => {
    console.error("[payroll] 무급휴직 표시 조회 실패:", e?.message ?? e);
    return new Map();
  });
  const receipts = await prisma.studentCardIncentiveReview.findMany({
    where: { year, month, employeeId: { in: recs.map(r => r.employeeId) } },
    select: { employeeId: true, confirmedBy: true, confirmedAt: true, importedAt: true, calculatedAt: true, studentCount: true, units: true },
  });
  const reviews = new Map(receipts.map(r => [r.employeeId, r]));
  // 명세서 발송 보류(개인) — 행에 표시한다. 발송 판정은 서버가 다시 하므로(lib/email.ts) 여기서 못 읽어도
  // 보류가 뚫리지는 않는다 — 표시만 빠진다. 이미 발송된 행에는 붙이지 않는다(나간 명세서를 '보류 중' 으로 적지 않는다).
  const holds = await payslipHoldsFor(year, month).catch((e: any) => {
    console.error("[payroll] 발송 보류 조회 실패:", e?.message ?? e);
    return null;
  });
  const holdOf = (r: { employeeId: number; status: string }) => {
    const h = r.status === "SENT" ? undefined : holds?.people.get(r.employeeId);
    return h ? { reason: h.reason, by: h.by, at: formatKst(h.at) } : null;
  };
  // 15일자 인원으로 산정한 달의 근거(받은 인원으로 했는지·못 받아 직접 넣은 값으로 했는지) — 산정 때 기록에 남긴 값
  const headcountOf = (breakdown: string | null) => {
    try {
      const h = breakdown ? JSON.parse(breakdown)?.headcount : null;
      return h && typeof h === "object"
        ? {
            received: !!h.received,
            scope: h.scope === "ACADEMY" ? "ACADEMY" : "OWN",
            asOf: h.asOf,
            count: h.count,
            found: h.found,
            // 직접 넣은 학생 수로 산정했으면 그 값(받은 인원은 쓰이지 않았다)
            override: typeof h.override === "number" ? h.override : null,
          }
        : null;
    } catch {
      return null;
    }
  };
  return NextResponse.json(
    recs.map((r) => ({
      ...r,
      headcount: headcountOf(r.breakdown),
      // 수습기간 급여로 산정한 달의 근거 — 산정 때 기록에 남긴 값(지금의 계약을 다시 읽지 않는다)
      probation: readProbationMeta(r.breakdown),
      unpaid: flags.get(r.id) ?? null,
      studentCardReview: reviews.get(r.employeeId) ?? null,
      sendHold: holdOf(r),
    }))
  );
}
