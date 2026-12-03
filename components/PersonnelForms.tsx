'use client';
import { useId,useState } from 'react';
import DocButton from './DocButton';
import { PERSONNEL_FORM_LABEL,RESIGNATION_REASONS,personnelFormSchema,departureFormKind,type PersonnelFormKind } from '@/lib/personnel-forms';

export default function PersonnelForms({employee,today}:{employee?:{id:number;name:string;contractor:boolean};today:string}) {
  const prefix=useId();
  const [selection,setKind]=useState<PersonnelFormKind>(departureFormKind(employee?.contractor ?? false));
  const kind=employee && (selection==='RESIGNATION' || selection==='CONTRACT_TERMINATION')?departureFormKind(employee.contractor):selection;
  const departure=kind==='RESIGNATION' || kind==='CONTRACT_TERMINATION';
  const [filled,setFilled]=useState(!!employee);
  const [formDate,setFormDate]=useState(employee?today:'');
  const [startDate,setStartDate]=useState(''),[endDate,setEndDate]=useState(''),[effectiveDate,setEffectiveDate]=useState('');
  const [reason,setReason]=useState(''),[handover,setHandover]=useState('');
  const [reasons,setReasons]=useState<(typeof RESIGNATION_REASONS)[number][]>([]);
  const body={kind,employeeId:filled?employee?.id ?? null:null,formDate,startDate,endDate,effectiveDate,reason,handover,resignationReasons:reasons};
  const parsed=personnelFormSchema.safeParse(body);
  return <section className="border border-slate-200 rounded-xl p-4 mt-5">
    <h3 className="font-semibold text-slate-800">인사서류 양식</h3>
    <p className="text-xs text-slate-500 mt-1">빈 양식으로 출력하거나 선택한 직원 정보를 채울 수 있습니다. 출력으로 퇴직·휴직 처리가 이루어지지는 않습니다.</p>
    <div className="grid sm:grid-cols-3 gap-3 mt-4">
      <label className="label" htmlFor={`${prefix}-kind`}>서류 종류<select id={`${prefix}-kind`} className="input mt-1" value={kind} onChange={e=>{setKind(e.target.value as PersonnelFormKind);setReason('');setHandover('');setStartDate('');setEndDate('');setEffectiveDate('');}}>
        {Object.entries(PERSONNEL_FORM_LABEL).filter(([k])=>!employee || !['RESIGNATION','CONTRACT_TERMINATION'].includes(k) || k===departureFormKind(employee.contractor)).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select></label>
      <label className="label" htmlFor={`${prefix}-date`}>작성일 (선택)<input id={`${prefix}-date`} className="input mt-1" type="date" value={formDate} onChange={e=>setFormDate(e.target.value)}/></label>
      <label className="flex items-center gap-2 text-sm self-end min-h-10"><input type="checkbox" checked={filled} disabled={!employee} onChange={e=>setFilled(e.target.checked)}/>직원 정보 채우기{employee?` (${employee.name})`:''}</label>
      {kind!=='LEAVE_REQUEST' && <label className="label" htmlFor={`${prefix}-effective`}>{kind==='CONTRACT_TERMINATION'?'해지희망일':kind==='RESIGNATION'?'사직희망일':'복직희망일'} (선택)<input id={`${prefix}-effective`} className="input mt-1" type="date" value={effectiveDate} onChange={e=>setEffectiveDate(e.target.value)}/></label>}
      {!departure && <>
        <label className="label" htmlFor={`${prefix}-start`}>휴직 시작일 (선택)<input id={`${prefix}-start`} className="input mt-1" type="date" value={startDate} onChange={e=>setStartDate(e.target.value)}/></label>
        <label className="label" htmlFor={`${prefix}-end`}>휴직 종료일 (선택)<input id={`${prefix}-end`} className="input mt-1" type="date" value={endDate} onChange={e=>setEndDate(e.target.value)}/></label>
      </>}
    </div>
    {employee?.contractor && kind==='CONTRACT_TERMINATION' && <p className="text-xs text-slate-500 mt-3">위탁계약자용 계약해지 요청서가 선택되었습니다. 계약 기간은 등록된 계약을 기준으로 출력합니다.</p>}
    {kind==='RESIGNATION' && <fieldset className="mt-4"><legend className="label">사직사유 (선택)</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2 mt-2">{RESIGNATION_REASONS.map(r=><label key={r} className="flex gap-2 items-center text-sm"><input type="checkbox" checked={reasons.includes(r)} onChange={e=>{const checked=e.target.checked;setReasons(old=>checked?[...old,r]:old.filter(v=>v!==r));if(r==='기타' && !checked)setReason('');}}/>{r}</label>)}</div>
    </fieldset>}
    {(kind!=='RESIGNATION' || reasons.includes('기타')) && <label className="label block mt-3" htmlFor={`${prefix}-reason`}>{kind==='CONTRACT_TERMINATION'?'해지 요청 사유':kind==='RESIGNATION'?'기타 사유':kind==='LEAVE_REQUEST'?'휴직 사유':'비고'} (선택)
      <textarea id={`${prefix}-reason`} className="input mt-1" rows={2} maxLength={kind==='RESIGNATION'?200:800} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
    {(kind==='LEAVE_REQUEST' || kind==='CONTRACT_TERMINATION') && <label className="label block mt-3" htmlFor={`${prefix}-handover`}>{kind==='CONTRACT_TERMINATION'?'인수인계·정산 협의 요청사항':'인수인계 사항'} (선택)<textarea id={`${prefix}-handover`} className="input mt-1" rows={2} maxLength={800} value={handover} onChange={e=>setHandover(e.target.value)}/></label>}
    <div className="flex flex-wrap items-center gap-3 mt-4">
      <DocButton endpoint="/api/documents/personnel-form" body={body} label={`${PERSONNEL_FORM_LABEL[kind]} 미리보기·출력`} disabled={!parsed.success} className="btn-primary"/>
      <p className="text-xs text-slate-500">비워 둔 항목은 출력 후 직접 작성할 수 있습니다. PDF에서 인쇄·다운로드하세요.</p>
    </div>
    {!parsed.success && <p role="alert" className="text-sm text-red-600 mt-2">{parsed.error.issues[0].message}</p>}
  </section>;
}
