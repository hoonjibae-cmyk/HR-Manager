import {describe,it,expect,vi} from 'vitest';
import {deliverPayslip,payslipMailText,PayslipHeldError} from './payslip-delivery';
import {payslipRecordHash} from './payslip-documents';
function fake() {
  const state:any={record:{id:101,employeeId:7,employee:{name:'가상 강사'},year:2026,month:11,reissueCount:0,status:'DRAFT',incomeType:'EMPLOYEE',gross:16835955,net:16426625,bizIncomeP:11495230},logs:[]};
  let serial=Promise.resolve();
  const db:any={payrollRecord:{findUnique:vi.fn(async()=>structuredClone(state.record)),update:vi.fn(async({data}:any)=>Object.assign(state.record,data))},
    emailLog:{findFirst:vi.fn(async({where}:any)=>state.logs.find((r:any)=>Object.entries(where).every(([k,v])=>r[k]===v)) || null),
      findMany:vi.fn(async({where}:any)=>state.logs.filter((r:any)=>Object.entries(where).every(([k,v])=>r[k]===v))),
      create:vi.fn(async({data}:any)=>{const row={id:state.logs.length+1,...data};state.logs.push(row);return structuredClone(row);}),
      update:vi.fn(async({where,data}:any)=>{const row=state.logs.find((r:any)=>r.id===where.id);Object.assign(row,data);return row;})},
    $queryRaw:vi.fn(async()=>[]),$transaction:vi.fn((fn:any)=>{const task=serial.then(()=>fn(db));serial=task.catch(()=>{});return task;})};
  const groups:any[]=[{kind:'WAGE',payerName:'가상1관',gross:5340725,totalDeduct:30000,net:5310725,attachments:[{filename:'임금명세서.pdf',content:Buffer.from('wage')},{filename:'보강.pdf',content:Buffer.from('ot')}]},
    {kind:'BUSINESS',payerName:'가상2관',gross:11495230,totalDeduct:379330,net:11115900,attachments:[{filename:'사업소득.pdf',content:Buffer.from('biz')},{filename:'비율급.pdf',content:Buffer.from('ratio')}]}];
  const render=vi.fn(async()=>({recordHash:payslipRecordHash(state.record),sourceHash:`source:${state.record.reissueCount}:${state.record.gross}`,groups}));
  const transport:any={sendMail:vi.fn(async()=>({messageId:'<mock@local>'}))};
  const send=(to='fake@example.invalid')=>deliverPayslip(structuredClone(state.record),to,{db,render,transport,from:'가상 발신자 <hr@example.invalid>'});
  return{state,db,render,transport,send,groups};
}
describe('지급처별 명세서 이메일 발송',()=>{
  it('같은 주소로 두 통을 보내고 두 통 모두 성공했을 때만 전체 발송 완료로 표시한다',async()=>{
    const f=fake();const result=await f.send();expect(result).toEqual({emailsSent:2,emailsSkipped:0});
    expect(f.transport.sendMail).toHaveBeenCalledTimes(2);const messages=f.transport.sendMail.mock.calls.map((c:any)=>c[0]);
    expect(messages.map((m:any)=>m.to)).toEqual(['fake@example.invalid','fake@example.invalid']);
    expect(messages[0].from).toEqual({name:'가상1관',address:'hr@example.invalid'});expect(messages[1].from.name).toBe('가상2관');
    expect(messages[0].attachments.map((a:any)=>a.filename)).toEqual(['임금명세서.pdf','보강.pdf']);expect(messages[1].attachments.map((a:any)=>a.filename)).toEqual(['사업소득.pdf','비율급.pdf']);
    expect(f.state.logs.map((r:any)=>r.kind)).toEqual(['WAGE','BUSINESS']);expect(f.state.logs.every((r:any)=>r.status==='SENT')).toBe(true);expect(f.state.record.status).toBe('SENT');
  });
  it('두 번째 메일만 실패하면 재시도에서 성공한 첫 메일은 다시 보내지 않는다',async()=>{
    const f=fake();f.transport.sendMail.mockResolvedValueOnce({messageId:'wage'}).mockRejectedValueOnce(new Error('가상 SMTP 실패'));
    await expect(f.send()).rejects.toThrow('가상 SMTP 실패');expect(f.state.record.status).toBe('DRAFT');expect(f.state.logs.map((r:any)=>r.status)).toEqual(['SENT','FAILED']);
    expect(await f.send()).toEqual({emailsSent:1,emailsSkipped:1});expect(f.transport.sendMail).toHaveBeenCalledTimes(3);expect(f.state.record.status).toBe('SENT');
    expect(f.transport.sendMail.mock.calls[2][0].subject).toContain('사업소득');
  });
  it('부분 발송 뒤 금액 또는 수신주소가 달라지면 서로 다른 자료를 섞어 보내지 않는다',async()=>{
    for(const change of ['amount','recipient']){
      const f=fake();f.transport.sendMail.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('가상 실패'));await expect(f.send()).rejects.toThrow();
      if(change==='amount')f.state.record.gross++;
      await expect(f.send(change==='recipient'?'other@example.invalid':undefined)).rejects.toThrow('변경');expect(f.transport.sendMail).toHaveBeenCalledTimes(2);
    }
  });
  it('정정 차수가 바뀌면 두 문서 모두 정정본으로 다시 발송한다',async()=>{
    const f=fake();await f.send();f.state.record.reissueCount=1;f.state.record.status='DRAFT';await f.send();
    expect(f.transport.sendMail).toHaveBeenCalledTimes(4);expect(f.transport.sendMail.mock.calls[2][0].subject).toContain('[정정]');
    expect(f.state.logs.slice(-2).every((r:any)=>r.revision===1)).toBe(true);
  });
  it('모든 첨부가 준비되지 않으면 메일을 먼저 발송하지 않는다',async()=>{
    const f=fake();f.render.mockRejectedValueOnce(new Error('가상 PDF 실패'));await expect(f.send()).rejects.toThrow('PDF');
    expect(f.transport.sendMail).not.toHaveBeenCalled();expect(f.state.logs).toHaveLength(0);
  });
  it('SMTP 성공 뒤 로그 저장이 실패하면 미확정 상태를 유지해 자동 중복 전송을 막는다',async()=>{
    const f=fake();f.db.emailLog.update.mockRejectedValueOnce(new Error('가상 DB 실패'));await expect(f.send()).rejects.toThrow('DB');
    expect(f.state.logs[0].status).toBe('PENDING');await expect(f.send()).rejects.toThrow('발송 결과');expect(f.transport.sendMail).toHaveBeenCalledTimes(1);
  });
  it('이미 처리 중인 동일 문서는 동시 호출에서 다시 보내지 않는다',async()=>{
    const f=fake();let release:any;let started:any;const gate=new Promise(r=>{started=r;});
    f.transport.sendMail.mockImplementationOnce(()=>{started();return new Promise(r=>{release=r;});});
    const first=f.send();await gate;await expect(f.send()).rejects.toThrow('발송 결과');release({});await first;expect(f.transport.sendMail).toHaveBeenCalledTimes(2);
  });
  // 발송 보류(v1.77.0) — 첨부를 만드는 몇 초 사이에 건 보류도 들어야 한다
  it('첨부를 만든 뒤 발송 보류가 걸려 있으면 한 통도 보내지 않고 보류로 알린다(실패가 아니다)',async()=>{
    const f=fake();const held=vi.fn(async()=>true);
    const run=()=>deliverPayslip(structuredClone(f.state.record),'fake@example.invalid',{db:f.db,render:f.render,transport:f.transport,from:'가상 발신자 <hr@example.invalid>',held});
    await expect(run()).rejects.toBeInstanceOf(PayslipHeldError);
    expect(f.render).toHaveBeenCalledTimes(1);expect(held).toHaveBeenCalledTimes(1);
    expect(f.transport.sendMail).not.toHaveBeenCalled();expect(f.state.logs).toHaveLength(0);expect(f.state.record.status).toBe('DRAFT');
  });
  it('보류가 아니면 예전과 같이 보내고, 보내기 시작한 뒤에는 다시 묻지 않는다(두 통 중 한 통만 나가지 않게)',async()=>{
    const f=fake();const held=vi.fn(async()=>false);
    const result=await deliverPayslip(structuredClone(f.state.record),'fake@example.invalid',{db:f.db,render:f.render,transport:f.transport,from:'가상 발신자 <hr@example.invalid>',held});
    expect(result).toEqual({emailsSent:2,emailsSkipped:0});expect(held).toHaveBeenCalledTimes(1);expect(f.state.record.status).toBe('SENT');
  });
  it('일반 직원은 기존 한 통 발송을 유지한다',async()=>{
    const f=fake();f.groups.splice(0,2,{...f.groups[0],kind:'STANDARD'});await f.send();expect(f.transport.sendMail).toHaveBeenCalledTimes(1);
    expect(f.transport.sendMail.mock.calls[0][0].from).toBe('가상 발신자 <hr@example.invalid>');
  });
  it('이전 서식 일부가 발송된 뒤 구성이 달라져도 다른 종류 메일을 먼저 보내지 않는다',async()=>{
    const f=fake();f.state.logs.push({id:1,payrollId:101,revision:0,kind:'STANDARD',status:'SENT',sourceHash:'old-format',to:'fake@example.invalid'});
    await expect(f.send()).rejects.toThrow('서식');expect(f.transport.sendMail).not.toHaveBeenCalled();
  });
  it('보상금이 있는 근로 메일 본문은 근로소득과 보상금을 구분해 표시한다',()=>{
    const f=fake(),group={...f.groups[0],nonCompete:{main:{gross:4189895,totalDeduct:30000,net:4159895},compensation:{gross:1150830,totalDeduct:0,net:1150830}}};
    const mail=payslipMailText(f.state.record,group);expect(mail.text).toContain('근로소득: 4,189,895원');
    expect(mail.text).toContain('경업금지보상금: 1,150,830원');expect(mail.text).toContain('각각 별도 파일');expect(mail.text).not.toMatch(/11,495,230원|실제 지급처/);
  });
  it('사업소득 메일의 정정 본문에도 급여·근로 문구나 다른 지급처 금액이 들어가지 않는다',()=>{
    const f=fake(),r={...f.state.record,reissueCount:2,firstSentAt:new Date('2026-12-01')};
    const mail=payslipMailText(r,f.groups[1]);expect(mail.text).toContain('사업소득');expect(mail.text).toContain('최초 발급일');expect(mail.text).not.toMatch(/급여|근로|가상1관|5,340,725/);
  });
});
