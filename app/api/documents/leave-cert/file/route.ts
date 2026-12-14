import { pdfResponse } from "@/lib/doc-service";
import { verifyDocToken, LEAVE_CERT_TOKEN_SCOPE } from "@/lib/vacation-token";
import { leaveCertOwnedBy, leaveCertPdf } from "@/lib/leave-certificate-service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * 휴가 사용 확인서 — **직원 본인이 받는 길**. 슬랙 DM 의 *확인서 받기* 가 본인에게 준 15분짜리 서명 링크다.
 *
 * 직원은 HR 웹에 로그인하지 않으므로(관리자 로그인은 경영지원 전용) 로그인 대신 토큰을 본다. 토큰만 믿지 않고
 * **발급 기록의 주인이 그 슬랙 사용자인지 DB 에서 다시 대조**한다 — 그 사이 슬랙 연동이 풀렸거나 직원이 지워졌으면 열리지 않는다.
 * 문서는 발급 기록의 내용으로 다시 만든다(슬랙에도 서버에도 PDF 파일을 두지 않는다).
 */
export async function GET(req: Request) {
  const deny = (msg: string, status = 403) =>
    new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const secret = process.env.SESSION_SECRET?.trim() ?? "";
  const t = new URL(req.url).searchParams.get("t");
  const claims = secret.length >= 32 ? verifyDocToken(t, secret, Date.now(), LEAVE_CERT_TOKEN_SCOPE) : null;
  if (!claims) return deny("링크가 만료되었거나 올바르지 않습니다. 슬랙 DM 의 '확인서 받기' 버튼을 다시 눌러 주세요.");
  if (!(await leaveCertOwnedBy(claims.sid, claims.u))) return deny("본인에게 발급된 확인서만 열 수 있습니다.");
  try {
    const doc = await leaveCertPdf(claims.sid);
    if (!doc) return deny("확인서 기록을 찾지 못했습니다. 담당자에게 다시 발급을 요청해 주세요.", 404);
    return pdfResponse(doc.pdf, doc.filename);
  } catch {
    return deny("PDF 를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.", 500);
  }
}
