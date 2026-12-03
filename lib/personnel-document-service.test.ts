import {beforeAll,afterAll,beforeEach,describe,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({find:vi.fn(),create:vi.fn(),update:vi.fn(),pdf:vi.fn(async(_html:string)=>Buffer.from('fake-pdf'))}));
vi.mock('./db',()=>({prisma:{employee:{findUnique:m.find,update:m.update},document:{create:m.create}}}));
vi.mock('./repo',()=>({getCompany:vi.fn(async()=>({name:'가상 학원',ceo:'가상 대표',bizNo:'000',address:'가상 주소',phone:'000'})),empToDoc:(e:any)=>e,contractToDoc:vi.fn()}));
vi.mock('./pdf',()=>({htmlToPdf:m.pdf,htmlPagesToPdf:vi.fn(),htmlDocumentsToPdfs:vi.fn(),mergePdfs:vi.fn(),docGroupsToPdf:vi.fn()}));
vi.mock('./payroll-service',()=>({incentiveRosterFor:vi.fn(),rosterToStudents:vi.fn()}));
import {personnelFormSchema} from './personnel-forms';
let service:typeof import('./doc-service');
const employee={id:1,name:'가상 직원',active:false,incomeType:'FREELANCE',payScheme:'MONTHLY',isContractor:false,hireDate:new Date('2025-01-01'),resignDate:new Date('2026-11-30')};
beforeAll(async()=>{vi.stubEnv('VERCEL','1');vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-02T16:00:00Z'));service=await import('./doc-service');});
afterAll(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
beforeEach(()=>{vi.clearAllMocks();m.find.mockResolvedValue({...employee});});
describe('인사서류 발급 서비스',()=>{
  it('위탁 표시가 없는 3.3% 계약 퇴직자도 해촉증명서를 발급하고 KST 발급일을 쓴다',async()=>{
    const result=await service.genCertificate(1,'CERT_RELEASE');
    expect(result.filename).toBe('해촉증명서_가상 직원.pdf');expect(m.pdf.mock.calls[0][0]).toContain('2026년 12월 3일');
    expect(m.create).toHaveBeenCalledOnce();expect(m.update).not.toHaveBeenCalled();
  });
  it('재직자·미래 퇴직자는 화면을 우회해도 PDF와 발급 이력을 만들지 않는다',async()=>{
    for(const resignDate of [null,new Date('2026-12-04')]){
      m.find.mockResolvedValue({...employee,active:true,resignDate});
      await expect(service.genCertificate(1,'CERT_RELEASE')).rejects.toThrow('퇴직자');
    }
    expect(m.pdf).not.toHaveBeenCalled();expect(m.create).not.toHaveBeenCalled();
  });
  it('퇴직자의 소득 구분과 다른 종류로 발급을 요청하면 거절한다',async()=>{
    await expect(service.genCertificate(1,'CERT_RETIREMENT')).rejects.toThrow('해촉증명서');
    m.find.mockResolvedValue({...employee,incomeType:'EMPLOYEE'});
    await expect(service.genCertificate(1,'CERT_RELEASE')).rejects.toThrow('퇴직증명서');
    expect(m.pdf).not.toHaveBeenCalled();
  });
  it('빈 사직서는 직원 조회 없이 만들고 직원의 인사 상태를 바꾸지 않는다',async()=>{
    const result=await service.genPersonnelForm(personnelFormSchema.parse({kind:'RESIGNATION'}));
    expect(result.filename).toBe('사직서_빈양식.pdf');expect(m.find).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled();
    expect(m.create.mock.calls[0][0].data).toMatchObject({employeeId:null,type:'FORM_RESIGNATION'});
  });
  it('없는 직원에 대해서는 신청 양식도 만들지 않는다',async()=>{
    m.find.mockResolvedValue(null);await expect(service.genPersonnelForm(personnelFormSchema.parse({kind:'RESIGNATION',employeeId:99}))).rejects.toThrow('직원을 찾지');
    expect(m.pdf).not.toHaveBeenCalled();
  });
  it('위탁계약자가 사직서를 요청해도 실제 출력과 이력은 계약해지 요청서로 전환한다',async()=>{
    m.find.mockResolvedValue({...employee,payScheme:'RATIO',ratioEmployee:false});
    const result=await service.genPersonnelForm(personnelFormSchema.parse({kind:'RESIGNATION',employeeId:1,resignationReasons:['개인사유']}));
    expect(result.filename).toBe('계약해지 요청서_가상 직원.pdf');
    const html=m.pdf.mock.calls[0][0];expect(html).toContain('개인사유');expect(html).not.toContain('사직서');
    expect(m.create.mock.calls[0][0].data.type).toBe('FORM_CONTRACT_TERMINATION');expect(m.update).not.toHaveBeenCalled();
  });
  it('3.3% 근로계약은 기존 사직서를 유지하고 해지 요청서로 강제 발급할 수 없다',async()=>{
    const result=await service.genPersonnelForm(personnelFormSchema.parse({kind:'RESIGNATION',employeeId:1}));
    expect(result.filename).toBe('사직서_가상 직원.pdf');
    await expect(service.genPersonnelForm(personnelFormSchema.parse({kind:'CONTRACT_TERMINATION',employeeId:1}))).rejects.toThrow('근로계약자');
  });
  it('계약 종류와 기간은 직원 카드 대신 등록된 실제 계약에서 읽는다',async()=>{
    m.find.mockResolvedValue({...employee,contracts:[{id:77,startDate:new Date('2026-01-01'),endDate:new Date('2026-12-31'),templateKey:'HOURLY',status:'SIGNED',isContractor:true,ratioEmployee:false}]});
    const result=await service.genPersonnelForm(personnelFormSchema.parse({kind:'CONTRACT_TERMINATION',employeeId:1}));
    expect(result.filename).toContain('계약해지 요청서');expect(m.pdf.mock.calls[0][0]).toContain('2026.01.01 ~ 2026.12.31');
    expect(JSON.parse(m.create.mock.calls[0][0].data.meta).sourceContractId).toBe(77);
  });
});
