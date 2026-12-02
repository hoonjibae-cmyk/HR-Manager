import { createHash } from 'node:crypto';
import type { DocCompany, DocEmployee } from './documents';
import { payslipHtml,bizIncomeSlipHtml,nonCompeteStatementHtml,rosterDetailHtml,revenueDetailHtml,overtimeDetailHtml,
  ratioPayTotalOf,wageCapOf,ratioNonTaxInsideOf,type DocPayroll } from './documents-pay';
import { recordSplit,bizPayerMissingMessage } from './ratio-employee';
import { MAKEUP_CATEGORY_LABEL } from './constants';
import type { RosterStudent } from './incentive';
import {splitNonCompeteStatement,nonCompeteHistory,NON_COMPETE_STATEMENT_NAME,type NonCompeteHistory,type StatementAmount} from './non-compete-statement';

export type PayslipMailKind='STANDARD'|'WAGE'|'BUSINESS'|'NON_COMPETE';
export interface PayslipHtmlGroup {
  kind:PayslipMailKind; payerName:string; gross:number; totalDeduct:number; net:number;
  nonCompete?:{main:StatementAmount;compensation:StatementAmount};
  documents:{label:string;html:string;attachment?:string}[];
}
export function payslipAttachmentPlan(group:PayslipHtmlGroup) {
  if(group.kind==='STANDARD' && !group.nonCompete)return [{label:group.documents[0].label,bodies:group.documents.map(d=>d.html)}];
  const out:{label:string;bodies:string[]}[]=[];
  for(const d of group.documents){const label=d.attachment || d.label;const existing=out.find(a=>a.label===label);
    if(existing)existing.bodies.push(d.html);else out.push({label,bodies:[d.html]});}
  return out;
}
const stable=(v:any):any=>Array.isArray(v)?v.map(stable):v && typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
export const payslipSourceHash=(v:unknown)=>createHash('sha256').update(JSON.stringify(stable(JSON.parse(JSON.stringify(v))))).digest('hex');
const metadata=new Set(['employee','createdAt','updatedAt','pdfPath','status','emailedAt','firstSentAt']);
export const payslipRecordHash=(p:Record<string,unknown>)=>payslipSourceHash(Object.fromEntries(Object.entries(p).filter(([k])=>!metadata.has(k))));

