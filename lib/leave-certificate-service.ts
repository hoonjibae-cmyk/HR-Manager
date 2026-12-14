/**
 * 휴가 사용 확인서 — DB 어댑터(기록 읽기 · 발급 · 다시 만들기 · 본인 슬랙 안내).
 *
 * 판정과 문서 구성은 `lib/leave-certificate.ts`(순수 함수·테스트 있음), 서식은 `certLeaveUseHtml`(lib/documents-pay.ts).
 * 슬랙 버튼 처리(본인이 누르면 링크를 준다)는 `lib/leave-certificate-slack.ts` 에 따로 둔다 — 그쪽은 PDF 를 뽑지 않아
 * 이 파일(→ lib/pdf)을 끌어오지 않는다.
 *
 * **PDF 파일을 저장하지 않는다.** 발급 기록(`Document.meta`)에 문서 내용을 통째로 남기고, 다시 열 때마다 그 기록으로
 * 같은 문서를 다시 만든다(서버리스에는 쓸 수 있는 경로가 없다). 그래서 발급 뒤에 휴가 기록·직원 정보가 바뀌어도
 * 이미 발급한 확인서의 내용은 그대로다. 회사 정보·인감만 그때그때 설정에서 읽는다.
 */

import { prisma } from "./db";
import { htmlToPdf } from "./pdf";
import { countPdfPages } from "./pdf-seam";
import { getCompany } from "./repo";
import { certLeaveUseHtml } from "./documents-pay";
import { buildLeaveCalendar } from "./leave-calendar";
import { listHolidays } from "./holiday-service";
import { kstTodayYmd } from "./format";
import { postMessage, slackConfigured, slackErrorHint } from "./slack";
import {
  LEAVE_CERT_DOC_TYPE,
  LEAVE_CERT_LABEL,
  buildLeaveCertSnapshot,
  certDaysOf,
  leaveCertDmBlocks,
  leaveCertDmText,
  leaveCertFilename,
  leaveCertInputError,
  leaveCertSerial,
  leaveCertSlackPlan,
  pickCertDays,
  readLeaveCertSnapshot,
  type LeaveCertDay,
  type LeaveCertEmployee,
  type LeaveCertPick,
  type LeaveCertSlackResult,
  type LeaveCertSnapshot,
} from "./leave-certificate";

const ymdOf = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** 본인용 링크를 서명할 수 있는가 — 슬랙 버튼(lib/leave-certificate-slack.ts)·링크 라우트와 같은 조건 */
export function leaveCertLinkReady(): boolean {
  return (process.env.SESSION_SECRET?.trim() ?? "").length >= 32;
}

export interface LeaveCertSource {
  employee: LeaveCertEmployee & { id: number; slackUserId: string | null };
  /** KST 오늘 */
  today: string;
  /** 확인서에 넣을 수 있는 휴가일과 넣을 수 없는 휴가일(까닭과 함께) — 최근 날짜부터 */
  days: LeaveCertDay[];
}

/**
 * 한 직원의 휴가 사용 기록 → 확인서에 넣을 수 있는 휴가일.
 *
 * **연차 달력과 같은 함수로 만든다**(`buildLeaveCalendar`) — 신청서는 근무일로 펼치고, 원장은 신청서에 매이지 않은 줄만.
 * 다만 원장은 **사용(`USE`)으로 적힌 줄만** 읽는다. 달력은 (−)로 적힌 줄을 모두 그리지만, 조정(ADJUST −)은 잔여를
 * 맞추려고 넣은 숫자이지 '그날 휴가를 썼다' 는 기록이 아니다 — 회사 이름으로 확인해 줄 수 없다.
 */
export async function leaveCertSource(employeeId: number): Promise<LeaveCertSource | null> {
  const emp = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true,
      name: true,
      birth: true,
      department: true,
      position: true,
      hireDate: true,
      resignDate: true,
      slackUserId: true,
    },
  });
  if (!emp) return null;

  const [requests, txns, holidays] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: { employeeId },
      select: { id: true, startDate: true, endDate: true, days: true, leaveType: true, status: true, reason: true },
    }),
    prisma.leaveTransaction.findMany({
      where: { employeeId, type: "USE", requestId: null, days: { lt: 0 } },
      select: { id: true, date: true, days: true, category: true, note: true },
    }),
    listHolidays(),
  ]);

  const who = { employeeId: emp.id, name: emp.name, department: emp.department };
  const calendar = buildLeaveCalendar({
    requests: requests.map((r) => ({
      ...who,
      id: r.id,
      startDate: ymdOf(r.startDate)!,
      endDate: ymdOf(r.endDate)!,
      days: r.days,
      leaveType: r.leaveType,
      status: r.status,
      reason: r.reason,
    })),
    txns: txns.map((t) => ({
      ...who,
      id: t.id,
      date: ymdOf(t.date)!,
      days: t.days,
      category: (t as any).category ?? "STATUTORY",
      note: t.note,
      requestId: null,
    })),
    holidays: holidays.map((h) => h.date),
  });

  const today = kstTodayYmd();
  return {
    employee: {
      id: emp.id,
      name: emp.name,
      birth: emp.birth ?? null,
      department: emp.department ?? null,
      position: emp.position ?? null,
      hireDate: ymdOf(emp.hireDate),
      resignDate: ymdOf(emp.resignDate),
      slackUserId: emp.slackUserId ?? null,
    },
    today,
    days: certDaysOf(calendar, { today, requestDays: Object.fromEntries(requests.map((r) => [r.id, r.days])) }),
  };
}

