'use client';

import { useEffect, useRef, useState } from 'react';
import { won } from '@/lib/format';
import { isZeroSessionRevenue,isRevenueRowReviewed,revenueRowNeedsNote } from '@/lib/revenue-review-rows';
type Edit={studentId:number;amount:number;note:string;reviewed:boolean};
const statusLabel:Record<string,string>={ENROLLED:'재원',NEW:'신규',RETURNED:'복귀',TRANSFERRED_IN:'전입',TRANSFERRED:'전출',WITHDRAWN:'퇴원'};
export default function RevenueReviewDialog({employeeId,year,month,onClose,onSaved}:{employeeId:number;year:number;month:number;onClose:()=>void;onSaved:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null), sequence=useRef(0);
  const [data,setData]=useState<any>(null),[rows,setRows]=useState<Edit[]>([]),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const [showAutomatic,setShowAutomatic]=useState(false);
  const call=async(action:string,extra:any={})=>{
    const res=await fetch('/api/payroll/revenue-review',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({employeeId,year,month,action,...extra})});
    const json=await res.json(); if(!res.ok) throw new Error(json.error || '요청을 처리하지 못했습니다.'); return json;
  };
  useEffect(()=>{
    const seq=++sequence.current; dialog.current?.showModal(); setBusy('open');
    call('open').then(d=>{if(seq===sequence.current){setData(d);setRows(d.review?.rows || []);}})
      .catch(e=>{if(seq===sequence.current)setError(e.message);}).finally(()=>{if(seq===sequence.current)setBusy('');});
    return ()=>{sequence.current++;};
    // 이 컴포넌트는 대상 선생님·조회월을 key로 새로 연다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[employeeId,year,month]);
  const source=data?.review?.sourceSnapshot || data?.currentSource;
  const frozen=data?.locked || data?.needsRefresh || data?.currentSource?.rosterStale || data?.review?.status==='CONFIRMED';
  const edit=(id:number,patch:Partial<Edit>)=>setRows(prev=>prev.map(r=>r.studentId===id?{...r,...patch,...(patch.reviewed===undefined?{reviewed:false}:{})}:r));
  const sourceById=new Map<number,any>((source?.rows || []).map((s:any)=>[s.studentId,s]));
  const manualRows=rows.filter(r=>!isZeroSessionRevenue(sourceById.get(r.studentId),r.amount));
  const automaticCount=rows.length-manualRows.length;
  const reviewedCount=manualRows.filter(r=>r.reviewed).length;
  const allReviewed=rows.length>0 && manualRows.every(r=>r.reviewed);
  const confirmAll=()=>{if(!frozen && !busy)setRows(prev=>prev.map(r=>({...r,reviewed:true})));};
  async function refresh() {
    if(!window.confirm('현재 입력·확정 내역을 이력에 남기고, 최신 원본으로 다시 검토하시겠습니까? 학생별 확인을 다시 진행해야 합니다.')) return;
    setBusy('refresh');setError('');
    try{const d=await call('refresh');setData(d);setRows(d.review?.rows || []);onSaved();}catch(e:any){setError(e.message);}finally{setBusy('');}
  }
  async function save(final:boolean) {
    if(final && !window.confirm(`${data.teacher} 선생님의 매출 ${won(rows.reduce((n,r)=>n+r.amount,0))}을 최종확정하고 급여에 반영하시겠습니까?`))return;
    setBusy(final?'finalize':'save');setError('');
    try{
      const d=await call(final?'finalize':'save',{version:data.review.version,rows});
      setData((p:any)=>({...p,review:d.review}));onSaved();
    }catch(e:any){setError(e.message);if(final){try{const d=await call('open');setData(d);if(d.review?.status==='CONFIRMED')setRows(d.review.rows);}catch{/* 입력을 유지한다. */}}}finally{setBusy('');}
  }
  async function retry() {
    setBusy('calculate');setError('');
    try{await call('calculate',{version:data.review.version});const d=await call('open');setData(d);onSaved();}catch(e:any){setError(e.message);}finally{setBusy('');}
  }
  const valid=rows.length>0 && rows.every(r=>isRevenueRowReviewed(sourceById.get(r.studentId),r) && Number.isInteger(r.amount) && r.amount>=0
    && (!revenueRowNeedsNote(sourceById.get(r.studentId),r) || r.note.trim()));
  const reviewCountText=`확인 ${reviewedCount}/${manualRows.length}명${automaticCount?` · 수업 0회·0원 ${automaticCount}명 자동 제외`:''}`;
  return <dialog ref={dialog} onCancel={e=>{if(busy && busy!=='open')e.preventDefault();else onClose();}}
    className="w-[96vw] max-w-[1700px] max-h-[92vh] rounded-xl p-0 backdrop:bg-black/40" aria-labelledby="revenue-review-title">
    <div className="p-5 flex flex-col max-h-[92vh]">
      <div className="flex justify-between items-start gap-4 mb-3">
        <div><h2 id="revenue-review-title" className="text-lg font-bold">{year}년 {month}월 · {data?.teacher || '선생님'} 매출액 산정</h2>
          <p className="text-xs text-slate-500 mt-1">납입기한 기준 정산 후 수강료 청구액 · 미납 포함 · 교재비·응시료 제외 · 계약 비율 {data?`${(data.percent*100).toFixed(1)}%`:''}</p></div>
        <button className="btn" onClick={onClose} disabled={!!busy && busy!=='open'} aria-label="매출 검토 닫기">닫기</button>
      </div>
      {error && <p role="alert" className="p-3 mb-3 bg-rose-50 text-rose-700 text-sm whitespace-pre-wrap">{error}</p>}
      {data?.needsRefresh && <p className="p-3 bg-amber-50 text-amber-800 text-sm mb-2">명단·수납·수강료 기준 또는 계약이 변경되었습니다. 기존 입력은 아래에 보존되어 있습니다. 원본을 새로 불러와 다시 확인해 주세요.</p>}
      {data?.currentSource?.rosterStale && <p className="p-3 bg-amber-50 text-amber-800 text-sm mb-2">부원장 확인 후 명단 변동 발생: {(data.currentSource.changes || []).join(' / ')}. 학생카드에서 다시 확인해 주세요.</p>}
      {data?.locked && <p className="text-rose-700 text-sm mb-2">명세서 발송 완료 · 조회만 가능합니다.</p>}
      {data?.review?.status==='CONFIRMED' && <p className="text-emerald-700 text-sm mb-2">최종확정 · {data.review.finalizedBy} · {data.review.calculatedAt?'급여 산정 반영 완료':'급여 산정 대기'}</p>}
      {!data && <p className="p-8 text-slate-500" role="status">{busy?'학생카드 수납 자료를 불러오는 중…':'자료를 불러오지 못했습니다.'}</p>}
      {source && <>
        <p className="text-xs text-slate-500 mb-3">기준 수강료 × 수업횟수/8회(최대 1개월)와 청구액을 비교합니다. 신규 첫 달의 응시료 5,000원 차감이 확인되면 보정액을 별도로 가산합니다. 수업 0회·산정 매출 0원이며 해당 반 청구액도 없는 학생은 자동 제외합니다. 나머지 학생은 건별 확인 또는 전체확인으로 표시해 주세요.</p>
        <div className="flex justify-between items-center gap-3 mb-2">
          <span className="text-sm text-slate-500" aria-live="polite">{reviewCountText}</span>
          {automaticCount>0 && <button className="btn" aria-pressed={showAutomatic} onClick={()=>setShowAutomatic(v=>!v)}>{showAutomatic?'자동 제외 숨기기':`자동 제외 ${automaticCount}명 보기`}</button>}
          <button className="btn" disabled={!!frozen || !!busy || !rows.length || allReviewed} onClick={confirmAll}>전체확인</button>
        </div>
        <div className="overflow-auto min-h-0 flex-1 border rounded-lg">
          <table className="text-xs w-full min-w-[1250px]">
            <thead className="sticky top-0 bg-slate-100 z-10"><tr>{['학생 / 학교','반 · 수업횟수','월 기준 / 회차 예상','정산 청구액','응시료 보정','산정 매출액 (수정 가능)','비고 / 차이 근거','건별 확인'].map((t,i)=><th key={t} className={`p-2 text-left border-b ${i===7?'sticky right-0 bg-slate-100 border-l min-w-[72px]':''}`}>{t}</th>)}</tr></thead>
            <tbody>{source.rows.map((s:any)=>{
              const row=rows.find(r=>r.studentId===s.studentId);
              const automatic=!!row && isZeroSessionRevenue(s,row.amount);
              if(automatic && !showAutomatic)return null;
              const others=(data.otherAllocations || []).filter((r:any)=>r.studentId===s.studentId);
              return <tr key={s.studentId} className="border-b align-top">
                <td className="p-2"><strong>{s.name}</strong><div className="text-slate-500 mt-1">{s.school}</div><div>{statusLabel[s.status] || s.status}</div></td>
                <td className="p-2 max-w-[180px]">{s.className}<div className="mt-1 font-medium">{s.sessions ?? s.fullSessions} / {s.fullSessions}회</div></td>
                <td className="p-2 whitespace-nowrap">{s.referenceRate==null?'기준 확인':won(s.referenceRate)}<div className="mt-1">예상 {s.expectedRevenue==null?'-':won(s.expectedRevenue)}</div>
                  {(s.rateBasis || []).map((r:any,i:number)=><div key={i} className="text-[10px] text-slate-500">{r.basis} · {r.effectiveFrom}부터</div>)}</td>
                <td className="p-2 whitespace-nowrap">{won(s.settledBilled)}<details className="mt-2 whitespace-normal"><summary className="cursor-pointer text-blue-600">청구 근거</summary><div className="w-64 space-y-2 mt-2">{s.charges.map((b:any,i:number)=><div key={i} className="p-2 bg-slate-50 rounded">{b.className} · {b.dueDate}<div>{b.included?'반영 대상':'다른 반 · 제외'} · 정산 {won(b.settledBilled)}</div><div>납부 {won(b.paid)} / 미납 {won(b.balance)}</div>{b.memo && <div className="break-words">{b.memo}</div>}</div>)}</div></details></td>
                <td className="p-2 whitespace-nowrap">{s.examCredit?`+${won(s.examCredit)}`:'-'}</td>
                <td className="p-2"><input aria-label={`${s.name} 산정 매출액`} className="input w-32 text-right" type="text" inputMode="numeric" disabled={frozen || !!busy || !row}
                  value={row && Number.isFinite(row.amount)?row.amount:''} onChange={e=>{const v=e.target.value.replaceAll(',','');if(/^\d{0,9}$/.test(v))edit(s.studentId,{amount:v===''?NaN:Number(v)});}} />
                  {row && s.expectedRevenue!=null && <div className="mt-1 text-slate-500">예상 대비 {Number.isFinite(row.amount)?won(row.amount-s.expectedRevenue):'-'}</div>}</td>
                <td className="p-2 min-w-[300px] max-w-[420px] whitespace-normal break-words">{automatic?<p className="text-slate-500">수업 0회·산정 매출 0원으로 자동 제외</p>:<><ul className="list-disc pl-4 space-y-1">{s.notes.map((note:string,i:number)=><li key={i}>{note}</li>)}</ul>
                  {others.length>0 && <p className="text-amber-700 my-1">다른 담임 확정 배분 {won(others.reduce((n:number,r:any)=>n+r.amount,0))} · 중복 반영을 확인해 주세요.</p>}</>}
                  <textarea aria-label={`${s.name} 매출 비고`} className="input w-full mt-2 min-h-[50px] text-xs" maxLength={2000} disabled={frozen || !!busy || !row} value={row?.note || ''}
                    placeholder={automatic?'비고 입력 불필요':s.requiresManual?'수동 배분 사유를 입력해 주세요.':'금액을 수정한 경우 사유 입력'} onChange={e=>edit(s.studentId,{note:e.target.value})}/></td>
                <td className="p-2 text-center sticky right-0 bg-white border-l">{automatic?<span className="text-slate-500">자동 제외</span>:<label className="flex flex-col items-center gap-1"><input type="checkbox" aria-label={`${s.name} 건별 확인`} checked={row?.reviewed || false} disabled={frozen || !!busy || !row} onChange={e=>edit(s.studentId,{reviewed:e.target.checked})}/>확인</label>}</td>
              </tr>;
            })}{!manualRows.length && !showAutomatic && <tr><td colSpan={8} className="p-8 text-center text-slate-500">개별 확인이 필요한 학생이 없습니다. 수업 0회·0원 학생은 자동 제외되었습니다.</td></tr>}</tbody>
          </table>
        </div>
        <div className="flex justify-between items-center gap-3 pt-4 flex-wrap">
          <div><strong>산정 매출 합계 {won(rows.reduce((n,r)=>n+(Number.isFinite(r.amount)?r.amount:0),0))}</strong><span className="ml-3 text-sm text-slate-500">{reviewCountText}</span></div>
          <div className="flex gap-2">
            <button className="btn" disabled={!!frozen || !!busy || !rows.length || allReviewed} onClick={confirmAll}>전체확인</button>
            {!data?.locked && <button className="btn" onClick={refresh} disabled={!!busy || data?.currentSource?.rosterStale}>원본 새로 불러오기</button>}
            {!frozen && <><button className="btn" onClick={()=>save(false)} disabled={!!busy || rows.some(r=>!Number.isInteger(r.amount))}>검토 저장</button><button className="btn-primary" disabled={!!busy || !valid} onClick={()=>save(true)}>매출 최종확정</button></>}
            {data?.review?.status==='CONFIRMED' && !data.review.calculatedAt && !data?.needsRefresh && !data?.currentSource?.rosterStale && !data?.locked && <button className="btn-primary" disabled={!!busy} onClick={retry}>급여 반영 다시 시도</button>}
          </div>
        </div>
        {busy && <p role="status" className="text-xs text-blue-700 mt-2">처리 중…</p>}
      </>}
    </div>
  </dialog>;
}
