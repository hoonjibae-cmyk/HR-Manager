import { logoImg,type DocCompany,type DocEmployee } from './documents';
import { ymd,ymdKo } from './format';
import { PERSONNEL_FORM_LABEL,RESIGNATION_REASONS,type PersonnelFormInput } from './personnel-forms';

const esc=(s:unknown)=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const blank='<span style="display:inline-block;min-width:110px">&nbsp;</span>';
const date=(v?:string|Date|null)=>v?ymd(v):'　　　　년　　 월　　 일';

/** 신청 양식 출력만 수행한다. 승인·퇴직·휴직 상태를 변경하는 문서가 아니다. */
export function personnelFormHtml({input:v,employee:e,company:c,contractPeriod}:{input:PersonnelFormInput;employee:DocEmployee|null;company:DocCompany;contractPeriod?:{startDate:Date;endDate:Date|null}|null}):string {
  if(v.kind==='RESIGNATION')return resignationFormHtml(v,e,c);
  if(v.kind==='CONTRACT_TERMINATION')return contractTerminationHtml(v,e,c,contractPeriod);
  const label=PERSONNEL_FORM_LABEL[v.kind];
  const section=(name:string,value:string)=>`<tr><th style="width:110px">${name}</th><td style="height:90px;white-space:pre-wrap;overflow-wrap:anywhere">${esc(value)||'&nbsp;'}</td></tr>`;
  const fields=`<tr><th>휴직 기간</th><td>${date(v.startDate)} ~ ${date(v.endDate)}</td></tr>`+
      (v.kind==='RETURN_REQUEST'?`<tr><th>복직 희망일</th><td>${date(v.effectiveDate)}</td></tr>${section('비고',v.reason)}`
        :`${section('휴직 사유',v.reason)}${section('인수인계 사항',v.handover)}`);
  const request=v.kind==='LEAVE_REQUEST'
    ?'위와 같이 휴직을 신청합니다.':'위와 같이 복직을 신청합니다.';
  return `<div class="company-head"><div class="cbrand">${logoImg(c)}<div class="cname">${esc(c.name)}</div></div></div>
    <div class="doc-title" style="letter-spacing:0.18em">${label}</div>
    <table class="kv" style="margin-top:24px">
      <tr><th>성명</th><td>${esc(e?.name)||blank}</td><th>입사일</th><td>${e?date(e.hireDate):blank}</td></tr>
      <tr><th>소속</th><td>${esc(e?.department)||blank}</td><th>직책</th><td>${esc(e?.position)||blank}</td></tr>
    </table>
    <table class="kv" style="margin-top:16px;table-layout:fixed">${fields}</table>
    <p style="text-align:center;margin:28px 0;font-size:12pt">${request}</p>
    <div class="date-center">${v.formDate?ymdKo(v.formDate):date()}</div>
    <p style="text-align:right;margin-top:28px;font-size:12pt">신청인: ${esc(e?.name)||'　　　　　　　　'}　서명:　　　　　　　　(인)</p>
    <p style="text-align:center;margin-top:30px;font-size:15pt;font-weight:700">${esc(c.name)} 귀중</p>`;
}

function contractTerminationHtml(v:PersonnelFormInput,e:DocEmployee|null,c:DocCompany,period?:{startDate:Date;endDate:Date|null}|null):string {
  const content=(s:string)=>esc(s).replace(/\n/g,'<br/>') || '&nbsp;';
  const periodText=period?`${ymd(period.startDate)} ~ ${period.endDate?ymd(period.endDate):'기간의 정함 없음'}`:'　　　　년　　 월　　 일 ~ 　　　　년　　 월　　 일';
  return `<div class="company-head"><div class="cbrand">${logoImg(c)}<div class="cname">${esc(c.name)}</div></div></div>
    <div class="doc-title" style="letter-spacing:0.1em">계약해지 요청서</div>
    <p style="text-align:center;margin:12px 0 24px">본인은 아래와 같이 위탁계약의 해지를 요청합니다.</p>
    <table class="kv" style="table-layout:fixed">
      <tr><th>수탁자 성명</th><td>${esc(e?.name)||blank}</td><th>연락처</th><td>${esc(e?.phone)||blank}</td></tr>
      <tr><th>위탁자</th><td colspan="3">${esc(c.name)}</td></tr>
      <tr><th>위탁 업무</th><td colspan="3">${esc(e?.duty || e?.position)||blank}</td></tr>
      <tr><th>계약 기간</th><td colspan="3">${periodText}</td></tr>
      <tr><th>해지 희망일</th><td colspan="3">${date(v.effectiveDate)}</td></tr>
      <tr><th>해지 요청 사유</th><td colspan="3" style="height:100px;overflow-wrap:anywhere">${content(v.reason)}</td></tr>
      <tr><th>인수인계·정산<br/>협의 요청사항</th><td colspan="3" style="height:100px;overflow-wrap:anywhere">${content(v.handover)}</td></tr>
    </table>
    <p class="small" style="margin:20px 0 28px">기존 위탁계약에서 정한 해지 절차에 따라 종료일, 최종 용역대금, 인수인계 및 자료·물품 반환 등 세부사항을 협의하여 확정하고자 합니다.</p>
    <div class="date-center">작성일: ${v.formDate?ymdKo(v.formDate):date()}</div>
    <p style="text-align:right;margin:30px 0">요청인: ${esc(e?.name)||'　　　　　　　　'}　(서명)</p>
    <p style="text-align:center;font-size:15pt;font-weight:700">${esc(c.name)} 귀중</p>`;
}

