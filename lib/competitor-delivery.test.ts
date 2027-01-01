import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
vi.mock('@/lib/expense-integration',async()=>import('./expense-integration'));
import {GET,POST} from '../app/api/management/competitor-delivery/route';
const key='synthetic-secret-longer-than-32-characters',url='https://hr.test/api/management/competitor-delivery';
const request=(body?:object,auth=key)=>new Request(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
const reply=(v:object)=>new Response(JSON.stringify(v));
describe('competitor bot relay',()=>{
 beforeEach(()=>{process.env.MANAGEMENT_EXPENSE_SECRET=key;process.env.SLACK_BOT_TOKEN='xoxb-synthetic';});afterEach(()=>vi.unstubAllGlobals());
 it('rejects missing authorization before Slack access',async()=>{const f=vi.fn();vi.stubGlobal('fetch',f);expect((await GET(request(undefined,'bad'))).status).toBe(401);expect(f).not.toHaveBeenCalled();});
 it('rejects a user token and mismatched channel',async()=>{process.env.SLACK_BOT_TOKEN='xoxp-synthetic';expect((await(await GET(request())).json()).ready).toBe(false);process.env.SLACK_BOT_TOKEN='xoxb-synthetic';vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(reply({ok:true,bot_id:'BOT'})).mockResolvedValueOnce(reply({ok:true,channel:{id:'WRONG',name:'운영진',is_member:true}})));expect((await(await GET(request())).json()).ready).toBe(false);});
 it('shares PNG only in fixed notification channel with management link',async()=>{const f=vi.fn().mockResolvedValueOnce(reply({ok:true,bot_id:'BOT',user:'유쌤 알리미'})).mockResolvedValueOnce(reply({ok:true,channel:{id:'C057NN63VFT',name:'알림-운영진',is_member:true}})).mockResolvedValueOnce(reply({ok:true,file_id:'FILE',upload_url:'https://files.slack.com/upload/synthetic'})).mockResolvedValueOnce(new Response('ok')).mockResolvedValueOnce(reply({ok:true,files:[{id:'FILE'}]}));vi.stubGlobal('fetch',f);const r=await(await POST(request({month:'2026-11',reportId:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',image:Buffer.from('89504e470d0a1a0a','hex').toString('base64')}))).json();expect(r.ok).toBe(true);const body=JSON.parse(f.mock.calls[4][1].body);expect(body.channel_id).toBe('C057NN63VFT');expect(body.initial_comment).toContain('https://management.yussam.com/');expect(r.botId).toBe('BOT');expect(JSON.stringify(r)).not.toContain('xoxb');});
});
