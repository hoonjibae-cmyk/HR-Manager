import {beforeEach,describe,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({employee:{findFirst:vi.fn()},placementSlackConsultation:{upsert:vi.fn()},dispatch:vi.fn()}));
vi.mock('./db',()=>({prisma:mocks}));vi.mock('./placement-consultations',()=>({dispatchConsultations:mocks.dispatch}));
import {assignmentAuthorAllowed,assignmentCompletionText,queueAssignmentCompletion} from './placement-assigned';
beforeEach(()=>vi.resetAllMocks());
const input={actorEmpNo:'E073',period:'2027 겨울학기',comments:[{eventId:'workspace:7:0',threadId:'fdd60e7e-908c-40b5-9022-a9952524e4f3',students:[{name:'학생A',className:'예비 M5 화목'},{name:'학생B',className:'예비 M4 월금'}]}]};
describe('placement completed thread comments',()=>{
 it('uses current HR authority, not an arbitrary admin or department label',async()=>{
  expect(assignmentAuthorAllowed({department:'교수부',position:'교수부장'})).toBe(true);
  expect(assignmentAuthorAllowed({department:'경영지원',position:'대표이사'})).toBe(true);
  expect(assignmentAuthorAllowed({department:'교육운영팀',position:'팀장'})).toBe(false);
  mocks.employee.findFirst.mockResolvedValue({name:'운영',department:'교육운영팀',position:'팀장'});
  expect(await queueAssignmentCompletion(input)).toEqual({accepted:true,skipped:true});expect(mocks.placementSlackConsultation.upsert).not.toHaveBeenCalled();
 });
 it('queues the original bulk thread with all student-class pairs and a stable id for retries',async()=>{
  mocks.employee.findFirst.mockResolvedValue({name:'배정자',department:'경영지원',position:'부원장'});
  await queueAssignmentCompletion(input);await queueAssignmentCompletion(input);
  const calls=mocks.placementSlackConsultation.upsert.mock.calls;
  expect(calls[0][0].where.id).toBe(calls[1][0].where.id);expect(calls[0][0].update).toEqual({});
  expect(calls[0][0].create.threadId).toBe(input.comments[0].threadId);
  expect(calls[0][0].create.text).toContain('학생A → 예비 M5 화목');expect(calls[0][0].create.text).toContain('학생B → 예비 M4 월금');
  expect(assignmentCompletionText({name:'배정자',position:'원장'},'학기',input.comments[0].students)).toContain('등록 처리와는 별개');
 });
});
