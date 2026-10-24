'use client';
import {useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import type {Part} from '../lib/model';
import {geometry} from '../lib/domain';
const CadScene=dynamic(()=>import('./CadScene'),{ssr:false,loading:()=> <div className="cad-status" role="status">Starting 3D viewer…</div>});
export default function StepViewer({part,close}:{part:Part,close:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),[expanded,expand]=useState(false),[ready,setReady]=useState(false);
 const g=geometry(part);
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;const element=dialog.current;if(!element)return;element.showModal();setReady(true);return()=>{element.close();previous?.focus()}},[]);
 return <dialog ref={dialog} className={`step-viewer cad-modal ${expanded?'cad-expanded':''}`} onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===dialog.current){const b=dialog.current.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)close()}}} aria-labelledby="step-viewer-title">
  <div className="viewer-header"><div><h2 id="step-viewer-title">{part.name.replace(/\.(step|stp)$/i,'')}</h2><p>STEP · 3D preview</p></div><button aria-label="Close 3D preview" onClick={close}>×</button></div>
  <div className="viewer-body"><div className="cad-heading"><div><strong>{g.t.toFixed(2)} mm bounding thickness</strong><small>Uploaded STEP · geometry preview</small></div><div className="cad-actions"><button onClick={()=>expand(!expanded)}>{expanded?'Restore':'Expand'}</button><a className="primary button" href={'/api/processing?part='+encodeURIComponent(part.id)}>Download STEP</a></div></div>
  <div className="cad-stage">{ready?<CadScene key={part.id} meshes={part.meshes}/>:<div className="cad-status" role="status">Opening preview…</div>}</div><div className="cad-footer"><span>Uploaded STEP · preview / CAM reference</span><span>Not a toolpath simulation</span></div>
  <details className="cad-evidence"><summary>Model details</summary><p>{part.name}</p><p>Detected bounding size: {g.w.toFixed(2)} × {g.h.toFixed(2)} × {g.t.toFixed(2)} mm</p><p>Exact edge/face measurement is not available in this viewer yet.</p></details></div>
 </dialog>;
}
