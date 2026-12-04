// 급여명세서 예약 발송 스케줄러
//
// 실행 경로 2가지
//  1) 서버리스(Vercel): Vercel Cron → GET /api/cron (하루 1회). 크론이 '시각'을
//     정하므로 앱은 날짜·요일 조건만 확인(ignoreClock=true).
//  2) 자체서버/외부 크론(cron-job.org 등 분 단위 호출): /api/cron?strict=1 →
//     앱에 저장된 시:분(KST)까지 확인하여 정확한 시각에 발송.
//
// 모든 시각 판단은 한국시간(KST, UTC+9) 기준. Vercel 런타임은 UTC 이므로
// Date 의 로컬 메서드를 쓰면 날짜가 어긋난다 → kstParts()로만 판단한다.

import { prisma } from "./db";
import { sendPayslipsForMonth } from "./email";
import { runPayrollMonth } from "./payroll-service";
import { postMessage, slackConfigured } from "./slack";
import { listHolidays } from "./holiday-service";
import { scheduleDue, targetYearMonth, computeNextRun, formatKst } from "./schedule-time";
import { payslipHoldsFor, openHoldsSummary } from "./payslip-hold-service";
import { scheduledSendSlackText, scheduledHoldSkipSlackText, holdNamesText, otherHoldsLine } from "./payslip-send";

// 시각·날짜 판단(순수 함수)은 `lib/schedule-time.ts` 에 있다 — 예전 import 가 그대로 동작하게 다시 내보낸다.
// **판단만 필요한 곳은 그 파일을 직접 import 한다**(이 파일은 발송 때문에 메일·PDF 렌더까지 끌어온다).
export * from "./schedule-time";

/**
 * 이번 대상 월이 **아닌** 달에 남아 있는 발송 보류를 한 줄로 — 예약 발송 알림 끝에 붙인다.
 * 못 읽으면 빈 줄(알림 자체는 그대로 나간다).
 */
async function otherHoldsNote(now: Date, year: number, month: number): Promise<string> {
  const all = await openHoldsSummary(now).catch(() => []);
  return otherHoldsLine(all.filter((h) => !(h.year === year && h.month === month)));
}

/**
 * 예약 조건 충족 시 발송 실행.
 * - dryRun: 조건 판단·대상 집계만 하고 실제 발송은 하지 않음.
 */
