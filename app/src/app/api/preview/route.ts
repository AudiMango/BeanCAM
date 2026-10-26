import {db} from '../../../lib/store';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(req:Request){const d=db();try{
 const id=new URL(req.url).searchParams.get('job');
 const job:any=d.prepare("SELECT name,snapshot FROM jobs WHERE id=? AND status='complete'").get(id||'');
 if(!job)return Response.json({error:'Completed generation not found'},{status:404});
 const s=JSON.parse(job.snapshot);
 return Response.json({name:job.name,stock:{w:s.stock.w,h:s.stock.h,t:s.stock.t},placed:s.placed,
  parts:(s.parts||[]).map((p:any)=>({id:p.id,name:p.name,w:p.geometry.w,h:p.geometry.h,path:p.geometry.path})),
  files:d.prepare("SELECT id,name FROM artifacts WHERE job=? AND kind='nc' ORDER BY name").all(id)});
 }finally{d.close()}}
