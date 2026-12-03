import { displayContract,paySchemeOfTemplate } from './contracts';
import { isContractorContract } from './constants';
import { kstTodayYmd,ymd } from './format';

export const personnelContractSelect={id:true,startDate:true,endDate:true,templateKey:true,status:true,isContractor:true,ratioEmployee:true} as const;
type FormContract={id:number;startDate:Date;endDate:Date|null;templateKey:string;status:string;isContractor:boolean;ratioEmployee?:boolean|null};
type FormEmployee={payScheme?:string|null;isContractor?:boolean|null;ratioEmployee?:boolean|null;resignDate?:Date|string|null;contracts?:FormContract[]};

/** 현재 또는 퇴직 시점의 계약을 조회하는 표시용 판정. 인사 상태는 변경하지 않는다. */
export function personnelFormContract(employee:FormEmployee,today=kstTodayYmd()) {
  const until=employee.resignDate && ymd(employee.resignDate,'-')<=today?ymd(employee.resignDate,'-'):today;
  const contract=displayContract((employee.contracts || []).filter(c=>c.status!=='DRAFT'),new Date(`${until}T00:00:00Z`)).contract;
  const terms=contract?{payScheme:paySchemeOfTemplate(contract.templateKey) ?? employee.payScheme,isContractor:contract.isContractor,ratioEmployee:contract.ratioEmployee}:employee;
  return {contractor:isContractorContract(terms),terms,
    period:contract?{startDate:contract.startDate,endDate:contract.endDate}:null,contractId:contract?.id ?? null};
}
