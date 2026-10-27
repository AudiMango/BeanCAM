import {MOVE_RAPID,type Toolpath} from './nc-toolpath';
import type {Mesh} from './model';

/** 2.5D gouge check for posted NC against the placed part solids.
 *
 * Plates are machined feature-up with no undercuts, so the material at any XY
 * point is bounded by the highest mesh surface above it: the stock top, a blind
 * pocket floor, a countersink cone, or nothing (through holes, outside parts).
 * A flat end mill whose tip is at Z must not have part material above Z inside
 * its footprint. Checked on a raster: gouges shallower than MARGIN are below
 * this check's resolution and are not reported. */
export const RES=0.5;      // mm raster cell
export const MARGIN=0.5;   // mm: radial tolerance for raster/tessellation error
const HEIGHT_TOL=0.05;     // mm: floor/top coincidence tolerance
const CUTTING=-0.05;       // mm below stock top

export type Heightmap={x0:number,y0:number,cols:number,rows:number,h:Float32Array};

/** Highest part surface (work Z, mm) per cell; -Infinity where there is no part. */
export function heightmap(parts:{meshes:Mesh[],matrix:number[]}[],pad=10):Heightmap|null{
 const tris:number[]=[];let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
 for(const {meshes,matrix:m} of parts)for(const mesh of meshes){
  const p=mesh.positions,map=(i:number)=>{const x=p[i*3],y=p[i*3+1],z=p[i*3+2];return [m[0]*x+m[1]*y+m[2]*z+m[3],m[4]*x+m[5]*y+m[6]*z+m[7],m[8]*x+m[9]*y+m[10]*z+m[11]]};
  for(let i=0;i<mesh.indices.length;i+=3){
   const a=map(mesh.indices[i]),b=map(mesh.indices[i+1]),c=map(mesh.indices[i+2]);
   if(Math.abs((b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]))<1e-8)continue; // vertical walls
   tris.push(...a,...b,...c);
   for(const q of [a,b,c]){x0=Math.min(x0,q[0]);y0=Math.min(y0,q[1]);x1=Math.max(x1,q[0]);y1=Math.max(y1,q[1])}
  }
 }
 if(!tris.length)return null;
 x0-=pad;y0-=pad;x1+=pad;y1+=pad;
 const cols=Math.ceil((x1-x0)/RES)+1,rows=Math.ceil((y1-y0)/RES)+1;
 if(cols*rows>40_000_000)throw Error('Sheet too large for the toolpath check');
 const h=new Float32Array(cols*rows).fill(-Infinity);
 for(let t=0;t<tris.length;t+=9){
  const [ax,ay,az,bx,by,bz,cx,cy,cz]=tris.slice(t,t+9),det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
  const i0=Math.max(0,Math.ceil((Math.min(ax,bx,cx)-x0)/RES)),i1=Math.min(cols-1,Math.floor((Math.max(ax,bx,cx)-x0)/RES));
  const j0=Math.max(0,Math.ceil((Math.min(ay,by,cy)-y0)/RES)),j1=Math.min(rows-1,Math.floor((Math.max(ay,by,cy)-y0)/RES));
  for(let j=j0;j<=j1;j++){const y=y0+j*RES;for(let i=i0;i<=i1;i++){const x=x0+i*RES;
   const l1=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/det,l2=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/det,l3=1-l1-l2;
   if(l1<-1e-9||l2<-1e-9||l3<-1e-9)continue;
   const z=l1*az+l2*bz+l3*cz,k=j*cols+i;if(z>h[k])h[k]=z}}
 }
 return {x0,y0,cols,rows,h};
}

/** Highest material inside a disk of radius r centred at (x,y), or -Infinity. */
function highestWithin(map:Heightmap,x:number,y:number,r:number){
 const {x0,y0,cols,rows,h}=map;let best=-Infinity;
 const j0=Math.max(0,Math.ceil((y-r-y0)/RES)),j1=Math.min(rows-1,Math.floor((y+r-y0)/RES));
 for(let j=j0;j<=j1;j++){const dy=y0+j*RES-y,half=Math.sqrt(Math.max(0,r*r-dy*dy));
  const i0=Math.max(0,Math.ceil((x-half-x0)/RES)),i1=Math.min(cols-1,Math.floor((x+half-x0)/RES));
  for(let i=i0;i<=i1;i++){const v=h[j*cols+i];if(v>best)best=v}}
 return best;
}

export type Gouge={line:number,stage:string,count:number,x:number,y:number,z:number,material:number,tool:number,diameter:number};

/** First gouging move and the number of gouging moves, or null. Moves whose tool
 * diameter is unknown are skipped (counted in `unchecked`). */
export function findGouge(path:Toolpath,map:Heightmap,diameterOf:(tool:number)=>number|undefined){
 let count=0,first:Gouge|null=null,unchecked=0;const p=path.positions;
 for(let i=0;i<path.segmentCount;i++){
  if(path.kinds[i]===MOVE_RAPID)continue;
  const o=i*6;if(Math.min(p[o+2],p[o+5])>=CUTTING)continue;
  const tool=path.tools[i],diameter=diameterOf(tool)??path.headerTools[tool];
  if(!diameter){unchecked++;continue}
  const r=diameter/2-MARGIN;if(r<=0)continue;
  const length=Math.hypot(p[o+3]-p[o],p[o+4]-p[o+1]),steps=Math.max(1,Math.ceil(length/RES));
  for(let s=0;s<=steps;s++){
   const f=s/steps,x=p[o]+(p[o+3]-p[o])*f,y=p[o+1]+(p[o+4]-p[o+1])*f,z=p[o+2]+(p[o+5]-p[o+2])*f;
   if(z>=CUTTING)continue;
   const material=highestWithin(map,x,y,r);
   if(material>z+HEIGHT_TOL){
    count++;
    if(!first)first={line:path.lines[i]+1,stage:path.sectionList[path.sections[i]]?.stage||'other',count:0,x,y,z,material,tool,diameter};
    break;
   }
  }
 }
 return {gouge:first?{...first,count}:null,unchecked};
}
