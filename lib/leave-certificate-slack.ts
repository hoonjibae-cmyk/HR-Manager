/**
 * 휴가 사용 확인서 — 본인 슬랙 DM 의 *확인서 받기* 버튼.
 *
 * 발급할 때 본인에게 버튼이 달린 DM 이 가고(lib/leave-certificate-service.ts), 본인이 누르면 **15분짜리 본인 전용 링크**를
 * 그 대화방으로 보낸다. PDF 는 슬랙에 올리지 않고 우리 서버가 그 링크에서 내준다(`/api/documents/leave-cert/file`) —
 * 앱 권한을 더하지 않아도 되고(`chat:write` 만 쓴다) 개인정보가 든 문서가 슬랙에 남지 않는다.
 * 방학 신청 문서의 *문서 받기* 와 같은 방식이다(lib/vacation-slack-handlers.ts 의 `vac_doc`).
 *
 * ⚠ 이 파일은 PDF 를 뽑지 않는다 — `lib/leave-certificate-service` (→ lib/pdf)를 import 하지 않는다.
 * 슬랙 인터랙티비티 라우트는 크로미움을 싣지 않는 함수다(next.config.js).
 */

import { waitUntil } from "@vercel/functions";
import { prisma } from "./db";
import { slackCall } from "./slack";
import { signDocToken, LEAVE_CERT_TOKEN_SCOPE } from "./vacation-token";
import { LEAVE_CERT_ACTION, LEAVE_CERT_DOC_TYPE, leaveCertLinkText, readLeaveCertSnapshot } from "./leave-certificate";

const ok = () => new Response("", { status: 200 });

/** 본인용 링크 — 토큰에는 발급 기록 번호와 슬랙 사용자만 들어간다(문서 내용은 없다) */
export function leaveCertFileUrl(origin: string, documentId: number, slackUserId: string, secret: string): string {
  const token = signDocToken({ sid: documentId, u: slackUserId }, secret, Date.now(), LEAVE_CERT_TOKEN_SCOPE);
  return `${origin}/api/documents/leave-cert/file?t=${encodeURIComponent(token)}`;
}

async function sendLink(documentId: number, userId: string, origin: string): Promise<void> {
  const say = (text: string) =>
    slackCall("chat.postMessage", { channel: userId, text, unfurl_links: false, unfurl_media: false });

  const doc =
    Number.isSafeInteger(documentId) && documentId > 0
      ? await prisma.document.findUnique({
          where: { id: documentId },
          select: { id: true, type: true, meta: true, employee: { select: { slackUserId: true } } },
        })
      : null;
  // 버튼은 본인 DM 에만 있지만 누른 사람을 다시 본다 — 발급 기록의 주인(그 직원의 슬랙 계정)이어야 한다
  if (!doc || doc.type !== LEAVE_CERT_DOC_TYPE || doc.employee?.slackUserId !== userId) {
    await say("본인에게 발급된 확인서만 받을 수 있습니다.");
    return;
  }
  const snapshot = readLeaveCertSnapshot(doc.meta);
  if (!snapshot) {
    await say("확인서 기록을 찾지 못했습니다. 담당자에게 다시 발급을 요청해 주세요.");
    return;
  }
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    await say("문서 링크를 만들 수 없습니다(서버 설정 필요). 담당자에게 문의해 주세요.");
    return;
  }
  await say(leaveCertLinkText(snapshot, leaveCertFileUrl(origin, doc.id, userId, secret)));
}

/**
 * 슬랙 버튼 처리 — 이 버튼이 아니면 null(다음 처리기로 넘긴다).
 *
 * **바로 답하고 일은 뒤에서 한다**(`waitUntil`) — 슬랙은 3초 안에 답이 없으면 버튼 옆에 경고를 띄우는데,
 * 콜드 스타트에 조회와 발송까지 얹으면 넘길 수 있다.
 */
export function handleLeaveCertAction(payload: any, origin: string): Response | null {
  const action = payload?.actions?.[0];
  if (!action || action.action_id !== LEAVE_CERT_ACTION) return null;
  const userId = String(payload.user?.id ?? "");
  if (!userId) return ok();
  waitUntil(
    sendLink(Number(action.value), userId, origin).catch(async (e) => {
      console.error("[leave-cert] 슬랙 버튼 처리 실패:", e?.message);
      await slackCall("chat.postMessage", {
        channel: userId,
        text: "확인서 링크를 만들지 못했습니다. 잠시 뒤 버튼을 다시 눌러 주세요.",
      }).catch(() => {});
    })
  );
  return ok();
}
