import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { prisma } from './db';
import { directoryApiKey } from './directory-api-auth';
import { incentiveEligibility, incentiveSourceHash, revenueContractHash, sourceRoster, type StudentCardIncentivePayload } from './student-card-incentive';
import { revenueReviewReady } from './student-card-revenue-state';
import { studentWeight } from './incentive';
import { runPayrollMonth } from './payroll-service';
import { logActivity } from './activity';
import { isRevenueRowReviewed,revenueRowNeedsNote,normalizeZeroSessionReviews } from './revenue-review-rows';

const fail = (status: number, message: string) => Object.assign(new Error(message),{status});
const employeeSelect = { id:true,name:true,hireDate:true,resignDate:true,contracts:{where:{status:{not:'DRAFT'}}} } as const;
const rowSchema = z.object({ studentId:z.number().int().positive(), amount:z.number().int().min(0).max(100000000),
  note:z.string().trim().max(2000), reviewed:z.boolean() }).strict();
export const revenueRowsSchema = z.array(rowSchema).min(1).max(2000);
export type RevenueRowEdit = z.infer<typeof rowSchema>;

export function validateRevenueRows(source: any, rows: RevenueRowEdit[], final: boolean) {
  if(!revenueRowsSchema.safeParse(rows).success) throw fail(400,'학생별 매출액·비고·확인 상태를 확인해 주세요.');
  if(rows.reduce((n,r)=>n+r.amount,0)>2147483647) throw fail(400,'산정 매출 합계가 저장 가능한 금액을 초과했습니다. 입력 금액을 확인해 주세요.');
  if (new Set(rows.map(r=>r.studentId)).size !== rows.length || rows.length !== source.rows.length
    || rows.some(r=>!source.rows.some((s: any)=>s.studentId===r.studentId))) throw fail(400,'확인 명단과 매출 입력 명단이 다릅니다.');
  if (final && rows.some(r=>!isRevenueRowReviewed(source.rows.find((s:any)=>s.studentId===r.studentId),r)))
    throw fail(400,'확인 대상 학생을 검토한 뒤 최종확정해 주세요.');
  if (final && rows.some(r=>{
    const s=source.rows.find((s: any)=>s.studentId===r.studentId);
    return revenueRowNeedsNote(s,r) && !r.note.trim();
  })) throw fail(400,'수동 배분 또는 제안 금액을 수정한 학생의 비고를 입력해 주세요.');
}

export async function fetchStudentCardRevenue(receipt: any, fetcher = fetch) {
  const base = process.env.STUDENT_CARD_URL || 'https://card.yussam.com';
  const url = new URL('/api/integrations/hr-incentive/revenue',base);
  if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && ['localhost','127.0.0.1'].includes(url.hostname))) throw fail(503,'학생카드 연결 주소를 확인해 주세요.');
  const key = directoryApiKey('student-card');
  if (!key) throw fail(503,'학생카드 연동 키가 설정되지 않았습니다.');
  const body = JSON.stringify({month:`${receipt.year}-${String(receipt.month).padStart(2,'0')}`,teacher:receipt.snapshot.teacher,
    requestId:receipt.requestId,sourceHash:receipt.sourceHash});
  const timestamp = String(Date.now());
  const signature = createHmac('sha256',key).update(`POST\n${url.pathname}\n${timestamp}\n${body}`).digest('hex');
  const res = await fetcher(url,{method:'POST',body,headers:{'content-type':'application/json','x-hr-timestamp':timestamp,'x-hr-signature':signature},
    cache:'no-store',redirect:'error',signal:AbortSignal.timeout(55_000)});
  const data = await res.json().catch(()=>null);
  if (!res.ok || data?.ok !== true) throw fail(res.status >=400 && res.status<500 ? res.status:502,String(data?.error || '학생카드 수납 자료를 불러오지 못했습니다.').slice(0,300));
  if (data.requestId!==receipt.requestId || data.sourceHash!==receipt.sourceHash || !/^[a-f0-9]{64}$/.test(data.financeHash || '')
    || !Array.isArray(data.rows) || incentiveSourceHash(data.rows)!==data.financeHash || data.rows.length!==receipt.snapshot.students.length
    || new Set(data.rows.map((r: any)=>r.studentId)).size!==data.rows.length
    || data.rows.some((r: any)=>!receipt.snapshot.students.some((s: any)=>s.studentId===r.studentId)
      || r.suggestedRevenue!==null && (!Number.isSafeInteger(r.suggestedRevenue) || r.suggestedRevenue<0)))
    throw fail(502,'학생카드가 다른 명단 또는 올바르지 않은 매출 자료를 반환했습니다.');
  return data;
}

