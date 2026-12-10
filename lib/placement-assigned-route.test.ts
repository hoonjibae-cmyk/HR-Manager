vi.mock('@vercel/functions',()=>({waitUntil:vi.fn()}));
vi.mock('@/lib/placement-consultations',()=>({dispatchConsultations:mocks.dispatch}));
import {beforeEach,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({authorize:vi.fn(),queue:vi.fn(),dispatch:vi.fn()}));
vi.mock('@/lib/directory-api-auth',()=>({directoryRequestAuthorized:mocks.authorize}));
vi.mock('@/lib/placement-assigned',()=>({queueAssignmentCompletion:mocks.queue}));
import {POST} from '../app/api/slack/placement-assigned/route';
beforeEach(()=>{vi.resetAllMocks();mocks.dispatch.mockResolvedValue(undefined);});
it('rejects missing, wrong-app and invalid service credentials before queuing',async()=>{
 for(const app of ['', 'student-card','omr-report']){
  mocks.authorize.mockReturnValue(false);
  expect((await POST(new Request('https://hr.yussam.com/api/slack/placement-assigned',{method:'POST',headers:{'x-app':app},body:'{}'}))).status).toBe(401);
 }
 expect(mocks.queue).not.toHaveBeenCalled();
});
it('only accepts the authenticated OMR relay and bounds the request body',async()=>{
 mocks.authorize.mockReturnValue(true);mocks.queue.mockResolvedValue({accepted:true});
 const req=(body:string)=>new Request('https://hr.yussam.com/api/slack/placement-assigned',{method:'POST',headers:{'x-app':'omr-report','x-api-key':'test'},body});
 expect((await POST(req('{}'))).status).toBe(200);
 expect((await POST(req('x'.repeat(500001)))).status).toBe(413);
 expect(mocks.queue).toHaveBeenCalledTimes(1);
});
