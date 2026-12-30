vi.mock('./placement-consultations',()=>({dispatchConsultations:vi.fn()}));
import {beforeEach,describe,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({db:{employee:{findFirst:vi.fn()},placementSlackThread:{upsert:vi.fn(),findUnique:vi.fn(),findUniqueOrThrow:vi.fn(),create:vi.fn(),update:vi.fn(),updateMany:vi.fn()},placementSlackReply:{findUnique:vi.fn(),findUniqueOrThrow:vi.fn(),findFirst:vi.fn(),findMany:vi.fn(),update:vi.fn(),updateMany:vi.fn(),count:vi.fn(),upsert:vi.fn()},placementSlackResult:{findFirst:vi.fn(),findUnique:vi.fn(),findUniqueOrThrow:vi.fn(),update:vi.fn(),updateMany:vi.fn()},placementSlackEvent:{upsert:vi.fn(),updateMany:vi.fn(),findMany:vi.fn(),findUniqueOrThrow:vi.fn(),update:vi.fn()}}}));
vi.mock('./db',()=>({prisma:mocks.db}));
import {dispatchPlacementReplies,enqueuePlacementEvent,handlePlacementAction,sendPlacementRequest} from './placement-reply-service';
const id='b6aa6a58-49e0-4da7-9e11-52275f24bfa7';
const thread={id,channel:'C06PAG818TZ',rootTs:'1794447900.000001',studentName:'학생',requestedBy:'staff',ownerEmpNo:'001',ownerSlackId:'UOWNER',originalText:'반배정 요청',originalBlocks:'[]',state:'sent'};
const reply={id:'reply',threadId:id,replyTs:'1794447937.000001',versionTs:'1794447937.000001',authorSlackId:'UMANAGER',authorName:'관리자',text:'M7S 화목',state:'sent',recipientSlackId:'UOWNER',dmChannel:'D1',dmTs:'1794447938.000001',acknowledgedAt:null,syncedAt:null,thread};
const fetchMock=vi.fn();
beforeEach(()=>{vi.resetAllMocks();vi.stubGlobal('fetch',fetchMock);fetchMock.mockResolvedValue({json:async()=>({ok:true,channel:'D1',ts:'1794447938.000001'})});mocks.db.placementSlackReply.updateMany.mockResolvedValue({count:1});mocks.db.placementSlackEvent.updateMany.mockResolvedValue({count:1});mocks.db.placementSlackEvent.findMany.mockResolvedValue([]);mocks.db.placementSlackReply.findMany.mockResolvedValue([]);mocks.db.placementSlackReply.findFirst.mockResolvedValue(null);});
describe('placement delivery boundaries',()=>{
 it('새 반배정 요청과 답변 전 담당자 변경에 운영진 답변 대기를 표시한다',async()=>{
  mocks.db.placementSlackThread.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(thread);
  mocks.db.placementSlackThread.create.mockImplementation(async({data})=>({id,...data,rootTs:null}));
  mocks.db.employee.findFirst.mockResolvedValueOnce({empNo:'001',slackUserId:'UOWNER'})
   .mockResolvedValueOnce({active:true,department:'경영지원'})
   .mockResolvedValueOnce({empNo:'002',slackUserId:'UNEW'});
  await sendPlacementRequest({requestId:id,studentName:'학생',requestedBy:'staff',responsibleEmpNo:'001'},'반배정 요청',[]);
  const posted=JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(posted.blocks[0].elements[0].text).toBe('담당 직원: <@UOWNER> · 운영진 답변 대기');
  mocks.db.placementSlackThread.findUniqueOrThrow.mockResolvedValue({...thread,ownerEmpNo:'002',ownerSlackId:'UNEW'});
  await handlePlacementAction({user:{id:'UMANAGER'},container:{channel_id:thread.channel,message_ts:thread.rootTs},actions:[{action_id:'placement_owner',block_id:`placement:${id}`,selected_user:'UNEW'}]});
  const updated=JSON.parse(fetchMock.mock.calls.find(c=>String(c[0]).endsWith('chat.update'))![1].body);
  expect(updated.blocks[0].elements[0].text).toBe('담당 직원: <@UNEW> · 운영진 답변 대기');
  expect(updated.text).toContain('운영진 답변 대기');
 });
 it('총점과 영역 점수가 같아도 답안지가 다르면 재시험 결과 댓글을 보낸다',async()=>{
  const resultId='a6aa6a58-49e0-4da7-9e11-52275f24bfa7',score={raw:94,max:100},areas=[{area:'독해',earned:21,possible:24}];
  const original={id,rootId:id,state:'sent',report:JSON.stringify({sourceScan:{id:'first'},score,areas})},current={id:resultId,rootId:id,state:'pending',report:JSON.stringify({sourceScan:{id:'second'},score,areas})};
  mocks.db.placementSlackThread.findUnique.mockResolvedValue(thread);mocks.db.placementSlackResult.findUnique.mockResolvedValueOnce(current).mockResolvedValueOnce(original);mocks.db.placementSlackResult.findUniqueOrThrow.mockResolvedValue(current);mocks.db.placementSlackResult.findFirst.mockResolvedValue(original);mocks.db.placementSlackResult.updateMany.mockResolvedValue({count:1});
  await sendPlacementRequest({requestId:id,resultId,studentName:'학생',requestedBy:'staff'},'요청',[{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${resultId}`}]);
  const payload=JSON.parse(fetchMock.mock.calls.find(c=>String(c[0]).endsWith('chat.postMessage'))![1].body);expect(payload.text).toContain('재시험 결과');expect(payload.text).not.toContain('성적 정정 결과');expect(payload.thread_ts).toBe(thread.rootTs);
 });
 it('이전 버전에서 대기열에 들어간 시험일·학교 변경은 실제 Slack 댓글 없이 완료 처리한다',async()=>{
  const resultId='a6aa6a58-49e0-4da7-9e11-52275f24bfa7',report={sourceScan:{id:'same-scan'},score:{raw:94,max:100},areas:[{area:'독해',earned:21,possible:24}]};
  const original={id,rootId:id,state:'sent',slackTs:thread.rootTs,report:JSON.stringify({...report,examDate:null})};
  const current={id:resultId,rootId:id,state:'pending',report:JSON.stringify({...report,examDate:'2026-12-03',student:{school:'변경학교'}})};
  mocks.db.placementSlackThread.findUnique.mockResolvedValue({...thread,originalBlocks:JSON.stringify([{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${id}`}])});mocks.db.placementSlackResult.findUnique.mockResolvedValueOnce(current).mockResolvedValueOnce(original);mocks.db.placementSlackResult.findUniqueOrThrow.mockResolvedValue(current);mocks.db.placementSlackResult.findFirst.mockResolvedValue(original);
  const result=await sendPlacementRequest({requestId:id,resultId,studentName:'학생',requestedBy:'staff'},'요청',[{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${resultId}`}]);
  expect(result.delivered).toBe(true);expect(fetchMock).not.toHaveBeenCalled();expect(mocks.db.placementSlackResult.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({state:'sent',slackTs:thread.rootTs})}));
 });
 it('최근 재시험 답안지의 점수 정정은 최초 답안지가 달라도 성적 정정 결과로 표시한다',async()=>{
  const resultId='a6aa6a58-49e0-4da7-9e11-52275f24bfa7',report={sourceScan:{id:'second-scan'},score:{raw:94,max:100},areas:[]};
  const original={id,rootId:id,state:'sent',report:JSON.stringify({...report,sourceScan:{id:'first-scan'}})},latest={id:'recent-result',rootId:id,state:'sent',report:JSON.stringify(report)},current={id:resultId,rootId:id,state:'pending',report:JSON.stringify({...report,score:{raw:95,max:100}})};
  mocks.db.placementSlackThread.findUnique.mockResolvedValue(thread);mocks.db.placementSlackResult.findUnique.mockResolvedValueOnce(current).mockResolvedValueOnce(original);mocks.db.placementSlackResult.findUniqueOrThrow.mockResolvedValue(current);mocks.db.placementSlackResult.findFirst.mockResolvedValue(latest);mocks.db.placementSlackResult.updateMany.mockResolvedValue({count:1});
  await sendPlacementRequest({requestId:id,resultId,studentName:'학생',requestedBy:'staff'},'요청',[{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${resultId}`}]);
  const payload=JSON.parse(fetchMock.mock.calls.find(c=>String(c[0]).endsWith('chat.postMessage'))![1].body);expect(payload.text).toContain('성적 정정 결과');expect(payload.text).not.toContain('재시험 결과');expect(payload.thread_ts).toBe(thread.rootTs);
 });
 it('links a legacy bot request by its immutable image token, including roots with existing replies',async()=>{
  const resultId='a6aa6a58-49e0-4da7-9e11-52275f24bfa7';
  const original={id,rootId:id,state:'sent',report:JSON.stringify({sourceScan:{id:'first'}})};
  const current={id:resultId,rootId:id,state:'pending',report:JSON.stringify({sourceScan:{id:'retest'}})};
  const rootBlocks=[{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${id}?expires=1`}];
  mocks.db.placementSlackThread.findUnique.mockResolvedValue(null);mocks.db.placementSlackResult.findUnique.mockResolvedValueOnce(current).mockResolvedValueOnce(original).mockResolvedValueOnce(original);
  mocks.db.placementSlackThread.upsert.mockResolvedValue({...thread,originalBlocks:JSON.stringify(rootBlocks)});mocks.db.placementSlackResult.findUniqueOrThrow.mockResolvedValue(current);mocks.db.placementSlackResult.updateMany.mockResolvedValue({count:1});
  fetchMock.mockImplementation(async(url)=>({json:async()=>String(url).endsWith('auth.test')?{ok:true,user_id:'UBOT'}:String(url).endsWith('conversations.history')?{ok:true,messages:[{user:'UBOT',ts:thread.rootTs,thread_ts:thread.rootTs,text:'원본',blocks:rootBlocks}]}:{ok:true,channel:thread.channel,ts:reply.replyTs}}));
  const sent=await sendPlacementRequest({requestId:id,resultId,studentName:'학생',requestedBy:'staff',requestedAt:'2026-11-12T00:00:00Z'},'요청',[{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${resultId}`}]);
  expect(sent.delivered).toBe(true);
  const posted=fetchMock.mock.calls.find(c=>String(c[0]).endsWith('chat.postMessage'));
  expect(JSON.parse(posted![1].body).thread_ts).toBe(thread.rootTs);
 });
 it('labels a changed score from the same scan as a correction',async()=>{
  const resultId='a6aa6a58-49e0-4da7-9e11-52275f24bfa7';const current={id:resultId,rootId:id,state:'pending',report:JSON.stringify({sourceScan:{id:'same-scan'}})};
  mocks.db.placementSlackThread.findUnique.mockResolvedValue(thread);mocks.db.placementSlackResult.findUnique.mockResolvedValue(current);mocks.db.placementSlackResult.findUniqueOrThrow.mockResolvedValue(current);mocks.db.placementSlackResult.updateMany.mockResolvedValue({count:1});
  await sendPlacementRequest({requestId:id,resultId,studentName:'학생',requestedBy:'staff'},'요청',[{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${resultId}`}]);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).text).toContain('성적 정정 결과');
 });
 it('posts a retest image as a reply without updating the original message or image',async()=>{
  const resultId='a6aa6a58-49e0-4da7-9e11-52275f24bfa7';
  const stored={id:resultId,rootId:id,state:'pending',report:JSON.stringify({sourceScan:{uploadedAt:'2026-11-12T00:00:00Z'}})};
  mocks.db.placementSlackThread.findUnique.mockResolvedValue({...thread,originalBlocks:JSON.stringify([{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${id}?expires=1`}])});
  mocks.db.placementSlackResult.findUnique.mockResolvedValue(stored);mocks.db.placementSlackResult.findUniqueOrThrow.mockResolvedValue(stored);mocks.db.placementSlackResult.updateMany.mockResolvedValue({count:1});
  const result=await sendPlacementRequest({requestId:id,resultId,studentName:'학생',requestedBy:'staff'},'반배정 요청',[{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${resultId}?expires=1`}]);
  expect(result.delivered).toBe(true);
  const payload=JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(payload).toMatchObject({thread_ts:thread.rootTs,channel:thread.channel});expect(payload.text).toContain('재시험 결과');
  expect(payload.blocks[1].image_url).toContain(resultId);
  expect(fetchMock.mock.calls.some(c=>String(c[0]).includes('chat.update'))).toBe(false);
  expect(mocks.db.placementSlackThread.update).not.toHaveBeenCalled();
 });
 it('does not post the same retest result twice',async()=>{
  const resultId='a6aa6a58-49e0-4da7-9e11-52275f24bfa7';
  const stored={id:resultId,rootId:id,state:'sent',slackTs:'1794447999.000001'};
  mocks.db.placementSlackThread.findUnique.mockResolvedValue(thread);mocks.db.placementSlackResult.findUnique.mockResolvedValue(stored);mocks.db.placementSlackResult.findUniqueOrThrow.mockResolvedValue(stored);
  expect((await sendPlacementRequest({requestId:id,resultId,studentName:'학생',requestedBy:'staff'},'반배정 요청',[{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${resultId}`}])).delivered).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
 });
 it('keeps an ambiguous retest delivery held instead of posting again',async()=>{
  const resultId='a6aa6a58-49e0-4da7-9e11-52275f24bfa7';const stored={id:resultId,rootId:id,state:'uncertain'};
  mocks.db.placementSlackThread.findUnique.mockResolvedValue(thread);mocks.db.placementSlackResult.findUnique.mockResolvedValue(stored);mocks.db.placementSlackResult.findUniqueOrThrow.mockResolvedValue(stored);mocks.db.placementSlackResult.updateMany.mockResolvedValue({count:0});
  expect((await sendPlacementRequest({requestId:id,resultId,studentName:'학생',requestedBy:'staff'},'반배정 요청',[{type:'image',image_url:`https://report.yussam.com/api/placement/summary/${resultId}`}])).delivered).toBeNull();expect(fetchMock).not.toHaveBeenCalled();
 });

 it.each([{department:'경영지원',position:'직원'},{department:'교수부',position:'교수부장'}])('queues the permitted author $department/$position for the linked root',async(role)=>{
  mocks.db.placementSlackEvent.findMany.mockResolvedValue([{id:'Ev1'}]);
  mocks.db.placementSlackEvent.findUniqueOrThrow.mockResolvedValue({payload:JSON.stringify({user:'UMANAGER',channel:thread.channel,rootTs:thread.rootTs,replyTs:reply.replyTs,versionTs:reply.versionTs,text:reply.text})});
  mocks.db.employee.findFirst.mockResolvedValue({active:true,resignDate:null,name:'관리자',...role});
  mocks.db.placementSlackThread.findUnique.mockResolvedValue(thread);
  await dispatchPlacementReplies();
  expect(mocks.db.placementSlackReply.upsert).toHaveBeenCalledWith(expect.objectContaining({create:expect.objectContaining({threadId:id,authorSlackId:'UMANAGER',text:reply.text}),update:{}}));
 });
 it('delivers a claimed reply once to its active owner with source link and acknowledgement',async()=>{
  mocks.db.placementSlackReply.findMany.mockResolvedValueOnce([{id:'reply'}]).mockResolvedValueOnce([]);
  mocks.db.placementSlackReply.findUniqueOrThrow.mockResolvedValue({...reply,state:'pending'});
  mocks.db.employee.findFirst.mockResolvedValueOnce({slackUserId:'UOWNER'}).mockResolvedValueOnce({active:true,resignDate:null,department:'경영지원'});
  mocks.db.placementSlackThread.findUniqueOrThrow.mockResolvedValue(thread);
  await dispatchPlacementReplies();
  const post=fetchMock.mock.calls.find(c=>String(c[0]).includes('chat.postMessage'));
  expect(JSON.parse(post![1].body)).toMatchObject({channel:'UOWNER',client_msg_id:expect.any(String)});
  expect(post![1].body).toContain('placement_reply_ack');expect(post![1].body).toContain('thread_ts=');
  expect(mocks.db.placementSlackReply.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({state:'sent',dmChannel:'D1'})}));
 });
 it('does not look up an arbitrary first employee when a Slack action has no user',async()=>{
  await handlePlacementAction({actions:[{action_id:'placement_owner',selected_user:'UOWNER'}]});
  expect(mocks.db.employee.findFirst).not.toHaveBeenCalled();expect(fetchMock).not.toHaveBeenCalled();
 });
 it('persists a normalized event with idempotent upsert before background work',async()=>{
  expect(await enqueuePlacementEvent('Ev1',{type:'message',channel:thread.channel,user:'UMANAGER',ts:reply.replyTs,thread_ts:thread.rootTs,text:'배정'})).toBe(true);
  expect(mocks.db.placementSlackEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({where:{id:'Ev1'},update:{}}));
  expect(fetchMock).not.toHaveBeenCalled();
 });
 it('does not look up or forward a general instructor/operations reply',async()=>{
  mocks.db.placementSlackEvent.findMany.mockResolvedValue([{id:'Ev1'}]);
  mocks.db.placementSlackEvent.findUniqueOrThrow.mockResolvedValue({payload:JSON.stringify({user:'UTEACHER',channel:thread.channel,rootTs:thread.rootTs})});
  mocks.db.employee.findFirst.mockResolvedValue({active:true,resignDate:null,department:'교육운영팀',position:'직원'});
  await dispatchPlacementReplies();
  expect(mocks.db.placementSlackThread.findUnique).not.toHaveBeenCalled();
  expect(mocks.db.placementSlackReply.upsert).not.toHaveBeenCalled();expect(fetchMock).not.toHaveBeenCalled();
 });
 it('does not send a duplicate root for an existing request',async()=>{
  mocks.db.placementSlackThread.findUnique.mockResolvedValue(thread);
  const result=await sendPlacementRequest({requestId:id,studentName:'학생',requestedBy:'staff'},'text',[]);
  expect(result.delivered).toBe(true);expect(fetchMock).not.toHaveBeenCalled();
 });
 it('keeps an ambiguous root delivery uncertain instead of automatically reposting',async()=>{
  mocks.db.placementSlackThread.findUnique.mockResolvedValue(null);mocks.db.employee.findFirst.mockResolvedValue(null);
  mocks.db.placementSlackThread.create.mockImplementation(async({data})=>({...thread,...data,rootTs:null}));
  fetchMock.mockRejectedValue(new Error('timeout after accepted'));
  expect((await sendPlacementRequest({requestId:id,studentName:'학생',requestedBy:'staff'},'text',[])).delivered).toBeNull();
  expect(mocks.db.placementSlackThread.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({state:'uncertain'})}));
 });
 it('rejects acknowledgement by anyone other than the current DM recipient',async()=>{
  mocks.db.placementSlackReply.findUnique.mockResolvedValue(reply);
  await handlePlacementAction({user:{id:'UOTHER'},container:{channel_id:'D1',message_ts:reply.dmTs},actions:[{action_id:'placement_reply_ack',value:'reply'}]});
  expect(mocks.db.placementSlackReply.updateMany).not.toHaveBeenCalled();
  expect(fetchMock.mock.calls[0][0]).toContain('chat.postEphemeral');
 });
 it('persists acknowledgement before updating both DM and root; retry can recover a Slack outage',async()=>{
  mocks.db.placementSlackReply.findUnique.mockResolvedValue(reply);mocks.db.employee.findFirst.mockResolvedValue({active:true});
  mocks.db.placementSlackReply.findUniqueOrThrow.mockResolvedValue({...reply,acknowledgedAt:new Date()});
  mocks.db.placementSlackThread.findUniqueOrThrow.mockResolvedValue(thread);
  await handlePlacementAction({user:{id:'UOWNER'},container:{channel_id:'D1',message_ts:reply.dmTs},actions:[{action_id:'placement_reply_ack',value:'reply'}]});
  expect(mocks.db.placementSlackReply.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({acknowledgedAt:expect.any(Date),syncedAt:null})}));
  expect(fetchMock.mock.calls.filter(c=>String(c[0]).includes('chat.update'))).toHaveLength(2);
 });
 it('does not send queued replies when owner is missing or author lost access',async()=>{
  mocks.db.placementSlackReply.findMany.mockResolvedValueOnce([{id:'reply'}]).mockResolvedValueOnce([]);
  mocks.db.placementSlackReply.findUniqueOrThrow.mockResolvedValue(reply);
  mocks.db.employee.findFirst.mockResolvedValueOnce({slackUserId:'UOWNER'}).mockResolvedValueOnce({active:true,resignDate:null,department:'교수부',position:'강사'});
  await dispatchPlacementReplies();expect(fetchMock).not.toHaveBeenCalled();
  expect(mocks.db.placementSlackReply.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:{state:'skipped'}}));
 });
});
