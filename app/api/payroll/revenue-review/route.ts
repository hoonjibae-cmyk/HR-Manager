import { NextResponse } from 'next/server';
import { currentHrUser } from '@/lib/auth';
import { z } from 'zod';
import { openRevenueReview, saveRevenueReview, revenueTeacherStatuses, revenueRowsSchema, calculateRevenueReview } from '@/lib/student-card-revenue';
export const dynamic='force-dynamic';
export const maxDuration=120;
const period=z.object({year:z.number().int().min(2000).max(2100),month:z.number().int().min(1).max(12)});
const target=period.extend({employeeId:z.number().int().positive()});
export async function GET(req:Request) {
  if(!await currentHrUser()) return NextResponse.json({error:'unauthorized'},{status:401});
  const p=new URL(req.url).searchParams, parsed=period.safeParse({year:Number(p.get('year')),month:Number(p.get('month'))});
  if(!parsed.success) return NextResponse.json({error:'조회월을 확인해 주세요.'},{status:400});
  try {return NextResponse.json({teachers:await revenueTeacherStatuses(parsed.data.year,parsed.data.month)});}
  catch {return NextResponse.json({error:'매출 확인 상태를 불러오지 못했습니다.'},{status:503});}
}
export async function POST(req:Request) {
  const user=await currentHrUser(); if(!user) return NextResponse.json({error:'unauthorized'},{status:401});
  const raw=await req.text(); if(Buffer.byteLength(raw)>1500000) return NextResponse.json({error:'자료가 너무 큽니다.'},{status:413});
  let data:any; try{data=JSON.parse(raw);} catch{return NextResponse.json({error:'JSON 자료가 필요합니다.'},{status:400});}
  const parsed=target.safeParse(data);
  if(!parsed.success) return NextResponse.json({error:'선생님과 조회월을 확인해 주세요.'},{status:400});
  try {
    if(data.action==='open' || data.action==='refresh') return NextResponse.json(await openRevenueReview(parsed.data.employeeId,parsed.data.year,parsed.data.month,data.action==='refresh',user.name));
    if(data.action==='calculate' && Number.isInteger(data.version)) {
      await calculateRevenueReview(parsed.data.employeeId,parsed.data.year,parsed.data.month,data.version);return NextResponse.json({ok:true});
    }
    const rows=revenueRowsSchema.safeParse(data.rows);
    if(!['save','finalize'].includes(data.action) || !rows.success || !Number.isInteger(data.version) || data.version<1)
      return NextResponse.json({error:'검토할 학생·금액·확인 상태를 확인해 주세요.'},{status:400});
    return NextResponse.json(await saveRevenueReview({...parsed.data,version:data.version,rows:rows.data,final:data.action==='finalize',actor:user.name}));
  } catch(error:any) { const status=error.status || 503; return NextResponse.json({error:status<500?error.message:'매출 자료 처리 중 오류가 발생했습니다. 저장 상태를 확인한 뒤 다시 시도해 주세요.'},{status}); }
}
