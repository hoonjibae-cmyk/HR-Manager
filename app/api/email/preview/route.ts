import { NextResponse } from "next/server";
import { isAuthed } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { targetYearMonth, computeNextRun, formatKst } from "@/lib/scheduler";
import { listHolidays } from "@/lib/holiday-service";
import { planPayslipSend, payslipEmailOf } from "@/lib/payslip-send";
import { payslipHoldsFor } from "@/lib/payslip-hold-service";

export const dynamic = "force-dynamic";

/**
 * 예약 발송 대상 미리보기.
 * ?year=&month= 없으면 예약 설정의 대상 월(당월/전월분)을 사용한다.
 */
export async function GET(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const sched = await prisma.emailSchedule.findFirst();

  // 발송일이 토·일·공휴일이면 그 전 마지막 평일로 당겨진다 — 대상 월도 그 날짜로 잡는다
  const hols = (await listHolidays().catch(() => [] as Array<{ date: string }>)).map((h) => h.date);
  const next = sched ? computeNextRun(sched, hols) : null;
  let year = Number(searchParams.get("year"));
  let month = Number(searchParams.get("month"));
  if (!year || !month) {
    // 다음 발송 예정일 기준의 대상 월을 보여준다 (예: 8/7 발송 → 7월분)
    const t = targetYearMonth(next ?? new Date(), sched?.targetMonthOffset ?? -1);
    year = t.year;
    month = t.month;
  }

  const recs = await prisma.payrollRecord.findMany({
    where: { year, month },
    include: { employee: { select: { name: true, email: true, workEmail: true } } },
    orderBy: { id: "asc" },
  });

  // **실제 발송과 같은 함수로 가린다**(planPayslipSend) — 미리보기가 따로 세면 여기는 "40명" 인데 실제로는
  // 보류·업무용 메일 대체 때문에 다른 수가 나간다. 발송 보류(개인·그 달 전체)도 여기서 함께 보인다.
  const holds = await payslipHoldsFor(year, month);
  const plan = planPayslipSend(
    recs.map((r) => ({
      id: r.id,
      name: r.employee.name,
      email: payslipEmailOf(r.employee),
      status: r.status,
      hold: holds.people.has(r.employeeId),
    })),
    null,
    { monthHold: !!holds.month }
  );
  const netOf = new Map(recs.map((r) => [r.id, r.net]));

  return NextResponse.json({
    year,
    month,
    total: recs.length,
    targetCount: plan.targets.length,
    alreadySentCount: plan.alreadySent.length,
    noEmailNames: plan.noEmail.map((r) => r.name),
    // 발송 보류로 빠지는 사람 — 그 달 전체 보류면 미발송 전원이다
    heldNames: plan.held.map((r) => r.name),
    monthHold: holds.month
      ? { reason: holds.month.reason, by: holds.month.by, at: formatKst(holds.month.at) }
      : null,
    totalNet: plan.targets.reduce((a, r) => a + (netOf.get(r.id) ?? 0), 0),
    nextRunAt: next,
    nextRunLabel: next ? formatKst(next) : null,
    lastRunLabel: sched?.lastRunAt ? formatKst(sched.lastRunAt) : null,
    smtpReady: !!process.env.SMTP_HOST,
  });
}
