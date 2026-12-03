import { describe,it,expect } from 'vitest';
import { certificateBlockReason,isFormerEmployee,terminationCertificateType,personnelFormSchema,RESIGNATION_REASONS } from './personnel-forms';
import { personnelFormHtml } from './documents-personnel';
import { certRetirementHtml,certReleaseHtml } from './documents-pay';
const today='2026-12-03';
const employee:any={name:'가상 직원',active:false,incomeType:'EMPLOYEE',hireDate:new Date('2025-01-01'),resignDate:new Date('2026-11-30'),
  birth:'1990-01-01',position:'강사',department:'교수부',address:'가상 주소',rrn:'000000-0000000'};
const company:any={name:'가상 학원',ceo:'가상 대표',bizNo:'000-00-00000',address:'가상 주소',phone:'000',stamp:'data:image/png;base64,AAAA'};
const text=(s:string)=>s.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');

describe('퇴직·해촉증명서 계약별 표시와 발급 조건',()=>{
  it('재직자와 미래 퇴직 예정자에게는 둘 다 표시·발급하지 않는다',()=>{
    for(const e of [{...employee,active:true,resignDate:null},{...employee,resignDate:'2026-12-04'}]) {
      expect(terminationCertificateType(e,today)).toBeNull();
      for(const type of ['CERT_RETIREMENT','CERT_RELEASE'] as const)expect(certificateBlockReason(e,type,today)).toContain('퇴직자');
    }
  });
  it('3.3% 근로계약도 위탁 여부와 관계없이 해촉증명서만 표시한다',()=>{
    for(const isContractor of [true,false]) {
      const e={...employee,incomeType:'FREELANCE',isContractor,payScheme:'MONTHLY'};
      expect(terminationCertificateType(e,today)).toBe('CERT_RELEASE');
      expect(certificateBlockReason(e,'CERT_RELEASE',today)).toBeNull();
      expect(certificateBlockReason(e,'CERT_RETIREMENT',today)).toContain('해촉증명서');
    }
  });
  it('근로소득 계약은 완전비율제 근로자를 포함해 퇴직증명서만 발급한다',()=>{
    const e={...employee,payScheme:'RATIO',ratioEmployee:true};
    expect(terminationCertificateType(e,today)).toBe('CERT_RETIREMENT');
    expect(certificateBlockReason(e,'CERT_RETIREMENT',today)).toBeNull();
    expect(certificateBlockReason(e,'CERT_RELEASE',today)).toContain('퇴직증명서');
  });
  it('퇴직 표시가 있어도 퇴사일이 없거나 입사일보다 빠르면 증명 발급을 막는다',()=>{
    expect(isFormerEmployee({...employee,resignDate:null},today)).toBe(true);
    expect(certificateBlockReason({...employee,resignDate:null},'CERT_RETIREMENT',today)).toContain('먼저 입력');
    expect(certificateBlockReason({...employee,resignDate:'2024-12-31'},'CERT_RETIREMENT',today)).toContain('입사일보다');
  });
  it('퇴직 당일부터 허용하고 재직·경력 증명서에는 퇴직 조건을 적용하지 않는다',()=>{
    expect(certificateBlockReason({...employee,resignDate:today},'CERT_RETIREMENT',today)).toBeNull();
    expect(certificateBlockReason({...employee,active:true,resignDate:null},'CERT_CAREER',today)).toBeNull();
  });
});
describe('인사서류 입력과 출력',()=>{
  it('실재하지 않는 날짜, 거꾸로 된 기간, 길거나 알 수 없는 입력을 거절한다',()=>{
    for(const patch of [{formDate:'2026-02-30'},{startDate:'2026-12-03',endDate:'2026-12-01'},{employeeId:0},{reason:'x'.repeat(801)},{unexpected:true}])
      expect(personnelFormSchema.safeParse({kind:'LEAVE_REQUEST',...patch}).success).toBe(false);
    expect(personnelFormSchema.safeParse({kind:'RETURN_REQUEST',endDate:'2026-12-10',effectiveDate:'2026-12-01'}).success).toBe(false);
  });
  it('사직서는 제공 양식의 9개 사유·준수사항·서명란을 보존하며 회사 인감을 찍지 않는다',()=>{
    const input=personnelFormSchema.parse({kind:'RESIGNATION',resignationReasons:['기타'],reason:'가상 사유',effectiveDate:'2026-12-31'});
    const html=personnelFormHtml({input,employee,company}),plain=text(html);
    for(const reason of RESIGNATION_REASONS)expect(plain).toContain(reason);
    for(const label of ['현주소','사직희망일','자유의사','준수사항','인수·인계','퇴직 후 2주','작성일','상기작성인','(서명)'])expect(plain).toContain(label);
    expect(plain).toContain('가상 사유');expect(plain).toContain('2026.12.31');expect(html).not.toContain('data:image');
  });
  it('직원을 고르지 않으면 빈 신청 양식으로 출력하고 입력 내용은 HTML로 실행하지 않는다',()=>{
    const input=personnelFormSchema.parse({kind:'LEAVE_REQUEST',reason:'<script>가상</script>'});
    const html=personnelFormHtml({input,employee:null,company});
    expect(html).not.toContain(employee.name);expect(html).toContain('&lt;script&gt;');expect(html).not.toContain('<script>');
    expect(html).toContain('휴직신청서');expect(html).not.toContain('stamp-anchor');
  });
  it('퇴직증명서는 퇴직일과 회사 직인을 표시하며 해촉증명서로 바꾸지 않는다',()=>{
    const html=certRetirementHtml({employee,company,issueDate:new Date(today),purpose:'가상 제출처'});
    expect(html).toContain('퇴 직 증 명 서');expect(html).toContain('2026년 11월 30일자로 퇴직');
    expect(html).toContain('stamp-anchor');expect(html).not.toContain('해촉');expect(html).not.toContain(employee.rrn);
  });
  it('3.3% 계약의 해촉증명서는 위탁계약으로 단정하지 않고 미입력 해촉 사유를 만들지 않는다',()=>{
    const html=certReleaseHtml({employee:{...employee,incomeType:'FREELANCE'},company});
    expect(html).toContain('해 촉 증 명 서');expect(html).not.toContain('위탁계약');expect(html).not.toContain('계약기간 만료');
  });
});
