// Toolpath viewer data: runner-matching placement, sheet/program grouping, timeline and preview/rapid-rate APIs.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beancam-toolpath-test-'));process.env.BEANCAM_DATA_DIR=folder;
const {placementMatrix,workMatrix}=require('../src/lib/placement.ts'),{geometry}=require('../src/lib/domain.ts');
const {parseToolpath}=require('../src/lib/nc-toolpath.ts'),{sheetOutputs,buildTimeline,locate,pauseBetween,formatDuration}=require('../src/lib/toolpath-timeline.ts');
const near=(a,b,eps=1e-9)=>assert(Math.abs(a-b)<=eps,`${a} != ${b}`);

// 1. The viewer places parts with the same math as the Fusion runner (placement.py, cm).
const cases=[];
for(const axes of [[0,1,2],[1,2,0],[2,0,1],[1,0,2],[0,2,1],[2,1,0]]){const [a,b]=axes,sign=[[0,1],[1,2],[2,0]].some(([x,y])=>x===a&&y===b)?1:-1,mn=[-80,15,-5],mx=[...mn];mx[a]+=60;mx[axes[1]]+=30;mx[axes[2]]+=3;
 for(const rot of [0,15,45,90,180,270,345])cases.push({p:{x:22,y:41,rot},g:{axes,sign,min:mn,max:mx,w:60,h:30,t:3,triangles:[[0,0,60,0,0,30]]}})}
const py=require('./run-python.cjs').findPython();  // python3, py -3 or python; PYTHON overrides
if(!py){if(process.env.CI)throw Error('No Python 3.9+ found; CI must check runner placement parity (set PYTHON).');console.log('SKIP: no Python 3.9+ found; runner placement parity not checked here (npm run test:runner covers placement.py).')}
else{const python=spawnSync(py[0],[...py.slice(1),'-c',`import json,sys,importlib.util\nspec=importlib.util.spec_from_file_location('placement',sys.argv[1]);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)\nprint(json.dumps([m.placement_matrix(c['p'],c['g']) for c in json.load(sys.stdin)]))`,path.join(__dirname,'../fusion/BeanCAM/placement.py')],{input:JSON.stringify(cases),encoding:'utf8'});
assert.equal(python.status,0,'runner placement.py parity check failed: '+(python.error?python.error.message:python.stderr));const expected=JSON.parse(python.stdout);cases.forEach((c,i)=>{const actual=placementMatrix(c.p,c.g);actual.forEach((v,k)=>near(v,[3,7,11].includes(k)?expected[i][k]*10:expected[i][k],1e-9))});console.log(`PASS: viewer placement matches the runner's placement.py for ${cases.length} axis/rotation cases.`)}
// Work coordinates: a box part sits from -stock.t to the part top, inside the reviewed XY placement.
const box={id:'box',name:'box.step',meshes:[{positions:[0,0,0,40,0,0,40,30,0,0,30,0,0,0,6,40,0,6,40,30,6,0,30,6],indices:[0,1,2,0,2,3,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]}]};
const g=geometry(box),m=workMatrix({x:10,y:20,rot:90},g,6.35),pts=[];for(let i=0;i<24;i+=3){const [x,y,z]=box.meshes[0].positions.slice(i,i+3);pts.push([m[0]*x+m[1]*y+m[2]*z+m[3],m[4]*x+m[5]*y+m[6]*z+m[7],m[8]*x+m[9]*y+m[10]*z+m[11]])}
near(Math.min(...pts.map(p=>p[0])),10,1e-9);near(Math.min(...pts.map(p=>p[1])),20,1e-9);near(Math.max(...pts.map(p=>p[0])),40,1e-9);near(Math.max(...pts.map(p=>p[1])),60,1e-9);near(Math.min(...pts.map(p=>p[2])),-6.35,1e-9);near(Math.max(...pts.map(p=>p[2])),-0.35,1e-9);
console.log('PASS: work-coordinate placement puts the part bottom on the stock bottom (Z = −thickness) at its reviewed XY position.');

