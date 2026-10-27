import {parseToolpath,type Toolpath} from './nc-toolpath';
import {workMatrix} from './placement';
import {heightmap,findGouge,type Heightmap} from './gouge-check';
import {silhouetteIndex,outsideContourIssue,describeSideIssue} from './side-check';
import {stageLabels,type PlateStage} from './plate-recipe';
import type {Mesh} from './model';

/** Posted-NC safety check for a frozen job: no cutting move may put part material
 * inside the tool footprint above the tool tip (all stages). Sheets whose source
 * meshes are gone fall back to the outline-only outside-contour side check. */
export type ToolpathIssue={file:string,line:number,count:number,message:string};
type SheetCheck={kind:'height',map:Heightmap|null}|{kind:'outline',index:ReturnType<typeof silhouetteIndex>};

export function toolDiameters(snapshot:any){
 const diameters=new Map<number,number>();
 for(const op of snapshot.camProfile?.operations||[])for(const c of [op,...(op.candidates||[])])
  if(c?.tool&&Number.isFinite(c.tool.number)&&Number.isFinite(c.tool.diameter))diameters.set(c.tool.number,c.tool.diameter);
 return diameters;
}

const fileStage=/^sheet-\d+-\d{2,4}-([a-z-]+)-t\d+\.nc$/,outsideFile=/^sheet-\d+-\d{2,4}-outside-contours-t\d+\.nc$/;
const label=(stage:string)=>stageLabels[stage as PlateStage]||'Toolpath';
const mm=(v:number)=>v.toFixed(2);

export function toolpathIssues(snapshot:any,files:{name:string,text:string}[],meshes:Record<string,Mesh[]|undefined>):ToolpathIssue[]{
 // Only app tool profiles guarantee flat end mills with known diameters; legacy
 // template-only jobs may use other cutter shapes this check cannot model.
 if(!snapshot.camProfile?.operations?.length)return [];
 const issues:ToolpathIssue[]=[],sheets=new Map<number,SheetCheck>(),diameters=toolDiameters(snapshot);
 const geometryOf=(id:string)=>(snapshot.parts||[]).find((p:any)=>p.id===id)?.geometry;
 for(const f of files){
  const m=/^sheet-(\d+)-?/.exec(f.name);if(!m||!f.name.endsWith('.nc'))continue;
  const sheet=Number(m[1]),placed=(snapshot.placed||[]).filter((p:any)=>p.sheet===sheet);
  if(!sheets.has(sheet)){
   const full=placed.length>0&&placed.every((p:any)=>meshes[p.part]?.length&&geometryOf(p.part)?.axes);
   sheets.set(sheet,full
    ?{kind:'height',map:heightmap(placed.map((p:any)=>({meshes:meshes[p.part]!,matrix:workMatrix(p,geometryOf(p.part),snapshot.stock.t)})))}
    :{kind:'outline',index:silhouetteIndex(placed.flatMap((p:any)=>{const g=geometryOf(p.part);return g?[{x:p.x,y:p.y,rot:p.rot,geometry:g}]:[]}))});
  }
  const check=sheets.get(sheet)!;
  let path:Toolpath;try{path=parseToolpath(f.text)}catch{continue} // unreadable files are reported by the viewer
  if(check.kind==='height'){
   if(!check.map)continue;
   const {gouge}=findGouge(path,check.map,tool=>diameters.get(tool));if(!gouge)continue;
   const stage=gouge.stage!=='other'?gouge.stage:fileStage.exec(f.name)?.[1]||'other';
   issues.push({file:f.name,line:gouge.line,count:gouge.count,message:`${f.name} line ${gouge.line}: ${label(stage).toLowerCase()} cuts into the part (${gouge.count} cutting move${gouge.count>1?'s':''}). T${gouge.tool} (${gouge.diameter} mm) at X${mm(gouge.x)} Y${mm(gouge.y)} Z${mm(gouge.z)}, where the part surface is Z${mm(gouge.material)}.${stage==='outside-contours'?' The contour is on the wrong side.':''}`});
  }else{
   if(check.index.empty)continue;
   const onePath=/-one-path-t\d+\.nc$/.test(f.name);if(!onePath&&!outsideFile.test(f.name))continue;
   const issue=outsideContourIssue(path,check.index,f.name,!onePath);
   if(issue)issues.push({file:f.name,line:issue.line,count:issue.count,message:describeSideIssue(issue)});
  }
 }
 return issues;
}
