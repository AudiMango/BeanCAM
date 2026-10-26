export type Move={x1:number,y1:number,x2:number,y2:number,travel:boolean};
export type NCPreview={moves:Move[],warnings:string[]};
const tau=Math.PI*2;
function sweep(a:number,b:number,cw:boolean){let d=(b-a)%tau;if(cw){if(d>=0)d-=tau}else if(d<=0)d+=tau;return d}
/** Posted work coordinates, normalized to mm. Never execute the NC. */
export function parseNC(text:string):NCPreview{
 const moves:Move[]=[],warnings=new Set<string>();let scale=1,absolute=true,arcAbsolute=false,motion=0,plane=17;
 let pos:Record<string,number>={};
 function add(x1:number,y1:number,x2:number,y2:number,travel:boolean){if(![x1,y1,x2,y2].every(Number.isFinite))throw Error('Nonfinite NC coordinates');if(moves.length>=2000000)throw Error('Toolpath exceeds the preview limit');moves.push({x1,y1,x2,y2,travel})}
 for(const raw of text.split(/\r?\n/)){
  const line=raw.replace(/\([^)]*\)/g,'').split(';')[0].toUpperCase();if(/[#[\]\/]/.test(line)||/\bO\s*\d/.test(line)||/[ABCUVW]\s*[-+.\d]/.test(line))throw Error('NC contains unsupported expressions, subprograms or additional axes; preview stopped');const words=[...line.matchAll(/([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g)];
  if(line.replace(/([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g,'').replace(/[\s%]/g,''))throw Error('NC contains unreadable instructions; preview stopped');
  const values=Object.fromEntries(words.map(w=>[w[1],Number(w[2])]));const gs=words.filter(w=>w[1]==='G').map(w=>Number(w[2]));
  if(gs.some(g=>![0,1,2,3,4,17,18,19,20,21,28,30,40,43,43.1,49,53,54,61,61.1,64,80,90,90.1,91,91.1,94].includes(g))||words.some(w=>w[1]==='M'&&[98,99].includes(Number(w[2]))))throw Error('NC contains an unsupported command; preview stopped');
  if(gs.some(g=>[10,52,92,55,56,57,58,59,41,42].includes(g)))throw Error('NC uses a plane, offset or compensation mode not supported by this top-down preview');
  for(const g of gs){if([17,18,19].includes(g))plane=g;if(g===20)scale=25.4;if(g===21)scale=1;if(g===90)absolute=true;if(g===91)absolute=false;if(g===90.1)arcAbsolute=true;if(g===91.1)arcAbsolute=false;if([0,1,2,3].includes(g))motion=g;if(g>=80&&g<=89&&g!==80)throw Error('Canned cycles are not supported by this preview')}
  if(gs.some(g=>[4,43,43.1,49].includes(g)))continue;
  if(gs.includes(53)){warnings.add('Machine-coordinate moves are hidden.');continue}
  if(gs.includes(28)||gs.includes(30)){warnings.add('Machine home moves are hidden.');for(const axis of 'XYZ')if(axis in values)delete pos[axis];continue}
  if(!['X','Y','Z','I','J','K','R'].some(k=>k in values))continue;
  const next={...pos};for(const axis of 'XYZ')if(axis in values){if(!absolute&&!(axis in pos))throw Error('Incremental move starts at an unknown position');next[axis]=(absolute?0:pos[axis])+values[axis]*scale}
  if(!('X' in pos&&'Y' in pos&&'X' in next&&'Y' in next)){pos=next;continue}
  const travel=motion===0||!('Z' in pos)||!('Z' in next)||Math.min(pos.Z,next.Z)>0;
  if(motion<2)add(pos.X,pos.Y,next.X,next.Y,travel);
  else{
   const [u,v,w,iu,iv]=plane===17?['X','Y','Z','I','J']:plane===18?['Z','X','Y','K','I']:['Y','Z','X','J','K'];
   if(!(u in pos&&v in pos&&u in next&&v in next))throw Error('Arc starts at an unknown position');
   const sx=pos[u],sy=pos[v],ex=next[u],ey=next[v];
   const project=(a:number,b:number,t:number)=>{const p={...pos,[u]:a,[v]:b};if(w in pos&&w in next)p[w]=pos[w]+(next[w]-pos[w])*t;return [p.X,p.Y]};
   let cx:number,cy:number;
   if('R' in values){
    const r=Math.abs(values.R*scale),dx=ex-sx,dy=ey-sy,d=Math.hypot(dx,dy);
    if(d<1e-9||d>2*r+1e-5)throw Error('Invalid radius arc');
    const h=Math.sqrt(Math.max(0,r*r-d*d/4));const candidates=[-1,1].map(s=>({x:(sx+ex)/2-s*dy*h/d,y:(sy+ey)/2+s*dx*h/d}));
    const chosen=candidates.find(c=>(Math.abs(sweep(Math.atan2(sy-c.y,sx-c.x),Math.atan2(ey-c.y,ex-c.x),motion===2))>Math.PI+1e-8)===(values.R<0))||candidates[0];cx=chosen.x;cy=chosen.y;
   }else if(iu in values||iv in values){cx=arcAbsolute?(values[iu]??sx/scale)*scale:sx+(values[iu]||0)*scale;cy=arcAbsolute?(values[iv]??sy/scale)*scale:sy+(values[iv]||0)*scale}
   else throw Error('Arc has no center or radius');
   const radius=Math.hypot(sx-cx,sy-cy),endRadius=Math.hypot(ex-cx,ey-cy);
   if(radius<1e-9||Math.abs(radius-endRadius)>Math.max(.03,radius*.001))throw Error('Arc radius does not match its endpoints');
   const start=Math.atan2(sy-cy,sx-cx),angle=sweep(start,Math.atan2(ey-cy,ex-cx),motion===2);
   const count=Math.ceil(Math.abs(angle)/Math.min(Math.PI/36,2*Math.acos(Math.max(-1,1-.02/radius))));
   if(count>200000)throw Error('Arc exceeds the preview limit');let [x,y]=project(sx,sy,0);
   for(let i=1;i<=count;i++){const a=start+angle*i/count,nx=i===count?ex:cx+radius*Math.cos(a),ny=i===count?ey:cy+radius*Math.sin(a);const [px,py]=project(nx,ny,i/count);add(x,y,px,py,travel);x=px;y=py}
  }
  pos=next;
 }
 if(!moves.length)throw Error('No supported XY toolpath found in this file');return {moves,warnings:[...warnings]};
}
