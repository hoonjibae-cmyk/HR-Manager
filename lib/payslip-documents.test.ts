import {describe,it,expect} from 'vitest';
import {buildPayslipDocumentGroups,payslipAttachmentPlan,payslipRecordHash} from './payslip-documents';
import {nonCompeteHistory} from './non-compete-statement';
import {payslipMailText} from './payslip-delivery';
const text=(html:string)=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
function fixture() {
  const employee:any={name:'가상 강사',payScheme:'RATIO',ratioEmployee:true,incomeType:'EMPLOYEE',position:'강사',schedule:'[]',hireDate:new Date('2026-01-01')};
  const payroll:any={id:10,employeeId:3,year:2026,month:11,status:'DRAFT',payScheme:'RATIO',incomeType:'EMPLOYEE',ratioEmployee:true,reissueCount:0,
    baseP:15144400,mealP:200000,carP:0,nonCompeteP:1150830,extraP:0,overtimeP:0,nightP:0,holidayP:340725,weeklyHolidayP:0,positionP:0,
    incentiveP:0,bonusP:0,unusedLeaveP:0,gross:16835955,totalDeduct:409330,net:16426625,pensionD:0,healthD:0,employmentD:0,longTermD:0,
    incomeTaxD:0,localTaxD:0,retentionD:0,parkingD:30000,expenseD:0,otherD:0,hourlyWage:22715,classRevenue:38361000,
    bizIncomeP:11495230,bizTaxD:344850,bizLocalTaxD:34480,breakdown:JSON.stringify({ratioPay:{total:15344400},wageCap:{cap:5000000,withNonCompete:true},
      nonCompete:{ratio:0.03,revenue:38361000},overtime:{lines:[{date:'2026-11-07',timeLabel:'12:00~15:00',category:'TEACHING',kind:'HOLIDAY',countedHours:10,hours:10,multiplier:1.5}],excluded:[]}})};
  const company:any={name:'가상 1관 법인',bizNo:'111-11-11111',ceo:'가상 대표1',phone:'031-111-1111',address:'가상 1관 주소',
    bizPayer:{name:'가상 2관 학원',bizNo:'222-22-22222',ceo:'가상 대표2',phone:'031-222-2222',address:'가상 2관 주소'}};
  const students:any[]=[{seq:1,status:'ENROLLED',name:'가상 학생',revenue:38361000,className:'가상 고등반'}];
  return{employee,payroll,company,terms:{payScheme:'RATIO',ratioEmployee:true,ratioPercent:0.4,ratioWageCap:5000000},students};
}
describe('근로·사업소득 명세서 분리',()=>{
  it('요청한 두 묶음·각 두 문서를 구성하고 지급처별 총액이 정확히 맞는다',()=>{
    const f=fixture(),groups=buildPayslipDocumentGroups(f);
    expect(groups.map(g=>g.kind)).toEqual(['WAGE','BUSINESS']);expect(groups.map(g=>g.documents.length)).toEqual([3,2]);
    expect(groups[0].documents.map(d=>d.label)).toEqual(['근로소득지급명세서','보강_오버타임_산정내역서','경업금지보상금명세서']);
    expect(payslipAttachmentPlan(groups[0]).map(p=>p.label)).toEqual(['근로소득지급명세서','경업금지보상금명세서']);
    expect(payslipAttachmentPlan(groups[0])[0].bodies).toHaveLength(2);
    expect(groups[1].documents.map(d=>d.label)).toEqual(['사업소득지급명세서','비율급_산정내역서']);
    expect(groups[0].gross).toBe(5340725);expect(groups[1].gross).toBe(11495230);expect(groups[1].net).toBe(11115900);
    expect(groups.reduce((n,g)=>n+g.gross,0)).toBe(f.payroll.gross);expect(groups.reduce((n,g)=>n+g.net,0)).toBe(f.payroll.net);
  });
  it('사업소득 문서 전체에 2관 정보만 사용하고 사후 공제가 아닌 500만원 지급대상 제외를 명시한다',()=>{
    const groups=buildPayslipDocumentGroups(fixture()),business=groups[1].documents.map(d=>text(d.html));
    for(const h of business) {
      expect(h).toContain('가상 2관 학원');expect(h).toContain('222-22-22222');expect(h).toContain('가상 2관 주소');expect(h).toContain('031-222-2222');
      expect(h).not.toMatch(/가상 1관|111-11-11111|031-111-1111|급여|근로계약|임금명세서|4대보험/);
    }
    expect(business[1]).toContain('3,849,170원 은 타 사업장의 근로소득에 포함되는 금액');
    expect(business[1]).toContain('기존 합산 산정 기준 5,000,000원');
    expect(business[1]).toContain('당초부터 가상 2관 학원의 사업소득 지급대상에 포함되지 않습니다.');
    expect(business[1]).toContain('사후 공제하는 금액이 아닙니다.');expect(business[1]).toContain('11,495,230원');
    expect(business[1]).toContain('경업금지보상금 1,150,830원은 별도 명세서');
  });
  it('각 메일 본문은 해당 지급처·소득의 금액만 담는다',()=>{
    const f=fixture(),groups=buildPayslipDocumentGroups(f);
    const record={...f.payroll,employee:f.employee};
    const wage=payslipMailText(record,{...groups[0],attachments:[]}),biz=payslipMailText(record,{...groups[1],attachments:[]});
    expect(wage.text).toContain('근로소득: 4,189,895원');expect(wage.text).toContain('경업금지보상금: 1,150,830원');expect(wage.text).not.toContain('11,495,230원');
    expect(biz.subject).toContain('[가상 2관 학원]');expect(biz.subject).toContain('사업소득 지급명세서');
    expect(biz.text).toContain('지급 구분: 사업소득');expect(biz.text).toContain('11,495,230원');expect(biz.text).toContain('11,115,900원');
    expect(biz.text).not.toMatch(/근로|급여|가상 1관|5,340,725/);
  });
  it('학생별 명단이 없으면 확정 월 매출로 산정 근거를 만든다',()=>{
    const f=fixture();f.students=[];const h=text(buildPayslipDocumentGroups(f)[1].documents[1].html);
    expect(h).toContain('38,361,000원');expect(h).toContain('15,344,400원');expect(h).toContain('11,495,230원');expect(h).toContain('학생별 산정 명단 없이');
  });
  it('지급처 정보가 빠지면 다른 회사 명의로 발급하지 않는다',()=>{
    const f=fixture();delete f.company.bizPayer;expect(()=>buildPayslipDocumentGroups(f)).toThrow('별도 사업장');
  });
  it('일반 근로·사업소득 명세서는 기존 한 묶음 구성을 유지한다',()=>{
    for(const type of ['EMPLOYEE','FREELANCE']) {
      const f=fixture();f.payroll={...f.payroll,incomeType:type,nonCompeteP:0,bizIncomeP:0,bizTaxD:0,bizLocalTaxD:0};f.terms.payScheme='MONTHLY';
      const groups=buildPayslipDocumentGroups(f);expect(groups).toHaveLength(1);expect(groups[0].kind).toBe('STANDARD');
      expect(groups[0].documents[0].label).toBe(type==='EMPLOYEE'?'임금명세서':'사업소득지급명세서');
    }
  });
  it('발급 메타데이터 변경과 실제 산정 금액 변경을 구분한다',()=>{
    const {payroll}=fixture();expect(payslipRecordHash(payroll)).toBe(payslipRecordHash({...payroll,status:'SENT',emailedAt:new Date(),updatedAt:new Date(),pdfPath:'abc'}));
    expect(payslipRecordHash(payroll)).not.toBe(payslipRecordHash({...payroll,gross:payroll.gross+1}));
  });
  it('보상금 전용 명세서는 학원 표시명과 최초 산정월 누적액만 담고 실제 지급처는 표시하지 않는다',()=>{
    const f=fixture();const groups=buildPayslipDocumentGroups({...f,compensationHistory:nonCompeteHistory(2026,11,1150830,[{year:2025,month:12,nonCompeteP:300000}])});
    const h=text(groups[0].documents[2].html);
    expect(h).toContain('발급 명의 목동유쌤영어학원');expect(h).not.toMatch(/실제 지급처|지급처 정보|가상 1관 법인|가상 2관 학원/);
    expect(h).toContain('이번 달 경업금지보상금 1,150,830원');expect(h).toContain('1,450,830원');expect(h).toContain('2025-12 ~ 2026-11');
    expect(h).not.toContain('비과세');
    f.payroll.breakdown=JSON.stringify({...JSON.parse(f.payroll.breakdown),nonCompeteNonTax:true});
    expect(text(buildPayslipDocumentGroups(f)[0].documents[2].html)).not.toContain('비과세');
    const wage=groups[0].documents[0].html.match(/<table class="pay">([\s\S]*?)<\/table>/)![1];
    expect(wage).toContain('4,189,895');expect(wage).not.toContain('1,150,830');
  });
  it('월급제 보상금도 한 메일의 두 첨부로, 위탁 보상금은 사업소득과 별도 메일로 나눈다',()=>{
    const f=fixture();f.payroll={...f.payroll,bizIncomeP:0,bizTaxD:0,bizLocalTaxD:0};f.terms.payScheme='MONTHLY';
    const wage=buildPayslipDocumentGroups(f);expect(wage).toHaveLength(1);expect(payslipAttachmentPlan(wage[0])).toHaveLength(2);
    f.payroll.incomeType='FREELANCE';const contractor=buildPayslipDocumentGroups(f);
    expect(contractor.map(g=>g.kind)).toEqual(['NON_COMPETE','STANDARD']);expect(contractor[1].documents[0].html).toContain('사업소득 지급명세서');
  });
});
