import { currentHrUser, isAuthed } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { pdfResponse } from "@/lib/doc-service";
import { getCompany } from "@/lib/repo";
import { slackConfigured } from "@/lib/slack";
import {
  LeaveCertError,
  issueLeaveCert,
  issuedLeaveCerts,
  leaveCertLinkReady,
  leaveCertPdf,
  leaveCertSource,
} from "@/lib/leave-certificate-service";
import { LEAVE_CERT_LABEL, leaveCertSlackNotice, leaveCertSlackPlan, type LeaveCertPick } from "@/lib/leave-certificate";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const plain = (msg: string, status: number) =>
  new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

const idOf = (v: unknown) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/**
 * 휴가 사용 확인서(연차·반차 사용 증빙) — 관리자 발급.
 *
 *  · `GET ?employeeId=` — 그 직원의 휴가 사용 기록 가운데 **확인서에 넣을 수 있는 날**(넣을 수 없는 날은 까닭과 함께)과
 *    최근 발급 내역, 슬랙 안내를 보낼 수 있는지, 법인 인감이 등록돼 있는지.
 *  · `GET ?id=` — 이미 발급한 확인서를 다시 연다(발급 기록의 내용 그대로. 발급번호도 같다).
 *  · `POST` — 발급. 화면은 **어느 기록인지(열쇠)·반차 사용시간·제출처·용도**만 보내고 날짜·종류·일수는 서버가 기록에서
 *    다시 읽는다. PDF 를 돌려주고, 본인 슬랙 안내의 결과는 `X-Doc-Notice` 헤더(base64 JSON)에 싣는다.
 */
export async function GET(req: Request) {
  if (!(await isAuthed())) return plain("unauthorized", 401);
  const q = new URL(req.url).searchParams;

  if (q.has("id")) {
    const id = idOf(q.get("id"));
    try {
      const doc = id ? await leaveCertPdf(id) : null;
      if (!doc) return plain("발급 기록을 찾지 못했습니다.", 404);
      return pdfResponse(doc.pdf, doc.filename);
    } catch (e: any) {
      console.error("[leave-cert] 다시 열기 실패:", e?.message);
      return plain("PDF 를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.", 500);
    }
  }

  const employeeId = idOf(q.get("employeeId"));
  if (!employeeId) return plain("직원을 선택해 주세요.", 400);
  const src = await leaveCertSource(employeeId);
  if (!src) return plain("직원을 찾지 못했습니다.", 404);
  const [issued, company] = await Promise.all([issuedLeaveCerts(employeeId), getCompany()]);
  const { slackUserId, ...employee } = src.employee;
  return Response.json(
    {
      employee,
      today: src.today,
      days: src.days,
      issued: issued.map((d) => ({
        id: d.id,
        issuedAt: d.issuedAt,
        serial: d.snapshot.serial,
        title: d.snapshot.title,
        totalsLabel: d.snapshot.totalsLabel,
        submitTo: d.snapshot.submitTo,
        purpose: d.snapshot.purpose,
        rows: d.snapshot.rows,
      })),
      // 본인 슬랙 안내를 보낼 수 있는가 — 발급할 때와 같은 판정(SEND 가 아니면 까닭)
      slack: leaveCertSlackPlan({
        notify: true,
        slackUserId,
        configured: slackConfigured(),
        linkReady: leaveCertLinkReady(),
      }),
      stamp: !!company.stamp,
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function POST(req: Request) {
  const me = await currentHrUser();
  if (!me) return plain("unauthorized", 401);
  let b: any;
  try {
    b = await req.json();
  } catch {
    return plain("요청을 읽지 못했습니다.", 400);
  }
  const employeeId = idOf(b?.employeeId);
  if (!employeeId) return plain("직원을 선택해 주세요.", 400);
  if (!Array.isArray(b?.items)) return plain("확인서에 넣을 휴가 사용일을 골라 주세요.", 400);
  const picks: LeaveCertPick[] = [];
  for (const it of b.items) {
    if (!it || typeof it.key !== "string" || it.key.length > 80) return plain("고른 휴가 기록을 읽지 못했습니다.", 400);
    if (it.time != null && typeof it.time !== "string") return plain("반차 사용시간을 확인해 주세요.", 400);
    picks.push({ key: it.key, ...(it.time != null ? { time: it.time } : {}) });
  }

  try {
    const r = await issueLeaveCert({
      employeeId,
      picks,
      submitTo: b.submitTo,
      purpose: b.purpose,
      notifySlack: b.notifySlack === true,
      issuedBy: me.name,
    });
    await logActivity({
      action: "DOC_ISSUE",
      actorName: me.name,
      employeeId,
      target: r.filename,
      summary: `${LEAVE_CERT_LABEL}를 발급했습니다 — ${r.employeeName} · ${r.snapshot.totalsLabel} · 발급번호 ${r.snapshot.serial}${
        r.slack.status === "SENT" ? " · 본인 슬랙 안내" : ""
      }`,
      meta: {
        documentId: r.documentId,
        serial: r.snapshot.serial,
        items: r.snapshot.items,
        submitTo: r.snapshot.submitTo,
        purpose: r.snapshot.purpose,
        slack: r.slack.status,
      },
    });
    const res = pdfResponse(r.pdf, r.filename);
    const notice = {
      documentId: r.documentId,
      serial: r.snapshot.serial,
      slack: r.slack.status,
      message: leaveCertSlackNotice(r.slack, r.employeeName),
    };
    // 헤더는 ASCII 만 실을 수 있다 — UTF-8 JSON 을 base64 로 감싼다(푸는 쪽은 decodeHeaderJson)
    res.headers.set("X-Doc-Notice", Buffer.from(JSON.stringify(notice), "utf8").toString("base64"));
    return res;
  } catch (e: any) {
    if (e instanceof LeaveCertError) return plain(e.message, 400);
    console.error("[leave-cert] 발급 오류:", e?.message);
    return plain(e?.message || "확인서를 발급하지 못했습니다.", 500);
  }
}
