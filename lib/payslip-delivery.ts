import type { Transporter } from 'nodemailer';
import { ymd } from './format';
import { payslipRecordHash,type PayslipMailKind,type PayslipHtmlGroup } from './payslip-documents';

interface MailGroup {
  kind:PayslipMailKind;payerName:string;gross:number;totalDeduct:number;net:number;
  nonCompete?:PayslipHtmlGroup['nonCompete'];
  attachments:{filename:string;content:Buffer}[];
}
interface MailBatch {groups:MailGroup[];recordHash:string;sourceHash:string}

export function payslipMailText(r:any,group:MailGroup) {
  const business=group.kind==='BUSINESS' || group.kind==='STANDARD' && r.incomeType==='FREELANCE';
  const title=group.kind==='NON_COMPETE'?'경업금지보상금 명세서':group.nonCompete?'근로소득·경업금지보상금 명세서':business?'사업소득 지급명세서':group.kind==='WAGE'?'임금명세서':'급여명세서';
  const fix=r.reissueCount>0;
  const attachmentLine=group.kind==='NON_COMPETE'?'경업금지보상금 명세서를 첨부합니다.':group.nonCompete?'근로소득 지급명세서와 경업금지보상금 명세서를 각각 별도 파일로 첨부합니다.':business?'사업소득 지급명세서와 산정 내역서를 첨부합니다.':group.kind==='WAGE'?'임금명세서와 보강 오버타임 산정 내역서를 첨부합니다.':'급여명세서를 첨부합니다.';
  const amounts=group.nonCompete
    ?`근로소득: ${group.nonCompete.main.gross.toLocaleString()}원\n경업금지보상금: ${group.nonCompete.compensation.gross.toLocaleString()}원\n근로소득 공제액: ${group.nonCompete.main.totalDeduct.toLocaleString()}원\n근로소득 차인지급액: ${group.nonCompete.main.net.toLocaleString()}원\n경업금지보상금 차인지급액: ${group.nonCompete.compensation.net.toLocaleString()}원\n차인지급액 합계: ${group.net.toLocaleString()}원`
    :`지급 구분: ${group.kind==='NON_COMPETE'?'경업금지보상금':business?'사업소득':'근로소득'}\n지급총액: ${group.gross.toLocaleString()}원\n${business?'원천징수액':'공제액'}: ${group.totalDeduct.toLocaleString()}원\n차인지급액: ${group.net.toLocaleString()}원`;
  return {
    subject:`${fix?'[정정] ':''}[${group.payerName}] ${r.year}년 ${r.month}월 ${title}`,
    text:`${r.employee.name}님, ${r.year}년 ${r.month}월 ${attachmentLine}\n`
      +(fix?`본 메일의 첨부 문서가 해당 지급처의 최종본이며 이전에 보낸 같은 지급처의 명세서를 대체합니다.\n${r.firstSentAt?`최초 발급일: ${ymd(r.firstSentAt)}\n`:''}`:'')
      +`\n${amounts}\n\n${group.payerName} 드림`,
  };
}

function sender(from:string,payerName:string) {
  const address=from.match(/<([^<>]+)>/)?.[1]?.trim() || from.trim();
  if(!/^[^\s@<>]+@[^\s@<>]+$/.test(address))throw new Error('발신 이메일 주소 설정을 확인해 주세요.');
  return {name:payerName,address};
}

/**
 * 발송 보류로 보내지 않았다는 표시(v1.77.0) — 실패가 아니다. 부르는 쪽이 '보류로 제외' 로 갈라 센다.
 * (실패로 세면 '왜 실패했나' 를 찾게 되고, 보류한 사람이 실패 목록에 섞인다.)
 */
export class PayslipHeldError extends Error {
  constructor(){super('발송 보류 중이라 보내지 않았습니다.');this.name='PayslipHeldError';}
}