export interface IssuedLeaveCert {
  id: number;
  /** 발급 시각(ISO) */
  issuedAt: string;
  snapshot: LeaveCertSnapshot;
}

/** 그 직원에게 발급한 확인서 — 최근 것부터. 기록을 못 읽는 것은 뺀다 */
export async function issuedLeaveCerts(employeeId: number, take = 5): Promise<IssuedLeaveCert[]> {
  const rows = await prisma.document.findMany({
    where: { employeeId, type: LEAVE_CERT_DOC_TYPE },
    orderBy: { id: "desc" },
    take,
  });
  const out: IssuedLeaveCert[] = [];
  for (const r of rows) {
    const snapshot = readLeaveCertSnapshot(r.meta);
    if (snapshot) out.push({ id: r.id, issuedAt: r.createdAt.toISOString(), snapshot });
  }
  return out;
}

async function renderLeaveCert(snapshot: LeaveCertSnapshot): Promise<Buffer> {
  const company = await getCompany();
  // 한 장짜리 서류다 — 살짝 넘치면 서명란(인감)만 다음 장으로 밀리므로 한 단계 줄여 담는다
  return htmlToPdf(certLeaveUseHtml({ snapshot, company }), { fitPages: 1 });
}

/** 발급 실패 — 화면에 그대로 보여 줄 말을 담는다(입력을 고치면 되는 종류) */
export class LeaveCertError extends Error {}

/** 본인 DM 이 안 갔을 때 — 무엇을 보면 되는지. 계정을 못 찾은 경우(퇴사로 비활성화 · 연동이 다른 계정)를 따로 풀어 준다 */
function dmFailHint(error?: string): string {
  if (error === "channel_not_found" || error === "user_not_found" || error === "users_not_found" || error === "user_disabled")
    return "그 직원의 슬랙 계정을 찾지 못했습니다(비활성화되었거나 연동된 계정이 맞지 않습니다).";
  return `${slackErrorHint(error)}${error ? ` (${error})` : ""}`;
}

/**
 * 발급.
 *
 * 화면이 보내는 것은 **열쇠(어느 기록인가)·반차 사용시간·제출처·용도**뿐이고, 날짜·종류·일수는 여기서 기록을 다시 읽어
 * 정한다(`pickCertDays`). 순서는 **발급 기록 → PDF → 슬랙 안내**다:
 *  · 발급번호가 발급 기록의 번호라 기록을 먼저 만든다. PDF 를 못 만들면 그 기록을 지운다(발급되지 않은 번호가 이력에 남지 않게).
 *  · 슬랙 안내는 PDF 가 만들어진 **뒤에** 보낸다 — 문서가 안 만들어졌는데 '발급되었습니다' 가 가면 안 된다.
 *    안내 실패가 발급을 되돌리지 않는다(관리자 손에 PDF 가 있다 — 결과로 알린다).
 */
