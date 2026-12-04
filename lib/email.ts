import nodemailer, { type Transporter } from "nodemailer";
import { prisma } from "./db";
import { genPayslipEmails } from "./doc-service";
import { deliverPayslip, PayslipHeldError } from './payslip-delivery';
import { planPayslipSend, payslipEmailOf } from "./payslip-send";
import { payslipHoldsFor, heldNow, clearHoldsOfSent } from "./payslip-hold-service";
import { pendingStudentCardRevenue } from './student-card-revenue-state';

let _transporter: Transporter | null = null;

export function getTransporter(): Transporter | null {
  if (_transporter) return _transporter;
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  _transporter = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
  return _transporter;
}

export function mailFrom(): string {
  return process.env.MAIL_FROM || "주식회사 유쌤에듀 <no-reply@yoossam.edu>";
}

export async function sendTestEmail(to: string) {
  const t = getTransporter();
  if (!t) throw new Error("SMTP가 설정되지 않았습니다 (.env SMTP_HOST)");
  await t.sendMail({
    from: mailFrom(),
    to,
    subject: "[유쌤에듀 HR] 테스트 메일",
    text: "유쌤에듀 HR 관리 프로그램의 SMTP 설정이 정상적으로 동작합니다.",
  });
}

/**
 * 특정 월의 급여명세서를 대상 직원 이메일로 발송.
 * 이미 발송(SENT)된 기록은 제외 — 재클릭 시 중복 발송을 막고,
 * 발송 성공한 기록은 SENT 로 전환되어 자동 잠금(재계산·공제수정 불가)된다.
 *
 * `payrollIds` 를 주면 **그 기록만** 보낸다(급여 화면의 선택 발송). 한 사람만 정정본을
 * 다시 보내거나, 메일 주소 오류로 실패한 건만 재시도할 때 쓴다 — 그때마다 전체 발송을
 * 누르게 하면 잠금이 풀려 있는 다른 사람에게까지 다시 나간다.
 *
 * ⚠ **연·월 조건을 함께 건다** — id 만 믿으면 화면이 8월을 보고 있는데 7월 기록 id 가
 * 넘어왔을 때 그대로 나간다. 대상 판정은 화면과 **같은 함수**(`planPayslipSend`)를 쓴다.
 *
 * **발송 보류**(v1.77.0)를 여기서 건다 — 예약 자동발송·전체 발송·선택 발송이 모두 이 함수를 지나므로
 * 한 자리에서 막아야 어느 길로도 새지 않는다. 개인 보류는 골라도 나가지 않고, 그 달 전체 보류는
 * 한꺼번에 보내는 발송(`payrollIds` 없음)을 통째로 막는다. 화면이 낡았어도(다른 관리자가 그 사이에
 * 보류를 걸었어도) 서버가 다시 가린다. **빠진 사람은 이름까지 돌려준다**(`heldNames`).
 */
