import { isAuthed } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { genBizIncomeConfirm, pdfResponse } from "@/lib/doc-service";
import { isBizIncomeConfirmVariant, BIZ_INCOME_CONFIRM_LABEL } from "@/lib/insured-wage";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * 사업소득세(3.3%) 신청 확인서 발급 — 계약 중 재확인(`RECONFIRM`, 기본) / 입사 시 양식(`INITIAL`) /
 * 계약 종료 시(`FINAL` — 퇴사(예정)일이 있을 때만, v1.76.0).
 * 3.3% 근로계약자가 아니거나(위탁 제외) 계약 종료 시인데 퇴사(예정)일이 없으면 서버가 거절한다(화면도 같은 판정).
 */
export async function POST(req: Request) {
  if (!(await isAuthed())) return new Response("unauthorized", { status: 401 });
  const { employeeId, variant = "RECONFIRM" } = await req.json();
  if (!isBizIncomeConfirmVariant(variant)) return new Response("invalid variant", { status: 400 });
  try {
    const { pdf, filename } = await genBizIncomeConfirm(Number(employeeId), variant);
    await logActivity({
      action: "DOC_ISSUE",
      employeeId: Number(employeeId) || undefined,
      target: filename,
      summary: `${BIZ_INCOME_CONFIRM_LABEL[variant]}를 발급했습니다 — ${filename}`,
      meta: { variant },
    });
    return pdfResponse(pdf, filename);
  } catch (e: any) {
    return new Response(e.message, { status: 400 });
  }
}
