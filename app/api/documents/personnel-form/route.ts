import { isAuthed } from '@/lib/auth';
import { genPersonnelForm,pdfResponse } from '@/lib/doc-service';
import { personnelFormSchema } from '@/lib/personnel-forms';
import { logActivity } from '@/lib/activity';

export const dynamic='force-dynamic';
export const maxDuration=120;
export async function POST(req:Request) {
  if(!await isAuthed())return new Response('unauthorized',{status:401});
  try {
    const parsed=personnelFormSchema.safeParse(await req.json());
    if(!parsed.success)return new Response(parsed.error.issues[0]?.message || '입력 내용을 확인해 주세요.',{status:400});
    const {pdf,filename}=await genPersonnelForm(parsed.data);
    await logActivity({action:'DOC_ISSUE',target:filename,summary:`인사서류 양식을 출력했습니다 — ${filename}`});
    return pdfResponse(pdf,filename);
  }catch(e:any){return new Response(e.message || '문서를 생성하지 못했습니다.',{status:400});}
}
