import {describe,it,expect,vi} from 'vitest';
import {createHmac} from 'node:crypto';
vi.mock('./db',()=>({prisma:{}}));
vi.mock('./payroll-service',()=>({runPayrollMonth:vi.fn()}));
vi.mock('./activity',()=>({logActivity:vi.fn()}));
import {openRevenueReview,saveRevenueReview,calculateRevenueReview,fetchStudentCardRevenue,validateRevenueRows,revenueTeacherStatuses} from './student-card-revenue';
import {incentiveSourceHash,revenueContractHash} from './student-card-incentive';
import {pendingStudentCardRevenue} from './student-card-revenue-state';
const date=(s:string)=>new Date(`${s}T00:00:00Z`);
function fake() {
  const student={studentId:1,name:'가상 학생',className:'가상반',school:'가상고 1학년',status:'NEW',enrollDate:'2026-11-01',withdrawDate:null,
    sessions:8,fullSessions:8,sessionsIn:8,sessionsOut:null,note:''};
  const snapshot={month:'2026-11',teacher:'가상 담임',students:[student]};
  const state:any={review:null,receipt:{employeeId:101,year:2026,month:11,requestId:'11111111-1111-4111-8111-111111111111',sourceHash:incentiveSourceHash(snapshot),snapshot,kind:'REVENUE',units:1},
    employee:{id:101,name:'가상 담임',hireDate:date('2020-01-01'),resignDate:null,contracts:[{id:1,status:'ACTIVE',templateKey:'RATIO',startDate:date('2026-01-01'),endDate:null,ratioPercent:0.45}]},
    payroll:{status:'DRAFT'},roster:[{name:'이전 자료',revenue:123}],others:[]};
  const source:any={ok:true,requestId:state.receipt.requestId,sourceHash:state.receipt.sourceHash,financeHash:'a'.repeat(64),rosterStale:false,
    rows:[{...student,settledBilled:375000,examCredit:5000,expectedRevenue:380000,suggestedRevenue:380000,requiresManual:false,notes:[],charges:[]}],changes:[]};
  const db:any={
    employee:{findUnique:vi.fn(async()=>structuredClone(state.employee)),findMany:vi.fn(async()=>[structuredClone(state.employee)])},
    payrollRecord:{findUnique:vi.fn(async()=>structuredClone(state.payroll)),findMany:vi.fn(async()=>[{...state.payroll,employeeId:101}])},
    studentCardIncentiveReview:{findUnique:vi.fn(async()=>structuredClone(state.receipt)),findMany:vi.fn(async()=>state.receipt?[structuredClone(state.receipt)]:[]),
      updateMany:vi.fn(async({data}:any)=>{Object.assign(state.receipt,data);return{count:1};})},
    studentCardRevenueReview:{findUnique:vi.fn(async()=>structuredClone(state.review)),
      findMany:vi.fn(async({where}:any)=>where.employeeId?.not?[...state.others]:state.review?[structuredClone(state.review)]:[]),
      upsert:vi.fn(async({create,update}:any)=>{state.review=state.review?{...state.review,...update}:create;return structuredClone(state.review);}),
      update:vi.fn(async({data}:any)=>{Object.assign(state.review,data);return structuredClone(state.review);}),
      updateMany:vi.fn(async({where,data}:any)=>{if(!state.review || state.review.version!==where.version)return{count:0};Object.assign(state.review,data);return{count:1};})},
    incentiveStudent:{deleteMany:vi.fn(async()=>{state.roster=[];}),createMany:vi.fn(async({data}:any)=>{state.roster=data;})},
    $queryRaw:vi.fn(async()=>[]),$transaction:vi.fn(async(fn:any)=>{const before=structuredClone(state);try{return await fn(db);}catch(e){Object.assign(state,before);throw e;}}),
  };
  const fetchSource=vi.fn(async()=>structuredClone(source)),calculate=vi.fn(async()=>({records:[{employeeId:101}]})) as any,audit=vi.fn(async()=>{});
  const deps={db,fetchSource,calculate,audit};
  const open=(refresh=false)=>openRevenueReview(101,2026,11,refresh,'가상 관리자',deps);
  const save=(final=false,extra:any={})=>saveRevenueReview({employeeId:101,year:2026,month:11,version:state.review?.version,rows:[{studentId:1,amount:380000,note:'',reviewed:true}],final,actor:'가상 관리자',...extra},deps);
  return{db,state,source,deps,open,save};
}
describe('매출 검토·최종확정',()=>{
  it('수업 0회·매출 0원은 신규 검토에서 자동 확인하며 비고 없이 0원으로 확정할 수 있다',async()=>{
    const f=fake();Object.assign(f.source.rows[0],{sessions:0,settledBilled:0,examCredit:0,expectedRevenue:0,suggestedRevenue:0,requiresManual:true});
    f.state.receipt.snapshot.students[0].sessions=0;
    const d=await f.open();expect(d.review.rows[0]).toMatchObject({amount:0,reviewed:true,note:''});
    await f.save(true,{rows:[{studentId:1,amount:0,note:'',reviewed:false}]});
    expect(f.state.review.status).toBe('CONFIRMED');expect(f.state.review.rows[0].reviewed).toBe(true);
    expect(f.state.roster[0].revenue).toBe(0);expect(f.state.roster[0].sessions).toBe(0);
  });
  it('기존 임시 검토의 0회·0원도 새로 불러오기 없이 적용하고 금액·비고·버전은 보존한다',async()=>{
    const f=fake();await f.open();Object.assign(f.state.review.sourceSnapshot.rows[0],{sessions:0,settledBilled:0,examCredit:0,expectedRevenue:0,suggestedRevenue:0,requiresManual:true});
    f.state.review.rows[0]={studentId:1,amount:0,note:'기존 비고',reviewed:false};const version=f.state.review.version;
    const d=await f.open();expect(d.review.rows[0]).toEqual({studentId:1,amount:0,note:'기존 비고',reviewed:true});
    expect(d.review.version).toBe(version);expect(f.state.review.rows[0].reviewed).toBe(false);
    expect(f.db.studentCardRevenueReview.upsert).toHaveBeenCalledTimes(1);expect(f.deps.calculate).not.toHaveBeenCalled();
  });
  it('수업 0회라도 실제 청구액 또는 수동 입력액이 있으면 확인을 유지한다',async()=>{
    const f=fake();Object.assign(f.source.rows[0],{sessions:0,expectedRevenue:0});await f.open();
    expect(f.state.review.rows[0].reviewed).toBe(false);
    await expect(f.save(true,{rows:[{studentId:1,amount:380000,note:'',reviewed:false}]})).rejects.toMatchObject({status:400});
    const g=fake();Object.assign(g.source.rows[0],{sessions:0,settledBilled:0,examCredit:0,expectedRevenue:0,suggestedRevenue:0,requiresManual:true});await g.open();
    await expect(g.save(true,{rows:[{studentId:1,amount:10000,note:'',reviewed:true}]})).rejects.toMatchObject({status:400});
  });
  it('조회·임시 저장만으로 기존 산정 명단을 바꾸지 않는다',async()=>{
    const f=fake();await f.open();expect(f.state.review.status).toBe('DRAFT');expect(f.state.review.rows[0].reviewed).toBe(false);
    await f.save();expect(f.state.roster).toEqual([{name:'이전 자료',revenue:123}]);expect(f.deps.calculate).not.toHaveBeenCalled();
  });
  it('학생별 검토를 마치고 최종확정한 금액만 산정하며 기존 회차·계약 비율을 유지한다',async()=>{
    const f=fake();await f.open();await f.save(true);
    expect(f.state.review.status).toBe('CONFIRMED');expect(f.state.review.calculatedAt).toBeInstanceOf(Date);
    expect(f.state.roster[0].revenue).toBe(380000);expect(f.state.roster[0].sessions).toBe(8);expect(f.state.roster[0].sharePercent).toBeNull();
    expect(f.deps.calculate).toHaveBeenCalledWith(2026,11,{},[101]);expect(f.deps.audit).toHaveBeenCalled();
  });
  it('미확인·학생 누락·학생 중복·수동 조정 사유 누락을 차단하고 명시적 0원은 허용한다',async()=>{
    const f=fake();await f.open();
    for(const rows of [[{studentId:1,amount:380000,note:'',reviewed:false}],[],[{studentId:2,amount:380000,note:'',reviewed:true}],
      [{studentId:1,amount:100000,note:'',reviewed:true}],[{studentId:1,amount:-1,note:'조정',reviewed:true}]])
      await expect(f.save(true,{rows})).rejects.toMatchObject({status:400});
    await f.save(true,{rows:[{studentId:1,amount:0,note:'해당 월 다른 담임으로 매출 배분',reviewed:true}]});expect(f.state.roster[0].revenue).toBe(0);
  });
  it('수납이 바뀌면 입력은 보존하고 재검토를 요구한다',async()=>{
    const f=fake();await f.open();await f.save(false);f.source.financeHash='b'.repeat(64);
    const d=await f.open();expect(d.needsRefresh).toBe(true);expect(d.review.rows[0].amount).toBe(380000);
    await expect(f.save(true)).rejects.toMatchObject({status:409});await f.open(true);expect(f.state.review.rows[0].reviewed).toBe(false);
  });
  it.each(['roster','receipt','contract','version','SENT'])('%s 변경·잠금은 기존 매출을 덮어쓰지 않는다',async mode=>{
    const f=fake();await f.open();const version=f.state.review.version;
    if(mode==='roster')f.source.rosterStale=true;
    if(mode==='receipt')f.state.receipt.requestId='22222222-2222-4222-8222-222222222222';
    if(mode==='contract')f.state.employee.contracts[0].ratioPercent=0.5;
    if(mode==='version')f.state.review.version++;
    if(mode==='SENT')f.state.payroll.status='SENT';
    await expect(f.save(true,{version})).rejects.toMatchObject({status:409});expect(f.state.roster[0].revenue).toBe(123);
  });
  it('부원장 미확인·매출 계약이 아닌 경우 차단한다',async()=>{
    const f=fake();f.state.receipt=null;await expect(f.open()).rejects.toMatchObject({status:409});
    const g=fake();g.state.employee.contracts[0].templateKey='MONTHLY';await expect(g.open()).rejects.toMatchObject({status:422});
  });
  it('산정 실패 시 확정값을 보존하고 산정만 재시도한다',async()=>{
    const f=fake();await f.open();f.deps.calculate.mockRejectedValueOnce(new Error('가상 산정 실패'));
    await expect(f.save(true)).rejects.toThrow('가상 산정 실패');expect(f.state.review.status).toBe('CONFIRMED');expect(f.state.review.calculatedAt).toBeNull();
    await calculateRevenueReview(101,2026,11,f.state.review.version,f.deps);expect(f.state.review.calculatedAt).toBeInstanceOf(Date);
    expect(f.db.incentiveStudent.createMany).toHaveBeenCalledTimes(1);
  });
  it('급여 엔진이 해당 선생님을 산정하지 않았을 때 반영 완료로 표시하지 않는다',async()=>{
    const f=fake();await f.open();f.deps.calculate.mockResolvedValueOnce({records:[]});
    await expect(f.save(true)).rejects.toMatchObject({status:409});expect(f.state.review.calculatedAt).toBeNull();
  });
  it('확정 후 임의 수정은 차단하고 새 검토를 시작할 때 이전 값을 감사 이력에 남긴다',async()=>{
    const f=fake();await f.open();await f.save(true);await expect(f.save()).rejects.toMatchObject({status:409});
    await f.open(true);expect(f.state.review.status).toBe('DRAFT');expect(f.deps.audit).toHaveBeenLastCalledWith(expect.objectContaining({meta:expect.objectContaining({previous:expect.objectContaining({status:'CONFIRMED'})})}));
  });
  it('혼합 계약의 본인 학생 수 인센티브는 확인된 가중 인원을 함께 전달한다',async()=>{
    const f=fake();Object.assign(f.state.employee.contracts[0],{templateKey:'INCENTIVE',incRevenuePercent:0.1,incScope:'OWN',incPerStudent:10000,incThreshold:10});
    await f.open();await f.save(true);expect(f.deps.calculate).toHaveBeenCalledWith(2026,11,{101:{studentUnits:1}},[101]);
  });
  it('매출 계약별 버튼 상태는 수신 전 비활성·수신 후 검토 대기를 구분한다',async()=>{
    const f=fake();let rows=await revenueTeacherStatuses(2026,11,f.db);expect(rows[0]).toMatchObject({hasReceipt:true,finalized:false});
    f.state.receipt=null;rows=await revenueTeacherStatuses(2026,11,f.db);expect(rows[0].hasReceipt).toBe(false);
  });
});
describe('최종확정·산정 완료 전 발송 방지',()=>{
  it('확정 자료가 없어도 과거 엑셀 수동 산정은 막지 않는다',async()=>{const f=fake();f.state.receipt=null;expect((await pendingStudentCardRevenue(f.db,2026,11,[101])).size).toBe(0);});
  it('미확정·변경 계약·새 확인 자료는 산정과 발송을 막는다',async()=>{
    const f=fake();await f.open();expect((await pendingStudentCardRevenue(f.db,2026,11,[101],true)).has(101)).toBe(true);
    await f.save(true);expect((await pendingStudentCardRevenue(f.db,2026,11,[101])).size).toBe(0);
    f.state.employee.contracts[0].ratioPercent=0.5;expect((await pendingStudentCardRevenue(f.db,2026,11,[101])).has(101)).toBe(true);
  });
  it('산정 실패한 확정 자료는 재산정은 허용하되 발송은 막는다',async()=>{
    const f=fake();await f.open();await f.save(true);f.state.review.calculatedAt=null;
    expect((await pendingStudentCardRevenue(f.db,2026,11,[101],true)).size).toBe(0);
    expect((await pendingStudentCardRevenue(f.db,2026,11,[101])).has(101)).toBe(true);
  });
});
describe('서버 간 원본 조회',()=>{
  it('본문·조회 경로·시각에 서명하고 임의 학생 ID를 보내지 않는다',async()=>{
    vi.stubEnv('STUDENT_CARD_DIRECTORY_API_KEY','local-test-secret');const f=fake();let request:any;
    const fetcher=vi.fn(async(url:any,init:any)=>{request={url,init};return new Response(JSON.stringify(f.source),{status:200});}) as any;
    f.source.financeHash=incentiveSourceHash(f.source.rows);await fetchStudentCardRevenue(f.state.receipt,fetcher);
    const time=request.init.headers['x-hr-timestamp'];expect(request.init.headers['x-hr-signature']).toBe(createHmac('sha256','local-test-secret').update(`POST\n/api/integrations/hr-incentive/revenue\n${time}\n${request.init.body}`).digest('hex'));
    expect(JSON.parse(request.init.body)).not.toHaveProperty('students');vi.unstubAllEnvs();
  });
  it('다른 원본 ID 응답은 거절한다',async()=>{
    vi.stubEnv('STUDENT_CARD_DIRECTORY_API_KEY','local-test-secret');const f=fake();
    await expect(fetchStudentCardRevenue(f.state.receipt,vi.fn(async()=>new Response(JSON.stringify({...f.source,requestId:'다른 ID'}),{status:200})) as any)).rejects.toMatchObject({status:502});vi.unstubAllEnvs();
  });
});
