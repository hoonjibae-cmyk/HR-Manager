import {recordSplit,type SplittableRecord} from './ratio-employee';

/** 직원용 보상금 명세서의 표시명. 세무자료의 실제 지급처와 별도로 관리한다. */
export const NON_COMPETE_STATEMENT_NAME='목동유쌤영어학원';
export const NON_COMPETE_ACCOUNT_LABEL='판매비와관리비(판관비)';

export interface StatementAmount {gross:number;totalDeduct:number;net:number}
export interface NonCompeteRecord extends SplittableRecord {
  nonCompeteP?:number|null;incomeType:string;incomeTaxD?:number;localTaxD?:number;
}

/** 저장된 총액을 세 부분으로 표시한다. 산정·공제 총액을 다시 계산하지 않는다. */
export function splitNonCompeteStatement(r:NonCompeteRecord) {
  const original=recordSplit(r),gross=Math.max(Math.round(r.nonCompeteP || 0),0);
  if(gross>original.wage.gross)throw new Error('경업금지보상금이 본 지급분보다 큽니다. 산정 기록을 확인해 주세요.');
  // 위탁의 보상금 원천징수는 저장된 소득세·지방소득세를 지급액 비율로 배분한다.
  // 근로계약의 공제는 기존 근로분에 유지하며 과세 산정 여부는 문서·엑셀에 남긴다.
  const ratio=r.incomeType==='FREELANCE' && original.wage.gross>0?gross/original.wage.gross:0;
  const tax=Math.round((r.incomeTaxD || 0)*ratio),local=Math.round((r.localTaxD || 0)*ratio);
  const nonCompete={gross,tax,local,totalDeduct:tax+local,net:gross-tax-local};
  const main={gross:original.wage.gross-gross,totalDeduct:original.wage.totalDeduct-tax-local,net:original.wage.net-nonCompete.net};
  return {main,nonCompete,business:original.biz};
}

export interface NonCompeteHistory {firstMonth:string;throughMonth:string;priorAmount:number;currentAmount:number;cumulative:number;months:number}
export function nonCompeteHistory(year:number,month:number,currentAmount:number,
  prior:{year:number;month:number;nonCompeteP:number|null}[]):NonCompeteHistory {
  const key=(y:number,m:number)=>`${y}-${String(m).padStart(2,'0')}`;
  const throughMonth=key(year,month);
  const rows=prior.filter(r=>key(r.year,r.month)<throughMonth && !!r.nonCompeteP).sort((a,b)=>a.year-b.year || a.month-b.month);
  const priorAmount=rows.reduce((n,r)=>n+(r.nonCompeteP || 0),0);
  return {firstMonth:rows.length?key(rows[0].year,rows[0].month):throughMonth,throughMonth,priorAmount,currentAmount,
    cumulative:priorAmount+currentAmount,months:rows.length+(currentAmount?1:0)};
}
