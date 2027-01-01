import {NextResponse} from 'next/server';
import {expenseIntegrationAuthorized} from '@/lib/expense-integration';
export const dynamic='force-dynamic';export const maxDuration=60;
const CHANNEL='C057NN63VFT',headers={'Cache-Control':'private, no-store'};
async function slack(method:string,body:object|URLSearchParams){
 const form=body instanceof URLSearchParams;
 const response=await fetch('https://slack.com/api/'+method,{method:'POST',headers:{Authorization:'Bearer '+process.env.SLACK_BOT_TOKEN,'Content-Type':form?'application/x-www-form-urlencoded':'application/json; charset=utf-8'},body:form?body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const result=await response.json();if(!result.ok)throw Error(result.error||'slack_error');return result;
}
async function connection(){
 if(!process.env.SLACK_BOT_TOKEN?.startsWith('xoxb-'))throw Error('bot_not_configured');
 const auth=await slack('auth.test',{});if(!auth.bot_id)throw Error('not_a_bot');
 const info=await slack('conversations.info',new URLSearchParams({channel:CHANNEL}));
 if(info.channel?.id!==CHANNEL||info.channel?.name!=='알림-운영진'||!info.channel?.is_member)throw Error('channel_mismatch');
 return {botId:auth.bot_id,botUser:auth.user,channelId:CHANNEL,channelName:info.channel.name};
}
export async function GET(req:Request){
 if(!expenseIntegrationAuthorized(req))return NextResponse.json({error:'unauthorized'},{status:401,headers});
 try{return NextResponse.json({ready:true,...await connection()},{headers});}catch(e:any){return NextResponse.json({ready:false,error:e.message},{headers});}
}
export async function POST(req:Request){
 if(!expenseIntegrationAuthorized(req))return NextResponse.json({error:'unauthorized'},{status:401,headers});
 if(Number(req.headers.get('content-length')||0)>2000000)return NextResponse.json({error:'too_large'},{status:413,headers});
 const input=await req.json();
 if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(input.month||'')||!(/^[0-9a-f-]{36}$/i).test(input.reportId||'')||typeof input.image!=='string'||input.image.length>1600000)return NextResponse.json({error:'invalid_report'},{status:400,headers});
 const image=Buffer.from(input.image,'base64');if(image.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')return NextResponse.json({error:'invalid_png'},{status:400,headers});
 let fileId:string|undefined;
 try{
  const bot=await connection();
  const allocation=await slack('files.getUploadURLExternal',new URLSearchParams({filename:`yussam-competitors-${input.month}.png`,length:String(image.length)}));fileId=allocation.file_id;
  const url=new URL(allocation.upload_url);if(url.protocol!=='https:'||url.hostname!=='files.slack.com')throw Error('invalid_upload_host');
  const upload=await fetch(url,{method:'POST',body:image,signal:AbortSignal.timeout(20000)});if(!upload.ok)throw Error('upload_failed');
  const shared=await slack('files.completeUploadExternal',{files:[{id:fileId,title:`${input.month} 경쟁학원 매출 동향`}],channel_id:CHANNEL,initial_comment:`${input.month} 경쟁학원 추정 매출 업데이트\n본관·2관 합산, 우리 학원 실제 순수납액 및 전월 중간값 비교를 첨부했습니다.\n<https://management.yussam.com/|경영정보에서 월별 추이 보기> → 경쟁학원 동향\n리포트 번호: ${input.reportId}`});
  if(!shared.files?.some((f:any)=>f.id===fileId))throw Error('share_unconfirmed');
  return NextResponse.json({ok:true,fileId,...bot},{headers});
 }catch(e:any){return NextResponse.json({ok:false,fileId:fileId||null,error:e.message},{status:502,headers});}
}