export async function sendPayslipsForMonth(
  year: number,
  month: number,
  opts: { payrollIds?: number[] | null } = {}
) {
  const t = getTransporter();
  if (!t) throw new Error("SMTP가 설정되지 않았습니다 (.env SMTP_HOST)");

  const ids = opts.payrollIds ?? null;
  // 빈 배열은 '아무도 안 고름' 이다 — 전체로 읽으면 실수가 전 직원 발송이 된다
  if (ids && ids.length === 0)
    return {
      sent: 0,
      failed: 0,
      total: 0,
      skippedSent: 0,
      skippedSentNames: [],
      noEmailNames: [],
      heldNames: [] as string[],
      monthHold: false,
      results: [],
    };

  const all = await prisma.payrollRecord.findMany({
    where: { year, month, ...(ids ? { id: { in: ids } } : {}) },
    include: { employee: true },
  });
  const pendingRevenue=await pendingStudentCardRevenue(prisma,year,month,all.map(r=>r.employeeId));
  const holds = await payslipHoldsFor(year, month);

  const plan = planPayslipSend(
    all.map((r) => ({
      id: r.id,
      name: r.employee.name,
      email: payslipEmailOf(r.employee),
      status: r.status,
      hold: holds.people.has(r.employeeId),
    })),
    ids,
    { monthHold: !!holds.month }
  );
  const sendable = new Set(plan.targets.map((r) => r.id));
  // 메일 주소가 없는 건도 예전처럼 실패로 기록해 남긴다(조용히 빠지면 아무도 모른다)
  const recs = all.filter((r) => sendable.has(r.id) || plan.noEmail.some((n) => n.id === r.id));
  const skippedSent = plan.alreadySent.length;

  let sent = 0;
  let failed = 0;
  const results: { name: string; ok: boolean; error?: string; emailsSent?:number; emailsSkipped?:number }[] = [];
  /** 목록을 읽은 뒤에(발송이 도는 동안) 보류가 걸려 빠진 사람 */
  const heldLate: string[] = [];
  const sentEmployeeIds: number[] = [];

  for (const r of recs) {
    // **보내기 직전에 한 번 더 본다** — 한 달치 발송은 몇 분이 걸린다. 그 사이에 건 보류도
    // 아직 차례가 안 온 사람에게는 들어야 한다(「이 사람은 보내면 안 되는데」를 막을 마지막 자리다).
    // 확인 자체를 못 하면 **보내지 않는다** — 보류한 사람에게 나가는 쪽이 못 나가는 쪽보다 나쁘다(되돌릴 수 없다).
    let held: boolean;
    try {
      held = await heldNow(year, month, r.employeeId, !ids);
    } catch {
      failed++;
      results.push({ name: r.employee.name, ok: false, error: "발송 보류 여부를 확인하지 못했습니다. 다시 시도해 주세요." });
      continue;
    }
    if (held) {
      heldLate.push(r.employee.name);
      continue;
    }
    if (pendingRevenue.has(r.employeeId)) {
      failed++; results.push({name:r.employee.name,ok:false,error:'학생카드 매출 검토·최종확정이 필요합니다.'}); continue;
    }
    // 발송용이 비어 있으면 업무용 구글메일로 — 판정은 payslipEmailOf 한곳
    const to = payslipEmailOf(r.employee);
    if (!to) {
      failed++;
      await prisma.emailLog.create({data:{to:'(없음)',subject:`[${r.employee.name}] ${year}년 ${month}월 명세서`,status:'FAILED',error:'이메일 주소 없음',payrollId:r.id}});
      results.push({ name: r.employee.name, ok: false, error: "이메일 없음" });
      continue;
    }
    try {
      const delivery=await deliverPayslip(r,to,{db:prisma,transport:t,render:genPayslipEmails,from:mailFrom(),
        // 첨부를 만드는 사이에 건 보류 — 첫 메일이 나가기 직전에 한 번 더 본다
        held:()=>heldNow(year,month,r.employeeId,!ids)});
      sent++;
      sentEmployeeIds.push(r.employeeId);
      results.push({ name: r.employee.name, ok: true,...delivery });
    } catch (e: any) {
      // 보류로 안 보낸 것은 실패가 아니다 — '보류로 제외' 에 넣는다
      if (e instanceof PayslipHeldError) {
        heldLate.push(r.employee.name);
        continue;
      }
      failed++;
      results.push({ name: r.employee.name, ok: false, error: e.message });
    }
  }

  // 방금 나간 사람에게 보류 줄이 남아 있으면 치운다(발송과 보류가 엇갈린 경우뿐이다) —
  // 이미 나간 명세서가 '보류 중' 으로 남으면 안 나간 줄 안다. 못 치워도 발송 결과는 그대로다.
  await clearHoldsOfSent(year, month, sentEmployeeIds).catch(() => {});

  // **누가 빠졌는지 이름까지 돌려준다** — 인원수만 주면 화면이 "1건 제외" 라고만 적게 되고,
  // 정정본을 다시 보내려던 사람이 잠겨서 빠진 것을 눌러 본 뒤에도 알 수 없다.
  return {
    sent,
    failed,
    total: recs.length - heldLate.length,
    skippedSent,
    skippedSentNames: plan.alreadySent.map((r) => r.name),
    noEmailNames: plan.noEmail.map((r) => r.name),
    // 발송 보류로 빠진 사람 — 보류를 해제해야 나간다
    heldNames: [...plan.held.map((r) => r.name), ...heldLate],
    // 그 달 전체 보류가 걸려 있는가(한꺼번에 보내는 발송이면 그래서 아무도 안 나갔다)
    monthHold: !!holds.month,
    selective: !!ids,
    results,
  };
}