export async function issueLeaveCert(input: {
  employeeId: number;
  picks: LeaveCertPick[];
  submitTo?: unknown;
  purpose?: unknown;
  /** 본인 슬랙 DM 으로 안내를 보낼 것인가 */
  notifySlack?: boolean;
  issuedBy?: string | null;
}): Promise<{
  pdf: Buffer;
  filename: string;
  documentId: number;
  snapshot: LeaveCertSnapshot;
  employeeName: string;
  slack: LeaveCertSlackResult;
}> {
  const src = await leaveCertSource(input.employeeId);
  if (!src) throw new LeaveCertError("직원을 찾지 못했습니다.");

  const picks = Array.isArray(input.picks) ? input.picks : [];
  const basic = leaveCertInputError({
    count: new Set(picks.map((p) => p.key)).size,
    submitTo: input.submitTo,
    purpose: input.purpose,
  });
  if (basic) throw new LeaveCertError(basic);
  const picked = pickCertDays(src.days, picks);
  if (!picked.ok) throw new LeaveCertError(picked.error);

  const { id: employeeId, slackUserId, ...employee } = src.employee;
  const issueDate = src.today;

  const doc = await prisma.document.create({
    data: { employeeId, type: LEAVE_CERT_DOC_TYPE, title: `${LEAVE_CERT_LABEL} - ${employee.name}`, filePath: null, meta: "{}" },
  });
  const discard = () => prisma.document.delete({ where: { id: doc.id } }).catch(() => {});

  const snapshot = buildLeaveCertSnapshot({
    employee,
    picked: picked.days,
    submitTo: input.submitTo,
    purpose: input.purpose,
    serial: leaveCertSerial(issueDate, doc.id),
    issueDate,
  });

  let pdf: Buffer;
  let pages: number;
  try {
    await prisma.document.update({
      where: { id: doc.id },
      data: {
        title: `${snapshot.title} - ${employee.name}`,
        meta: JSON.stringify({ ...snapshot, issuedBy: input.issuedBy ?? null }),
      },
    });
    pdf = await renderLeaveCert(snapshot);
    pages = countPdfPages(pdf);
  } catch (e: any) {
    await discard();
    console.error("[leave-cert] 발급 실패:", e?.message);
    throw new Error("확인서 PDF 를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요 — 발급 기록은 남지 않았습니다.");
  }
  // **확인서는 한 장이어야 한다** — 넘치면 인감이 찍히는 서명란만 다음 장으로 가서, 사용 내역이 적힌 장에는 회사의 날인이
  // 없는 서류가 된다. 줄 수 상한(LEAVE_CERT_MAX_ROWS)이 먼저 거르지만 그 숫자는 실측한 어림이라, 만든 것을 한 번 더 본다.
  if (pages > 1) {
    await discard();
    throw new LeaveCertError(
      "고른 내용이 한 장에 담기지 않습니다(인감이 찍히는 서명란이 다음 장으로 넘어갑니다). 휴가일을 나눠 발급해 주세요 — 발급 기록은 남지 않았습니다."
    );
  }

  const plan = leaveCertSlackPlan({
    notify: input.notifySlack === true,
    slackUserId,
    configured: slackConfigured(),
    linkReady: leaveCertLinkReady(),
  });
  let slack: LeaveCertSlackResult;
  if (plan !== "SEND") slack = { status: plan };
  else {
    try {
      const r: any = await postMessage(slackUserId!, leaveCertDmText(snapshot), leaveCertDmBlocks(snapshot, doc.id));
      slack = r?.ok ? { status: "SENT" } : { status: "FAILED", hint: dmFailHint(r?.error) };
    } catch (e: any) {
      console.error("[leave-cert] 슬랙 안내 실패:", e?.message);
      slack = { status: "FAILED", hint: "슬랙에 연결하지 못했습니다." };
    }
  }

  return { pdf, filename: leaveCertFilename(snapshot), documentId: doc.id, snapshot, employeeName: employee.name, slack };
}

/**
 * 이미 발급한 확인서를 다시 만든다 — 발급 기록의 내용 그대로.
 * 기록이 없거나 확인서의 기록이 아니면 null.
 */
export async function leaveCertPdf(
  documentId: number
): Promise<{ pdf: Buffer; filename: string; snapshot: LeaveCertSnapshot } | null> {
  if (!Number.isSafeInteger(documentId) || documentId <= 0) return null;
  const doc = await prisma.document.findUnique({ where: { id: documentId }, select: { type: true, meta: true } });
  if (!doc || doc.type !== LEAVE_CERT_DOC_TYPE) return null;
  const snapshot = readLeaveCertSnapshot(doc.meta);
  if (!snapshot) return null;
  return { pdf: await renderLeaveCert(snapshot), filename: leaveCertFilename(snapshot), snapshot };
}

/**
 * 확인서의 주인(그 직원의 슬랙 계정)인가 — 본인용 링크가 **PDF 를 만들기 전에** 본다.
 * 발급 기록이 없거나, 확인서가 아니거나, 직원이 지워졌거나 슬랙 연동이 풀렸으면 false.
 */
export async function leaveCertOwnedBy(documentId: number, slackUserId: string): Promise<boolean> {
  if (!Number.isSafeInteger(documentId) || documentId <= 0 || !slackUserId) return false;
  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    select: { type: true, employee: { select: { slackUserId: true } } },
  });
  return !!doc && doc.type === LEAVE_CERT_DOC_TYPE && doc.employee?.slackUserId === slackUserId;
}
