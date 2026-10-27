import {parseToolpath,type Toolpath} from './nc-toolpath';
import {rotated} from './shapes';

/** Outside-contour side check: a correct outside contour keeps the tool centre
 * off the part. If Fusion cuts on the wrong side the centre runs over material.
 * Uses the frozen projected silhouettes (material only; holes excluded). */
export type SheetPart={x:number,y:number,rot:number,geometry:{w:number,h:number,triangles?:number[][]}};
export type SideIssue={file:string,line:number,count:number,x:number,y:number};

const INSET=0.1; // mm: ignore tessellation noise at the silhouette edge
const DEPTH=-0.05; // mm below stock top: cutting moves only

export function silhouetteIndex(parts:SheetPart[],cell=4){
 const tris:number[]=[],grid=new Map<string,number[]>(),key=(i:number,j:number)=>i+','+j;
 for(const p of parts){
  const g=p.geometry;if(!g.triangles?.length)continue;
  const r=rotated(g,p.rot),a=p.rot*Math.PI/180,co=Math.cos(a),si=Math.sin(a),dx=p.x-r.minX,dy=p.y-r.minY;
  for(const t of g.triangles){
   const pts=[0,2,4].map(k=>[t[k]*co-t[k+1]*si+dx,t[k]*si+t[k+1]*co+dy]);
   const area=(pts[1][0]-pts[0][0])*(pts[2][1]-pts[0][1])-(pts[2][0]-pts[0][0])*(pts[1][1]-pts[0][1]);
   if(Math.abs(area)<1e-9)continue;
   const id=tris.length/6;tris.push(...pts.flat());
   const xs=pts.map(q=>q[0]),ys=pts.map(q=>q[1]);
   for(let i=Math.floor(Math.min(...xs)/cell);i<=Math.floor(Math.max(...xs)/cell);i++)
    for(let j=Math.floor(Math.min(...ys)/cell);j<=Math.floor(Math.max(...ys)/cell);j++){const k=key(i,j);const list=grid.get(k);if(list)list.push(id);else grid.set(k,[id])}
  }
 }
 const inside=(x:number,y:number)=>{
  for(const id of grid.get(key(Math.floor(x/cell),Math.floor(y/cell)))||[]){
   const o=id*6,[x1,y1,x2,y2,x3,y3]=tris.slice(o,o+6);
   const d1=(x-x2)*(y1-y2)-(x1-x2)*(y-y2),d2=(x-x3)*(y2-y3)-(x2-x3)*(y-y3),d3=(x-x1)*(y3-y1)-(x3-x1)*(y-y1);
   if(!((d1<0||d2<0||d3<0)&&(d1>0||d2>0||d3>0)))return true;
  }
  return false;
 };
 return {
  empty:tris.length===0,
  /** True only when the point is at least INSET inside the material. */
  overMaterial:(x:number,y:number)=>inside(x,y)&&inside(x+INSET,y)&&inside(x-INSET,y)&&inside(x,y+INSET)&&inside(x,y-INSET),
 };
}

/** Moves (cuts and rapids) of an outside-contour program (or one-path section) whose tool
 * centre runs over part material. Null when the contour stays off the parts. */
export function outsideContourIssue(path:Toolpath,index:ReturnType<typeof silhouetteIndex>,file:string,wholeFile:boolean):SideIssue|null{
 let count=0,first:SideIssue|null=null;const p=path.positions;
 for(let i=0;i<path.segmentCount;i++){
  // Rapids count too: a rapid below the stock top over a part is a crash.
  if(!wholeFile&&path.sectionList[path.sections[i]]?.stage!=='outside-contours')continue;
  const o=i*6,points=[[p[o],p[o+1],p[o+2]],[(p[o]+p[o+3])/2,(p[o+1]+p[o+4])/2,(p[o+2]+p[o+5])/2],[p[o+3],p[o+4],p[o+5]]];
  if(points.some(([x,y,z])=>z<DEPTH&&index.overMaterial(x,y))){count++;if(!first){const q=points.find(([x,y,z])=>z<DEPTH&&index.overMaterial(x,y))!;first={file,line:path.lines[i]+1,count:0,x:q[0],y:q[1]}}}
 }
 return first?{...first,count}:null;
}

const individualOutside=/^sheet-(\d+)-\d{2,4}-outside-contours-t\d+\.nc$/,onePath=/^sheet-(\d+)-one-path-t\d+\.nc$/;

/** Check every outside-contour NC file of a frozen job. Files the viewer cannot
 * read are skipped here (the viewer reports them separately). */
export function outsideContourIssues(snapshot:any,files:{name:string,text:string}[]):SideIssue[]{
 const issues:SideIssue[]=[],indexes=new Map<number,ReturnType<typeof silhouetteIndex>>();
 for(const f of files){
  const m=individualOutside.exec(f.name)||onePath.exec(f.name);if(!m)continue;
  const sheet=Number(m[1]);
  if(!indexes.has(sheet))indexes.set(sheet,silhouetteIndex((snapshot.placed||[]).filter((p:any)=>p.sheet===sheet).flatMap((p:any)=>{const g=(snapshot.parts||[]).find((part:any)=>part.id===p.part)?.geometry;return g?[{x:p.x,y:p.y,rot:p.rot,geometry:g}]:[]})));
  const index=indexes.get(sheet)!;if(index.empty)continue;
  let path:Toolpath;try{path=parseToolpath(f.text)}catch{continue}
  const issue=outsideContourIssue(path,index,f.name,individualOutside.test(f.name));if(issue)issues.push(issue);
 }
 return issues;
}

export function describeSideIssue(i:SideIssue){
 return `${i.file} line ${i.line}: the outside contour's tool centre runs over the part (${i.count} cutting moves, first near X${i.x.toFixed(2)} Y${i.y.toFixed(2)} mm). The contour is on the wrong side and would cut into the part.`;
}