async function context(db: any, employeeId: number,year: number,month: number) {
  const where = {employeeId_year_month:{employeeId,year,month}};
  const [employee,receipt,payroll,review] = await Promise.all([
    db.employee.findUnique({where:{id:employeeId},select:employeeSelect}),db.studentCardIncentiveReview.findUnique({where}),
    db.payrollRecord.findUnique({where,select:{status:true}}),db.studentCardRevenueReview.findUnique({where}),
  ]);
  const check = incentiveEligibility(employee,year,month);
  if (check.kind!=='REVENUE') throw fail(422,check.reason || '조회월의 매출 기준 인센티브 계약이 아닙니다.');
  if (!receipt) throw fail(409,'학생카드의 부원장 확인 자료를 먼저 전송해 주세요.');
  return {where,employee,receipt,payroll,review,check,contractHash:revenueContractHash(check.contract)};
}

export async function revenueTeacherStatuses(year: number,month: number,db: any=prisma) {
  const [employees,receipts,reviews,payrolls] = await Promise.all([
    db.employee.findMany({select:employeeSelect}),db.studentCardIncentiveReview.findMany({where:{year,month}}),
    db.studentCardRevenueReview.findMany({where:{year,month}}),db.payrollRecord.findMany({where:{year,month},select:{employeeId:true,status:true}}),
  ]);
  return employees.flatMap((employee: any)=>{
    const check=incentiveEligibility(employee,year,month); if(check.kind!=='REVENUE') return [];
    const receipt=receipts.find((r: any)=>r.employeeId===employee.id), review=reviews.find((r: any)=>r.employeeId===employee.id);
    const ready=revenueReviewReady(receipt,review,revenueContractHash(check.contract));
    return [{employeeId:employee.id,name:employee.name,hasReceipt:!!receipt,finalized:ready,calculated:ready && !!review.calculatedAt,
      locked:payrolls.some((r: any)=>r.employeeId===employee.id && r.status==='SENT'),
      reason:!receipt?'부원장 확인 자료 대기':ready?'매출 최종확정':'매출 검토·최종확정 필요'}];
  });
}

