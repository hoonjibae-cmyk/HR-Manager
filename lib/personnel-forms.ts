import { z } from 'zod';
import { kstTodayYmd, ymd } from './format';

export const PERSONNEL_FORM_LABEL = {
  RESIGNATION: '사직서', CONTRACT_TERMINATION:'계약해지 요청서', LEAVE_REQUEST: '휴직신청서', RETURN_REQUEST: '복직신청서',
} as const;
export type PersonnelFormKind = keyof typeof PERSONNEL_FORM_LABEL;
export const RESIGNATION_REASONS=['개인사유','이직','건강','거주지변동','계약만료','가사사정','결혼','출산','기타'] as const;
const dateField = z.string().trim().refine(s => !s || /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s, '날짜를 확인해 주세요.').default('');
export const personnelFormSchema = z.object({
  kind: z.enum(['RESIGNATION','CONTRACT_TERMINATION','LEAVE_REQUEST','RETURN_REQUEST']),
  employeeId: z.number().int().positive().nullable().default(null),
  formDate: dateField, startDate: dateField, endDate: dateField, effectiveDate: dateField,
  reason: z.string().trim().max(800).default(''), handover: z.string().trim().max(800).default(''),
  resignationReasons:z.array(z.enum(RESIGNATION_REASONS)).max(9).default([]),
}).strict().refine(v => !v.startDate || !v.endDate || v.startDate <= v.endDate,
  {message:'종료일은 시작일 이후여야 합니다.',path:['endDate']})
  .refine(v => v.kind !== 'RETURN_REQUEST' || !v.endDate || !v.effectiveDate || v.endDate <= v.effectiveDate,
    {message:'복직희망일은 휴직 종료일 이후여야 합니다.',path:['effectiveDate']})
  .refine(v=>v.kind!=='RESIGNATION' || !v.reason || v.resignationReasons.includes('기타'),
    {message:'기타 사유를 기재하려면 기타를 선택해 주세요.',path:['resignationReasons']})
  .refine(v=>v.kind!=='RESIGNATION' || v.reason.length<=200,{message:'기타 사유는 200자 이내로 입력해 주세요.',path:['reason']});
export type PersonnelFormInput = z.infer<typeof personnelFormSchema>;
export const departureFormKind=(contractor:boolean):'RESIGNATION'|'CONTRACT_TERMINATION'=>contractor?'CONTRACT_TERMINATION':'RESIGNATION';

export type CertificateType = 'CERT_EMPLOYMENT'|'CERT_CAREER'|'CERT_RETIREMENT'|'CERT_RELEASE';
type Employment = {active?:boolean;incomeType:string;hireDate?:Date|string;resignDate?:Date|string|null};
/** 퇴사일이 있으면 그 날짜가 기준이다. 미래 퇴직 예정자는 퇴직자로 취급하지 않는다. */
export function isFormerEmployee(e:Employment,today=kstTodayYmd()):boolean {
  if(e.resignDate)return !!ymd(e.resignDate,'-') && ymd(e.resignDate,'-')<=today;
  return e.active===false;
}
/** 사용자 지정 분류: 3.3% 사업소득 계약은 해촉, 그 밖의 근로소득 계약은 퇴직. */
export function terminationCertificateType(e:Employment,today=kstTodayYmd()):'CERT_RETIREMENT'|'CERT_RELEASE'|null {
  return isFormerEmployee(e,today)?e.incomeType==='FREELANCE'?'CERT_RELEASE':'CERT_RETIREMENT':null;
}
export function certificateBlockReason(e:Employment,type:CertificateType,today=kstTodayYmd()):string|null {
  if(type!=='CERT_RETIREMENT' && type!=='CERT_RELEASE')return null;
  if(!isFormerEmployee(e,today))return '퇴직·해촉증명서는 퇴직자에게만 발급할 수 있습니다.';
  if(!e.resignDate || !ymd(e.resignDate,'-'))return '직원 정보에 퇴사(해촉)일을 먼저 입력해 주세요.';
  if(e.hireDate && ymd(e.resignDate,'-')<ymd(e.hireDate,'-'))return '퇴사(해촉)일이 입사일보다 빠릅니다. 직원 정보를 확인해 주세요.';
  if(type!==terminationCertificateType(e,today))return e.incomeType==='FREELANCE'
    ?'3.3% 사업소득 계약은 해촉증명서를 발급해 주세요.':'근로소득 계약은 퇴직증명서를 발급해 주세요.';
  return null;
}