/** 첨부를 먼저 준비하고 지급 구분별 전송 결과를 저장한다. 명세서 발송 경로에서만 호출한다. */
export async function deliverPayslip(r:any,to:string,{db,transport,render,from,held}:{
  db:any;transport:Pick<Transporter,'sendMail'>;render:(id:number)=>Promise<MailBatch>;from:string;
  /** 발송 보류가 걸려 있는가 — 첨부를 다 만든 뒤, **첫 메일이 나가기 직전에** 한 번 더 묻는다 */
  held?:()=>Promise<boolean>;
}) {
  const batch=await render(r.id),revision=r.reissueCount || 0;
  if(batch.recordHash!==payslipRecordHash(r))throw new Error('명세서 준비 중 산정 자료가 변경되었습니다. 다시 조회해 주세요.');
  if(!batch.groups.length || batch.groups.some(g=>!g.attachments.length))throw new Error('발송할 명세서 첨부를 확인하지 못했습니다.');
  // 첨부(PDF)를 만드는 데 몇 초가 걸린다. 그 사이에 건 보류가 듣지 않으면 「보류했습니다」 라고 답해 놓고
  // 명세서가 나간다(실제로 겪었다 — 렌더 전에만 확인하던 때). **한 사람의 메일을 보내기 시작한 뒤에는 묻지
  // 않는다** — 두 통 중 한 통만 나간 채 멈추면 그 사람은 반쪽짜리 명세서를 받는다.
  if(held && await held())throw new PayslipHeldError();
  let emailsSent=0,emailsSkipped=0;
  const times:Date[]=[];
  for(const group of batch.groups) {
    const mail=payslipMailText(r,group);
    const claim=await db.$transaction(async(tx:any)=>{
      await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(71012::int, ${r.id}::int)`;
      const current=await tx.payrollRecord.findUnique({where:{id:r.id}});
      if(!current || current.reissueCount!==revision || payslipRecordHash(current)!==batch.recordHash)
        throw new Error('명세서 발송 중 산정 자료가 변경되었습니다. 다시 조회해 주세요.');
      const previous=await tx.emailLog.findMany({where:{payrollId:r.id,revision}});
      if(previous.some((p:any)=>p.status==='SENT' && (p.sourceHash!==batch.sourceHash || p.to!==to)))
        throw new Error('일부 명세서가 발송된 뒤 자료·서식 또는 수신주소가 변경되었습니다. 발송 이력을 확인해 주세요.');
      if(previous.some((p:any)=>p.status==='PENDING'))
        throw new Error('이 명세서의 발송 결과를 확인 중입니다. 이메일 발송 이력을 먼저 확인해 주세요.');
      const where={payrollId:r.id,revision,kind:group.kind};
      const sent=await tx.emailLog.findFirst({where:{...where,status:'SENT'},orderBy:{id:'desc'}});
      if(sent) {
        if(sent.sourceHash!==batch.sourceHash || sent.to!==to)throw new Error('일부 명세서가 발송된 뒤 산정 자료 또는 수신주소가 변경되었습니다. 발송 이력을 확인해 주세요.');
        return {sent:true,log:sent};
      }
      if(await tx.emailLog.findFirst({where:{...where,status:'PENDING'}}))
        throw new Error('이 명세서의 발송 결과를 확인 중입니다. 중복 발송을 막기 위해 이메일 발송 이력을 먼저 확인해 주세요.');
      const log=await tx.emailLog.create({data:{...where,to,subject:mail.subject,status:'PENDING',sourceHash:batch.sourceHash}});
      return {sent:false,log};
    });
    if(claim.sent) {emailsSkipped++;if(claim.log.sentAt)times.push(new Date(claim.log.sentAt));continue;}
    let accepted=false;
    try {
      const info=await transport.sendMail({from:group.kind==='STANDARD'?from:sender(from,group.payerName),to,...mail,attachments:group.attachments,
        messageId:`<payslip-${r.id}-${revision}-${group.kind.toLowerCase()}@hr.yussam.com>`});
      if(info?.rejected?.length)throw new Error('수신 서버가 이메일을 거절했습니다.');
      accepted=true;
      const sentAt=new Date();times.push(sentAt);
      await db.emailLog.update({where:{id:claim.log.id},data:{status:'SENT',sentAt,error:null,messageId:info?.messageId || null}});
      emailsSent++;
    } catch(error:any) {
      await db.emailLog.update({where:{id:claim.log.id},data:{status:accepted?'PENDING':'FAILED',error:String(error.message)}}).catch(()=>{});
      throw error;
    }
  }
  await db.$transaction(async(tx:any)=>{
    await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(71012::int, ${r.id}::int)`;
    const current=await tx.payrollRecord.findUnique({where:{id:r.id}});
    if(!current || payslipRecordHash(current)!==batch.recordHash)throw new Error('발송 후 산정 자료가 변경되었습니다. 발송 이력을 확인해 주세요.');
    await tx.payrollRecord.update({where:{id:r.id},data:{status:'SENT',emailedAt:new Date(),
      ...(r.firstSentAt?{}:{firstSentAt:times.length?new Date(Math.min(...times.map(t=>t.getTime()))):new Date()})}});
  });
  return {emailsSent,emailsSkipped};
}