/** 미리보기와 이메일에서 같은 문서 구성·서식을 사용한다. */
export function buildPayslipDocumentGroups({employee,payroll,company,terms,students=[],compensationHistory}:{
  employee:DocEmployee;payroll:DocPayroll & {classRevenue?:number|null};company:DocCompany;terms:any;students?:RosterStudent[];compensationHistory?:NonCompeteHistory;
}):PayslipHtmlGroup[] {
  const split=recordSplit(payroll);
  const parts=splitNonCompeteStatement(payroll),hasCompensation=parts.nonCompete.gross>0;
  if(hasCompensation && !company.bizPayer)throw new Error(bizPayerMissingMessage(company.bizPayerMissing || []));
  const compensation=hasCompensation?{label:'경업금지보상금명세서',attachment:'경업금지보상금명세서',html:nonCompeteStatementHtml({employee,payroll,company,
    history:compensationHistory || nonCompeteHistory(payroll.year,payroll.month,parts.nonCompete.gross,[])})}:null;
  let breakdown:any=null;try{breakdown=payroll.breakdown?JSON.parse(payroll.breakdown):null;}catch{}
  const overtime=()=>overtimeDetailHtml({employee,company,year:payroll.year,month:payroll.month,hourlyWage:payroll.hourlyWage,
    lines:breakdown?.overtime?.lines || [],excluded:breakdown?.overtime?.excluded || [],categoryLabel:MAKEUP_CATEGORY_LABEL});
  const main={label:payroll.incomeType==='FREELANCE'?'사업소득지급명세서':hasCompensation?'근로소득지급명세서':'임금명세서',
    html:payslipHtml({employee,payroll,company,bizPayer:company.bizPayer as any,separateNonCompete:hasCompensation})};
  if(split.biz) {
    if(!company.bizPayer) throw new Error(bizPayerMissingMessage(company.bizPayerMissing || []));
    const payer={...company.bizPayer,alias:company.bizPayer.name,service:company.bizPayer.service || ''};
    const businessCompany:DocCompany={name:payer.name,bizNo:payer.bizNo,ceo:payer.ceo,address:payer.address,phone:payer.phone};
    const wc=wageCapOf(payroll),ratioAmount=ratioPayTotalOf(payroll);
    const additionalAmount=0;
    const excluded=hasCompensation?ratioAmount-split.biz.gross:wc?.cap ?? Math.max(0,ratioAmount-split.biz.gross);
    const percent=Number(terms.ratioPercent || 0);
    if(!(percent>0 && percent<=1)) throw new Error('해당 월의 비율급 산정 비율을 확인해 주세요.');
    return [
      {kind:'WAGE',payerName:company.name,...split.wage,
        ...(hasCompensation?{nonCompete:{main:parts.main,compensation:parts.nonCompete}}:{}),
        documents:hasCompensation?[{...main,attachment:main.label},{label:'보강_오버타임_산정내역서',attachment:main.label,html:overtime()},compensation!]
          :[main,{label:'보강_오버타임_산정내역서',html:overtime()}]},
      {kind:'BUSINESS',payerName:payer.name,gross:split.biz.gross,totalDeduct:split.biz.totalDeduct,net:split.biz.net,documents:[
        {label:'사업소득지급명세서',html:bizIncomeSlipHtml({employee,payroll,payer,company,standalone:true})},
        {label:'비율급_산정내역서',html:revenueDetailHtml({employee,company:businessCompany,year:payroll.year,month:payroll.month,
          students,percent,kind:'BUSINESS',sheetPercent:students.find(s=>s.sharePercent!=null)?.sharePercent ?? null,
          businessSettlement:{revenue:payroll.classRevenue || 0,ratioAmount,additionalAmount,
            additionalPercent:null,excluded,payable:split.biz.gross,
            ...(hasCompensation?{allocationCap:wc?.cap ?? null,separateNonCompete:parts.nonCompete.gross}:{})}})},
      ]},
    ];
  }
  const documents:PayslipHtmlGroup['documents']=[main];
  if(terms.payScheme==='INCENTIVE' || terms.payScheme==='RATIO') {
    const isRatio=terms.payScheme==='RATIO',ratioWorker=isRatio && terms.ratioEmployee===true;
    const detail=rosterDetailHtml({employee,company,year:payroll.year,month:payroll.month,students,
      kind:isRatio?(ratioWorker?'WAGE':'BUSINESS'):'INCENTIVE',wageCap:ratioWorker?wageCapOf(payroll)?.cap ?? terms.ratioWageCap ?? null:null,
      bizIncome:ratioWorker?payroll.bizIncomeP ?? 0:null,wageCapWithNonCompete:ratioWorker?wageCapOf(payroll)?.withNonCompete ?? false:false,
      nonTaxInside:ratioWorker?ratioNonTaxInsideOf(payroll):null,percent:isRatio?terms.ratioPercent:terms.incRevenuePercent,
      sheetPercent:students.find(s=>s.sharePercent!=null)?.sharePercent ?? null,threshold:terms.incThreshold ?? 0,perStudent:terms.incPerStudent ?? 0,
      monthlyPay:isRatio?null:payroll.baseP,retention:payroll.retentionD});
    if(detail) documents.push({label:isRatio?'비율급_산정내역서':'인센티브_산정내역서',html:detail});
  }
  if(breakdown?.overtime?.lines?.length) documents.push({label:'보강_오버타임_산정내역서',html:overtime()});
  if(hasCompensation && payroll.incomeType==='FREELANCE')return [
    {kind:'NON_COMPETE',payerName:NON_COMPETE_STATEMENT_NAME,...parts.nonCompete,documents:[compensation!]},
    {kind:'STANDARD',payerName:company.name,...parts.main,documents},
  ];
  if(hasCompensation){for(const d of documents)d.attachment=main.label;documents.push(compensation!);}
  return [{kind:'STANDARD',payerName:company.name,gross:payroll.gross,totalDeduct:payroll.totalDeduct,net:payroll.net,
    ...(hasCompensation?{nonCompete:{main:parts.main,compensation:parts.nonCompete}}:{}),documents}];
}
