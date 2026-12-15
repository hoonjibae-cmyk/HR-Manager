import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { isAuthed } from "@/lib/auth";
import { runPayrollMonth } from "@/lib/payroll-service";
import { prisma } from "@/lib/db";
import { syncStudentHeadcounts } from "@/lib/student-headcount-service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { year, month, inputs, employeeIds } = await req.json();
  if (!year || !month) return NextResponse.json({ error: "year/month 필요" }, { status: 400 });
  // 15일자 인원으로 산정하는 계약이 있는데 아직 받아 둔 값이 없으면 산정 전에 받는다(없는 것만 — 받아 둔 값은
  // 건드리지 않는다). **못 받아도 산정은 한다** — 그 사람은 직접 넣은 학생 수로 산정되고 화면이 '미수신' 을 띄운다.
  // 한 사람만 지목해 저장하는 길(행 수정)에서는 부르지 않는다 — 전체 산정에서만.
  const headcount =
    Array.isArray(employeeIds) && employeeIds.length
      ? null
      : await syncStudentHeadcounts(Number(year), Number(month), { timeoutMs: 12_000 }).catch((e: any) => {
          console.error("[payroll] 15일자 인원 받기 실패:", e?.message ?? e);
          return null;
        });
  const { records, plan } = await runPayrollMonth(
    Number(year),
    Number(month),
    inputs || {},
    employeeIds
  );
  await logActivity({
    action: "PAYROLL_RUN",
    target: `${year}-${String(month).padStart(2, "0")}`,
    summary:
      `${year}년 ${month}월 급여를 ${records.length}명 산정했습니다.` +
      (plan.remove.length ? ` (퇴직으로 ${plan.remove.length}명 제외)` : ""),
    meta: { count: records.length, employeeIds: employeeIds ?? null, removed: plan.remove.length },
  });
  // 시트에서 빠진 사람은 화면이 알려 준다 — 조용히 사라지면 왜 없어졌는지 알 수 없다
  return NextResponse.json({
    ok: true,
    count: records.length,
    removed: plan.remove,
    locked: plan.locked,
    kept: plan.kept,
    // 15일자 인원을 이번에 받았으면(SYNCED) 화면이 알린다. 못 받은 것(FAILED)은 그 행의 「15일 인원 미수신」과
    // 버튼의 배지가 늘 보여 주므로 산정할 때마다 창을 띄우지 않는다(학생카드가 아직 창구를 배포하지 않은 동안
    // 매번 뜨면 경고가 무뎌진다) — 까닭은 «학생카드 15일자 인원» 에서 받아 올 때 그대로 나온다.
    headcount:
      headcount && (headcount.status === "SYNCED" || headcount.status === "FAILED")
        ? { status: headcount.status, message: headcount.message }
        : null,
  });
}