// 2. Sheet outputs: individual files in run order, one-path as an alternative, legacy names.
const files=[{id:'a',name:'sheet-1-02-pocket-roughing-t2.nc',kind:'nc'},{id:'b',name:'sheet-1-01-bores-t2.nc',kind:'nc'},{id:'c',name:'sheet-1-03-outside-contours-t2.nc',kind:'nc'},{id:'d',name:'sheet-1-one-path-t2.nc',kind:'nc'},{id:'e',name:'sheet-1-run-order.json',kind:'instructions'},{id:'f',name:'sheet-2.nc',kind:'nc'}];
let sheets=sheetOutputs(files,{1:{groups:[{sequence:1,stage:'bores',tool:2,file:'sheet-1-01-bores-t2.nc',installScrewsAfter:true},{sequence:2,stage:'pocket-roughing',tool:2,file:'sheet-1-02-pocket-roughing-t2.nc'},{sequence:3,stage:'outside-contours',tool:2,file:'sheet-1-03-outside-contours-t2.nc'}]}});
assert.deepEqual(sheets.map(s=>s.sheet),[1,2]);assert.deepEqual(sheets[0].individual.map(f=>f.id),['b','a','c']);assert.equal(sheets[0].onePath.id,'d');assert.equal(sheets[0].runOrder.id,'e');
assert.deepEqual(sheets[0].individual.map(f=>f.installScrewsAfter),[true,false,false]);assert.equal(sheets[1].individual[0].id,'f');
sheets=sheetOutputs(files.filter(f=>f.kind==='nc'));assert.deepEqual(sheets[0].individual.map(f=>f.installScrewsAfter),[true,false,false],'without a run order the stop follows the last bore file');
console.log('PASS: outputs grouped by sheet; individual files ordered by run order with the screw stop; one-path kept as an alternative.');

// 3. Timeline across files: offsets, pause markers between files and inside one-path programs.
const one=parseToolpath('G0 X0 Y0 Z1\nG1 Z-1 F60\nX60'),two=parseToolpath('G0 X0 Y0 Z1\nG1 Z-1 F60\nX120');
const file=(id,installScrewsAfter=false)=>({id,name:id,stage:null,tool:2,sequence:1,installScrewsAfter});
let t=buildTimeline([{file:file('one',true),path:one},{file:file('two'),path:two}]);
near(t.total,one.totals.time+two.totals.time);near(t.programs[1].offset,one.totals.time);
const screw=t.markers.find(m=>m.kind==='pause');near(screw.time,one.totals.time);assert(/screws/.test(screw.label));
assert.equal(locate(t.programs,one.totals.time+1).program,1);near(locate(t.programs,1e9).point[0],120,1e-4);
assert.equal(pauseBetween(t.markers,0,one.totals.time-1),undefined);assert.equal(pauseBetween(t.markers,0,one.totals.time+1),screw);
const fixture=parseToolpath(fs.readFileSync(path.join(__dirname,'fixtures/synthetic-one-path-t2.nc'),'utf8'));t=buildTimeline([{file:file('one-path'),path:fixture}]);
assert.deepEqual(t.markers.filter(m=>m.kind==='pause').map(m=>m.label),['INSTALL SCREWS - resume when clear','CHECK OPERATION - resume when clear']);
assert.deepEqual(t.markers.filter(m=>m.kind==='section').map(m=>m.stage),['bores','pocket-roughing','outside-contours']);
assert.equal(formatDuration(1318),'21:58');assert.equal(formatDuration(3725),'1:02:05');
console.log('PASS: timeline offsets, cross-file screw pause, one-path pauses/sections, locate and pause stops.');

// Viewer framing: machined area (parts + cutting moves), never far rapids or the whole sheet.
{const {machinedBounds}=require('../src/lib/toolpath-scene.ts');
 const cut=parseToolpath('G0 X300 Y300 Z50\nG0 X30 Y30 Z5\nG1 Z-6.35 F100\nX60');
 const b=machinedBounds({parts:[{meshes:box.meshes,matrices:[workMatrix({x:10,y:20,rot:0},g,6.35)]}],extrusions:[{triangles:[[0,0,5,0,0,5]],t:6.35,matrices:[[1,0,0,100,0,1,0,100,0,0,1,-6.35,0,0,0,1]]}],programs:[{file:file('cut'),path:cut,offset:0}]});
 near(b.min.x,10);near(b.min.y,20);near(b.max.x,105);near(b.max.y,105);near(b.min.z,-6.35,1e-6);assert(b.max.z<=5+1e-6,'rapid retracts are excluded');
 console.log('PASS: viewer framing covers placed parts, removed-part outlines and cutting moves; rapids and empty stock are excluded.');}