export async function openRevenueReview(employeeId: number,year: number,month: number,refresh: boolean,actor: string,
  {db=prisma as any,fetchSource=fetchStudentCardRevenue,audit=logActivity}={}) {
  const c=await context(db,employeeId,year,month);
  const source=await fetchSource(c.receipt);
  const changed=!!c.review && (c.review.financeHash!==source.financeHash || c.review.requestId!==c.receipt.requestId
    || c.review.sourceHash!==c.receipt.sourceHash || c.review.contractHash!==c.contractHash);
  let review=c.review;
  if ((!review || refresh) && !source.rosterStale && c.payroll?.status!=='SENT') {
    review=await db.$transaction(async(tx: any)=>{
      await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(71011::int, ${employeeId}::int)`;
      const latest=await context(tx,employeeId,year,month);
      if(latest.receipt.requestId!==c.receipt.requestId || latest.receipt.sourceHash!==c.receipt.sourceHash || latest.contractHash!==c.contractHash)
        throw fail(409,'조회 중 확인 자료 또는 계약이 변경되었습니다. 다시 열어 주세요.');
      if(latest.payroll?.status==='SENT') throw fail(409,'이미 명세서를 발송한 월입니다.');
      if((latest.review?.version || 0)!==(c.review?.version || 0)) throw fail(409,'다른 사용자가 검토 자료를 변경했습니다. 다시 열어 주세요.');
      const data={requestId:c.receipt.requestId,sourceHash:c.receipt.sourceHash,financeHash:source.financeHash,contractHash:c.contractHash,
        sourceSnapshot:source,rows:normalizeZeroSessionReviews(source,source.rows.map((r: any)=>({studentId:r.studentId,amount:r.suggestedRevenue ?? 0,note:'',reviewed:false}))),
        status:'DRAFT',version:(latest.review?.version || 0)+1,finalizedBy:null,finalizedAt:null,calculatedAt:null,calculatingAt:null};
      return tx.studentCardRevenueReview.upsert({where:c.where,create:{...data,employeeId,year,month},update:data});
    });
    if (c.review) await audit({action:'PAYROLL_REVENUE_REVIEW',actor:'ADMIN',actorName:actor,employeeId,
      summary:`${year}-${month} 매출 검토 원본 새로 불러오기`,meta:{previous:c.review}});
  }
  const others=await db.studentCardRevenueReview.findMany({where:{year,month,status:'CONFIRMED',employeeId:{not:employeeId}},
    select:{employeeId:true,sourceSnapshot:true,rows:true}});
  // 기존 임시 검토에도 표시 기준을 적용한다. 금액·비고·버전과 확정 자료는 변경하지 않는다.
  const displayReview=review?.status==='DRAFT'?{...review,rows:normalizeZeroSessionReviews(review.sourceSnapshot,review.rows)}:review;
  return {review:displayReview,currentSource:source,needsRefresh:changed && !refresh,locked:c.payroll?.status==='SENT',
    teacher:c.employee.name,percent:c.check.contract.templateKey==='RATIO'?c.check.contract.ratioPercent:c.check.contract.incRevenuePercent,
    otherAllocations:others.flatMap((r: any)=>(Array.isArray(r.rows)?r.rows:[]).map((row: any)=>({studentId:row.studentId,amount:row.amount,
      teacher:r.sourceSnapshot?.teacher || '다른 담임',employeeId:r.employeeId}))) };
}

export async function saveRevenueReview(input:{employeeId:number;year:number;month:number;version:number;rows:RevenueRowEdit[];final:boolean;actor:string},
  {db=prisma as any,fetchSource=fetchStudentCardRevenue,calculate=runPayrollMonth,audit=logActivity}={}) {
  const {employeeId,year,month,rows:requestedRows,version,final,actor}=input;
  const c=await context(db,employeeId,year,month);
  if(!c.review) throw fail(409,'매출 검토 자료를 먼저 불러와 주세요.');
  const source=final ? await fetchSource(c.receipt) : c.review.sourceSnapshot;
  if(source.rosterStale) throw fail(409,'부원장 확인 후 명단이 변경되었습니다. 학생카드에서 다시 확인해 주세요.');
  if(c.review.requestId!==c.receipt.requestId || c.review.sourceHash!==c.receipt.sourceHash
    || c.review.financeHash!==source.financeHash || c.review.contractHash!==c.contractHash)
    throw fail(409,'명단·수납·수강료 기준 또는 계약이 변경되었습니다. 원본을 새로 불러와 다시 검토해 주세요.');
  validateRevenueRows(source,requestedRows,final);
  const rows=normalizeZeroSessionReviews(source,requestedRows);
  const saved=await db.$transaction(async(tx: any)=>{
    await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(71011::int, ${employeeId}::int)`;
    const latest=await context(tx,employeeId,year,month);
    if(latest.payroll?.status==='SENT') throw fail(409,'이미 명세서가 발송된 월입니다. 정정 절차를 먼저 진행해 주세요.');
    if(latest.receipt.requestId!==c.receipt.requestId || latest.receipt.sourceHash!==c.receipt.sourceHash
      || latest.contractHash!==c.contractHash || latest.review?.version!==version) throw fail(409,'다른 사용자가 자료를 변경했습니다. 다시 조회해 주세요.');
    if(latest.review.status==='CONFIRMED') throw fail(409,'확정된 자료입니다. 수정하려면 원본을 새로 불러와 검토를 시작해 주세요.');
    if(final) {
      const payload={snapshot:c.receipt.snapshot} as StudentCardIncentivePayload;
      const roster=sourceRoster(payload);
      await tx.incentiveStudent.deleteMany({where:{employeeId,year,month}});
      await tx.incentiveStudent.createMany({data:roster.map((s,i)=>({...s,employeeId,year,month,weight:studentWeight(s),
        revenue:rows.find(r=>r.studentId===c.receipt.snapshot.students[i].studentId)!.amount,sharePercent:null}))});
    }
    return tx.studentCardRevenueReview.update({where:c.where,data:{rows,version:version+1,status:final?'CONFIRMED':'DRAFT',
      ...(final?{finalizedBy:actor,finalizedAt:new Date(),calculatedAt:null}:{} )}});
  },{timeout:20000,maxWait:10000});
  await audit({action:'PAYROLL_REVENUE_REVIEW',actor:'ADMIN',actorName:actor,employeeId,
    summary:`${year}-${month} 매출 ${final?'최종확정':'검토 저장'} ${rows.reduce((n,r)=>n+r.amount,0).toLocaleString()}원`,
    meta:{requestId:c.receipt.requestId,version:saved.version,previousRows:c.review.rows,rows,financeHash:source.financeHash}});
  if(final) await calculateRevenueReview(employeeId,year,month,saved.version,{db,calculate});
  return {ok:true,review:await db.studentCardRevenueReview.findUnique({where:c.where})};
}

export async function calculateRevenueReview(employeeId:number,year:number,month:number,version:number,
  {db=prisma as any,calculate=runPayrollMonth}={}) {
  const c=await context(db,employeeId,year,month);
  if(!revenueReviewReady(c.receipt,c.review,c.contractHash) || c.review.version!==version) throw fail(409,'최종확정 자료가 변경되었습니다.');
  if(c.review.calculatedAt) return;
  const claim=await db.studentCardRevenueReview.updateMany({where:{employeeId,year,month,version,status:'CONFIRMED',calculatedAt:null,
    OR:[{calculatingAt:null},{calculatingAt:{lt:new Date(Date.now()-300000)}}]},data:{calculatingAt:new Date()}});
  if(claim.count!==1) throw fail(409,'급여 산정 중입니다. 잠시 후 다시 확인해 주세요.');
  try {
    const contract=c.check.contract;
    const inputs=contract.templateKey==='INCENTIVE' && contract.incScope!=='ACADEMY' && (contract.incPerStudent ?? 0)>0
      ? {[employeeId]:{studentUnits:c.receipt.units}} : {};
    const result=await calculate(year,month,inputs,[employeeId]);
    if(!result.records?.some(r=>r.employeeId===employeeId)) throw fail(409,'해당 선생님의 급여 기록이 생성되지 않았습니다. 조회월 재직·산정 대상을 확인한 뒤 급여 반영을 다시 시도해 주세요.');
    const latest=await context(db,employeeId,year,month);
    if(!revenueReviewReady(latest.receipt,latest.review,latest.contractHash) || latest.review.version!==version)
      throw fail(409,'산정 중 확인 자료가 변경되었습니다. 다시 검토해 주세요.');
    await db.studentCardRevenueReview.updateMany({where:{employeeId,year,month,version},data:{calculatedAt:new Date(),calculatingAt:null}});
    await db.studentCardIncentiveReview.updateMany({where:{requestId:c.receipt.requestId,sourceHash:c.receipt.sourceHash},data:{calculatedAt:new Date()}});
  } catch(error) {
    await db.studentCardRevenueReview.updateMany({where:{employeeId,year,month,version},data:{calculatingAt:null}}); throw error;
  }
}
