// STEP uploads: per-file results (added, skipped duplicates, failed with the file's name),
// request-level refusals, duplicate re-check for racing uploads and at most two parses at a time.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript'),assert=require('node:assert/strict'),threads=require('node:worker_threads');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beancam-step-upload-'));process.env.BEANCAM_DATA_DIR=folder;
const workspace=require('../src/app/api/workspace/route.ts'),{db}=require('../src/lib/store.ts');
// Count STEP files being read at once, and reader threads started.
let running=0,most=0,started=0;const Worker=threads.Worker;threads.Worker=class extends Worker{constructor(...a){super(...a);started++;this.on('message',()=>running--)}postMessage(...a){most=Math.max(most,++running);return super.postMessage(...a)}};
/** Minimal solid box (mm) as STEP text. */
function boxStep(w,h,t){const out=[],e=s=>(out.push(`#${out.length+1}=${s};`),'#'+out.length),r=n=>Number.isInteger(n)?n+'.':String(n),pt=p=>e(`CARTESIAN_POINT('',(${p.map(r)}))`),dir=v=>e(`DIRECTION('',(${v.map(r)}))`);
 const c=[0,1,2,3,4,5,6,7].map(i=>[i&1?w:0,i&2?h:0,i&4?t:0]),v=c.map(p=>e(`VERTEX_POINT('',${pt(p)})`)),edges=new Map();
 const edge=(a,b)=>{const [p,q]=[Math.min(a,b),Math.max(a,b)],k=p+'-'+q;if(!edges.has(k)){const d=c[q].map((x,i)=>x-c[p][i]),l=Math.hypot(...d);edges.set(k,e(`EDGE_CURVE('',${v[p]},${v[q]},${e(`LINE('',${pt(c[p])},${e(`VECTOR('',${dir(d.map(x=>x/l))},${r(l)})`)})`)},.T.)`))}return e(`ORIENTED_EDGE('',*,*,${edges.get(k)},${a<b?'.T.':'.F.'})`)};
 const faces=[[[0,2,3,1],[0,0,-1]],[[4,5,7,6],[0,0,1]],[[0,1,5,4],[0,-1,0]],[[2,6,7,3],[0,1,0]],[[0,4,6,2],[-1,0,0]],[[1,3,7,5],[1,0,0]]].map(([l,n])=>e(`ADVANCED_FACE('',(${e(`FACE_OUTER_BOUND('',${e(`EDGE_LOOP('',(${l.map((a,i)=>edge(a,l[(i+1)%4]))}))`)},.T.)`)}),${e(`PLANE('',${e(`AXIS2_PLACEMENT_3D('',${pt(c[l[0]])},${dir(n)},${dir(n[0]?[0,1,0]:[1,0,0])})`)})`)},.T.)`));
 const mm=e('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))'),ctx=e(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${e(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),${mm},'distance_accuracy_value','')`)}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${mm},${e('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))')},${e('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())')}))REPRESENTATION_CONTEXT('',''))`);
 const app=e("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");e(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${app})`);
 const product=e(`PRODUCT('box','box','',(${e(`PRODUCT_CONTEXT('',${app},'mechanical')`)}))`),definition=e(`PRODUCT_DEFINITION('design','',${e(`PRODUCT_DEFINITION_FORMATION('','',${product})`)},${e(`PRODUCT_DEFINITION_CONTEXT('part definition',${app},'design')`)})`);
 e(`SHAPE_DEFINITION_REPRESENTATION(${e(`PRODUCT_DEFINITION_SHAPE('','',${definition})`)},${e(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${e(`MANIFOLD_SOLID_BREP('',${e(`CLOSED_SHELL('',(${faces}))`)})`)}),${ctx})`)})`);
 return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('box','',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${out.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`}
const upload=(files,headers={})=>{const form=new FormData();for(const f of files)form.append('files',f);return workspace.POST(new Request('http://localhost/api/workspace',{method:'POST',headers,body:form}))};
const result=async files=>{const r=await upload(files);assert.equal(r.status,200);return r.json()};
const count=()=>{const d=db();try{return d.prepare('SELECT COUNT(*) n FROM parts').get().n}finally{d.close()}};
(async()=>{
 const plate=new File([boxStep(20,10,3)],'plate.STEP');
 assert.deepEqual(await result([plate,new File(['notes'],'notes.txt'),new File(['not STEP'],'fake.step'),new File(['ISO-10303-21;\nHEADER;\nnothing here'],'broken.stp')]),{ok:true,added:['plate.STEP'],skipped:[],failed:[
  {name:'notes.txt',error:'notes.txt is not a STEP file.'},{name:'fake.step',error:'fake.step is not a STEP file.'},{name:'broken.stp',error:'broken.stp could not be read. Export a solid STEP model and try again.'}]},'good files are kept when others fail');
 assert.deepEqual(await result([new File(['notes'],'notes.txt')]),{ok:true,added:[],skipped:[],failed:[{name:'notes.txt',error:'notes.txt is not a STEP file.'}]},'an upload where every file fails is still answered');
 assert.deepEqual(await result([plate,plate]),{ok:true,added:[],skipped:['plate.STEP','plate.STEP'],failed:[]},'identical name and bytes are skipped');
 assert.deepEqual((await result([new File([boxStep(20,10,4)],'plate.STEP')])).added,['plate.STEP'],'a changed file with the same name is a new revision');
 // Two identical uploads at once: one is added, the other is moved to skipped inside the write transaction.
 const gusset=()=>new File([boxStep(30,30,6.35)],'gusset.step'),both=await Promise.all([result([gusset()]),result([gusset()])]);
 assert.deepEqual(both.map(b=>b.added.length+':'+b.skipped.length).sort(),['0:1','1:0']);assert.equal(count(),3);
 // Parallel uploads never parse more than two STEP files at a time.
 most=0;const parallel=await Promise.all([1,2,3].map(n=>result([new File([boxStep(10+n,10,3)],`p${n}.step`)])));
 assert.deepEqual(parallel.map(p=>p.added[0]),['p1.step','p2.step','p3.step']);assert.equal(most,2,`${most} STEP parses ran at once`);
 // Readers are reused between files and uploads instead of starting one per file.
 started=0;for(let n=0;n<3;n++)await result([new File([boxStep(5+n,5,3)],`r${n}.step`)]);assert.equal(started,0,'idle readers are reused');
 // Request-level problems are still refused as a whole.
 for(const files of [[],Array.from({length:31},(_,i)=>new File(['x'],`f${i}.step`))]){const r=await upload(files);assert.equal(r.status,400);assert.equal((await r.json()).error,'Choose 1 to 30 STEP files.')}
 let r=await upload([plate],{origin:'http://attacker.example'});assert.equal(r.status,400);assert.equal((await r.json()).error,'Invalid request origin');
 r=await upload([plate],{host:'attacker.example'});assert.equal(r.status,403);
 const data=await (await workspace.GET(new Request('http://localhost/api/workspace'))).json();assert.equal(data.parts.length,9);assert.equal(data.parts.find(p=>p.name==='plate.STEP').meshes[0].indices.length,36);
 console.log('PASS: STEP uploads report added/skipped/failed per file with plain named errors, keep good files, skip racing duplicates, refuse bad requests, parse at most two files at once and reuse idle readers.');
})().finally(()=>fs.rmSync(folder,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1});
