"use client";
import {newId} from '../lib/new-id';
import {useMemo,useRef,useState,useEffect} from 'react';
import type {Dispatch,KeyboardEvent,PointerEvent} from 'react';
import type {Part,Placement} from '../lib/model';
import PartSilhouette from './PartSilhouette';
import {geometry} from '../lib/domain';
import {bounds,crossesMargin,findSpace,move} from '../lib/layout';
import {effectiveGap,shapeConflict} from '../lib/shapes';
import {startNesting} from '../lib/nest-client';
import type {History,Layout,LayoutAction} from '../lib/layout';

type Props={parts:Part[],qty:Record<string,number>,history:History,dispatch:Dispatch<LayoutAction>,disabled?:boolean};
type Drag={pointer:number,id:string,dx:number,dy:number,before:Layout};
export default function ArrangementEditor({parts,qty,history,dispatch,disabled=false}:Props){
 const layout=history.present,{placed,stock,sheetCount}=layout;
 const [selected,select]=useState(''),[activeSheet,setActiveSheet]=useState(1),[snap,setSnap]=useState(1),[message,setMessage]=useState('');
 const [nesting,setNesting]=useState(false);const task=useRef<ReturnType<typeof startNesting>|null>(null);useEffect(()=>()=>task.current?.cancel(),[]);
 const drag=useRef<Drag|null>(null),latest=useRef(layout);latest.current=layout;
 const geo=useMemo(()=>Object.fromEntries(parts.map(p=>[p.id,geometry(p)])),[parts]);
 const names=useMemo(()=>Object.fromEntries(parts.map(p=>[p.id,p.name.replace(/\.(step|stp)$/i,'')])),[parts]);
 const picked=placed.find(p=>p.id===selected),sheet=Math.min(activeSheet,sheetCount);
 const missing=parts.map(p=>({part:p,count:Math.max(0,(qty[p.id]||0)-placed.filter(a=>a.part===p.id).length)})).filter(a=>a.count);
 const issues=useMemo(()=>{
  const result:{ids:string[],text:string}[]=[];
  for(let i=0;i<placed.length;i++){
   const a=placed[i];if(!geo[a.part])continue;
   if(crossesMargin(a,geo[a.part],stock))result.push({ids:[a.id],text:`${names[a.part]} on sheet ${a.sheet} crosses the edge margin.`});
   for(const b of placed.slice(i+1))if(geo[b.part]&&shapeConflict(a,geo[a.part],b,geo[b.part],effectiveGap(stock)))result.push({ids:[a.id,b.id],text:`${names[a.part]} and ${names[b.part]} on sheet ${a.sheet} have overlapping shapes or machining clearances.`});
  }return result;
 },[placed,stock,geo,names]);
 const invalid=new Set(issues.flatMap(i=>i.ids));
 function commit(value:Layout){dispatch({type:'commit',value})}
 function update(p:Placement){commit({...layout,placed:placed.map(a=>a.id===p.id?p:a)})}
 function rotate(){if(!picked)return;const g=geo[picked.part],b=bounds(picked,g),p={...picked,rot:(()=>{const allowed=stock.rotations||[0,90,180,270];return allowed[(allowed.indexOf(picked.rot)+1)%allowed.length]})()},n=bounds(p,g);update(move(p,g,stock,picked.x+(b.w-n.w)/2,picked.y+(b.h-n.h)/2,0))}
 async function autoArrange(){setNesting(true);setMessage('Nesting actual part shapes and testing rotations…');try{const request={parts:parts.map(p=>({id:p.id,shape:geo[p.id]})),qty,stock};const running=startNesting(request);task.current=running;const result=await running.promise;commit({...layout,placed:result.placed,sheetCount:result.sheetCount});select('');setMessage(`${result.unplaced.length?result.unplaced.length+' copies cannot fit. ':''}Shape nesting complete; ${result.resolution} mm conservative resolution.`)}catch(e){setMessage((e as Error).message)}finally{task.current=null;setNesting(false)}}
 function addCopy(part:string){const p=findSpace(part,geo,layout,sheet);if(!p){setMessage('No clear space on this sheet. Add a sheet or move parts, then try again.');return}p.id=newId();commit({...layout,placed:[...placed,p]});select(p.id);setMessage('')}
 function point(svg:SVGSVGElement,event:{clientX:number,clientY:number}){
  const matrix=svg.getScreenCTM();if(!matrix)return null;
  const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
  return {x:p.x,y:stock.h-p.y};
 }
 function start(e:PointerEvent<SVGGElement>,p:Placement){
  if(e.button!==0||drag.current||nesting||disabled)return;const svg=e.currentTarget.ownerSVGElement;if(!svg)return;
  const pt=point(svg,e);if(!pt)return;e.preventDefault();e.stopPropagation();select(p.id);setActiveSheet(p.sheet);svg.focus();
  drag.current={pointer:e.pointerId,id:p.id,dx:pt.x-p.x,dy:pt.y-p.y,before:layout};svg.setPointerCapture(e.pointerId);
 }
 function dragging(e:PointerEvent<SVGSVGElement>){const d=drag.current;if(!d||d.pointer!==e.pointerId)return;const pt=point(e.currentTarget,e),value=latest.current,p=value.placed.find(a=>a.id===d.id);if(!pt||!p)return;
  const next=move(p,geo[p.part],value.stock,pt.x-d.dx,pt.y-d.dy,e.altKey?0:snap);
  const updated={...value,placed:value.placed.map(a=>a.id===p.id?next:a)};latest.current=updated;dispatch({type:'preview',value:updated});
 }
 function end(e:PointerEvent<SVGSVGElement>,cancel=false){const d=drag.current;if(!d||d.pointer!==e.pointerId)return;drag.current=null;
  if(cancel)dispatch({type:'preview',value:d.before});else dispatch({type:'finish',before:d.before});
  if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
 }
 function keyboard(e:KeyboardEvent<HTMLDivElement>){
  if((e.target as HTMLElement).closest('input,select,textarea,button'))return;
  if(drag.current||nesting||disabled)return;
  const key=e.key.toLowerCase();
  if((e.metaKey||e.ctrlKey)&&key==='z'){e.preventDefault();dispatch({type:e.shiftKey?'redo':'undo'});return}
  if((e.metaKey||e.ctrlKey)&&key==='y'){e.preventDefault();dispatch({type:'redo'});return}
  if(e.metaKey||e.ctrlKey||!picked)return;
  if(key==='r'){e.preventDefault();rotate();return}
  const vectors:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]};
  const v=vectors[e.key];if(v){e.preventDefault();const amount=(snap||1)*(e.shiftKey?10:1);update(move(picked,geo[picked.part],stock,picked.x+v[0]*amount,picked.y+v[1]*amount,0))}
  if(e.key==='Escape'){select('');e.preventDefault()}
 }
 return <div className={nesting||disabled?"arrangement nesting-busy":"arrangement"} onKeyDown={keyboard}>
  <fieldset disabled={nesting||disabled}><div className="editor-toolbar"><div><button disabled={!history.past.length} onClick={()=>dispatch({type:'undo'})}>Undo</button><button disabled={!history.future.length} onClick={()=>dispatch({type:'redo'})}>Redo</button></div><label>Snap<select value={snap} onChange={e=>setSnap(+e.target.value)}>{[0,.5,1,5,10].map(n=><option key={n} value={n}>{n?`${n} mm`:'Off'}</option>)}</select></label><button disabled={sheetCount>=300} onClick={()=>{commit({...layout,sheetCount:sheetCount+1});setActiveSheet(sheetCount+1)}}>+ Add sheet</button></div>
  <div className="workspace"><section className="editor-controls"><h2>Stock & spacing</h2>{(['w','h','t','gap','margin'] as const).map((k,i)=><label key={k}>{['Width','Height','Thickness','Part spacing','Edge margin'][i]} (mm)<input type="number" min={k==='gap'||k==='margin'?0:.001} max="10000" step="any" value={stock[k]} onChange={e=>{const n=e.target.valueAsNumber;if(Number.isFinite(n)&&n>=(k==='gap'||k==='margin'?0:.001)&&n<=10000)commit({...layout,stock:{...stock,[k]:n}})}}/></label>)}<label>Allowed rotation step<select value={(stock.rotations||[0,90,180,270])[1]||90} onChange={e=>{const step=+e.target.value;commit({...layout,stock:{...stock,rotations:Array.from({length:360/step},(_,i)=>i*step)}})}}>{[90,45,30,15].map(n=><option key={n} value={n}>{n}°</option>)}</select></label><p>Effective part clearance: {effectiveGap(stock).toFixed(2)} mm. Tool and operation settings are saved in Machine settings.</p><button className="primary" disabled={!Object.values(qty).some(Boolean)} onClick={autoArrange}>Auto-nest all</button><p>Replaces the layout. Undo restores it. Stock edits keep existing placements.</p>
   <h3>Unplaced copies</h3>{!missing.length?<p>All requested copies are placed.</p>:missing.map(({part,count})=><div className="unplaced" key={part.id}><span>{names[part.id]} × {count}</span><button onClick={()=>addCopy(part.id)}>Place on sheet {sheet}</button></div>)}
   {picked&&<><h3>Selected copy</h3><p>{names[picked.part]}</p><p>{bounds(picked,geo[picked.part]).w.toFixed(1)} × {bounds(picked,geo[picked.part]).h.toFixed(1)} mm · {picked.rot}°</p>{(['x','y'] as const).map(k=><label key={k}>{k.toUpperCase()} from lower-left (mm)<input type="number" step="any" value={picked[k]} onChange={e=>{if(Number.isFinite(e.target.valueAsNumber))update({...picked,[k]:e.target.valueAsNumber})}}/></label>)}<label>Sheet<select value={picked.sheet} onChange={e=>{const n=+e.target.value;update({...picked,sheet:n});setActiveSheet(n)}}>{Array.from({length:sheetCount},(_,i)=><option key={i} value={i+1}>Sheet {i+1}</option>)}</select></label><button onClick={rotate}>Rotate copy</button><button onClick={()=>{commit({...layout,placed:placed.filter(p=>p.id!==picked.id)});select('')}}>Unplace copy</button></>}
  </section><div className="editor-canvas">
   <nav className="sheet-tabs" aria-label="Stock sheets">{Array.from({length:sheetCount},(_,i)=><button aria-pressed={sheet===i+1} key={i} onClick={()=>{setActiveSheet(i+1);select('')}}>Sheet {i+1} <small>({placed.filter(p=>p.sheet===i+1).length})</small></button>)}</nav>
   <section><h2>Sheet {sheet} <small>{stock.w} × {stock.h} mm</small></h2><p id="layout-help">Drag a copy or enter its position. Arrow keys move it; Shift moves 10×. R rotates. Hold Alt while dragging to bypass snap.</p>
    <svg className="sheet" style={{aspectRatio:`${stock.w}/${stock.h}`}} viewBox={`0 0 ${stock.w} ${stock.h}`} tabIndex={0} aria-label={`Arrangement for sheet ${sheet}`} aria-describedby="layout-help" onPointerMove={dragging} onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>end(e,true)} onPointerDown={()=>select('')}>
     <rect width={stock.w} height={stock.h} fill="var(--canvas-bg, #f4f7f6)"/>
     <g transform={`translate(0,${stock.h}) scale(1,-1)`}>
      <rect x={stock.margin} y={stock.margin} width={Math.max(0,stock.w-2*stock.margin)} height={Math.max(0,stock.h-2*stock.margin)} fill="none" stroke="var(--canvas-line, #a7b9b6)" strokeDasharray="5 5" vectorEffect="non-scaling-stroke"/>
      {placed.filter(p=>p.sheet===sheet).map(p=>{const g=geo[p.part];if(!g)return null;const b=bounds(p,g),bad=invalid.has(p.id);return <g key={p.id} transform={`translate(${p.x},${p.y})`} onPointerDown={e=>start(e,p)} className="placed-copy" role="button" tabIndex={0} aria-label={`${names[p.part]}, X ${p.x}, Y ${p.y}, ${p.rot} degrees`} aria-pressed={selected===p.id} onFocus={()=>select(p.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(p.id)}}}>
       <title>{names[p.part]} · {p.x.toFixed(1)}, {p.y.toFixed(1)} mm{bad?' · Check clearance':''}</title>
       <PartSilhouette path={g.path} transform={`translate(${-b.minX},${-b.minY}) rotate(${p.rot})`} selected={selected===p.id} invalid={bad}/>
      </g>})}
     </g>
    </svg><div className="origin-label">● Origin: lower-left · X → · Y ↑ · stock top</div>
    {!placed.some(p=>p.sheet===sheet)&&<p>This sheet is empty. Auto-arrange or place a copy from the list.</p>}
   </section>
   {message&&<p role="status" className="notice">{message}</p>}
   <section aria-label="Layout checks" aria-live="polite"><h2>Layout checks</h2>{!issues.length&&!missing.length?<p>All copies placed; shapes and machining clearances pass the layout checks.</p>:<><p>{issues.length} clearance issue(s) · {missing.reduce((n,a)=>n+a.count,0)} unplaced copies</p>{issues.map((issue,i)=><button className="layout-issue" key={i} onClick={()=>{const p=placed.find(p=>p.id===issue.ids[0]);if(p){select(p.id);setActiveSheet(p.sheet)}}}>{issue.text}</button>)}</>}<p>Checks use conservative part silhouettes, with enclosed cutouts reserved. Red highlights identify shape or machining-clearance problems. Fusion still checks final geometry and CAM.</p></section>
  </div></div>
 </fieldset>{nesting&&<button onClick={()=>task.current?.cancel()}>Cancel nesting</button>}
 </div>;
}