export async function runDueSchedules(
  now: Date = new Date(),
  opts: {
    force?: boolean;
    ignoreClock?: boolean;
    dryRun?: boolean;
    /** 발송 대상 월 직접 지정 (관리자 수동 실행 — 미리보기와 대상이 어긋나지 않도록) */
    override?: { year: number; month: number };
  } = {}
) {
  const sched = await prisma.emailSchedule.findFirst();
  if (!sched) return { ran: false, reason: "예약 설정 없음" };

  // 발송일이 토·일·공휴일이면 그 전 마지막 평일로 당긴다.
  // **못 읽으면 빈 표로 간다** — 주말 판정은 그대로 되고 공휴일만 놓칠 뿐이라 명세서가
  // 하루 늦거나 쉬는 날 나가는 정도에서 그친다. 여기서 멈추면 그 달 발송이 통째로 사라진다.
  const holidays = (await listHolidays().catch(() => [] as Array<{ date: string }>)).map(
    (h) => h.date
  );

  const { due, reason } = scheduleDue(sched, now, { ...opts, holidays });
  if (!due) return { ran: false, reason };

  const { year, month } = opts.override ?? targetYearMonth(now, sched.targetMonthOffset);

  // **발송 보류** — 급여 계산이 끝나지 않은 사람(또는 그 달 전체)을 붙잡아 둔 것. force(조건 무시)여도 보류는
  // 넘지 않는다 — 날짜·시각 조건과 달리 '보내면 안 된다' 는 표시다.
  const holds = await payslipHoldsFor(year, month);

  if (opts.dryRun) {
    const pendingRows = await prisma.payrollRecord.findMany({
      where: { year, month, status: { not: "SENT" } },
      select: { employeeId: true },
    });
    const total = await prisma.payrollRecord.count({ where: { year, month } });
    const held = holds.month
      ? pendingRows.length
      : pendingRows.filter((r) => holds.people.has(r.employeeId)).length;
    return {
      ran: false,
      dryRun: true,
      reason: holds.month ? "조건 충족 (모의 실행) — 이 달은 전체 보류 중이라 실제로는 건너뜁니다" : "조건 충족 (모의 실행)",
      year,
      month,
      total,
      pending: pendingRows.length,
      // 보류로 빠질 건수(미발송 중) — 실제 발송 대상은 pending − held
      held,
      monthHold: !!holds.month,
    };
  }

  // 그 달 전체 보류 — **산정도 발송도 하지 않는다**(기록이 없을 때의 자동 산정까지 포함해서).
  if (holds.month) {
    const reason = `${year}년 ${month}월분은 명세서 발송이 전체 보류 중입니다 — 급여 화면에서 보류를 해제한 뒤 발송하세요.`;
    // 사람이 누른 강제 실행(설정의 «지금 발송» 등)은 응답으로 알리고 끝낸다 — 예약 실행 기록을 건드리지 않는다.
    if (opts.force) return { ran: false, skippedByHold: true, reason, year, month };

    // 예약 실행이 보류로 건너뛴 것 — **오늘 몫은 끝난 것으로 새긴다.**
    // 안 새기면 매시 다시 와서 같은 알림을 되풀이하고, 그날 뒤늦게 보류를 풀었을 때만 저절로 나가는
    // (다음 날 풀면 안 나가는) 종잡을 수 없는 동작이 된다. 건너뛴 예약 발송은 다시 실행하지 않는다 —
    // 풀고 나서 직접 보낸다(화면이 그렇게 안내한다).
    const nextRunAt = computeNextRun(sched, holidays, new Date(now.getTime() + 60_000));
    await prisma.emailSchedule.update({ where: { id: sched.id }, data: { lastRunAt: now, nextRunAt } });
    await prisma.auditLog.create({
      data: {
        action: "PAYSLIP_SEND_SCHEDULED",
        actor: "CRON",
        target: `${year}-${String(month).padStart(2, "0")}`,
        summary:
          `예약 발송 건너뜀 — ${year}년 ${month}월 명세서 전체 발송 보류 중` +
          (holds.month.reason ? ` (사유: ${holds.month.reason})` : ""),
        detail: JSON.stringify({ skippedByHold: true, hold: holds.month, nextRunAt }),
      },
    });
    const channel = process.env.SLACK_APPROVAL_CHANNEL;
    if (slackConfigured() && channel) {
      await postMessage(
        channel,
        scheduledHoldSkipSlackText({
          year,
          month,
          reason: holds.month.reason,
          by: holds.month.by,
          at: formatKst(holds.month.at),
          nextRunLabel: nextRunAt ? formatKst(nextRunAt) : null,
          otherHolds: await otherHoldsNote(now, year, month),
        })
      ).catch(() => {});
    }
    return { ran: false, skippedByHold: true, reason, year, month, nextRunAt };
  }

  // 급여기록이 없으면 자동 산정(작성중) 후 발송
  const count = await prisma.payrollRecord.count({ where: { year, month } });
  if (count === 0) await runPayrollMonth(year, month);

  // 개인 보류는 발송 함수가 뺀다(누가 빠졌는지 `heldNames` 로 돌려준다)
  const result = await sendPayslipsForMonth(year, month);
  const heldNames: string[] = (result as any).heldNames ?? [];

  const nextRunAt = computeNextRun(sched, holidays, new Date(now.getTime() + 60_000));
  await prisma.emailSchedule.update({
    where: { id: sched.id },
    data: { lastRunAt: now, nextRunAt },
  });
  await prisma.auditLog.create({
    data: {
      action: "PAYSLIP_SEND_SCHEDULED",
      actor: "CRON",
      target: `${year}-${String(month).padStart(2, "0")}`,
      summary:
        `예약 발송 실행 — ${year}년 ${month}월 명세서 (성공 ${(result as any).sent ?? 0} · 실패 ${(result as any).failed ?? 0}` +
        (heldNames.length ? ` · 발송 보류 제외 ${heldNames.length}명: ${holdNamesText(heldNames)}` : "") +
        `)`,
      detail: JSON.stringify({ ...result, nextRunAt }),
    },
  });

  // 슬랙 요약 알림 (설정된 경우) — 보류로 빠진 사람을 이름까지 적는다(조용히 빠지면 그 사람들은 명세서를 못 받는다)
  const channel = process.env.SLACK_APPROVAL_CHANNEL;
  if (slackConfigured() && channel) {
    const failedNames = result.results
      .filter((r) => !r.ok)
      .map((r) => `${r.name}(${r.error ?? "실패"})`)
      .join(", ");
    await postMessage(
      channel,
      scheduledSendSlackText({
        year,
        month,
        sent: result.sent,
        failed: result.failed,
        skippedSent: result.skippedSent,
        failedNames,
        heldNames,
        nextRunLabel: nextRunAt ? formatKst(nextRunAt) : null,
        // 지난달에 붙잡아 둔 채 남은 명세서 — 발송 결과를 보는 이 자리에서 한 번 짚는다
        otherHolds: await otherHoldsNote(now, year, month),
      })
    ).catch(() => {});
  }

  return { ran: true, year, month, nextRunAt, ...result };
}

// ---- 내부 스케줄러 (next start 등 상시 구동 서버용) ----
let _timer: NodeJS.Timeout | null = null;

export function startScheduler() {
  if (_timer) return;
  // 서버리스(Vercel)에서는 상시 프로세스가 없으므로 내부 스케줄러 대신 Vercel Cron 사용
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) return;
  if (process.env.ENABLE_SCHEDULER !== "true") return;
  // 60초마다 조건 확인 (시:분까지 정확히 판단)
  _timer = setInterval(() => {
    runDueSchedules().catch((e) => console.error("[scheduler]", e));
  }, 60_000);
  console.log("[scheduler] 내부 스케줄러 시작 (60초 주기, KST 기준)");
}
