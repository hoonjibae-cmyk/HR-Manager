import {z} from 'zod';
import {prisma} from './db';
import {activeDirectoryEmployees} from './directory-employment';
import {stableMessageId} from './placement-reply';
const Comment=z.object({eventId:z.string().min(1).max(150),threadId:z.string().uuid(),students:z.array(z.object({name:z.string().min(1).max(80),className:z.string().min(1).max(150)})).min(1).max(50)});
const Input=z.object({actorEmpNo:z.string().min(1).max(80),period:z.string().max(120),comments:z.array(Comment).min(1).max(1000)});
export function assignmentAuthorAllowed(actor:{department:string|null;position:string|null}){return actor.department==='경영지원'&&['원장','부원장','대표이사'].includes(actor.position??'')||actor.department==='교수부'&&actor.position==='교수부장';}
export function assignmentCompletionText(actor:{name:string;position:string|null},period:string,students:Array<{name:string;className:string}>){return `반편성 배정 완료 · ${actor.name} ${actor.position??''}\n${period}\n${students.map(s=>`• ${s.name} → ${s.className}`).join('\n')}\n유쌤 반편성에 배정을 완료했습니다. (등록 처리와는 별개입니다.)`;}
export async function queueAssignmentCompletion(value:unknown){
 const input=Input.parse(value),actor=await prisma.employee.findFirst({where:{empNo:input.actorEmpNo,...activeDirectoryEmployees()},select:{name:true,department:true,position:true}});
 if(!actor||!assignmentAuthorAllowed(actor))return {accepted:true,skipped:true};
 for(let from=0;from<input.comments.length;from+=10)await Promise.all(input.comments.slice(from,from+10).map(async comment=>{
  const text=assignmentCompletionText(actor,input.period,comment.students);if(text.length>2900)throw Error('댓글 길이 초과');const id=stableMessageId(`placement-assigned:${comment.threadId}:${comment.eventId}`);
  await prisma.placementSlackConsultation.upsert({where:{id},create:{id,threadId:comment.threadId,text,sequence:0},update:{}});
 }));
 return {accepted:true};
}