/** 사용자가 제공한 「6.1 사직서.pdf」의 항목·문구·서명란을 재현한다. */
function resignationFormHtml(v:PersonnelFormInput,e:DocEmployee|null,c:DocCompany):string {
  const reasons=RESIGNATION_REASONS.map(r=>`<span style="${r==='기타'?'grid-column:1 / -1;':''}white-space:normal;overflow-wrap:anywhere"><span style="display:inline-block;width:11px;height:11px;border:1px solid #333;margin-right:7px;${v.resignationReasons.includes(r)?'background:#333;':''}"></span>${r==='기타'?`기타 ( ${esc(v.reason)||'　　　　　　　　　　　　　　　　　'} )`:r}</span>`).join('');
  return `<div style="font-size:11.5pt;line-height:1.65;color:#111">
    <h1 style="font-size:26pt;letter-spacing:0.35em;text-align:center;margin:0 0 28px"><span style="border-bottom:1px solid #111;padding-bottom:5px">사직서</span></h1>
    <table style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:11pt">
      <colgroup><col style="width:16%"/><col style="width:31%"/><col style="width:16%"/><col style="width:37%"/></colgroup>
      <tbody>
      <tr><th style="${labelCell}">성명</th><td style="${valueCell}">${esc(e?.name)}</td><th style="${labelCell}">직급</th><td style="${valueCell}">${esc(e?.position)}</td></tr>
      <tr><th style="${labelCell}">입사일</th><td style="${valueCell}">${e?ymd(e.hireDate):''}</td><th style="${labelCell}">사직희망일</th><td style="${valueCell}">${v.effectiveDate?ymd(v.effectiveDate):''}</td></tr>
      <tr><th style="${labelCell}">현주소</th><td colspan="3" style="${valueCell}">${esc(e?.address)}</td></tr>
      <tr><th style="${labelCell}">사직사유</th><td colspan="3" style="${valueCell}"><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px 8px;padding:4px 0">${reasons}</div></td></tr>
      </tbody></table>
    <p style="margin:24px 0 26px">상기 본인은 위 사유로 사직하고자 하오니 재가하여 주시기 바랍니다.<br/>
      본 사직서는 본인의 자유의사에 따라 제출하며 본 사직의사를 번복하지 아니하겠습니다.</p>
    <div style="border:1px solid #111;padding:18px 10px 8px;margin:0;position:relative;width:100%;box-sizing:border-box;min-width:0">
      <div style="position:absolute;top:0;left:50%;transform:translate(-50%,-50%);background:white;white-space:nowrap;border:1px solid #111;padding:3px 26px;text-align:center;font-weight:700">사직에 따른 준수사항</div>
      <ol style="padding-left:20px;margin:0">
      <li style="margin-bottom:19px">본인은 사직 후에도 업무 수행 중에 인지한 회사 정보를 본인의 사적 이익을 위한 활용, 제3자 또는 타 기관에 일체 유출 및 공개, 누설 등을 하지 않겠습니다.</li>
      <li style="margin-bottom:19px">본인은 사직에 따른 사무 인수·인계 업무를 회사가 정한 절차에 따라 철저히 수행하고, 최종 퇴사일까지 책임과 의무를 다하겠습니다.</li>
      <li>사직에 따른 급여, 퇴직금 등 제반 금품은 퇴직 후 2주 내에 일괄 지급 받음에 동의합니다.</li>
      </ol></div>
    <p style="text-align:center;margin:30px 0 38px">작성일: ${v.formDate?ymdKo(v.formDate):'　　　　년　　 월　　 일'}</p>
    <p style="text-align:right;margin:0 0 38px">상기작성인: ${esc(e?.name)||'　　　　　　　　'}　(서명)</p>
    <p style="text-align:center;font-size:17pt;font-weight:800;margin:0">${esc(c.name)} 귀중</p>
    </div>`;
}
const labelCell='border:1px solid #111;background:#dedede;font-weight:400;padding:6px 8px;text-align:center;';
const valueCell='border:1px solid #111;padding:6px 8px;overflow-wrap:anywhere;height:30px;';
