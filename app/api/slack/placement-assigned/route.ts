import {waitUntil} from '@vercel/functions';
import {dispatchConsultations} from '@/lib/placement-consultations';
import {directoryRequestAuthorized} from '@/lib/directory-api-auth';
import {queueAssignmentCompletion} from '@/lib/placement-assigned';
export const dynamic='force-dynamic';export const maxDuration=60;
export async function POST(req:Request){
 if(req.headers.get('x-app')!=='omr-report'||!directoryRequestAuthorized('omr-report',req.headers.get('x-api-key')??''))return Response.json({error:'unauthorized'},{status:401});
 const body=await req.text();if(body.length>500000)return Response.json({error:'too large'},{status:413});
 try{const result=await queueAssignmentCompletion(JSON.parse(body));if(!result.skipped)waitUntil(dispatchConsultations({limit:3}).catch(e=>console.error('Assignment comment dispatch failed',e instanceof Error?e.message:'unknown')));return Response.json(result);}catch{return Response.json({error:'배정 완료 알림 접수 실패'},{status:503});}
}
