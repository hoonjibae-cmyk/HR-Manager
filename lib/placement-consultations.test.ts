import {beforeEach,describe,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({db:{placementSlackConsultation:{upsert:vi.fn(),findMany:vi.fn(),updateMany:vi.fn(),update:vi.fn()},placementSlackThread:{findUnique:vi.fn()}}}));
vi.mock('./db',()=>({prisma:mocks.db}));
import {consultationComments,queueConsultations,dispatchConsultations} from './placement-consultations';
beforeEach(()=>vi.resetAllMocks());
describe('입학상담 댓글',()=>{
 it('잘못된 댓글은 거부하고 동일 상담은 순서가 바뀌어도 같은 식별자로 저장한다',async()=>{
  expect(consultationComments(undefined)).toEqual([]);expect(()=>consultationComments(['x'.repeat(2401)])).toThrow();expect(()=>consultationComments([42])).toThrow();
  await queueConsultations('root',['a','b']);await queueConsultations('root',['b','a']);
  const calls=mocks.db.placementSlackConsultation.upsert.mock.calls;expect(calls[0][0].where.id).toBe(calls[3][0].where.id);expect(calls[0][0].update).toEqual({});
 });
 it('원문은 plain_text로 고정 채널의 원래 요청 댓글에 보내며 재실행 시 중복 발송하지 않는다',async()=>{
  const row={id:'note',threadId:'root',state:'pending',text:'<!channel> 상담'};
  mocks.db.placementSlackConsultation.findMany.mockImplementation(async()=>row.state==='sent'?[]:[{...row}]);
  mocks.db.placementSlackConsultation.updateMany.mockResolvedValue({count:1});mocks.db.placementSlackConsultation.update.mockImplementation(async({data})=>Object.assign(row,data));
  mocks.db.placementSlackThread.findUnique.mockResolvedValue({rootTs:'123.456',channel:'C06PAG818TZ',state:'sent'});
  const send=vi.fn().mockResolvedValue({ok:true,ts:'999.000'});await dispatchConsultations({send});await dispatchConsultations({send});
  expect(send).toHaveBeenCalledTimes(1);expect(send.mock.calls[0][0]).toMatchObject({thread_ts:'123.456',blocks:[{text:{type:'plain_text',text:row.text}}]});expect(row.state).toBe('sent');
 });
 it('전송 결과가 불명확하면 uncertain으로 기록하고 정해진 채널 밖에는 보내지 않는다',async()=>{
  const row={id:'note',threadId:'root',state:'pending',text:'상담'};mocks.db.placementSlackConsultation.findMany.mockResolvedValue([row]);mocks.db.placementSlackConsultation.updateMany.mockResolvedValue({count:1});
  mocks.db.placementSlackThread.findUnique.mockResolvedValue({rootTs:'123.456',channel:'C06PAG818TZ',state:'sent'});
  const send=vi.fn().mockRejectedValue(Error('network'));await dispatchConsultations({send});expect(mocks.db.placementSlackConsultation.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({state:'uncertain'})}));
  send.mockClear();mocks.db.placementSlackThread.findUnique.mockResolvedValue({rootTs:'123.456',channel:'OTHER',state:'sent'});await dispatchConsultations({send});expect(send).not.toHaveBeenCalled();
 });
});