// 4. Preview API and rapid-rate settings.
(async()=>{const {db}=require('../src/lib/store.ts'),preview=require('../src/app/api/preview/route.ts'),processing=require('../src/app/api/processing/route.ts');
 const d=db(),gone={id:'gone',name:'removed.step',meshes:box.meshes},gGone=geometry(gone);
 d.prepare('INSERT INTO parts VALUES(?,?,?,?)').run('box','box.step',Buffer.from('step'),JSON.stringify(box.meshes));
 const placed=[{id:'p1',part:'box',x:10,y:20,rot:90,sheet:1},{id:'p2',part:'gone',x:60,y:5,rot:0,sheet:1}];
 const tool={id:'t',name:'4 mm flat',number:2,diameter:4,flutes:1,fluteLength:12,overallLength:50,shaftDiameter:4};
 const snapshot={qty:{box:1,gone:1},stock:{w:100,h:80,t:6.35,material:'Polycarbonate'},placed,camProfile:{operations:[{tool,candidates:[{tool}]}]},parts:[{id:'box',name:'box.step',geometry:g},{id:'gone',name:'removed.step',geometry:gGone}]};
 for(const status of ['complete','queued'])d.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?)').run(status,'Frozen job',JSON.stringify(snapshot),status,'',null,0,'',null);
 for(const [id,name,kind] of [['nc','sheet-1-one-path-t2.nc','nc'],['run','sheet-1-run-order.json','instructions'],['f3d','sheet-1.f3d','f3d']])d.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?,?)').run(id,'complete',name,kind,Buffer.from('x'),'');d.close();
 for(const id of ['queued','missing'])assert.equal((await preview.GET(new Request('http://localhost/api/preview?job='+id))).status,404);
 let data=await (await preview.GET(new Request('http://localhost/api/preview?job=complete'))).json();
 assert.deepEqual(data.files.map(f=>f.name),['sheet-1-one-path-t2.nc','sheet-1-run-order.json'],'archives are not sent to the viewer');
 assert.deepEqual(data.placements.find(p=>p.id==='p1').matrix,workMatrix(placed[0],g,6.35));
 assert.equal(data.parts.find(p=>p.id==='box').available,true);assert.equal(data.parts.find(p=>p.id==='box').triangles,undefined);
 assert.equal(data.parts.find(p=>p.id==='gone').available,false);assert(data.parts.find(p=>p.id==='gone').triangles.length>0,'removed parts keep their outline for extrusion');
 assert.deepEqual(data.checks,['sheet-1-one-path-t2.nc: could not be checked for gouges (Line 1: NC contains unreadable instructions; viewer stopped).'],'unreadable files are reported as unchecked');assert.deepEqual(data.tools,[{number:2,name:'4 mm flat',diameter:4,fluteLength:12,overallLength:50,shaftDiameter:4}]);assert.deepEqual(data.rapidRates,{xy:5080,z:2540});
 const post=body=>processing.POST(new Request('http://localhost/api/processing',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));
 for(const rapid of [{xy:0,z:2540},{xy:5080},{xy:'fast',z:1},{xy:5080,z:1e9}])assert.equal((await post({action:'rapid-rates',rapid})).status,400);
 assert.equal((await post({action:'rapid-rates',rapid:{xy:6000,z:3000,extra:1}})).status,200);
 assert.deepEqual((await (await processing.GET(new Request('http://localhost/api/processing?config=1'))).json()).rapidRates,{xy:6000,z:3000});
 data=await (await preview.GET(new Request('http://localhost/api/preview?job=complete'))).json();assert.deepEqual(data.rapidRates,{xy:6000,z:3000});
 console.log('PASS: preview API returns frozen placements, tools, outline fallback and NC/run-order files only for completed jobs; rapid speeds validate and persist.');
})().finally(()=>fs.rmSync(folder,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1});
