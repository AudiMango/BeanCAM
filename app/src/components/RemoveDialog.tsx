'use client';
import {useEffect,useRef,useState} from 'react';
export type Removal={kind:'job'|'setup'|'part',id:string,name:string,files?:string[]};
export default function RemoveDialog({item,close,removed}:{item:Removal,close:()=>void,removed:()=>Promise<void>}){
 const ref=useRef<HTMLDialogElement>(null);
 const [checked,Check]=useState(false),[busy,Busy]=useState(false),[error,ErrorText]=useState('');
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;const dialog=ref.current;dialog?.showModal();return()=>{dialog?.close();previous?.focus()}},[]);
 async function remove(){if(!checked||busy)return;Busy(true);ErrorText('');try{
  const r=await fetch('/api/remove',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:item.kind,id:item.id,confirmed:checked})});const body=await r.json();if(!r.ok)throw new Error(body.error);
  await removed();close();
 }catch(e){ErrorText((e as Error).message)}finally{Busy(false)}}
 return <dialog ref={ref} className="remove-dialog" aria-labelledby="remove-title" aria-describedby="remove-description" onCancel={e=>{e.preventDefault();if(!busy)close()}}><h2 id="remove-title">Remove {item.kind==='job'?'generation':item.kind==='part'?'STEP file':'saved setup'}?</h2><p><strong>{item.name}</strong></p><p id="remove-description">{item.kind==='job'?'This permanently removes the generation, its CAM paths and all generated files. Original STEP files and saved setups are kept.':item.kind==='setup'?'This removes the saved setup. Original STEP files and generated CAM files are kept.':'This permanently removes the original STEP file. Completed generations retain their frozen geometry and outputs.'}</p>{!!item.files?.length&&<details open><summary>Files to remove ({item.files.length})</summary><ul>{item.files.map((f,i)=><li key={i}>{f}</li>)}</ul></details>}<label className="remove-check"><input type="checkbox" checked={checked} disabled={busy} onChange={e=>Check(e.target.checked)}/>I understand this removal is permanent.</label>{error&&<p role="alert">{error}</p>}<div className="remove-actions"><button autoFocus disabled={busy} onClick={close}>Cancel</button><button className="danger" disabled={!checked||busy} onClick={remove}>{busy?'Removing…':'Remove permanently'}</button></div></dialog>
}
