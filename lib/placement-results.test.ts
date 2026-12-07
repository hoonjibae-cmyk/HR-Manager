import {beforeEach,describe,it,expect,vi} from 'vitest';
const db=vi.hoisted(()=>({placementSlackResult:{findFirst:vi.fn(),findUnique:vi.fn(),create:vi.fn()}}));
vi.mock('./db',()=>({prisma:db}));
import {registerResultSnapshot,validResultSnapshot} from './placement-results';
const input={rootId:'b6aa6a58-49e0-4da7-9e11-52275f24bfa7',fingerprint:'a6aa6a58-49e0-4da7-9e11-52275f24bfa7',schedule:'화목',report:{family:'C_generic',examTitle:'반배치고사',student:{name:'학생'},score:{raw:80,max:100},areas:[{area:'독해',earned:40,possible:50}]}};
beforeEach(()=>vi.resetAllMocks());
describe('immutable placement score snapshots',()=>{
 it('uses the legacy root image token for the first snapshot',async()=>{
  db.placementSlackResult.findUnique.mockResolvedValue(null);db.placementSlackResult.create.mockImplementation(async({data})=>data);
  const result=await registerResultSnapshot({...input,alreadySent:true});
  expect(result.id).toBe(input.rootId);expect(result.state).toBe('sent');
  expect(JSON.parse(result.report).score.raw).toBe(80);
 });
 it('never replaces an existing snapshot when the same result is requested again',async()=>{
  const stored={id:input.rootId,report:JSON.stringify(input.report),state:'sent'};db.placementSlackResult.findUnique.mockResolvedValue(stored);
  const result=await registerResultSnapshot({...input,report:{...input.report,score:{raw:95,max:100}}});
  expect(result).toBe(stored);expect(db.placementSlackResult.create).not.toHaveBeenCalled();expect(JSON.parse(result.report).score.raw).toBe(80);
 });
 it('stores the next attempt under a different image token and pending delivery',async()=>{
  db.placementSlackResult.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({id:input.rootId});db.placementSlackResult.create.mockImplementation(async({data})=>data);
  const result=await registerResultSnapshot(input);expect(result.id).toBe(input.fingerprint);expect(result.state).toBe('pending');
 });
 it('rejects invalid or missing score data',()=>{
  expect(validResultSnapshot(input)).toBe(true);expect(validResultSnapshot({...input,report:{...input.report,score:{raw:null,max:100}}})).toBe(false);
  expect(validResultSnapshot({...input,rootId:'invalid'})).toBe(false);
 });
 it('legacy fingerprint가 달라도 같은 답안지와 점수면 마지막 발송 기록을 재사용하고 이미지는 바꾸지 않는다',async()=>{
  const previous={...input.report,sourceScan:{id:'same'},examDate:null};const sent={id:input.rootId,report:JSON.stringify(previous),state:'sent'};
  db.placementSlackResult.findUnique.mockResolvedValue(null);db.placementSlackResult.findFirst.mockResolvedValue(sent);
  const result=await registerResultSnapshot({...input,report:{...previous,examDate:'2026-12-03',student:{name:'학생',school:'다른 학교'}}});expect(result).toBe(sent);expect(db.placementSlackResult.create).not.toHaveBeenCalled();expect(JSON.parse(sent.report).examDate).toBeNull();
 });
 it('점수가 같아도 다른 답안지는 pending으로 저장한다',async()=>{
  db.placementSlackResult.findFirst.mockResolvedValue({id:input.rootId,report:JSON.stringify({...input.report,sourceScan:{id:'first'}}),state:'sent'});
  db.placementSlackResult.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({id:input.rootId});db.placementSlackResult.create.mockImplementation(async({data})=>data);
  expect((await registerResultSnapshot({...input,report:{...input.report,sourceScan:{id:'second'}}})).state).toBe('pending');
 });
 it('80→90→80 정정도 새 이력으로 보관하고 재시도는 같은 이력을 재사용한다',async()=>{
  const first={id:input.rootId,state:'sent',report:JSON.stringify({...input.report,sourceScan:{id:'same'}})};
  const latest={id:'latest',state:'sent',report:JSON.stringify({...input.report,score:{raw:90,max:100},sourceScan:{id:'same'}})};
  db.placementSlackResult.findFirst.mockResolvedValue(latest);db.placementSlackResult.findUnique.mockResolvedValueOnce(first).mockResolvedValueOnce(null).mockResolvedValueOnce(first);db.placementSlackResult.create.mockImplementation(async({data})=>data);
  const result=await registerResultSnapshot({...input,report:{...input.report,sourceScan:{id:'same'}}});expect(result.state).toBe('pending');expect(result.id).not.toBe(first.id);
  db.placementSlackResult.findUnique.mockResolvedValueOnce(first).mockResolvedValueOnce(result);
  expect(await registerResultSnapshot({...input,report:{...input.report,sourceScan:{id:'same'}}})).toBe(result);
 });
});
