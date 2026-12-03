import { describe,it,expect } from 'vitest';
import { personnelFormContract } from './personnel-form-contract';
import { departureFormKind,personnelFormSchema } from './personnel-forms';
import { personnelFormHtml } from './documents-personnel';
const contract=(over:Record<string,unknown>={})=>({id:1,startDate:new Date('2026-01-01'),endDate:new Date('2026-12-31'),templateKey:'RATIO',status:'SIGNED',isContractor:false,ratioEmployee:false,...over});
const today='2026-12-03';
describe('인사 신청 양식의 위탁·근로 계약 구분',()=>{
  it('3.3% 처리 여부와 무관하게 실제 계약의 위탁 표시를 사용한다',()=>{
    expect(personnelFormContract({payScheme:'MONTHLY',isContractor:false},today).contractor).toBe(false);
    expect(personnelFormContract({payScheme:'HOURLY',isContractor:true},today).contractor).toBe(true);
    expect(departureFormKind(false)).toBe('RESIGNATION');expect(departureFormKind(true)).toBe('CONTRACT_TERMINATION');
  });
  it('기본 비율제는 위탁, 비율제 근로계약은 이전 위탁 표시가 있어도 근로로 판단한다',()=>{
    expect(personnelFormContract({payScheme:'RATIO',ratioEmployee:false},today).contractor).toBe(true);
    expect(personnelFormContract({payScheme:'RATIO',ratioEmployee:true,isContractor:true},today).contractor).toBe(false);
  });
  it('직원 카드가 이전 계약을 가리켜도 등록된 지배 계약을 우선한다',()=>{
    const out=personnelFormContract({payScheme:'MONTHLY',isContractor:false,contracts:[contract()]},today);
    expect(out.contractor).toBe(true);expect(out.contractId).toBe(1);expect(out.period?.startDate).toEqual(new Date('2026-01-01'));
  });
  it('미래 계약과 초안 계약이 현재 계약을 바꾸지 않는다',()=>{
    const out=personnelFormContract({contracts:[contract(),contract({id:2,startDate:new Date('2027-01-01'),ratioEmployee:true}),contract({id:3,status:'DRAFT',startDate:new Date('2026-11-01'),ratioEmployee:true})]},today);
    expect(out.contractor).toBe(true);expect(out.contractId).toBe(1);
  });
  it('퇴직자는 퇴직 당시 계약을 쓰고 나중의 계약으로 분류하지 않는다',()=>{
    const out=personnelFormContract({resignDate:'2026-10-31',contracts:[contract(),contract({id:2,startDate:new Date('2026-11-01'),ratioEmployee:true})]},today);
    expect(out.contractor).toBe(true);expect(out.contractId).toBe(1);
  });
  it('해지 요청서는 계약 기간·희망일·협의사항과 본인 서명란을 표시하며 근로자 사직서 조항을 넣지 않는다',()=>{
    const input=personnelFormSchema.parse({kind:'CONTRACT_TERMINATION',effectiveDate:'2026-12-20',reason:'가상 요청 사유',handover:'가상 정산 협의사항'});
    const html=personnelFormHtml({input,employee:{name:'가상 수탁자',duty:'영어 강의',phone:'000',hireDate:new Date('2024-01-01')} as any,
      company:{name:'가상 학원',stamp:'data:image/png;base64,AAAA'} as any,contractPeriod:contract()});
    for(const text of ['계약해지 요청서','2026.01.01 ~ 2026.12.31','2026.12.20','가상 요청 사유','가상 정산 협의사항','최종 용역대금','(서명)'])expect(html).toContain(text);
    expect(html).not.toContain('2024.01.01');expect(html).not.toMatch(/사직서|퇴직금|퇴직 후 2주|번복하지|stamp-anchor|data:image/);
  });
  it('빈 해지 요청서도 출력하며 입력 내용은 HTML로 실행하지 않는다',()=>{
    const html=personnelFormHtml({input:personnelFormSchema.parse({kind:'CONTRACT_TERMINATION',reason:'<script>가상</script>'}),employee:null,company:{name:'가상 학원'} as any});
    expect(html).toContain('계약해지 요청서');expect(html).toContain('&lt;script&gt;');expect(html).not.toContain('<script>');expect(html).not.toContain('기간의 정함 없음');
  });
});
