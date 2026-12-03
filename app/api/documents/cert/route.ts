import { isAuthed } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { genCertificate, pdfResponse } from "@/lib/doc-service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
  if (!(await isAuthed())) return new Response("unauthorized", { status: 401 });
  try {
    const { employeeId, type, purpose, reason } = await req.json();
    if(!Number.isSafeInteger(Number(employeeId)) || Number(employeeId)<=0)return new Response('직원을 선택해 주세요.',{status:400});
    if(type!=='CERT_EMPLOYMENT' && type!=='CERT_CAREER' && type!=='CERT_RETIREMENT' && type!=='CERT_RELEASE')return new Response('invalid type',{status:400});
    if((purpose!=null && (typeof purpose!=='string' || purpose.length>300)) || (reason!=null && (typeof reason!=='string' || reason.length>800)))return new Response('입력 내용을 확인해 주세요.',{status:400});
    const { pdf, filename } = await genCertificate(Number(employeeId), type, { purpose, reason });
    await logActivity({ action: "DOC_ISSUE", target: filename, summary: `증명서를 발급했습니다 — ${filename}` });
    return pdfResponse(pdf, filename);
  } catch (e: any) {
    return new Response(e.message, { status: 400 });
  }
}
