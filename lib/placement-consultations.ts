import {prisma} from './db';
import {stableMessageId,PLACEMENT_CHANNEL,escapeSlack} from './placement-reply';

export function consultationComments(value:unknown):string[]{
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>2000||value.some(t=>typeof t!=='string'||!t.trim()||t.length>2400))throw Error('입학상담 댓글 형식을 확인해 주세요.');
 return value as string[];
}
export async function queueConsultations(threadId:string,texts:string[]){
 const occurrences=new Map<string,number>();
 for(const [index,text] of texts.entries()){
  const occurrence=occurrences.get(text)??0;occurrences.set(text,occurrence+1);
  const id=stableMessageId(`placement-consultation:${threadId}:${text}:${occurrence}`);
  await prisma.placementSlackConsultation.upsert({where:{id},create:{id,threadId,text,sequence:index},update:{}});
 }
}
/** Failed Slack responses may retry; ambiguous network results never resend automatically. */
export async function dispatchConsultations(options:{threadId?:string;limit?:number;client?:typeof prisma;send?:(payload:unknown)=>Promise<any>}={}){
 const db=options.client??prisma;
 await db.placementSlackConsultation.updateMany({where:{state:'sending',updatedAt:{lt:new Date(Date.now()-120000)}},data:{state:'uncertain',error:'댓글 발송 결과 확인 필요'}});
 const rows=await db.placementSlackConsultation.findMany({where:{state:{in:['pending','error']},...(options.threadId?{threadId:options.threadId}:{})},orderBy:[{updatedAt:'asc'},{sequence:'asc'},{id:'asc'}],take:options.limit??3});
 for(const row of rows){
  const thread=await db.placementSlackThread.findUnique({where:{id:row.threadId}});
  if(!thread?.rootTs||thread.channel!==PLACEMENT_CHANNEL||thread.state!=='sent'){await db.placementSlackConsultation.update({where:{id:row.id},data:{updatedAt:new Date()}});continue;}
  const claim=await db.placementSlackConsultation.updateMany({where:{id:row.id,state:row.state},data:{state:'sending',error:null}});if(!claim.count)continue;
  let state='uncertain',error:string|null='댓글 발송 결과 확인 필요',ts:string|undefined;
  try{
   const payload={channel:PLACEMENT_CHANNEL,thread_ts:thread.rootTs,text:escapeSlack(row.text),blocks:[{type:'section',text:{type:'plain_text',text:row.text}}],unfurl_links:false,unfurl_media:false,client_msg_id:row.id};
   const result=options.send?await options.send(payload):await fetch('https://slack.com/api/chat.postMessage',{method:'POST',headers:{'Content-Type':'application/json; charset=utf-8',Authorization:`Bearer ${process.env.SLACK_BOT_TOKEN}`},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)}).then(r=>r.json());
   if(result.ok&&result.ts){state='sent';error=null;ts=result.ts;}
   else if(result.ok===false){state='error';error=result.error??'댓글 발송 실패';}
  }catch{/* Slack may already have accepted the comment. */}
  await db.placementSlackConsultation.update({where:{id:row.id},data:{state,error,slackTs:ts}});
 }
}
