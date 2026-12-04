import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { isAuthed, currentHrUser } from "@/lib/auth";
import { holdNamesText, releaseGuidanceText } from "@/lib/payslip-send";
import {
  validHoldPeriod,
  holdOverview,
  holdPeople,
  holdMonth,
  releaseHolds,
  autoSendOutlookFor,
  payslipHoldsFor,
  outlookLabel,
} from "@/lib/payslip-hold-service";
import { autoSendOutlookText } from "@/lib/schedule-time";

export const dynamic = "force-dynamic";

/**
 * **명세서 발송 보류** (v1.77.0) — 급여 계산이 예약 발송일(매달 7일)까지 끝나지 않은 사람, 또는 그 달 전체의
 * 명세서가 자동으로 나가지 않게 붙잡아 둔다. 판정은 lib/payslip-send.ts, DB 는 lib/payslip-hold-service.ts.
 *
 *  GET  ?year=&month=   그 달의 보류 현황 + 이 달분 예약 발송이 남았는지
 *  POST { year, month, action: "HOLD" | "RELEASE", scope, employeeIds?, reason? }
 *       scope — "MONTH"(그 달 전체) · "PEOPLE"(employeeIds) · "ALL_PEOPLE"(해제 전용 — 개인 보류 전부)
 *
 * 걸고 푸는 일은 명세서가 나가느냐를 정하므로 **누가·언제·왜** 를 작업 이력에 남긴다.
 */
export async function GET(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const period = validHoldPeriod(searchParams.get("year"), searchParams.get("month"));
  if (!period) return NextResponse.json({ error: "year/month 필요" }, { status: 400 });
  return NextResponse.json(await holdOverview(period.year, period.month));
}

export async function POST(req: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  // 누가 걸고 풀었는지 보류 줄·이력에 남기려고 신원까지 받는다 (isAuthed 와 같은 원장 대조)
  const me = await currentHrUser();
  if (!me) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}) as any);
  const period = validHoldPeriod(body.year, body.month);
  if (!period) return NextResponse.json({ error: "year/month 필요" }, { status: 400 });
  const { year, month } = period;
  const action = body.action;
  const scope = body.scope;
  if (action !== "HOLD" && action !== "RELEASE")
    return NextResponse.json({ error: "action 은 HOLD 또는 RELEASE 입니다" }, { status: 400 });
  if (scope !== "MONTH" && scope !== "PEOPLE" && !(action === "RELEASE" && scope === "ALL_PEOPLE"))
    return NextResponse.json({ error: "scope 를 확인하세요" }, { status: 400 });

  // ⚠ **빈 배열을 '전체' 로 읽지 않는다** — 아무도 안 고르고 누른 실수가 전 직원 보류(또는 해제)가 된다
  let employeeIds: number[] = [];
  if (scope === "PEOPLE") {
    const raw = body.employeeIds;
    if (!Array.isArray(raw) || !raw.length)
      return NextResponse.json({ error: "직원을 고르세요" }, { status: 400 });
    employeeIds = raw.map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
    if (employeeIds.length !== raw.length)
      return NextResponse.json({ error: "employeeIds 에 잘못된 값이 있습니다" }, { status: 400 });
  }

  const target = `${year}-${String(month).padStart(2, "0")}`;
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 200) || null : null;

  try {
    if (action === "HOLD") {
      if (scope === "MONTH") {
        const out = await holdMonth({ year, month, reason, by: me.name });
        const outlook = await autoSendOutlookFor(year, month);
        if (!out.already)
          await logActivity({
            action: "PAYSLIP_HOLD",
            actorName: me.name,
            target,
            summary:
              `${year}년 ${month}월분 명세서 발송을 전체 보류했습니다 — 예약 자동발송과 전체 발송이 나가지 않습니다.` +
              (reason ? ` 사유: ${reason}` : ""),
            meta: { scope, reason, outlook: autoSendOutlookText(outlook) },
          });
        return NextResponse.json({
          ok: true,
          already: out.already,
          message: out.already
            ? `${year}년 ${month}월분은 이미 전체 보류 중입니다.`
            : `${year}년 ${month}월분 명세서 발송을 전체 보류했습니다.`,
          overview: await holdOverview(year, month),
        });
      }

      const out = await holdPeople({ year, month, employeeIds, reason, by: me.name });
      if (out.held.length)
        await logActivity({
          action: "PAYSLIP_HOLD",
          actorName: me.name,
          target,
          summary:
            `${year}년 ${month}월분 명세서 발송을 ${out.held.length}명 보류했습니다 — ${holdNamesText(out.held.map((h) => h.name))}.` +
            (reason ? ` 사유: ${reason}` : ""),
          meta: { scope, reason, held: out.held, already: out.already, sent: out.sent },
        });
      const parts = [
        out.held.length ? `${out.held.length}명의 명세서 발송을 보류했습니다: ${holdNamesText(out.held.map((h) => h.name))}` : "",
        out.already.length ? `이미 보류 중: ${holdNamesText(out.already)}` : "",
        // 이미 나간 명세서는 붙잡을 것이 없다 — 조용히 빼지 않고 알린다
        out.sent.length ? `이미 발송돼 보류하지 않음: ${holdNamesText(out.sent)}` : "",
      ].filter(Boolean);
      return NextResponse.json({
        ok: true,
        ...out,
        message: parts.join("\n") || "보류할 직원이 없습니다.",
        overview: await holdOverview(year, month),
      });
    }

    // ---- 해제 ----
    const out = await releaseHolds({ year, month, scope, employeeIds });
    const [outlook, holds] = await Promise.all([autoSendOutlookFor(year, month), payslipHoldsFor(year, month)]);
    const released = scope === "MONTH" ? out.month : out.names.length > 0;
    // 풀고 나서 무엇을 해야 하는지 — 예약 발송이 남았으면 거기에 포함되고, 지났으면 직접 보내야 한다
    const guidance = releaseGuidanceText(outlookLabel(outlook), { monthStillHeld: scope !== "MONTH" && !!holds.month });
    if (released)
      await logActivity({
        action: "PAYSLIP_HOLD_RELEASE",
        actorName: me.name,
        target,
        summary:
          scope === "MONTH"
            ? `${year}년 ${month}월분 명세서 전체 발송 보류를 해제했습니다.`
            : `${year}년 ${month}월분 명세서 발송 보류를 ${out.names.length}명 해제했습니다 — ${holdNamesText(out.names)}.`,
        meta: { scope, names: out.names, employeeIds: out.employeeIds, outlook: autoSendOutlookText(outlook) },
      });
    return NextResponse.json({
      ok: true,
      released,
      names: out.names,
      message: released
        ? (scope === "MONTH"
            ? `${year}년 ${month}월분 전체 발송 보류를 해제했습니다.`
            : `${out.names.length}명의 발송 보류를 해제했습니다: ${holdNamesText(out.names)}`) +
          `\n\n${guidance}` +
          // 전체 보류만 풀면 개인 보류는 그대로다 — 다 풀린 줄 알지 않게 적는다
          (scope === "MONTH" && holds.people.size > 0
            ? `\n\n개인 보류 ${holds.people.size}명은 그대로 남아 있습니다 — 따로 해제해야 나갑니다.`
            : "")
        : "해제할 보류가 없습니다.",
      guidance,
      // 남아 있는 개인 보류 — 전체 보류만 풀면 이 사람들은 여전히 붙잡혀 있다
      stillHeld: holds.people.size,
      overview: await holdOverview(year, month),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "처리하지 못했습니다" }, { status: 400 });
  }
}
